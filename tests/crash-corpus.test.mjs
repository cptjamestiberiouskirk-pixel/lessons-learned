// The release check's report on real crashes: tests/crash-corpus.json holds
// the TAP that Node 22.23.5 printed for 1,102 runs in which a test file
// crashed, built by dev/crash-corpus.mjs. Each case names its markers, text
// from its reason chosen before the run. Every marker that Node printed must
// be in the report. TAP_SCRIPT=<path> runs these against another copy of
// dev/tap.mjs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const MODULE = process.env.TAP_SCRIPT ? pathToFileURL(resolve(process.env.TAP_SCRIPT)).href : new URL('../dev/tap.mjs', import.meta.url).href;
const {readTap, tapRecord, printable} = await import(MODULE);
const corpus = JSON.parse(readFileSync(new URL('crash-corpus.json', import.meta.url), 'utf8'));
const {cases} = corpus;

// Where each marker is, worked out again from the saved output, so a wrong
// "where" in the file can't hide a marker.
const where = (c, m) => (c.tap.includes(m) ? 'tap' : c.stderr.includes(m) ? 'stderr' : 'nowhere');

test('the corpus holds every case it was built with, each a real crash', () => {
  assert.equal(corpus.node, 'v22.23.5');
  assert.doesNotMatch(readFileSync(new URL('crash-corpus.json', import.meta.url), 'utf8'), /[^\x00-\x7f]/, 'the corpus file is plain ASCII');
  assert.equal(cases.length, 1102);
  assert.equal(cases.reduce((n, c) => n + c.markers.length, 0), 1594);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const notCrashed = cases.filter((c) => !readTap(c.tap).failing.some((t) => t.file)).map((c) => c.id);
  assert.deepEqual(notCrashed, []);
  const wrong = cases.flatMap((c) => c.markers.filter((m) => c.where[m] !== where(c, m)).map((m) => `${c.id}: ${m}`));
  assert.deepEqual(wrong, []);
});

test('every marker Node printed is in the report', () => {
  const missing = [];
  let shown = 0;
  for (const c of cases) {
    const lines = tapRecord(c.tap, 1).lines;
    for (const m of c.markers.filter((m) => where(c, m) === 'tap')) {
      if (lines.some((l) => l.includes(m))) shown++;
      else missing.push(`${c.id}: ${m}`);
    }
  }
  assert.deepEqual(missing, []);
  assert.equal(shown, 1492);
});

// What the report should show for a crashed file, worked out here from the
// raw TAP rather than with readTap: the top-level "#" lines since the last
// crashed file, split into runs by the top-level entries ("ok N", "not ok N")
// between them. The last run that has lines is shown whole, and the lines
// before it are counted.
function expected(tap) {
  const out = [];
  let runs = [[]];
  const lines = tap.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('# ') && !l.startsWith('# Subtest: ')) runs[runs.length - 1].push(l.slice(2).replace(/\\([\\#])/g, '$1'));
    if (!/^(not )?ok \d+ - /.test(l)) continue;
    let crashed = false;
    for (let j = i + 2; j < lines.length && lines[j] !== '  ...'; j++) if (lines[j].startsWith('  exitCode: ')) crashed = true;
    if (!crashed) {
      runs.push([]);
      continue;
    }
    const k = runs.findLastIndex((r) => r.length);
    const before = runs.slice(0, Math.max(k, 0)).reduce((n, r) => n + r.length, 0);
    out.push([...(before ? [`  # (${before} earlier lines)`] : []), ...(k < 0 ? [] : runs[k]).map((d) => `  # ${printable(d, Infinity)}`)]);
    runs = [[]];
  }
  return out;
}

test('a crashed file\'s report is the last run of lines before its entry, whole, with the lines before it counted', () => {
  const wrong = [];
  for (const c of cases) {
    const lines = tapRecord(c.tap, 1).lines;
    for (const want of expected(c.tap)) {
      // It starts right after the file's error line and nothing follows it.
      const at = lines.findIndex((l, i) => l.startsWith('  error: ') && !(lines[i + 1] ?? '').startsWith('  error: ') && want.every((w, k) => lines[i + 1 + k] === w) && !(lines[i + 1 + want.length] ?? '').startsWith('  # '));
      if (at < 0) wrong.push(c.id);
    }
  }
  assert.deepEqual(wrong, []);
});

// The report reads the TAP on stdout. A marker only in the runner's stderr
// would be missing from it, so none may be there.
test('no marker is only in the runner\'s stderr', () => {
  const only = cases.flatMap((c) => c.markers.filter((m) => where(c, m) === 'stderr').map((m) => `${c.id}: ${m}`));
  assert.deepEqual(only, []);
});

// Node 22.23.5 drops part of some reasons before the report sees them. When
// an error reaches the test runner after a test has run in the file, Node
// prints only its first line ('... created the error "Error: ..."'), so an
// Error's cause, an AggregateError's errors and a thrown object are lost.
// When a rejected promise's reason is a plain object, Node prints only
// "#<Object>". Each lost marker must be one of these, so a marker lost any
// other way fails here.
test('every marker Node didn\'t print is lost the way Node 22.23.5 loses it', () => {
  const AFTER = 'generated asynchronous activity after the test ended';
  const OBJECT = 'The promise rejected with the reason "\\#<Object>"';
  const lost = cases.flatMap((c) => c.markers.filter((m) => where(c, m) === 'nowhere').map((m) => ({c, m})));
  const unexplained = lost.filter(({c}) => !c.tap.includes(AFTER) && !c.tap.includes(OBJECT)).map(({c, m}) => `${c.id}: ${m}`);
  assert.deepEqual(unexplained, []);
  const kinds = new Set(lost.map(({c}) => c.id.match(/(an Error with a cause|an AggregateError|a multi-line object)/)?.[1]));
  assert.deepEqual([...kinds].sort(), ['a multi-line object', 'an AggregateError', 'an Error with a cause']);
  assert.equal(lost.length, 102);
});
