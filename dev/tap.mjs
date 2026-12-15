// Reads the TAP that `node --test --test-reporter=tap` prints, for
// dev/release-check.mjs. Node 26 prints its spec reporter even into a pipe, so
// the caller names the reporter, and a run with no "# pass N" line has no
// result (LESSONS.md "A mutant script read every mutant as passing, as Node 26
// prints spec into a pipe"). For each failing test it keeps every line of its
// error and every "#" line the test printed with t.diagnostic, which for a
// growth test hold its times and ratio. Node 18.19.1 and 26.13.1 print the
// same shape. A crashed file's shape below was seen on Node 22.23.5 only.
//
// The text is split on LF only, and each line is matched whole with the s
// flag, so a U+2028 in an error stays inside its line. The lines it returns to
// print have each control, format and separator character written as an
// escape, and nothing is cut or left out: every failing test, with every line
// of its error and of the rest of its YAML, and every "#" line. A test file's
// own output comes as "#" lines too, so a line printed by the next file can
// follow a failing test's lines and be shown with them. A file that crashed,
// timed out or was stopped at its limit (fileLimit) is shown with every "#"
// line since the last such file, as TAP
// doesn't say which file printed a line (readTap says how). Each failing
// todo test comes after them, the same way, under its own heading, as Node
// doesn't count it as a failure. A "#" line shown with none of them is shown
// once after them, then the runner's stderr. The
// release check also runs such a file again on its own and shows all it
// printed then.
//
// It also holds the parts of dev/release-check.mjs that run and record a
// node --test run, so tests/tap.test.mjs can reach them: the saver for a
// failed run's output, the record of the local run and of the WSL run, and
// the script WSL runs.

import {spawnSync} from 'node:child_process';
import {closeSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute, join, relative, resolve} from 'node:path';

const PLAN = /^1\.\.\d+$/s;
const COUNT = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/s;
const SUBTEST = /^((?: {4})*)# Subtest: (.*)$/s;
const NOT_OK = /^((?: {4})*)not ok \d+ - (.*)$/s;
const ENTRY = /^((?: {4})*)(?:not )?ok \d+ - (.*)$/s;
const DIRECTIVE = / # (?:TODO|SKIP)(?: .*)?$/s;
const FIELD = /^([A-Za-z_]+): ?(.*)$/s;
const BLOCK = /^[|>][-+]?$/s;
const TODO = / # TODO(?: .*)?$/s;

// One pair of outer quotes off a one-line YAML value, as Node writes it with
// util.inspect: '...', or "..." or `...` when the text holds a quote. Its
// escapes are read back in one pass: \xHH, \uHHHH, \b \f \n \r \t \v \0, and
// a backslash before any other character stands for that character. What
// comes out is printed through printable, which writes each control
// character as an escape again.
const QUOTED = /^(['"`])(.*)\1$/s;
const INSPECT = /\\(?:x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4})|([^]))/g;
const SHORT = {b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', 0: '\0'};
const unquote = (v) => {
  const m = QUOTED.exec(v);
  if (!m) return v;
  return m[2].replace(INSPECT, (_, x, u, c) => (x || u ? String.fromCharCode(parseInt(x || u, 16)) : (SHORT[c] ?? c)));
};
// Node's TAP reporter writes a backslash in a name or a "#" line as two, and
// "#" as "\#". A control character it writes as an escape (a tab as "\t", in
// Node 22.23.5 then with its backslash doubled), which is left as text.
const untap = (s) => s.replace(/\\([\\#])/g, '$1');

// The lines of `text`, split at each LF. When every LF in it has a CR
// before it, as in a text written with CRLF throughout, that CR is taken off
// too; any other CR stays in its line, where printable shows it as \u000d.
function splitLines(text) {
  const s = String(text);
  const crlf = s.includes('\n') && !/(?:^|[^\r])\n/.test(s);
  return s.split(crlf ? '\r\n' : '\n');
}

// {counts, failing, todo, printed, headers}: counts is null when no "# pass N" line
// follows the run's top-level plan line ("1..N"), which Node prints just
// before its counts. `printed` is every "#" line shown with no failing test
// or file, and `headers` the index of each line read as Node's header for
// the entry after it, which is not shown.
// Each failing test has its name (with its parents' names), its error lines
// and its "#" lines. A parent that failed only because a subtest did is left
// out, as its subtests are listed. A failing todo test is in `todo`, the same
// way: Node doesn't count it as a failure.
//
// A test file that crashed (a syntax error, or process.exit in a test) is one
// top-level failing test named for the file, with an exitCode or a signal
// field in its YAML and the error "test failed". Node 22 and 24 print both
// fields, one of them ~; Node 18.19.1 prints only the one that is set, so a
// file ended by a signal has a signal field and no exitCode (seen on Node
// 18.19.1, 22.23.5 and 24.22.3; none of the three prints either field for a
// test whose error has its own signal or exitCode property). A file that
// never ended (an open timer) is one too once it is stopped: on Node 22, by
// --test-timeout, with the failureType testTimeoutFailure and a location at
// line 1, column 1 of that file; on Node 24, and on Node 18, which has no
// --test-timeout, by fileLimit, as a file that exited, after
// FILE_LIMIT_MARK's line (seen on Node 18.19.1, 22.23.5 and 24.22.3). Its
// reason is what the file printed, which comes as top-level "#" lines before
// that entry: before the file's own tests, or between them, but never after
// the entry, as the file has ended. TAP doesn't say which file printed a "#"
// line, so such a file gets every top-level "#" line since the last such
// file, and is marked `file`. Those lines can be an earlier file's: a passing
// test's t.diagnostic lines come after its entry, and so does what a file
// prints once its tests have ended (Node 22.23.5's TAP).
export function readTap(text) {
  const lines = splitLines(text);
  let counts = null;
  const failing = [];
  const todo = [];
  const path = [];
  // Top-level "#" lines since the last crashed file, and the index of each.
  let loose = [];
  let looseAt = [];
  // The indexes of the "#" lines shown with a failing test or a file.
  const shown = new Set();
  let plan = -1;
  // A "# Subtest: X" line is Node's header for the next entry at its indent
  // only when that entry is X's, and each entry has one header: the last such
  // line before it. A file that prints "Subtest: X" gets the same "#" line at
  // column 0, and a test's t.diagnostic("Subtest: X") gets it at the test's
  // indent. Both can come before Node's header for X, after an earlier entry
  // at that indent: a file's printed lines come before the header of the test
  // that printed them, and a test's "#" lines come after its own entry
  // (Node 22.23.5's TAP). Worked out from the end: `open[d]` is the next entry
  // at indent d, with a todo or skip directive taken off, and whether a line
  // has been paired with it yet.
  const isHeader = new Array(lines.length).fill(false);
  const open = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const h = SUBTEST.exec(lines[i]);
    const o = h && open[h[1].length / 4];
    if (o && !o.paired && o.title === h[2]) {
      o.paired = true;
      isHeader[i] = true;
    }
    const e = ENTRY.exec(lines[i]);
    if (e) {
      open.length = e[1].length / 4;
      open.push({title: e[2].replace(DIRECTIVE, ''), paired: false});
    }
  }
  const header = (i) => isHeader[i];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('# ') && !header(i)) {
      loose.push(untap(line.slice(2)));
      looseAt.push(i);
    }
    if (PLAN.test(line)) {
      counts = {};
      plan = i;
      continue;
    }
    let m = COUNT.exec(line);
    if (m) {
      if (counts) counts[m[1]] = Number(m[2]);
      continue;
    }
    m = header(i) ? SUBTEST.exec(line) : null;
    if (m) {
      path.length = m[1].length / 4;
      path.push(untap(m[2]));
      continue;
    }
    m = NOT_OK.exec(line);
    if (!m) continue;
    const [, indent, title] = m;
    const t = {name: [...path.slice(0, indent.length / 4), untap(title)].join(' > '), error: [], yaml: [], diagnostics: [], failureType: '', file: false, took: null};
    let exited = false;
    let location = '';
    // Its YAML block: lines that start with its indent and two spaces. Its
    // first error field is read into `error`; every other line of the block
    // is kept in `yaml` as Node printed it, without the block's indent.
    const inner = `${indent}  `;
    let j = i + 1;
    if (lines[j] === `${inner}---`) {
      for (j++; j < lines.length && lines[j].startsWith(inner) && lines[j] !== `${inner}...`; j++) {
        const f = FIELD.exec(lines[j].slice(inner.length));
        if (f?.[1] === 'failureType') t.failureType = unquote(f[2]);
        if (f?.[1] === 'exitCode' || f?.[1] === 'signal') exited = true;
        if (f?.[1] === 'location') location = unquote(f[2]);
        if (f?.[1] === 'duration_ms' && Number.isFinite(Number(f[2]))) t.took = Number(f[2]) / 1000;
        if (f?.[1] !== 'error' || t.error.length) {
          t.yaml.push(lines[j].slice(inner.length));
          continue;
        }
        if (!BLOCK.test(f[2])) t.error.push(unquote(f[2]));
        else for (; j + 1 < lines.length && lines[j + 1].startsWith(`${inner}  `); j++) t.error.push(lines[j + 1].slice(inner.length + 2));
      }
      if (lines[j] === `${inner}...`) j++;
    }
    const file = indent === '' && (exited || (t.failureType === 'testTimeoutFailure' && wholeFile(location, untap(title))));
    if (file) {
      t.file = true;
      t.location = location;
      t.diagnostics = loose;
      for (const k of looseAt) shown.add(k);
      loose = [];
      looseAt = [];
    }
    const mine = [];
    // Then its "#" lines, at its own indent, up to the next test's "# Subtest:".
    // The lines after a crashed file are the next file's, left to the loop.
    for (; !file && j < lines.length && lines[j].startsWith(`${indent}# `) && !header(j); j++) {
      const d = untap(lines[j].slice(indent.length + 2));
      t.diagnostics.push(d);
      mine.push(j);
      if (indent === '') {
        loose.push(d);
        looseAt.push(j);
      }
    }
    i = j - 1;
    // A parent that failed only because a subtest did is not shown, so
    // neither are its lines here. A failing todo test is shown apart, as Node
    // doesn't count it as a failure.
    if (t.failureType !== 'subtestsFailed') {
      (TODO.test(title) ? todo : failing).push(t);
      for (const k of mine) shown.add(k);
    }
  }
  // Every "#" line, at any indent, that is not a header and is shown with no
  // failing test or file: what a passing test printed, or what came after
  // the last crashed file. Node's own counts after the top-level plan, and
  // its "# duration_ms" there, are left out, as the counts are the result.
  const printed = [];
  for (let k = 0; k < lines.length; k++) {
    const m = /^((?: {4})*)# (.*)$/s.exec(lines[k]);
    if (!m || shown.has(k) || header(k)) continue;
    if (k > plan && plan >= 0 && m[1] === '' && (COUNT.test(lines[k]) || /^# duration_ms \S+$/s.test(lines[k]))) continue;
    printed.push(`${m[1]}# ${untap(m[2])}`);
  }
  return {counts: counts && counts.pass !== undefined ? counts : null, failing, todo, printed, headers: lines.flatMap((_, i) => (isHeader[i] ? [i] : []))};
}

// A location that names a whole file: the file named `name` (a path from the
// run's folder, with / or \ between its parts), at line 1, column 1.
function wholeFile(location, name) {
  const m = /^(.*):1:1$/s.exec(location);
  if (!m || name === '') return false;
  const at = m[1].replace(/^file:\/\//, '');
  const slash = String.fromCharCode(92);
  return at === name || at.endsWith(`/${name}`) || at.endsWith(`${slash}${name}`);
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu;
const HIDDEN_ONE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
const escape = (c) => {
  const n = c.codePointAt(0);
  return n > 0xffff ? `\\u{${n.toString(16)}}` : `\\u${n.toString(16).padStart(4, '0')}`;
};
// The text as it is safe to print on one line: each control, format, line or
// paragraph separator and lone surrogate as an escape. Nothing is cut. It is
// escaped a part of 2^20 UTF-16 units at a time, a pair of surrogates kept in
// one part: V8 can't hold the list of matches of one replace over a long line
// of control characters, which at 64 MiB ended the process.
const PART = 2 ** 20;
export function printable(text) {
  const s = String(text);
  if (!HIDDEN_ONE.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; ) {
    let end = Math.min(i + PART, s.length);
    const last = s.charCodeAt(end - 1);
    if (end < s.length && last >= 0xd800 && last <= 0xdbff) end++;
    out += s.slice(i, end).replace(HIDDEN, escape);
    i = end;
  }
  return out;
}

// The full paths of the files fileLimit stopped in a run: each path that a
// FILE_LIMIT_MARK line names, in any "#" line of the run's TAP (`tap`, what
// readTap returns) or any line of its stderr. The whole run is read, not
// only a file's own entry, as TAP doesn't say which file printed a "#" line,
// so a stopped file's line can come under another file's entry, or under a
// test of its own (seen on Node 24.22.3). The mark is looked for anywhere in
// a line, not only at its start: the worker writes a newline before it, but
// a line can still begin with what the file wrote just before.
function stoppedFiles(tap, stderr) {
  const lines = [...[...tap.failing, ...tap.todo].flatMap((t) => t.diagnostics), ...tap.printed.map((l) => l.replace(/^(?: {4})*# /s, '')), ...outputLines(stderr ?? '')];
  const out = new Set();
  for (const l of lines) {
    const mark = l.indexOf(FILE_LIMIT_MARK);
    const at = mark >= 0 ? l.indexOf(FILE_LIMIT_AT, mark) : -1;
    if (at >= 0) out.add(l.slice(at + FILE_LIMIT_AT.length));
  }
  return out;
}

// Whether a file's entry is one fileLimit stopped: the file its location
// names is in `stopped` (stoppedFiles). An entry with no location is named
// by the file's full path, which is then the one looked for: Node 18.18.0
// prints no location field at all (seen 2026-12-13; 18.19.0 and 18.19.1 do),
// and names a file's own entry by its full path, as stoppedFiles has it.
function stoppedAtLimit(t, stopped) {
  if (!t.location) return stopped.has(t.name);
  const at = locationFile(t.location);
  return at !== '' && stopped.has(at);
}

// Every failing test, each with every line of its error, every other line of
// its YAML as Node printed it (its stack, the expected and actual values of
// an assertion, a crashed file's exit code), and every "#" line it printed,
// whole. A crashed, timed-out or stopped file's
// "#" lines are all the top-level ones since the last such file, which can
// begin with an earlier file's (readTap says when). Then, when `rerun` is
// given, what the file printed when it was run again on its own: `rerun`
// takes the file's name, the location its entry gives and, for a file that
// crashed, how many seconds it ran then, and returns {how, lines}, `how`
// saying how that run ended and `lines` all it printed. A file stopped at its
// time limit, by Node or by fileLimit (`stopped`, stoppedFiles), is run
// again for the plain rerun limit, not for twice the time it ran
// (rerunLimit).
function failureLines(failing, rerun, stopped = new Set()) {
  const out = [];
  for (const t of failing) {
    out.push(`not ok: ${t.name}`);
    for (const l of t.error) out.push(`  error: ${l}`);
    for (const l of t.yaml) out.push(`  ${l}`);
    for (const l of t.diagnostics) out.push(`  # ${l}`);
    if (!t.file || !rerun) continue;
    const again = rerun(t.name, t.location ?? '', t.failureType === 'testTimeoutFailure' || stoppedAtLimit(t, stopped) ? null : t.took);
    out.push(`  run again on its own: ${again.how}`);
    for (const l of again.lines) out.push(`  | ${l}`);
  }
  return out.map((l) => printable(l));
}

// What the release check records for a run: PASS only when it exited 0 and
// its counts show no failure. `detail` is one line; `lines` go below it.
// `status` is the exit code, or null when the run has none, and `signal` the
// signal that ended it then, if one did. `rerun` is failureLines'.
export function tapRecord(stdout, status, stderr = '', signal = null, rerun = null) {
  const tap = readTap(stdout);
  const {counts, failing, todo, printed} = tap;
  const exit = status !== null ? `exit ${status}` : signal ? `no exit code, ${printable(signal)}` : 'no exit code';
  if (!counts) return {status: 'FAIL', detail: `no result: no "# pass N" line in its output (${exit})`, lines: everything(stdout, stderr, tap, rerun)};
  const n = (k) => counts[k] ?? '?';
  const ok = status === 0 && counts.fail === 0;
  // A test that timed out counts as cancelled, not failed, and a run can
  // exit non-zero with no test failed: each is named, so a FAIL never shows
  // only clean counts.
  const cancelled = counts.cancelled ? `, ${counts.cancelled} cancelled` : '';
  // Node counts a todo test apart from pass and fail, so a run with one says
  // so, or its counts would not add up to its tests.
  const todoCount = counts.todo ? `, ${counts.todo} todo` : '';
  const detail = `${n('pass')} pass, ${n('fail')} fail${cancelled}, ${n('skipped')} skipped${todoCount}${status === 0 ? '' : ` (${exit})`}`;
  if (ok) return {status: 'PASS', detail, lines: []};
  // A failed run shows, after its failing tests, each failing todo test the
  // same way, then every other "#" line in it and its stderr, whole.
  const lines = failureLines(failing, rerun, stoppedFiles(tap, stderr));
  if (todo.length) lines.push("failing todo tests, which Node doesn't count as failures:", ...failureLines(todo, null));
  if (printed.length) lines.push('other "#" lines in the run, each shown here only:', ...printed.map((l) => printable(`  ${l}`)));
  const err = outputLines(stderr ?? '');
  if (err.length) lines.push("the runner's stderr:", ...err.map((l) => printable(`  ${l}`)));
  return {status: 'FAIL', detail, lines};
}

// A run with no result, or one that was stopped: its failing tests as far as
// it got, each crashed file run again, then every line it printed, stdout
// then stderr, as it came. `tap` is what readTap returns for `stdout`.
function everything(stdout, stderr, tap, rerun) {
  const all = [...outputLines(stdout ?? ''), ...outputLines(stderr ?? '')].map((l) => printable(l));
  if (!tap.failing.length) return all;
  return [...failureLines(tap.failing, rerun, stoppedFiles(tap, stderr)), 'every line it printed, stdout then stderr:', ...all];
}

// A saver for failed runs' output: each goes into one new folder in `base`
// (the OS temp folder), made when the first is saved. The run's stdout goes
// into `file`, and its stderr, when it has any, into `file` with
// ".stderr.txt" added. A stdout of null, one too long to read, is not saved:
// it is kept in its own file, which the run's line names. Each file is new: wx fails on a name that is already
// there. It returns the text the check's line ends with.
export function runSaver(base = tmpdir()) {
  let folder;
  const one = (what, path, text) => {
    try {
      folder ??= mkdtempSync(join(base, 'release-check-'));
      writeFileSync(join(folder, path), text, {flag: 'wx'});
      return `; ${what} in ${join(folder, path)}`;
    } catch (e) {
      return `; ${what} not saved: ${e.code || e.message}`;
    }
  };
  return (file, stdout, stderr = '') => `${stdout === null ? '' : one('TAP', file, stdout ?? '')}${stderr ? one('stderr', `${file}.stderr.txt`, stderr) : ''}`;
}

// A node --test run as the release check records it: its counts, and for a
// failure, what each failing test printed. `r` is spawnSync's result, `file`
// the name its output is saved under, and `save` a runSaver. `read` is the
// output to read, when it differs from what is saved, which is `r`'s as it
// came. `rerun` runs a crashed file again on its own (failureLines).
export function testResult(prefix, r, file, save, read = r, rerun = null) {
  const t = tapRecord(read.stdout ?? '', r.status, read.stderr ?? '', r.signal ?? null, rerun);
  return {status: t.status, detail: `${prefix}${t.detail}${t.status === 'PASS' ? '' : save(file, r.stdout, r.stderr)}`, lines: t.lines};
}

// spawnSync gives an error both when the run never started and when it
// stopped the run at its time limit (ETIMEDOUT). That run did run: what it
// printed by then is saved, and every failing test in it is shown, with a
// crashed file run again. The output goes into files, not a buffer, so no
// size stops a run. `read` is the output to read, as in testResult.
function spawnError(prefix, r, file, save, rerun = null, read = r) {
  if (r.error.code !== 'ETIMEDOUT') return {status: 'FAIL', detail: `${prefix}did not run: ${r.error.message}`, lines: []};
  return {status: 'FAIL', detail: `${prefix}stopped: it ran past its time limit (ETIMEDOUT)${save(file, r.stdout, r.stderr)}`, lines: everything(read.stdout, read.stderr, readTap(read.stdout ?? ''), rerun)};
}

// The release check's own node --test run, in the repo. `rerun` is
// localRerun's, or null.
export function localResult(r, save, rerun = null) {
  const file = `node-test-${process.platform}.tap`;
  if (r.error) return spawnError('', r, file, save, rerun);
  return testResult('', r, file, save, r, rerun);
}

// How a run of one file on its own ended, from spawnSync's result and how
// many milliseconds it took. An exit code in `stopped` (timeout's 124, or 137
// when it had to send SIGKILL) is the time limit only when the run took the
// whole limit: a file can exit with 124 on its own, or be killed with 137.
function ended(r, seconds, ms, stopped = []) {
  if (r.error?.code === 'ETIMEDOUT' || (stopped.includes(r.status) && ms >= seconds * 1000)) return `stopped after ${seconds} seconds`;
  if (r.error) return `did not run: ${r.error.message}`;
  return r.status !== null ? `exit ${r.status}` : `no exit code, ${r.signal}`;
}

// How long a file run again on its own may take: `seconds`, or for a file
// that crashed after running longer than half that, twice as long as it ran
// then, so that it can reach its crash again. A file that timed out gets
// `seconds`: it never ended, so a longer run would show only more of the same.
export const rerunLimit = (seconds, took) => (took > 0 ? Math.max(seconds, Math.ceil(took * 2)) : seconds);

// How many seconds all the files run again in one run may take together, so
// that a run where many files crashed late, or hung, can't hold the release
// check for hours.
export const RERUN_BUDGET_SECONDS = 1800;

// The share of `budget` seconds left to the files run again: `limit` gives a
// file's limit, what it would get, cut to the whole seconds left; `time`
// runs one and takes the time it took off; `out` is the line for a file not
// run once it is spent.
function spent(budget) {
  let used = 0;
  return {
    limit: (want) => Math.min(want, Math.floor(budget - used)),
    time: (go) => {
      const start = Date.now();
      try {
        return go();
      } finally {
        used += (Date.now() - start) / 1000;
      }
    },
    out: (file) => ({how: `not run again: the ${budget} seconds for running files again were spent before ${file}`, lines: []}),
  };
}

// How many bytes of one output the report reads: a run's stdout or stderr,
// or a file's output run again. Each character can be shown as an escape of
// six (\u0000), and V8 holds a string of at most 2^29 - 24 units, so the
// longest line of 64 MiB is shown whole. A larger output is not read: it is
// kept in its temp file, which the report names.
export const READ_LIMIT = 64 * 1024 * 1024;

// Runs `cmd` with its output into new files in a new temp folder: stdout and
// stderr into one file when `together`, so their lines keep the order they
// were printed in, which two pipes would lose, or into one file each. A file
// on disk, not a pipe, so no size stops the run, and a process the run left
// behind can't hold it open. Returns spawnSync's result, the milliseconds it
// took, the text of each file, or null for one over `read` bytes or one that
// can't be read, and a note for each such file, which is kept and named.
// The folder is removed when every file was read; one that can't be removed
// is named.
export function capture(run, cmd, args, options, together, read = READ_LIMIT) {
  const dir = mkdtempSync(join(tmpdir(), 'release-check-run-'));
  const names = together ? ['output'] : ['stdout', 'stderr'];
  const paths = names.map((n) => join(dir, `${n}.txt`));
  const notes = [];
  let keep = false;
  try {
    const fds = paths.map((p) => openSync(p, 'w'));
    const start = Date.now();
    let r;
    try {
      r = run(cmd, args, {...options, stdio: [options.input === undefined ? 'ignore' : 'pipe', fds[0], fds.at(-1)]});
    } finally {
      for (const fd of fds) closeSync(fd);
    }
    const ms = Date.now() - start;
    const texts = paths.map((path, i) => {
      let size = null;
      let why = `over the ${read} bytes the report reads`;
      try {
        size = statSync(path).size;
        if (size <= read) return readFileSync(path, 'utf8');
      } catch (e) {
        why = e.code || e.message;
      }
      keep = true;
      notes.push(`; its ${names[i]}${size === null ? '' : ` (${size} bytes)`} is not read here (${why}), so it is kept in ${path}`);
      return null;
    });
    return {r, ms, texts, notes};
  } finally {
    if (!keep) {
      try {
        rmSync(dir, {recursive: true, force: true});
      } catch (e) {
        notes.push(`; its temp folder ${dir} could not be removed (${e.code || e.message})`);
      }
    }
  }
}

// What a file run again on its own printed, from capture into one file:
// {how, lines}, `how` from `how` (given spawnSync's result and the
// milliseconds it took) with capture's notes and any processes the run left
// (groupSpawnSync) after it, and `lines` every line of the output. `clean`
// gives the text to read and a note on what it took out, which `how` names.
function runToFile(run, cmd, args, options, how, clean = (text) => ({text, note: ''})) {
  const {r, ms, texts, notes} = capture(run, cmd, args, options, true);
  const c = texts[0] === null ? {text: '', note: ''} : clean(texts[0]);
  return {how: `${how(r, ms)}${r.left ?? ''}${c.note}${notes.join('')}`, lines: outputLines(c.text)};
}

// WSL's output as the report reads it: NUL taken out, as wsl.exe writes its
// own messages in UTF-16, and a CR before a newline, as those messages end
// their lines with CRLF while node's end with LF. Any other CR stays, and is
// shown as an escape. `note` says how many of each were taken out, or is ''
// when none was; what is saved keeps them.
export function wslClean(s) {
  const raw = s ?? '';
  const nul = raw.split('\0').length - 1;
  const text = raw.replace(/\0/g, '');
  const cr = text.split('\r\n').length - 1;
  const what = [nul && `${nul} NUL`, cr && `${cr} CR before a newline`].filter(Boolean).join(' and ');
  return {text: text.replace(/\r\n/g, '\n'), note: what ? `; ${what} taken out of its output before it was read` : ''};
}

// A file's output when run again on its own, as the report reads it: a CR
// before a newline taken out. On GitHub's Windows runner (Node 22 and 24,
// 2026-12-12) an uncaught error's lines came with CRLF and the file's other
// lines with LF, so one output mixed both, and splitLines then keeps every
// CR. `note` says how many, as wslClean's does. Any other CR
// stays, and is shown as an escape.
export function rerunClean(s) {
  const text = s ?? '';
  const cr = text.split('\r\n').length - 1;
  return {text: text.replace(/\r\n/g, '\n'), note: cr ? `; ${cr} CR before a newline taken out of its output before it was read` : ''};
}

// The script groupSpawnSync runs a command under: node -e, with `--` and the
// command after it. It starts the command in its own process group, the one
// spawnSync made for it, and passes on how the command ended: its exit code,
// or the signal that ended it, sent to itself (SIGUSR1 and SIGPIPE, which
// Node doesn't die of, as 128 plus the signal's number). Every 200 ms it
// checks that the release check is still its parent; once it isn't, as after
// Ctrl-C, which stops the release check but reaches no process outside its
// group, it kills its whole group with SIGKILL. It writes the command's pid
// to fd 3, so that a command spawnSync stopped at its time limit, with this
// script, is not counted as a process the command left.
export const GROUP_SCRIPT = [
  "const {spawn} = require('node:child_process');",
  "const {signals} = require('node:os').constants;",
  'const parent = process.ppid;',
  "const child = spawn(process.argv[1], process.argv.slice(2), {stdio: ['inherit', 'inherit', 'inherit']});",
  "if (child.pid) require('node:fs').writeSync(3, String(child.pid));",
  "const watch = setInterval(() => { if (process.ppid !== parent) process.kill(0, 'SIGKILL'); }, 200);",
  "child.on('error', (e) => { process.stderr.write(`${e.message}\\n`); process.exit(127); });",
  "child.on('exit', (code, signal) => {",
  '  clearInterval(watch);',
  '  if (signal === null) process.exit(code);',
  "  if (!['SIGUSR1', 'SIGPIPE'].includes(signal)) process.kill(process.pid, signal);",
  '  setTimeout(() => process.exit(128 + signals[signal]), 1000);',
  '});',
].join('\n');

// The processes in process group `pgid` that have not ended (a zombie, ended
// but not yet waited for, is not counted), as {pid, name}, or null when ps
// can't list them.
export function leftInGroup(pgid, run = spawnSync) {
  const r = run('ps', ['-A', '-o', 'pid=,pgid=,stat=,comm='], {encoding: 'utf8'});
  if (r.error || r.status !== 0) return null;
  const out = [];
  for (const l of String(r.stdout).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l);
    if (m && Number(m[2]) === pgid && !m[3].startsWith('Z')) out.push({pid: Number(m[1]), name: m[4]});
  }
  return out;
}

// spawnSync, with the run in a process group of its own on Linux and macOS
// (GROUP_SCRIPT), so that once it ends every process it started and left
// running is found and killed with SIGKILL, and the result's `left` names
// them. A test file can start a process that outlives it, and spawnSync's
// time limit kills only the process it started. On Windows it is spawnSync.
// spawnSync waits until every process that holds one of its pipes closes it,
// so a process left running that holds one holds the run: the release check
// gives the run files, not pipes (capture).
export function groupSpawnSync(cmd, args = [], options = {}) {
  if (process.platform === 'win32') return spawnSync(cmd, args, options);
  const io = options.stdio ?? 'pipe';
  const stdio = [...(typeof io === 'string' ? [io, io, io] : io), 'pipe'];
  const r = spawnSync(process.execPath, ['-e', GROUP_SCRIPT, '--', cmd, ...args], {...options, stdio, detached: true});
  if (!r.pid) return r;
  const own = Number(String(r.output?.[3] ?? ''));
  const left = leftInGroup(r.pid)?.filter((p) => p.pid !== own) ?? null;
  try {
    process.kill(-r.pid, 'SIGKILL');
  } catch {
    // The group has no process left.
  }
  if (left === null) return {...r, left: '; ps could not list the processes it started, so its process group was sent SIGKILL'};
  const n = left.length === 1 ? '1 process it started was' : `${left.length} processes it started were`;
  return left.length ? {...r, left: `; ${n} still running when it ended, and stopped: ${left.map((p) => p.name).join(', ')}`} : r;
}

// Every line of a run's output, the last newline off (splitLines).
export const outputLines = (text) => {
  const lines = splitLines(text);
  if (lines.at(-1) === '') lines.pop();
  return lines;
};

// The file a whole-file entry's location names ("<path>:1:1", the path
// absolute in the run's folder), or '' when it names none.
function locationFile(location) {
  const m = /^(.*):1:1$/s.exec(location);
  return m ? m[1].replace(/^file:\/\//, '') : '';
}

// Runs a crashed or timed-out file again on its own in `root`, the repo:
// `node <file>`, stopped after `seconds` (rerunLimit), with SIGKILL, which a
// file can't catch, and with the repo as its working folder, as in the run.
// Node's test runner can drop the end of a long output when a file exits
// (PLAYBOOK.md, "Reading a failed release check"); run alone, the file prints
// it all. The file is the one the entry's location names, from the repo when
// the location is not a full path, or with no location, the one its name
// names: a test that is not a file can be named like another file. Its real path must be a file inside the repo's real
// path, or it is not run, and it is named by its full path, which node can't
// take as an option. The run ends when the file does: a process the file
// started and left running is not waited for, and what it prints later is
// not in the output: groupSpawnSync stops it and names it. All the files run
// again share `budget` seconds: each gets what is left of it at most, and once
// it is spent a file is not run.
export function localRerun(root, seconds = 60, run = groupSpawnSync, budget = RERUN_BUDGET_SECONDS) {
  const left = spent(budget);
  return (name, location = '', took = null) => {
    const refused = {how: 'not run: not a file in the repo', lines: []};
    let path;
    let rel;
    try {
      const base = realpathSync(root);
      const at = locationFile(location);
      path = realpathSync(resolve(root, at || name));
      rel = relative(base, path);
    } catch {
      return refused;
    }
    if (rel.split(/[\\/]/)[0] === '..' || isAbsolute(rel) || !statSync(path).isFile()) return refused;
    const limit = left.limit(rerunLimit(seconds, took));
    if (limit < 1) return left.out(rel);
    // Without NODE_TEST_CONTEXT, which a run under node --test sets: with
    // it, node:test in the file would print for a parent runner, not text.
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    return left.time(() => runToFile(run, process.execPath, [path], {cwd: root, env, timeout: limit * 1000, killSignal: 'SIGKILL'}, (r, ms) => `node ${rel}, ${ended(r, limit, ms)}`, rerunClean));
  };
}

// A check the release check runs that is not a node --test run, as it records
// it: {status, detail, lines}. Its stdout and stderr go into one file
// (capture), so their lines keep the order they were printed in and no
// buffer cuts them, and every line is shown, blank ones too. A command that
// is not there is SKIPPED: spawn's ENOENT, or with `shell`, the shell's own
// "not recognized" or "not found" and a non-zero exit. A command that could
// not start for any other reason is a failure that says why.
export function commandResult(cmd, args, options = {}, run = spawnSync) {
  const {r, texts, notes} = capture(run, cmd, args, options, true);
  const out = texts[0] ?? '';
  if (r.error?.code === 'ENOENT' || (options.shell && /not recognized|not found/.test(out) && r.status !== 0)) return {status: 'SKIPPED', detail: `${cmd} not found`, lines: []};
  const how = r.error ? `did not run: ${r.error.message}` : `exit ${r.status ?? `none, ${r.signal}`}`;
  return {status: !r.error && r.status === 0 ? 'PASS' : 'FAIL', detail: `${how}${notes.join('')}`, lines: outputLines(out).map((l) => printable(l))};
}

// The script WSL runs: it copies the working tree's files into a new folder on
// WSL's own file system and runs node --test there. The file list comes on
// stdin, one name per NUL. Nothing from the repo is put into the script's
// text: the folder is its first argument, its second, when given, is node's
// --test-timeout in milliseconds, and its third, when given, the module node
// loads first in each test file (fileLimit), which needs Node 18.18.0 or
// later in WSL. Node has --test-timeout only from 20.11.0 and 21.2.0 (Node's
// doc/api/cli.md), and an older node stops at it ("bad option") before it
// runs a test. So the script first asks the node in WSL whether it takes
// --test-timeout. Only node's own "bad option: --test-timeout" (node.cc in
// 18.19.1) counts as a no: a node that fails for another reason keeps the
// flag, and its run fails as it would have. If it doesn't, the run goes on
// without it, and the script
// prints NO_TEST_TIMEOUT to stderr, which the report's detail then shows
// (wslResult): each file still has its own limit, and the run its own.
// Codex's review of PR 53 found this on Node 18.20.8. Only the TAP goes to
// stdout; the script's own lines go to stderr. It looks for node first, so
// that nothing it runs can print to stderr before "no node in WSL". With no
// node it still reads all its stdin, with the shell's own read, before it
// exits: an exit before the list is read stops spawnSync's write with EPIPE,
// and the run would read as not run instead of a skip.
export const NO_TEST_TIMEOUT = "this node has no --test-timeout, so no test has a time limit of its own; each test file still has its own limit, and the whole run has its limit";
// Whether `node` takes --test-timeout, asked the way LINUX_SCRIPT asks the
// node in WSL: false only when node refuses the flag with its own "bad
// option: --test-timeout" line, as a node older than 20.11.0 does (seen on
// Node 18.19.1: exit 9, before it runs anything). Any other end, such as a
// node that can't be started or fails for another reason, is a yes, so the
// run keeps the flag and fails as it would have. `run` is spawnSync, or a
// stand-in in a test. The release check's own run (localTestRun) and
// dev/mutants.mjs ask this of the node they run in; before this, both passed
// the flag to every node, and on Node 18.19.1 every run stopped at it.
export function takesTestTimeout(node = process.execPath, run = spawnSync) {
  const r = run(node, ['--test-timeout=1', '-e', '0'], {encoding: 'utf8', timeout: 60000});
  return !String(r.stderr ?? '').includes('bad option: --test-timeout');
}

export const LINUX_SCRIPT = [
  'set -e',
  'command -v node >/dev/null || { while read -r _; do :; done; echo "no node in WSL" >&2; exit 127; }',
  'D=$(mktemp -d)',
  'trap \'rm -rf "$D"\' EXIT',
  'cd "$1"',
  'tar -cf - --null -T - | tar -xf - -C "$D"',
  'cd "$D"',
  'echo "node $(node --version)" >&2',
  'T=$2',
  `if [ -n "$T" ]; then case "$(node --test-timeout=1 -e 0 2>&1 || :)" in *"bad option: --test-timeout"*) echo "${NO_TEST_TIMEOUT}" >&2; T= ;; esac; fi`,
  'node ${3:+"--import=$3"} --test --test-reporter=tap ${T:+"--test-timeout=$T"}',
].join('\n');

// The script WSL runs a crashed file again with, on its own: in the repo's
// folder as WSL sees it ($1), the file ($2, a name from that folder) for at
// most $3 seconds, then SIGKILL 5 seconds later if it ignored the first
// signal, with its stderr into its stdout so their lines keep their order.
// Nothing from the repo is put into its text. A folder it can't enter ends it
// with cd's own error. The file's real path must be a file inside the
// folder's real path, as for localRerun, or it is not run: a listed name can
// be a link out of the repo. That folder is the repo's own on Windows, not the
// copy the run used, so files git ignores are there too. Without coreutils'
// timeout, it runs with no time limit in WSL, and the release check's own
// limit stops wsl.exe.
export const RERUN_SCRIPT = [
  'cd "$1" 2>&1 || exit',
  'here=$(pwd -P)',
  'file=$(realpath "./$2" 2>&1) || { echo "$file"; exit 1; }',
  'case "$file" in "$here"/*) ;; *) echo "not run: $2 is not in the repo\'s folder"; exit 1 ;; esac',
  '[ -f "$file" ] || { echo "not run: $2 is not a file"; exit 1; }',
  'command -v timeout >/dev/null && exec timeout -k 5 "$3" node -- "$file" 2>&1',
  'exec node -- "$file" 2>&1',
].join('\n');

// Runs a file that crashed in the WSL run again on its own, with
// RERUN_SCRIPT, for rerunLimit's seconds, from the repo's folder on Windows
// as WSL sees it (`where`), not from the copy the run used, which is gone.
// `files` holds the names the copy was made from. The file is the longest of
// them that the entry's location is, or for a full path ends with after a
// folder and a "/", as the location is in the copy's folder, or with no
// location, its name: a test that is not a file can be named like another
// file. A name that is none of them is not run. wsl.exe's stdout and stderr
// go into one temp file, as localRerun's do, and the output is read through
// wslClean, as wslResult reads the run's. The files run again share
// `budget` seconds, as in localRerun.
export function wslRerun(where, files, seconds = 60, run = spawnSync, budget = RERUN_BUDGET_SECONDS) {
  const left = spent(budget);
  return (name, location = '', took = null) => {
    const at = locationFile(location);
    const named = at ? [...files].filter((f) => at === f || (at.startsWith('/') && at.length > f.length + 1 && at.endsWith(`/${f}`))).sort((a, b) => b.length - a.length)[0] : files.has(name) && name;
    if (!named) return {how: 'not run: not a file in the repo', lines: []};
    const limit = left.limit(rerunLimit(seconds, took));
    if (limit < 1) return left.out(named);
    // wsl.exe stopped by spawnSync: timeout was missing, or the run hung past it.
    const how = (r, ms) => `node ${named} in WSL, from the repo's own folder, ${r.error?.code === 'ETIMEDOUT' ? `stopped after ${limit + 30} seconds` : ended(r, limit, ms, [124, 137])}`;
    return left.time(() => runToFile(run, 'wsl', ['-e', 'sh', '-c', RERUN_SCRIPT, 'sh', where, named, String(limit)], {timeout: (limit + 30) * 1000, killSignal: 'SIGKILL'}, how, wslClean));
  };
}

// The WSL run of LINUX_SCRIPT as the release check records it. Exit 127 with
// the script's own "no node in WSL" as the last line of stderr is a skip:
// wsl.exe can print its own warnings to stderr before the script runs, and the
// script prints that line before it runs any tool, so no tool's error comes
// above it. Any other 127, such as a shell that can't find tar, is a failure.
// The output is read through wslClean, and saved as it came. An EPIPE with
// an exit status is a script that ended before it read the whole file list,
// such as at a folder it couldn't enter: it ran, so it is read as any other
// run, and the detail says the list was cut short.
export function wslResult(r, save, rerun = null) {
  const early = r.error?.code === 'EPIPE' && (r.status !== null || r.signal);
  const out = wslClean(r.stdout);
  const err = wslClean(r.stderr);
  const note = `${out.note}${err.note.replace('its output', 'its stderr')}`;
  if (r.error && !early) {
    const e = spawnError('wsl ', r, 'node-test-wsl.tap', save, rerun, {stdout: out.text, stderr: err.text});
    return {...e, detail: `${e.detail}${note}`};
  }
  const stderr = err.text;
  const last = stderr.split('\n').filter((l) => l.trim() !== '').pop();
  if (r.status === 127 && last === 'no node in WSL') return {status: 'SKIPPED', detail: 'no node in WSL', lines: []};
  const version = printable(stderr.match(/^node (v\S+)/m)?.[1] ?? 'node ?');
  const t = testResult(`WSL, ${version}: `, r, 'node-test-wsl.tap', save, {stdout: out.text, stderr}, rerun);
  // The script's own line when the node in WSL has no --test-timeout
  // (LINUX_SCRIPT): shown in the detail, so a run that passes says it too.
  const noLimit = stderr.split('\n').includes(NO_TEST_TIMEOUT) ? `; ${NO_TEST_TIMEOUT}` : '';
  return {...t, detail: `${t.detail}${noLimit}${note}${early ? '; the script ended before it read the whole file list (EPIPE)' : ''}`, ...(early ? {status: 'FAIL'} : {})};
}

// How long one test may run in the release check's node --test runs before
// Node stops it (--test-timeout), and how long one test file may run before
// it is stopped (fileLimit), so that a file that never ends is reported
// instead of holding the check forever. The slowest test took 60 seconds and
// the whole suite under 4 minutes on Linux (2026-12-11), so 30 minutes leaves
// room for a much slower machine. A file gets FILE_MARGIN_SECONDS more than a
// test. On Node 24, when a test that hangs started in its file's first
// minute, Node stops it and names it, and its file goes on. On Node 22,
// --test-timeout stops the whole file that holds such a test, and names no
// test (seen on Node 22.23.5 and 24.22.3). A test that hangs and started
// later, or a file whose tests together run past the file's limit, is
// stopped with its whole file. A process that a stopped file started and
// that still holds the file's output keeps the runner waiting, up to
// RUN_LIMIT_SECONDS (seen in a reviewer's probe, on Node 22 with Node's own
// limit too). A run that goes on past RUN_LIMIT_SECONDS, which only a stuck
// runner can, is killed by spawnSync, and groupSpawnSync then stops every
// process it left.
export const TEST_TIMEOUT_SECONDS = 1800;
export const FILE_MARGIN_SECONDS = 60;
export const RUN_LIMIT_SECONDS = 5400;

// The line a file stopped by fileLimit prints before it ends, which the
// runner shows as a "#" line: the mark, the seconds, then FILE_LIMIT_AT and
// the file's full path. A newline goes before it, so that it starts its own
// line even after text the file wrote with no newline at its end.
export const FILE_LIMIT_MARK = 'stopped by the release check after ';
export const FILE_LIMIT_AT = ', its limit for a whole file: ';

// The line a file prints when its limit could not be set (fileLimit), then
// the error. The file then runs with no limit of its own: on Node 22 its
// --test-timeout still stops it, and on Node 24 RUN_LIMIT_SECONDS does.
export const FILE_LIMIT_FAILED = 'the release check could not keep a time limit on this file: ';

// A module each test file in the release check's node --test runs loads
// first (--import), as a data: URL, so the WSL run's copy of the repo needs
// no file of its own. It stops a file that runs past `seconds`. Up to Node
// 22, --test-timeout stopped a whole file too; Node 24.0.0 made it apply to
// each test only (Node's CHANGELOG, "improve --test-timeout to be per test",
// pull request 57672), and a file with an open timer, or with no test, then
// held the run until RUN_LIMIT_SECONDS (seen on Node 24.22.3, 2026-12-12).
// The module starts a worker thread, which runs even while the file's own
// code never yields, as in a loop that never ends. At the limit the worker
// writes FILE_LIMIT_MARK's line straight to stderr and ends the file with
// SIGKILL, which no code in it can catch (Windows has no signals: there Node
// ends the process outright). Node's runner then reports the file as one
// that exited, as for a crash, and the release check runs it again on its
// own. The worker doesn't keep the file running (unref), and is given no
// --import of its own. The runner itself doesn't load the module; each file
// it starts does (seen on Node 22.23.5 and 24.22.3). The worker is started
// only where NODE_TEST_CONTEXT is child-v8, which the runner sets for each
// file it starts. A node the file starts keeps that variable unless the file
// changes its env, so one started with the file's own flags gets a limit of
// its own, counted from its own start. It is started only in the main
// thread, as a worker the file makes from a file loads the module too. When
// the worker can't be made, or fails, the file prints FILE_LIMIT_FAILED's
// line with the error and goes on with no limit of its own, so the reason
// shows in the run and no file fails for it. `seconds` must be above 0 and
// at most 2147483.647, as setTimeout runs a longer wait at once (Node's
// TimeoutOverflowWarning). Node 18.18.0 added --import (Node's CHANGELOG),
// so the WSL run needs that or later. Known limit: a path with a tab or CR
// in it stays an escape in the mark's "#" line but is read back in the
// entry's location, so the two don't match (seen in a reviewer's probe on
// Node 22.23.5 and 24.22.3), and an LF in a path splits the mark's line
// (inferred). Such a file is read as a crash and run again for twice the
// time it ran (rerunLimit), not the plain rerun limit.
export function fileLimit(seconds) {
  if (!(Number.isFinite(seconds) && seconds > 0 && seconds * 1000 <= 2 ** 31 - 1)) throw new RangeError(`fileLimit takes a number of seconds above 0 and at most 2147483.647, not ${String(seconds)}`);
  const worker = [
    "const {writeSync} = require('node:fs');",
    "const {resolve} = require('node:path');",
    "const {workerData} = require('node:worker_threads');",
    'setTimeout(() => {',
    `  const line = '\\n' + ${JSON.stringify(FILE_LIMIT_MARK)} + ${JSON.stringify(`${seconds} seconds${FILE_LIMIT_AT}`)} + resolve(workerData.file) + '\\n';`,
    '  try { writeSync(2, line); } catch {}',
    "  process.kill(workerData.pid, 'SIGKILL');",
    `}, ${seconds * 1000});`,
  ].join('\n');
  const main = [
    "import {isMainThread, Worker} from 'node:worker_threads';",
    "import {writeSync} from 'node:fs';",
    "if (isMainThread && process.env.NODE_TEST_CONTEXT === 'child-v8') {",
    `  const failed = (e) => { try { writeSync(2, ${JSON.stringify(FILE_LIMIT_FAILED)} + String(e?.message ?? e) + '\\n'); } catch {} };`,
    '  try {',
    `    const w = new Worker(${JSON.stringify(worker)}, {eval: true, execArgv: [], workerData: {pid: process.pid, file: process.argv[1] ?? ''}});`,
    "    w.on('error', failed);",
    '    w.unref();',
    '  } catch (e) {',
    '    failed(e);',
    '  }',
    '}',
  ].join('\n');
  return `data:text/javascript;base64,${Buffer.from(main).toString('base64')}`;
}

// The release check's node --test run in `root`, the repo, as it records it.
// `run` is groupSpawnSync, or a stand-in in a test; `again` is how long a file
// run again on its own may take, in seconds, and `fileSeconds` how long a
// file may run in the run (fileLimit). Its stdout and stderr go into files
// (capture), so no size stops it; the detail names one too long to read and
// any process the run left running. `timeoutFlag` says whether this node
// takes --test-timeout (takesTestTimeout); without it the run goes on with
// each file's own limit and the run's, and the detail says so.
export function localTestRun(root, save, run = groupSpawnSync, seconds = TEST_TIMEOUT_SECONDS, limit = RUN_LIMIT_SECONDS, again = 60, fileSeconds = seconds + FILE_MARGIN_SECONDS, timeoutFlag = takesTestTimeout()) {
  const args = [`--import=${fileLimit(fileSeconds)}`, '--test', '--test-reporter=tap'];
  if (timeoutFlag) args.push(`--test-timeout=${seconds * 1000}`);
  const c = capture(run, process.execPath, args, {cwd: root, timeout: limit * 1000, killSignal: 'SIGKILL'}, false);
  const t = localResult({...c.r, stdout: c.texts[0], stderr: c.texts[1]}, save, localRerun(root, again, run));
  // As in wslResult: a run with no --test-timeout says so in its detail.
  const noLimit = timeoutFlag ? '' : `; ${NO_TEST_TIMEOUT}`;
  return {...t, detail: `${t.detail}${noLimit}${c.r.left ?? ''}${c.notes.join('')}`};
}

// The release check's node --test run under WSL, from a copy of `repo`'s
// working tree (tracked and untracked files, not ignored) on WSL's own file
// system, as it records it. No WSL is a skip. `run` is spawnSync, or a
// stand-in in a test. The run's stdout and stderr go into files (capture), as
// in localTestRun, and each test file has its own time limit, as there
// (fileLimit).
export function wslTestRun(repo, save, run = spawnSync, seconds = TEST_TIMEOUT_SECONDS, limit = RUN_LIMIT_SECONDS, fileSeconds = seconds + FILE_MARGIN_SECONDS) {
  const lines = (s) => outputLines(wslClean(s).text).map((l) => printable(l));
  const where = run('wsl', ['-e', 'wslpath', '-a', '-u', repo], {encoding: 'utf8'});
  if (where.error || where.status !== 0) return {status: 'SKIPPED', detail: 'WSL not available', lines: lines(where.stderr || where.error?.message)};
  const files = run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {cwd: repo, encoding: 'utf8'});
  if (files.error || files.status !== 0) return {status: 'FAIL', detail: 'git ls-files failed', lines: lines(files.stderr || files.error?.message)};
  // The file list comes on stdin, one name per NUL (LINUX_SCRIPT).
  const linux = wslClean(where.stdout).text.trim();
  const c = capture(run, 'wsl', ['-e', 'sh', '-c', LINUX_SCRIPT, 'sh', linux, String(seconds * 1000), fileLimit(fileSeconds)], {input: files.stdout, timeout: limit * 1000, killSignal: 'SIGKILL'}, false);
  const t = wslResult({...c.r, stdout: c.texts[0], stderr: c.texts[1]}, save, wslRerun(linux, new Set(files.stdout.split('\0').filter(Boolean)), 60, run));
  return {...t, detail: `${t.detail}${c.notes.join('')}`};
}
