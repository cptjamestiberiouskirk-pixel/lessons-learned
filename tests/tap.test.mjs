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
  const pieces = ['not ok 1 - ', 'ok 2 - ', '# Subtest: ', '# ', '# pass 3', '# fail 1', '  ---', '  ...', '  error: ', "'q'", '|-', '  ', '# /x/a.mjs:2', 'file:///x:3',
    '    ', "  failureType: 'subtestsFailed'", ' # TODO', '  exitCode: 1', 'Error: ', '\\#', '\\\\', '\\x1b', '\\t', 'x', 'é', '\n', '\n', '\n', '\r', '\u2028', '\u2029', '\u0000', '\u001b', '\u0085', '\ud800', '\u200e'];
  const bad = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
  const seed = 20261129;
  const next = generator(seed);
  for (let n = 0; n < 2000; n++) {
    const text = Array.from({length: 1 + Math.floor(next() * 80)}, () => pieces[Math.floor(next() * pieces.length)]).join('');
    const why = `seed ${seed}, case ${n}: ${JSON.stringify(text)}`;
    const r = tapRecord(text, Math.floor(next() * 2));
    assert.ok(['PASS', 'FAIL'].includes(r.status), why);
    // Per test: its name, the two notes of how many more, and a crashed
    // file's note of how many earlier, with the lines themselves.
    assert.ok(r.lines.length <= LIMITS.tests * (4 + LIMITS.error + LIMITS.diagnostics) + 1, why);
    for (const l of [r.detail, ...r.lines]) {
      assert.ok([...l].length <= LIMITS.width, why);
      assert.ok(!bad.test(l), `${why}: ${JSON.stringify(l)}`);
    }
  }
});

// Review findings F1 and R2-1. A test file that crashes (a syntax error, or
// process.exit inside a test) is one failing test named for the file, with
// error 'test failed' and an exitCode field. What it printed, its reason,
// comes as "#" lines before that entry. The TAP below is what Node 22.23.5
// printed for three files: one that calls process.exit(3) in a test, one with
// a syntax error, and one that passes (paths and the stack cut).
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
  '#     at \\#translate (node:internal/modules/esm/loader:559:20)',
  '# Node.js v22.23.5',
  crashed(2, 'b-syntax.test.mjs', 1),
  '# printed by c file',
  passing(3, 'c passes'),
  summary(1, 2),
);

// A crashed file's lines end at its entry: the lines after it are the next
// file's. With an error line among them, they are shown from there, or from
// the location line above it (review finding R3-2): a SyntaxError's stack
// names only Node's own files.
test('a crashed file is shown with the "#" lines printed before it, from its error line or the location above it', () => {
  const r = tapRecord(CRASH_TAP, 1);
  assert.deepEqual(r.lines, [
    'not ok: a-crash.test.mjs',
    '  error: test failed',
    '  # printed by crash file before its error',
    'not ok: b-syntax.test.mjs',
    '  error: test failed',
    '  # file:///x/b-syntax.test.mjs:2',
    '  # const = ;',
    '  #       ^',
    "  # SyntaxError: Unexpected token '='",
    '  # (3 more lines)',
  ]);
});

// Review finding R3-2. The location line is the one Node prints for a CommonJS
// file, on Linux and on Windows, too (Node 22.23.5's TAP for a .cjs file with
// a syntax error). It is used up to 3 lines above the error line, and only
// among the crashed file's own lines.
test('a crashed file\'s error is shown from a location line up to 3 lines above it, among its own lines', () => {
  const cjs = (where) => tapRecord(tap(`# ${where}`, '# const = ;', '#       ^', "# SyntaxError: Unexpected token '='", '#     at wrapSafe (node:internal/modules/cjs/loader:1713:18)', crashed(1, 's.test.cjs', 1), summary(0, 1)), 1).lines;
  const shown = (where) => ['not ok: s.test.cjs', '  error: test failed', `  # ${where}`, '  # const = ;', '  #       ^', "  # SyntaxError: Unexpected token '='", '  # (1 more lines)'];
  assert.deepEqual(cjs('/x/s.test.cjs:2'), shown('/x/s.test.cjs:2'));
  assert.deepEqual(cjs('C:\\\\x\\\\s.test.cjs:2'), shown('C:\\x\\s.test.cjs:2'));
  const far = tapRecord(tap('# /x/far.test.cjs:2', '# one', '# two', '# three', '# Error: far', crashed(1, 'far.test.cjs', 1), summary(0, 1)), 1);
  assert.deepEqual(far.lines, ['not ok: far.test.cjs', '  error: test failed', '  # (4 earlier lines)', '  # Error: far']);
  const before = tapRecord(tap('# /x/other.test.cjs:9', passing(1, 'o1'), '# Error: mine', crashed(2, 'mine.test.cjs', 1), summary(1, 1)), 1);
  assert.deepEqual(before.lines, ['not ok: mine.test.cjs', '  error: test failed', '  # (1 earlier lines)', '  # Error: mine']);
  const path = tapRecord(tap('# /x/not-a-location', '# Error: boom', crashed(1, 'p.test.cjs', 1), summary(0, 1)), 1);
  assert.deepEqual(path.lines, ['not ok: p.test.cjs', '  error: test failed', '  # (1 earlier lines)', '  # Error: boom']);
});

// Review finding R3-1. A crashed file's own lines are the last run of "#"
// lines between two top-level entries, as a file prints before its own
// entries. An earlier file's error line before them is not its error. From
// Node 22.23.5's TAP: x.test.mjs logs an Error in a passing test; b.test.mjs
// logs and exits in a test; d.test.mjs logs, passes d1 and exits in d2; p
// passes p1, then throws in a timer, which the runner reports after p1.
const HANDLED = ['# Error: handled in x', '#     at TestContext.<anonymous> (file:///x/x.test.mjs:2:54)', '#     at Test.run (node:internal/test_runner/test:1047:25)'];
test('a crashed file is not shown from an earlier file\'s error line', () => {
  const r = tapRecord(tap(
    HANDLED, passing(1, 'x logs a handled error'), '# b: config missing, giving up', crashed(2, 'b.test.mjs', 2),
    HANDLED, passing(3, 'x logs a handled error'), '# d log 1', passing(4, 'd1'), crashed(5, 'd.test.mjs', 4),
    HANDLED, passing(6, 'x logs a handled error'), passing(7, 'p1'), '# Error: A resource generated asynchronous activity after the test ended.', crashed(8, 'p.test.mjs', 1),
    summary(5, 3),
  ), 1, '', {...LIMITS, tests: 5});
  assert.deepEqual(r.lines, [
    'not ok: b.test.mjs', '  error: test failed', '  # (3 earlier lines)', '  # b: config missing, giving up',
    'not ok: d.test.mjs', '  error: test failed', '  # (3 earlier lines)', '  # d log 1',
    'not ok: p.test.mjs', '  error: test failed', '  # (3 earlier lines)', '  # Error: A resource generated asynchronous activity after the test ended.',
  ]);
});

// The same rule after a failing test, which is an entry too; for files that
// pass more than one test, or print nothing, before they exit; and for a file
// after a crashed file, whose lines start again from none. A run before a
// passing test can be an earlier file's, so it is shown by its last lines,
// not from an error line in it.
test('a crashed file\'s own lines are found after a failing test, after several passing ones, and after another crashed file', () => {
  const r = tapRecord(tap(
    '# Error: logged by f', failing(1, 'f', ["  error: 'boom'"]), '# g: giving up', crashed(2, 'g.test.mjs', 2),
    '# x log', passing(3, 'x1'),
    '# Error: handled in d', '#     at d (/x/d.mjs:1:1)', '#     at e (/x/d.mjs:2:1)', '#     at f (/x/d.mjs:3:1)', '# d: giving up', passing(4, 'd1'), passing(5, 'd2'), crashed(6, 'd.test.mjs', 4),
    '# c log', '# Error: c failed', '#     at c (/x/c.mjs:1:1)', crashed(7, 'c.test.mjs', 1),
    passing(8, 'e1'), crashed(9, 'e.test.mjs', 3),
    summary(4, 5),
  ), 1, '', {...LIMITS, tests: 5});
  assert.deepEqual(r.lines, [
    'not ok: f', '  error: boom', '  # g: giving up',
    'not ok: g.test.mjs', '  error: test failed', '  # (1 earlier lines)', '  # g: giving up',
    'not ok: d.test.mjs', '  error: test failed', '  # (2 earlier lines)', '  #     at d (/x/d.mjs:1:1)', '  #     at e (/x/d.mjs:2:1)', '  #     at f (/x/d.mjs:3:1)', '  # d: giving up',
    'not ok: c.test.mjs', '  error: test failed', '  # (1 earlier lines)', '  # Error: c failed', '  #     at c (/x/c.mjs:1:1)',
    'not ok: e.test.mjs', '  error: test failed',
  ]);
});

// Review finding R3-4: an error line starts the line, and "Error" ends a word.
test('a stack frame or a word that only starts with "Error" is not an error line', () => {
  const lines = (...after) => tapRecord(tap('# TypeError: x is not a function', ...after, crashed(1, 'y.test.mjs', 1), summary(0, 1)), 1).lines.slice(2);
  assert.deepEqual(lines('#     at new MyError (/x/y.mjs:1:1)'), ['  # TypeError: x is not a function', '  #     at new MyError (/x/y.mjs:1:1)']);
  assert.deepEqual(lines('# ErrorHandler ready'), ['  # TypeError: x is not a function', '  # ErrorHandler ready']);
});

// Review finding R4-1. A passing test's t.diagnostic lines, and what a file
// prints after its tests have ended, come after its entry, so they start the
// next crashed file's run. That file is shown with its own last line, not
// from the earlier file's error line. From Node 22.23.5's TAP, run at the
// default concurrency: p logs "Error: ..." from a timer after p1 passed, or
// calls t.diagnostic in p1, or logs an error with its stack from a timer;
// then q logs and calls process.exit(2) in its test.
const LATE_STACK = ['# Error: late error from p', '#     at Timeout._onTimeout (file:///x/a-p.test.mjs:2:51)', '#     at listOnTimeout (node:internal/timers:585:17)', '#     at process.processTimers (node:internal/timers:521:7)'];
const Q_LINES = ['# q setup step 1', '# q setup step 2', '# q setup step 3', '# q setup step 4', '# q: config missing, giving up'];
test('a crashed file is shown with its own last line after an earlier file\'s late output', () => {
  const r = tapRecord(tap(
    passing(1, 'p1'), '# Error: late log from p', Q_LINES, crashed(2, 'b-q.test.mjs', 2),
    passing(3, 'p1'), '# Error ratio 1.02 at 2x input', Q_LINES, crashed(4, 'c-q.test.mjs', 2),
    passing(5, 'p1'), LATE_STACK, '# q: giving up', crashed(6, 'd-q.test.mjs', 2),
    summary(3, 3),
  ), 1);
  const shown = Q_LINES.slice(1).map((l) => `  ${l}`);
  assert.deepEqual(r.lines, [
    'not ok: b-q.test.mjs', '  error: test failed', '  # (2 earlier lines)', ...shown,
    'not ok: c-q.test.mjs', '  error: test failed', '  # (2 earlier lines)', ...shown,
    'not ok: d-q.test.mjs', '  error: test failed', '  # (1 earlier lines)', ...LATE_STACK.slice(1).map((l) => `  ${l}`), '  # q: giving up',
  ]);
});

// The same rule for errors Node prints as a file ends, which close with
// indented lines, a brace and "Node.js vNN": the last line before those is
// shown, from an error line up to 3 lines above it. From Node 22.23.5's TAP:
// a late log from p, then q throws at load; an assertion that fails at load;
// a string thrown at load (paths and stacks cut).
test('a crashed file\'s error at load is shown from its error line, past the lines that close it', () => {
  const lines = (...run) => tapRecord(tap(run, crashed(1, 'c.test.mjs', 1), summary(0, 1)), 1).lines.slice(2);
  const frame = '#     at ModuleJob.run (node:internal/modules/esm/module_job:343:25)';
  assert.deepEqual(lines(passing(1, 'p1'), '# Error: late log from p', '# file:///x/b-q.test.mjs:2', "# throw new Error('q load boom');", '#       ^', '# Error: q load boom', '#     at file:///x/b-q.test.mjs:2:7', frame, '# Node.js v22.23.5'), [
    '  # (1 earlier lines)', '  # file:///x/b-q.test.mjs:2', "  # throw new Error('q load boom');", '  #       ^', '  # Error: q load boom', '  # (3 more lines)',
  ]);
  const assertion = ['# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '# 1 !== 2', '#     at file:///x/c.test.mjs:3:8', `${frame} {`, '#   generatedMessage: true,', "#   code: 'ERR_ASSERTION',", '# }', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...assertion), [
    '  # (3 earlier lines)', '  # AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '  # 1 !== 2', '  #     at file:///x/c.test.mjs:3:8', `  ${frame} {`, '  # (4 more lines)',
  ]);
  const thrown = ['# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# a string', '# (Use `node --trace-uncaught ...` to show where the exception was thrown)', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...thrown), ['  # (1 earlier lines)', ...thrown.slice(1, 5).map((l) => `  ${l}`), '  # (1 more lines)']);
});

// Review finding R5C-1. An uncaught error's message can run over many lines
// that are not indented, such as an assertion's diff. Its file is shown from
// the error's first line, however far above "Node.js vNN" it is. The search
// stops at the caret, so a string thrown at load is not shown from an earlier
// file's error line. From Node 22.23.5's TAP: p logs a late error with its
// stack, then q fails assert.deepEqual at load, throws an Error with a 3-line
// message at load, or throws a string at load (paths and stacks cut).
test('a file that died of an uncaught error is shown from its first line, past a long message', () => {
  const lines = (...run) => tapRecord(tap(passing(1, 'p1'), LATE_STACK, run, crashed(2, 'b-q.test.mjs', 1), summary(1, 1)), 1).lines.slice(2);
  const frame = '#     at file:///x/b-q.test.mjs:3:8';
  const diff = ['# q setup', '# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:', '# + actual - expected', '#   {', '#     a: 1,', '# +   b: 2,', '# -   b: 9,', '#     c: 3', '#   }', `${frame} {`, '#   generatedMessage: true,', '# }', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...diff), ['  # (8 earlier lines)', ...diff.slice(4, 8).map((l) => `  ${l}`), '  # (8 more lines)']);
  const message = ['# q setup', '# file:///x/b-q.test.mjs:2', '# throw new Error(message);', '#       ^', '# Error: q line 1', '# q line 2', '# q line 3', frame, '# Node.js v22.23.5'];
  assert.deepEqual(lines(...message), ['  # (5 earlier lines)', ...message.slice(1, 5).map((l) => `  ${l}`), '  # (4 more lines)']);
  const thrown = ['# q setup', '# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# q a string', '# (Use `node --trace-uncaught ...` to show where the exception was thrown)', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...thrown), ['  # (6 earlier lines)', ...thrown.slice(2, 6).map((l) => `  ${l}`), '  # (1 more lines)']);
});

// Review findings R5C-2 and R5C-3. A file that exits with no error line among
// its last lines is shown by its last 4, so a reason it logged as an object,
// whose fields are indented, is shown. A line that starts with another space,
// such as U+00A0, is not indented. From Node 22.23.5's TAP: q logs steps, then
// an object with console.error, then calls process.exit; or q logs steps and
// a reason that starts with U+00A0, then exits. The second is made up: q logs
// an error with its stack before that reason.
test('a file that exited is shown by its last lines, past a logged object or an odd space', () => {
  const lines = (...run) => tapRecord(tap(passing(1, 'p1'), LATE_STACK, run, crashed(2, 'b-q.test.mjs', 3), summary(1, 1)), 1).lines.slice(2);
  const object = ['# q step 1', '# q step 2', '# q step 3', '# {', "#   reason: 'config missing in /etc/q/config.json and nothing else to try',", "#   code: 'ENOCONFIG',", "#   tried: [ 'a', 'b' ]", '# }'];
  assert.deepEqual(lines(...object), ['  # (8 earlier lines)', ...object.slice(4).map((l) => `  ${l}`)]);
  const odd = ['# q step 1', '# Error: q failed', '#     at q (/x/q.mjs:1:1)', '#     at r (/x/q.mjs:2:1)', '#     at s (/x/q.mjs:3:1)', `# ${String.fromCharCode(160)}q: indented reason`];
  assert.deepEqual(lines(...odd), ['  # (6 earlier lines)', ...odd.slice(2).map((l) => `  ${l}`)]);
});

// A run before a passing test can be all an earlier file's, so an error line
// in it is not where a crashed file's lines start: they are the 4 lines that
// end at its last line.
test('a crashed file\'s run before a passing test is not shown from an error line in it', () => {
  const r = tapRecord(tap('# x log', '# Error: handled in x', '#     at x (/x/x.mjs:1:1)', passing(1, 'x1'), crashed(2, 'y.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: y.test.mjs', '  error: test failed', '  # x log', '  # Error: handled in x', '  #     at x (/x/x.mjs:1:1)']);
  // The same holds for a run that ends with "Node.js vNN".
  const died = ['# x log', '# Error: handled in x', '#     at x (/x/x.mjs:1:1)', '# Node.js v22.23.5'];
  const d = tapRecord(tap(...died, passing(1, 'x1'), crashed(2, 'y.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(d.lines, ['not ok: y.test.mjs', '  error: test failed', ...died.map((l) => `  ${l}`)]);
});

// With no line of its own that is not indented, a closing brace or bracket,
// or "Node.js vNN", a crashed file's run is shown by its last lines.
test('a crashed file whose own lines all go on an error is shown by its last lines', () => {
  const frames = Array.from({length: LIMITS.diagnostics + 2}, (_, k) => `#     at f${k} (/x/f.mjs:${k}:1)`);
  const r = tapRecord(tap(passing(1, 'a'), frames, crashed(2, 'f.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: f.test.mjs', '  error: test failed', '  # (2 earlier lines)', ...frames.slice(2).map((l) => `  ${l}`)]);
});

// Whatever a crashed file's run after the entry above holds, no line from
// before that entry is shown, and its reason is. For a run that ends with
// "Node.js vNN", that is the last error line below the last caret, or with
// none, its last line that is not indented, a closing brace or bracket, or
// "Node.js vNN". For any other run, it is the run's last line, or that last
// line that is not one of those with an error line shown above it.
test('property: a crashed file\'s reason is always shown, and nothing from before the entry above it', () => {
  const kinds = [(i) => `Error: e${i}`, (i) => `TypeError: t${i}`, (i) => `q log ${i}`, (i) => `    at f${i} (/x/a.mjs:1:1)`, (i) => `  code: ${i}`, () => '}', () => ']', () => 'Node.js v22.23.5', (i) => `/x/a${i}.mjs:2`, (i) => `file:///x/b${i}.mjs:3`, (i) => `src line ${i}`, () => '      ^', () => '    ^^^^', (i) => `${String.fromCharCode(160)}odd ${i}`, (i) => `q runs on Node.js v${i}`];
  const closing = /^(?:[ \t]|[}\]]|Node\.js v\d)/;
  const errorLine = /^(?:[A-Z][A-Za-z]*)?Error\b/;
  const seed = 20261211;
  const next = generator(seed);
  const pick = (i) => kinds[Math.floor(next() * kinds.length)](i);
  for (let n = 0; n < 2000; n++) {
    const before = Array.from({length: Math.floor(next() * 6)}, (_, i) => `before ${pick(i)}`);
    const run = Array.from({length: Math.floor(next() * 12)}, (_, i) => pick(i));
    if (next() < 0.3) run.push('Node.js v22.23.5');
    const r = tapRecord(tap(before.map((l) => `# ${l}`), passing(1, 'p1'), run.map((l) => `# ${l}`), crashed(2, 'q.test.mjs', 2), summary(1, 1)), 1);
    const why = `seed ${seed}, case ${n}: ${JSON.stringify(run)}`;
    const shown = r.lines.filter((l) => l.startsWith('  # ') && !/^ {2}# \(\d+ (?:earlier|more) lines\)$/.test(l));
    const has = (l) => shown.includes(`  # ${l}`);
    if (!run.length) continue;
    assert.ok(shown.every((l) => !l.startsWith('  # before ')), why);
    const own = run.filter((l) => !closing.test(l));
    const k = own[own.length - 1];
    if (/^Node\.js v\d/.test(run[run.length - 1])) {
      const below = run.slice(run.findLastIndex((l) => /^[ \t]*\^+[ \t]*$/.test(l)) + 1, -1).filter((l) => errorLine.test(l));
      if (below.length) assert.ok(has(below[below.length - 1]), why);
      else if (k !== undefined) assert.ok(has(k), why);
    } else assert.ok(has(run[run.length - 1]) || (has(k) && shown.some((l) => errorLine.test(l.slice(4)))), why);
  }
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

// Review finding R2-1. Node prints a file's output before its own tests, so a
// file that passes a test and then exits has its lines before that test.
// The lines after its entry are the next file's. Node 22.23.5's TAP for
// a.test.mjs, which logs twice, passes a1, then calls process.exit(2) in a2,
// and b.test.mjs, which logs, passes b1 and fails b2 with a t.diagnostic.
test('a crashed file that passed a test first keeps the lines before that test, and not the next file\'s', () => {
  const r = tapRecord(tap(
    '# a log 1', '# a log 2', passing(1, 'a1'), crashed(1, 'a.test.mjs', 2),
    '# b log 1', passing(3, 'b1'), failing(4, 'b2', ["  error: 'b fails'"], ['b diag']),
    summary(2, 2),
  ), 1);
  assert.deepEqual(r.lines, [
    'not ok: a.test.mjs', '  error: test failed', '  # a log 1', '  # a log 2',
    'not ok: b2', '  error: b fails', '  # b diag',
  ]);
});

// With no error line, a crashed file's last lines are shown: one that exits
// prints its reason last. An earlier file's error line is not its own, so
// only the last error line counts.
test('a crashed file with no error line shows its last lines, and with two, it shows from the last', () => {
  const logs = Array.from({length: LIMITS.diagnostics + 2}, (_, k) => `# log ${k}`);
  const r = tapRecord(tap(logs, crashed(1, 'quiet.test.mjs', 2), summary(0, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: quiet.test.mjs', '  error: test failed', '  # (2 earlier lines)', ...logs.slice(2).map((l) => `  ${l}`)]);
  const two = tapRecord(tap('# Error: logged by an earlier file', '# ok so far', passing(1, 'a'), '# TypeError: x is not a function', '#     at y.mjs:3', crashed(2, 'y.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(two.lines, ['not ok: y.test.mjs', '  error: test failed', '  # (2 earlier lines)', '  # TypeError: x is not a function', '  #     at y.mjs:3']);
});

// Only a top-level entry is a file. A nested test with an exitCode field keeps
// its own "#" lines, and the lines before it stay with the file after it.
test('a nested test with an exitCode field is not read as a crashed file', () => {
  const nested = ['# Subtest: suite', '    # Subtest: inner', '    not ok 1 - inner', '      ---', '      exitCode: 1', "      error: 'inner boom'", '      ...', '    # inner diag', '    1..1'];
  const r = tapRecord(tap('# printed before', nested, crashed(1, 'suite.test.mjs', 1), summary(0, 2)), 1);
  assert.deepEqual(r.lines, ['not ok: suite > inner', '  error: inner boom', '  # inner diag', 'not ok: suite.test.mjs', '  error: test failed', '  # printed before']);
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

// Review finding R2-2: one case for each escape rule that no other case
// decides. B is a backslash, built here so no editor turns an escape into
// its character.
const B = String.fromCharCode(92);
test('a parent\'s escaped name, the short escapes and an escaped "# TODO" are read back', () => {
  const nested = [`# Subtest: outer ${B}#1`, '    # Subtest: inner', '    not ok 1 - inner', '      ---', `      error: 'a${B}nb${B}tc'`, '      ...', '    1..1'];
  const todoLike = failing(2, `x ${B}# TODO`, ["  error: 'boom'"]);
  const r = tapRecord(tap(nested, todoLike, summary(0, 2)), 1);
  assert.deepEqual(r.lines, ['not ok: outer #1 > inner', `  error: a${B}u000ab${B}u0009c`, 'not ok: x # TODO', '  error: boom']);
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

// Review finding R2-3 and its nits. WSL can put a NUL inside a line: the
// output is read without them, and saved as it came. A 127 that is not the
// script's own "no node in WSL" is a failure, and so is a run a signal
// ended, which names the signal.
test('the WSL run: other 127s fail, NULs are read past but saved, and the version and the signal are shown', () => {
  const saved = [];
  const save = (file, stdout, stderr) => {
    saved.push([file, stdout, stderr]);
    return '; saved';
  };
  const out = tap(passing(1, 'a'), failing(2, 'b', ["  error: 'boom'"]), summary(1, 1)).replace('# pass 1', '# pa\0ss 1');
  const r = wslResult({status: 1, stdout: out, stderr: `node v18.19.1${String.fromCharCode(27)}[31m\n`}, save);
  assert.equal(r.detail, `WSL, v18.19.1${B}u001b[31m: 1 pass, 1 fail, 0 skipped (exit 1); saved`);
  assert.deepEqual(r.lines, ['not ok: b', '  error: boom']);
  assert.deepEqual(saved, [['node-test-wsl.tap', out, `node v18.19.1${String.fromCharCode(27)}[31m\n`]]);
  const noTar = wslResult({status: 127, stdout: '', stderr: 'sh: 5: tar: not found\nsh: 5: tar: not found\n'}, () => '');
  assert.deepEqual(noTar, {status: 'FAIL', detail: 'WSL, node ?: no result: no "# pass N" line in its output (exit 127)', lines: ['sh: 5: tar: not found', 'sh: 5: tar: not found']});
  // Review finding R3-3: wsl.exe can print its own warning first, in UTF-16.
  // The script's line is the last one, and only then is it a skip.
  const warned = wslResult({status: 127, stdout: '', stderr: 'w\0s\0l\0:\0 \0w\0a\0r\0n\0\r\0\n\0no node in WSL\n'}, () => '');
  assert.deepEqual(warned, {status: 'SKIPPED', detail: 'no node in WSL', lines: []});
  assert.equal(wslResult({status: 127, stdout: '', stderr: 'no node in WSL\nsh: 1: other: not found\n'}, () => '').status, 'FAIL');
  const killed = testResult('', {status: null, signal: 'SIGKILL', stdout: 'TAP version 13\n', stderr: ''}, 'run.tap', () => '');
  assert.equal(killed.detail, 'no result: no "# pass N" line in its output (no exit code, SIGKILL)');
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

test('the WSL script prints only TAP to stdout, and its own lines to stderr, and removes its folder', {skip: LINUX}, () => {
  const temp = scratch();
  const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', scriptRepo()], {input: 'a.test.mjs\0', encoding: 'utf8', env: {...env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`), TMPDIR: temp}});
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(temp), []);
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
  // With node and no tar, the shell's own 127 is a failure.
  rmSync(join(bin, 'tar'));
  symlinkSync(process.execPath, join(bin, 'node'));
  const noTar = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', scriptRepo()], {input: 'a.test.mjs\0', encoding: 'utf8', env: env(bin)});
  assert.equal(noTar.status, 127, noTar.stderr);
  assert.equal(wslResult(noTar, () => '').status, 'FAIL');
});

// Review finding R4-3: the script looks for node before it runs any tool, so
// a tool's error never comes above "no node in WSL" and is never read as a
// skip. With nothing on its PATH, not even mktemp, its only line is its own.
test('the WSL script looks for node before it runs any tool', {skip: LINUX}, () => {
  const bin = join(scratch(), 'bin');
  mkdirSync(bin);
  const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', scriptRepo()], {input: 'a.test.mjs\0', encoding: 'utf8', env: env(bin)});
  assert.equal(r.status, 127, r.stderr);
  assert.equal(r.stderr, 'no node in WSL\n');
  assert.deepEqual(wslResult(r, () => ''), {status: 'SKIPPED', detail: 'no node in WSL', lines: []});
});
