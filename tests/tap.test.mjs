// Tests for dev/tap.mjs, which reads the TAP of a `node --test` run for
// dev/release-check.mjs. Before it, the release check kept only a failing
// test's name, so a failed growth test's times and ratio were lost twice
// (RS-T-commitheavy-wsl in dev/release-state.md). The TAP here is the shape
// Node 18.19.1 and Node 26.13.1 both print with --test-reporter=tap.
// TAP_SCRIPT=<path> runs them against another copy of the module.
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from './child.mjs';

const MODULE = process.env.TAP_SCRIPT ? pathToFileURL(resolve(process.env.TAP_SCRIPT)).href : new URL('../dev/tap.mjs', import.meta.url).href;
const {readTap, tapRecord, LIMITS, runSaver, testResult, localResult, wslResult, LINUX_SCRIPT} = await import(MODULE);

const folders = [];
after(() => folders.forEach((f) => rmSync(f, {recursive: true, force: true})));
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tap-test-'));
  folders.push(dir);
  return dir;
};

const RATIO = 'quarter 120 ms, full 1210 ms, fixed cost 110 ms, ratio past it 110.0';
const passing = (n, name) => [`# Subtest: ${name}`, `ok ${n} - ${name}`, '  ---', '  duration_ms: 1.5', '  ...'];
const failing = (n, name, error, diags = [], extra = []) => [
  `# Subtest: ${name}`,
  `not ok ${n} - ${name}`,
  '  ---',
  '  duration_ms: 2.6',
  "  failureType: 'testCodeFailure'",
  ...error,
  "  code: 'ERR_ASSERTION'",
  ...extra,
  '  stack: |-',
  '    TestContext.<anonymous> (file:///x/a.test.mjs:11:10)',
  '  ...',
  ...diags.map((d) => `# ${d}`),
];
const summary = (pass, fail, skipped = 0) => [`1..${pass + fail + skipped}`, `# tests ${pass + fail + skipped}`, '# suites 0', `# pass ${pass}`, `# fail ${fail}`, '# cancelled 0', `# skipped ${skipped}`, '# todo 0', '# duration_ms 125.3'];
const tap = (...parts) => ['TAP version 13', ...parts.flat(), ''].join('\n');

test('a passing run is a PASS with its counts and no lines', () => {
  const r = tapRecord(tap(passing(1, 'a'), passing(2, 'b'), summary(2, 0, 1)), 0);
  assert.equal(r.status, 'PASS');
  assert.equal(r.detail, '2 pass, 0 fail, 1 skipped');
  assert.deepEqual(r.lines, []);
});

// The rule of LESSONS.md "A mutant script read every mutant as passing, as
// Node 26 prints spec into a pipe": no count line, no result, even at exit 0.
test('a run with no "# pass N" line is reported as having no result, even at exit 0', () => {
  const spec = ['✔ a (1.2ms)', '✔ b (0.4ms)', 'ℹ tests 2', 'ℹ pass 2', 'ℹ fail 0', ''].join('\n');
  const r = tapRecord(spec, 0);
  assert.equal(r.status, 'FAIL');
  assert.match(r.detail, /^no result: /);
  assert.ok(r.lines.length <= 3, r.lines.join('\n'));
  assert.equal(readTap(spec).counts, null);
});

test('a non-zero exit is a FAIL even when the counts show no failure, and a counted failure is one at exit 0', () => {
  assert.equal(tapRecord(tap(passing(1, 'a'), summary(1, 0)), 1).status, 'FAIL');
  assert.equal(tapRecord(tap(failing(1, 'x', ["  error: 'boom'"]), summary(0, 1)), 0).status, 'FAIL');
});

// A test file's console.log lines come as "#" lines at column 0, so a run cut
// short before Node's own counts could seem to have a result.
test('a "# pass N" line before the run\'s plan line is not its count', () => {
  const r = tapRecord(tap('# pass 9', '# fail 0', passing(1, 'a')), 0);
  assert.equal(r.status, 'FAIL');
  assert.match(r.detail, /^no result: /);
});

test('a failing growth test keeps its # lines: the times and the ratio', () => {
  const t = failing(2, 'time: joined assignments are read in linear time', [`  error: '${RATIO}'`], [RATIO, 'rollout bytes 10, 40']);
  const r = tapRecord(tap(passing(1, 'a'), t, passing(3, 'c'), summary(2, 1)), 1);
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, '2 pass, 1 fail, 0 skipped (exit 1)');
  assert.deepEqual(r.lines, [
    'not ok: time: joined assignments are read in linear time',
    `  error: ${RATIO}`,
    `  # ${RATIO}`,
    '  # rollout bytes 10, 40',
  ]);
});

test('the next test\'s "# Subtest:" line is not read as a diagnostic of the one before', () => {
  const t = failing(1, 'x', ["  error: 'boom'"], ['mine']);
  const [f] = readTap(tap(t, passing(2, 'next'), summary(1, 1))).failing;
  assert.deepEqual(f.diagnostics, ['mine']);
});

test('a # line at another indent is not the failing test\'s diagnostic', () => {
  const t = failing(1, 'x', ["  error: 'boom'"], []);
  const [f] = readTap(tap(t, '    # one level in', summary(0, 1))).failing;
  assert.deepEqual(f.diagnostics, []);
});

test('an error in a block keeps its first lines, without blank ones, and says how many more', () => {
  const block = ['  error: |-', '    Expected values to be strictly deep-equal:', '    + actual - expected', '    ', '      {', '    +   a: 1,', '    -   a: 2,', '      }'];
  const r = tapRecord(tap(failing(1, 'deep', block), summary(0, 1)), 1);
  assert.deepEqual(r.lines, [
    'not ok: deep',
    '  error: Expected values to be strictly deep-equal:',
    '  error: + actual - expected',
    '  error:   {',
    '  error: (3 more lines)',
  ]);
});

test('a block error ends at the next field, not at the end of the YAML block', () => {
  const block = ['  error: |-', '    line one'];
  const [f] = readTap(tap(failing(1, 'x', block, [], ['  expected:', '    a: 2']), summary(0, 1))).failing;
  assert.deepEqual(f.error, ['line one']);
});

test('a quoted one-line error is shown without its quotes', () => {
  const [f] = readTap(tap(failing(1, 'x', [`  error: "it's quoted"`]), summary(0, 1))).failing;
  assert.deepEqual(f.error, ["it's quoted"]);
});

test('a nested failure is named with its parents, and a parent failed only by its subtests is left out', () => {
  const nest = (l) => `    ${l}`;
  const suite = (n, name, children) => [
    `# Subtest: ${name}`,
    ...children.flat().map(nest),
    `    1..${children.length}`,
    `not ok ${n} - ${name}`,
    '  ---',
    "  failureType: 'subtestsFailed'",
    "  error: '1 subtest failed'",
    '  ...',
  ];
  const a = suite(1, 'a suite', [passing(1, 'inner passes'), failing(2, 'inner fails', ["  error: 'inner boom'"], ['inner diag'])]);
  const b = suite(2, 'b suite', [failing(1, 'b fails', ["  error: 'b boom'"])]);
  const r = tapRecord(tap(a, b, summary(1, 4)), 1);
  assert.deepEqual(r.lines, ['not ok: a suite > inner fails', '  error: inner boom', '  # inner diag', 'not ok: b suite > b fails', '  error: b boom']);
});

test('a failing todo test is not listed', () => {
  const t = ['# Subtest: later', 'not ok 1 - later # TODO', '  ---', "  error: 'not yet'", '  ...'];
  assert.deepEqual(readTap(tap(t, summary(0, 0))).failing, []);
});

test('the lines are capped: failing tests, error lines, # lines and width', () => {
  const many = Array.from({length: LIMITS.tests + 4}, (_, i) => failing(i + 1, `t${i}`, [`  error: '${'e'.repeat(LIMITS.width * 2)}'`], Array.from({length: LIMITS.diagnostics + 3}, (_, k) => `d${k}`)));
  const r = tapRecord(tap(...many, summary(0, many.length)), 1);
  const shown = r.lines.filter((l) => l.startsWith('not ok: '));
  assert.equal(shown.length, LIMITS.tests);
  assert.equal(r.lines.at(-1), '(4 more failing tests)');
  assert.equal(r.lines.filter((l) => /^ {2}# d\d+$/.test(l)).length, LIMITS.tests * LIMITS.diagnostics, r.lines.join('\n'));
  assert.ok(r.lines.includes('  # (3 more lines)'), r.lines.join('\n'));
  assert.ok(r.lines.every((l) => [...l].length <= LIMITS.width), 'a line is past the width');
  assert.ok(r.lines.length <= LIMITS.tests * (3 + LIMITS.error + LIMITS.diagnostics) + 1);
});

// JavaScript's "." and "$" stop at U+2028 and U+2029, so a name or a one-line
// value holding one is read only with the s flag.
test('a U+2028 or U+2029 stays inside its line, and control characters are shown as escapes', () => {
  const block = ['  error: |-', '    suite boom\u2028after LS', '    esc \u001b[31mred\r'];
  const one = failing(1, 'x\u0085y\u2028z', block);
  const two = failing(2, 'w\u2029v', ["  error: 'a\u2029b'"]);
  const r = tapRecord(tap(one, two, summary(0, 2)), 1);
  assert.deepEqual(r.lines, [
    'not ok: x\\u0085y\\u2028z',
    '  error: suite boom\\u2028after LS',
    '  error: esc \\u001b[31mred',
    'not ok: w\\u2029v',
    '  error: a\\u2029b',
  ]);
});

// A small seeded generator (mulberry32), as in tests/property.test.mjs.
function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Random text built from the pieces of TAP the reader looks at, and from the
// characters that break line handling. Whatever the text, the reader returns,
// and what it prints stays within its caps and holds no control character.
test('property: on random TAP-like text the lines stay capped and printable', () => {
  const pieces = ['not ok 1 - ', 'ok 2 - ', '# Subtest: ', '# ', '# pass 3', '# fail 1', '  ---', '  ...', '  error: ', "'q'", '|-', '  ',
    '    ', "  failureType: 'subtestsFailed'", ' # TODO', 'x', 'é', '\n', '\n', '\n', '\r', '\u2028', '\u2029', '\u0000', '\u001b', '\u0085', '\ud800', '\u200e'];
  const bad = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
  const seed = 20261129;
  const next = generator(seed);
  for (let n = 0; n < 2000; n++) {
    const text = Array.from({length: 1 + Math.floor(next() * 80)}, () => pieces[Math.floor(next() * pieces.length)]).join('');
    const why = `seed ${seed}, case ${n}: ${JSON.stringify(text)}`;
    const r = tapRecord(text, Math.floor(next() * 2));
    assert.ok(['PASS', 'FAIL'].includes(r.status), why);
    assert.ok(r.lines.length <= LIMITS.tests * (3 + LIMITS.error + LIMITS.diagnostics) + 1, why);
    for (const l of [r.detail, ...r.lines]) {
      assert.ok([...l].length <= LIMITS.width, why);
      assert.ok(!bad.test(l), `${why}: ${JSON.stringify(l)}`);
    }
  }
});

// Review finding F1. A test file that crashes (a syntax error, or
// process.exit inside a test) is one failing test named for the file, with
// error 'test failed' and an exitCode field. What it printed, its reason,
// comes as "#" lines before its "# Subtest:" line. The TAP below is what
// Node 22.23.5 printed for three files: one that calls process.exit(3) in a
// test, one with a syntax error, and one that passes (paths and the stack
// cut).
const crashed = (n, file, code) => [
  `# Subtest: ${file}`,
  `not ok ${n} - ${file}`,
  '  ---',
  '  duration_ms: 65.037284',
  "  type: 'test'",
  `  location: '/x/${file}:1:1'`,
  "  failureType: 'testCodeFailure'",
  `  exitCode: ${code}`,
  '  signal: ~',
  "  error: 'test failed'",
  "  code: 'ERR_TEST_FAILURE'",
  '  ...',
];
const CRASH_TAP = tap(
  '# printed by crash file before its error',
  crashed(1, 'a-crash.test.mjs', 3),
  '# file:///x/b-syntax.test.mjs:2',
  '# const = ;',
  '#       ^',
  "# SyntaxError: Unexpected token '='",
  '#     at compileSourceTextModule (node:internal/modules/esm/utils:346:16)',
  '# Node.js v22.23.5',
  crashed(2, 'b-syntax.test.mjs', 1),
  '# printed by c file',
  passing(3, 'c passes'),
  summary(1, 2),
);

test('a crashed file is shown with the "#" lines printed before it', () => {
  const r = tapRecord(CRASH_TAP, 1);
  assert.deepEqual(r.lines, [
    'not ok: a-crash.test.mjs',
    '  error: test failed',
    '  # printed by crash file before its error',
    '  # file:///x/b-syntax.test.mjs:2',
    '  # const = ;',
    '  #       ^',
    '  # (3 more lines)',
    'not ok: b-syntax.test.mjs',
    '  error: test failed',
    '  # file:///x/b-syntax.test.mjs:2',
    '  # const = ;',
    '  #       ^',
    "  # SyntaxError: Unexpected token '='",
    '  # (3 more lines)',
  ]);
});

// The "#" lines between a failing test and the next file's "# Subtest:" line
// can be either one's: TAP doesn't say. A crashed file gets them, and the
// failing test before it keeps them. Taken from Node 22.23.5's TAP for a
// failing test that calls t.diagnostic, then a file that logs and exits.
test('a crashed file after a failing test is shown with the lines between them too', () => {
  const r = tapRecord(tap(failing(1, 'growth', ["  error: 'too slow'"], ['ratio 9.1', 'b says why']), crashed(2, 'b-crash.test.mjs', 2), summary(0, 2)), 1);
  assert.deepEqual(r.lines, [
    'not ok: growth', '  error: too slow', '  # ratio 9.1', '  # b says why',
    'not ok: b-crash.test.mjs', '  error: test failed', '  # ratio 9.1', '  # b says why',
  ]);
});

test('a failing test that is not a crashed file is not shown with the lines before it', () => {
  const r = tapRecord(tap('# from an earlier file', passing(1, 'a'), '# logged in b', failing(2, 'b', ["  error: 'boom'"]), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: b', '  error: boom']);
});

// Node 22.23.5's TAP for a passing file, then a file that logs and exits in a
// test: the passing test ends the lines that came before it.
test('a crashed file after a passing test is shown with only the lines after that test', () => {
  const r = tapRecord(tap('# from an earlier file', passing(1, 'a ok'), '# b log in test', '# b about to exit', crashed(2, 'b-mid.test.mjs', 4), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: b-mid.test.mjs', '  error: test failed', '  # b log in test', '  # b about to exit']);
});

// Review finding F2. Node counts a test that timed out as cancelled, not
// failed: this is the summary Node 22.23.5 printed for one.
test('a run whose only failure is a timeout shows its cancelled count and its exit code', () => {
  const timedOut = ['# Subtest: slow', 'not ok 1 - slow', '  ---', '  duration_ms: 22.692611', "  failureType: 'testTimeoutFailure'", "  error: 'test timed out after 20ms'", "  code: 'ERR_TEST_FAILURE'", '  ...'];
  const counts = ['1..1', '# tests 1', '# suites 0', '# pass 0', '# fail 0', '# cancelled 1', '# skipped 0', '# todo 0', '# duration_ms 627.762221'];
  const r = tapRecord(tap(timedOut, counts), 1);
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, '0 pass, 0 fail, 1 cancelled, 0 skipped (exit 1)');
  assert.deepEqual(r.lines, ['not ok: slow', '  error: test timed out after 20ms']);
});

test('clean counts with a non-zero or no exit code name the exit, and a pass names none', () => {
  const clean = tap(passing(1, 'a'), summary(1, 0));
  assert.equal(tapRecord(clean, 1).detail, '1 pass, 0 fail, 0 skipped (exit 1)');
  assert.equal(tapRecord(clean, null).detail, '1 pass, 0 fail, 0 skipped (no exit code)');
  assert.equal(tapRecord(clean, 0).detail, '1 pass, 0 fail, 0 skipped');
});

// Review finding F4: cases no test held.
test('a failing todo test with a message is not listed', () => {
  const t = ['# Subtest: later', 'not ok 1 - later # TODO later on', '  ---', "  error: 'not yet'", '  ...'];
  assert.deepEqual(readTap(tap(t, summary(0, 0))).failing, []);
});

test('a name that only starts like a todo is listed', () => {
  const [f] = readTap(tap(failing(1, 'x # TODOs', ["  error: 'boom'"]), summary(0, 1))).failing;
  assert.equal(f.name, 'x # TODOs');
});

test('a run with no result keeps the last 3 lines of stdout and stderr, and says it has no exit code', () => {
  const r = tapRecord('ℹ tests 2\n  ℹ pass 2  \n', null, 'Error: boom\n\n    at x.mjs:1\n');
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, 'no result: no "# pass N" line in its output (no exit code)');
  assert.deepEqual(r.lines, ['ℹ pass 2', 'Error: boom', 'at x.mjs:1']);
});

test('a plan line with no counts after it, or counts with no pass line, is no result', () => {
  assert.equal(readTap(tap(passing(1, 'a'), '1..1')).counts, null);
  assert.equal(readTap(tap(passing(1, 'a'), '1..1', '# tests 1', '# fail 0')).counts, null);
});

test('only the counts after the last top-level plan line are the run\'s', () => {
  assert.equal(readTap(tap('1..1', '# pass 1', '# fail 0', passing(1, 'a'), '1..1')).counts, null);
});

test('only a test\'s first error field is its error', () => {
  const [f] = readTap(tap(failing(1, 'x', ["  error: 'first'", "  error: 'second'"]), summary(0, 1))).failing;
  assert.deepEqual(f.error, ['first']);
});

// Lines that hold a plan, a count or a failure but are not one, after the
// run's real counts: each would change the result if its regex were looser.
test('a plan, count or failure line with more around it is not read as one', () => {
  const decoys = ['# 1..9', '1..2 later', '# pass 7 later', '    # pass 7', '# not ok 3 - fake', 'x not ok 4 - fake'];
  const r = readTap(tap(passing(1, 'a'), summary(1, 0), decoys));
  assert.equal(r.counts?.pass, 1);
  assert.deepEqual(r.failing, []);
});

// Review nit: Node's TAP reporter writes a backslash in a name or a "#" line
// as two, and "#" as "\#"; a one-line YAML value is written by util.inspect,
// with its escapes. The lines below are what Node 22.23.5 printed for these
// tests.
test('Node\'s escapes in names, errors and "#" lines are read back', () => {
  const esc = [
    '# Subtest: name a\\\\b \\#c\\\\td',
    'not ok 1 - name a\\\\b \\#c\\\\td',
    '  ---',
    "  failureType: 'testCodeFailure'",
    '  error: `it\'s a "q" \\\\ x\\x1By`',
    '  ...',
    '# diag a\\\\b \\#c\\\\td',
    '# Subtest: three',
    'not ok 2 - three',
    '  ---',
    "  error: 'all \\' \" ` here'",
    '  ...',
    '# Subtest: four',
    'not ok 3 - four',
    '  ---',
    "  error: 'lone \\ud800 and \\x85 and \u2028 end'",
    '  ...',
  ];
  const r = tapRecord(tap(esc, summary(0, 3)), 1);
  assert.deepEqual(r.lines, [
    'not ok: name a\\b #c\\td',
    '  error: it\'s a "q" \\ x\\u001by',
    '  # diag a\\b #c\\td',
    'not ok: three',
    '  error: all \' " ` here',
    'not ok: four',
    '  error: lone \\ud800 and \\u0085 and \\u2028 end',
  ]);
});

// Review finding F5 and F4: the release check's own parts (dev/tap.mjs).
test('a failed run\'s stdout and stderr are saved in one new folder, and a name is never written over', () => {
  const base = scratch();
  const save = runSaver(base);
  const r = testResult('', {stdout: 'spec text\n', stderr: 'Error: boom\n', status: 1}, 'run.tap', save);
  assert.equal(r.status, 'FAIL');
  const [folder] = readdirSync(base);
  const tapFile = join(base, folder, 'run.tap');
  assert.equal(r.detail, `no result: no "# pass N" line in its output (exit 1); TAP in ${tapFile}; stderr in ${tapFile}.stderr.txt`);
  assert.equal(readFileSync(tapFile, 'utf8'), 'spec text\n');
  assert.equal(readFileSync(`${tapFile}.stderr.txt`, 'utf8'), 'Error: boom\n');
  const two = testResult('', {stdout: tap(passing(1, 'a'), summary(1, 0)), stderr: '', status: 1}, 'two.tap', save);
  assert.equal(two.detail, `1 pass, 0 fail, 0 skipped (exit 1); TAP in ${join(base, folder, 'two.tap')}`);
  assert.deepEqual(readdirSync(base), [folder]);
  assert.match(testResult('', {stdout: 'again', stderr: '', status: 1}, 'run.tap', save).detail, /; TAP not saved: EEXIST$/);
  assert.equal(readFileSync(tapFile, 'utf8'), 'spec text\n');
});

test('a passing run saves nothing', () => {
  const base = scratch();
  const r = testResult('', {stdout: tap(passing(1, 'a'), summary(1, 0)), stderr: 'note', status: 0}, 'run.tap', runSaver(base));
  assert.deepEqual(r, {status: 'PASS', detail: '1 pass, 0 fail, 0 skipped', lines: []});
  assert.deepEqual(readdirSync(base), []);
});

// Review nit: spawnSync stops a child whose output passes maxBuffer, and
// gives ENOBUFS with what it read; the run did run. The shape is what Node
// 22.23.5's spawnSync gave for a child past a small maxBuffer.
test('a local run stopped by a full output buffer is not reported as not run, and its output is saved', () => {
  const base = scratch();
  const error = Object.assign(new Error('spawnSync /usr/bin/node ENOBUFS'), {code: 'ENOBUFS'});
  const r = localResult({error, status: null, signal: 'SIGTERM', stdout: 'TAP version 13\n# Subtest: a\n', stderr: ''}, runSaver(base));
  assert.equal(r.status, 'FAIL');
  assert.match(r.detail, /^stopped: its output passed the output buffer \(ENOBUFS\); TAP in /);
  const [folder] = readdirSync(base);
  assert.equal(readFileSync(join(base, folder, `node-test-${process.platform}.tap`), 'utf8'), 'TAP version 13\n# Subtest: a\n');
  const missing = Object.assign(new Error('spawnSync node ENOENT'), {code: 'ENOENT'});
  assert.deepEqual(localResult({error: missing, status: null, stdout: null, stderr: null}, runSaver(scratch())), {status: 'FAIL', detail: 'did not run: spawnSync node ENOENT', lines: []});
});

test('the WSL run: exit 127 is a skip, a spawn error a failure, and the node version is read from stderr', () => {
  const save = () => '';
  assert.deepEqual(wslResult({status: 127, stdout: '', stderr: 'no node in WSL\n'}, save), {status: 'SKIPPED', detail: 'no node in WSL', lines: []});
  assert.deepEqual(wslResult({error: new Error('spawnSync wsl ENOENT'), status: null}, save), {status: 'FAIL', detail: 'wsl did not run: spawnSync wsl ENOENT', lines: []});
  const out = `${tap(passing(1, 'a'), summary(1, 0))}`.replace(/\n/g, '\r\n');
  assert.deepEqual(wslResult({status: 0, stdout: out, stderr: 'n\0ode v24.1.0\r\n'}, save), {status: 'PASS', detail: 'WSL, v24.1.0: 1 pass, 0 fail, 0 skipped', lines: []});
  assert.equal(wslResult({status: 0, stdout: out, stderr: ''}, save).detail, 'WSL, node ?: 1 pass, 0 fail, 0 skipped');
  const full = Object.assign(new Error('spawnSync wsl ENOBUFS'), {code: 'ENOBUFS'});
  assert.equal(wslResult({error: full, status: null, stdout: 'TAP version 13\n', stderr: ''}, () => '; saved').detail, 'wsl stopped: its output passed the output buffer (ENOBUFS); saved');
});

// The script WSL runs, run here with sh on a folder that holds one test file.
// On Linux this needs no WSL.
const LINUX = process.platform === 'linux' ? false : 'the WSL script is run on Linux';
const env = (path) => {
  const e = {...process.env, PATH: path};
  delete e.NODE_TEST_CONTEXT;
  return e;
};
function scriptRepo() {
  const repo = scratch();
  writeFileSync(join(repo, 'a.test.mjs'), "import {test} from 'node:test';\ntest('inside', () => {});\n");
  writeFileSync(join(repo, 'b.test.mjs'), "throw new Error('not in the file list');\n");
  return repo;
}

test('the WSL script prints only TAP to stdout, and its own lines to stderr', {skip: LINUX}, () => {
  const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', scriptRepo()], {input: 'a.test.mjs\0', encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`)});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^TAP version 13\n/);
  assert.doesNotMatch(r.stdout, /^node v/m);
  assert.equal(r.stderr, `node ${process.version}\n`);
  assert.deepEqual(wslResult(r, () => ''), {status: 'PASS', detail: `WSL, ${process.version}: 1 pass, 0 fail, 0 skipped`, lines: []});
});

test('the WSL script exits 127 with no node on its PATH, and that is a skip', {skip: LINUX}, () => {
  const bin = join(scratch(), 'bin');
  mkdirSync(bin);
  // The system's own tools first: a PATH can put a wrapper ahead of them.
  const dirs = ['/usr/bin', '/bin', ...process.env.PATH.split(delimiter)];
  for (const tool of ['mktemp', 'tar', 'rm']) {
    const found = dirs.map((d) => join(d, tool)).find((p) => existsSync(p));
    assert.ok(found, `no ${tool} on PATH`);
    symlinkSync(found, join(bin, tool));
  }
  const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', scriptRepo()], {input: 'a.test.mjs\0', encoding: 'utf8', env: env(bin)});
  assert.equal(r.status, 127, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, 'no node in WSL\n');
  assert.equal(wslResult(r, () => '').status, 'SKIPPED');
});
