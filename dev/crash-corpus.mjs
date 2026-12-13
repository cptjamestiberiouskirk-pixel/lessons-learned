// Builds tests/crash-corpus.json, the real TAP that `node --test` prints when
// a test file crashes or is stopped for running too long, for
// tests/crash-corpus.test.mjs. Each case is a small set of test files run
// through Node, at the default concurrency and with --test-concurrency=1,
// with any arguments the case names (a time limit for a file that hangs). Each case names its markers: text from its reason,
// chosen before the run, that the release check's report must show. A
// generated case puts a marker made for it in its reason; a case kept from a
// review names text from its reason by hand. TAP doesn't say which file
// printed a line, so how the report finds a file's lines can't be judged from
// the code alone: only real output shows it.
//
//   node dev/crash-corpus.mjs            runs every case and adds its runs
//   node dev/crash-corpus.mjs --keep <an earlier corpus.json>
//                                        adds that file's runs, then runs
//   node dev/crash-corpus.mjs --diff <old tap.mjs> [<new tap.mjs>]
//                                        prints each case whose report differs
//
// Paths in the TAP are made the same on every run: the case's folder is
// written as /corpus. Nothing else in the TAP is changed. A saved run is
// never removed or replaced, and the build stops before it writes a corpus
// that lacks one. Node can print the same files' output in another order, or
// drop part of it, from one run to the next, so a new run that differs from
// every saved run of its case, apart from the times Node measured, is added
// as another run of it, its id ending ", build N". A saved run whose case
// changed, or is no longer built, stays as an earlier version of that case,
// its id ending ", earlier version N" (merge says how).

import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

// From import.meta.url, not import.meta.dirname, which Node has only from
// 20.11.0: on Node 18.19.1 it is undefined, and importing this file failed.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'tests', 'crash-corpus.json');
const HEAD = "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n";

// A passing file that prints an error with its stack after its test ended:
// its lines come in the TAP after its entry, before the next file's.
const LATE = "import {test} from 'node:test';\ntest('p1', () => { setTimeout(() => console.error(new Error('late error from p')), 30); });\n";
// A passing file that logs in its test: its lines come in the TAP before its
// entry, so before the next file's.
const CHATTY = "import {test} from 'node:test';\ntest('c1', () => { console.log('chatter from c 1'); console.error('chatter from c 2'); });\n";

// What a file throws, for markers m(1), m(2) and so on, one for each part of
// its reason. Each value is a JavaScript expression.
const THROWN = {
  'an Error': (m) => `new Error('${m(1)} reason')`,
  'an Error with a long message': (m) => `new Error('${m(1)} first line' + Array.from({length: 12}, (_, i) => '\\nmessage line ' + i).join('') + '\\n${m(2)} last line')`,
  'an Error whose only marker is its last line': (m) => `new Error('first line' + Array.from({length: 12}, (_, i) => '\\nmessage line ' + i).join('') + '\\n${m(1)} last line')`,
  'an Error with a caret in its message': (m) => `new Error('${m(1)} parse failed at:\\n  let x = ;\\n          ^\\nexpected an expression\\nwhile reading q\\nin section [main]\\n${m(2)} see docs')`,
  'an Error with an error line in its message': (m) => `new Error('${m(1)} wrapper failed\\nTypeError: inner thing\\n${m(2)} more')`,
  'an Error naming a Node version': (m) => `new Error('Node.js v99 or later is required, ${m(1)}')`,
  'an Error with braces and indents in its message': (m) => `new Error('${m(1)} bad config:\\n{\\n  key: 1\\n}\\n]\\n    ${m(2)} indented')`,
  'an Error that starts with a no-break space': (m) => `new Error(String.fromCharCode(160) + '${m(1)} odd space')`,
  'an Error with a cause': (m) => `new Error('${m(1)} outer reason', {cause: new TypeError('${m(2)} inner reason')})`,
  'an AggregateError': (m) => `new AggregateError([new Error('${m(1)} a1'), new RangeError('${m(2)} a2')], '${m(3)} several failed')`,
  'a caught assertion': (m) => `(() => { try { assert.deepStrictEqual({a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7}, {a: 1, b: 9, c: 3, d: 4, e: 5, f: 6, g: '${m(1)}'}); } catch (e) { return e; } })()`,
  'a string': (m) => `'${m(1)} a string'`,
  'a multi-line object': (m) => `{reason: '${m(1)} object reason that is long enough to wrap the line', code: '${m(2)}', tried: ['alpha-option', 'beta-option', 'gamma-option'], more: {nested: true, deep: {x: 1}}}`,
  null: () => 'null',
};

// How a file throws it: each value is the file's source for a thrown expression.
const THROWS = {
  'throws at load': (x) => `${HEAD}throw ${x};\n`,
  'throws in a timer at load': (x) => `${HEAD}setTimeout(() => { throw ${x}; }, 5);\n`,
  'rejects at load': (x) => `${HEAD}await Promise.reject(${x});\n`,
  'leaves a rejection unhandled': (x) => `${HEAD}Promise.reject(${x});\n`,
  'throws from new Function': (x) => `${HEAD}new Function('x', 'throw x')(${x});\n`,
  'throws after its test ended': (x) => `${HEAD}test('q1', () => { setTimeout(() => { throw ${x}; }, 20); });\n`,
};

// What a file logs before it exits, for markers m(1), m(2) and so on:
// JavaScript statements.
const LOGGED = {
  'a reason on stderr': (m) => `console.error('${m(1)}: config missing, giving up');`,
  'a reason on stdout': (m) => `console.log('${m(1)}: config missing, giving up');`,
  'a reason with an error after it': (m) => `console.error('${m(1)} setup failed:', new Error('${m(2)} config missing'));`,
  'an Error with a long message': (m) => `console.error(new Error('${m(1)} first line' + Array.from({length: 12}, (_, i) => '\\nmessage line ' + i).join('') + '\\n${m(2)} last line'));`,
  'an Error whose only marker is its last line': (m) => `console.error(new Error('first line' + Array.from({length: 12}, (_, i) => '\\nmessage line ' + i).join('') + '\\n${m(1)} last line'));`,
  'a multi-line object': (m) => `console.error({reason: '${m(1)} config missing in /etc/q/config.json and nothing else to try', code: '${m(2)}', tried: ['a', 'b'], more: {nested: true}});`,
  'a reason and then an array': (m) => `console.error('${m(1)} giving up, none of these worked:'); console.error(['alpha-option-long-name-1', 'beta-option-long-name-2', 'gamma-option-long-name-3', 'delta-option-long-name-4', 'epsilon-option-long-name-5', '${m(2)}']);`,
  'a caught assertion': (m) => `try { assert.deepStrictEqual({a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7}, {a: 1, b: 9, c: 3, d: 4, e: 5, f: 6, g: '${m(1)}'}); } catch (e) { console.error(e); }`,
  'an Error with a cause': (m) => `console.error(new Error('${m(1)} outer reason', {cause: new TypeError('${m(2)} inner reason')}));`,
  'many lines with the reason early': (m) => `console.error('line 0'); console.error('${m(1)} the reason'); for (let i = 2; i < 40; i++) console.error('line ' + i);`,
  'a reason and a line naming a Node version': (m) => `console.error('${m(1)}: wrong runtime, giving up'); console.error('Node.js v99 or later is required');`,
  'text that looks like an error trailer': (m) => `console.error('${m(1)} child said:'); console.error('Error: ${m(2)} child failed\\n    at child (/x/c.mjs:1:1)\\n    ^\\n}\\n]\\nNode.js v22.23.5');`,
  'a reason that starts with a no-break space': (m) => `console.error(String.fromCharCode(160) + '${m(1)} odd space');`,
  nothing: () => '',
};

// How a file exits after it logged: each value is the file's source.
const EXITS = {
  'exits in a test': (log) => `${HEAD}test('q1', () => { ${log} process.exit(2); });\n`,
  'exits at load': (log) => `${HEAD}${log}\nprocess.exit(3);\n`,
  'exits through an exit handler': (log) => `${HEAD}process.on('exit', () => { ${log} });\nprocess.exit(4);\n`,
  // Node reports a test only once it is sent to the runner, which a file
  // that exits at once can stop: the wait lets the passing test through.
  'exits in a later test after a passing one': (log) => `${HEAD}test('q1', () => {});\ntest('q2', async () => { await new Promise((r) => setTimeout(r, 200)); ${log} process.exit(5); });\n`,
  'exits in a test after a test with a subtest passes': (log) => `${HEAD}test('q1', async (t) => { await t.test('q1a', () => {}); });\ntest('q2', async () => { await new Promise((r) => setTimeout(r, 200)); ${log} process.exit(6); });\n`,
};

// What each way to exit or hang, past the first three, leaves in the TAP.
// The build stops on a case whose TAP doesn't show it.
const SHAPE_SHOWS = {
  'exits in a later test after a passing one': (tap) => /^ok \d+ - q1$/m.test(tap),
  'exits in a test after a test with a subtest passes': (tap) => /^# Subtest: q1\n {4}# Subtest: q1a\n {4}ok 1 - q1a\n/m.test(tap) && /^ok \d+ - q1$/m.test(tap),
  'hangs at load': (tap) => tap.includes("  failureType: 'testTimeoutFailure'"),
  'hangs after a passing test that logs': (tap) => /^ok \d+ - q1$/m.test(tap) && tap.includes("  failureType: 'testTimeoutFailure'"),
};

// The ways to exit that the first corpus was built with.
const FIRST_EXITS = ['exits in a test', 'exits at load', 'exits through an exit handler'];

// How a file never ends after it logged: an open timer, so --test-timeout
// stops it (HANG_ARGS), and Node reports it as timed out, not crashed.
const HANGS = {
  'hangs at load': (log) => `${HEAD}${log}\nsetInterval(() => {}, 1000);\n`,
  'hangs after a passing test that logs': (log) => `${HEAD}test('q1', () => { ${log} });\nsetInterval(() => {}, 1000);\n`,
};
const HANG_ARGS = ['--test-timeout=2000'];

// What comes before the crash: nothing, an earlier file's late output, a
// passing test of the file's own, a burst of lines from the file itself, or an
// earlier passing file's lines from inside its test.
// The file waits after its passing test, so that Node reports the test
// before the file crashes; without the wait, a file that exits ends first.
const BEFORE = {
  alone: (q) => ({'b-q.test.mjs': q}),
  'after late output': (q) => ({'a-p.test.mjs': LATE, 'b-q.test.mjs': q}),
  'after its own passing test': (q) => ({'b-q.test.mjs': q.replace(HEAD, `${HEAD}test('q0', () => {});\nawait new Promise((r) => setTimeout(r, 100));\n`)}),
  'after a burst of lines': (q) => ({'b-q.test.mjs': q.replace(HEAD, `${HEAD}for (let i = 0; i < 120; i++) console.log('progress line ' + i);\n`)}),
  'after a passing file that logs in its test': (q) => ({'a-c.test.mjs': CHATTY, 'b-q.test.mjs': q}),
};

// What each before-part leaves in the TAP. The build stops on a case whose
// TAP doesn't show it, so no case says more than its run holds.
const SHOWS = {
  alone: () => true,
  'after late output': (tap) => tap.includes('late error from p'),
  'after its own passing test': (tap) => /^ok \d+ - q0$/m.test(tap),
  'after a burst of lines': (tap) => tap.split('\n').filter((l) => /^# progress line \d+$/.test(l)).length === 120,
  'after a passing file that logs in its test': (tap) => /^# chatter from c 1$/m.test(tap) && /^# chatter from c 2$/m.test(tap) && /^ok \d+ - c1$/m.test(tap),
};

// A file that prints a "#" line that no failing test or crashed file is
// shown with, for markers m(1) and m(2), and what its run must show. Each is
// run before and after a file that crashes. The second review of the
// uncapped report: these lines are shown once, after the failing tests, and
// no run in the corpus had one, so the corpus test never saw that section.
// A top-level line before the crash is shown with the crashed file; a nested
// one, and any line after the crash, only in that section.
const PRINTERS = {
  'a passing test that logs': [(m) => `${HEAD}test('o1', () => { console.log('${m(1)} logged by a passing test'); });\n`, (tap) => /^ok \d+ - o1$/m.test(tap)],
  'a passing test that writes a diagnostic': [(m) => `${HEAD}test('o1', (t) => { t.diagnostic('${m(1)} diagnostic of a passing test'); });\n`, (tap) => /^ok \d+ - o1$/m.test(tap)],
  'a passing subtest that writes a diagnostic': [(m) => `${HEAD}test('o1', async (t) => { await t.test('o1a', (t2) => { t2.diagnostic('${m(1)} diagnostic of a passing subtest'); }); });\n`, (tap) => /^ {4}ok 1 - o1a$/m.test(tap) && /^ok \d+ - o1$/m.test(tap)],
  'a parent that fails only through its subtest and writes a diagnostic': [(m) => `${HEAD}test('o1', async (t) => { t.diagnostic('${m(1)} diagnostic of the parent'); await t.test('o1a', () => { throw new Error('${m(2)} the subtest fails'); }); });\n`, (tap) => /^ {4}not ok 1 - o1a$/m.test(tap) && /^not ok \d+ - o1$/m.test(tap) && /^ {2}failureType: 'subtestsFailed'$/m.test(tap)],
  'a failing todo test that writes a diagnostic': [(m) => `${HEAD}test('o1', {todo: true}, (t) => { t.diagnostic('${m(1)} diagnostic of a todo test'); throw new Error('the todo test fails'); });\n`, (tap) => /^not ok \d+ - o1 # TODO$/m.test(tap)],
};
// A file whose lines look like Node's own, for markers m(1) and m(2), and
// what its run must show; run before and after a file that crashes, like a
// printer. The third review of the uncapped report: a printed "Subtest: X"
// or a t.diagnostic("Subtest: X") can come before Node's header for X, and
// each was read as a header and dropped; and a printed line like one of
// Node's counts had no real run.
const LOOKALIKES = {
  'a passing test that logs a Subtest line with its own name': [(m) => `${HEAD}test('o1 ${m(1)}', () => { console.log('Subtest: o1 ${m(1)}'); });\n`, (tap, m) => tap.split('\n').filter((l) => l === `# Subtest: o1 ${m[0]}`).length === 2 && new RegExp(`^ok \\d+ - o1 ${m[0]}$`, 'm').test(tap)],
  'a failing test whose diagnostic looks like the next test\'s header': [(m) => `${HEAD}test('o1', (t) => { t.diagnostic('Subtest: o2 ${m(1)}'); t.diagnostic('${m(2)} after it'); throw new Error('the test fails'); });\ntest('o2 ${m(1)}', () => {});\n`, (tap, m) => tap.split('\n').filter((l) => l === `# Subtest: o2 ${m[0]}`).length === 2 && /^not ok \d+ - o1$/m.test(tap) && new RegExp(`^ok \\d+ - o2 ${m[0]}$`, 'm').test(tap)],
  'a passing subtest whose diagnostic looks like the next subtest\'s header': [(m) => `${HEAD}test('o1', async (t) => { await t.test('o1a', (t2) => { t2.diagnostic('Subtest: o1b ${m(1)}'); }); await t.test('o1b ${m(1)}', () => {}); });\n`, (tap, m) => tap.split('\n').filter((l) => l === `    # Subtest: o1b ${m[0]}`).length === 2 && /^ok \d+ - o1$/m.test(tap)],
  'a passing test that logs lines like Node\'s counts': [(m) => `${HEAD}test('o1', () => { console.log('pass 3'); console.log('duration_ms 12'); console.log('${m(1)} after the counts'); });\n`, (tap) => /^# pass 3$/m.test(tap.slice(0, tap.lastIndexOf('\n1..'))) && /^# duration_ms 12$/m.test(tap) && /^ok \d+ - o1$/m.test(tap)],
};
const CRASH = (m) => `${HEAD}console.error('${m(3)} reason of the crash');\nprocess.exit(7);\n`;
const PLACES = {
  'before a file that crashes': (o, q) => ({'a-o.test.mjs': o, 'b-q.test.mjs': q}),
  'after a file that crashes': (o, q) => ({'b-q.test.mjs': q, 'c-o.test.mjs': o}),
};

// A marker is MARK, the case's number, a dash, the part's number and Z, so
// that no marker is part of another.
function generated() {
  const cases = [];
  let n = 0;
  const add = (about, source, befores = Object.keys(BEFORE), args = []) => {
    for (const before of befores) {
      const files = BEFORE[before];
      const id = String(n++).padStart(4, '0');
      const markers = [];
      const q = source((i) => {
        const m = `MARK${id}-${i}Z`;
        if (!markers.includes(m)) markers.push(m);
        return m;
      });
      const set = files(q);
      // A check that each change was made: each marker is in the file, and
      // the before-part changed the source where it should.
      for (const m of markers) if (!q.includes(m)) throw new Error(`${about}: ${m} is not in the source`);
      if (['after its own passing test', 'after a burst of lines'].includes(before) && set['b-q.test.mjs'] === q) throw new Error(`${about}, ${before}: the source did not change`);
      cases.push({id: `${about}, ${before}`, before, files: set, markers, args});
    }
  };
  // The shapes and before-parts of the first corpus come first, in their
  // first order, so each keeps its markers' numbers. What later reviews add
  // comes after them.
  const first = ['alone', 'after late output', 'after its own passing test', 'after a burst of lines'];
  const later = Object.keys(BEFORE).filter((b) => !first.includes(b));
  const thrown = Object.entries(THROWS).flatMap(([how, source]) => Object.entries(THROWN).map(([what, x]) => [`a file that ${how} ${what}`, (m) => source(x(m))]));
  const logged = (shapes) => Object.entries(shapes).flatMap(([how, source]) => Object.entries(LOGGED).map(([what, log]) => [`a file that ${how} after it logs ${what}`, (m) => source(log(m))]));
  const exits = logged(Object.fromEntries(FIRST_EXITS.map((k) => [k, EXITS[k]])));
  for (const [about, source] of [...thrown, ...exits]) add(about, source, first);
  // A file that doesn't parse runs nothing: no test of its own, no lines.
  add('a file with a syntax error', (m) => `${HEAD}const = ; // ${m(1)}\n`, ['alone', 'after late output']);
  // Review round 7: the first shapes after a passing file that logs in its
  // test, then the new ways to exit and to hang, each after every before-part.
  for (const [about, source] of [...thrown, ...exits]) add(about, source, later);
  for (const [about, source] of logged(Object.fromEntries(Object.entries(EXITS).filter(([k]) => !FIRST_EXITS.includes(k))))) add(about, source);
  for (const [about, source] of logged(HANGS)) add(about, source, Object.keys(BEFORE), HANG_ARGS);
  // Each file of a group in each place, its markers made for it alone.
  const placed = (group) => {
    for (const [kind, [source]] of Object.entries(group)) {
      for (const [place, files] of Object.entries(PLACES)) {
        const id = String(n++).padStart(4, '0');
        const markers = [];
        const m = (i) => {
          const k = `MARK${id}-${i}Z`;
          if (!markers.includes(k)) markers.push(k);
          return k;
        };
        const set = files(source(m), CRASH(m));
        for (const k of markers) if (!Object.values(set).some((t) => t.includes(k))) throw new Error(`${kind}, ${place}: ${k} is not in a file`);
        cases.push({id: `${kind}, ${place}`, before: null, files: set, markers, args: []});
      }
    }
  };
  // The second review of the uncapped report: each printer in each place.
  placed(PRINTERS);
  // The third review: each look-alike in each place.
  placed(LOOKALIKES);
  return cases;
}

// Cases kept from reviews, with the text of their reason named by hand.
// Review round 6 (the pre-push review of 4749bdf on PR 53), each run after
// the late-output file p.
const R6 = {
  'b-longmsg-logged': ["import test from 'node:test';\ntest('t', () => {});\nconsole.log('q step 1');\nconsole.error(new Error('q failed:\\nline a\\nline b\\nline c\\nline d\\nline e'));\nprocess.exit(3);\n", ['q failed:', 'line e']],
  'c-caret-msg': ["throw new Error('bad input:\\n  x = 1\\n      ^\\nexpected y');\n", ['bad input:', 'expected y']],
  'd-error-in-msg': ["throw new Error('wrapper failed\\nTypeError: inner thing\\nmore');\n", ['wrapper failed']],
  'e-cause': ["throw new Error('outer reason', {cause: new TypeError('inner reason')});\n", ['outer reason', 'inner reason']],
  'f-aggregate': ["throw new AggregateError([new Error('a1'), new RangeError('a2')], 'several failed');\n", ['several failed', 'a2']],
  'g-reject': ["Promise.reject(new Error('rejected reason'));\n", ['rejected reason']],
  'h-reject-str': ["Promise.reject('just a string');\n", ['just a string']],
  'i-throw-obj': ["throw {reason: 'obj reason', code: 7};\n", ['obj reason']],
  'j-throw-null': ['throw null;\n', ['null']],
  'k-newfn': ["new Function('throw new Error(\"from new Function\")')();\n", ['from new Function']],
  'l-timeout-throw': ["setTimeout(() => { throw new Error('async throw reason'); }, 10);\n", ['async throw reason']],
  'm-bigobj-throw': ["throw {reason: 'obj reason that is long enough to wrap the inspector line width maybe', code: 'ENOCONFIG', tried: ['alpha-option', 'beta-option', 'gamma-option'], more: {nested: true, deep: {x: 1}}};\n", ['obj reason that is long', 'ENOCONFIG']],
  'n-prefixed-err': ["import test from 'node:test';\ntest('t', () => {});\nconsole.error('setup failed:', new Error('config missing in /etc/q'));\nprocess.exit(1);\n", ['setup failed:', 'config missing in /etc/q']],
  'o-reason-then-array': ["import test from 'node:test';\ntest('t', () => {});\nconsole.error('q: giving up, none of these worked:');\nconsole.error(['alpha-option-long-name-1', 'beta-option-long-name-2', 'gamma-option-long-name-3', 'delta-option-long-name-4', 'epsilon-5']);\nprocess.exit(1);\n", ['q: giving up, none of these worked:', 'epsilon-5']],
  'p-exit-handler': ["process.on('exit', () => console.log('cleanup done'));\nthrow new Error('reason before exit handler');\n", ['reason before exit handler', 'cleanup done']],
  'q-caret-long': ["throw new Error('parse failed at:\\n  let x = ;\\n          ^\\nexpected an expression\\nwhile reading config.q\\nin section [main]\\nsee docs');\n", ['parse failed at:', 'see docs']],
  'r-stdout-burst': ["for (let i = 0; i < 300; i++) console.log('progress line ' + i);\nthrow new Error('burst reason');\n", ['burst reason']],
  's-own-nodejs': ["import test from 'node:test';\ntest('t', () => {});\nconsole.log('child said:');\nconsole.log('Error: child failed\\n    at child (/x/c.mjs:1:1)\\n\\nNode.js v22.23.5');\nprocess.exit(2);\n", ['child said:', 'Error: child failed']],
  't-deepequal-exit': ["import assert from 'node:assert';\nimport test from 'node:test';\ntest('t', () => {});\ntry { assert.deepStrictEqual({a: 1, b: 2, c: 3, d: 4}, {a: 1, b: 9, c: 3, d: 5}); } catch (e) { console.error(e); process.exit(1); }\n", ['AssertionError', 'b: 9']],
  'u-version-msg': ["import test from 'node:test';\ntest('t', () => {});\nconsole.error('q: wrong runtime, giving up');\nconsole.error('Node.js v99 or later is required');\nprocess.exit(1);\n", ['q: wrong runtime, giving up', 'Node.js v99 or later is required']],
};
const R6_P = "import test from 'node:test';\ntest('p1', () => { setTimeout(() => console.error(new Error('late error from p')), 50); });\n";

// The probes for the R5C fix (round 5), each run after a file p that logs a
// late Error with its stack.
const R5_P = "import {test} from 'node:test';\ntest('p1', () => { setTimeout(() => console.error(new Error('late log from p')), 30); });\n";
const R5 = {
  'assert-diff-load': ["import assert from 'node:assert/strict';\nconsole.log('q setup');\nassert.deepEqual({a: 1, b: 2, c: 3, d: 4}, {a: 1, b: 9, c: 3, d: 4});\n", ['AssertionError', 'b: 9']],
  'object-exit': [`${HEAD}test('q1', () => { console.log('q step 1'); console.log('q step 2'); console.error({reason: 'q config missing', code: 'ENOCONFIG', tried: ['a', 'b']}); process.exit(3); });\n`, ['q config missing', 'ENOCONFIG']],
  'logged-error-exit': [`${HEAD}test('q1', () => { console.log('q step 1'); console.error(new Error('q gave up')); process.exit(2); });\n`, ['q gave up']],
  'reason-exit': [`${HEAD}test('q1', () => { for (const s of [1, 2, 3, 4]) console.log('q step ' + s); console.error('q: config missing, giving up'); process.exit(2); });\n`, ['q: config missing, giving up']],
  'string-load': ["console.log('q setup');\nthrow 'q a string';\n", ['q a string']],
  'multiline-msg-load': ["console.log('q setup');\nthrow new Error('q line 1\\nq line 2\\nq line 3\\nq line 4\\nq line 5');\n", ['q line 1', 'q line 5']],
  'rejection-load': ["console.log('q setup');\nawait Promise.reject(new TypeError('q rejected at load'));\n", ['q rejected at load']],
  'cause-load': ["throw new Error('q outer', {cause: new RangeError('q inner')});\n", ['q outer', 'q inner']],
  'syntax-load': ["console.log('ok');\nconst = ;\n", ['const = ;', 'SyntaxError']],
  'async-throw-after-test': [`${HEAD}test('q1', () => { setTimeout(() => { throw new Error('q thrown after its test'); }, 20); });\n`, ['q thrown after its test']],
  'async-assert-after-test': [`${HEAD}test('q1', () => { setTimeout(() => { assert.deepEqual({a: 1, b: 2, c: 3}, {a: 1, b: 9, c: 3}); }, 20); });\n`, ['b: 9']],
  'exit-silent': [`${HEAD}test('q1', () => { process.exit(4); });\n`, []],
  'indented-reason-exit': [`${HEAD}test('q1', () => { console.log('q step 1'); console.log('q step 2'); console.log('q step 3'); console.error(String.fromCharCode(160) + 'q: indented reason'); process.exit(2); });\n`, ['q: indented reason']],
};

// The probes for review round 4's fixes, with their own files.
const R4 = {
  'assert-load': [{'c.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nassert.equal(1, 2);\n"}, ['AssertionError', '1 !== 2']],
  diag4: [{'a-p.test.mjs': "import test from 'node:test';\ntest('p1', (t) => { t.diagnostic('Error ratio 1.02 at 2x input'); });\n", 'b-q.test.mjs': "import test from 'node:test';\ntest('q1', () => { for (let i = 1; i <= 4; i++) console.log(`q setup step ${i}`); console.log('q: config missing, giving up'); process.exit(2); });\n"}, ['q: config missing, giving up']],
  diagnostic: [{'a-p.test.mjs': "import test from 'node:test';\ntest('p1', (t) => { t.diagnostic('Error ratio 1.02 at 2x input'); });\n", 'b-q.test.mjs': "import test from 'node:test';\ntest('q1', () => { console.log('q: config missing, giving up'); process.exit(2); });\n"}, ['q: config missing, giving up']],
  'fields-load': [{'c.test.mjs': "import test from 'node:test';\nconst e = new Error('with a code'); e.code = 'E_PROBE';\nthrow e;\n"}, ['with a code', 'E_PROBE']],
  'late-log': [{'a-p.test.mjs': "import test from 'node:test';\ntest('p1', () => { setTimeout(() => console.log('Error: late log from p'), 30); });\n", 'b-q.test.mjs': "import test from 'node:test';\ntest('q1', () => { for (let i = 1; i <= 4; i++) console.log(`q setup step ${i}`); console.log('q: config missing, giving up'); process.exit(2); });\n"}, ['q: config missing, giving up']],
  'late-stack': [{'a-p.test.mjs': "import test from 'node:test';\ntest('p1', () => { setTimeout(() => console.error(new Error('late error from p')), 30); });\n", 'b-q.test.mjs': "import test from 'node:test';\ntest('q1', () => { console.log('q: giving up'); process.exit(2); });\n"}, ['q: giving up']],
  'late-then-throw': [{'a-p.test.mjs': "import test from 'node:test';\ntest('p1', () => { setTimeout(() => console.log('Error: late log from p'), 30); });\n", 'b-q.test.mjs': "import test from 'node:test';\nthrow new Error('q load boom');\n"}, ['q load boom']],
  'logged-exit': [{'c.test.mjs': "import test from 'node:test';\ntest('c1', () => { console.error(new Error('c failed')); process.exit(3); });\n"}, ['c failed']],
  'pass-then-exit': [{'d.test.mjs': "import test from 'node:test';\nconsole.log('d log 1');\ntest('d1', () => {});\ntest('d2', () => { process.exit(4); });\n"}, ['d log 1']],
  'string-load': [{'c.test.mjs': "import test from 'node:test';\nthrow 'a string';\n"}, ['a string']],
};

// Review round 7 (the review of 55d148b on PR 53). Each source is the
// probe's file as it was run, written raw so its backslashes are the file's.
const R7 = {
  'a crashed file in a nested folder': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
test('a', () => {});
`,
      'sub/deep/x.test.mjs': String.raw`import {test} from 'node:test';
console.error('NESTMARK1 reason in nested');
throw new Error('NESTMARK2 boom');
`,
    },
    ['NESTMARK1', 'NESTMARK2'],
  ],
  'a crashed file after a failing test with a diagnostic': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
test('f', (t) => { t.diagnostic('diag of f'); throw new Error('f fails'); });
`,
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.error('AFTMARK1 first');
for (let i=0;i<6;i++) console.error('filler ' + i);
console.error('AFTMARK2 reason');
process.exit(2);
`,
    },
    ['AFTMARK1', 'AFTMARK2'],
  ],
  'a crashed file that prints lines that look like TAP': [
    {
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.log('TLMARK1 start');
console.log('Subtest: TLMARK2 looks like a subtest');
console.log('ok 1 - TLMARK3 looks like ok');
console.log('not ok 2 - TLMARK4 looks like not ok');
console.log('1..3');
console.log('pass 3');
console.log('# Subtest: TLMARK5 hash subtest');
console.log('TLMARK6 reason');
process.exit(1);
`,
    },
    ['TLMARK1', 'TLMARK2', 'TLMARK3', 'TLMARK4', 'TLMARK5', 'TLMARK6'],
  ],
  'a crashed file that prints carriage returns': [
    {
      'b.test.mjs': String.raw`import {test} from 'node:test';
process.stdout.write('CRMARK1 line one\r\nCRMARK2 line two\r\n');
process.stderr.write('CRMARK3 err\r\n');
console.error('CRMARK4 bare cr\rCRMARK5 after cr');
process.exit(1);
`,
    },
    ['CRMARK1', 'CRMARK2', 'CRMARK3', 'CRMARK4', 'CRMARK5'],
  ],
  'a crashed file that prints terminal escapes': [
    {
      'b.test.mjs': String.raw`import {test} from 'node:test';
const E = String.fromCharCode(27);
console.error(E + '[31mESCMARK1 red' + E + '[0m');
console.error(E + ']0;ESCMARK2 title' + String.fromCharCode(7));
console.error('ESCMARK3 tab\there back\\slash hash # and \\# x');
console.error('ESCMARK4 ' + String.fromCharCode(0x2028) + ' sep ' + String.fromCharCode(0x202e) + ' rlo');
process.exit(1);
`,
    },
    ['ESCMARK1', 'ESCMARK2', 'ESCMARK3', 'ESCMARK4'],
  ],
  'a file that passes two tests, then exits in a third': [
    {
      'd.test.mjs': String.raw`import {test} from 'node:test';
console.error('PTEMARK1 printed at load');
test('d1', () => {});
test('d2', async () => { await new Promise((r) => setTimeout(r, 200)); process.exit(4); });
`,
    },
    ['PTEMARK1'],
  ],
  'three crashed files of different kinds after late output': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
test('p1', () => { setTimeout(() => console.error('late line from a'), 30); });
`,
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.error('MIXMARK1 b reason');
process.exit(1);
`,
      'd.test.mjs': String.raw`import {test} from 'node:test';
console.error('MIXMARK2 printed by d at load');
test('d1', () => {});
test('d2', async () => { await new Promise((r) => setTimeout(r, 200)); process.exit(4); });
`,
      'z/sub/e.test.mjs': String.raw`import {test} from 'node:test';
console.error('MIXMARK3 nested reason');
throw new Error('MIXMARK4 nested boom');
`,
    },
    ['MIXMARK1', 'MIXMARK2', 'MIXMARK3', 'MIXMARK4'],
  ],
  'a crashed file that prints blank lines and no last newline': [
    {
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.error('BLMARK1 first');
console.error('');
console.error('   ');
console.error('BLMARK2 after blank');
process.stdout.write('BLMARK3 no newline at end');
process.exit(1);
`,
    },
    ['BLMARK1', 'BLMARK2', 'BLMARK3'],
  ],
  'a file killed by a signal': [
    {
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.error('SIGMARK1 about to be killed');
test('t', () => { process.kill(process.pid, 'SIGKILL'); });
`,
    },
    ['SIGMARK1'],
  ],
  'a file whose reason comes before its own passing test': [
    {
      'q.test.mjs': String.raw`import {test} from 'node:test';
console.error('OWNMARK1 db unreachable at 10.0.0.5, retrying in tests');
test('t1', () => {});
test('t2', async () => { await new Promise((r) => setTimeout(r, 200)); console.error('OWNMARK2 giving up'); process.exit(1); });
`,
    },
    ['OWNMARK1', 'OWNMARK2'],
  ],
  'six crashed files': [
    Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`c${n}.test.mjs`, `import {test} from 'node:test';\nconsole.error('SEVMARK${n} reason of file ${n}');\nprocess.exit(${n});\n`])),
    ['SEVMARK1', 'SEVMARK2', 'SEVMARK3', 'SEVMARK4', 'SEVMARK5', 'SEVMARK6'],
  ],
  'a crashed file with many lines after three failing tests': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
for (const n of [1,2,3]) test('f'+n, () => { throw new Error('f'+n); });
`,
      'b.test.mjs': String.raw`import {test} from 'node:test';
for (let i=0;i<5;i++) console.error('setup step ' + i);
console.error('HID2MARK1 the reason');
process.exit(1);
`,
    },
    ['HID2MARK1'],
  ],
  'a file that hangs, stopped by --test-timeout': [
    {
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.error('HANGMARK1 before hang');
setInterval(() => {}, 1000);
test('t', () => {});
`,
    },
    ['HANGMARK1'],
    ['--test-timeout=2000'],
  ],
  'a test that times out in a file that then hangs': [
    {
      't.test.mjs': String.raw`import {test} from 'node:test';
console.error('TO2MARK1 printed at load');
test('slow', {timeout: 300}, async () => { await new Promise((r) => setTimeout(r, 2000)); });
test('fast', () => {});
`,
    },
    ['TO2MARK1'],
    ['--test-timeout=2000'],
  ],
  'a failing test whose diagnostics look like a subtest header, then a crash': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
test('f', (t) => { t.diagnostic('Subtest: DGMARK1 looks like a header'); t.diagnostic('DGMARK2 after it'); throw new Error('DGMARK3 f fails'); });
`,
      'b.test.mjs': String.raw`import {test} from 'node:test';
console.error('DGMARK4 reason');
process.exit(1);
`,
    },
    ['DGMARK1', 'DGMARK2', 'DGMARK3', 'DGMARK4'],
  ],
};

// Review round 8: a "Subtest: X" line that a file prints between a parent's
// subtests, and a failing test whose console.log line Node prints after the
// failing test before it.
const R8 = {
  'a file that prints a Subtest line between a parent\'s subtests, then a file that exits': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test('parent', async (t) => {
  await t.test('child1', async () => { await wait(200); });
  await wait(200);
  console.log('Subtest: FAKEMARK1');
  await t.test('child2', async () => { await wait(200); throw new Error('FAKEMARK2 child2 fails'); });
});
`,
      'b.test.mjs': String.raw`import {test} from 'node:test';
test('zz', () => {});
setTimeout(() => { console.error('FAKEMARK3 reason'); process.exit(9); }, 1500);
`,
    },
    ['FAKEMARK1', 'FAKEMARK2', 'FAKEMARK3'],
  ],
  'a failing test, then a failing test that logs, then a file that exits': [
    {
      'a.test.mjs': String.raw`import {test} from 'node:test';
test('f1 in a', () => { throw new Error('LOGMARK1 a fails'); });
`,
      'b.test.mjs': String.raw`import {test} from 'node:test';
test('f2 in b', () => { console.log('LOGMARK2 logged by f2'); throw new Error('LOGMARK3 b fails'); });
`,
      'c.test.mjs': String.raw`import {test} from 'node:test';
console.error('LOGMARK4 reason');
process.exit(2);
`,
    },
    ['LOGMARK1', 'LOGMARK2', 'LOGMARK3', 'LOGMARK4'],
  ],
};

function reviewed() {
  const cases = [];
  for (const [name, [files, markers, args = []]] of Object.entries(R8)) cases.push({id: `review round 8: ${name}`, files, markers, args});
  for (const [name, [files, markers, args = []]] of Object.entries(R7)) cases.push({id: `review round 7: ${name}`, files, markers, args});
  for (const [name, [q, markers]] of Object.entries(R6)) cases.push({id: `review round 6: ${name}`, files: {'a-pass.test.mjs': R6_P, [`${name}.test.mjs`]: q}, markers});
  for (const [name, [q, markers]] of Object.entries(R5)) cases.push({id: `review round 5: ${name}`, files: {'a-p.test.mjs': R5_P, 'b-q.test.mjs': q}, markers});
  for (const [name, [files, markers]] of Object.entries(R4)) cases.push({id: `review round 4: ${name}`, files, markers});
  return cases;
}

// Runs one case's files with node --test and returns its TAP and stderr,
// with the case's folder written as /corpus: as a path, a file URL, its real
// path (macOS puts the temp folder behind a link) and with each backslash
// doubled (Windows paths inside a quoted string). A run that takes over 60
// seconds is stopped and stops the build.
function run(dir, args) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...args], {cwd: dir, stdio: ['ignore', 'pipe', 'pipe']});
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`${dir}: node --test ran past 60 seconds`));
    }, 60000);
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (s) => (out += s));
    child.stderr.setEncoding('utf8').on('data', (s) => (err += s));
    child.on('error', (e) => {
      clearTimeout(timer);
      fail(e);
    });
    const real = realpathSync.native(dir);
    const slash = String.fromCharCode(92);
    const forms = [...new Set([pathToFileURL(real).href, pathToFileURL(dir).href, real, dir])].flatMap((p) => [p, p.split(slash).join(slash + slash)]);
    const clean = (s) => forms.reduce((t, p) => t.split(p).join(p.startsWith('file:') ? 'file:///corpus' : '/corpus'), s);
    child.on('close', () => {
      clearTimeout(timer);
      done({tap: clean(out), stderr: clean(err)});
    });
  });
}

// Why a run of case `c` can't be in the corpus, or '' when it can: it must
// have a result, show the before-part and the way its file ends that its id
// names, hold a crashed or timed-out file, time out when it was run to, and
// not name the folder it ran in.
function refused(c, mode, tap, stderr, folders) {
  if (!tap.includes('# pass ')) return 'no "# pass N" line in its TAP';
  if (c.before && !SHOWS[c.before](tap)) return "its TAP doesn't show what comes before the crash";
  const shape = Object.keys(SHAPE_SHOWS).find((k) => c.id.startsWith(`a file that ${k} after it logs `));
  if (shape && !SHAPE_SHOWS[shape](tap)) return "its TAP doesn't show how the file ends";
  const printer = Object.keys(PRINTERS).find((k) => c.id.startsWith(`${k}, `));
  if (printer && !PRINTERS[printer][1](tap)) return "its TAP doesn't show the test that prints";
  const lookalike = Object.keys(LOOKALIKES).find((k) => c.id.startsWith(`${k}, `));
  if (lookalike && !LOOKALIKES[lookalike][1](tap, c.markers)) return "its TAP doesn't show the lines that look like Node's";
  if (!/^ {2}exitCode: /m.test(tap) && !/^ {2}failureType: 'testTimeoutFailure'$/m.test(tap)) return 'no file crashed or timed out';
  if (c.args?.length && !/^ {2}failureType: 'testTimeoutFailure'$/m.test(tap)) return 'it was run to time out, and nothing did';
  if (folders.some((p) => tap.includes(p) || stderr.includes(p))) return 'its output still names the case folder';
  return '';
}

// Two runs are the same when their TAP and stderr are, apart from the times
// Node measured.
const untimed = (s) => s.replace(/^( *)duration_ms: \S+$/gm, '$1duration_ms: ?').replace(/^# duration_ms \S+$/gm, '# duration_ms ?');
const same = (a, b) => untimed(a.tap) === untimed(b.tap) && untimed(a.stderr) === untimed(b.stderr);
const caseOf = (id) => id.replace(/, build \d+$/, '');

// Every saved run, kept as it was saved, then each new run that differs from
// every saved run of its case, added after them. `also` holds runs from an
// earlier corpus (--keep), added the same way. A run is a run of a case the
// build has when its files, markers and arguments are the case's; a field an
// earlier corpus didn't record (args and before, before review round 7) is
// the case's own. Any other run, of a case whose files changed or that is no
// longer built, is kept too, as an earlier version of that case: its id ends
// ", earlier version N", one N for each different set of files, markers,
// arguments and before-part, it keeps its own, a field it didn't record is
// null or empty, and `why` says why it isn't a run of the case now. A saved
// earlier version keeps its id and its N, and a new set gets the next N after
// every N its case has, so no two sets share one. A run from `also` goes with
// the saved version whose set is its own, whatever its id there says.
// Nothing is dropped: `kept` lists each run from `also` that was the same as
// one already there.
export function merge(saved, runs, also = [], kept = []) {
  const want = new Map(runs.map((r) => [r.id, r]));
  const fits = (s, r) => ['files', 'markers', 'args', 'before'].every((k) => !(k in s) || JSON.stringify(s[k] ?? null) === JSON.stringify(r[k] ?? null));
  const own = (x) => JSON.stringify(['files', 'markers', 'args', 'before'].map((k) => x[k] ?? null));
  const VERSION = /^(.*), earlier version (\d+)$/;
  // Runs by case, in the order their cases come: each case's runs, then its
  // earlier versions.
  const byCase = new Map(runs.map((r) => [r.id, []]));
  const order = [...byCase.keys()];
  // The id of each earlier version, by its case and its set, and the highest
  // N each case has. Every saved one is known before any run is placed.
  const earlier = new Map();
  const top = new Map();
  for (const s of saved) {
    const v = VERSION.exec(caseOf(s.id));
    if (!v) continue;
    const key = `${v[1]}\0${own(s)}`;
    if (!earlier.has(key)) earlier.set(key, v[0]);
    top.set(v[1], Math.max(top.get(v[1]) ?? 0, Number(v[2])));
  }
  const list = (id) => {
    if (!byCase.has(id)) {
      byCase.set(id, []);
      order.push(id);
    }
    return byCase.get(id);
  };
  const place = (s, from) => {
    const v = VERSION.exec(caseOf(s.id));
    if (v && from === 'saved') return add(v[0], s, s, from);
    const base = v ? v[1] : caseOf(s.id);
    const r = want.get(base);
    if (r && fits(s, r)) return add(r.id, s, {...s, before: r.before, args: r.args}, from);
    const record = {...s, args: s.args ?? [], before: s.before ?? null};
    const key = `${base}\0${own(record)}`;
    let id = earlier.get(key);
    if (!id) {
      const n = (top.get(base) ?? 0) + 1;
      top.set(base, n);
      id = `${base}, earlier version ${n}`;
      earlier.set(key, id);
    }
    const why = r ? "the case's files, markers or arguments changed" : 'the case is no longer built';
    return add(id, s, {...record, why}, from);
  };
  // A saved run keeps its id, unless its case changed.
  const add = (id, s, record, from) => {
    const runsOf = list(id);
    if (from === 'also' && runsOf.some((k) => same(k, s))) {
      kept.push(s.id);
      return;
    }
    const {id: was, ...fields} = record;
    const keepId = from === 'saved' && caseOf(was) === id;
    runsOf.push({id: keepId ? was : runsOf.length ? `${id}, build ${runsOf.length + 1}` : id, ...fields});
  };
  for (const s of saved) place(s, 'saved');
  for (const a of also) place(a, 'also');
  for (const r of runs) {
    const runsOf = byCase.get(r.id);
    if (!runsOf.some((k) => same(k, r))) runsOf.push({...r, id: runsOf.length ? `${r.id}, build ${runsOf.length + 1}` : r.id});
  }
  return order.flatMap((id) => byCase.get(id));
}

// What is wrong with corpus `cases` built from `saved`: a saved run it lacks
// (its TAP, stderr and files), two runs with one id, or one case or earlier
// version whose runs differ in files, markers, arguments or before-part.
// The build writes nothing while this finds anything.
export function problems(saved, cases) {
  const out = [];
  const own = (x) => JSON.stringify(['files', 'markers', 'args', 'before'].map((k) => x[k] ?? null));
  for (const s of saved) if (!cases.some((c) => c.tap === s.tap && c.stderr === s.stderr && JSON.stringify(c.files) === JSON.stringify(s.files))) out.push(`a saved run is lost: ${s.id}`);
  const seen = new Set();
  for (const c of cases) {
    if (seen.has(c.id)) out.push(`two runs have the id ${c.id}`);
    seen.add(c.id);
  }
  const sets = new Map();
  for (const c of cases) {
    const id = caseOf(c.id);
    if (!sets.has(id)) sets.set(id, own(c));
    else if (sets.get(id) !== own(c)) out.push(`the runs of ${id} differ in files, markers, arguments or before-part`);
  }
  return [...new Set(out)];
}

async function build(keep) {
  const base = mkdtempSync(join(tmpdir(), 'crash-corpus-'));
  try {
    const all = [...reviewed(), ...generated()];
    const ids = new Set(all.map((c) => c.id));
    if (ids.size !== all.length) throw new Error('two cases share an id');
    const saved = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {node: process.version, cases: []};
    const earlier = keep ? JSON.parse(readFileSync(keep, 'utf8')) : {node: process.version, cases: []};
    for (const f of [saved, earlier]) if (f.node !== process.version) throw new Error(`a corpus from Node ${f.node} can't be added to by Node ${process.version}`);
    const out = [];
    let next = 0;
    const worker = async () => {
      while (next < all.length) {
        const k = next++;
        const c = all[k];
        for (const [mode, args] of [['default', []], ['one at a time', ['--test-concurrency=1']]]) {
          const dir = join(base, `case-${k}-${mode === 'default' ? 'd' : 's'}`);
          mkdirSync(dir);
          for (const [file, text] of Object.entries(c.files)) {
            mkdirSync(dirname(join(dir, file)), {recursive: true});
            writeFileSync(join(dir, file), text);
          }
          const {tap, stderr} = await run(dir, [...(c.args ?? []), ...args]);
          const why = refused(c, mode, tap, stderr, [base, realpathSync.native(base)]);
          if (why) throw new Error(`${c.id}, ${mode}: ${why}`);
          // Where Node put each marker: in the TAP, only in the runner's
          // stderr, or nowhere (Node didn't print it).
          const where = Object.fromEntries(c.markers.map((m) => [m, tap.includes(m) ? 'tap' : stderr.includes(m) ? 'stderr' : 'nowhere']));
          out[k * 2 + (mode === 'default' ? 0 : 1)] = {id: `${c.id}, run ${mode}`, before: c.before ?? null, args: c.args ?? [], markers: c.markers, where, files: c.files, tap, stderr};
        }
      }
    };
    await Promise.all(Array.from({length: 6}, worker));
    const same = [];
    const cases = merge(saved.cases, out, earlier.cases, same);
    if (keep) console.log(`${earlier.cases.length - same.length} of ${earlier.cases.length} runs added from ${keep}; the rest were already there`);
    const wrong = problems(saved.cases, cases);
    if (wrong.length) throw new Error(`${wrong.length} problems, nothing was written:\n${wrong.join('\n')}`);
    const added = cases.length - saved.cases.length;
    // The file is plain ASCII: a character past it, such as a no-break space,
    // is written as a JSON escape, which JSON.parse reads back the same.
    // JSON.stringify escapes every character below a space inside a string,
    // so the only one left in its text is the newline between lines, and
    // the class leaves out the newline and space to DEL.
    const json = JSON.stringify({node: process.version, note: 'Written by dev/crash-corpus.mjs. The case folder is written as /corpus.', cases}, null, 1);
    writeFileSync(OUT, `${json.replace(/[^\n -\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`);
    console.log(`${cases.length} runs (${added} added) of ${out.length} cases from ${all.length} file sets, Node ${process.version}: ${OUT}`);
  } finally {
    rmSync(base, {recursive: true, force: true});
  }
}

// The lines of `a` and `b` in order, each marked "  " (in both), "- " (only
// in `a`) or "+ " (only in `b`), from their longest common run of lines. Past
// four million pairs of lines it prints both reports whole instead.
function lineDiff(a, b) {
  const n = a.length;
  const m = b.length;
  if (n * m > 4e6) return [...a.map((l) => `- ${l}`), ...b.map((l) => `+ ${l}`)];
  const len = Array.from({length: n + 1}, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (j < m && (i === n || len[i][j + 1] >= len[i + 1][j])) out.push(`+ ${b[j++]}`);
    else out.push(`- ${a[i++]}`);
  }
  return out;
}

async function diff(oldPath, newPath) {
  const load = async (p) => (await import(pathToFileURL(resolve(p)).href)).tapRecord;
  const before = await load(oldPath);
  const after = await load(newPath ?? join(ROOT, 'dev', 'tap.mjs'));
  const {cases} = JSON.parse(readFileSync(OUT, 'utf8'));
  let changed = 0;
  for (const c of cases) {
    const a = before(c.tap, 1, c.stderr).lines;
    const b = after(c.tap, 1, c.stderr).lines;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    changed++;
    const shows = (lines) => c.markers.filter((m) => lines.some((l) => l.includes(m))).length;
    console.log(`== ${c.id}: markers shown ${shows(a)} of ${c.markers.length} before, ${shows(b)} after`);
    for (const l of lineDiff(a, b)) if (!l.startsWith(' ')) console.log(l);
  }
  console.log(`${changed} of ${cases.length} cases changed`);
}

// Run as a script, not imported (tests/crash-corpus.test.mjs imports it for
// merge). import.meta.main says the same, but only in newer Node versions.
const asScript = Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (!asScript) {
  // Imported: nothing runs.
} else if (process.argv[2] === '--diff') await diff(process.argv[3], process.argv[4]);
else if (process.argv[2] === '--keep' && process.argv[3]) await build(process.argv[3]);
else if (process.argv.length > 2) throw new Error(`unknown arguments: ${process.argv.slice(2).join(' ')}`);
else await build();
