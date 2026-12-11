// Builds tests/crash-corpus.json, the real TAP that `node --test` prints when
// a test file crashes, for tests/crash-corpus.test.mjs. Each case is a small
// set of test files run through Node, at the default concurrency and with
// --test-concurrency=1. Each case names its markers: text from its reason,
// chosen before the run, that the release check's report must show. A
// generated case puts a marker made for it in its reason; a case kept from a
// review names text from its reason by hand. TAP doesn't say which file
// printed a line, so how the report finds a file's lines can't be judged from
// the code alone: only real output shows it.
//
//   node dev/crash-corpus.mjs            runs every case and writes the corpus
//   node dev/crash-corpus.mjs --diff <old tap.mjs> [<new tap.mjs>]
//                                        prints each case whose report differs
//
// Paths in the TAP are made the same on every run: the case's folder is
// written as /corpus. Nothing else in the TAP is changed. A case is never
// removed: a new review adds its cases to REVIEWED.

import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'tests', 'crash-corpus.json');
const NBSP = String.fromCharCode(160);
const HEAD = "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n";

// A passing file that prints an error with its stack after its test ended:
// its lines come in the TAP after its entry, before the next file's.
const LATE = "import {test} from 'node:test';\ntest('p1', () => { setTimeout(() => console.error(new Error('late error from p')), 30); });\n";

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
};

// What comes before the crash: nothing, an earlier file's late output, a
// passing test of the file's own, or a burst of lines from the file itself.
const BEFORE = {
  alone: (q) => ({'b-q.test.mjs': q}),
  'after late output': (q) => ({'a-p.test.mjs': LATE, 'b-q.test.mjs': q}),
  'after its own passing test': (q) => ({'b-q.test.mjs': q.replace(HEAD, `${HEAD}test('q0', () => {});\n`)}),
  'after a burst of lines': (q) => ({'b-q.test.mjs': q.replace(HEAD, `${HEAD}for (let i = 0; i < 120; i++) console.log('progress line ' + i);\n`)}),
};

// A marker is MARK, the case's number, a dash, the part's number and Z, so
// that no marker is part of another.
function generated() {
  const cases = [];
  let n = 0;
  const add = (about, source) => {
    for (const [before, files] of Object.entries(BEFORE)) {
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
      if (before !== 'alone' && before !== 'after late output' && set['b-q.test.mjs'] === q) throw new Error(`${about}, ${before}: the source did not change`);
      cases.push({id: `${about}, ${before}`, files: set, markers});
    }
  };
  for (const [how, source] of Object.entries(THROWS)) {
    for (const [what, x] of Object.entries(THROWN)) add(`a file that ${how} ${what}`, (m) => source(x(m)));
  }
  for (const [how, source] of Object.entries(EXITS)) {
    for (const [what, log] of Object.entries(LOGGED)) add(`a file that ${how} after it logs ${what}`, (m) => source(log(m)));
  }
  add('a file with a syntax error', (m) => `${HEAD}const = ; // ${m(1)}\n`);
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

function reviewed() {
  const cases = [];
  for (const [name, [q, markers]] of Object.entries(R6)) cases.push({id: `review round 6: ${name}`, files: {'a-pass.test.mjs': R6_P, [`${name}.test.mjs`]: q}, markers});
  for (const [name, [q, markers]] of Object.entries(R5)) cases.push({id: `review round 5: ${name}`, files: {'a-p.test.mjs': R5_P, 'b-q.test.mjs': q}, markers});
  for (const [name, [files, markers]] of Object.entries(R4)) cases.push({id: `review round 4: ${name}`, files, markers});
  return cases;
}

// Runs one case's files with node --test and returns its TAP, with the
// case's folder written as /corpus.
function run(dir, args) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...args], {cwd: dir, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (s) => (out += s));
    child.stderr.setEncoding('utf8').on('data', (s) => (err += s));
    child.on('error', fail);
    const clean = (s) => s.split(pathToFileURL(dir).href).join('file:///corpus').split(dir).join('/corpus');
    child.on('close', () => done({tap: clean(out), stderr: clean(err)}));
  });
}

async function build() {
  const base = mkdtempSync(join(tmpdir(), 'crash-corpus-'));
  const all = [...reviewed(), ...generated()];
  const ids = new Set(all.map((c) => c.id));
  if (ids.size !== all.length) throw new Error('two cases share an id');
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < all.length) {
      const k = next++;
      const c = all[k];
      for (const [mode, args] of [['default', []], ['one at a time', ['--test-concurrency=1']]]) {
        const dir = join(base, `case-${k}-${mode === 'default' ? 'd' : 's'}`);
        mkdirSync(dir);
        for (const [file, text] of Object.entries(c.files)) writeFileSync(join(dir, file), text);
        const {tap, stderr} = await run(dir, args);
        if (!tap.includes('# pass ')) throw new Error(`${c.id}, ${mode}: no "# pass N" line in its TAP`);
        // Where Node put each marker: in the TAP, only in the runner's
        // stderr, or nowhere (Node didn't print it).
        const where = Object.fromEntries(c.markers.map((m) => [m, tap.includes(m) ? 'tap' : stderr.includes(m) ? 'stderr' : 'nowhere']));
        out[k * 2 + (mode === 'default' ? 0 : 1)] = {id: `${c.id}, run ${mode}`, markers: c.markers, where, files: c.files, tap, stderr};
      }
    }
  };
  await Promise.all(Array.from({length: 6}, worker));
  rmSync(base, {recursive: true, force: true});
  // The file is plain ASCII: a character past it, such as a no-break space,
  // is written as a JSON escape, which JSON.parse reads back the same.
  const json = JSON.stringify({node: process.version, note: 'Written by dev/crash-corpus.mjs. The case folder is written as /corpus.', cases: out}, null, 1);
  writeFileSync(OUT, `${json.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`);
  console.log(`${out.length} cases from ${all.length} file sets, Node ${process.version}: ${OUT}`);
}

async function diff(oldPath, newPath) {
  const load = async (p) => (await import(pathToFileURL(resolve(p)).href)).tapRecord;
  const before = await load(oldPath);
  const after = await load(newPath ?? join(ROOT, 'dev', 'tap.mjs'));
  const {cases} = JSON.parse(readFileSync(OUT, 'utf8'));
  let changed = 0;
  for (const c of cases) {
    const a = before(c.tap, 1).lines;
    const b = after(c.tap, 1).lines;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    changed++;
    const shows = (lines) => c.markers.filter((m) => lines.some((l) => l.includes(m))).length;
    console.log(`== ${c.id}: markers shown ${shows(a)} of ${c.markers.length} before, ${shows(b)} after`);
    for (const l of a.filter((l) => !b.includes(l))) console.log(`- ${l}`);
    for (const l of b.filter((l) => !a.includes(l))) console.log(`+ ${l}`);
  }
  console.log(`${changed} of ${cases.length} cases changed`);
}

if (process.argv[2] === '--diff') await diff(process.argv[3], process.argv[4]);
else await build();
