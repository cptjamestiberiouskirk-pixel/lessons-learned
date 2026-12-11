// Reads the TAP that `node --test --test-reporter=tap` prints, for
// dev/release-check.mjs. Node 26 prints its spec reporter even into a pipe, so
// the caller names the reporter, and a run with no "# pass N" line has no
// result (LESSONS.md "A mutant script read every mutant as passing, as Node 26
// prints spec into a pipe"). For each failing test it keeps the first lines of
// its error and the "#" lines the test printed with t.diagnostic, which for a
// growth test hold its times and ratio. Node 18.19.1 and 26.13.1 print the
// same shape. A crashed file's shape below was seen on Node 22.23.5 only.
//
// The text is split on LF only, and each line is matched whole with the s
// flag, so a U+2028 in an error stays inside its line. The lines it returns to
// print have each control, format and separator character written as an
// escape, and are capped by LIMITS. A test file's own output comes as "#"
// lines too, so a line printed by the next file can follow a failing test's
// lines and be shown with them. A file that died of an uncaught error is shown
// from that error's first line, or the location above it. A file that exited
// is shown by its last lines, or from an error it logged with its stack. The
// lines shown can be an earlier file's (readTap and failureLines say how).
//
// It also holds the parts of dev/release-check.mjs that run and record a
// node --test run, so tests/tap.test.mjs can reach them: the saver for a
// failed run's output, the record of the local run and of the WSL run, and
// the script WSL runs.

import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const LIMITS = {tests: 3, error: 3, diagnostics: 4, width: 200};

const PLAN = /^1\.\.\d+$/s;
const OK = /^ok \d+ - /s;
const COUNT = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/s;
const SUBTEST = /^((?: {4})*)# Subtest: (.*)$/s;
const NOT_OK = /^((?: {4})*)not ok \d+ - (.*)$/s;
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

// {counts, failing}: counts is null when no "# pass N" line follows the run's
// top-level plan line ("1..N"), which Node prints just before its counts.
// Each failing test has its name (with its parents' names), its error lines
// and its "#" lines. A parent that failed only because a subtest did is left
// out, as its subtests are listed, and so is a failing todo test.
//
// A test file that crashed (a syntax error, or process.exit in a test) is one
// top-level failing test named for the file, with an exitCode field in its
// YAML and the error "test failed". Its reason is what the file printed,
// which comes as top-level "#" lines before that entry: before the file's own
// tests, or between them, but never after the entry, as the file has ended.
// TAP doesn't say which file printed a "#" line, so a crashed file gets every
// top-level "#" line since the last crashed file, and is marked `file`. Its
// own lines are in the last run of "#" lines between two top-level entries:
// after the last entry before its own (`after` is true), or, when there are
// none there because it passed a test first, the last run before that test.
// `own` is where that run starts. The run can begin with an earlier file's
// lines: a passing test's t.diagnostic lines come after its entry, and so
// does what a file prints once its tests have ended (Node 22.23.5's TAP). So
// failureLines shows the run from its end.
export function readTap(text) {
  const lines = String(text).split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  let counts = null;
  const failing = [];
  const path = [];
  // Top-level "#" lines since the last crashed file; where the ones after the
  // last top-level entry start, and where the last run before that started.
  let loose = [];
  let last = 0;
  let run = 0;
  const entry = () => {
    if (loose.length > last) run = last;
    last = loose.length;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('# ') && !SUBTEST.test(line)) loose.push(untap(line.slice(2)));
    if (OK.test(line)) entry();
    if (PLAN.test(line)) {
      counts = {};
      continue;
    }
    let m = COUNT.exec(line);
    if (m) {
      if (counts) counts[m[1]] = Number(m[2]);
      continue;
    }
    m = SUBTEST.exec(line);
    if (m) {
      path.length = m[1].length / 4;
      path.push(untap(m[2]));
      continue;
    }
    m = NOT_OK.exec(line);
    if (!m) continue;
    const [, indent, title] = m;
    const t = {name: [...path.slice(0, indent.length / 4), untap(title)].join(' > '), error: [], diagnostics: [], own: 0, after: false, failureType: '', file: false};
    let file = false;
    // Its YAML block: lines that start with its indent and two spaces.
    const inner = `${indent}  `;
    let j = i + 1;
    if (lines[j] === `${inner}---`) {
      for (j++; j < lines.length && lines[j].startsWith(inner) && lines[j] !== `${inner}...`; j++) {
        const f = FIELD.exec(lines[j].slice(inner.length));
        if (!f) continue;
        if (f[1] === 'failureType') t.failureType = unquote(f[2]);
        if (f[1] === 'exitCode') file = indent === '';
        if (f[1] !== 'error' || t.error.length) continue;
        if (!BLOCK.test(f[2])) t.error.push(unquote(f[2]));
        else for (; j + 1 < lines.length && lines[j + 1].startsWith(`${inner}  `); j++) t.error.push(lines[j + 1].slice(inner.length + 2));
      }
      if (lines[j] === `${inner}...`) j++;
    }
    if (file) {
      t.file = true;
      t.diagnostics = loose;
      t.after = loose.length > last;
      t.own = t.after ? last : run;
      loose = [];
      last = 0;
      run = 0;
    } else if (indent === '') entry();
    // Then its "#" lines, at its own indent, up to the next test's "# Subtest:".
    // The lines after a crashed file are the next file's, left to the loop.
    for (; !file && j < lines.length && lines[j].startsWith(`${indent}# `) && !SUBTEST.test(lines[j]); j++) {
      const d = untap(lines[j].slice(indent.length + 2));
      t.diagnostics.push(d);
      if (indent === '') loose.push(d);
    }
    i = j - 1;
    if (t.failureType !== 'subtestsFailed' && !TODO.test(title)) failing.push(t);
  }
  return {counts: counts && counts.pass !== undefined ? counts : null, failing};
}

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu;
const escape = (c) => {
  const n = c.codePointAt(0);
  return n > 0xffff ? `\\u{${n.toString(16)}}` : `\\u${n.toString(16).padStart(4, '0')}`;
};
// The text as it is safe to print on one line: each control, format, line or
// paragraph separator and lone surrogate as an escape, cut to `width` code points.
export function printable(text, width = LIMITS.width) {
  const shown = [...String(text).replace(HIDDEN, escape)];
  return shown.length <= width ? shown.join('') : `${shown.slice(0, width - 3).join('')}...`;
}

// A line where Node prints an error: "SyntaxError: ...", "Error [CODE]: ...".
const ERROR_LINE = /^(?:[A-Z][A-Za-z]*)?Error\b/s;
// The line Node prints above an error thrown at load, or a SyntaxError, then
// the source line and a caret: "file:///x/a.test.mjs:3", "/x/a.js:3" or
// "C:\x\a.js:3".
const LOCATION = /^(?:file:\/\/\/|\/|[A-Za-z]:\\).*:\d+$/s;
// A line that goes on or closes an error printed above it: a line indented by
// a space or tab (a stack frame, a field, the caret under a source line), a
// closing brace or bracket, or the "Node.js vNN" line.
const TRAILING = /^(?:[ \t]|[}\]]|Node\.js v\d)/;
// The line Node ends an uncaught error with, as the file exits.
const TRAILER = /^Node\.js v\d/;
// The caret Node prints under the source line above an uncaught error.
const CARET = /^[ \t]*\^+[ \t]*$/;

function failureLines(failing, limits) {
  const out = [];
  for (const t of failing.slice(0, limits.tests)) {
    out.push(`not ok: ${t.name}`);
    const error = t.error.filter((l) => l.trim() !== '');
    for (const l of error.slice(0, limits.error)) out.push(`  error: ${l}`);
    if (error.length > limits.error) out.push(`  error: (${error.length - limits.error} more lines)`);
    // A test's own "#" lines from the first. A crashed file's are shown from
    // where its run (from `own`) gives its reason. TAP doesn't say which file
    // printed a line, so the lines shown can be an earlier file's. With n the
    // number of "#" lines shown (4 by default), and k the run's last line that
    // is not TRAILING:
    // - A run that ends with "Node.js vNN" after the entry above is a file
    //   that died of an uncaught error. It is shown from that error's first
    //   line, the last error line above it, which Node prints below the caret
    //   when it shows the source. So the search stops at a caret: above it,
    //   an error line is an earlier file's. With none, as for a thrown
    //   string, it is shown by the n lines that end at k.
    // - Any other run after the entry above is a file that exited. A file
    //   that logs an error with its stack and then exits is shown from the
    //   last error line among k and the n - 1 lines above it. Otherwise it
    //   is shown by its last n lines: its reason can be a logged object.
    // - A run before a passing test can be all an earlier file's, so it is
    //   shown by the n lines that end at k, with no error line looked for.
    // - From an error line, it is shown from a location line among the n - 1
    //   lines above it instead, if there is one. For a file that exited, that
    //   line must be among the n lines that end at k, so k is still shown.
    const d = t.diagnostics;
    const n = limits.diagnostics;
    let from = 0;
    if (t.file) {
      const end = d.length - 1;
      let k = end;
      while (k >= t.own && TRAILING.test(d[k])) k--;
      const top = Math.max(t.own, k - n + 1);
      const last = Math.max(t.own, d.length - n);
      const uncaught = t.after && end >= t.own && TRAILER.test(d[end]);
      from = k < t.own || (t.after && !uncaught) ? last : top;
      let e = -1;
      let bound = top;
      if (uncaught) {
        e = end - 1;
        while (e >= t.own && !ERROR_LINE.test(d[e]) && !CARET.test(d[e])) e--;
        if (e >= t.own && CARET.test(d[e])) e = -1;
        bound = Math.max(t.own, e - n + 1);
      } else if (t.after && k >= t.own) {
        e = k;
        while (e >= top && !ERROR_LINE.test(d[e])) e--;
        if (e < top) e = -1;
      }
      if (e >= t.own) {
        from = e;
        for (let i = e - 1; i >= bound; i--) {
          if (LOCATION.test(d[i])) {
            from = i;
            break;
          }
        }
      }
    }
    if (from > 0) out.push(`  # (${from} earlier lines)`);
    for (const l of d.slice(from, from + limits.diagnostics)) out.push(`  # ${l}`);
    if (d.length - from > limits.diagnostics) out.push(`  # (${d.length - from - limits.diagnostics} more lines)`);
  }
  if (failing.length > limits.tests) out.push(`(${failing.length - limits.tests} more failing tests)`);
  return out.map((l) => printable(l, limits.width));
}

// What the release check records for a run: PASS only when it exited 0 and
// its counts show no failure. `detail` is one line; `lines` go below it.
// `status` is the exit code, or null when the run has none, and `signal` the
// signal that ended it then, if one did.
export function tapRecord(stdout, status, stderr = '', limits = LIMITS, signal = null) {
  const {counts, failing} = readTap(stdout);
  const exit = status !== null ? `exit ${status}` : signal ? `no exit code, ${printable(signal, 20)}` : 'no exit code';
  if (!counts) {
    const tail = `${stdout}\n${stderr}`.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3);
    return {status: 'FAIL', detail: `no result: no "# pass N" line in its output (${exit})`, lines: tail.map((l) => printable(l, limits.width))};
  }
  const n = (k) => counts[k] ?? '?';
  const ok = status === 0 && counts.fail === 0;
  // A test that timed out counts as cancelled, not failed, and a run can
  // exit non-zero with no test failed: each is named, so a FAIL never shows
  // only clean counts.
  const cancelled = counts.cancelled ? `, ${counts.cancelled} cancelled` : '';
  const detail = `${n('pass')} pass, ${n('fail')} fail${cancelled}, ${n('skipped')} skipped${status === 0 ? '' : ` (${exit})`}`;
  return {status: ok ? 'PASS' : 'FAIL', detail, lines: failureLines(failing, limits)};
}

// A saver for failed runs' output: each goes into one new folder in `base`
// (the OS temp folder), made when the first is saved. The run's stdout goes
// into `file`, and its stderr, when it has any, into `file` with
// ".stderr.txt" added. Each file is new: wx fails on a name that is already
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
  return (file, stdout, stderr = '') => `${one('TAP', file, stdout ?? '')}${stderr ? one('stderr', `${file}.stderr.txt`, stderr) : ''}`;
}

// A node --test run as the release check records it: its counts, and for a
// failure, what each failing test printed. `r` is spawnSync's result, `file`
// the name its output is saved under, and `save` a runSaver. `read` is the
// output to read, when it differs from what is saved, which is `r`'s as it came.
export function testResult(prefix, r, file, save, read = r) {
  const t = tapRecord(read.stdout, r.status, read.stderr, LIMITS, r.signal ?? null);
  return {status: t.status, detail: `${prefix}${t.detail}${t.status === 'PASS' ? '' : save(file, r.stdout, r.stderr)}`, lines: t.lines};
}

// spawnSync gives an error both when the run never started and when it
// stopped the run for passing maxBuffer (ENOBUFS). The second did run: what it
// printed by then is saved.
function spawnError(prefix, r, file, save) {
  if (r.error.code === 'ENOBUFS') return {status: 'FAIL', detail: `${prefix}stopped: its output passed the output buffer (ENOBUFS)${save(file, r.stdout, r.stderr)}`, lines: []};
  return {status: 'FAIL', detail: `${prefix}did not run: ${r.error.message}`, lines: []};
}

// The release check's own node --test run, in the repo.
export function localResult(r, save) {
  const file = `node-test-${process.platform}.tap`;
  if (r.error) return spawnError('', r, file, save);
  return testResult('', r, file, save);
}

// The script WSL runs: it copies the working tree's files into a new folder on
// WSL's own file system and runs node --test there. The file list comes on
// stdin, one name per NUL. Nothing from the repo is put into the script's
// text: the folder is its first argument. Only the TAP goes to stdout; the
// script's own lines go to stderr. It looks for node first, so that nothing
// it runs can print to stderr before "no node in WSL".
export const LINUX_SCRIPT = [
  'set -e',
  'command -v node >/dev/null || { echo "no node in WSL" >&2; exit 127; }',
  'D=$(mktemp -d)',
  'trap \'rm -rf "$D"\' EXIT',
  'cd "$1"',
  'tar -cf - --null -T - | tar -xf - -C "$D"',
  'cd "$D"',
  'echo "node $(node --version)" >&2',
  'node --test --test-reporter=tap',
].join('\n');

// The WSL run of LINUX_SCRIPT as the release check records it. Exit 127 with
// the script's own "no node in WSL" as the last line of stderr is a skip:
// wsl.exe can print its own warnings to stderr before the script runs, and the
// script prints that line before it runs any tool, so no tool's error comes
// above it. Any other 127, such as a shell that can't find tar, is a failure.
// The output is read with NUL and CR taken out, and saved as it came.
export function wslResult(r, save) {
  const clean = (s) => (s || '').replace(/\0/g, '').replace(/\r/g, '');
  if (r.error) return spawnError('wsl ', r, 'node-test-wsl.tap', save);
  const stderr = clean(r.stderr);
  const last = stderr.split('\n').filter((l) => l.trim() !== '').pop();
  if (r.status === 127 && last === 'no node in WSL') return {status: 'SKIPPED', detail: 'no node in WSL', lines: []};
  const version = printable(stderr.match(/^node (v\S+)/m)?.[1] ?? 'node ?', 40);
  return testResult(`WSL, ${version}: `, r, 'node-test-wsl.tap', save, {stdout: clean(r.stdout), stderr});
}
