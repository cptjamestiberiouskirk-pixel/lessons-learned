// Tests for dev/tap.mjs, which reads the TAP of a `node --test` run for
// dev/release-check.mjs. Before it, the release check kept only a failing
// test's name, so a failed growth test's times and ratio were lost twice
// (RS-T-commitheavy-wsl in dev/release-state.md). The TAP here is the shape
// Node 18.19.1 and Node 26.13.1 both print with --test-reporter=tap.
// TAP_SCRIPT=<path> runs them against another copy of the module.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const MODULE = process.env.TAP_SCRIPT ? pathToFileURL(resolve(process.env.TAP_SCRIPT)).href : new URL('../dev/tap.mjs', import.meta.url).href;
const {readTap, tapRecord, LIMITS} = await import(MODULE);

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
  assert.equal(r.detail, '2 pass, 1 fail, 0 skipped');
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
