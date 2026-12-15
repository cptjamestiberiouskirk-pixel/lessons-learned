#!/usr/bin/env node
// Mutants of dev/tap.mjs and of the test watcher in tests/child.mjs (WATCH):
// each one is a small change that breaks one thing the code must do, and the
// tests must fail on each. A mutant the tests pass on is a gap in the tests.
//
//   node dev/mutants.mjs --check     each mutant's change is in its file once
//   node dev/mutants.mjs [--jobs N]  runs the tests against every mutant
//   node dev/mutants.mjs name ...    runs them against the mutants named
//
// A run copies the file with the change into a new temp folder and runs that
// file's tests on it: tests/tap.test.mjs and tests/crash-corpus.test.mjs for
// tap.mjs (TAP_SCRIPT), tests/child.test.mjs for child.mjs (CHILD_SCRIPT). It
// runs N mutants at a time (1 when not given), each test stopped after 120
// seconds, so a mutant that makes a run hang counts as caught. It runs each
// file unchanged the same way first, and again beside the last mutants, and
// stops with exit 1 if the tests fail on it either time, since a mutant is
// caught only if the tests fail on it and not on the file itself. It prints
// one line for each mutant with each test that failed on it, then each one
// the tests passed on, and exits 1 when any was not caught or not run, or a
// change is not in its file once. The watcher's tests need process groups, so
// on Windows its mutants are not run, and the runner says so.
// Each run gets a temp folder inside its own (TMPDIR, TMP and TEMP), so what
// its tests make there goes with it. Once a run ends, each process group left
// with a process whose command line names a path in that folder (and, on
// Linux, whose TMPDIR is there) is stopped whole (stopLeft), and each line
// says how many: a watcher mutant that never stops its group would run on for
// good. Stopped with Ctrl-C or SIGTERM, it stops
// the test runs it started and what they left, says how many groups they
// left, removes their folders, prints each folder it could not remove and
// exits 130. It changes no file in the repo. Don't change tap.mjs, child.mjs
// or their tests while it runs: each mutant is made from its file as it is
// when that mutant starts, and each run reads the test files then (PLAYBOOK
// "Editing files" step 6).
import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, isAbsolute, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fileLimit, takesTestTimeout} from './tap.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAP = join(REPO, 'dev', 'tap.mjs');
// How long one test file may run in a mutant's run on a node with no
// --test-timeout (runOne). The two files take under 4 minutes on Linux
// (2026-12-11), so a file still running at 30 minutes is taken as hung.
const FILE_SECONDS = 1800;
// What the runner prints first on such a node.
export const NO_TIMEOUT_LINE = `-- this node has no --test-timeout, so each test file is stopped after ${FILE_SECONDS} seconds instead`;

// [name, what it breaks, text in tap.mjs, what it becomes].
export const MUTANTS = [
  ['header_any_name', 'a "# Subtest:" line is a header whatever title it names', 'if (o && !o.paired && o.title === h[2]) {', 'if (o && !o.paired) {'],
  ['header_first_not_last', 'the first matching line, not the last, is the header', 'if (o && !o.paired && o.title === h[2]) {', 'if (o && o.title === h[2]) {'],
  ['header_directive_kept', 'a todo entry keeps its directive, so its header is not found', "open.push({title: e[2].replace(DIRECTIVE, ''), paired: false});", 'open.push({title: e[2], paired: false});'],
  ['header_any_indent', 'a deeper entry does not end the entries above it', 'open.length = e[1].length / 4;', ''],
  ['crlf_any', 'a CR is taken off every line end, even in mixed text', "const crlf = s.includes('\\n') && !/(?:^|[^\\r])\\n/.test(s);", "const crlf = s.includes('\\r\\n');"],
  ['no_location_to_rerun', 'the rerun is not given the entry\'s location', "rerun(t.name, t.location ?? '', ", 'rerun(t.name, undefined, '],
  ['local_ignores_location', 'localRerun runs the file its name names', 'path = realpathSync(resolve(root, at || name));', 'path = realpathSync(resolve(root, name));'],
  ['root_not_real', 'the repo is not read by its real path', 'const base = realpathSync(root);', 'const base = resolve(root);'],
  ['target_not_real', 'a link out of the repo is run', 'path = realpathSync(resolve(root, at || name));', 'path = resolve(root, at || name);'],
  ['rerun_no_sigkill', 'a file run again that ignores SIGTERM is not stopped', "{cwd: root, env, timeout: limit * 1000, killSignal: 'SIGKILL'}", '{cwd: root, env, timeout: limit * 1000}'],
  ['rerun_no_cwd', 'a file run again does not run in the repo', '{cwd: root, env, timeout: limit * 1000', '{env, timeout: limit * 1000'],
  ['rerun_keeps_test_context', 'a file run again under node --test prints for the parent runner', 'delete env.NODE_TEST_CONTEXT;', ''],
  ['rerun_dotdot', 'a name out of the repo is run', "rel.split(/[\\\\/]/)[0] === '..' || ", ''],
  ['rerun_not_file', 'a folder is run', ' || !statSync(path).isFile()', ''],
  ['not_kept', 'an output too long to read is removed, not kept', '      keep = true;\n', ''],
  ['no_read_limit', 'an output of any size is read', 'if (size <= read) return readFileSync(path', 'if (true) return readFileSync(path'],
  ['unread_note_dropped', 'an output not read is not named', '      notes.push(`; its ${names[i]}', '      if (false) notes.push(`; its ${names[i]}'],
  ['rm_failure_silent', 'a temp folder that could not be removed is not named', '        notes.push(`; its temp folder ${dir} could not be removed', '        if (false) notes.push(`; its temp folder ${dir} could not be removed'],
  ['stderr_apart', 'a file run again has its stderr apart from its stdout', "const names = together ? ['output'] : ['stdout', 'stderr'];", "const names = ['stdout', 'stderr'];"],
  ['file_url_kept', 'a file:// location is not stripped', "return m ? m[1].replace(/^file:\\/\\//, '') : '';", "return m ? m[1] : '';"],
  ['cd_no_exit', 'RERUN_SCRIPT goes on at a folder it can\'t enter', `'cd "$1" 2>&1 || exit',`, `'cd "$1" 2>&1',`],
  ['script_no_k', 'RERUN_SCRIPT does not kill a file that ignores SIGTERM', 'exec timeout -k 5 "$3"', 'exec timeout "$3"'],
  // RERUN_SCRIPT gives node the file's real path, which starts with "/", so
  // the "--" before it can't change what runs. A name that starts with "-"
  // is kept from realpath by the "./" before it.
  ['script_no_dot_slash', 'RERUN_SCRIPT gives realpath a name that starts with "-" as an option', 'file=$(realpath "./$2" 2>&1)', 'file=$(realpath "$2" 2>&1)'],
  ['script_outside_run', 'RERUN_SCRIPT runs a file whose real path is out of the folder', `'case "$file" in "$here"/*) ;; *) echo "not run: $2 is not in the repo\\'s folder"; exit 1 ;; esac',`, "'',"],
  ['script_folder_run', 'RERUN_SCRIPT runs a name that is not a file', `'[ -f "$file" ] || { echo "not run: $2 is not a file"; exit 1; }',`, "'',"],
  ['wsl_ignores_location', 'wslRerun runs the file its name names', 'const named = at ? ', 'const named = false ? '],
  ['wsl_not_longest', 'wslRerun picks a shorter listed name', '.sort((a, b) => b.length - a.length)[0]', '[0]'],
  ['wsl_no_boundary', 'wslRerun takes a name that only ends the location\'s last part', 'at.endsWith(`/${f}`)', 'at.endsWith(f)'],
  ['wsl_no_length', 'wslRerun takes a location with no folder before the name', 'at.length > f.length + 1 && ', ''],
  ['wsl_relative_suffix', 'wslRerun takes a shorter name a relative location ends with', "(at.startsWith('/') && at.length", '(at.length'],
  ['wsl_rerun_no_sigkill', 'wsl.exe run again is not killed at its limit', "{timeout: (limit + 30) * 1000, killSignal: 'SIGKILL'}", '{timeout: (limit + 30) * 1000}'],
  ['wsl_137_not_stopped', '137 at the limit is read as an exit', 'ended(r, limit, ms, [124, 137])', 'ended(r, limit, ms, [124])'],
  ['wsl_nul_kept', 'NUL is read in WSL output', "const text = raw.replace(/\\0/g, '');", 'const text = raw;'],
  ['wsl_every_cr', 'every CR is taken out of WSL output', "return {text: text.replace(/\\r\\n/g, '\\n'), note: what ?", "return {text: text.replace(/\\r/g, ''), note: what ?"],
  ['wsl_note_dropped', 'what was taken out of WSL output is not said', "note: what ? `; ${what} taken out of its output before it was read` : ''", "note: ''"],
  ['rerun_every_cr', 'every CR is taken out of a file run again', "return {text: text.replace(/\\r\\n/g, '\\n'), note: cr ?", "return {text: text.replace(/\\r/g, ''), note: cr ?"],
  ['rerun_note_dropped', 'the CRs taken out of a file run again are not counted', "note: cr ? `; ${cr} CR before a newline taken out of its output before it was read` : ''", "note: ''"],
  ['rerun_no_clean', 'a CR before a newline is kept in a file run again', "(r, ms) => `node ${rel}, ${ended(r, limit, ms)}`, rerunClean));", "(r, ms) => `node ${rel}, ${ended(r, limit, ms)}`));"],
  ['linux_no_timeout', 'the WSL run has no --test-timeout', `'node \${3:+"--import=$3"} --test --test-reporter=tap \${T:+"--test-timeout=$T"}',`, `'node \${3:+"--import=$3"} --test --test-reporter=tap',`],
  ['linux_no_file_limit', 'the WSL run has no limit for a whole file', `'node \${3:+"--import=$3"} --test --test-reporter=tap \${T:+"--test-timeout=$T"}',`, `'node --test --test-reporter=tap \${T:+"--test-timeout=$T"}',`],
  // Codex's review of PR 53 (5aa25d3): a node in WSL with no --test-timeout.
  ['linux_timeout_unchecked', 'the WSL run passes --test-timeout to a node that has none', 'if [ -n "$T" ]; then case', 'if false; then case'],
  ['linux_timeout_always_dropped', 'the WSL run leaves --test-timeout out even where node has it', ' in *"bad option: --test-timeout"*) echo', ' in *) echo'],
  ['linux_any_failure_is_no', 'the WSL run leaves --test-timeout out when its check fails for any reason', ' in *"bad option: --test-timeout"*) echo', ' in *?*) echo'],
  ['linux_probe_without_limit', 'the WSL run asks node about --test-timeout when no limit was given', 'if [ -n "$T" ]; then case', 'if true; then case'],
  ['linux_no_timeout_note', 'the WSL run leaves --test-timeout out and says nothing', '*) echo "${NO_TEST_TIMEOUT}" >&2; T= ;;', '*) T= ;;'],
  ['wsl_no_timeout_detail', "the report's detail doesn't say the WSL run had no --test-timeout", "? `; ${NO_TEST_TIMEOUT}` : '';", "? '' : '';"],
  ['local_no_file_limit', 'the local run has no limit for a whole file', "[`--import=${fileLimit(fileSeconds)}`, '--test',", "['--test',"],
  ['local_no_file_margin', "the local run's limit for a whole file is a test's", 'again = 60, fileSeconds = seconds + FILE_MARGIN_SECONDS, timeoutFlag', 'again = 60, fileSeconds = seconds, timeoutFlag'],
  ['wsl_no_file_margin', "the WSL run's limit for a whole file is a test's", 'limit = RUN_LIMIT_SECONDS, fileSeconds = seconds + FILE_MARGIN_SECONDS)', 'limit = RUN_LIMIT_SECONDS, fileSeconds = seconds)'],
  ['file_limit_in_runner', "the limit for a whole file starts in any node given the module, not only a file the runner started",`"if (isMainThread && process.env.NODE_TEST_CONTEXT === 'child-v8') {",`, `"if (isMainThread) {",`],
  ['file_limit_any_thread', "the limit for a whole file starts in a file's own workers too", `"if (isMainThread && process.env.NODE_TEST_CONTEXT`, `"if (true && process.env.NODE_TEST_CONTEXT`],
  ['file_limit_no_kill', 'a file past its limit is not stopped', `"  process.kill(workerData.pid, 'SIGKILL');",`, `"  void 0;",`],
  ['file_limit_no_mark', 'a file stopped at its limit prints no line saying so', `'  try { writeSync(2, line); } catch {}',`, `'  void line;',`],
  ['file_limit_kept_alive', 'the limit for a whole file keeps a file running', "'    w.unref();',", "'    void w;',"],
  ['file_limit_sooner', 'a file is stopped a tenth of the way to its limit', '`}, ${seconds * 1000});`,', '`}, ${seconds * 100});`,'],
  ['file_limit_no_catch', "a worker that can't be made stops the file from loading", "'    failed(e);',", "'    throw e;',"],
  ['file_limit_no_error_listener', "a worker that fails ends the file", `"    w.on('error', failed);",`, "'    void 0;',"],
  ['file_limit_failed_silent', "a limit that can't be kept says nothing", "try { writeSync(2, ${JSON.stringify(FILE_LIMIT_FAILED)}", "try { void (${JSON.stringify(FILE_LIMIT_FAILED)}"],
  ['file_limit_no_range', 'fileLimit takes any seconds', 'if (!(Number.isFinite(seconds) && seconds > 0 && seconds * 1000 <= 2 ** 31 - 1)) throw', 'if (false) throw'],
  ['file_limit_no_top', 'fileLimit takes seconds past what setTimeout can wait for', ' && seconds * 1000 <= 2 ** 31 - 1)) throw', ')) throw'],
  ['file_limit_no_bottom', 'fileLimit takes 0 or fewer seconds', 'seconds > 0 && ', ''],
  ['stopped_any_mark', 'a file is read as stopped at its limit on any mark', "return at !== '' && stopped.has(at);", "return at !== '' && stopped.size > 0;"],
  ['stopped_no_name_fallback', 'an entry with no location is never read as stopped', '  if (!t.location) return stopped.has(t.name);\n', ''],
  ['stopped_any_mark_no_location', 'an entry with no location is read as stopped on any mark', 'if (!t.location) return stopped.has(t.name);', 'if (!t.location) return stopped.size > 0;'],
  ['stopped_own_lines_only', "a file's mark is looked for only in its own entry's lines", "return at !== '' && stopped.has(at);", "return at !== '' && t.diagnostics.some((l) => l.startsWith(FILE_LIMIT_MARK) && l.endsWith(FILE_LIMIT_AT + at));"],
  ['stopped_no_mark_check', 'any line naming a whole-file limit reads as a mark', 'mark >= 0 ? l.indexOf(FILE_LIMIT_AT, mark) : -1', 'l.indexOf(FILE_LIMIT_AT)'],
  ['stopped_mark_at_start', 'a mark after other text on its line is not read', 'mark >= 0 ? l.indexOf(FILE_LIMIT_AT, mark) : -1', 'mark === 0 ? l.indexOf(FILE_LIMIT_AT, mark) : -1'],
  ['file_limit_no_newline', 'the mark is written with no newline before it', "const line = '\\\\n' + ", 'const line = '],
  ['stopped_no_printed', 'a mark after the last entry is not read', "...tap.printed.map((l) => l.replace(/^(?: {4})*# /s, '')), ", ''],
  ['stopped_no_stderr', "a mark on the runner's stderr is not read", ", ...outputLines(stderr ?? '')];", '];'],
  ['record_no_stopped', 'a run with counts reads no marks', 'failureLines(failing, rerun, stoppedFiles(tap, stderr))', 'failureLines(failing, rerun)'],
  ['everything_no_stopped', 'a run with no counts reads no marks', 'failureLines(tap.failing, rerun, stoppedFiles(tap, stderr))', 'failureLines(tap.failing, rerun)'],
  ['stopped_never', 'a file stopped at its limit is run again for the time it took', "t.failureType === 'testTimeoutFailure' || stoppedAtLimit(t, stopped) ? null : t.took", "t.failureType === 'testTimeoutFailure' ? null : t.took"],
  ['script_no_drain', 'the WSL script with no node does not read its list', 'while read -r _; do :; done; ', ''],
  ['no_early', 'an EPIPE with an exit is read as not run', "const early = r.error?.code === 'EPIPE' && (r.status !== null || r.signal);", 'const early = false;'],
  ['early_detail_dropped', 'an early end is not said', "${early ? '; the script ended before it read the whole file list (EPIPE)' : ''}", ''],
  ['spawnerror_no_lines', 'a run stopped at its limit shows nothing it printed', "lines: everything(read.stdout, read.stderr, readTap(read.stdout ?? ''), rerun)};", 'lines: []};'],
  ['spawnerror_no_rerun', 'a run stopped at its limit does not run a crashed file again', "readTap(read.stdout ?? ''), rerun)};", "readTap(read.stdout ?? ''), null)};"],
  ['localresult_no_rerun_on_error', 'localResult does not pass the rerun on a stopped run', "if (r.error) return spawnError('', r, file, save, rerun);", "if (r.error) return spawnError('', r, file, save);"],
  ['local_no_test_timeout', 'the local run has no --test-timeout', 'if (timeoutFlag) args.push(`--test-timeout=${seconds * 1000}`);', ''],
  // The Supervisor's WSL check of PR 53 at 878ef75: Node 18.19.1 has no
  // --test-timeout, and the local run passed it anyway.
  ['local_timeout_always', 'the local run passes --test-timeout to a node that has none', 'if (timeoutFlag) args.push(`--test-timeout', 'if (true) args.push(`--test-timeout'],
  ['local_no_timeout_note', "the local run leaves --test-timeout out and its detail doesn't say so", "const noLimit = timeoutFlag ? '' : `; ${NO_TEST_TIMEOUT}`;", "const noLimit = '';"],
  ['takes_any_failure_is_no', 'any failure of the check reads as no --test-timeout', "return !String(r.stderr ?? '').includes('bad option: --test-timeout');", 'return r.status === 0;'],
  ['takes_any_bad_option', 'any bad option reads as no --test-timeout', "includes('bad option: --test-timeout');", "includes('bad option');"],
  ['takes_always', 'every node reads as taking --test-timeout', "return !String(r.stderr ?? '').includes('bad option: --test-timeout');", 'return true;'],
  ['takes_wrong_args', 'the check asks node about another option', "run(node, ['--test-timeout=1', '-e', '0']", "run(node, ['-e', '0']"],
  ['signal_not_a_file', 'a file ended by a signal with no exitCode field, as on Node 18, is not read as a file', "if (f?.[1] === 'exitCode' || f?.[1] === 'signal') exited = true;", "if (f?.[1] === 'exitCode') exited = true;"],
  ['local_run_no_sigkill', 'the local run is not killed at its limit', "{cwd: root, timeout: limit * 1000, killSignal: 'SIGKILL'}, false);", '{cwd: root, timeout: limit * 1000}, false);'],
  ['local_run_no_rerun', 'the local run does not run a crashed file again', 'save, localRerun(root, again, run));', 'save, null);'],
  ['local_run_spawnsync', 'the local run leaves its processes running', 'export function localTestRun(root, save, run = groupSpawnSync,', 'export function localTestRun(root, save, run = spawnSync,'],
  ['local_left_dropped', 'the processes a local run left are not named', "detail: `${t.detail}${noLimit}${c.r.left ?? ''}${c.notes.join('')}`", "detail: `${t.detail}${noLimit}${c.notes.join('')}`"],
  ['local_notes_dropped', 'an output the local run could not read is not named', "detail: `${t.detail}${noLimit}${c.r.left ?? ''}${c.notes.join('')}`", "detail: `${t.detail}${noLimit}${c.r.left ?? ''}`"],
  // The release check passes its own run to localRerun (localTestRun), so
  // the mutant is there: localRerun's own default is used only by tests.
  ['rerun_spawnsync', 'a file run again leaves its processes running', 'localRerun(root, again, run));', 'localRerun(root, again, spawnSync));'],
  ['rerun_left_dropped', 'the processes a file run again left are not named', "return {how: `${how(r, ms)}${r.left ?? ''}${c.note}", 'return {how: `${how(r, ms)}${c.note}'],
  ['group_not_killed', 'the processes left in the group are named but not killed', "    process.kill(-r.pid, 'SIGKILL');\n  } catch {\n    // The group has no process left.", '    void 0;\n  } catch {\n    // The group has no process left.'],
  ['group_own_counted', 'a command stopped at its limit is named as left running', '?.filter((p) => p.pid !== own) ?? null', ''],
  ['group_zombie_counted', 'an ended process not yet waited for is named as running', " && !m[3].startsWith('Z')", ''],
  ['group_signal_lost', 'a signal that ended the command is not passed on', "  if (!['SIGUSR1', 'SIGPIPE'].includes(signal)) process.kill(process.pid, signal);", "  process.exit(1);"],
  ['group_parent_unwatched', 'a run whose parent died keeps running', "if (process.ppid !== parent) process.kill(0, 'SIGKILL');", 'if (false) process.kill(0, \'SIGKILL\');'],
  ['wsl_run_no_timeout_arg', 'the WSL run is not given --test-timeout', "'sh', linux, String(seconds * 1000), fileLimit(fileSeconds)]", "'sh', linux, '', fileLimit(fileSeconds)]"],
  ['wsl_run_no_file_limit', 'the WSL run is not given a limit for a whole file', "'sh', linux, String(seconds * 1000), fileLimit(fileSeconds)]", "'sh', linux, String(seconds * 1000)]"],
  ['wsl_run_no_rerun', 'the WSL run does not run a crashed file again', 'save, wslRerun(linux,', 'save, null && wslRerun(linux,'],
  ['wsl_run_no_limit', 'the WSL run has no time limit', "{input: files.stdout, timeout: limit * 1000, killSignal: 'SIGKILL'}", "{input: files.stdout, killSignal: 'SIGKILL'}"],
  ['no_result_no_stderr', 'a run with no result does not show its stderr', ", ...outputLines(stderr ?? '')].map((l) => printable(l));", '].map((l) => printable(l));'],
  ['no_etimedout_stop', 'a rerun spawnSync stopped is read as an exit', "if (r.error?.code === 'ETIMEDOUT' || (stopped.includes(r.status)", 'if ((stopped.includes(r.status)'],
  ['no_timeout_files', 'a file stopped by --test-timeout is not read as a file', "(exited || (t.failureType === 'testTimeoutFailure' && wholeFile(location, untap(title))))", 'exited'],
  ['rerun_lines_dropped', 'what a file printed run again is not shown', 'for (const l of again.lines) out.push(`  | ${l}`);', ''],
  ['last_empty_kept', 'the empty text after the last newline is a line', "  if (lines.at(-1) === '') lines.pop();\n", ''],
  ['no_yaml', 'a failing test\'s YAML is not shown', '    for (const l of t.yaml) out.push(`  ${l}`);\n', ''],
  ['blank_error_dropped', 'a blank line of an error is not shown', 'for (const l of t.error) out.push', 'for (const l of t.error.filter((x) => x.trim())) out.push'],
  ['no_printed', 'the other "#" lines are not shown', "  if (printed.length) lines.push('other \"#\" lines in the run, each shown here only:'", "  if (false) lines.push('other \"#\" lines in the run, each shown here only:'"],
  ['no_stderr', 'a failed run\'s stderr is not shown', "  if (err.length) lines.push(\"the runner's stderr:\"", "  if (false) lines.push(\"the runner's stderr:\""],
  ['nested_printed_dropped', 'a nested "#" line is not shown', 'if (!m || shown.has(k) || header(k)) continue;', "if (!m || shown.has(k) || header(k) || m[1] !== '') continue;"],
  ['counts_shown', 'the run\'s own counts are shown as "#" lines', "if (k > plan && plan >= 0 && m[1] === '' && (COUNT.test(lines[k])", 'if (false && (COUNT.test(lines[k])'],
  ['counts_hidden_before_plan', 'lines like the counts before the plan are not shown', "if (k > plan && plan >= 0 && m[1] === '' && (COUNT.test(lines[k])", "if (m[1] === '' && (COUNT.test(lines[k])"],
  ['hidden_parent_lines', 'a hidden parent\'s lines are not shown', '      for (const k of mine) shown.add(k);\n    }', '    }\n    for (const k of mine) shown.add(k);'],
  ['limit_ignores_took', 'a file that crashed late is not given longer', '(took > 0 ? Math.max(seconds, Math.ceil(took * 2)) : seconds)', '(seconds)'],
  ['no_took_passed', 'the time a crashed file took is not passed on', "t.failureType === 'testTimeoutFailure' || stoppedAtLimit(t, stopped) ? null : t.took", 'null'],
  ['no_elapsed_check', 'an exit 124 or 137 is read as the limit however soon it came', '(stopped.includes(r.status) && ms >= seconds * 1000)', 'stopped.includes(r.status)'],
  ['everything_cut', 'a run with no result shows only its failing tests', "'every line it printed, stdout then stderr:', ...all]", ']'],
  ['took_not_read', 'a crashed file\'s duration is not read', "if (f?.[1] === 'duration_ms' && Number.isFinite(Number(f[2]))) t.took = Number(f[2]) / 1000;", ''],
  ['stat_not_caught', 'an output that can\'t be read stops the report', "        why = e.code || e.message;\n", '        throw e;\n'],
  ['no_budget', 'the files run again have no shared time limit', 'limit: (want) => Math.min(want, Math.floor(budget - used)),', 'limit: (want) => want,'],
  ['budget_not_spent', 'the time a file run again took is not taken off', 'used += (Date.now() - start) / 1000;', ''],
  ['budget_out_silent', 'a file past the budget is shown as run', "if (limit < 1) return left.out(rel);", 'if (limit < 1) return {how: `node ${rel}`, lines: []};'],
  ['printable_cut', 'a long line is cut', 'out += s.slice(i, end).replace(HIDDEN, escape);', 'out += s.slice(i, Math.min(end, i + 1000)).replace(HIDDEN, escape);'],
  ['printable_surrogate_split', 'a surrogate pair at a part\'s end is split', 'if (end < s.length && last >= 0xd800 && last <= 0xdbff) end++;', ''],
  ['version_cut', 'the WSL node version is cut', "printable(stderr.match(/^node (v\\S+)/m)?.[1] ?? 'node ?')", "printable(stderr.match(/^node (v\\S+)/m)?.[1] ?? 'node ?').slice(0, 40)"],
  ['saver_null_saved', 'a stdout too long to read is saved as empty', "${stdout === null ? '' : one('TAP', file, stdout ?? '')}", "${one('TAP', file, stdout ?? '')}"],
  ['command_blank_dropped', 'a blank line another check printed is not shown', "lines: outputLines(out).map((l) => printable(l))};", "lines: outputLines(out).filter((l) => l.trim()).map((l) => printable(l))};"],
  ['todo_counted_failing', 'a failing todo test is listed with the failing tests', "(TODO.test(title) ? todo : failing).push(t);", "failing.push(t);"],
  ['todo_hidden', 'a failing todo test is not shown', "(TODO.test(title) ? todo : failing).push(t);", "(TODO.test(title) ? [] : failing).push(t);"],
  ['todo_heading_dropped', "a failing todo test is shown with no heading that says Node doesn't count it", 'lines.push("failing todo tests, which Node doesn\'t count as failures:", ...failureLines(todo, null));', "lines.push(...failureLines(todo, null));"],
  ['todo_lines_cut', 'a failing todo test shows only its first line', "...failureLines(todo, null));", "...failureLines(todo, null).slice(0, 1));"],
  ['todo_count_hidden', "the check's line leaves out the todo count", "const todoCount = counts.todo ? `, ${counts.todo} todo` : '';", "const todoCount = '';"],
  ['command_error_hidden', 'a check that could not start reads as an exit', 'const how = r.error ? `did not run: ${r.error.message}` : `exit', 'const how = false ? `did not run: ${r.error.message}` : `exit'],
];

// The watcher in tests/child.mjs, in the same form. PR 53 (2c3dba7) ran these
// 7 by hand against the watcher test of tests/child.test.mjs, each with a
// fast and a 400 ms slow start, and each failed it both ways.
export const WATCH_MUTANTS = [
  ['watch_never_kills', 'the watcher never stops the group', "'    [ $q -eq $p ] || kill -9 0',", "'    [ $q -eq $p ] || :',"],
  ['watch_always_kills', 'the watcher stops the group at its first check, while its parent is this process', "'    [ $q -eq $p ] || kill -9 0',", "'    kill -9 0',"],
  ['watch_slow_check', 'the watcher checks every 2 seconds, not every 0.2', `'  while "$s" 0.2; do',`, `'  while "$s" 2; do',`],
  ['watch_kills_command_only', 'the watcher stops only the command, and itself runs on', "'    [ $q -eq $p ] || kill -9 0',", "'    [ $q -eq $p ] || kill -9 $$',"],
  ['watch_ignores_ps_failure', 'the watcher checks again, and stops nothing, when ps fails', `'    q=$("$ps" -o ppid= -p $$)',`, `'    q=$("$ps" -o ppid= -p $$) || continue',`],
  ['watch_ne_for_eq', 'the watcher stops the group while its parent is this process', "'    [ $q -eq $p ] || kill -9 0',", "'    [ $q -ne $p ] || kill -9 0',"],
  ['watch_kills_after_parent_seen', 'the watcher stops the group only after a check has found this process as the parent', "'    [ $q -eq $p ] || kill -9 0',", `'    [ $q -eq $p ] && seen=1 || { [ -n "$seen" ] && kill -9 0; }',`],
];

// What each list mutates: the file, the variable its tests read the copy's
// path from, and the test files run on the copy.
export const TARGETS = {
  tap: {file: 'dev/tap.mjs', variable: 'TAP_SCRIPT', tests: ['tests/tap.test.mjs', 'tests/crash-corpus.test.mjs'], mutants: MUTANTS},
  watch: {file: 'tests/child.mjs', variable: 'CHILD_SCRIPT', tests: ['tests/child.test.mjs'], mutants: WATCH_MUTANTS},
};

// Each mutant of `list` whose text is not in `source` exactly once: "name: N
// matches".
export function misplaced(source = readFileSync(TAP, 'utf8'), list = MUTANTS) {
  return list.flatMap(([name, , from]) => {
    const n = source.split(from).length - 1;
    return n === 1 ? [] : [`${name}: ${n} matches`];
  });
}

// Removes a run's folder: null when it is gone, else a line that says why
// not. A test may start a child in a process group of its own, which the
// test watcher stops up to about 200 ms after its run is stopped, and which
// can still make files in the folder until then. So a removal that finds the
// folder not empty, or busy, starts again, up to 20 times, 100 ms apart:
// rmSync's own maxRetries tries again only to remove the emptied folder, not
// what was made in it meanwhile, so on Node 22 it still fails there. A test
// gives remove in place of rmSync.
export function removeRun(dir, remove = rmSync) {
  for (let tries = 1; ; tries++) {
    try {
      remove(dir, {recursive: true, force: true});
      return null;
    } catch (e) {
      if (tries === 20 || !['ENOTEMPTY', 'EEXIST', 'EBUSY', 'EPERM'].includes(e.code)) return `${dir} was not removed: ${e.code ?? e.message}`;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

// The processes in what `ps -A -o pid=,pgid=,args=` printed, as {pid, pgid,
// args}. A line that doesn't start with two numbers goes on the line before,
// after a space. That is a guard, should a ps print a newline in a command
// line as it is; WATCH, the watcher's own, holds several. No record confirms
// a ps that does (F6 of Q255's round 1, in dev/release-state.md, read
// macOS's ps).
export function parsePs(text) {
  const ps = [];
  for (const l of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)(?:\s(.*))?$/s.exec(l);
    if (m) ps.push({pid: Number(m[1]), pgid: Number(m[2]), args: (m[3] ?? '').trim()});
    else if (ps.length && l) ps.at(-1).args += ` ${l}`;
  }
  return ps;
}

// Every process ps lists, or null when ps can't be run or fails.
function psList() {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,pgid=,args='], {encoding: 'utf8'});
  return r.status === 0 ? parsePs(r.stdout) : null;
}

// Whether process pid has its TMPDIR in folder `path` (which ends in the
// separator): each process a run's tests start has, as runOne sets it there.
// Read from /proc, so only on Linux, where a process that has ended, or whose
// environment can't be read, has not. Elsewhere it is always true and the
// command line alone decides. So off Linux (on Windows stopLeft stops
// nothing) stopLeft also stops a group the run did not start when one of its
// processes names a path in the run's folder. macOS shows the environment of
// the user's own processes (ps -E), but leaves it out, with no error, for
// one whose code-signing flags include CS_RESTRICT, so a TMPDIR not found
// there would not show that a process is not the run's
// (dev/release-state.md, RS-A-macos-tmpdir).
function tmpdirIn(pid, path) {
  if (process.platform !== 'linux') return true;
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').some((e) => e.startsWith(`TMPDIR=${path}`));
  } catch {
    return false;
  }
}

// Stops, with SIGKILL, each process group that holds a process whose command
// line names a path in one of `dirs` and, on Linux, whose TMPDIR is in that
// folder too: what a run's tests started in groups of their own and left
// running, such as the watcher of a mutant that never stops its group
// (PLAYBOOK "Running a test against old code" step 5). Such a group is
// stopped whole, with its processes that name nothing. Only absolute folders
// count, and never this process's own group or a group of 0 or 1. Returns how
// many groups it stopped, or null when it could not look: ps failed, or gave
// no line for this process, so its own group is not known. A test gives list,
// kill and owns in place of ps, process.kill and the TMPDIR check.
export function stopLeft(dirs, list = psList, kill = process.kill, owns = tmpdirIn) {
  if (process.platform === 'win32') return 0;
  const paths = dirs.filter((d) => isAbsolute(d)).map((d) => `${d}${sep}`);
  if (!paths.length) return 0;
  const ps = list();
  const own = ps?.find((p) => p.pid === process.pid)?.pgid;
  if (!own) return null;
  const groups = new Set(ps.filter((p) => p.pgid > 1 && p.pgid !== own && paths.some((d) => p.args.includes(d) && owns(p.pid, d))).map((p) => p.pgid));
  let stopped = 0;
  for (const g of groups) {
    try {
      kill(-g, 'SIGKILL');
      stopped++;
    } catch {
      // It has ended.
    }
  }
  return stopped;
}

// Stops each run, {pid, dir}, and every process in its group (each run is in
// a process group of its own, on Linux and macOS), all of them before any
// folder is removed, then the groups the runs left (sweep, given the runs'
// folders), then removes their folders. Returns a line for each folder that
// could not be removed. A test gives kill, remove and sweep in place of
// process.kill, rmSync and stopLeft.
export function stopRuns(runs, kill = process.kill, remove = rmSync, sweep = (dirs) => stopLeft(dirs, undefined, kill)) {
  for (const {pid} of runs) {
    try {
      kill(process.platform === 'win32' ? pid : -pid, 'SIGKILL');
    } catch {
      // It has ended.
    }
  }
  sweep([...runs].map(({dir}) => dir));
  return [...runs].map(({dir}) => removeRun(dir, remove)).filter(Boolean);
}

// What stopLeft did, for a line: it stopped `left` groups, or could not look.
const stopped = (left) => (left === null ? 'could not list the processes, so did not stop the process groups' : `stopped ${left} process groups`);

// The test runs going now, so that a runner stopped with Ctrl-C or SIGTERM
// stops them and what they left and removes their folders, instead of leaving
// them running. It prints how many groups the runs left, each folder it could
// not remove, and exits 130 either way. Exported so that a test can give it a
// run to stop.
export const running = new Set();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    let left = 0;
    const problems = stopRuns(running, undefined, undefined, (dirs) => (left = stopLeft(dirs)));
    console.log(`-- ${stopped(left)} the runs left`);
    for (const problem of problems) console.log(problem);
    process.exit(130);
  });
}

// Each run's folder, so that what a run left and the sweep once its run ended
// missed is looked for again after the last run.
const made = [];

// Runs the target's test files against one mutant of its file: resolves
// {name, caught, how, failed, left}, failed being the name of each test that
// did not pass and left the number of process groups the run left that were
// stopped (stopLeft), or null if ps could not list them. Once the run ends it
// stops those, removes the run's
// folder, and prints a line if it could not. A test gives files to run in
// place of the target's, and remove in place of rmSync.
// `timeoutFlag` says whether this node takes --test-timeout
// (takesTestTimeout, from dev/tap.mjs as it is, not the mutant's copy). A
// node older than 20.11.0 stops at the flag before it runs a test (seen on
// Node 18.19.1), so there the run goes without it, and each test file is
// stopped after `fileSeconds` instead (fileLimit), so that a mutant that
// makes a test hang still ends its run, as a failure.
export function runOne([name, , from, to], files, remove = rmSync, timeoutFlag = takesTestTimeout(), fileSeconds = FILE_SECONDS, target = TARGETS.tap) {
  files ??= target.tests;
  const dir = mkdtempSync(join(tmpdir(), 'tap-mutant-'));
  made.push(dir);
  const file = join(dir, basename(target.file));
  writeFileSync(file, readFileSync(join(REPO, target.file), 'utf8').replace(from, () => to));
  // The run's own temp folder, inside its folder: what its tests make there
  // and don't remove, as a stopped test file can't, goes with the folder.
  const temp = join(dir, 'tmp');
  mkdirSync(temp);
  const env = {...process.env, [target.variable]: file, TMPDIR: temp, TMP: temp, TEMP: temp};
  delete env.NODE_TEST_CONTEXT;
  const limit = timeoutFlag ? ['--test-timeout=120000'] : [`--import=${fileLimit(fileSeconds)}`];
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...limit, ...files], {cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32'});
  const run = {pid: child.pid, dir};
  running.add(run);
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((done) => {
    child.on('close', (status, signal) => {
      running.delete(run);
      const left = stopLeft([dir]);
      const problem = removeRun(dir, remove);
      if (problem) console.log(problem);
      const count = (k) => out.match(new RegExp(`^# ${k} (\\d+)$`, 'm'))?.[1] ?? '?';
      const how = `exit ${status ?? signal}, ${count('pass')} pass, ${count('fail')} fail, ${count('cancelled')} cancelled`;
      const failed = [...out.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]);
      done({name, caught: status !== 0, how, failed, left});
    });
  });
}

async function main(args) {
  const all = Object.values(TARGETS).flatMap((target) => target.mutants.map((mutant) => ({target, mutant})));
  const bad = Object.values(TARGETS).flatMap((t) => misplaced(readFileSync(join(REPO, t.file), 'utf8'), t.mutants).map((b) => `${b} in ${t.file}`));
  if (args.includes('--check')) {
    console.log(bad.length ? `${bad.length} of ${all.length} mutants are not in their file once:\n${bad.join('\n')}` : `${all.length} mutants, each in its file once: ${MUTANTS.length} in dev/tap.mjs, ${WATCH_MUTANTS.length} in tests/child.mjs`);
    return bad.length ? 1 : 0;
  }
  const at = args.indexOf('--jobs');
  const jobs = at >= 0 ? Math.max(1, Number(args[at + 1]) || 1) : 1;
  const names = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--jobs');
  const unknown = names.filter((n) => !all.some(({mutant: [name]}) => name === n));
  if (unknown.length) {
    console.log(`no such mutant: ${unknown.join(', ')}`);
    return 1;
  }
  const chosen = all.filter(({mutant: [name]}) => (!names.length || names.includes(name)) && !bad.some((b) => b.startsWith(`${name}:`)));
  const unrunnable = process.platform === 'win32' ? chosen.filter(({target}) => target === TARGETS.watch) : [];
  const todo = chosen.filter((j) => !unrunnable.includes(j));
  const targets = [...new Set(todo.map(({target}) => target))];
  // Each file as it is, run before its mutants and again beside the last
  // ones: a mutant counts as caught only if this passes both times, so a test
  // that fails under load is not taken for a catch.
  const control = ['unchanged', 'nothing', '', ''];
  const flag = takesTestTimeout();
  if (!flag) console.log(NO_TIMEOUT_LINE);
  const line = (r) => `${r.how}; ${stopped(r.left)} its run left${r.failed.map((f) => `\n  failed: ${f}`).join('')}`;
  for (const target of targets) {
    const first = await runOne(control, undefined, undefined, flag, undefined, target);
    console.log(`control before, ${target.file}: ${line(first)}`);
    if (first.caught) {
      console.log(`-- the tests fail on ${target.file} unchanged, so no mutant was run`);
      return 1;
    }
  }
  for (const target of targets) todo.push({target, mutant: control});
  const results = [];
  const after = [];
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const {target, mutant} = todo[next++];
      const r = await runOne(mutant, undefined, undefined, flag, undefined, target);
      if (mutant === control) {
        after.push({target, r});
        continue;
      }
      console.log(`${r.caught ? 'caught' : 'NOT CAUGHT'}  ${r.name}: ${line(r)}`);
      results.push(r);
    }
  };
  await Promise.all(Array.from({length: jobs}, worker));
  console.log(`-- after the last run: ${stopped(stopLeft(made))} the runs left`);
  for (const {target, r} of after) {
    console.log(`control after, ${target.file}: ${line(r)}`);
    if (r.caught) {
      console.log(`-- the tests failed on ${target.file} unchanged at the end, so a mutant may have been counted as caught by a test that fails under load`);
      return 1;
    }
  }
  const missed = results.filter((r) => !r.caught);
  if (bad.length) console.log(`not run, not in their file once:\n${bad.join('\n')}`);
  if (unrunnable.length) console.log(`not run, as their tests need process groups, which Windows doesn't have: ${unrunnable.map(({mutant: [name]}) => name).join(', ')}`);
  console.log(`-- ${results.length} mutants run: ${results.length - missed.length} caught, ${missed.length} not caught${missed.length ? `: ${missed.map((r) => r.name).join(', ')}` : ''}`);
  return missed.length || bad.length || unrunnable.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
