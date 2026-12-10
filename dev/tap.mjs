// Reads the TAP that `node --test --test-reporter=tap` prints, for
// dev/release-check.mjs. Node 26 prints its spec reporter even into a pipe, so
// the caller names the reporter, and a run with no "# pass N" line has no
// result (LESSONS.md "A mutant script read every mutant as passing, as Node 26
// prints spec into a pipe"). For each failing test it keeps the first lines of
// its error and the "#" lines the test printed with t.diagnostic, which for a
// growth test hold its times and ratio. Node 18.19.1 and 26.13.1 print the
// same shape.
//
// The text is split on LF only, and each line is matched whole with the s
// flag, so a U+2028 in an error stays inside its line. The lines it returns to
// print have each control, format and separator character written as an
// escape, and are capped by LIMITS. A test file's own output comes as "#"
// lines too, so a line printed by the next file can follow a failing test's
// lines and be shown with them.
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
const COUNT = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/s;
const SUBTEST = /^((?: {4})*)# Subtest: (.*)$/s;
const NOT_OK = /^((?: {4})*)not ok \d+ - (.*)$/s;
const FIELD = /^([A-Za-z_]+): ?(.*)$/s;
const BLOCK = /^[|>][-+]?$/s;
const TODO = / # TODO(?: .*)?$/s;

// One pair of outer quotes off a one-line YAML value, as Node writes it with
// util.inspect: '...', or "..." or `...` when the text holds a quote.
const unquote = (v) => (v.length >= 2 && /^(['"`]).*\1$/s.test(v) ? v.slice(1, -1) : v);

// {counts, failing}: counts is null when no "# pass N" line follows the run's
// top-level plan line ("1..N"), which Node prints just before its counts.
// Each failing test has its name (with its parents' names), its error lines
// and its "#" lines. A parent that failed only because a subtest did is left
// out, as its subtests are listed, and so is a failing todo test.
export function readTap(text) {
  const lines = String(text).split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  let counts = null;
  const failing = [];
  const path = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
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
      path.push(m[2]);
      continue;
    }
    m = NOT_OK.exec(line);
    if (!m) continue;
    const [, indent, title] = m;
    const t = {name: [...path.slice(0, indent.length / 4), title].join(' > '), error: [], diagnostics: [], failureType: ''};
    // Its YAML block: lines that start with its indent and two spaces.
    const inner = `${indent}  `;
    let j = i + 1;
    if (lines[j] === `${inner}---`) {
      for (j++; j < lines.length && lines[j].startsWith(inner) && lines[j] !== `${inner}...`; j++) {
        const f = FIELD.exec(lines[j].slice(inner.length));
        if (!f) continue;
        if (f[1] === 'failureType') t.failureType = unquote(f[2]);
        if (f[1] !== 'error' || t.error.length) continue;
        if (!BLOCK.test(f[2])) t.error.push(unquote(f[2]));
        else for (; j + 1 < lines.length && lines[j + 1].startsWith(`${inner}  `); j++) t.error.push(lines[j + 1].slice(inner.length + 2));
      }
      if (lines[j] === `${inner}...`) j++;
    }
    // Then its "#" lines, at its own indent, up to the next test's "# Subtest:".
    for (; j < lines.length && lines[j].startsWith(`${indent}# `) && !SUBTEST.test(lines[j]); j++) t.diagnostics.push(lines[j].slice(indent.length + 2));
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

function failureLines(failing, limits) {
  const out = [];
  for (const t of failing.slice(0, limits.tests)) {
    out.push(`not ok: ${t.name}`);
    const error = t.error.filter((l) => l.trim() !== '');
    for (const l of error.slice(0, limits.error)) out.push(`  error: ${l}`);
    if (error.length > limits.error) out.push(`  error: (${error.length - limits.error} more lines)`);
    for (const d of t.diagnostics.slice(0, limits.diagnostics)) out.push(`  # ${d}`);
    if (t.diagnostics.length > limits.diagnostics) out.push(`  # (${t.diagnostics.length - limits.diagnostics} more lines)`);
  }
  if (failing.length > limits.tests) out.push(`(${failing.length - limits.tests} more failing tests)`);
  return out.map((l) => printable(l, limits.width));
}

// What the release check records for a run: PASS only when it exited 0 and
// its counts show no failure. `detail` is one line; `lines` go below it.
// `status` is the exit code, or null when the run has none.
export function tapRecord(stdout, status, stderr = '', limits = LIMITS) {
  const {counts, failing} = readTap(stdout);
  const exit = status === null ? 'no exit code' : `exit ${status}`;
  if (!counts) {
    const tail = `${stdout}\n${stderr}`.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3);
    return {status: 'FAIL', detail: `no result: no "# pass N" line in its output (${exit})`, lines: tail.map((l) => printable(l, limits.width))};
  }
  const n = (k) => counts[k] ?? '?';
  const ok = status === 0 && counts.fail === 0;
  return {status: ok ? 'PASS' : 'FAIL', detail: `${n('pass')} pass, ${n('fail')} fail, ${n('skipped')} skipped`, lines: failureLines(failing, limits)};
}

// A saver for failed runs' output: each goes into one new folder in `base`
// (the OS temp folder), made when the first is saved. The file is new: wx
// fails on a name that is already there. It returns the text the check's line
// ends with.
export function runSaver(base = tmpdir()) {
  let folder;
  return (file, tap) => {
    try {
      folder ??= mkdtempSync(join(base, 'release-check-'));
      const path = join(folder, file);
      writeFileSync(path, tap, {flag: 'wx'});
      return `; TAP in ${path}`;
    } catch (e) {
      return `; TAP not saved: ${e.code || e.message}`;
    }
  };
}

// A node --test run as the release check records it: its counts, and for a
// failure, what each failing test printed. `r` is spawnSync's result, `file`
// the name its output is saved under, and `save` a runSaver.
export function testResult(prefix, r, file, save) {
  const t = tapRecord(r.stdout, r.status, r.stderr);
  return {status: t.status, detail: `${prefix}${t.detail}${t.status === 'PASS' ? '' : save(file, r.stdout)}`, lines: t.lines};
}

// The release check's own node --test run, in the repo.
export function localResult(r, save) {
  if (r.error) return {status: 'FAIL', detail: `did not run: ${r.error.message}`, lines: []};
  return testResult('', r, `node-test-${process.platform}.tap`, save);
}

// The script WSL runs: it copies the working tree's files into a new folder on
// WSL's own file system and runs node --test there. The file list comes on
// stdin, one name per NUL. Nothing from the repo is put into the script's
// text: the folder is its first argument. Only the TAP goes to stdout; the
// script's own lines go to stderr.
export const LINUX_SCRIPT = [
  'set -e',
  'D=$(mktemp -d)',
  'trap \'rm -rf "$D"\' EXIT',
  'cd "$1"',
  'tar -cf - --null -T - | tar -xf - -C "$D"',
  'cd "$D"',
  'command -v node >/dev/null || { echo "no node in WSL" >&2; exit 127; }',
  'echo "node $(node --version)" >&2',
  'node --test --test-reporter=tap',
].join('\n');

// The WSL run of LINUX_SCRIPT as the release check records it. Exit 127 is
// the script's own "no node in WSL", a skip.
export function wslResult(r, save) {
  const clean = (s) => (s || '').replace(/\0/g, '').replace(/\r/g, '');
  if (r.error) return {status: 'FAIL', detail: `wsl did not run: ${r.error.message}`, lines: []};
  if (r.status === 127) return {status: 'SKIPPED', detail: 'no node in WSL', lines: []};
  const stderr = clean(r.stderr);
  const version = stderr.match(/^node (v\S+)/m)?.[1] ?? 'node ?';
  return testResult(`WSL, ${version}: `, {stdout: clean(r.stdout), stderr, status: r.status}, 'node-test-wsl.tap', save);
}
