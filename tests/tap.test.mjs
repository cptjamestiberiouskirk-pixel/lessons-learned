// Tests for dev/tap.mjs, which reads the TAP of a `node --test` run for
// dev/release-check.mjs. Before it, the release check kept only a failing
// test's name, so a failed growth test's times and ratio were lost twice
// (RS-T-commitheavy-wsl in dev/release-state.md). The TAP here is the shape
// Node 18.19.1 and Node 26.13.1 both print with --test-reporter=tap.
// TAP_SCRIPT=<path> runs them against another copy of the module.
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {constants} from 'node:buffer';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {existsSync, ftruncateSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync} from 'node:fs';
import {constants as osConstants, tmpdir} from 'node:os';
import {delimiter, dirname, join, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn as nodeSpawn, spawnSync as nodeSpawnSync} from 'node:child_process';
import {spawnSync} from './child.mjs';

const MODULE = process.env.TAP_SCRIPT ? pathToFileURL(resolve(process.env.TAP_SCRIPT)).href : new URL('../dev/tap.mjs', import.meta.url).href;
const {readTap, tapRecord, printable, runSaver, testResult, localResult, wslResult, LINUX_SCRIPT, localRerun, wslRerun, RERUN_SCRIPT, localTestRun, wslTestRun, TEST_TIMEOUT_SECONDS, RUN_LIMIT_SECONDS, FILE_MARGIN_SECONDS, FILE_LIMIT_MARK, FILE_LIMIT_AT, FILE_LIMIT_FAILED, fileLimit, rerunClean, rerunLimit, READ_LIMIT, RERUN_BUDGET_SECONDS, groupSpawnSync, leftInGroup, wslClean, commandResult, NO_TEST_TIMEOUT, takesTestTimeout} = await import(MODULE);

// The node these tests run on, and what its TAP looks like, so that each
// test that runs Node for real expects that node's own output. Worked out
// from the version, not from takesTestTimeout, which is under test. Node has
// --test-timeout from 20.11.0 and 21.2.0 (Node's doc/api/cli.md); an older
// node refuses it, "bad option", exit 9 (seen on Node 18.19.1). Node 18's
// runner (seen on 18.18.0 and 18.19.1, 2026-12-13; no Node 19 or 20 has been tried)
// names a file's own entry by its full path, not from the run's folder;
// prints no type field; and of exitCode and signal prints only the one that
// is set, where Node 22 and 24 print both, one of them ~. Node 18.18.0
// prints no location field at all; 18.19.0 and 18.19.1 do (all three seen
// 2026-12-13).
const [NODE_MAJOR, NODE_MINOR] = process.versions.node.split('.').map(Number);
const HAS_TEST_TIMEOUT = NODE_MAJOR > 21 || (NODE_MAJOR === 21 && NODE_MINOR >= 2) || (NODE_MAJOR === 20 && NODE_MINOR >= 11);
const NODE18_TAP = NODE_MAJOR === 18;
const HAS_LOCATION = NODE_MAJOR > 18 || (NODE_MAJOR === 18 && NODE_MINOR >= 19);
// A location line, or none on a node that prints none.
const locLine = (line) => (HAS_LOCATION ? [line] : []);
// A file entry's type line, and its exitCode and signal lines for a file that
// exited with `code` or was ended by `signal`, as this node prints them.
const TYPE_LINE = NODE18_TAP ? [] : ["  type: 'test'"];
const endLines = (code, signal = null) => {
  if (!NODE18_TAP) return [`  exitCode: ${code ?? '~'}`, `  signal: ${signal === null ? '~' : `'${signal}'`}`];
  return code !== null ? [`  exitCode: ${code}`] : [`  signal: '${signal}'`];
};
// A file fileLimit ended: Windows has no signals, and there libuv ends a
// process sent SIGKILL with exit code 1, as GitHub's Windows runner showed
// for SIGTERM.
const KILLED_LINES = process.platform === 'win32' ? endLines(1) : endLines(null, 'SIGKILL');
// What the release check's own run adds to its detail on a node with no
// --test-timeout (localTestRun, which asks the node it runs in).
const NO_FLAG_NOTE = HAS_TEST_TIMEOUT ? '' : `; ${NO_TEST_TIMEOUT}`;
// The "not ok" line of a file's own entry, `name` being its path from the
// run's folder, with / between parts: on Node 18, its full path, which ends
// with that name.
const fileEntry = (name) => (NODE18_TAP ? new RegExp(`^not ok: .+[/\\\\]${name.split('/').map((p) => p.replace(/[.]/g, '[.]')).join('[/\\\\]')}$`) : `not ok: ${name}`);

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
const summary = (pass, fail, skipped = 0, todo = 0) => [`1..${pass + fail + skipped + todo}`, `# tests ${pass + fail + skipped + todo}`, '# suites 0', `# pass ${pass}`, `# fail ${fail}`, '# cancelled 0', `# skipped ${skipped}`, `# todo ${todo}`, '# duration_ms 125.3'];
const tap = (...parts) => ['TAP version 13', ...parts.flat(), ''].join('\n');
// The YAML lines an entry shows after its error, as Node printed them: for
// an entry made by `failing`, `crashed` or `timedOut` (below).
const failYaml = (extra = []) => ['  duration_ms: 2.6', "  failureType: 'testCodeFailure'", "  code: 'ERR_ASSERTION'", ...extra, '  stack: |-', '    TestContext.<anonymous> (file:///x/a.test.mjs:11:10)'];
const crashYaml = (file, code) => ['  duration_ms: 65.037284', "  type: 'test'", `  location: '/x/${file}:1:1'`, "  failureType: 'testCodeFailure'", `  exitCode: ${code}`, '  signal: ~', "  code: 'ERR_TEST_FAILURE'"];
const timeoutYaml = (at) => ['  duration_ms: 2003.366354', "  type: 'test'", `  location: '${at}'`, "  failureType: 'testTimeoutFailure'", "  code: 'ERR_TEST_FAILURE'"];
// The lines of a report of one crashed file after its head: the head, its
// name, its error and its YAML, is checked here.
const runOf = (lines, file, code) => {
  const head = [`not ok: ${file}`, '  error: test failed', ...crashYaml(file, code)];
  assert.deepEqual(lines.slice(0, head.length), head);
  return lines.slice(head.length);
};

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
  assert.deepEqual(r.lines, ['✔ a (1.2ms)', '✔ b (0.4ms)', 'ℹ tests 2', 'ℹ pass 2', 'ℹ fail 0']);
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
    ...failYaml(),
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

test('an error in a block keeps every line, the blank ones too', () => {
  const block = ['  error: |-', '    Expected values to be strictly deep-equal:', '    + actual - expected', '    ', '      {', '    +   a: 1,', '    -   a: 2,', '      }'];
  const r = tapRecord(tap(failing(1, 'deep', block), summary(0, 1)), 1);
  assert.deepEqual(r.lines, [
    'not ok: deep',
    '  error: Expected values to be strictly deep-equal:',
    '  error: + actual - expected',
    '  error: ',
    '  error:   {',
    '  error: +   a: 1,',
    '  error: -   a: 2,',
    '  error:   }',
    ...failYaml(),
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
  assert.deepEqual(r.lines, ['not ok: a suite > inner fails', '  error: inner boom', ...failYaml(), '  # inner diag', 'not ok: b suite > b fails', '  error: b boom', ...failYaml()]);
});

test('a failing todo test is listed apart from the failing tests', () => {
  const t = ['# Subtest: later', 'not ok 1 - later # TODO', '  ---', "  error: 'not yet'", '  ...'];
  const r = readTap(tap(t, summary(0, 0)));
  assert.deepEqual(r.failing, []);
  assert.deepEqual(r.todo.map((x) => [x.name, x.error]), [['later # TODO', ['not yet']]]);
});

// The third review of round 4 (finding 15), and the user's choice to show
// them: a failed run shows each failing todo test whole (its error, every
// other line of its YAML and its "#" lines) under its own heading, after the
// failing tests and before the other "#" lines, a failing todo subtest under
// its passing parent too (Node 22.23.5 passes the parent then). A run that
// passes shows nothing, whatever its todo tests did. The check's line counts
// the todo tests, as Node does, so its counts add up to the run's tests. The
// counts here are those Node 22.23.5 printed for the same tests. On the code
// before, a failing todo test's error and YAML were not shown, and the todo
// count was not in the line.
test('a failed run shows each failing todo test whole, under its own heading', () => {
  const t = tap(
    '# Subtest: later', 'not ok 1 - later # TODO not done', '  ---', '  duration_ms: 1.5', "  type: 'test'", "  location: '/x/a.test.mjs:3:1'", '  error: |-', '    TODOERR1', '    ', '    TODOERR2', '  expected: 1', '  actual: 2', '  ...', '# TODOMARK after it',
    '# Subtest: box', '    # Subtest: inner', '    not ok 1 - inner # TODO', '      ---', "      error: 'INNERTODO'", '      ...', '    1..1',
    'ok 2 - box', '  ---', '  ...',
    failing(3, 'real', ["  error: 'REALERR'"]),
    '1..3', '# tests 4', '# suites 0', '# pass 1', '# fail 1', '# cancelled 0', '# skipped 0', '# todo 2', '# duration_ms 125.3',
  );
  assert.equal(tapRecord(t, 1).detail, '1 pass, 1 fail, 0 skipped, 2 todo (exit 1)');
  assert.deepEqual(tapRecord(t, 1).lines, [
    'not ok: real', '  error: REALERR', ...failYaml(),
    "failing todo tests, which Node doesn't count as failures:",
    'not ok: later # TODO not done', '  error: TODOERR1', '  error: ', '  error: TODOERR2', '  duration_ms: 1.5', "  type: 'test'", "  location: '/x/a.test.mjs:3:1'", '  expected: 1', '  actual: 2', '  # TODOMARK after it',
    'not ok: box > inner # TODO', '  error: INNERTODO',
  ]);
  const passed = tapRecord(tap('# Subtest: later', 'not ok 1 - later # TODO', '  ---', "  error: 'not yet'", '  ...', summary(0, 0, 0, 1)), 0);
  assert.deepEqual([passed.status, passed.detail, passed.lines], ['PASS', '0 pass, 0 fail, 0 skipped, 1 todo', []]);
});

// Nothing is capped: every failing test, every line of its error and every
// "#" line, each whole. Review round 7 found reasons hidden behind each cap.
test('nothing is capped: every failing test, every error line and every # line, whole', () => {
  const block = (i) => ['  error: |-', ...Array.from({length: 9}, (_, k) => `    t${i} error ${k} ${'e'.repeat(500)}`)];
  const diags = (i) => Array.from({length: 12}, (_, k) => `t${i} d${k} ${'d'.repeat(500)}`);
  const many = Array.from({length: 10}, (_, i) => failing(i + 1, `t${i}`, block(i), diags(i)));
  const r = tapRecord(tap(...many, summary(0, many.length)), 1);
  const want = Array.from({length: 10}, (_, i) => [`not ok: t${i}`, ...block(i).slice(1).map((l) => `  error: ${l.slice(4)}`), ...failYaml(), ...diags(i).map((d) => `  # ${d}`)]).flat();
  assert.deepEqual(r.lines, want);
  assert.ok(!r.lines.some((l) => /more (lines|failing tests)\)$|\.\.\.$/.test(l)));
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
    '  error: esc \\u001b[31mred\\u000d',
    ...failYaml(),
    'not ok: w\\u2029v',
    '  error: a\\u2029b',
    ...failYaml(),
  ]);
});

// The third review (F8): a CR is taken off a line only when the whole text is
// written with CRLF, every LF with a CR before it. A CR anywhere else, such
// as one a test printed at the end of its line in a run with LF, is part of
// the line, and is shown as an escape, not dropped.
test('a CR is taken off only in a text written with CRLF throughout', () => {
  const lf = tap(failing(1, 'f', ["  error: 'CRMARK1 fails'"], ['CRMARK2 progress\r', 'CRMARK3 done']), summary(0, 1));
  const want = ['not ok: f', '  error: CRMARK1 fails', ...failYaml(), '  # CRMARK2 progress\\u000d', '  # CRMARK3 done'];
  assert.deepEqual(tapRecord(lf, 1).lines, want);
  // The same TAP with CRLF throughout: each line's CR is the line end's.
  const crlf = tap(failing(1, 'f', ["  error: 'CRMARK1 fails'"], ['CRMARK2 progress', 'CRMARK3 done']), summary(0, 1)).split('\n').join('\r\n');
  assert.deepEqual(tapRecord(crlf, 1).lines, ['not ok: f', '  error: CRMARK1 fails', ...failYaml(), '  # CRMARK2 progress', '  # CRMARK3 done']);
  // In CRLF text a CR the line held before its end stays.
  assert.deepEqual(tapRecord('a\r\r\nb\r\n', null).lines, ['a\\u000d', 'b']);
  // One LF with no CR before it makes the whole text LF.
  assert.deepEqual(tapRecord('a\r\nb\nc\r\n', null).lines, ['a\\u000d', 'b', 'c\\u000d']);
  // stderr is read the same way.
  assert.deepEqual(tapRecord(lf, 1, 'E1\r\nE2\r\n').lines.slice(-2), ['  E1', '  E2']);
  assert.deepEqual(tapRecord(lf, 1, 'E1\r\nE2\n').lines.slice(-2), ['  E1\\u000d', '  E2']);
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
// what it prints holds no control character, and it prints every failing
// test with every line the reader found for it, whole: with no result, every
// line of the output.
test('property: on random TAP-like text every line read is printed, whole and printable', () => {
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
    for (const l of [r.detail, ...r.lines]) assert.ok(!bad.test(l), `${why}: ${JSON.stringify(l)}`);
    const {counts, failing: tests, printed} = readTap(text);
    const shown = tests.flatMap((t) => [`not ok: ${t.name}`, ...t.error.map((l) => `  error: ${l}`), ...t.yaml.map((l) => `  ${l}`), ...t.diagnostics.map((l) => `  # ${l}`)]);
    // A CR at a line's end is taken off only when every LF has one.
    const parts = text.split('\n');
    const crlf = parts.length > 1 && parts.slice(0, -1).every((l) => l.endsWith('\r'));
    const all = parts.map((l, i) => (crlf && i < parts.length - 1 ? l.slice(0, -1) : l)).filter((l, i, every) => i < every.length - 1 || l !== '');
    const others = printed.length ? ['other "#" lines in the run, each shown here only:', ...printed.map((l) => `  ${l}`)] : [];
    const want = !counts ? (tests.length ? [...shown, 'every line it printed, stdout then stderr:', ...all] : all) : r.status === 'PASS' ? [] : [...shown, ...others];
    assert.deepEqual(r.lines, want.map((l) => printable(l)), why);
  }
});

// Review round 4, third review (finding 6). Random runs built from whole
// pieces of Node's TAP: headers, entries with their YAML (failing, passing,
// crashed files, todo), "#" lines at each indent, a plan and counts, and
// "Subtest: X" lines that name a real entry but are not its header. Each "#"
// line that is not a header carries its own marker, known when it is made.
// Two properties, each checked against what the generator made, not against
// the reader: every marker is in a failed run's report, and the lines read
// as headers are those the rule names (the last "# Subtest: X" line at X's
// indent before X's entry, after the entry before it at that indent or
// less), worked out here forward from each entry.
function randomRun(next) {
  const titles = ['A', 'B', 'A # TODO'];
  const lines = ['TAP version 13'];
  let mark = 0;
  let n = 0;
  const pick = (list) => list[Math.floor(next() * list.length)];
  for (let k = 0, size = 1 + Math.floor(next() * 25); k < size; k++) {
    const ind = pick(['', '    ', '        ']);
    const title = pick(titles);
    const kind = Math.floor(next() * 7);
    if (kind === 0) lines.push(`${ind}# Subtest: ${title.replace(/ # TODO$/, '')}`);
    else if (kind === 1) lines.push(`${ind}# PROPMARK${mark++} said`);
    else if (kind === 2) lines.push(`${ind}# Subtest: PROPMARK${mark++}`);
    else if (kind === 3) lines.push(`${ind}# Subtest: ${title.replace(/ # TODO$/, '')}`, `${ind}# PROPMARK${mark++} before its entry`);
    else if (kind === 4) {
      n++;
      const file = next() < 0.3;
      lines.push(`${ind}${next() < 0.5 ? 'not ok' : 'ok'} ${n} - ${file ? 'f.test.mjs' : title}`, `${ind}  ---`, `${ind}  duration_ms: 1`);
      if (file) lines.push(`${ind}  location: '/x/f.test.mjs:1:1'`, `${ind}  exitCode: 1`);
      lines.push(`${ind}  error: 'e'`, `${ind}  ...`);
    } else if (kind === 5) lines.push(`${ind}# Subtest: ${title.replace(/ # TODO$/, '')}`, `${ind}ok ${++n} - ${title}`);
    else if (next() < 0.3) lines.push('1..1', '# pass 1', '# fail 1');
  }
  return {text: `${lines.join('\n')}\n`, marks: mark};
}
const headerRule = (text) => {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, e) => {
    const m = /^((?: {4})*)(?:not )?ok \d+ - (.*)$/s.exec(line);
    if (!m) return;
    const d = m[1].length;
    const title = m[2].replace(/ # (?:TODO|SKIP)(?: .*)?$/s, '');
    for (let j = e - 1; j >= 0; j--) {
      const h = /^((?: {4})*)# Subtest: (.*)$/s.exec(lines[j]);
      if (h && h[1].length === d && h[2] === title) {
        out.push(j);
        return;
      }
      const before = /^((?: {4})*)(?:not )?ok \d+ - /.exec(lines[j]);
      if (before && before[1].length <= d) return;
    }
  });
  return out.sort((a, b) => a - b);
};
test('property: every marked "#" line is in a failed run\'s report, and the headers are those the rule names', () => {
  const seed = 20261212;
  const next = generator(seed);
  let failed = 0;
  for (let n = 0; n < 3000; n++) {
    const {text, marks} = randomRun(next);
    const why = `seed ${seed}, case ${n}: ${JSON.stringify(text)}`;
    assert.deepEqual(readTap(text).headers, headerRule(text), why);
    const r = tapRecord(text, 1);
    assert.equal(r.status, 'FAIL', why);
    failed++;
    const report = r.lines.join('\n');
    for (let m = 0; m < marks; m++) assert.match(report, new RegExp(`PROPMARK${m}\\b`), `${why}: PROPMARK${m} not shown`);
    // A "# Subtest: X" line that names a real entry carries no marker of its
    // own: each one the rule does not read as a header is shown at least once.
    const heads = new Set(headerRule(text));
    const lines = text.split('\n');
    for (const title of ['A', 'B']) {
      const want = lines.filter((l, i) => !heads.has(i) && l.trim() === `# Subtest: ${title}`).length;
      const shown = r.lines.filter((l) => l.trim() === `# Subtest: ${title}`).length;
      assert.ok(shown >= want, `${why}: "# Subtest: ${title}" shown ${shown} times, ${want} are not headers`);
    }
  }
  assert.equal(failed, 3000);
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
// The "#" lines given, as a crashed file shows them.
const shownAs = (lines) => lines.map((l) => `  ${l}`);

// A crashed file's lines end at its entry: the lines after it are the next
// file's. Every line of its run is shown, whatever it holds (review finding
// R3-2: a SyntaxError's stack names only Node's own files, so the location
// line above it is shown too).
test('a crashed file is shown with every "#" line printed before its entry', () => {
  const r = tapRecord(CRASH_TAP, 1);
  assert.deepEqual(r.lines, [
    'not ok: a-crash.test.mjs',
    '  error: test failed', ...crashYaml('a-crash.test.mjs', 3),
    '  # printed by crash file before its error',
    'not ok: b-syntax.test.mjs',
    '  error: test failed', ...crashYaml('b-syntax.test.mjs', 1),
    '  # file:///x/b-syntax.test.mjs:2',
    '  # const = ;',
    '  #       ^',
    "  # SyntaxError: Unexpected token '='",
    '  #     at compileSourceTextModule (node:internal/modules/esm/utils:346:16)',
    '  #     at #translate (node:internal/modules/esm/loader:559:20)',
    '  # Node.js v22.23.5',
    'other "#" lines in the run, each shown here only:',
    '  # printed by c file',
  ]);
});

// The Supervisor's WSL check of PR 53 at 878ef75 (2026-12-13): Node 18.19.1
// prints only the one of exitCode and signal that is set, so a file
// fileLimit ended with SIGKILL has a signal field and no exitCode. Read as a
// test, not a file, it was not run again, and what it printed, its marker
// and the limit's own line, went under "other" lines. The TAP below is what
// Node 18.19.1 printed for the release check's run of a passing file, a
// failing test, a file that exits 4 and a file that never ends, stopped at
// 6 seconds (the folder written as /x, the stack lines in Node's own files
// cut). Node 18 names a file's own entry by its full path and gives no type
// field.
const NODE18_RUN_TAP = tap(
  '# Subtest: fine', 'ok 1 - fine', '  ---', '  duration_ms: 1.02521', '  ...',
  '# Subtest: wrong', 'not ok 2 - wrong', '  ---', '  duration_ms: 0.748146', "  location: 'file:///x/tests/b-fail.test.mjs:2:1'", "  failureType: 'testCodeFailure'", "  error: 'BMARK wrong'", "  code: 'ERR_TEST_FAILURE'", '  stack: |-', '    TestContext.<anonymous> (file:///x/tests/b-fail.test.mjs:2:29)', '  ...',
  '# CMARK reason',
  '# Subtest: /x/tests/c-crash.test.mjs', 'not ok 3 - /x/tests/c-crash.test.mjs', '  ---', '  duration_ms: 113.33484', "  location: '/x/tests/c-crash.test.mjs:1:1'", "  failureType: 'testCodeFailure'", '  exitCode: 4', "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...',
  '# DMARK hang',
  '# stopped by the release check after 6 seconds, its limit for a whole file: /x/tests/d-hang.test.mjs',
  '# Subtest: /x/tests/d-hang.test.mjs', 'not ok 4 - /x/tests/d-hang.test.mjs', '  ---', '  duration_ms: 6132.94573', "  location: '/x/tests/d-hang.test.mjs:1:1'", "  failureType: 'testCodeFailure'", "  signal: 'SIGKILL'", "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...',
  '1..4', '# tests 4', '# suites 0', '# pass 1', '# fail 3', '# cancelled 0', '# skipped 0', '# todo 0', '# duration_ms 6248.408892',
);

test('a file Node 18 ended with a signal, with no exitCode field, is read as a file and run again', () => {
  const stop = `${FILE_LIMIT_MARK}6 seconds${FILE_LIMIT_AT}/x/tests/d-hang.test.mjs`;
  assert.deepEqual(readTap(NODE18_RUN_TAP).failing.map((t) => [t.name, t.file, t.diagnostics]), [
    ['wrong', false, ['CMARK reason']],
    ['/x/tests/c-crash.test.mjs', true, ['CMARK reason']],
    ['/x/tests/d-hang.test.mjs', true, ['DMARK hang', stop]],
  ]);
  const asked = [];
  const r = tapRecord(NODE18_RUN_TAP, 1, '', null, (name, location, seconds) => {
    asked.push([name, location, seconds]);
    return {how: 'RERUNMARK', lines: []};
  });
  assert.equal(r.detail, '1 pass, 3 fail, 0 skipped (exit 1)');
  // The file that exited is run again for twice the time it ran; the file
  // fileLimit stopped for the plain rerun limit (null), as on Node 22 and 24.
  assert.deepEqual(asked.map(([name, location, seconds]) => [name, location, seconds === null ? null : typeof seconds]), [
    ['/x/tests/c-crash.test.mjs', '/x/tests/c-crash.test.mjs:1:1', 'number'],
    ['/x/tests/d-hang.test.mjs', '/x/tests/d-hang.test.mjs:1:1', null],
  ]);
  const hang = r.lines.indexOf('not ok: /x/tests/d-hang.test.mjs');
  assert.deepEqual(r.lines.slice(hang), [
    'not ok: /x/tests/d-hang.test.mjs',
    '  error: test failed',
    '  duration_ms: 6132.94573',
    "  location: '/x/tests/d-hang.test.mjs:1:1'",
    "  failureType: 'testCodeFailure'",
    "  signal: 'SIGKILL'",
    "  code: 'ERR_TEST_FAILURE'",
    '  # DMARK hang',
    `  # ${stop}`,
    '  run again on its own: RERUNMARK',
  ]);
});

// The same run on Node 18.18.0, the oldest node the PLAYBOOK names for the
// WSL run (2026-12-13; the folder written as /x, the stack lines in Node's
// own files cut): no entry has a location field. A file's own entry is still
// named by its full path, which is the path fileLimit's line names, so the
// file it stopped is found by its name. Before, an entry with no location
// was never read as stopped, and d-hang was run again for twice the time it
// ran instead of for the plain rerun limit.
const NODE1818_RUN_TAP = tap(
  '# Subtest: fine', 'ok 1 - fine', '  ---', '  duration_ms: 0.604961', '  ...',
  '# Subtest: wrong', 'not ok 2 - wrong', '  ---', '  duration_ms: 0.6822', "  failureType: 'testCodeFailure'", "  error: 'BMARK wrong'", "  code: 'ERR_TEST_FAILURE'", '  stack: |-', '    TestContext.<anonymous> (file:///x/tests/b-fail.test.mjs:2:29)', '  ...',
  '# CMARK reason',
  '# Subtest: /x/tests/c-crash.test.mjs', 'not ok 3 - /x/tests/c-crash.test.mjs', '  ---', '  duration_ms: 111.583753', "  failureType: 'testCodeFailure'", '  exitCode: 4', "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...',
  '# DMARK hang',
  '# stopped by the release check after 6 seconds, its limit for a whole file: /x/tests/d-hang.test.mjs',
  '# Subtest: /x/tests/d-hang.test.mjs', 'not ok 4 - /x/tests/d-hang.test.mjs', '  ---', '  duration_ms: 6155.230288', "  failureType: 'testCodeFailure'", "  signal: 'SIGKILL'", "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...',
  '1..4', '# tests 4', '# suites 0', '# pass 1', '# fail 3', '# cancelled 0', '# skipped 0', '# todo 0', '# duration_ms 6280.435177',
);

test('a file Node 18.18 stopped at its limit, with no location field, is run again for the plain rerun limit', () => {
  const stop = `${FILE_LIMIT_MARK}6 seconds${FILE_LIMIT_AT}/x/tests/d-hang.test.mjs`;
  assert.deepEqual(readTap(NODE1818_RUN_TAP).failing.map((t) => [t.name, t.file, t.diagnostics]), [
    ['wrong', false, ['CMARK reason']],
    ['/x/tests/c-crash.test.mjs', true, ['CMARK reason']],
    ['/x/tests/d-hang.test.mjs', true, ['DMARK hang', stop]],
  ]);
  const asked = [];
  const r = tapRecord(NODE1818_RUN_TAP, 1, '', null, (name, location, seconds) => {
    asked.push([name, location, seconds]);
    return {how: 'RERUNMARK', lines: []};
  });
  assert.equal(r.detail, '1 pass, 3 fail, 0 skipped (exit 1)');
  // The file that exited is not one fileLimit stopped, so it is run again
  // for twice the time it ran; the stopped file for the plain limit (null).
  assert.deepEqual(asked.map(([name, location, seconds]) => [name, location, seconds === null ? null : typeof seconds]), [
    ['/x/tests/c-crash.test.mjs', '', 'number'],
    ['/x/tests/d-hang.test.mjs', '', null],
  ]);
  const hang = r.lines.indexOf('not ok: /x/tests/d-hang.test.mjs');
  assert.deepEqual(r.lines.slice(hang), [
    'not ok: /x/tests/d-hang.test.mjs',
    '  error: test failed',
    '  duration_ms: 6155.230288',
    "  failureType: 'testCodeFailure'",
    "  signal: 'SIGKILL'",
    "  code: 'ERR_TEST_FAILURE'",
    '  # DMARK hang',
    `  # ${stop}`,
    '  run again on its own: RERUNMARK',
  ]);
});

// Review finding R3-2. The location line Node prints for a CommonJS file, on
// Linux and on Windows, is shown with the rest of the run (Node 22.23.5's TAP
// for a .cjs file with a syntax error), however far it is above the error,
// and so are the lines before the entry above, as TAP doesn't say whose they
// are.
test('a crashed file\'s location line is shown with its lines, however far above its error', () => {
  const cjs = (where) => tapRecord(tap(`# ${where}`, '# const = ;', '#       ^', "# SyntaxError: Unexpected token '='", '#     at wrapSafe (node:internal/modules/cjs/loader:1713:18)', crashed(1, 's.test.cjs', 1), summary(0, 1)), 1).lines;
  const shown = (where) => ['not ok: s.test.cjs', '  error: test failed', ...crashYaml('s.test.cjs', 1), `  # ${where}`, '  # const = ;', '  #       ^', "  # SyntaxError: Unexpected token '='", '  #     at wrapSafe (node:internal/modules/cjs/loader:1713:18)'];
  assert.deepEqual(cjs('/x/s.test.cjs:2'), shown('/x/s.test.cjs:2'));
  assert.deepEqual(cjs('C:\\\\x\\\\s.test.cjs:2'), shown('C:\\x\\s.test.cjs:2'));
  const far = ['# /x/far.test.cjs:2', '# one', '# two', '# three', '# Error: far'];
  assert.deepEqual(tapRecord(tap(far, crashed(1, 'far.test.cjs', 1), summary(0, 1)), 1).lines, ['not ok: far.test.cjs', '  error: test failed', ...crashYaml('far.test.cjs', 1), ...shownAs(far)]);
  const before = tapRecord(tap('# /x/other.test.cjs:9', passing(1, 'o1'), '# Error: mine', crashed(2, 'mine.test.cjs', 1), summary(1, 1)), 1);
  assert.deepEqual(before.lines, ['not ok: mine.test.cjs', '  error: test failed', ...crashYaml('mine.test.cjs', 1), '  # /x/other.test.cjs:9', '  # Error: mine']);
  const path = tapRecord(tap('# /x/not-a-location', '# Error: boom', crashed(1, 'p.test.cjs', 1), summary(0, 1)), 1);
  assert.deepEqual(path.lines, ['not ok: p.test.cjs', '  error: test failed', ...crashYaml('p.test.cjs', 1), '  # /x/not-a-location', '  # Error: boom']);
});

// Review finding R3-1, and review round 7. TAP doesn't say which file printed
// a "#" line, and a file's reason can come before its own passing test, so a
// crashed file is shown with every "#" line since the last crashed file, an
// earlier file's included. From Node 22.23.5's TAP: x.test.mjs logs an Error
// in a passing test; b.test.mjs logs and exits in a test; d.test.mjs logs,
// passes d1 and exits in d2; p passes p1, then throws in a timer, which the
// runner reports after p1.
const HANDLED = ['# Error: handled in x', '#     at TestContext.<anonymous> (file:///x/x.test.mjs:2:54)', '#     at Test.run (node:internal/test_runner/test:1047:25)'];
test('a crashed file is shown with every line since the last crashed file, an earlier file\'s included', () => {
  const r = tapRecord(tap(
    HANDLED, passing(1, 'x logs a handled error'), '# b: config missing, giving up', crashed(2, 'b.test.mjs', 2),
    HANDLED, passing(3, 'x logs a handled error'), '# d log 1', passing(4, 'd1'), crashed(5, 'd.test.mjs', 4),
    HANDLED, passing(6, 'x logs a handled error'), passing(7, 'p1'), '# Error: A resource generated asynchronous activity after the test ended.', crashed(8, 'p.test.mjs', 1),
    summary(5, 3),
  ), 1);
  assert.deepEqual(r.lines, [
    'not ok: b.test.mjs', '  error: test failed', ...crashYaml('b.test.mjs', 2), ...shownAs(HANDLED), '  # b: config missing, giving up',
    'not ok: d.test.mjs', '  error: test failed', ...crashYaml('d.test.mjs', 4), ...shownAs(HANDLED), '  # d log 1',
    'not ok: p.test.mjs', '  error: test failed', ...crashYaml('p.test.mjs', 1), ...shownAs(HANDLED), '  # Error: A resource generated asynchronous activity after the test ended.',
  ]);
});

// The same rule after a failing test, whose "#" lines a crashed file after it
// gets too; for files that pass more than one test, or print nothing, before
// they exit; and for a file after a crashed file, whose lines start again
// from none.
test('a crashed file\'s lines are found after a failing test, after several passing ones, and after another crashed file', () => {
  const d = ['# Error: handled in d', '#     at d (/x/d.mjs:1:1)', '#     at e (/x/d.mjs:2:1)', '#     at f (/x/d.mjs:3:1)', '# d: giving up'];
  const c = ['# c log', '# Error: c failed', '#     at c (/x/c.mjs:1:1)'];
  const r = tapRecord(tap(
    '# Error: logged by f', failing(1, 'f', ["  error: 'boom'"]), '# g: giving up', crashed(2, 'g.test.mjs', 2),
    '# x log', passing(3, 'x1'),
    d, passing(4, 'd1'), passing(5, 'd2'), crashed(6, 'd.test.mjs', 4),
    c, crashed(7, 'c.test.mjs', 1),
    passing(8, 'e1'), crashed(9, 'e.test.mjs', 3),
    summary(4, 5),
  ), 1);
  assert.deepEqual(r.lines, [
    'not ok: f', '  error: boom', ...failYaml(), '  # g: giving up',
    'not ok: g.test.mjs', '  error: test failed', ...crashYaml('g.test.mjs', 2), '  # Error: logged by f', '  # g: giving up',
    'not ok: d.test.mjs', '  error: test failed', ...crashYaml('d.test.mjs', 4), '  # x log', ...shownAs(d),
    'not ok: c.test.mjs', '  error: test failed', ...crashYaml('c.test.mjs', 1), ...shownAs(c),
    'not ok: e.test.mjs', '  error: test failed', ...crashYaml('e.test.mjs', 3),
  ]);
});

// Review finding R3-4 was about which lines are error lines. No line is
// looked for now, so a stack frame or a word that starts with "Error" is
// shown like any other.
test('a crashed file\'s run is shown whole, a stack frame or a word that starts with "Error" included', () => {
  const lines = (...after) => runOf(tapRecord(tap('# TypeError: x is not a function', ...after, crashed(1, 'y.test.mjs', 1), summary(0, 1)), 1).lines, 'y.test.mjs', 1);
  assert.deepEqual(lines('#     at new MyError (/x/y.mjs:1:1)'), ['  # TypeError: x is not a function', '  #     at new MyError (/x/y.mjs:1:1)']);
  assert.deepEqual(lines('# ErrorHandler ready'), ['  # TypeError: x is not a function', '  # ErrorHandler ready']);
});

// Review finding R4-1. A passing test's t.diagnostic lines, and what a file
// prints after its tests have ended, come after its entry, so they start the
// next crashed file's run. That run is shown whole: the earlier file's lines
// and the crashed file's reason. From Node 22.23.5's TAP, run at the default
// concurrency: p logs "Error: ..." from a timer after p1 passed, or calls
// t.diagnostic in p1, or logs an error with its stack from a timer; then q
// logs and calls process.exit(2) in its test.
const LATE_STACK = ['# Error: late error from p', '#     at Timeout._onTimeout (file:///x/a-p.test.mjs:2:51)', '#     at listOnTimeout (node:internal/timers:585:17)', '#     at process.processTimers (node:internal/timers:521:7)'];
const Q_LINES = ['# q setup step 1', '# q setup step 2', '# q setup step 3', '# q setup step 4', '# q: config missing, giving up'];
test('a crashed file is shown with its whole run after an earlier file\'s late output', () => {
  const r = tapRecord(tap(
    passing(1, 'p1'), '# Error: late log from p', Q_LINES, crashed(2, 'b-q.test.mjs', 2),
    passing(3, 'p1'), '# Error ratio 1.02 at 2x input', Q_LINES, crashed(4, 'c-q.test.mjs', 2),
    passing(5, 'p1'), LATE_STACK, '# q: giving up', crashed(6, 'd-q.test.mjs', 2),
    summary(3, 3),
  ), 1);
  assert.deepEqual(r.lines, [
    'not ok: b-q.test.mjs', '  error: test failed', ...crashYaml('b-q.test.mjs', 2), '  # Error: late log from p', ...shownAs(Q_LINES),
    'not ok: c-q.test.mjs', '  error: test failed', ...crashYaml('c-q.test.mjs', 2), '  # Error ratio 1.02 at 2x input', ...shownAs(Q_LINES),
    'not ok: d-q.test.mjs', '  error: test failed', ...crashYaml('d-q.test.mjs', 2), ...shownAs(LATE_STACK), '  # q: giving up',
  ]);
});

// Errors Node prints as a file ends, which close with indented lines, a brace
// and "Node.js vNN", are shown whole. From Node 22.23.5's TAP: a late log from
// p, then q throws at load; an assertion that fails at load; a string thrown
// at load (paths and stacks cut).
test('a crashed file\'s error at load is shown whole, with the lines that close it', () => {
  const lines = (...run) => runOf(tapRecord(tap(run, crashed(1, 'c.test.mjs', 1), summary(0, 1)), 1).lines, 'c.test.mjs', 1);
  const frame = '#     at ModuleJob.run (node:internal/modules/esm/module_job:343:25)';
  const load = ['# Error: late log from p', '# file:///x/b-q.test.mjs:2', "# throw new Error('q load boom');", '#       ^', '# Error: q load boom', '#     at file:///x/b-q.test.mjs:2:7', frame, '# Node.js v22.23.5'];
  assert.deepEqual(lines(...passing(1, 'p1'), ...load), shownAs(load));
  const assertion = ['# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '# 1 !== 2', '#     at file:///x/c.test.mjs:3:8', `${frame} {`, '#   generatedMessage: true,', "#   code: 'ERR_ASSERTION',", '# }', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...assertion), shownAs(assertion));
  const thrown = ['# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# a string', '# (Use `node --trace-uncaught ...` to show where the exception was thrown)', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...thrown), shownAs(thrown));
});

// Review finding R5C-1. An uncaught error's message can run over many lines,
// such as an assertion's diff, and all of it is shown. From Node 22.23.5's
// TAP: p logs a late error with its stack, then q fails assert.deepEqual at
// load, throws an Error with a 3-line message at load, or throws a string at
// load (paths and stacks cut).
test('a file that died of an uncaught error is shown whole, past a long message', () => {
  const lines = (...run) => runOf(tapRecord(tap(passing(1, 'p1'), LATE_STACK, run, crashed(2, 'b-q.test.mjs', 1), summary(1, 1)), 1).lines, 'b-q.test.mjs', 1);
  const frame = '#     at file:///x/b-q.test.mjs:3:8';
  const diff = ['# q setup', '# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:', '# + actual - expected', '#   {', '#     a: 1,', '# +   b: 2,', '# -   b: 9,', '#     c: 3', '#   }', `${frame} {`, '#   generatedMessage: true,', '# }', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...diff), shownAs([...LATE_STACK, ...diff]));
  const message = ['# q setup', '# file:///x/b-q.test.mjs:2', '# throw new Error(message);', '#       ^', '# Error: q line 1', '# q line 2', '# q line 3', frame, '# Node.js v22.23.5'];
  assert.deepEqual(lines(...message), shownAs([...LATE_STACK, ...message]));
  const thrown = ['# q setup', '# node:internal/modules/run_main:123', '#     triggerUncaughtException(', '#     ^', '# q a string', '# (Use `node --trace-uncaught ...` to show where the exception was thrown)', '# Node.js v22.23.5'];
  assert.deepEqual(lines(...thrown), shownAs([...LATE_STACK, ...thrown]));
});

// Review findings R5C-2 and R5C-3. A file that exits after it logged an object
// is shown with all of the object's fields, and a line that starts with
// U+00A0 is shown as it is. From Node 22.23.5's TAP: q logs steps, then an
// object with console.error, then calls process.exit; or q logs steps and a
// reason that starts with U+00A0, then exits. The second is made up: q logs
// an error with its stack before that reason.
test('a file that exited is shown whole, a logged object or an odd space included', () => {
  const lines = (...run) => runOf(tapRecord(tap(passing(1, 'p1'), LATE_STACK, run, crashed(2, 'b-q.test.mjs', 3), summary(1, 1)), 1).lines, 'b-q.test.mjs', 3);
  const object = ['# q step 1', '# q step 2', '# q step 3', '# {', "#   reason: 'config missing in /etc/q/config.json and nothing else to try',", "#   code: 'ENOCONFIG',", "#   tried: [ 'a', 'b' ]", '# }'];
  assert.deepEqual(lines(...object), shownAs([...LATE_STACK, ...object]));
  const odd = ['# q step 1', '# Error: q failed', '#     at q (/x/q.mjs:1:1)', '#     at r (/x/q.mjs:2:1)', '#     at s (/x/q.mjs:3:1)', `# ${String.fromCharCode(160)}q: indented reason`];
  assert.deepEqual(lines(...odd), shownAs([...LATE_STACK, ...odd]));
});

// A run before a passing test can be all an earlier file's, and it is shown
// whole, as TAP doesn't say whose it is.
test('a crashed file\'s run before a passing test is shown whole', () => {
  const run = ['# x log', '# Error: handled in x', '#     at x (/x/x.mjs:1:1)'];
  const r = tapRecord(tap(run, passing(1, 'x1'), crashed(2, 'y.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: y.test.mjs', '  error: test failed', ...crashYaml('y.test.mjs', 1), ...shownAs(run)]);
  const died = [...run, '# Node.js v22.23.5'];
  const d = tapRecord(tap(...died, passing(1, 'x1'), crashed(2, 'y.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(d.lines, ['not ok: y.test.mjs', '  error: test failed', ...crashYaml('y.test.mjs', 1), ...shownAs(died)]);
});

// More lines than a failing test once showed (4) are all shown for a crashed
// file, stack frames included.
test('a crashed file shows every line of its run, past the old cap of 4 lines', () => {
  const frames = Array.from({length: 6}, (_, k) => `#     at f${k} (/x/f.mjs:${k}:1)`);
  const r = tapRecord(tap(passing(1, 'a'), frames, crashed(2, 'f.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: f.test.mjs', '  error: test failed', ...crashYaml('f.test.mjs', 1), ...shownAs(frames)]);
});

// A line longer than the 200 characters a failing test's line was once cut
// to is shown whole, with its escapes, for a failing test and a crashed file.
test('a long line is shown whole, for a failing test and for a crashed file', () => {
  const long = `q: ${'x'.repeat(400)} end${String.fromCharCode(27)}`;
  const r = tapRecord(tap(failing(1, 'f', [`  error: 'boom ${'b'.repeat(400)}'`], [long]), crashed(2, 'q.test.mjs', 1), summary(0, 2)), 1);
  const escaped = `q: ${'x'.repeat(400)} end\\u001b`;
  assert.deepEqual(r.lines, ['not ok: f', `  error: boom ${'b'.repeat(400)}`, ...failYaml(), `  # ${escaped}`, 'not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), `  # ${escaped}`]);
});

// Review round 7: "uncut" and "whole" were tested only to 400 characters and
// about 120 lines, so a cut at 100,000 characters or a run kept to its last
// 10,000 lines passed. A line of a million characters, and a run of 50,000
// lines, are shown whole.
test('a crashed file\'s line of a million characters and a run of 50,000 lines are shown whole', () => {
  // A failed deepEqual on this much text builds a diff too big to print, so
  // a difference is reported by where it starts.
  const same = (got, want) => {
    const i = want.findIndex((w, k) => got[k] !== w);
    assert.ok(i < 0 && got.length === want.length, `${got.length} lines, ${want.length} wanted; first difference at line ${i}, ${String(got[i]).length} characters, ${String(want[i]).length} wanted`);
  };
  const huge = `q: ${'y'.repeat(1000000)} end`;
  same(tapRecord(tap(`# ${huge}`, crashed(1, 'q.test.mjs', 1), summary(0, 1)), 1).lines, ['not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), `  # ${huge}`]);
  const many = Array.from({length: 50000}, (_, i) => `# q line ${i}`);
  same(tapRecord(tap(many, crashed(1, 'q.test.mjs', 1), summary(0, 1)), 1).lines, ['not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), ...shownAs(many)]);
});

// Review round 7: a file that prints a line starting "Subtest: " gets a "#"
// line that looks like Node's own header for a test, and was dropped. Node's
// header is followed by its test's entry or by its subtests, indented. From
// Node 22.23.5's TAP: b prints lines shaped like TAP, then exits (path cut).
test('a crashed file\'s printed line that looks like a test header is shown, and Node\'s own header is not', () => {
  const run = ['# TLMARK1 start', '# Subtest: TLMARK2 looks like a subtest', '# ok 1 - TLMARK3 looks like ok', '# not ok 2 - TLMARK4 looks like not ok', '# 1..3', '# pass 3', '# \\# Subtest: TLMARK5 hash subtest', '# TLMARK6 reason'];
  const shown = ['  # TLMARK1 start', '  # Subtest: TLMARK2 looks like a subtest', '  # ok 1 - TLMARK3 looks like ok', '  # not ok 2 - TLMARK4 looks like not ok', '  # 1..3', '  # pass 3', '  # # Subtest: TLMARK5 hash subtest', '  # TLMARK6 reason'];
  assert.deepEqual(tapRecord(tap(run, crashed(1, 'b.test.mjs', 1), summary(0, 1)), 1).lines, ['not ok: b.test.mjs', '  error: test failed', ...crashYaml('b.test.mjs', 1), ...shown]);
  // Printed just before the next test's header, and after a failing test.
  const last = ['# q: giving up', '# Subtest: TLMARK7 last line'];
  assert.deepEqual(tapRecord(tap(last, crashed(1, 'b.test.mjs', 1), summary(0, 1)), 1).lines, ['not ok: b.test.mjs', '  error: test failed', ...crashYaml('b.test.mjs', 1), '  # q: giving up', '  # Subtest: TLMARK7 last line']);
  const after = tapRecord(tap(failing(1, 'f', ["  error: 'boom'"]), '# Subtest: TLMARK8 printed', '# q: reason', crashed(2, 'q.test.mjs', 1), summary(0, 2)), 1).lines;
  assert.deepEqual(after.slice(-10), ['  error: test failed', ...crashYaml('q.test.mjs', 1), '  # Subtest: TLMARK8 printed', '  # q: reason']);
  // A nested failing test still gets its parent's name from Node's header.
  const nested = ['# Subtest: outer', '    # Subtest: inner', '    not ok 1 - inner', '      ---', "      error: 'x'", '      ...', '    1..1', 'not ok 1 - outer', '  ---', "  failureType: 'subtestsFailed'", '  ...'];
  assert.deepEqual(tapRecord(tap(nested, summary(0, 1)), 1).lines, ['not ok: outer > inner', '  error: x']);
});

// Whatever a crashed file's lines before and after the entry above hold,
// every one of them is shown, in order. Each case has a marked reason, at a
// random place, which must be shown.
test('property: every line since the last crashed file is shown in order, with the reason', () => {
  const kinds = [(i) => `Error: e${i}`, (i) => `TypeError: t${i}`, (i) => `q log ${i}`, (i) => `    at f${i} (/x/a.mjs:1:1)`, (i) => `  code: ${i}`, () => '}', () => ']', () => 'Node.js v22.23.5', (i) => `/x/a${i}.mjs:2`, (i) => `file:///x/b${i}.mjs:3`, (i) => `src line ${i}`, () => '      ^', () => '    ^^^^', (i) => `${String.fromCharCode(160)}odd ${i}`, (i) => `q runs on Node.js v${i}`, (i) => `q: prefix: Error: p${i}`, () => '{', () => '['];
  const seed = 20261211;
  const next = generator(seed);
  const pick = (i) => kinds[Math.floor(next() * kinds.length)](i);
  for (let n = 0; n < 2000; n++) {
    const before = Array.from({length: Math.floor(next() * 6)}, (_, i) => `before ${pick(i)}`);
    const run = Array.from({length: Math.floor(next() * 40)}, (_, i) => pick(i));
    const reason = `REASON-${n}`;
    // The reason goes before the passing test or after it.
    (next() < 0.5 ? before : run).splice(Math.floor(next() * (run.length + 1)), 0, reason);
    if (next() < 0.3) run.push('Node.js v22.23.5');
    const r = tapRecord(tap(before.map((l) => `# ${l}`), passing(1, 'p1'), run.map((l) => `# ${l}`), crashed(2, 'q.test.mjs', 2), summary(1, 1)), 1);
    const why = `seed ${seed}, case ${n}: ${JSON.stringify({before, run})}`;
    assert.deepEqual(r.lines, ['not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 2), ...[...before, ...run].map((l) => `  # ${printable(l)}`)], why);
    assert.ok(r.lines.includes(`  # ${reason}`), why);
  }
});

// The "#" lines between a failing test and the next file's "# Subtest:" line
// can be either one's: TAP doesn't say. A crashed file gets them, and the
// failing test before it keeps them. Taken from Node 22.23.5's TAP for a
// failing test that calls t.diagnostic, then a file that logs and exits.
test('a crashed file after a failing test is shown with the lines between them too', () => {
  const r = tapRecord(tap(failing(1, 'growth', ["  error: 'too slow'"], ['ratio 9.1', 'b says why']), crashed(2, 'b-crash.test.mjs', 2), summary(0, 2)), 1);
  assert.deepEqual(r.lines, [
    'not ok: growth', '  error: too slow', ...failYaml(), '  # ratio 9.1', '  # b says why',
    'not ok: b-crash.test.mjs', '  error: test failed', ...crashYaml('b-crash.test.mjs', 2), '  # ratio 9.1', '  # b says why',
  ]);
});

// The lines before it are shown after the failing tests, as no failing test
// or file is shown with them.
test('a failing test that is not a crashed file is not shown with the lines before it', () => {
  const r = tapRecord(tap('# from an earlier file', passing(1, 'a'), '# logged in b', failing(2, 'b', ["  error: 'boom'"]), summary(1, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: b', '  error: boom', ...failYaml(), 'other "#" lines in the run, each shown here only:', '  # from an earlier file', '  # logged in b']);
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
    'not ok: a.test.mjs', '  error: test failed', ...crashYaml('a.test.mjs', 2), '  # a log 1', '  # a log 2',
    'not ok: b2', '  error: b fails', ...failYaml(), '  # b diag',
    'other "#" lines in the run, each shown here only:', '  # b log 1',
  ]);
});

// However many lines a crashed file has, all are shown, the ones before the
// entry above it too.
test('a crashed file shows every line however many, the ones before the entry above it too', () => {
  const logs = Array.from({length: 6}, (_, k) => `# log ${k}`);
  const r = tapRecord(tap(logs, crashed(1, 'quiet.test.mjs', 2), summary(0, 1)), 1);
  assert.deepEqual(r.lines, ['not ok: quiet.test.mjs', '  error: test failed', ...crashYaml('quiet.test.mjs', 2), ...shownAs(logs)]);
  const two = tapRecord(tap('# Error: logged by an earlier file', '# ok so far', passing(1, 'a'), '# TypeError: x is not a function', '#     at y.mjs:3', crashed(2, 'y.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(two.lines, ['not ok: y.test.mjs', '  error: test failed', ...crashYaml('y.test.mjs', 1), '  # Error: logged by an earlier file', '  # ok so far', '  # TypeError: x is not a function', '  #     at y.mjs:3']);
});

// Only a top-level entry is a file. A nested test with an exitCode field keeps
// its own "#" lines, and the lines before it stay with the file after it.
test('a nested test with an exitCode field is not read as a crashed file', () => {
  // Node prints a parent's subtests with the parent's own entry after them.
  const nested = ['# Subtest: suite', '    # Subtest: inner', '    not ok 1 - inner', '      ---', '      exitCode: 1', "      error: 'inner boom'", '      ...', '    # inner diag', '    1..1', 'not ok 1 - suite', '  ---', "  failureType: 'subtestsFailed'", '  ...'];
  const r = tapRecord(tap('# printed before', nested, crashed(2, 'suite.test.mjs', 1), summary(0, 2)), 1);
  assert.deepEqual(r.lines, ['not ok: suite > inner', '  error: inner boom', '  exitCode: 1', '  # inner diag', 'not ok: suite.test.mjs', '  error: test failed', ...crashYaml('suite.test.mjs', 1), '  # printed before']);
});

// Review finding F2. Node counts a test that timed out as cancelled, not
// failed: this is the summary Node 22.23.5 printed for one.
test('a run whose only failure is a timeout shows its cancelled count and its exit code', () => {
  const timedOut = ['# Subtest: slow', 'not ok 1 - slow', '  ---', '  duration_ms: 22.692611', "  failureType: 'testTimeoutFailure'", "  error: 'test timed out after 20ms'", "  code: 'ERR_TEST_FAILURE'", '  ...'];
  const counts = ['1..1', '# tests 1', '# suites 0', '# pass 0', '# fail 0', '# cancelled 1', '# skipped 0', '# todo 0', '# duration_ms 627.762221'];
  const r = tapRecord(tap(timedOut, counts), 1);
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, '0 pass, 0 fail, 1 cancelled, 0 skipped (exit 1)');
  assert.deepEqual(r.lines, ['not ok: slow', '  error: test timed out after 20ms', '  duration_ms: 22.692611', "  failureType: 'testTimeoutFailure'", "  code: 'ERR_TEST_FAILURE'"]);
});

test('clean counts with a non-zero or no exit code name the exit, and a pass names none', () => {
  const clean = tap(passing(1, 'a'), summary(1, 0));
  assert.equal(tapRecord(clean, 1).detail, '1 pass, 0 fail, 0 skipped (exit 1)');
  assert.equal(tapRecord(clean, null).detail, '1 pass, 0 fail, 0 skipped (no exit code)');
  assert.equal(tapRecord(clean, 0).detail, '1 pass, 0 fail, 0 skipped');
});

// Review finding F4: cases no test held.
test('a failing todo test with a message is listed apart from the failing tests', () => {
  const t = ['# Subtest: later', 'not ok 1 - later # TODO later on', '  ---', "  error: 'not yet'", '  ...'];
  const r = readTap(tap(t, summary(0, 0)));
  assert.deepEqual(r.failing, []);
  assert.deepEqual(r.todo.map((x) => x.name), ['later # TODO later on']);
});

test('a name that only starts like a todo is listed', () => {
  const [f] = readTap(tap(failing(1, 'x # TODOs', ["  error: 'boom'"]), summary(0, 1))).failing;
  assert.equal(f.name, 'x # TODOs');
});

// Review round 8 (F8): each line whole, its indent and blank lines kept.
test('a run with no result keeps every line of stdout and stderr, whole, and says it has no exit code', () => {
  const r = tapRecord('ℹ tests 2\n  ℹ pass 2  \r\n', null, 'Error: boom\n\n    at x.mjs:1\n');
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, 'no result: no "# pass N" line in its output (no exit code)');
  assert.deepEqual(r.lines, ['ℹ tests 2', '  ℹ pass 2  \\u000d', 'Error: boom', '', '    at x.mjs:1']);
  assert.deepEqual(tapRecord('ℹ tests 2\r\n  ℹ pass 2  \r\n', null).lines, ['ℹ tests 2', '  ℹ pass 2  ']);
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
    "  failureType: 'testCodeFailure'",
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
  const nested = [`# Subtest: outer ${B}#1`, '    # Subtest: inner', '    not ok 1 - inner', '      ---', `      error: 'a${B}nb${B}tc'`, '      ...', '    1..1', `not ok 1 - outer ${B}#1`, '  ---', "  failureType: 'subtestsFailed'", '  ...'];
  const todoLike = failing(2, `x ${B}# TODO`, ["  error: 'boom'"]);
  const r = tapRecord(tap(nested, todoLike, summary(0, 2)), 1);
  assert.deepEqual(r.lines, ['not ok: outer #1 > inner', `  error: a${B}u000ab${B}u0009c`, 'not ok: x # TODO', '  error: boom', ...failYaml()]);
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
// The output goes into files, so no output buffer can fill: only the time
// limit stops a run that ran, and any other spawn error is a run that did
// not run.
test('a local run stopped at its time limit is not reported as not run, and its output is saved', () => {
  const base = scratch();
  const error = Object.assign(new Error('spawnSync /usr/bin/node ETIMEDOUT'), {code: 'ETIMEDOUT'});
  const r = localResult({error, status: null, signal: 'SIGKILL', stdout: 'TAP version 13\n# Subtest: a\n', stderr: ''}, runSaver(base));
  assert.equal(r.status, 'FAIL');
  assert.match(r.detail, /^stopped: it ran past its time limit \(ETIMEDOUT\); TAP in /);
  const [folder] = readdirSync(base);
  assert.equal(readFileSync(join(base, folder, `node-test-${process.platform}.tap`), 'utf8'), 'TAP version 13\n# Subtest: a\n');
  const missing = Object.assign(new Error('spawnSync node ENOENT'), {code: 'ENOENT'});
  assert.deepEqual(localResult({error: missing, status: null, stdout: null, stderr: null}, runSaver(scratch())), {status: 'FAIL', detail: 'did not run: spawnSync node ENOENT', lines: []});
  const full = Object.assign(new Error('spawnSync node ENOBUFS'), {code: 'ENOBUFS'});
  assert.deepEqual(localResult({error: full, status: null, stdout: null, stderr: null}, runSaver(scratch())), {status: 'FAIL', detail: 'did not run: spawnSync node ENOBUFS', lines: []});
});

test('the WSL run: exit 127 is a skip, a spawn error a failure, and the node version is read from stderr', () => {
  const save = () => '';
  assert.deepEqual(wslResult({status: 127, stdout: '', stderr: 'no node in WSL\n'}, save), {status: 'SKIPPED', detail: 'no node in WSL', lines: []});
  assert.deepEqual(wslResult({error: new Error('spawnSync wsl ENOENT'), status: null}, save), {status: 'FAIL', detail: 'wsl did not run: spawnSync wsl ENOENT', lines: []});
  const out = `${tap(passing(1, 'a'), summary(1, 0))}`.replace(/\n/g, '\r\n');
  const crs = out.split('\r\n').length - 1;
  const read = `; ${crs} CR before a newline taken out of its output before it was read; 1 NUL and 1 CR before a newline taken out of its stderr before it was read`;
  assert.deepEqual(wslResult({status: 0, stdout: out, stderr: 'n\0ode v24.1.0\r\n'}, save), {status: 'PASS', detail: `WSL, v24.1.0: 1 pass, 0 fail, 0 skipped${read}`, lines: []});
  assert.equal(wslResult({status: 0, stdout: out.replace(/\r/g, ''), stderr: ''}, save).detail, 'WSL, node ?: 1 pass, 0 fail, 0 skipped');
  const stopped = Object.assign(new Error('spawnSync wsl ETIMEDOUT'), {code: 'ETIMEDOUT'});
  assert.equal(wslResult({error: stopped, status: null, stdout: 'TAP version 13\r\n', stderr: ''}, () => '; saved').detail, 'wsl stopped: it ran past its time limit (ETIMEDOUT); saved; 1 CR before a newline taken out of its output before it was read');
  // The version is shown whole, however long.
  const long = `v${'9'.repeat(200)}`;
  assert.equal(wslResult({status: 0, stdout: out.replace(/\r/g, ''), stderr: `node ${long}\n`}, save).detail, `WSL, ${long}: 1 pass, 0 fail, 0 skipped`);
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
  assert.equal(r.detail, `WSL, v18.19.1${B}u001b[31m: 1 pass, 1 fail, 0 skipped (exit 1); saved; 1 NUL taken out of its output before it was read`);
  assert.deepEqual(r.lines, ['not ok: b', '  error: boom', ...failYaml(), "the runner's stderr:", `  node v18.19.1${B}u001b[31m`]);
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

// Review round 7: with no node, the script exited before it read the file
// list, and spawnSync's write of the list then failed with EPIPE, so the run
// read as not run instead of a skip. A list longer than a pipe holds (64 KB
// on Linux) failed this way every time; a short one only when the script
// exited first, as it did under load. It now reads all of its stdin first.
test('with no node, the WSL script reads its whole file list first, so a long list is still a skip', {skip: LINUX}, () => {
  const bin = join(scratch(), 'bin');
  mkdirSync(bin);
  const list = 'a.test.mjs\0'.repeat(20000);
  for (const input of [list, 'a.test.mjs\0']) {
    const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', scriptRepo()], {input, encoding: 'utf8', env: env(bin)});
    assert.equal(r.error, undefined, `${input.length} bytes: ${r.error?.message}`);
    assert.deepEqual(wslResult(r, () => ''), {status: 'SKIPPED', detail: 'no node in WSL', lines: []});
  }
});

// Review round 7: a file that never ends (an open timer) is stopped by
// --test-timeout and reported as one top-level entry named for the file, with
// no exitCode, the failureType testTimeoutFailure and a location at line 1,
// column 1 of that file. Its lines are shown as a crashed file's are. From
// Node 22.23.5's TAP, run in /home/claude/r7fix/to1 and to2 with
// --test-timeout=2000, the folder written as /x.
const timedOut = (n, name, at, ms = 2000) => [
  `# Subtest: ${name}`, `not ok ${n} - ${name}`, '  ---', '  duration_ms: 2003.366354', "  type: 'test'",
  `  location: '${at}'`, "  failureType: 'testTimeoutFailure'", `  error: 'test timed out after ${ms}ms'`, "  code: 'ERR_TEST_FAILURE'", '  ...',
];
const timeoutCounts = (pass, cancelled) => [`1..${pass + cancelled}`, `# tests ${pass + cancelled}`, '# suites 0', `# pass ${pass}`, '# fail 0', `# cancelled ${cancelled}`, '# skipped 0', '# todo 0', '# duration_ms 2014.668257'];
test('a file stopped by --test-timeout is shown like a crashed file, with every line since the last such file', () => {
  const one = tap('# HANGMARK1 before hang', passing(1, 't'), timedOut(1, 'b.test.mjs', '/x/b.test.mjs:1:1'), timeoutCounts(1, 1));
  assert.deepEqual(readTap(one).failing, [{name: 'b.test.mjs', error: ['test timed out after 2000ms'], diagnostics: ['HANGMARK1 before hang'], failureType: 'testTimeoutFailure', file: true, location: '/x/b.test.mjs:1:1', took: 2.003366354, yaml: timeoutYaml('/x/b.test.mjs:1:1').map((l) => l.slice(2))}]);
  const r = tapRecord(one, 1);
  assert.equal(r.detail, '1 pass, 0 fail, 1 cancelled, 0 skipped (exit 1)');
  assert.deepEqual(r.lines, ['not ok: b.test.mjs', '  error: test timed out after 2000ms', ...timeoutYaml('/x/b.test.mjs:1:1'), '  # HANGMARK1 before hang']);
  // A test that timed out is not a file: its location is its own line. The
  // file it is in, stopped later, gets the line printed before that test.
  const two = tap('# TO2MARK1 printed at load', timedOut(1, 'slow', '/x/t.test.mjs:3:1', 300), passing(2, 'fast'), timedOut(1, 't.test.mjs', '/x/t.test.mjs:1:1'), timeoutCounts(1, 2));
  assert.deepEqual(readTap(two).failing.map((t) => [t.name, t.file, t.diagnostics]), [['slow', false, []], ['t.test.mjs', true, ['TO2MARK1 printed at load']]]);
  assert.deepEqual(tapRecord(two, 1).lines, [
    'not ok: slow', '  error: test timed out after 300ms', ...timeoutYaml('/x/t.test.mjs:3:1'),
    'not ok: t.test.mjs', '  error: test timed out after 2000ms', ...timeoutYaml('/x/t.test.mjs:1:1'), '  # TO2MARK1 printed at load',
  ]);
});

// The location names the file whole: the entry's name is a path from the
// run's folder, at the end of the location after a / or a \. The Windows form
// is how Node writes a path there (util.inspect doubles each backslash, and
// the TAP reporter each one in a name); it was not run on Windows.
test('only a timeout at line 1, column 1 of the entry\'s own file makes it a file', () => {
  const file = (name, at, nested = false) => {
    const lines = timedOut(1, name, at);
    const text = tap(nested ? ['# Subtest: parent', ...lines.map((l) => `    ${l}`), 'not ok 1 - parent', '  ---', "  failureType: 'subtestsFailed'", '  ...'] : lines, timeoutCounts(0, 1));
    return readTap(text).failing.map((t) => t.file);
  };
  assert.deepEqual(file('sub/b.test.mjs', '/x/sub/b.test.mjs:1:1'), [true]);
  assert.deepEqual(file('sub/b.test.mjs', 'file:///x/sub/b.test.mjs:1:1'), [true]);
  assert.deepEqual(file('b.test.mjs', 'b.test.mjs:1:1'), [true]);
  assert.deepEqual(file(String.raw`sub\\b.test.mjs`, String.raw`C:\\x\\sub\\b.test.mjs:1:1`), [true]);
  assert.deepEqual(file('b.test.mjs', '/x/xb.test.mjs:1:1'), [false]);
  assert.deepEqual(file('b.test.mjs', '/x/other.test.mjs:1:1'), [false]);
  assert.deepEqual(file('b.test.mjs', '/x/b.test.mjs:1:2'), [false]);
  assert.deepEqual(file('b.test.mjs', '/x/b.test.mjs:11:1'), [false]);
  assert.deepEqual(file('b.test.mjs', ''), [false]);
  assert.deepEqual(file('b.test.mjs', '/x/b.test.mjs:1:1', true), [false]);
});

// The release check runs a crashed or timed-out file again on its own, and
// shows how that run ended and all it printed, each line escaped, after the
// file's "#" lines. A failing test is not run again.
test('a crashed or timed-out file is shown with what it printed when run again on its own', () => {
  const asked = [];
  const rerun = (name) => {
    asked.push(name);
    return {how: `node ${name}, exit 7`, lines: [`${name} again`, `bell${String.fromCharCode(7)}`, '']};
  };
  const r = tapRecord(tap(
    failing(1, 'f', ["  error: 'boom'"], ['f log']), crashed(2, 'q.test.mjs', 1),
    '# HANG', timedOut(3, 'h.test.mjs', '/x/h.test.mjs:1:1'), summary(0, 3),
  ), 1, '', null, rerun);
  assert.deepEqual(asked, ['q.test.mjs', 'h.test.mjs']);
  assert.deepEqual(r.lines, [
    'not ok: f', '  error: boom', ...failYaml(), '  # f log',
    'not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), '  # f log', '  run again on its own: node q.test.mjs, exit 7', '  | q.test.mjs again', '  | bell\\u0007', '  | ',
    'not ok: h.test.mjs', '  error: test timed out after 2000ms', ...timeoutYaml('/x/h.test.mjs:1:1'), '  # HANG', '  run again on its own: node h.test.mjs, exit 7', '  | h.test.mjs again', '  | bell\\u0007', '  | ',
  ]);
  // A passing run, and a run with no result, run nothing again.
  tapRecord(tap(passing(1, 'a'), summary(1, 0)), 0, '', null, rerun);
  tapRecord('no tap here', 1, '', null, rerun);
  assert.equal(asked.length, 2);
});

// localRerun, run for real: stdout and stderr in the order printed, every
// line of a long output, the exit, and a file that hangs stopped. A name the
// TAP gives that is not a file inside the repo is not run; a file whose name
// starts with "-" or ".." is, by its full path.
test('a file run again on its own prints all it printed, in order, and only a file in the repo is run', () => {
  const root = scratch();
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), {recursive: true});
    writeFileSync(join(root, name), text);
  };
  write('mix.test.mjs', "console.log('A1'); console.error('B1'); console.log('A2'); process.exitCode = 3;\n");
  write('many.test.mjs', "for (let i = 0; i < 300; i++) console.log(`line ${i}`);\nprocess.exit(1);\n");
  write('hang.test.mjs', "console.log('HANGING'); setInterval(() => {}, 1000);\n");
  write('-x.test.mjs', "console.log('DASH');\n");
  write('..x.test.mjs', "console.log('DOTS');\n");
  write('sub/t.test.mjs', "import {test} from 'node:test';\ntest('p', () => {});\nsetTimeout(() => { throw new Error('SUBMARK late'); }, 50);\n");
  mkdirSync(join(root, 'd'));
  const again = localRerun(root, 5);
  assert.deepEqual(again('mix.test.mjs'), {how: 'node mix.test.mjs, exit 3', lines: ['A1', 'B1', 'A2']});
  const many = again('many.test.mjs');
  assert.equal(many.how, 'node many.test.mjs, exit 1');
  assert.deepEqual(many.lines, Array.from({length: 300}, (_, i) => `line ${i}`));
  assert.deepEqual(again('hang.test.mjs'), {how: 'node hang.test.mjs, stopped after 5 seconds', lines: ['HANGING']});
  assert.deepEqual(again('-x.test.mjs'), {how: 'node -x.test.mjs, exit 0', lines: ['DASH']});
  assert.deepEqual(again('..x.test.mjs'), {how: 'node ..x.test.mjs, exit 0', lines: ['DOTS']});
  // Run under node --test, which sets NODE_TEST_CONTEXT, node:test in the
  // file still prints its report as text, not as data for a parent runner,
  // which holds NULs and bytes that aren't UTF-8.
  // The name it gives is the file's path from the repo with the system's own
  // separator, as Node's TAP names a file: sub\t.test.mjs on Windows.
  const sub = again('sub/t.test.mjs');
  assert.equal(sub.how, `node ${join('sub', 't.test.mjs')}, exit 1`);
  assert.ok(sub.lines.some((l) => l.includes('SUBMARK late')), JSON.stringify(sub));
  assert.ok(sub.lines.some((l) => /\bp\b/.test(l) && !l.includes('SUBMARK')), JSON.stringify(sub));
  const notText = new RegExp(`[${String.fromCharCode(0)}${String.fromCharCode(0xfffd)}]`);
  assert.deepEqual(sub.lines.filter((l) => notText.test(l)), []);
  const outside = join(dirname(root), 'outside.test.mjs');
  for (const name of ['../outside.test.mjs', outside, 'missing.test.mjs', 'd', '--eval=1', '']) {
    assert.deepEqual(again(name), {how: 'not run: not a file in the repo', lines: []}, name);
  }
});

// A stand-in for spawnSync for a file run again: it writes `out` into the
// file the run's stdout and stderr go to, after `wait` milliseconds, as a run
// that took that long, and returns `result`. Each call is kept in `calls`.
const rerunFake = (calls, result, out = '', wait = 0) => (cmd, args, options) => {
  calls.push({cmd, args, options});
  if (wait) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
  if (out) writeSync(options.stdio[1], out);
  return result;
};

// wslRerun, with a stand-in for spawnSync: the script and its arguments,
// stdout and stderr into one file, a name not in the file list not run, a
// name that starts with "-" run (RERUN_SCRIPT gives it to node after "--"),
// timeout's 124 and 137 read as stopped only when the run took the whole
// limit, spawnSync's own limit read as stopped, and NUL and CR taken out.
test('a file run again in WSL is run by RERUN_SCRIPT from the repo\'s folder, and only a listed file', () => {
  const calls = [];
  const files = new Set(['a.test.mjs', '-a.test.mjs']);
  const at = 'node a.test.mjs in WSL, from the repo\'s own folder';
  const ran = wslRerun('/mnt/c/repo', files, 60, rerunFake(calls, {status: 3, signal: null}, `A1\r\nB${String.fromCharCode(0)}1\r\nwsl: warns\r\n`))('a.test.mjs');
  assert.deepEqual(ran, {how: `${at}, exit 3; 1 NUL and 3 CR before a newline taken out of its output before it was read`, lines: ['A1', 'B1', 'wsl: warns']});
  assert.deepEqual(calls[0].cmd, 'wsl');
  assert.deepEqual(calls[0].args, ['-e', 'sh', '-c', RERUN_SCRIPT, 'sh', '/mnt/c/repo', 'a.test.mjs', '60']);
  assert.equal(calls[0].options.timeout, 90_000);
  assert.equal(calls[0].options.killSignal, 'SIGKILL');
  assert.equal(calls[0].options.stdio[0], 'ignore');
  assert.equal(typeof calls[0].options.stdio[1], 'number');
  assert.equal(calls[0].options.stdio[2], calls[0].options.stdio[1]);
  // 124 or 137 from a run that ended at once is the file's own exit.
  for (const code of [124, 137]) {
    assert.equal(wslRerun('/r', files, 60, rerunFake(calls, {status: code, signal: null}))('a.test.mjs').how, `${at}, exit ${code}`);
    assert.equal(wslRerun('/r', files, 1, rerunFake(calls, {status: code, signal: null}, '', 1100))('a.test.mjs').how, `${at}, stopped after 1 seconds`);
  }
  assert.equal(wslRerun('/r', files, 60, rerunFake(calls, {status: null, error: Object.assign(new Error('t'), {code: 'ETIMEDOUT'})}))('a.test.mjs').how, `${at}, stopped after 90 seconds`);
  assert.equal(wslRerun('/r', files, 60, rerunFake(calls, {status: null, signal: 'SIGKILL'}))('a.test.mjs').how, `${at}, no exit code, SIGKILL`);
  // A file that crashed after 100 seconds is given 200, and wsl.exe 230.
  wslRerun('/r', files, 60, rerunFake(calls, {status: 1, signal: null}))('a.test.mjs', '', 100);
  assert.deepEqual([calls.at(-1).args.at(-1), calls.at(-1).options.timeout], ['200', 230_000]);
  const dash = wslRerun('/r', files, 60, rerunFake(calls, {status: 0, signal: null}, 'DASH\n'))('-a.test.mjs');
  assert.deepEqual(dash, {how: 'node -a.test.mjs in WSL, from the repo\'s own folder, exit 0', lines: ['DASH']});
  assert.equal(calls.at(-1).args[6], '-a.test.mjs');
  // Review round 4, third review (finding 16): a location that is a listed
  // name itself, not a full path, names that file, not a shorter name it
  // ends with.
  const nested = new Set(['dev/x.mjs', 'test/dev/x.mjs']);
  wslRerun('/r', nested, 60, rerunFake(calls, {status: 0, signal: null}))('dev/x.mjs', 'test/dev/x.mjs:1:1');
  assert.equal(calls.at(-1).args[6], 'test/dev/x.mjs');
  wslRerun('/r', nested, 60, rerunFake(calls, {status: 0, signal: null}))('x', '/tmp/tmp.Q/test/dev/x.mjs:1:1');
  assert.equal(calls.at(-1).args[6], 'test/dev/x.mjs');
  assert.deepEqual(wslRerun('/r', nested, 60, rerunFake(calls, {status: 0}))('x', 'ttest/dev/x.mjs:1:1'), {how: 'not run: not a file in the repo', lines: []});
  const before = calls.length;
  for (const name of ['b.test.mjs', '../a.test.mjs', '']) {
    assert.deepEqual(wslRerun('/r', files, 60, rerunFake(calls, {status: 0}))(name), {how: 'not run: not a file in the repo', lines: []}, name);
  }
  assert.equal(calls.length, before);
});

// How long a file run again may take, and that a file run again locally is
// given it: the limit it is given, or twice as long as it ran before it
// crashed, whichever is longer. A file that timed out has no time (null).
test('a file that crashed late is given twice as long as it ran, run again', () => {
  assert.equal(rerunLimit(60, null), 60);
  assert.equal(rerunLimit(60, 0), 60);
  assert.equal(rerunLimit(60, 29.9), 60);
  assert.equal(rerunLimit(60, 30), 60);
  assert.equal(rerunLimit(60, 30.2), 61);
  assert.equal(rerunLimit(60, 100), 200);
  const root = scratch();
  writeFileSync(join(root, 'late.test.mjs'), '');
  const calls = [];
  const how = localRerun(root, 60, rerunFake(calls, {status: 1, signal: null}))('late.test.mjs', '', 100).how;
  assert.equal(how, 'node late.test.mjs, exit 1');
  assert.equal(calls[0].options.timeout, 200_000);
  assert.equal(calls[0].options.killSignal, 'SIGKILL');
  assert.equal(calls[0].options.cwd, root);
  // The time a crashed entry took is passed on; a timed-out file's is not.
  const seen = [];
  tapRecord(tap(crashed(1, 'q.test.mjs', 1), timedOut(2, 'h.test.mjs', '/x/h.test.mjs:1:1'), summary(0, 2)), 1, '', null, (name, location, took) => {
    seen.push([name, took]);
    return {how: 'exit 1', lines: []};
  });
  assert.deepEqual(seen, [['q.test.mjs', 0.065037284], ['h.test.mjs', null]]);
});

// RERUN_SCRIPT itself, run by the local sh: the file's lines in order with
// its exit code, and timeout's 124 for a file that hangs.
test('RERUN_SCRIPT runs the file from the folder it is given, in order, and stops it at the time limit', {skip: LINUX}, () => {
  const root = scratch();
  writeFileSync(join(root, 'mix.test.mjs'), "console.log('A1'); console.error('B1'); console.log('A2'); process.exitCode = 3;\n");
  writeFileSync(join(root, 'hang.test.mjs'), "console.log('HANGING'); setInterval(() => {}, 1000);\n");
  const sh = (name, seconds) => spawnSync('/bin/sh', ['-c', RERUN_SCRIPT, 'sh', root, name, String(seconds)], {encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`)});
  const mix = sh('mix.test.mjs', 60);
  assert.equal(mix.status, 3, mix.stderr);
  assert.equal(mix.stdout, 'A1\nB1\nA2\n');
  assert.equal(mix.stderr, '');
  const hang = sh('hang.test.mjs', 5);
  assert.equal(hang.status, 124, hang.stderr);
  assert.equal(hang.stdout, 'HANGING\n');
});

// A blank "#" line is part of what was printed, as a blank line in an error
// message or between two parts of a reason is: it is kept, as a blank error
// line is.
test('a blank "#" line is kept, for a failing test and for a crashed file', () => {
  const r = tapRecord(tap(failing(1, 'f', ["  error: 'boom'"], ['a', '', 'b']), crashed(2, 'q.test.mjs', 1), summary(0, 2)), 1);
  assert.deepEqual(r.lines, ['not ok: f', '  error: boom', ...failYaml(), '  # a', '  # ', '  # b', 'not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), '  # a', '  # ', '  # b']);
});

// A failing test's t.diagnostic line that reads "Subtest: x" comes in the TAP
// as "# Subtest: x", like Node's header, but no test follows it: it is one of
// the test's lines, and so are the lines after it, up to the next header:
// here the next file's reason too, as TAP doesn't say which file printed it.
// From Node 22.23.5's TAP.
test('a failing test\'s line that looks like a header is one of its lines, as are the lines after it', () => {
  const r = tapRecord(tap(failing(1, 'f', ["  error: 'DGMARK3 f fails'"], ['Subtest: DGMARK1 looks like a header', 'DGMARK2 after it']), '# DGMARK4 reason', crashed(2, 'b.test.mjs', 1), summary(0, 2)), 1);
  assert.deepEqual(r.lines, [
    'not ok: f', '  error: DGMARK3 f fails', ...failYaml(), '  # Subtest: DGMARK1 looks like a header', '  # DGMARK2 after it', '  # DGMARK4 reason',
    'not ok: b.test.mjs', '  error: test failed', ...crashYaml('b.test.mjs', 1), '  # Subtest: DGMARK1 looks like a header', '  # DGMARK2 after it', '  # DGMARK4 reason',
  ]);
});

// Review round 8: what a file prints comes at column 0, even between a
// parent's subtests or between a test's header and its entry, so a printed
// "Subtest: X" line can sit where Node's own header would. A "# Subtest: X"
// line is Node's only when the next entry at its indent is X's. From Node
// 22.23.5's TAP, the folder written as /x.
test('a "Subtest: X" line a file prints between subtests, or between a header and its entry, is a printed line', () => {
  const nested = [
    '# Subtest: parent', '    # Subtest: child1', '    ok 1 - child1', '      ---', '      duration_ms: 201.2', "      type: 'test'", '      ...',
    '# Subtest: FAKEMARK1',
    '    # Subtest: child2', '    not ok 2 - child2', '      ---', '      duration_ms: 201.4', "      type: 'test'", "      location: '/x/a.test.mjs:7:11'",
    "      failureType: 'testCodeFailure'", "      error: 'CH2MARK1 fails'", "      code: 'ERR_TEST_FAILURE'", '      ...', '    1..2',
    'not ok 1 - parent', '  ---', '  duration_ms: 605.1', "  type: 'test'", "  location: '/x/a.test.mjs:3:1'", "  failureType: 'subtestsFailed'", "  error: '1 subtest failed'", "  code: 'ERR_TEST_FAILURE'", '  ...',
  ];
  const zz = ['# Subtest: zz', 'ok 2 - zz', '  ---', '  duration_ms: 0.5', "  type: 'test'", '  ...'];
  const exited = ['# ZMARK1 reason', '# Subtest: b.test.mjs', 'not ok 2 - b.test.mjs', '  ---', '  duration_ms: 1520.3', "  type: 'test'", "  location: '/x/b.test.mjs:1:1'",
    "  failureType: 'testCodeFailure'", '  exitCode: 9', '  signal: ~', "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...'];
  const r = tapRecord(tap(nested, zz, exited, summary(2, 3)), 1);
  assert.deepEqual(r.lines, [
    'not ok: parent > child2', '  error: CH2MARK1 fails', '  duration_ms: 201.4', "  type: 'test'", "  location: '/x/a.test.mjs:7:11'", "  failureType: 'testCodeFailure'", "  code: 'ERR_TEST_FAILURE'",
    'not ok: b.test.mjs', '  error: test failed', '  duration_ms: 1520.3', "  type: 'test'", "  location: '/x/b.test.mjs:1:1'", "  failureType: 'testCodeFailure'", '  exitCode: 9', '  signal: ~', "  code: 'ERR_TEST_FAILURE'",
    '  # Subtest: FAKEMARK1', '  # ZMARK1 reason',
  ]);
  // A passing file's stderr line between Node's header and its entry: the
  // header is still Node's, so it is not shown as a printed line.
  const chatty = ['# chatter 1', '# Subtest: c1', '# chatter 2', 'ok 1 - c1', '  ---', '  duration_ms: 0.9', "  type: 'test'", '  ...'];
  const q = tapRecord(tap(chatty, '# reason', crashed(2, 'q.test.mjs', 1), summary(1, 1)), 1);
  assert.deepEqual(q.lines, ['not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), '  # chatter 1', '  # chatter 2', '  # reason']);
  // A todo or skipped test's header is Node's too.
  const todo = ['# Subtest: t', '# printed', 'not ok 1 - t # TODO later', '  ---', '  ...', '# Subtest: s', 'ok 2 - s # SKIP why', '  ---', '  ...'];
  assert.deepEqual(tapRecord(tap(todo, crashed(3, 'q.test.mjs', 1), summary(0, 1, 1, 1)), 1).lines, ['not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), '  # printed', "failing todo tests, which Node doesn't count as failures:", 'not ok: t # TODO later']);
});

// Review round 9 (third review, F1): each entry has one header, the last
// "# Subtest: X" line at its indent before it. A file's printed "Subtest: X"
// comes before the header of the test that printed it, and a test's
// t.diagnostic("Subtest: X") comes after its own entry, before X's header.
// From Node 22.23.5's TAP, the folder written as /x and stacks left out.
test('a printed or t.diagnostic "Subtest: X" line before X\'s own header is a printed line', () => {
  const printed = [
    '# Subtest: X', '# HDRMARK1 printed by X', '# Subtest: X', 'ok 1 - X', '  ---', '  duration_ms: 0.98', "  type: 'test'", '  ...',
  ];
  const f = [
    '# Subtest: f', 'not ok 2 - f', '  ---', '  duration_ms: 0.59', "  type: 'test'", "  location: '/x/a.test.mjs:2:1'", "  failureType: 'testCodeFailure'", "  error: 'HDRMARK2 f fails'", "  code: 'ERR_TEST_FAILURE'", '  ...',
    '# Subtest: g', '# HDRMARK3 after', '# Subtest: g', 'ok 3 - g', '  ---', '  duration_ms: 0.13', "  type: 'test'", '  ...',
  ];
  const p = [
    '# Subtest: p', '    # Subtest: c1', '    ok 1 - c1', '      ---', '      duration_ms: 0.2', "      type: 'test'", '      ...',
    '    # Subtest: c2', '    # Subtest: c2', '    not ok 2 - c2', '      ---', '      duration_ms: 0.11', "      type: 'test'", "      location: '/x/a.test.mjs:6:11'",
    "      failureType: 'testCodeFailure'", "      error: 'HDRMARK4 c2 fails'", "      code: 'ERR_TEST_FAILURE'", '      ...', '    1..2',
    'not ok 4 - p', '  ---', '  duration_ms: 0.58', "  type: 'test'", "  location: '/x/a.test.mjs:4:1'", "  failureType: 'subtestsFailed'", "  error: '1 subtest failed'", "  code: 'ERR_TEST_FAILURE'", '  ...',
  ];
  const r = tapRecord(tap(printed, f, p, summary(2, 2)), 1);
  assert.deepEqual(r.lines, [
    'not ok: f', '  error: HDRMARK2 f fails', '  duration_ms: 0.59', "  type: 'test'", "  location: '/x/a.test.mjs:2:1'", "  failureType: 'testCodeFailure'", "  code: 'ERR_TEST_FAILURE'",
    '  # Subtest: g', '  # HDRMARK3 after',
    'not ok: p > c2', '  error: HDRMARK4 c2 fails', '  duration_ms: 0.11', "  type: 'test'", "  location: '/x/a.test.mjs:6:11'", "  failureType: 'testCodeFailure'", "  code: 'ERR_TEST_FAILURE'",
    'other "#" lines in the run, each shown here only:', '  # Subtest: X', '  # HDRMARK1 printed by X', '      # Subtest: c2',
  ]);
});

// Review round 8 (F3, F7, F9): the file run again is the one the entry's
// location names, as a test that is not a file can be named like another
// file, and a name with a control character comes escaped in the TAP. Its
// real path must be inside the repo's real path: a link out of the repo is
// not followed.
test('a file run again on its own is the one its location names, inside the repo\'s real path', () => {
  const root = scratch();
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), {recursive: true});
    writeFileSync(join(root, name), text);
  };
  write('dev/x.mjs', "console.log('DEVX');\n");
  write('test/dev/x.mjs', "console.log('TESTDEVX');\n");
  const outside = scratch();
  writeFileSync(join(outside, 'o.test.mjs'), "console.log('OUTSIDE');\n");
  // A link to a folder is a junction on Windows, which needs no extra right.
  const link = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : undefined);
  link(outside, join(root, 'link'));
  const again = localRerun(root, 5);
  // The name shown is the file's path from the repo with the system's own
  // separator. A location comes as Node writes it: a full path with the
  // system's separator (join), and also checked with "/" after the folder,
  // and after "file://".
  const devx = {how: `node ${join('dev', 'x.mjs')}, exit 0`, lines: ['DEVX']};
  const testdevx = {how: `node ${join('test', 'dev', 'x.mjs')}, exit 0`, lines: ['TESTDEVX']};
  assert.deepEqual(again('dev/x.mjs', `${join(root, 'test', 'dev', 'x.mjs')}:1:1`), testdevx);
  assert.deepEqual(again('dev/x.mjs', `${root}/test/dev/x.mjs:1:1`), testdevx);
  assert.deepEqual(again('dev/x.mjs', `file://${root}/test/dev/x.mjs:1:1`), testdevx);
  assert.deepEqual(again('dev/x.mjs'), devx);
  // Windows doesn't allow a tab in a file name.
  if (process.platform !== 'win32') {
    const tab = String.fromCharCode(9);
    write(`a${tab}b.test.mjs`, "console.log('TABNAME');\n");
    assert.deepEqual(again(`a${B}tb.test.mjs`, `${root}/a${tab}b.test.mjs:1:1`), {how: `node a${tab}b.test.mjs, exit 0`, lines: ['TABNAME']});
  }
  const refused = {how: 'not run: not a file in the repo', lines: []};
  assert.deepEqual(again('link/o.test.mjs'), refused);
  assert.deepEqual(again('link/o.test.mjs', `${join(root, 'link', 'o.test.mjs')}:1:1`), refused);
  assert.deepEqual(again('o.test.mjs', `${join(outside, 'o.test.mjs')}:1:1`), refused);
  assert.deepEqual(again('dev/x.mjs', `${join(root, 'missing.mjs')}:1:1`), refused);
  assert.deepEqual(again('dev', `${join(root, 'dev')}:1:1`), refused);
  // A repo reached through a link, as the OS temp folder is on macOS, is read
  // by its real path, and its files are still inside it.
  const linked = join(scratch(), 'repo-link');
  link(root, linked);
  assert.deepEqual(localRerun(linked, 5)('dev/x.mjs'), devx);
  assert.deepEqual(localRerun(linked, 5)('dev/x.mjs', `${join(root, 'test', 'dev', 'x.mjs')}:1:1`), testdevx);
  // An absolute name inside the repo is the same file.
  assert.deepEqual(again(join(root, 'dev/x.mjs')), devx);
  // Review round 4, third review (finding 16): a location that is not a
  // full path names a file from the repo, not the file the name names.
  assert.deepEqual(again('dev/x.mjs', 'test/dev/x.mjs:1:1'), testdevx);
  assert.deepEqual(again('dev/x.mjs', 'file://test/dev/x.mjs:1:1'), testdevx);
  assert.deepEqual(again('dev/x.mjs', '../outside.mjs:1:1'), refused);
});

// Review round 8 (F4): a file that ignores SIGTERM is still stopped at the
// time limit, with SIGKILL, and does not hold the release check.
test('a file run again that ignores SIGTERM is still stopped at the time limit', () => {
  const root = scratch();
  writeFileSync(join(root, 'stubborn.test.mjs'), "process.on('SIGTERM', () => {}); console.log('STUBBORN'); setInterval(() => {}, 1000);\n");
  const start = Date.now();
  assert.deepEqual(localRerun(root, 2)('stubborn.test.mjs'), {how: 'node stubborn.test.mjs, stopped after 2 seconds', lines: ['STUBBORN']});
  assert.ok(Date.now() - start < 15_000, `took ${Date.now() - start} ms`);
});

test('RERUN_SCRIPT kills a file that ignores SIGTERM, runs a name that starts with "-", and stops at a folder it can\'t enter', {skip: LINUX}, () => {
  const root = scratch();
  writeFileSync(join(root, 'stubborn.test.mjs'), "process.on('SIGTERM', () => {}); console.log('STUBBORN'); setInterval(() => {}, 1000);\n");
  writeFileSync(join(root, '-x.test.mjs'), "console.log('DASH');\n");
  const sh = (where, name, seconds) => spawnSync('/bin/sh', ['-c', RERUN_SCRIPT, 'sh', where, name, String(seconds)], {encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`)});
  const start = Date.now();
  const stubborn = sh(root, 'stubborn.test.mjs', 2);
  const took = Date.now() - start;
  // GNU timeout sends SIGTERM at 2 seconds, which the file ignores, and
  // SIGKILL 5 seconds later (-k 5). Its caller then sees one of two forms of
  // that kill: the signal SIGKILL, when timeout's kill of its process group
  // takes timeout too (here), or exit 137, 128 + SIGKILL, when timeout lives
  // on to exit with it (the Ubuntu runner on GitHub, 2026-12-12). Both are
  // the kill after -k, and the time shows it came after the 7 seconds.
  assert.ok(stubborn.signal === 'SIGKILL' || (stubborn.signal === null && stubborn.status === 137), JSON.stringify(stubborn));
  assert.equal(stubborn.stdout, 'STUBBORN\n');
  assert.ok(took >= 7000 && took < 20_000, `took ${took} ms`);
  const dash = sh(root, '-x.test.mjs', 60);
  assert.equal(dash.status, 0, dash.stderr);
  assert.equal(dash.stdout, 'DASH\n');
  const gone = sh(join(root, 'gone'), '-x.test.mjs', 60);
  assert.notEqual(gone.status, 0);
  assert.match(gone.stdout, /gone/);
  assert.doesNotMatch(gone.stdout, /DASH/);
  // dash ends at a failed cd by itself, bash goes on, so the script's own
  // exit is checked with bash too, which some systems run as sh. It starts in
  // the folder that holds the file, so a script that went on would run it.
  if (existsSync('/bin/bash')) {
    const bash = spawnSync('/bin/bash', ['-c', RERUN_SCRIPT, 'sh', join(root, 'gone'), '-x.test.mjs', '60'], {cwd: root, encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`)});
    assert.notEqual(bash.status, 0);
    assert.match(bash.stdout, /gone/);
    assert.doesNotMatch(bash.stdout, /DASH/);
  }
});

// Review round 4, third review (finding 12): RERUN_SCRIPT runs only a file
// whose real path is inside the folder's real path, as localRerun does. A
// listed name can be a link out of the repo, and the folder it is given is the
// repo's own, where files git ignores are too. A link inside the folder, and
// a folder reached through a link, still run.
test('RERUN_SCRIPT runs only a file whose real path is inside the folder', {skip: LINUX}, () => {
  const top = scratch();
  const root = join(top, 'repo');
  mkdirSync(join(root, 'd'), {recursive: true});
  writeFileSync(join(top, 'outside.test.mjs'), "console.log('OUTMARK ran');\n");
  writeFileSync(join(root, 'in.test.mjs'), "console.log('INMARK ran');\n");
  symlinkSync(join(top, 'outside.test.mjs'), join(root, 'out.test.mjs'));
  symlinkSync(join(root, 'in.test.mjs'), join(root, 'alias.test.mjs'));
  symlinkSync(root, join(top, 'via'));
  const sh = (where, name) => spawnSync('/bin/sh', ['-c', RERUN_SCRIPT, 'sh', where, name, '30'], {encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`)});
  const out = sh(root, 'out.test.mjs');
  assert.deepEqual([out.status, out.stdout], [1, "not run: out.test.mjs is not in the repo's folder\n"]);
  const up = sh(root, '../outside.test.mjs');
  assert.deepEqual([up.status, up.stdout], [1, "not run: ../outside.test.mjs is not in the repo's folder\n"]);
  const dir = sh(root, 'd');
  assert.deepEqual([dir.status, dir.stdout], [1, 'not run: d is not a file\n']);
  const missing = sh(root, 'missing.test.mjs');
  assert.equal(missing.status, 1);
  assert.doesNotMatch(missing.stdout, /MARK/);
  for (const [where, name] of [[root, 'in.test.mjs'], [root, 'alias.test.mjs'], [join(top, 'via'), 'in.test.mjs']]) {
    const r = sh(where, name);
    assert.deepEqual([r.status, r.stdout], [0, 'INMARK ran\n'], `${where} ${name}`);
  }
});

// Review round 8 (F5, F12) and the second review of round 4 (finding 5):
// every line of a long output, a very long line whole, and an output over
// READ_LIMIT, or one that can't be read, kept in its file and named, not read.
test('a file run again has every line of a long output, and an output too long to read is kept and named', () => {
  const root = scratch();
  writeFileSync(join(root, 'long.test.mjs'), "for (let i = 0; i < 5000; i++) console.log(`line ${i}`);\nconsole.log('y'.repeat(100000));\n");
  const long = localRerun(root, 30)('long.test.mjs');
  assert.equal(long.how, 'node long.test.mjs, exit 0');
  assert.deepEqual(long.lines, [...Array.from({length: 5000}, (_, i) => `line ${i}`), 'y'.repeat(100000)]);
  assert.equal(READ_LIMIT, 64 * 1024 * 1024);
  writeFileSync(join(root, 'huge.test.mjs'), '');
  const kept = (size) => {
    // A stand-in for spawnSync that makes the output `size` bytes, as a
    // sparse file of NULs.
    const r = localRerun(root, 30, (cmd, args, options) => {
      ftruncateSync(options.stdio[1], size);
      return {status: 0, signal: null};
    })('huge.test.mjs');
    const m = /^node huge\.test\.mjs, exit 0; its output \((\d+) bytes\) is not read here \(over the 67108864 bytes the report reads\), so it is kept in (.+)$/s.exec(r.how);
    if (m) {
      folders.push(dirname(m[2]));
      assert.equal(Number(m[1]), size);
      assert.equal(statSync(m[2]).size, size);
      assert.deepEqual(r.lines, []);
    }
    return [Boolean(m), r];
  };
  assert.deepEqual(kept(READ_LIMIT + 1)[0], true);
  assert.deepEqual(kept(constants.MAX_STRING_LENGTH + 1)[0], true);
  const [over, at] = kept(READ_LIMIT);
  assert.equal(over, false);
  assert.deepEqual([at.how, at.lines.length, at.lines[0].length], ['node huge.test.mjs, exit 0', 1, READ_LIMIT]);
});

// An output that can't be read is kept and named, not read, and so is one
// gone after the run. The stand-in finds the output's file by its fd, in
// /proc, which only Linux has.
const PROC = process.platform === 'linux' ? false : 'it reads /proc, which only Linux has';
test('a file run again whose output can\'t be read has its folder kept and named', {skip: PROC}, () => {
  const root = scratch();
  writeFileSync(join(root, 'huge.test.mjs'), '');
  // The run left a folder where the file was.
  const odd = localRerun(root, 30, (cmd, args, options) => {
    const out = readlinkSync(`/proc/self/fd/${options.stdio[1]}`);
    rmSync(out);
    mkdirSync(out);
    return {status: 2, signal: null};
  })('huge.test.mjs');
  const m = /^node huge\.test\.mjs, exit 2; its output \(\d+ bytes\) is not read here \(EISDIR\), so it is kept in (.+)$/s.exec(odd.how);
  assert.ok(m, odd.how);
  folders.push(dirname(m[1]));
  // An output gone after the run is named too, with no size.
  const gone = localRerun(root, 30, (cmd, args, options) => {
    rmSync(readlinkSync(`/proc/self/fd/${options.stdio[1]}`));
    return {status: 2, signal: null};
  })('huge.test.mjs');
  const g = /^node huge\.test\.mjs, exit 2; its output is not read here \(ENOENT\), so it is kept in (.+)$/s.exec(gone.how);
  assert.ok(g, gone.how);
  folders.push(dirname(g[1]));
});

// Review round 8 (F3, F8, F12): in WSL the file run again is the longest
// listed name that the entry's location ends with, as the location is in the
// copy's folder. Its output is read whole, from its file.
test('a file run again in WSL is the listed file its location names, and its output is read whole', () => {
  const calls = [];
  const files = new Set(['dev/x.mjs', 'test/dev/x.mjs']);
  const big = 'z'.repeat(2_000_000);
  const ran = wslRerun('/mnt/c/repo', files, 60, rerunFake(calls, {status: 1, signal: null}, `${big}\nend\n`))('dev/x.mjs', '/tmp/tmp.Ab12/test/dev/x.mjs:1:1');
  assert.deepEqual(ran, {how: 'node test/dev/x.mjs in WSL, from the repo\'s own folder, exit 1', lines: [big, 'end']});
  assert.deepEqual(calls[0].args, ['-e', 'sh', '-c', RERUN_SCRIPT, 'sh', '/mnt/c/repo', 'test/dev/x.mjs', '60']);
  assert.equal(calls[0].options.killSignal, 'SIGKILL');
  assert.deepEqual(wslRerun('/r', files, 60, rerunFake(calls, {status: 0, signal: null}, 'D\n'))('dev/x.mjs', '/tmp/tmp.Ab12/dev/x.mjs:1:1').how, 'node dev/x.mjs in WSL, from the repo\'s own folder, exit 0');
  const before = calls.length;
  assert.deepEqual(wslRerun('/r', files, 60, rerunFake(calls, {status: 0}))('dev/x.mjs', '/tmp/tmp.Ab12/other/y.mjs:1:1'), {how: 'not run: not a file in the repo', lines: []});
  assert.deepEqual(wslRerun('/r', files, 60, rerunFake(calls, {status: 0}))('x.mjs', 'x.mjs:1:1'), {how: 'not run: not a file in the repo', lines: []});
  // A listed name that only ends the location's last part is not the file.
  assert.deepEqual(wslRerun('/r', new Set(['x.mjs']), 60, rerunFake(calls, {status: 0}))('devx.mjs', '/tmp/tmp.Ab12/devx.mjs:1:1'), {how: 'not run: not a file in the repo', lines: []});
  // A location with no folder before the name is not in the copy's folder.
  assert.deepEqual(wslRerun('/r', files, 60, rerunFake(calls, {status: 0}))('dev/x.mjs', '/dev/x.mjs:1:1'), {how: 'not run: not a file in the repo', lines: []});
  assert.equal(calls.length, before);
});

// Review round 8 (F3): the rerun is given the crashed entry's location as
// Node printed it, so it can run the file Node ran.
test('a crashed file is run again with the location its entry gives', () => {
  const seen = [];
  const r = tapRecord(tap(crashed(1, 'dev/x.mjs', 1), summary(0, 1)), 1, '', null, (name, location) => {
    seen.push([name, location]);
    return {how: 'exit 1', lines: []};
  });
  assert.deepEqual(seen, [['dev/x.mjs', '/x/dev/x.mjs:1:1']]);
  assert.deepEqual(r.lines, ['not ok: dev/x.mjs', '  error: test failed', ...crashYaml('dev/x.mjs', 1), '  run again on its own: exit 1']);
});

// Review round 8 (F8): a run that spawnSync stopped, at its time limit or its
// output buffer, did run: every failing test in what it printed is shown,
// with a crashed file run again, then every line it printed.
test('a run stopped at its time limit shows every failing test it printed', () => {
  const partial = tap(failing(1, 'f', ["  error: 'boom'"]), crashed(2, 'q.test.mjs', 1));
  const rerun = (name) => ({how: `node ${name}, exit 1`, lines: ['again']});
  const r = localResult({error: Object.assign(new Error('ETIMEDOUT'), {code: 'ETIMEDOUT'}), status: null, signal: 'SIGKILL', stdout: partial, stderr: ''}, () => '; saved', rerun);
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, 'stopped: it ran past its time limit (ETIMEDOUT); saved');
  assert.deepEqual(r.lines, [
    'not ok: f', '  error: boom', ...failYaml(), 'not ok: q.test.mjs', '  error: test failed', ...crashYaml('q.test.mjs', 1), '  run again on its own: node q.test.mjs, exit 1', '  | again',
    'every line it printed, stdout then stderr:', ...partial.split('\n').slice(0, -1),
  ]);
});

// Review round 8 (F6): the WSL script can end before it reads its whole file
// list at other steps too, such as a folder it can't enter. spawnSync then
// gives EPIPE with the script's own exit status: that run is read like any
// other, with its stderr shown, not as a run that never started.
test('the WSL script that ends early at a folder it can\'t enter is a failure that shows why', {skip: LINUX}, () => {
  const list = 'a.test.mjs\0'.repeat(20000);
  const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', join(scratch(), 'gone')], {input: list, encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`)});
  const t = wslResult(r, () => '');
  assert.equal(t.status, 'FAIL');
  assert.notEqual(r.status, 0);
  if (r.error) assert.match(t.detail, /the script ended before it read the whole file list \(EPIPE\)$/);
  assert.ok(t.lines.some((l) => /gone/.test(l)), JSON.stringify(t));
  // The same from a stand-in, so the EPIPE path is checked on every run.
  const fake = wslResult({error: Object.assign(new Error('write EPIPE'), {code: 'EPIPE'}), status: 2, signal: null, stdout: '', stderr: "sh: 5: cd: can't cd to /gone\n"}, () => '');
  assert.deepEqual(fake, {status: 'FAIL', detail: 'WSL, node ?: no result: no "# pass N" line in its output (exit 2); the script ended before it read the whole file list (EPIPE)', lines: ["sh: 5: cd: can't cd to /gone"]});
  assert.equal(wslResult({error: Object.assign(new Error('spawnSync wsl EPIPE'), {code: 'EPIPE'}), status: null, signal: null}, () => '').detail, 'wsl did not run: spawnSync wsl EPIPE');
});

// Review round 8 (F1): the WSL script passes its second argument to node as
// --test-timeout, and its third as the module each file loads first
// (fileLimit), so a file that never ends is stopped and reported: by Node at
// 2 seconds up to Node 22, and by fileLimit at 4 from Node 24, which applies
// --test-timeout to each test only. A node with no --test-timeout, such as
// Node 18.19.1 in WSL, runs without it, and fileLimit stops the file at 4
// (seen on Node 18.19.1, 2026-12-13).
test('the WSL script stops a file that never ends at the time limit it is given', {skip: LINUX}, () => {
  const repo = scratch();
  writeFileSync(join(repo, 'h.test.mjs'), "console.log('HANGMARK'); setInterval(() => {}, 1000);\n");
  const r = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', repo, '2000', fileLimit(4)], {input: 'h.test.mjs\0', encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`), timeout: 60_000, killSignal: 'SIGKILL'});
  assert.equal(r.status, 1, r.stderr);
  const t = wslResult(r, () => '');
  const perTest = NODE_MAJOR >= 24;
  const stopped = (seconds) => ['  error: test failed', /^  duration_ms: \d+(\.\d+)?$/, ...TYPE_LINE, ...locLine(/^  location: '.+\/h\.test\.mjs:1:1'$/), "  failureType: 'testCodeFailure'", ...endLines(null, 'SIGKILL'), "  code: 'ERR_TEST_FAILURE'", '  # HANGMARK', new RegExp(`^  # stopped by the release check after ${seconds} seconds, its limit for a whole file: /.+/h[.]test[.]mjs$`)];
  // The script's own line on a node with no --test-timeout (LINUX_SCRIPT).
  const runnerLines = ["the runner's stderr:", /^  node v\d+\.\d+\.\d+$/, ...(HAS_TEST_TIMEOUT ? [] : [`  ${NO_TEST_TIMEOUT}`])];
  const how = perTest || !HAS_TEST_TIMEOUT
    ? stopped(4)
    : ['  error: test timed out after 2000ms', /^  duration_ms: \d+(\.\d+)?$/, "  type: 'test'", /^  location: '.+\/h\.test\.mjs:1:1'$/, "  failureType: 'testTimeoutFailure'", "  code: 'ERR_TEST_FAILURE'", '  # HANGMARK'];
  const check = (lines, rows) => {
    const want = [fileEntry('h.test.mjs'), ...rows, ...runnerLines];
    assert.equal(lines.length, want.length, JSON.stringify(lines));
    want.forEach((w, i) => (typeof w === 'string' ? assert.equal(lines[i], w) : assert.match(lines[i], w)));
  };
  check(t.lines, how);
  // With Node's own limit far past it, fileLimit stops the file on every Node
  // version, at 3 seconds, so the third argument is checked on Node 22 too.
  const own = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', repo, '600000', fileLimit(3)], {input: 'h.test.mjs\0', encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`), timeout: 60_000, killSignal: 'SIGKILL'});
  assert.equal(own.status, 1, own.stderr);
  check(wslResult(own, () => '').lines, stopped(3));
  // Review round 7 (finding 2): a test that hangs, so the second argument is
  // checked on Node 24 too. Node 22 stops its whole file at 2 seconds and
  // names no test; Node 24 names the test at 2 seconds, and fileLimit then
  // stops the file at 4, its mark coming under that test (seen on Node
  // 22.23.5 and 24.22.3). With no --test-timeout, the file is stopped at 4
  // seconds instead, and Node 18.19.1 names neither the test nor its own
  // time limit, as the file ended before the test did.
  writeFileSync(join(repo, 't.test.mjs'), "import {test} from 'node:test';\nconsole.log('TMARK');\ntest('hangs', () => new Promise(() => { setInterval(() => {}, 1000); }));\n");
  const each = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', repo, '2000', fileLimit(4)], {input: 't.test.mjs\0', encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`), timeout: 60_000, killSignal: 'SIGKILL'});
  assert.equal(each.status, 1, each.stderr);
  const tMark = /^  # stopped by the release check after 4 seconds, its limit for a whole file: \/.+\/t[.]test[.]mjs$/;
  const eachWant = !HAS_TEST_TIMEOUT
    ? [fileEntry('t.test.mjs'), '  error: test failed', /^  duration_ms: \d+(\.\d+)?$/, ...TYPE_LINE, ...locLine(/^  location: '.+\/t\.test\.mjs:1:1'$/), "  failureType: 'testCodeFailure'", ...endLines(null, 'SIGKILL'), "  code: 'ERR_TEST_FAILURE'", '  # TMARK', tMark]
    : perTest
    ? ['not ok: hangs', '  error: test timed out after 2000ms', /^  duration_ms: \d+(\.\d+)?$/, "  type: 'test'", /^  location: '.+\/t\.test\.mjs:3:1'$/, "  failureType: 'testTimeoutFailure'", "  code: 'ERR_TEST_FAILURE'", tMark, 'other "#" lines in the run, each shown here only:', '  # TMARK']
    : ['not ok: t.test.mjs', '  error: test timed out after 2000ms', /^  duration_ms: \d+(\.\d+)?$/, "  type: 'test'", /^  location: '.+\/t\.test\.mjs:1:1'$/, "  failureType: 'testTimeoutFailure'", "  code: 'ERR_TEST_FAILURE'", '  # TMARK'];
  const match = (lines, want) => {
    assert.equal(lines.length, want.length, JSON.stringify(lines));
    want.forEach((w, i) => (typeof w === 'string' ? assert.equal(lines[i], w) : assert.match(lines[i], w)));
  };
  match(wslResult(each, () => '').lines, [...eachWant, ...runnerLines]);
  // Review round 7 (finding 1): a file that wrote to stderr with no newline
  // at the end just before its limit. The mark still gets a line of its own
  // (seen on Node 22.23.5 and 24.22.3).
  writeFileSync(join(repo, 'p.test.mjs'), "process.stderr.write('PARTIAL');\nsetInterval(() => {}, 1000);\n");
  const part = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', repo, '600000', fileLimit(3)], {input: 'p.test.mjs\0', encoding: 'utf8', env: env(`${dirname(process.execPath)}${delimiter}${process.env.PATH}`), timeout: 60_000, killSignal: 'SIGKILL'});
  assert.equal(part.status, 1, part.stderr);
  match(wslResult(part, () => '').lines, [fileEntry('p.test.mjs'), '  error: test failed', /^  duration_ms: \d+(\.\d+)?$/, ...TYPE_LINE, ...locLine(/^  location: '.+\/p\.test\.mjs:1:1'$/), "  failureType: 'testCodeFailure'", ...endLines(null, 'SIGKILL'), "  code: 'ERR_TEST_FAILURE'", '  # PARTIAL', /^  # stopped by the release check after 3 seconds, its limit for a whole file: \/.+\/p[.]test[.]mjs$/, ...runnerLines]);
});

// Codex's review of PR 53, on 5aa25d3: a node in WSL older than 20.11 has no
// --test-timeout (Node's doc/api/cli.md: added in 21.2.0 and 20.11.0; Node
// 18.19.1's src/node_options.cc has no such option), and Codex saw Node
// 18.20.8 stop at it with "bad option" before any test ran. The script then
// failed the whole WSL run. Here a stand-in node answers as such a node does
// for --test-timeout, exit 9, and runs this test's own node for anything
// else, so this checks the script's steps, not a real Node 18. The run must
// go on without the flag, say so in the report's detail even when it passes,
// and still stop a file that never ends at that file's own limit.
test('the WSL script runs without --test-timeout on a node that has none, and says so', {skip: LINUX}, () => {
  // The script puts NO_TEST_TIMEOUT inside "..." in an echo, so it must hold
  // nothing sh reads there.
  assert.doesNotMatch(NO_TEST_TIMEOUT, /["$`\\]/);
  const bin = join(scratch(), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'node'), ['#!/bin/sh', 'for a in "$@"; do case $a in --test-timeout*) echo "node: bad option: $a" >&2; exit 9;; esac; done', 'if [ "$1" = --version ]; then echo v18.19.1; exit 0; fi', `exec ${JSON.stringify(process.execPath)} "$@"`, ''].join('\n'), {mode: 0o755});
  const old = env(`${bin}${delimiter}${process.env.PATH}`);
  const repo = scriptRepo();
  const run = (input, ...args) => spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', repo, ...args], {input, encoding: 'utf8', env: old, timeout: 60_000, killSignal: 'SIGKILL'});
  const passed = run('a.test.mjs\0', '2000', fileLimit(4));
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(passed.stderr, `node v18.19.1\n${NO_TEST_TIMEOUT}\n`);
  assert.deepEqual(wslResult(passed, () => ''), {status: 'PASS', detail: `WSL, v18.19.1: 1 pass, 0 fail, 0 skipped; ${NO_TEST_TIMEOUT}`, lines: []});
  // With no limit asked for, the script doesn't ask node about it either.
  const none = run('a.test.mjs\0');
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stderr, 'node v18.19.1\n');
  assert.equal(wslResult(none, () => '').detail, 'WSL, v18.19.1: 1 pass, 0 fail, 0 skipped');
  // A file that never ends is still stopped at its own limit (fileLimit).
  writeFileSync(join(repo, 'h.test.mjs'), "console.log('OLDNODEMARK'); setInterval(() => {}, 1000);\n");
  const hung = run('h.test.mjs\0', '2000', fileLimit(4));
  assert.equal(hung.status, 1, hung.stderr);
  const t = wslResult(hung, () => '');
  assert.equal(t.status, 'FAIL');
  assert.ok(t.detail.endsWith(`; ${NO_TEST_TIMEOUT}`), t.detail);
  // The entry is in the shape of the node the stand-in runs: this test's own.
  const want = [fileEntry('h.test.mjs'), '  error: test failed', /^  duration_ms: \d+(\.\d+)?$/, ...TYPE_LINE, ...locLine(/^  location: '.+\/h\.test\.mjs:1:1'$/), "  failureType: 'testCodeFailure'", ...endLines(null, 'SIGKILL'), "  code: 'ERR_TEST_FAILURE'", '  # OLDNODEMARK', /^  # stopped by the release check after 4 seconds, its limit for a whole file: \/.+\/h[.]test[.]mjs$/, "the runner's stderr:", '  node v18.19.1', `  ${NO_TEST_TIMEOUT}`];
  assert.equal(t.lines.length, want.length, JSON.stringify(t.lines));
  want.forEach((w, i) => (typeof w === 'string' ? assert.equal(t.lines[i], w) : assert.match(t.lines[i], w)));
  // Only node's own "bad option: --test-timeout" means the flag is missing.
  // A stand-in node whose check fails for another reason (BROKENMARK, exit 1)
  // keeps the flag: the run gets --test-timeout=2000, and nothing says it had
  // none. The stand-in writes the arguments of each node it runs to a file.
  const bin2 = join(scratch(), 'bin');
  mkdirSync(bin2);
  const log = join(bin2, 'args.txt');
  writeFileSync(join(bin2, 'node'), ['#!/bin/sh', 'for a in "$@"; do case $a in -e) echo BROKENMARK >&2; exit 1;; esac; done', `printf '%s\\n' "$*" >> ${JSON.stringify(log)}`, `exec ${JSON.stringify(process.execPath)} "$@"`, ''].join('\n'), {mode: 0o755});
  const broken = spawnSync('/bin/sh', ['-c', LINUX_SCRIPT, 'sh', repo, '2000', fileLimit(4)], {input: 'a.test.mjs\0', encoding: 'utf8', env: env(`${bin2}${delimiter}${process.env.PATH}`), timeout: 60_000, killSignal: 'SIGKILL'});
  if (HAS_TEST_TIMEOUT) {
    assert.equal(broken.status, 0, broken.stderr);
    assert.equal(broken.stderr, `node ${process.version}\n`);
    assert.equal(wslResult(broken, () => '').detail, `WSL, ${process.version}: 1 pass, 0 fail, 0 skipped`);
  } else {
    // This test's own node has no --test-timeout either, so the run it is
    // given the flag fails at it, as any such run would have before the
    // script asked (seen on Node 18.19.1).
    assert.equal(broken.status, 9, broken.stderr);
    assert.equal(broken.stderr, `node ${process.version}\n${process.execPath}: bad option: --test-timeout=2000\n`);
    assert.equal(wslResult(broken, () => '').detail, `WSL, ${process.version}: no result: no "# pass N" line in its output (exit 9)`);
  }
  const ran = readFileSync(log, 'utf8').split('\n');
  assert.deepEqual(ran.filter((l) => l.includes('--test ')).map((l) => l.endsWith(' --test-timeout=2000')), [true], ran.join('\n'));
});

// Review round 8 (F1, F12): the release check's own node --test run, for
// real on a small repo: a failing test, a crashed file and a file that never
// ends, each crashed or stopped file run again. Up to Node 22, Node's
// --test-timeout stops the file that never ends, at 3 seconds; from Node 24,
// which applies it to each test only, fileLimit does, at 6, and so it does on
// a node with no --test-timeout, which the run then goes without and says so
// (seen on Node 18.19.1, 2026-12-13). A stand-in for spawnSync
// takes out NODE_TEST_CONTEXT, which this test's own runner sets. It is Node's
// own spawnSync, as the one in child.mjs throws at a child's time limit, and
// here the file run again is meant to reach its limit. The limits passed in
// keep every child short.
test('the release check\'s node --test run stops a file that never ends, and runs each crashed file again', () => {
  const root = scratch();
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, 'tests/a-pass.test.mjs'), "import {test} from 'node:test';\ntest('fine', () => {});\n");
  writeFileSync(join(root, 'tests/b-fail.test.mjs'), "import {test} from 'node:test';\ntest('wrong', () => { throw new Error('BMARK wrong'); });\n");
  writeFileSync(join(root, 'tests/c-crash.test.mjs'), "console.error('CMARK reason');\nprocess.exit(4);\n");
  writeFileSync(join(root, 'tests/d-hang.test.mjs'), "console.log('DMARK hang');\nsetInterval(() => {}, 1000);\n");
  const clean = {...process.env};
  delete clean.NODE_TEST_CONTEXT;
  const run = (cmd, args, options) => nodeSpawnSync(cmd, args, {env: clean, ...options});
  const start = Date.now();
  const r = localTestRun(root, () => '; saved', run, 3, 120, 4, 6);
  assert.ok(Date.now() - start < 60_000, `took ${Date.now() - start} ms`);
  // Whether fileLimit, not Node's own --test-timeout, stops d-hang.test.mjs.
  const byFile = NODE_MAJOR >= 24 || !HAS_TEST_TIMEOUT;
  assert.equal(r.status, 'FAIL');
  assert.equal(r.detail, `${byFile ? '1 pass, 3 fail, 0 skipped (exit 1); saved' : '1 pass, 2 fail, 1 cancelled, 0 skipped (exit 1); saved'}${NO_FLAG_NOTE}`);
  // Review round 4, third review (finding 14): the whole report, with only
  // what changes from run to run or between Node versions put in a fixed
  // form: each duration, the scratch folder, and the run of stack lines in
  // Node's own files, as one line. Node writes c-crash.test.mjs's stderr
  // after the entry of b-fail.test.mjs's test, where a test's t.diagnostic
  // lines go, so TAP can't say whose it is, and it is shown with both.
  // The scratch folder comes in three forms: as a file URL in a stack line,
  // with each backslash doubled in a quoted location, as Node's TAP writes
  // it on Windows, and as it is. Each is taken from the folder's real path
  // and from the path it was made with, which on Windows can be a short
  // name (RUNNER~1). Node names a file with the system's own separator
  // (file), and doubles each backslash in a quoted location (quoted).
  const file = (p) => p.split('/').join(sep);
  const quoted = (p) => file(p).split(B).join(B + B);
  const forms = [realpathSync(root), root].flatMap((p) => [[pathToFileURL(p).href, 'file://ROOT'], [p.split(B).join(B + B), 'ROOT'], [p, 'ROOT']]);
  // A file's own entry, which Node 18 names by its full path.
  const own = (p) => (NODE18_TAP ? `ROOT${file(`/${p}`)}` : file(p));
  const fixed = [];
  for (const l of r.lines) {
    const line = forms.reduce((s, [from, to]) => s.split(from).join(to), l.replace(/duration_ms: [\d.]+$/, 'duration_ms: N'));
    const inNode = /^ {4}\S.* \(node:[^)]*\)$/.test(line);
    if (!inNode || fixed.at(-1) !== '    (stack lines in Node\'s own files)') fixed.push(inNode ? '    (stack lines in Node\'s own files)' : line);
  }
  assert.deepEqual(fixed, [
    'not ok: wrong',
    '  error: BMARK wrong',
    '  duration_ms: N',
    ...TYPE_LINE,
    // Node 18 gives a test's location as a file URL.
    ...locLine(NODE18_TAP ? "  location: 'file://ROOT/tests/b-fail.test.mjs:2:1'" : `  location: 'ROOT${quoted('/tests/b-fail.test.mjs')}:2:1'`),
    "  failureType: 'testCodeFailure'",
    "  code: 'ERR_TEST_FAILURE'",
    '  stack: |-',
    '    TestContext.<anonymous> (file://ROOT/tests/b-fail.test.mjs:2:29)',
    "    (stack lines in Node's own files)",
    '  # CMARK reason',
    `not ok: ${own('tests/c-crash.test.mjs')}`,
    '  error: test failed',
    '  duration_ms: N',
    ...TYPE_LINE,
    ...locLine(`  location: 'ROOT${quoted('/tests/c-crash.test.mjs')}:1:1'`),
    "  failureType: 'testCodeFailure'",
    ...endLines(4),
    "  code: 'ERR_TEST_FAILURE'",
    '  # CMARK reason',
    `  run again on its own: node ${file('tests/c-crash.test.mjs')}, exit 4`,
    '  | CMARK reason',
    `not ok: ${own('tests/d-hang.test.mjs')}`,
    ...(byFile ? [
      '  error: test failed',
      '  duration_ms: N',
      ...TYPE_LINE,
      ...locLine(`  location: 'ROOT${quoted('/tests/d-hang.test.mjs')}:1:1'`),
      "  failureType: 'testCodeFailure'",
      ...KILLED_LINES,
      "  code: 'ERR_TEST_FAILURE'",
      '  # DMARK hang',
      `  # stopped by the release check after 6 seconds, its limit for a whole file: ROOT${file('/tests/d-hang.test.mjs')}`,
    ] : [
      '  error: test timed out after 3000ms',
      '  duration_ms: N',
      "  type: 'test'",
      `  location: 'ROOT${quoted('/tests/d-hang.test.mjs')}:1:1'`,
      "  failureType: 'testTimeoutFailure'",
      "  code: 'ERR_TEST_FAILURE'",
      '  # DMARK hang',
    ]),
    `  run again on its own: node ${file('tests/d-hang.test.mjs')}, stopped after 4 seconds`,
    '  | DMARK hang',
  ], JSON.stringify(r.lines));
});

// Review round 5 (CI on 87ffb39, Node 24): fileLimit, for real, on every Node
// version, with Node's own --test-timeout set far past it. A file in a loop
// that never yields and a file with an open timer are each stopped at the
// file's limit, and print FILE_LIMIT_MARK's line with their own full path
// before they end. A file that ends, one that starts a worker of its own and
// a test that takes a while but less than the limit all pass, and the run
// itself is not stopped: the runner doesn't load the module, only each file
// it starts does. A node with no --test-timeout (Node 18.19.1) is given
// none, and names each file's own entry by its full path.
test('fileLimit stops each test file that runs past its limit, and only such a file', () => {
  const root = scratch();
  writeFileSync(join(root, 'busy.test.mjs'), "console.log('BUSYMARK');\nfor (;;) {}\n");
  writeFileSync(join(root, 'timer.test.mjs'), "console.log('TIMERMARK');\nsetInterval(() => {}, 1000);\n");
  writeFileSync(join(root, 'fine.test.mjs'), "import {test} from 'node:test';\ntest('fine', () => new Promise((done) => setTimeout(done, 500)));\n");
  // A worker made from a file loads the run's --import module too (one made
  // with eval: true does not; both seen on Node 22.23.5 and 24.22.3).
  writeFileSync(join(root, 'helper.mjs'), "console.log('HELPERMARK');\n");
  writeFileSync(join(root, 'worker.test.mjs'), "import {test} from 'node:test';\nimport {Worker} from 'node:worker_threads';\ntest('worker', () => new Promise((done) => new Worker(new URL('./helper.mjs', import.meta.url)).on('exit', done)));\n");
  const clean = {...process.env};
  delete clean.NODE_TEST_CONTEXT;
  const start = Date.now();
  const r = nodeSpawnSync(process.execPath, [`--import=${fileLimit(3)}`, '--test', '--test-reporter=tap', ...(HAS_TEST_TIMEOUT ? ['--test-timeout=600000'] : [])], {cwd: root, env: clean, encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL'});
  const took = Date.now() - start;
  assert.equal(r.error, undefined, String(r.error));
  assert.ok(took >= 3000 && took < 60_000, `took ${took} ms`);
  const asked = [];
  const t = tapRecord(r.stdout, r.status, r.stderr, r.signal, (name, location, seconds) => {
    asked.push([name, seconds]);
    return {how: 'not run here', lines: []};
  });
  assert.equal(t.detail, '2 pass, 2 fail, 0 skipped (exit 1)', r.stdout);
  // Each stopped file is run again for the plain rerun limit (null), as a
  // file Node stopped is, not for twice the time it ran.
  // The name of a file's own entry: on Node 18, its full path, from the
  // folder's path or its real path.
  const named = (name, as) => (NODE18_TAP ? [join(root, name), join(realpathSync(root), name)].includes(as) : as === name);
  assert.deepEqual(asked.map(([n, seconds]) => [['busy.test.mjs', 'timer.test.mjs'].find((f) => named(f, n)) ?? n, seconds]), [['busy.test.mjs', null], ['timer.test.mjs', null]]);
  for (const [name, mark] of [['busy.test.mjs', null], ['timer.test.mjs', '  # TIMERMARK']]) {
    const at = t.lines.findIndex((l) => l.startsWith('not ok: ') && named(name, l.slice('not ok: '.length)));
    assert.ok(at >= 0, JSON.stringify(t.lines));
    const end = t.lines.indexOf('  run again on its own: not run here', at);
    const entry = t.lines.slice(at, end);
    for (const l of [...KILLED_LINES, '  error: test failed']) assert.ok(entry.includes(l), `${l} in ${JSON.stringify(entry)}`);
    // The busy file never yields, so what it printed with console.log may
    // never be written; the timer file's line is.
    if (mark) assert.ok(entry.includes(mark), JSON.stringify(entry));
    const limits = entry.filter((l) => l.startsWith(`  # ${FILE_LIMIT_MARK}`));
    assert.deepEqual(limits.map((l) => l.replace(/: .*$/s, '')), [`  # ${FILE_LIMIT_MARK}3 seconds, its limit for a whole file`]);
    assert.ok([join(root, name), join(realpathSync(root), name)].some((p) => limits[0] === `  # ${FILE_LIMIT_MARK}3 seconds, its limit for a whole file: ${p}`), limits[0]);
  }
  assert.deepEqual(t.lines.filter((l) => l.startsWith('not ok: ') && !named('busy.test.mjs', l.slice(8)) && !named('timer.test.mjs', l.slice(8))), []);
});

// Review round 5: fileLimit starts its worker only in the main thread of a
// process whose NODE_TEST_CONTEXT is child-v8, as in a file the runner
// started. Each case runs long.mjs, which lasts 3 seconds, with a 1-second
// limit. In such a process it is stopped at 1 second, with the line naming
// it. With NODE_TEST_CONTEXT unset, as in a node a file starts with the
// same flags, it runs to its end. In a worker that loads the module, as one
// made from a file does, nothing starts either: one that did would end the
// whole process at the worker's limit, with the worker's path in the line.
test('fileLimit starts a limit only in the main thread of a file the runner started', () => {
  const root = scratch();
  const long = join(root, 'long.mjs');
  writeFileSync(long, "console.log('LONGMARK');\nsetTimeout(() => {}, 3000);\n");
  const limit = `--import=${fileLimit(1)}`;
  const runner = {...process.env, NODE_TEST_CONTEXT: 'child-v8'};
  const plain = {...process.env};
  delete plain.NODE_TEST_CONTEXT;
  const run = (args, env) => {
    const start = Date.now();
    const r = nodeSpawnSync(process.execPath, args, {env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL'});
    return {took: Date.now() - start, seen: {error: r.error, status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr}};
  };
  const ends = {error: undefined, status: 0, signal: null, stdout: 'LONGMARK\n', stderr: ''};
  const stopped = run([limit, long], runner);
  const killed = process.platform === 'win32' ? {status: 1, signal: null} : {status: null, signal: 'SIGKILL'};
  assert.deepEqual(stopped.seen, {error: undefined, ...killed, stdout: 'LONGMARK\n', stderr: `\n${FILE_LIMIT_MARK}1 seconds, its limit for a whole file: ${long}\n`});
  assert.ok(stopped.took >= 1000, `took ${stopped.took} ms`);
  const unset = run([limit, long], plain);
  assert.deepEqual(unset.seen, ends);
  assert.ok(unset.took >= 3000, `took ${unset.took} ms`);
  const script = `const {Worker} = require('node:worker_threads'); new Worker(${JSON.stringify(long)}, {execArgv: [${JSON.stringify(limit)}]});`;
  const worker = run(['-e', script], runner);
  assert.deepEqual(worker.seen, ends);
  assert.ok(worker.took >= 3000, `took ${worker.took} ms`);
});

// Review round 6 (finding 3): when fileLimit's worker can't be made, or
// fails, the file prints FILE_LIMIT_FAILED's line with the error and runs to
// its end, rather than failing to load. A preload swaps in a stand-in Worker
// class, which the module's import then sees (seen on Node 22.23.5 and
// 24.22.3): one that throws, and one that emits 'error'. With no listener,
// that 'error' ends the process (Node's "Unhandled 'error' event").
test("fileLimit says so when its worker can't be made or fails, and the file runs to its end", () => {
  const root = scratch();
  const ok = join(root, 'ok.mjs');
  writeFileSync(ok, "setTimeout(() => console.log('OKMARK'), 200);\n");
  writeFileSync(join(root, 'throw.cjs'), "const wt = require('node:worker_threads');\nwt.Worker = class { constructor() { throw new Error('NEWFAIL'); } };\nrequire('node:module').syncBuiltinESMExports();\n");
  writeFileSync(join(root, 'emit.cjs'), "const wt = require('node:worker_threads');\nconst {EventEmitter} = require('node:events');\nwt.Worker = class extends EventEmitter { constructor() { super(); setImmediate(() => this.emit('error', new Error('WORKERFAIL'))); } unref() { return this; } };\nrequire('node:module').syncBuiltinESMExports();\n");
  const env = {...process.env, NODE_TEST_CONTEXT: 'child-v8'};
  const run = (stub) => {
    const r = nodeSpawnSync(process.execPath, ['--require', join(root, stub), `--import=${fileLimit(30)}`, ok], {env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL'});
    return {error: r.error, status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr};
  };
  assert.deepEqual(run('throw.cjs'), {error: undefined, status: 0, signal: null, stdout: 'OKMARK\n', stderr: `${FILE_LIMIT_FAILED}NEWFAIL\n`});
  assert.deepEqual(run('emit.cjs'), {error: undefined, status: 0, signal: null, stdout: 'OKMARK\n', stderr: `${FILE_LIMIT_FAILED}WORKERFAIL\n`});
});

// Review round 6 (finding 4): fileLimit takes only a number of seconds that
// setTimeout can wait for. Past 2147483647 ms it waits 1 ms instead (seen on
// Node 22.23.5: TimeoutOverflowWarning), which would stop every file at once.
test('fileLimit takes only seconds above 0 and up to 2147483.647', () => {
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2147483.648, 2147484, '5', undefined, null]) {
    assert.throws(() => fileLimit(bad), (e) => e instanceof RangeError && e.message === `fileLimit takes a number of seconds above 0 and at most 2147483.647, not ${String(bad)}`, String(bad));
  }
  for (const good of [0.001, 1, 1860, 2147483, 2147483.647]) assert.match(fileLimit(good), /^data:text\/javascript;base64,/);
});

// Review round 5: a file is read as one fileLimit stopped only when one of
// its "#" lines is FILE_LIMIT_MARK's line for the file its own location
// names. Such a file is run again for the plain rerun limit; any other
// crashed file for twice the time it ran.
test('a file stopped at its limit is run again for the plain rerun limit, and only that file', () => {
  const entry = (file, lines) => [...lines, `# Subtest: ${file}`, `not ok 1 - ${file}`, '  ---', '  duration_ms: 6012.5', "  type: 'test'", `  location: '/x/${file}:1:1'`, "  failureType: 'testCodeFailure'", '  exitCode: ~', "  signal: 'SIGKILL'", "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...'];
  const tookFor = (lines) => {
    const asked = [];
    tapRecord(tap(entry('h.test.mjs', lines), summary(0, 1)), 1, '', null, (name, location, seconds) => {
      asked.push(seconds);
      return {how: 'x', lines: []};
    });
    return asked;
  };
  const mark = (path) => `# ${FILE_LIMIT_MARK}6 seconds, its limit for a whole file: ${path}`;
  assert.deepEqual(tookFor([mark('/x/h.test.mjs')]), [null]);
  assert.deepEqual(tookFor(['# HANGMARK', mark('/x/h.test.mjs')]), [null]);
  assert.deepEqual(tookFor([mark('/x/other.test.mjs')]), [6.0125]);
  assert.deepEqual(tookFor([mark('/y/h.test.mjs')]), [6.0125]);
  assert.deepEqual(tookFor([`# ${FILE_LIMIT_MARK}6 seconds, its limit for one test: /x/h.test.mjs`]), [6.0125]);
  assert.deepEqual(tookFor([]), [6.0125]);
  assert.deepEqual(tookFor([`# something else${FILE_LIMIT_AT}/x/h.test.mjs`]), [6.0125]);
  assert.equal(FILE_MARGIN_SECONDS, 60);
});

// Review round 6 (findings 1, 2 and 10): TAP doesn't say which file printed a
// "#" line, so a stopped file's mark can come under another file's entry, or
// after the last entry, or on the runner's stderr. The whole run is read for
// marks. The Windows form is hand-written from what CI's Windows logs showed
// for other lines (a location with each backslash doubled, in short-name
// form, and a "#" line with each backslash doubled); this mark on Windows is
// INFERRED, not seen.
test("a file stopped at its limit is found by its mark anywhere in the run, and only by its own path's", () => {
  const entry = (location, took) => {
    const name = location.split(/[\\/]/).pop();
    return [`# Subtest: ${name}`, `not ok 1 - ${name}`, '  ---', `  duration_ms: ${took}`, "  type: 'test'", `  location: '${location}:1:1'`, "  failureType: 'testCodeFailure'", '  exitCode: ~', "  signal: 'SIGKILL'", "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", '  ...'];
  };
  const tookFor = (lines, stderr = '', status = 1) => {
    const asked = [];
    tapRecord(tap(lines, status === null ? [] : summary(0, 2)), status, stderr, null, (name, location, seconds) => {
      asked.push(seconds);
      return {how: 'x', lines: []};
    });
    return asked;
  };
  const mark = (path) => `# ${FILE_LIMIT_MARK}6 seconds${FILE_LIMIT_AT}${path}`;
  const a = entry('/x/a.test.mjs', 2000);
  const b = entry('/x/b.test.mjs', 6012.5);
  // B's mark came before A's entry, so readTap gives it to A; B is still the
  // one stopped, and A is not.
  assert.deepEqual(tookFor([mark('/x/b.test.mjs'), ...a, ...b]), [2, null]);
  // After the last entry, as a line no entry is shown with.
  assert.deepEqual(tookFor([...a, ...b, mark('/x/b.test.mjs')]), [2, null]);
  // On the runner's stderr.
  assert.deepEqual(tookFor([...a, ...b], `${FILE_LIMIT_MARK}6 seconds${FILE_LIMIT_AT}/x/b.test.mjs\n`), [2, null]);
  // After text the file wrote with no newline at its end, on the same line.
  assert.deepEqual(tookFor([`# PARTIAL${FILE_LIMIT_MARK}6 seconds${FILE_LIMIT_AT}/x/b.test.mjs`, ...a, ...b]), [2, null]);
  // A run with no counts, as one stopped at the run's own limit.
  assert.deepEqual(tookFor([mark('/x/b.test.mjs'), ...a, ...b], '', null), [2, null]);
  // The Windows form.
  const win = 'C:\\\\Users\\\\RUNNER~1\\\\AppData\\\\Local\\\\Temp\\\\w\\\\b.test.mjs';
  assert.deepEqual(tookFor([mark(win), ...entry(win, 6012.5)]), [null]);
  assert.deepEqual(tookFor([mark(win.replace('b.test', 'c.test')), ...entry(win, 6012.5)]), [6.0125]);
});

// Review round 5 (CI on 87ffb39, Windows): a file run again on its own has
// each CR before a newline taken out, with a note that says how many, as on
// Windows one output mixes CRLF and LF lines. Any other CR stays.
test('a file run again on its own has each CR before a newline taken out, and the note counts them', () => {
  const root = scratch();
  writeFileSync(join(root, 'cr.test.mjs'), "process.stdout.write('CRMARK1\\r\\nCRMARK2\\nCRMARK3\\rmid\\r\\n');\n");
  writeFileSync(join(root, 'lf.test.mjs'), "process.stdout.write('LFMARK1\\nLFMARK2\\rmid\\n');\n");
  assert.deepEqual(localRerun(root, 30)('cr.test.mjs'), {how: 'node cr.test.mjs, exit 0; 2 CR before a newline taken out of its output before it was read', lines: ['CRMARK1', 'CRMARK2', `CRMARK3${String.fromCharCode(13)}mid`]});
  assert.deepEqual(localRerun(root, 30)('lf.test.mjs'), {how: 'node lf.test.mjs, exit 0', lines: ['LFMARK1', `LFMARK2${String.fromCharCode(13)}mid`]});
  const cr = String.fromCharCode(13);
  const lf = String.fromCharCode(10);
  assert.deepEqual(rerunClean(`a${cr}${lf}b${lf}${cr}${cr}${lf}`), {text: `a${lf}b${lf}${cr}${lf}`, note: '; 2 CR before a newline taken out of its output before it was read'});
  assert.deepEqual(rerunClean(`a${lf}`), {text: `a${lf}`, note: ''});
  assert.deepEqual(rerunClean(null), {text: '', note: ''});
});

// Review round 8 (F1, F12): the release check's WSL run, with a stand-in for
// spawnSync: the folder, the file list, the time limit, and a crashed file
// run again with RERUN_SCRIPT from the repo's folder.
test('the release check\'s WSL run passes its time limit and file list, and runs a crashed file again', () => {
  const calls = [];
  const linuxTap = tap('# QMARK reason', ['# Subtest: q.test.mjs', 'not ok 1 - q.test.mjs', '  ---', "  location: '/tmp/tmp.Zz9/q.test.mjs:1:1'", '  exitCode: 1', "  error: 'test failed'", '  ...'], summary(0, 1));
  const run = (cmd, args, options) => {
    calls.push({cmd, args, options});
    if (args[1] === 'wslpath') return {status: 0, stdout: '/mnt/c/repo\n', stderr: ''};
    if (cmd === 'git') return {status: 0, stdout: 'a.test.mjs\0q.test.mjs\0', stderr: ''};
    if (args[3] === LINUX_SCRIPT) {
      writeSync(options.stdio[1], linuxTap);
      writeSync(options.stdio[2], 'node v22.23.5\n');
      return {status: 1, signal: null, stdout: null, stderr: null};
    }
    if (args[3] === RERUN_SCRIPT) {
      writeSync(options.stdio[1], 'QMARK again\n');
      return {status: 1, signal: null};
    }
    throw new Error(`unexpected call ${cmd} ${args.join(' ')}`);
  };
  const r = wslTestRun('C:/repo', () => '; saved', run);
  assert.deepEqual(r, {status: 'FAIL', detail: 'WSL, v22.23.5: 0 pass, 1 fail, 0 skipped (exit 1); saved', lines: [
    'not ok: q.test.mjs', '  error: test failed', "  location: '/tmp/tmp.Zz9/q.test.mjs:1:1'", '  exitCode: 1', '  # QMARK reason',
    '  run again on its own: node q.test.mjs in WSL, from the repo\'s own folder, exit 1', '  | QMARK again', "the runner's stderr:", '  node v22.23.5',
  ]});
  const script = calls.find((c) => c.args[3] === LINUX_SCRIPT);
  // Each file's limit is a minute past a test's: 1860 seconds (fileLimit).
  assert.deepEqual(script.args, ['-e', 'sh', '-c', LINUX_SCRIPT, 'sh', '/mnt/c/repo', String(TEST_TIMEOUT_SECONDS * 1000), fileLimit(1860)]);
  assert.equal(script.options.input, 'a.test.mjs\0q.test.mjs\0');
  assert.equal(script.options.killSignal, 'SIGKILL');
  assert.ok(script.options.timeout > TEST_TIMEOUT_SECONDS * 1000);
  // stdout and stderr go into a file each, so no buffer limits them.
  assert.equal(script.options.maxBuffer, undefined);
  assert.equal(script.options.stdio[0], 'pipe');
  assert.deepEqual([typeof script.options.stdio[1], typeof script.options.stdio[2]], ['number', 'number']);
  assert.notEqual(script.options.stdio[1], script.options.stdio[2]);
  assert.deepEqual(calls.find((c) => c.args[3] === RERUN_SCRIPT).args, ['-e', 'sh', '-c', RERUN_SCRIPT, 'sh', '/mnt/c/repo', 'q.test.mjs', '60']);
  assert.deepEqual(calls.find((c) => c.cmd === 'git').options.cwd, 'C:/repo');
  // No WSL is a skip with what wsl printed; a failed file list is a failure.
  assert.deepEqual(wslTestRun('C:/repo', () => '', () => ({status: 1, stdout: '', stderr: 'no distro\r\n'})), {status: 'SKIPPED', detail: 'WSL not available', lines: ['no distro']});
  const noGit = wslTestRun('C:/repo', () => '', (cmd) => (cmd === 'git' ? {status: 128, stdout: '', stderr: 'fatal: not a repo\n'} : {status: 0, stdout: '/mnt/c/repo\n'}));
  assert.deepEqual(noGit, {status: 'FAIL', detail: 'git ls-files failed', lines: ['fatal: not a repo']});
});

// The release check's local run passes --test-timeout and a time limit of
// its own, past it, that kills with SIGKILL. Left to itself, it asks the node
// it runs in whether it takes --test-timeout, and on one that doesn't, such
// as Node 18.19.1, leaves the flag out and says so.
test('the release check\'s node --test run passes its time limit', () => {
  let call;
  const r = localTestRun('/r', () => '', (cmd, args, options) => {
    call = {cmd, args, options};
    writeSync(options.stdio[1], tap(passing(1, 'a'), summary(1, 0)));
    return {status: 0, signal: null, stdout: null, stderr: null};
  });
  assert.deepEqual(r, {status: 'PASS', detail: `1 pass, 0 fail, 0 skipped${NO_FLAG_NOTE}`, lines: []});
  assert.equal(call.cmd, process.execPath);
  // Each file's limit is a minute past a test's: 1860 seconds (fileLimit).
  assert.deepEqual(call.args, [`--import=${fileLimit(1860)}`, '--test', '--test-reporter=tap', ...(HAS_TEST_TIMEOUT ? [`--test-timeout=${TEST_TIMEOUT_SECONDS * 1000}`] : [])]);
  assert.equal(call.options.cwd, '/r');
  assert.equal(call.options.killSignal, 'SIGKILL');
  assert.ok(call.options.timeout > TEST_TIMEOUT_SECONDS * 1000);
  // A run's TAP can be longer than any buffer: stdout and stderr go into a
  // file each, read whole up to READ_LIMIT.
  assert.equal(call.options.maxBuffer, undefined);
  assert.equal(call.options.stdio[0], 'ignore');
  assert.deepEqual([typeof call.options.stdio[1], typeof call.options.stdio[2]], ['number', 'number']);
  assert.notEqual(call.options.stdio[1], call.options.stdio[2]);
  assert.deepEqual([TEST_TIMEOUT_SECONDS, RUN_LIMIT_SECONDS, READ_LIMIT, RERUN_BUDGET_SECONDS], [1800, 5400, 64 * 1024 * 1024, 1800]);
  assert.equal(call.options.timeout, RUN_LIMIT_SECONDS * 1000);
});

// The Supervisor's WSL check of PR 53 at 878ef75 (2026-12-13): the release
// check's own run passed --test-timeout to every node, and on Node 18.19.1,
// which has none, every run stopped at it, exit 9, before any test ran.
// takesTestTimeout asks a node the way LINUX_SCRIPT asks the node in WSL:
// only node's own "bad option: --test-timeout" line is a no. A node that
// fails for another reason, refuses another option or can't be started is a
// yes, so the run keeps the flag and fails as it would have.
test('takesTestTimeout asks node about --test-timeout, and only its own "bad option" line is a no', () => {
  const calls = [];
  const ask = (answer) => takesTestTimeout('/n/node', (cmd, args, options) => {
    calls.push({cmd, args, options});
    return answer;
  });
  assert.equal(ask({status: 9, signal: null, stdout: '', stderr: '/n/node: bad option: --test-timeout=1\n'}), false);
  assert.deepEqual(calls[0].cmd, '/n/node');
  assert.deepEqual(calls[0].args, ['--test-timeout=1', '-e', '0']);
  assert.equal(calls[0].options.encoding, 'utf8');
  assert.ok(calls[0].options.timeout > 0, String(calls[0].options.timeout));
  assert.equal(ask({status: 0, signal: null, stdout: '', stderr: ''}), true);
  assert.equal(ask({status: 1, signal: null, stdout: '', stderr: 'BROKENMARK\n'}), true);
  assert.equal(ask({status: 9, signal: null, stdout: '', stderr: '/n/node: bad option: --test-only\n'}), true);
  assert.equal(ask({error: new Error('spawnSync /n/node ENOENT'), status: null, signal: null}), true);
  // The node these tests run on, asked for real.
  assert.equal(takesTestTimeout(), HAS_TEST_TIMEOUT);
  // A real stand-in that answers as Node 18.19.1 does.
  if (process.platform !== 'win32') {
    const old = join(scratch(), 'node');
    writeFileSync(old, ['#!/bin/sh', 'echo "$0: bad option: $1" >&2', 'exit 9', ''].join('\n'), {mode: 0o755});
    assert.equal(takesTestTimeout(old), false);
  }
});

// The release check's own run on a node with no --test-timeout leaves the
// flag out, and its detail says so, before anything else the detail names; on
// a node that has it, the flag is passed and nothing is said. Both are
// checked on every node, through a stand-in run.
test('the release check\'s node --test run leaves --test-timeout out on a node that has none, and says so', () => {
  for (const flag of [false, true]) {
    let call;
    const r = localTestRun('/r', () => '', (cmd, args, options) => {
      call = {cmd, args};
      writeSync(options.stdio[1], tap(passing(1, 'a'), summary(1, 0)));
      return {status: 0, signal: null, stdout: null, stderr: null, left: '; LEFTMARK'};
    }, 30, 120, 60, 90, flag);
    assert.deepEqual(call.args, [`--import=${fileLimit(90)}`, '--test', '--test-reporter=tap', ...(flag ? ['--test-timeout=30000'] : [])]);
    assert.deepEqual(r, {status: 'PASS', detail: `1 pass, 0 fail, 0 skipped${flag ? '' : `; ${NO_TEST_TIMEOUT}`}; LEFTMARK`, lines: []});
  }
});

// Review round 4, third review (finding 13): a test file can start a process
// that outlives it, and spawnSync's time limit kills only the process it
// started. groupSpawnSync runs the command in a process group of its own,
// passes on how it ended, and once it ends finds every process left in the
// group, names it and kills it. A process is alive while ps lists it and
// its state is not Z: here an ended process the container's pid 1 never
// waits for stays a zombie.
const GROUPS = process.platform === 'win32' ? 'Windows has no process groups' : false;
const alive = (pid) => {
  const r = nodeSpawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {encoding: 'utf8'});
  return r.status === 0 && r.stdout.trim() !== '' && !r.stdout.trim().startsWith('Z');
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
test('groupSpawnSync passes on how the command ended and stops every process it left running', {skip: GROUPS}, () => {
  const dir = scratch();
  const pidFile = join(dir, 'pid');
  // GROUPMARK1: a command that leaves a sleep running and exits 7.
  const r = groupSpawnSync('sh', ['-c', `sleep 300 </dev/null >/dev/null 2>&1 & echo $! > ${pidFile}; echo GROUPMARK1; exit 7`], {encoding: 'utf8'});
  assert.equal(r.status, 7);
  assert.equal(r.stdout, 'GROUPMARK1\n');
  assert.equal(r.left, '; 1 process it started was still running when it ended, and stopped: sleep');
  const sleeper = Number(readFileSync(pidFile, 'utf8'));
  assert.equal(alive(sleeper), false, `sleep ${sleeper} is still running`);
  // A command that leaves nothing has no `left`.
  assert.equal(groupSpawnSync('sh', ['-c', 'exit 0']).left, undefined);
  // A signal that ends the command ends the run with the same signal; one
  // that Node doesn't die of comes back as 128 plus its number.
  const term = groupSpawnSync('sh', ['-c', 'kill -TERM $$']);
  assert.deepEqual([term.status, term.signal], [null, 'SIGTERM']);
  const usr1 = groupSpawnSync('sh', ['-c', 'kill -USR1 $$']);
  assert.deepEqual([usr1.status, usr1.signal], [128 + osConstants.signals.SIGUSR1, null]);
  // A command that can't start: 127 and spawn's message on stderr.
  const none = groupSpawnSync(join(dir, 'no-such-command'), [], {encoding: 'utf8'});
  assert.equal(none.status, 127);
  assert.match(none.stderr, /ENOENT/);
  // At the time limit the command itself is stopped, which the time limit
  // already says, and only what it started besides is named.
  const hung = groupSpawnSync(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`], {timeout: 1500, killSignal: 'SIGKILL'});
  assert.equal(hung.error?.code, 'ETIMEDOUT');
  assert.equal(hung.left, undefined);
  assert.equal(alive(Number(readFileSync(pidFile, 'utf8'))), false);
});

test('a run whose parent is killed takes its whole process group with it', {skip: GROUPS}, async () => {
  const dir = scratch();
  const pidFile = join(dir, 'pid');
  const parent = nodeSpawn(process.execPath, ['--input-type=module', '-e', `const {groupSpawnSync} = await import(${JSON.stringify(MODULE)}); groupSpawnSync('sh', ['-c', 'echo $$ > ${pidFile}; exec sleep 300']);`], {stdio: 'ignore'});
  for (let i = 0; i < 100 && !(existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()); i++) await pause(100);
  const sleeper = Number(readFileSync(pidFile, 'utf8'));
  assert.equal(alive(sleeper), true);
  parent.kill('SIGKILL');
  // The wrapper looks for its parent every 200 ms.
  for (let i = 0; i < 30 && alive(sleeper); i++) await pause(100);
  assert.equal(alive(sleeper), false, `sleep ${sleeper} outlived the run's parent`);
});

test('leftInGroup lists the processes of one group that have not ended, or null when ps fails', () => {
  const ps = (stdout, status = 0) => () => ({status, stdout});
  const table = ['  10    10 Ss   node', '  11    10 S    sleep', '  12    10 Z    defunct', '  13    20 S    other', 'garbage', '  14    10 R+   tar -x', ''].join('\n');
  assert.deepEqual(leftInGroup(10, ps(table)), [{pid: 10, name: 'node'}, {pid: 11, name: 'sleep'}, {pid: 14, name: 'tar -x'}]);
  assert.deepEqual(leftInGroup(30, ps(table)), []);
  assert.equal(leftInGroup(10, ps('', 1)), null);
  assert.equal(leftInGroup(10, () => ({error: new Error('ENOENT'), status: null})), null);
  let call;
  leftInGroup(10, (cmd, args) => {
    call = [cmd, args];
    return {status: 0, stdout: ''};
  });
  assert.deepEqual(call, ['ps', ['-A', '-o', 'pid=,pgid=,stat=,comm=']]);
});

// The release check's own run, with the default spawnSync, names and stops a
// process a test file left running. node:test is told it runs on its own:
// under node --test it would print for this runner, not TAP.
test('the release check\'s node --test run stops a process a test file left running, and names it', {skip: GROUPS}, () => {
  const root = scratch();
  const pidFile = join(root, 'pid');
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, 'tests/leave.test.mjs'), `import {test} from 'node:test';\nimport {spawn} from 'node:child_process';\nimport {writeFileSync} from 'node:fs';\ntest('LEAVEMARK', () => {\n  const c = spawn('sleep', ['300'], {stdio: 'ignore'});\n  writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));\n  c.unref();\n});\n`);
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  let r;
  try {
    r = localTestRun(root, () => '; saved', undefined, 30, 120);
  } finally {
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  assert.equal(r.detail, `1 pass, 0 fail, 0 skipped${NO_FLAG_NOTE}; 1 process it started was still running when it ended, and stopped: sleep`);
  assert.equal(alive(Number(readFileSync(pidFile, 'utf8'))), false);
});

// Review round 4, third review (finding 4): only Node's own counts and
// "# duration_ms" after the run's top-level plan are left out of the "#"
// lines shown. A file can print the same lines before the plan, and those are
// shown, with the failing test after them or with the other "#" lines.
test('lines like Node\'s counts that a file printed before the plan are shown', () => {
  const lookalike = ['# pass 3', '# duration_ms 12', '# COUNTMARK1'];
  const r = tapRecord(tap(passing(1, 'a'), lookalike, failing(2, 'f', ["  error: 'boom'"]), summary(1, 1)), 1);
  assert.equal(r.detail, '1 pass, 1 fail, 0 skipped (exit 1)');
  assert.deepEqual(r.lines, ['not ok: f', '  error: boom', ...failYaml(), 'other "#" lines in the run, each shown here only:', '  # pass 3', '  # duration_ms 12', '  # COUNTMARK1']);
  // After a crashed file, they are its lines.
  const crash = tapRecord(tap(lookalike, crashed(1, 'q.test.mjs', 1), summary(0, 1)), 1);
  assert.deepEqual(crash.lines.filter((l) => /pass 3|duration_ms 12|COUNTMARK1/.test(l)), ['  # pass 3', '  # duration_ms 12', '  # COUNTMARK1']);
  // The run's own counts, after the plan, are not shown as "#" lines.
  assert.equal(r.lines.filter((l) => l.includes('125.3') || l.includes('# tests')).length, 0);
});

// Review round 4, third review (finding 11): every other check the release
// check runs shows every line it printed, stdout and stderr in the order
// printed, blank lines too, however long; a command that could not start says
// why; a missing one is a skip.
test('a check that is not a test run shows every line it printed, in order, and why it did not run', () => {
  const printer = "console.log('CMDMARK1'); console.error('CMDMARK2'); console.log(''); console.log('  CMDMARK3  '); console.error(''); process.stdout.write('\\x1b[1mCMDMARK4\\n\\n'); process.exitCode = 3;";
  assert.deepEqual(commandResult(process.execPath, ['-e', printer]), {status: 'FAIL', detail: 'exit 3', lines: ['CMDMARK1', 'CMDMARK2', '', '  CMDMARK3  ', '', `${B}u001b[1mCMDMARK4`, '']});
  assert.deepEqual(commandResult(process.execPath, ['-e', "process.stdout.write('a\\r\\nb\\r\\n')"]), {status: 'PASS', detail: 'exit 0', lines: ['a', 'b']});
  assert.deepEqual(commandResult(process.execPath, ['-e', "process.stdout.write('a\\r\\nb\\rc\\n')"]).lines, [`a${B}u000d`, `b${B}u000dc`]);
  const many = commandResult(process.execPath, ['-e', 'for (let i = 0; i < 100000; i++) console.log(`line ${i}`)']);
  assert.deepEqual(many.lines, Array.from({length: 100000}, (_, i) => `line ${i}`));
  const missing = join(scratch(), 'no-such-command');
  assert.deepEqual(commandResult(missing, []), {status: 'SKIPPED', detail: `${missing} not found`, lines: []});
  const denied = Object.assign(new Error('spawnSync x EACCES'), {code: 'EACCES'});
  assert.deepEqual(commandResult('x', [], {}, () => ({error: denied, status: null})), {status: 'FAIL', detail: 'did not run: spawnSync x EACCES', lines: []});
  // A process ended by a signal has no exit code. Windows has no signals:
  // there Node ends a process sent SIGTERM with exit code 1 (GitHub's Windows
  // runner, Node 22 and 24, 2026-12-12), so the signal form is also checked
  // with a stand-in, on every system.
  const signalled = commandResult(process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"]);
  assert.deepEqual([signalled.status, signalled.detail], ['FAIL', process.platform === 'win32' ? 'exit 1' : 'exit none, SIGTERM']);
  assert.deepEqual(commandResult('c', [], {}, () => ({status: null, signal: 'SIGTERM'})), {status: 'FAIL', detail: 'exit none, SIGTERM', lines: []});
  if (process.platform !== 'win32') {
    assert.equal(commandResult('no-such-command-CMDMARK5', [], {shell: true}).status, 'SKIPPED');
  }
  let call;
  commandResult('c', ['a'], {cwd: '/r', shell: true}, (cmd, args, options) => {
    call = {cmd, args, options};
    return {status: 0, signal: null};
  });
  assert.deepEqual([call.cmd, call.args, call.options.cwd, call.options.shell, call.options.maxBuffer], ['c', ['a'], '/r', true, undefined]);
  assert.equal(call.options.stdio[1], call.options.stdio[2]);
});

// Review round 4, third review (finding 10): the files run again share
// RERUN_BUDGET_SECONDS. Each gets what is left at most, and once less than a
// second is left a file is not run, and the line says so.
test('the files run again share one time budget, and a file past it is named as not run', () => {
  const root = scratch();
  for (const f of ['a.test.mjs', 'b.test.mjs', 'c.test.mjs']) writeFileSync(join(root, f), '');
  const calls = [];
  const again = localRerun(root, 60, rerunFake(calls, {status: 1, signal: null}, 'BUDGETMARK\n', 1100), 3);
  assert.deepEqual(again('a.test.mjs'), {how: 'node a.test.mjs, exit 1', lines: ['BUDGETMARK']});
  assert.deepEqual(again('b.test.mjs'), {how: 'node b.test.mjs, exit 1', lines: ['BUDGETMARK']});
  assert.deepEqual(again('c.test.mjs'), {how: 'not run again: the 3 seconds for running files again were spent before c.test.mjs', lines: []});
  assert.deepEqual(calls.map((c) => c.options.timeout), [3000, 1000]);
  const files = new Set(['a.test.mjs', 'b.test.mjs', 'c.test.mjs']);
  const wcalls = [];
  const wsl = wslRerun('/r', files, 60, rerunFake(wcalls, {status: 1, signal: null}, '', 1100), 3);
  wsl('a.test.mjs');
  wsl('b.test.mjs');
  assert.equal(wsl('c.test.mjs').how, 'not run again: the 3 seconds for running files again were spent before c.test.mjs');
  assert.deepEqual(wcalls.map((c) => c.args.at(-1)), ['3', '1']);
  // The default budget is shared by every file of one run, not per file.
  assert.equal(RERUN_BUDGET_SECONDS, 1800);
});

// Review round 4, third review (finding 8): only NUL, and a CR right before a
// newline, are taken out of WSL's output; any other CR is read and shown as
// an escape, and the note counts what was taken out.
test('wslClean takes out NUL and a CR before a newline only, and counts them', () => {
  assert.deepEqual(wslClean(null), {text: '', note: ''});
  assert.deepEqual(wslClean('a\nb\n'), {text: 'a\nb\n', note: ''});
  assert.deepEqual(wslClean('a\0\r\nb\rc\r\n\0'), {text: 'a\nb\rc\n', note: '; 2 NUL and 2 CR before a newline taken out of its output before it was read'});
  assert.deepEqual(wslClean('x\r\0\n'), {text: 'x\n', note: '; 1 NUL and 1 CR before a newline taken out of its output before it was read'});
  const r = wslResult({status: 1, stdout: tap(failing(1, 'f', ["  error: 'CRMARK4\\rlone'"]), summary(0, 1)), stderr: ''}, () => '');
  assert.ok(r.lines.includes(`  error: CRMARK4${B}u000dlone`), JSON.stringify(r.lines));
});

// The second review of round 4 (finding 4): every YAML field of a failing
// test is shown, in the order Node printed it, the error's blank lines too.
// Run for real on four tests that print the fields Node 22.23.5 writes for a
// thrown error, assert.equal, assert.deepStrictEqual and an error with a
// code. The fields shown for each test are its YAML block as Node printed
// it, less the error, which is shown first, line by line. Node 18.19.1
// prints no type field, and its deepStrictEqual message has no newline at its
// end, so its error block has no blank last line (seen 2026-12-13).
test('every YAML field of a failing test is shown, in order, and every line of its error', () => {
  const root = scratch();
  writeFileSync(join(root, 'y.test.mjs'), [
    "import {test} from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('blank', () => { throw new Error('YMARK1 first\\n\\nthird\\n  \\nfifth'); });",
    "test('eq', () => { assert.equal(1, 2); });",
    "test('deep', () => { assert.deepStrictEqual({a: 1, b: [1, 2]}, {a: 1, b: [1, 3]}); });",
    "test('code', () => { const e = new Error('YMARK2 with code'); e.code = 'EFOO'; throw e; });",
    '',
  ].join('\n'));
  const clean = {...process.env};
  delete clean.NODE_TEST_CONTEXT;
  const run = nodeSpawnSync(process.execPath, ['--test', '--test-reporter=tap', 'y.test.mjs'], {cwd: root, env: clean, encoding: 'utf8'});
  assert.equal(run.status, 1, run.stderr);
  // Each entry's YAML block, as printed, its error block or line taken out.
  const blocks = [];
  const raw = run.stdout.split('\n');
  for (let i = 0; i < raw.length; i++) {
    const m = /^not ok \d+ - (.+)$/.exec(raw[i]);
    if (!m) continue;
    const end = raw.indexOf('  ...', i);
    const yaml = raw.slice(i + 2, end);
    const e = yaml.findIndex((l) => l.startsWith('  error:'));
    let n = 1;
    if (yaml[e] === '  error: |-') while (e + n < yaml.length && (yaml[e + n].startsWith('    ') || yaml[e + n] === '')) n++;
    blocks.push([m[1], yaml.slice(0, e), yaml.slice(e + n)]);
  }
  assert.deepEqual(blocks.map(([name]) => name), ['blank', 'eq', 'deep', 'code']);
  const errors = {
    blank: ['YMARK1 first', '', 'third', '  ', 'fifth'],
    eq: ['Expected values to be strictly equal:', '', '1 !== 2', ''],
    deep: ['Expected values to be strictly deep-equal:', '+ actual - expected', '', '  {', '    a: 1,', '    b: [', '      1,', '+     2', '-     3', '    ]', '  }', ...(NODE18_TAP ? [] : [''])],
    code: ['YMARK2 with code'],
  };
  const want = blocks.flatMap(([name, before, after]) => [`not ok: ${name}`, ...errors[name].map((l) => `  error: ${l}`), ...before, ...after]);
  assert.deepEqual(tapRecord(run.stdout, 1).lines, want);
  // The fields each kind of failure has, so a field left out is seen.
  const fields = (name) => blocks.find(([n]) => n === name).slice(1).flat().filter((l) => /^  [a-z_]+:/i.test(l)).map((l) => l.split(':')[0].trim());
  const type = NODE18_TAP ? [] : ['type'];
  const location = HAS_LOCATION ? ['location'] : [];
  assert.deepEqual(fields('eq'), ['duration_ms', ...type, ...location, 'failureType', 'code', 'name', 'expected', 'actual', 'operator', 'stack']);
  assert.deepEqual(fields('code'), ['duration_ms', ...type, ...location, 'failureType', 'code', 'stack']);
  assert.ok(want.includes('    b:') && want.includes('      1: 3') && want.includes('      1: 2'), JSON.stringify(want));
});

// The second review of round 4 (finding 6): a "#" line that no failing test
// or file is shown with is shown once, after them: one printed before all
// tests, one printed before a failing parent's entry or a failing todo
// test's entry, one written after the parent's entry (its diagnostic, which
// Node puts after the entry; a failing todo test's is shown with it, under
// its own heading), one a passing test came after, and one a
// passing subtest wrote at its own indent, which keeps that indent. On the
// code before, these were not shown.
test('a "#" line no failing test is shown with is shown once, after them', () => {
  const t = tap(
    '# TOPMARK before all',
    '# Subtest: parent', '    # Subtest: inner', '    not ok 1 - inner', '      ---', "      error: 'x'", '      ...', '    # INNERMARK after inner', '    1..1',
    '# PARENTMARK before parent entry', 'not ok 1 - parent', '  ---', "  failureType: 'subtestsFailed'", "  error: '1 subtest failed'", '  ...', '# PARENTDIAG after parent entry',
    '# Subtest: later', '# TODOMARK printed by todo', 'not ok 2 - later # TODO', '  ---', "  error: 'not yet'", '  ...', '# TODODIAG after todo entry',
    '# Subtest: fine', '    # Subtest: deep', '    ok 1 - deep', '      ---', '      ...', '    # NESTMARK written by a passing subtest', '    1..1',
    '# FINEMARK printed by passing', 'ok 3 - fine', '  ---', '  ...',
    summary(1, 1, 1),
  );
  assert.deepEqual(tapRecord(t, 1).lines, [
    'not ok: parent > inner', '  error: x', '  # INNERMARK after inner',
    "failing todo tests, which Node doesn't count as failures:", 'not ok: later # TODO', '  error: not yet', '  # TODODIAG after todo entry',
    'other "#" lines in the run, each shown here only:', '  # TOPMARK before all', '  # PARENTMARK before parent entry', '  # PARENTDIAG after parent entry',
    '  # TODOMARK printed by todo', '      # NESTMARK written by a passing subtest', '  # FINEMARK printed by passing',
  ]);
  // A passing run shows none of them: nothing failed.
  assert.deepEqual(tapRecord(tap('# PASSMARK', passing(1, 'a'), summary(1, 0)), 0).lines, []);
});

// The second review of round 4 (finding 8): a temp folder a file was run
// again in that can't be removed is named, and the run's lines are kept.
test('a file run again whose temp folder can\'t be removed names the folder', () => {
  const root = scratch();
  writeFileSync(join(root, 'r.test.mjs'), "console.log('RMMARK');\n");
  const rm = fs.rmSync;
  fs.rmSync = () => {
    throw Object.assign(new Error('busy'), {code: 'EBUSY'});
  };
  syncBuiltinESMExports();
  let r;
  try {
    r = localRerun(root, 30)('r.test.mjs');
  } finally {
    fs.rmSync = rm;
    syncBuiltinESMExports();
  }
  const m = /^node r\.test\.mjs, exit 0; its temp folder (.+) could not be removed \(EBUSY\)$/s.exec(r.how);
  assert.ok(m, r.how);
  folders.push(m[1]);
  assert.deepEqual(r.lines, ['RMMARK']);
});

// Review round 4, the full mutant run after the third review: six mutants
// lived, as no test reached what they broke. These tests do, each through the
// path the release check takes.

// A crashed file that left a process running, in the release check's run and
// again when it is run on its own: both are stopped and named. The release
// check passes its own run to localRerun, so this goes through localTestRun.
// On the code before, a file run again was not in a process group, so what
// it left kept running and was not named.
test('the release check stops and names a process a crashed file left, in its run and when it runs the file again', {skip: GROUPS}, () => {
  const root = scratch();
  const pidFile = join(root, 'pids');
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, 'tests/crash.test.mjs'), `import {spawn} from 'node:child_process';\nimport {appendFileSync} from 'node:fs';\nconst c = spawn('sleep', ['300'], {stdio: 'ignore'});\nappendFileSync(${JSON.stringify(pidFile)}, c.pid + ' ');\nc.unref();\nconsole.log('LEFTMARK');\nprocess.exit(3);\n`);
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  let r;
  try {
    r = localTestRun(root, () => '; saved', undefined, 30, 120, 30);
  } finally {
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  const left = '; 1 process it started was still running when it ended, and stopped: sleep';
  assert.equal(r.detail, `0 pass, 1 fail, 0 skipped (exit 1); saved${NO_FLAG_NOTE}${left}`);
  assert.ok(r.lines.includes(`  run again on its own: node tests/crash.test.mjs, exit 3${left}`), JSON.stringify(r.lines));
  assert.ok(r.lines.includes('  | LEFTMARK'), JSON.stringify(r.lines));
  const pids = readFileSync(pidFile, 'utf8').trim().split(' ').map(Number);
  assert.equal(pids.length, 2);
  assert.deepEqual(pids.filter((p) => alive(p)), []);
});

// An output of the release check's run too long to read is named, with the
// file it is kept in, and is not also saved as an empty TAP file. The stand-in
// for its run makes stdout READ_LIMIT + 1 bytes, as a sparse file of NULs.
test('the release check names a run output too long to read, and saves no empty TAP for it', () => {
  const base = scratch();
  const r = localTestRun('/r', runSaver(base), (cmd, args, options) => {
    ftruncateSync(options.stdio[1], READ_LIMIT + 1);
    return {status: 0, signal: null, stdout: null, stderr: null};
  });
  const note = NO_FLAG_NOTE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^no result: no "# pass N" line in its output \\(exit 0\\)${note}; its stdout \\((\\d+) bytes\\) is not read here \\(over the 67108864 bytes the report reads\\), so it is kept in (.+)$`, 's').exec(r.detail);
  assert.ok(m, r.detail);
  folders.push(dirname(m[2]));
  assert.equal(Number(m[1]), READ_LIMIT + 1);
  assert.equal(statSync(m[2]).size, READ_LIMIT + 1);
  assert.deepEqual(readdirSync(base), []);
});

// A line longer than the part printable escapes at a time (2^20 UTF-16 units)
// is shown whole, with a control character in each part, and an emoji whose
// two halves fall on each side of a part's end is kept whole, by printable and
// in the report.
test('a line longer than a part of printable is shown whole, and an emoji across a part\'s end is kept', () => {
  const bel = String.fromCharCode(7);
  const smile = String.fromCodePoint(0x1f600);
  const part = 2 ** 20;
  const same = (got, want) => {
    if (got !== want) assert.fail(`${got.length} characters, ${want.length} wanted; first difference at ${[...want].findIndex((c, i) => got[i] !== want[i])}`);
  };
  same(printable(`${bel}${'x'.repeat(3 * part)}${bel}END`), `${B}u0007${'x'.repeat(3 * part)}${B}u0007END`);
  const across = `${'a'.repeat(part - 1)}${smile}${bel}`;
  same(printable(across), `${'a'.repeat(part - 1)}${smile}${B}u0007`);
  const lines = tapRecord(tap(crashed(1, 'q.test.mjs', 1), `# ${across}`, summary(0, 1)), 1).lines;
  same(lines.at(-1), `  # ${'a'.repeat(part - 1)}${smile}${B}u0007`);
  // Node 22.23.5 never puts so long a line in its TAP: it splits a file's
  // output into "#" lines of at most 65,536 characters, and cuts a failing
  // test's error at 10,000. A file run again on its own prints it whole, so a
  // real run reaches the parts there. The report shows that output after
  // "  | ", so the emoji's first half is the last unit of the first part.
  const root = scratch();
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, 'tests/long.test.mjs'), `const line = 'LONGMARK1 ' + 'a'.repeat(${part - 15}) + String.fromCodePoint(0x1f600) + String.fromCharCode(7) + ' LONGMARK2';\nprocess.stdout.write(line + '\\n', () => {\n  throw new Error('LONGMARK3 reason');\n});\n`);
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  let r;
  try {
    r = localTestRun(root, () => '; saved', undefined, 30, 120, 30);
  } finally {
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
  }
  const whole = `  | LONGMARK1 ${'a'.repeat(part - 15)}${smile}${B}u0007 LONGMARK2`;
  assert.equal(whole.indexOf(smile), part - 1);
  // On Windows node writes the uncaught error's lines with CRLF, and the file
  // is named with a backslash (GitHub's Windows runner, 2026-12-12). How many
  // lines Node's error has is Node's, so the count is not fixed here; the
  // test of rerunClean checks a count it knows. No line keeps a CR.
  const short = r.lines.filter((l) => l.length < 200).join('\n');
  const how = r.lines.filter((l) => l.startsWith('  run again on its own: '));
  assert.equal(how.length, 1, short);
  if (process.platform === 'win32') assert.match(how[0], /^ {2}run again on its own: node tests\\long\.test\.mjs, exit 1; [1-9]\d* CR before a newline taken out of its output before it was read$/, short);
  else assert.equal(how[0], '  run again on its own: node tests/long.test.mjs, exit 1', short);
  assert.deepEqual(r.lines.filter((l) => l.includes(`${B}u000d`)), [], short);
  assert.equal(r.lines.filter((l) => l === whole).length, 1, r.lines.filter((l) => l.length < 200).join('\n'));
});
