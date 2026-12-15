// The release check's report on real crashes: tests/crash-corpus.json holds
// the TAP that Node 22.23.5 printed for 2,607 runs in which a test file
// crashed or was stopped by --test-timeout, built by dev/crash-corpus.mjs:
// 2,351 runs of the 1,964 cases it builds now, and 256 runs of earlier
// versions of its cases. Each case names its markers, text from its reason
// chosen before the run. Every marker that Node printed must be in the
// report, and the whole report must be what the raw TAP says it should be. A
// saved run is never removed. TAP_SCRIPT=<path> runs these against another
// copy of dev/tap.mjs.
//
// What the report should hold is worked out here from the raw TAP, with
// none of dev/tap.mjs's code, so a mistake there can't also be made here.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL as toURL} from 'node:url';
import {spawnSync} from 'node:child_process';

const MODULE = process.env.TAP_SCRIPT ? toURL(resolve(process.env.TAP_SCRIPT)).href : new URL('../dev/tap.mjs', import.meta.url).href;
const {readTap, tapRecord} = await import(MODULE);
const corpus = JSON.parse(readFileSync(new URL('crash-corpus.json', import.meta.url), 'utf8'));
const {cases} = corpus;
const BS = String.fromCharCode(92);
const BUILD = /, build \d+$/;
const EARLIER = /, earlier version \d+/;
// The runs of the cases built now, and the runs of earlier versions.
const current = cases.filter((c) => !EARLIER.test(c.id));
const earlier = cases.filter((c) => EARLIER.test(c.id));

// Where each marker is, worked out again from the saved output, so a wrong
// "where" in the file can't hide a marker.
const where = (c, m) => (c.tap.includes(m) ? 'tap' : c.stderr.includes(m) ? 'stderr' : 'nowhere');

// TAP writes a backslash or "#" in a name or a "#" line with a backslash
// before it. This undoes that.
function untap(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === BS && (s[i + 1] === BS || s[i + 1] === '#')) out += s[++i];
    else out += s[i];
  }
  return out;
}

// A line as the report must show it: each control, format, line or
// paragraph separator character and each lone surrogate written as an
// escape, \uXXXX, or \u{XXXXX} past U+FFFF.
function shown(text) {
  return Array.from(String(text), (c) => {
    const n = c.codePointAt(0);
    if (!/^[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]$/u.test(c) && !(n >= 0xd800 && n <= 0xdfff)) return c;
    return n > 0xffff ? `${BS}u{${n.toString(16)}}` : `${BS}u${n.toString(16).padStart(4, '0')}`;
  }).join('');
}

// What the report should show, worked out from the raw TAP. For each failing
// entry, in order: its name, whether it is a file, its error lines, its other
// YAML lines and its "#" lines, whole. Then every other "#" line, and then
// the runner's stderr.
//
// A "# Subtest: X" line at some indent is Node's header, not a printed line,
// only when the next entry at that indent, before any entry nearer the left,
// is the entry for that same X, and no line the same as it comes before that
// entry: a file's own "Subtest: X" line can come between a parent's subtests,
// whose entry comes later, and a printed "Subtest: X" or a test's
// t.diagnostic("Subtest: X") can come before Node's header for X. A top-level entry is
// a crashed file when its YAML has an exitCode field. It is a timed-out file
// when its failureType is testTimeoutFailure and its location is line 1,
// column 1 of the file the entry is named for. A crashed or timed-out file's
// "#" lines are every top-level "#" line since the last such file. A failing
// test's are the "#" lines at its own indent right after its YAML, up to the
// next header or entry; a top-level test's also count as since the last
// file. A parent that failed only because a subtest did is not shown, and
// its lines are left as they are. A failing todo test is read like a
// failing test, and shown apart, after the failing tests, under its own
// heading, as Node doesn't count it as a failure. A failing test
// inside another is named for the tests around it, which Node prints after
// it: the next entry at each indent above its own.
//
// An entry's error is its first error field: a block (|-) is its lines, one
// for each line indented under it; a one-line error must be one in single
// quotes with no quote or backslash in it, which is every one in the corpus,
// and any other stops the oracle, as it isn't written to read one. Its other
// YAML lines are every other line of its YAML block, as Node printed them,
// less the entry's indent.
//
// A "#" line no failing entry is shown with is shown once after them all,
// with its indent, unless it is a header or one of Node's counts or its
// "# duration_ms" after the run's top-level plan.
function parse(tap, stderr = '') {
  const entries = [];
  const todos = [];
  const shownAt = new Set();
  let since = [];
  const lines = split(tap);
  const DIRECTIVE = / # (?:TODO|SKIP)(?: .*)?$/;
  const isHeader = (i) => {
    const h = /^((?: {4})*)# Subtest: (.*)$/.exec(lines[i]);
    if (!h) return false;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j] === lines[i]) return false;
      const e = /^((?: {4})*)(?:not )?ok \d+ - (.*)$/.exec(lines[j]);
      if (!e || e[1].length > h[1].length) continue;
      return e[1].length === h[1].length && e[2].replace(DIRECTIVE, '') === h[2];
    }
    return false;
  };
  const nested = (i, indent) => {
    const name = [];
    let want = indent - 4;
    for (let j = i + 1; j < lines.length && want >= 0; j++) {
      const e = /^( *)(?:not )?ok \d+ - (.*)$/.exec(lines[j]);
      if (e && e[1].length === want) {
        name.unshift(untap(e[2].replace(DIRECTIVE, '')));
        want -= 4;
      }
    }
    return name;
  };
  // The YAML block of the entry at line i: its error lines, its other lines,
  // and the index of the line after the block.
  const block = (i, pad) => {
    const raw = [];
    let j = i + 2;
    if (lines[i + 1] === `${pad}  ---`) for (; j < lines.length && lines[j] !== `${pad}  ...`; j++) raw.push(lines[j]);
    else j = i;
    const e = raw.findIndex((y) => y.startsWith(`${pad}  error: `));
    let error = [];
    let n = 0;
    if (e >= 0) {
      const v = raw[e].slice(`${pad}  error: `.length);
      n = 1;
      if (v === '|-') {
        while (e + n < raw.length && raw[e + n].startsWith(`${pad}    `)) n++;
        error = raw.slice(e + 1, e + n).map((y) => y.slice(pad.length + 4));
      } else if (/^'[^'\\]*'$/.test(v)) error = [v.slice(1, -1)];
      else throw new Error(`the oracle doesn't read this error: ${v}`);
    }
    const other = [...raw.slice(0, Math.max(e, 0)), ...(e >= 0 ? raw.slice(e + n) : raw)].map((y) => y.slice(pad.length + 2));
    return {raw, error, other, end: lines[i + 1] === `${pad}  ---` ? j + 1 : i + 1};
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const inside = /^((?: {4})+)not ok \d+ - (.*)$/.exec(l);
    if (inside) {
      const pad = inside[1];
      const {raw, error, other, end} = block(i, pad);
      if (raw.includes(`${pad}  failureType: 'subtestsFailed'`)) continue;
      const own = [];
      for (let j = end; j < lines.length && lines[j].startsWith(`${pad}# `) && !isHeader(j); j++) {
        own.push(untap(lines[j].slice(pad.length + 2)));
        shownAt.add(j);
      }
      (/ # TODO( .*)?$/.test(inside[2]) ? todos : entries).push({name: [...nested(i, pad.length), untap(inside[2])].join(' > '), file: false, error, yaml: other, lines: own});
      continue;
    }
    if (isHeader(i)) continue;
    if (l.startsWith('# ')) since.push([i, untap(l.slice(2))]);
    const entry = /^not ok \d+ - (.*)$/.exec(l);
    if (!entry) continue;
    const name = untap(entry[1]);
    const {raw, error, other, end} = block(i, '');
    const crashed = raw.some((y) => y.startsWith('  exitCode: '));
    const at = raw.find((y) => y.startsWith('  location: '))?.slice('  location: '.length) ?? '';
    const path = at.slice(1, -1).split(BS + BS).join(BS);
    const timedOut = raw.includes("  failureType: 'testTimeoutFailure'") && path.endsWith(':1:1') && [`/${name}:1:1`, `${BS}${name}:1:1`].some((e) => path.endsWith(e) || path === `${name}:1:1`);
    if (!crashed && !timedOut) {
      if (raw.includes("  failureType: 'subtestsFailed'")) continue;
      const own = [];
      for (let j = end; j < lines.length && lines[j].startsWith('# ') && !isHeader(j); j++) {
        own.push(untap(lines[j].slice(2)));
        shownAt.add(j);
      }
      (/ # TODO( .*)?$/.test(entry[1]) ? todos : entries).push({name, file: false, error, yaml: other, lines: own});
      continue;
    }
    entries.push({name, file: true, error, yaml: other, lines: since.map(([, d]) => d)});
    for (const [k] of since) shownAt.add(k);
    since = [];
  }
  let plan = -1;
  lines.forEach((l, k) => {
    if (/^1\.\.\d+$/.test(l)) plan = k;
  });
  const printed = [];
  lines.forEach((l, k) => {
    const m = /^((?: {4})*)# (.*)$/.exec(l);
    if (!m || shownAt.has(k) || isHeader(k)) return;
    if (plan >= 0 && k > plan && m[1] === '' && /^(tests|suites|pass|fail|cancelled|skipped|todo) \d+$|^duration_ms \S+$/.test(m[2])) return;
    printed.push(`${m[1]}# ${untap(m[2])}`);
  });
  const err = split(stderr);
  if (err.at(-1) === '') err.pop();
  const whole = (w) => [`not ok: ${shown(w.name)}`, ...w.error.map((x) => `  error: ${shown(x)}`), ...w.yaml.map((x) => `  ${shown(x)}`), ...w.lines.map((d) => `  # ${shown(d)}`)];
  const report = [
    ...entries.flatMap(whole),
    ...(todos.length ? ["failing todo tests, which Node doesn't count as failures:", ...todos.flatMap(whole)] : []),
    ...(printed.length ? ['other "#" lines in the run, each shown here only:', ...printed.map((x) => `  ${shown(x)}`)] : []),
    ...(err.length ? ["the runner's stderr:", ...err.map((x) => `  ${shown(x)}`)] : []),
  ];
  return {entries, todos, printed, report};
}
const expected = (tap) => parse(tap).entries;

// A text's lines, split at LF. When every LF has a CR before it, each line
// loses that CR; otherwise every CR stays in its line.
function split(text) {
  const parts = text.split('\n');
  const crlf = parts.length > 1 && parts.slice(0, -1).every((l) => l.endsWith('\r'));
  return crlf ? parts.map((l, i) => (i < parts.length - 1 ? l.slice(0, -1) : l)) : parts;
}

// What the test of each file that prints a line no failing test or file is
// shown with leaves in the TAP, checked again here.
const PRINTERS = {
  'a passing test that logs': (tap) => /^ok \d+ - o1$/m.test(tap),
  'a passing test that writes a diagnostic': (tap) => /^ok \d+ - o1$/m.test(tap),
  'a passing subtest that writes a diagnostic': (tap) => /^ {4}ok 1 - o1a$/m.test(tap) && /^ok \d+ - o1$/m.test(tap),
  'a parent that fails only through its subtest and writes a diagnostic': (tap) => /^ {4}not ok 1 - o1a$/m.test(tap) && /^not ok \d+ - o1$/m.test(tap) && /^ {2}failureType: 'subtestsFailed'$/m.test(tap),
  'a failing todo test that writes a diagnostic': (tap) => /^not ok \d+ - o1 # TODO$/m.test(tap),
};

// What the test of each file that prints a line that looks like one of
// Node's leaves in the TAP, checked again here, written apart from the build's
// own checks: the look-alike line and Node's own line are both there.
const LOOKALIKES = {
  'a passing test that logs a Subtest line with its own name': (tap, [m1]) => count(tap, `# Subtest: o1 ${m1}`) === 2 && entry(tap, '', 'ok', `o1 ${m1}`),
  "a failing test whose diagnostic looks like the next test's header": (tap, [m1, m2]) => count(tap, `# Subtest: o2 ${m1}`) === 2 && count(tap, `# ${m2} after it`) === 1 && entry(tap, '', 'not ok', 'o1') && entry(tap, '', 'ok', `o2 ${m1}`),
  "a passing subtest whose diagnostic looks like the next subtest's header": (tap, [m1]) => count(tap, `    # Subtest: o1b ${m1}`) === 2 && entry(tap, '    ', 'ok', 'o1a') && entry(tap, '    ', 'ok', `o1b ${m1}`) && entry(tap, '', 'ok', 'o1'),
  "a passing test that logs lines like Node's counts": (tap, [m1]) => ['# pass 3', '# duration_ms 12', `# ${m1} after the counts`].every((l) => count(tap, l) === 1) && entry(tap, '', 'ok', 'o1'),
};
// Whether the TAP has one entry with this indent, result and name. Its
// number is left out: a test after the crashed file is numbered after it.
const entry = (tap, indent, result, name) => tap.split('\n').filter((l) => l.startsWith(`${indent}${result} `) && l.slice(`${indent}${result} `.length).replace(/^\d+ - /, '') === name && /^\d+ - /.test(l.slice(`${indent}${result} `.length))).length === 1;
const count = (tap, line) => tap.split('\n').filter((l) => l === line).length;
const kindOf = (group, c) => Object.keys(group).find((k) => c.id.startsWith(`${k}, `));

// What each before-part leaves in the TAP, checked again here.
const BEFORE = {
  alone: () => true,
  'after late output': (tap) => tap.includes('late error from p'),
  'after its own passing test': (tap) => /^ok \d+ - q0$/m.test(tap),
  'after a burst of lines': (tap) => tap.split('\n').filter((l) => /^# progress line \d+$/.test(l)).length === 120,
  'after a passing file that logs in its test': (tap) => ['# chatter from c 1', '# chatter from c 2', 'ok 1 - c1'].every((l) => tap.split('\n').includes(l)),
};

test('the corpus holds every case it was built with, each a real crash that shows what its id says', () => {
  assert.equal(corpus.node, 'v22.23.5');
  assert.doesNotMatch(readFileSync(new URL('crash-corpus.json', import.meta.url), 'utf8'), /[^\x00-\x7f]/, 'the corpus file is plain ASCII');
  // A case's first run has the case's id. A later build's run of it that
  // differs from every earlier one, apart from the times Node measured, is
  // kept too, with ", build N" added to the id (dev/crash-corpus.mjs). A run
  // of a case whose files, markers or arguments have changed since, or of a
  // case no longer built, is kept as an earlier version, below. Every run is
  // checked below; the counts of cases are of first runs.
  const first = current.filter((c) => !BUILD.test(c.id));
  // Review round 4's third review added 16 first runs, of the look-alike
  // cases, and 17 later runs of older cases: 15 of a crash after a passing
  // file that logs in its test, whose logged lines came out in another place
  // among that file's entries; 1 of a hang after a burst of lines, the same;
  // and 1 of the stdout burst, where Node kept 170 of its 300 lines.
  assert.equal(first.length, 1980);
  assert.equal(current.length, 2384);
  assert.equal(earlier.length, 256);
  assert.equal(cases.length, 2640);
  // The look-alike runs hold 36 markers: 2 in each of 12, 3 in each of 4.
  assert.equal(first.reduce((n, c) => n + c.markers.length, 0), 2896);
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  const firstOf = new Map(first.map((c) => [c.id, c]));
  const runs = new Map(first.map((c) => [c.id, [c]]));
  const unmatched = [];
  for (const c of current.filter((c) => BUILD.test(c.id))) {
    const f = firstOf.get(c.id.replace(BUILD, ''));
    if (!f || ['files', 'markers', 'args', 'before'].some((k) => JSON.stringify(c[k]) !== JSON.stringify(f[k]))) unmatched.push(c.id);
    else runs.get(f.id).push(c);
  }
  assert.deepEqual(unmatched, []);
  const untimed = (s) => s.replace(/^( *)duration_ms: \S+$/gm, '$1duration_ms: ?').replace(/^# duration_ms \S+$/gm, '# duration_ms ?');
  const twice = [...runs.values()].flatMap((rs) => rs.filter((r, i) => rs.slice(0, i).some((e) => untimed(e.tap) === untimed(r.tap) && untimed(e.stderr) === untimed(r.stderr))).map((r) => r.id));
  assert.deepEqual(twice, []);
  // Each later run is numbered in order, from 2.
  assert.deepEqual([...runs.values()].flatMap((rs) => rs.slice(1).filter((r, i) => !r.id.endsWith(`, build ${i + 2}`)).map((r) => r.id)), []);
  // An earlier version's id is its case's id, then ", earlier version N",
  // N from 1 for each set of files, markers and arguments the case had, then
  // ", build N" for a later run of that version. Its runs share those, and
  // `why` says why it is not a run of the case now: the case's id is one
  // built now, or it is not.
  const versions = new Map();
  for (const c of earlier) {
    const m = /^(.*), earlier version (\d+)(?:, build (\d+))?$/.exec(c.id);
    assert.ok(m, c.id);
    const key = `${m[1]}, earlier version ${m[2]}`;
    if (!versions.has(key)) versions.set(key, {of: m[1], n: Number(m[2]), runs: []});
    versions.get(key).runs.push([m[3] ? Number(m[3]) : 1, c]);
  }
  const bad = [];
  const byCase = new Map();
  for (const [key, v] of versions) {
    byCase.set(v.of, [...(byCase.get(v.of) ?? []), v.n]);
    if (v.runs.some(([n], i) => n !== i + 1)) bad.push(`${key}: its runs are not numbered in order`);
    const own = (c) => JSON.stringify(['files', 'markers', 'args', 'before'].map((k) => c[k]));
    if (v.runs.some(([, c]) => own(c) !== own(v.runs[0][1]))) bad.push(`${key}: its runs differ in files`);
    if (v.runs.some(([, c], i) => v.runs.slice(0, i).some(([, e]) => untimed(e.tap) === untimed(c.tap) && untimed(e.stderr) === untimed(c.stderr)))) bad.push(`${key}: a run is there twice`);
    const now = firstOf.get(v.of);
    const why = now ? "the case's files, markers or arguments changed" : 'the case is no longer built';
    if (v.runs.some(([, c]) => c.why !== why)) bad.push(`${key}: why`);
    if (now && own(now) === own(v.runs[0][1])) bad.push(`${key}: it is the case as it is now`);
  }
  for (const [of, ns] of byCase) if (ns.sort((a, b) => a - b).some((n, i) => n !== i + 1)) bad.push(`${of}: earlier versions not numbered from 1`);
  assert.deepEqual(bad, []);
  assert.deepEqual(current.filter((c) => 'why' in c).map((c) => c.id), []);
  // Every earlier version comes from the corpus as it was at 55d148b, which
  // did not record what came before a crash, or the arguments, so its
  // before is null and its arguments are none.
  assert.deepEqual(earlier.filter((c) => c.before !== null || c.args.length).map((c) => c.id), []);
  assert.equal(versions.size, 256);
  assert.equal(earlier.filter((c) => c.why === 'the case is no longer built').length, 4);
  // Most are runs of "after its own passing test" cases, whose files changed
  // after 55d148b because the passing test did not always run before the
  // crash: 86 of their runs show no passing q0.
  const ownPassing = earlier.filter((c) => c.id.includes(', after its own passing test, '));
  assert.equal(ownPassing.length, 254);
  assert.equal(ownPassing.filter((c) => !BEFORE['after its own passing test'](c.tap)).length, 86);
  const notCrashed = cases.filter((c) => !expected(c.tap).some((w) => w.file)).map((c) => c.id);
  assert.deepEqual(notCrashed, []);
  const wrong = cases.flatMap((c) => c.markers.filter((m) => c.where[m] !== where(c, m)).map((m) => `${c.id}: ${m}`));
  assert.deepEqual(wrong, []);
  // A generated case says what comes before its crash, and its TAP shows it.
  const reviewed = current.filter((c) => c.id.startsWith('review round '));
  assert.equal(reviewed.filter((c) => !BUILD.test(c.id)).length, 120);
  assert.deepEqual(reviewed.filter((c) => c.before !== null).map((c) => c.id), []);
  // A case whose file prints a line no failing test or crashed file is
  // shown with names its printer and its place, and its TAP shows the
  // printer's test. It has no before-part.
  const printing = current.filter((c) => Object.keys(PRINTERS).some((k) => c.id.startsWith(`${k}, `)));
  assert.equal(printing.filter((c) => !BUILD.test(c.id)).length, 20);
  assert.deepEqual(printing.filter((c) => c.before !== null || !/, (before|after) a file that crashes, run /.test(c.id) || !PRINTERS[Object.keys(PRINTERS).find((k) => c.id.startsWith(`${k}, `))](c.tap)).map((c) => c.id), []);
  // A case whose file prints a line that looks like one of Node's names its
  // kind and its place, its TAP shows both lines, and it has no before-part.
  const alike = current.filter((c) => kindOf(LOOKALIKES, c));
  assert.equal(alike.filter((c) => !BUILD.test(c.id)).length, 16);
  assert.deepEqual(alike.filter((c) => c.before !== null || !/, (before|after) a file that crashes, run /.test(c.id) || !LOOKALIKES[kindOf(LOOKALIKES, c)](c.tap, c.markers)).map((c) => c.id), []);
  const generated = current.filter((c) => !c.id.startsWith('review round ') && !printing.includes(c) && !alike.includes(c));
  assert.deepEqual(generated.filter((c) => !(c.before in BEFORE) || !c.id.includes(`, ${c.before}, run `)).map((c) => c.id), []);
  assert.deepEqual(generated.filter((c) => !BEFORE[c.before](c.tap)).map((c) => c.id), []);
  // A generated case says how its file ends, and its TAP shows it where the
  // way is one that leaves a mark.
  const SHAPES = {
    'exits in a later test after a passing one': (tap) => /^ok \d+ - q1$/m.test(tap),
    'exits in a test after a test with a subtest passes': (tap) => tap.includes('\n# Subtest: q1\n    # Subtest: q1a\n    ok 1 - q1a\n') && /^ok \d+ - q1$/m.test(tap),
    'hangs at load': (tap) => tap.includes("  failureType: 'testTimeoutFailure'"),
    'hangs after a passing test that logs': (tap) => /^ok \d+ - q1$/m.test(tap) && tap.includes("  failureType: 'testTimeoutFailure'"),
  };
  const shaped = Object.entries(SHAPES).map(([k, shows]) => [generated.filter((c) => c.id.startsWith(`a file that ${k} after it logs `)), shows]);
  assert.deepEqual(shaped.map(([cs]) => cs.filter((c) => !BUILD.test(c.id)).length), [140, 140, 140, 140]);
  assert.deepEqual(shaped.flatMap(([cs, shows]) => cs.filter((c) => !shows(c.tap)).map((c) => c.id)), []);
  // A case run with a time limit is one whose file hangs, and its file was
  // stopped by it, as the oracle reads the TAP.
  const limited = current.filter((c) => c.args.length);
  assert.equal(limited.filter((c) => !BUILD.test(c.id)).length, 284);
  assert.deepEqual(limited.filter((c) => JSON.stringify(c.args) !== '["--test-timeout=2000"]' || !/^a file that hangs |^review round 7: (a file that hangs, |a test that times out in a file that then hangs)/.test(c.id)).map((c) => c.id), []);
  assert.deepEqual(cases.filter((c) => !c.args.length && / hangs /.test(c.id)).map((c) => c.id), []);
  assert.deepEqual(limited.filter((c) => !c.tap.includes("  failureType: 'testTimeoutFailure'") || !expected(c.tap).some((w) => w.file)).map((c) => c.id), []);
});

test('every marker Node printed is in the report', () => {
  const missing = [];
  let shownCount = 0;
  for (const c of cases) {
    const lines = tapRecord(c.tap, 1, c.stderr).lines;
    for (const m of c.markers.filter((m) => where(c, m) === 'tap')) {
      if (lines.some((l) => l.includes(m))) shownCount++;
      else missing.push(`${c.id}: ${m}`);
    }
  }
  assert.deepEqual(missing, []);
  // 3,174 in the 2,287 runs of the corpus before review round 4's second
  // review, 33 in its 23 new runs, and 310 in the 256 earlier versions; then
  // 44 in the 20 runs of the cases whose file prints a line no failing test
  // or file is shown with, and 26 in 21 later runs of older cases; then,
  // in review round 4's third review, 36 in the 16 look-alike runs and 22 in
  // its 17 later runs of older cases.
  assert.equal(shownCount, 3645);
});

// The check's line for a run that exited 1, from Node's own counts at the
// end of its TAP: each count Node printed, with cancelled and todo only when
// not 0.
function countsLine(tap) {
  const n = Object.fromEntries(tap.split('\n').flatMap((l) => (/^# [a-z]+ \d+$/.test(l) ? [[l.split(' ')[1], l.split(' ')[2]]] : [])));
  return `${n.pass} pass, ${n.fail} fail${n.cancelled !== '0' ? `, ${n.cancelled} cancelled` : ''}, ${n.skipped} skipped${n.todo !== '0' ? `, ${n.todo} todo` : ''} (exit 1)`;
}

// Each run's whole report is what parse works out from its raw TAP and
// stderr: each failing entry's "not ok:" line, its error lines, its other
// YAML lines and its "#" lines, whole, for a crashed file every line since
// the last one; then every other "#" line once; then the stderr.
test('each run\'s report is every failing entry whole, then every other "#" line, then the stderr', () => {
  const wrong = [];
  let files = 0;
  let tests = 0;
  let empty = [];
  let others = 0;
  for (const c of cases) {
    const {entries, printed, report} = parse(c.tap, c.stderr);
    // The oracle and readTap find the same failing entries, and the same files.
    const found = readTap(c.tap).failing.map((t) => [t.name, t.file]);
    if (JSON.stringify(found) !== JSON.stringify(entries.map((w) => [w.name, w.file])) || !entries.some((w) => w.file)) {
      wrong.push(`${c.id}: readTap ${JSON.stringify(found)}, oracle ${JSON.stringify(entries.map((w) => [w.name, w.file]))}`);
      continue;
    }
    const {lines, detail} = tapRecord(c.tap, 1, c.stderr);
    if (detail !== countsLine(c.tap)) wrong.push(`${c.id}: line ${JSON.stringify(detail)}, oracle ${JSON.stringify(countsLine(c.tap))}`);
    if (JSON.stringify(lines) !== JSON.stringify(report)) {
      const k = report.findIndex((l, i) => lines[i] !== l);
      wrong.push(`${c.id}: line ${k}: report ${JSON.stringify(lines[k])}, oracle ${JSON.stringify(report[k])}`);
    }
    for (const w of entries) {
      if (w.file) files++;
      else tests++;
      if (w.file && w.lines.length === 0) empty.push(c.id);
    }
    others += printed.length;
  }
  assert.deepEqual(wrong, []);
  // 2,301 files and 18 tests in the 2,287 runs before review round 4's
  // second review, 23 files in its new runs and 256 in the earlier versions;
  // then 20 files and 4 tests (each a parent's failing subtest) in the runs
  // of the cases whose file prints a line no failing test or file is shown
  // with, and 21 files in later runs of older cases; then 16 files and 4
  // tests (the look-alike runs' failing o1) and 17 files in the third
  // review's later runs of older cases. A crashed file shows
  // every top-level line before it, so the only other lines are those 22:
  // a subtest's, or one after the crash. Before the third review there were
  // 12. The 2 diagnostics of a failing todo test after the crash now show
  // under that test, and the look-alike runs add 12: the logged Subtest line
  // after the crash in 2 runs, the subtest's header-like diagnostic in 4,
  // and the 3 count-like lines after the crash in 2.
  assert.equal(files, 2654);
  assert.equal(tests, 26);
  assert.equal(others, 22);
  // A crashed file shows no lines only when it printed none: each such case
  // is one whose file logs nothing before it exits.
  empty = [...new Set(empty)];
  assert.deepEqual(empty.filter((id) => !/after it logs nothing, (alone|after its own passing test), run /.test(id)), []);
  // 28 before, and 6 earlier versions.
  assert.equal(empty.length, 34);
});

// Where the line of a file that prints one no failing test or file is shown
// with goes, worked out from Node's rules, not from the report: a top-level
// line before the crashed file is shown with it; a subtest's line, at its own
// indent, and any line after the crash are shown only after the failing
// entries, once. A parent's failing subtest is shown with its error, which
// holds the second marker. A failing todo test's line is shown with it,
// under the todo heading, and before the crashed file with that file too.
test('a line no failing test or file is shown with is in the other section, once', () => {
  const wrong = [];
  let checked = 0;
  for (const c of current.filter((c) => Object.keys(PRINTERS).some((k) => c.id.startsWith(`${k}, `)))) {
    const lines = tapRecord(c.tap, 1, c.stderr).lines;
    const other = lines.indexOf('other "#" lines in the run, each shown here only:');
    const crash = lines.findIndex((l) => l.startsWith('not ok: ') && l.includes('b-q.test.mjs'));
    const [m1, ...rest] = c.markers;
    const crashMark = rest.at(-1);
    const at = lines.flatMap((l, i) => (l.includes(m1) ? [i] : []));
    const alone = c.id.includes(', after a file that crashes, ') || c.id.startsWith('a passing subtest ');
    let where = alone ? at.length === 1 && other >= 0 && at[0] > other : at.length === 1 && crash >= 0 && at[0] > crash && (other < 0 || at[0] < other);
    if (c.id.startsWith('a failing todo test ')) {
      // Its line is shown with it, under the todo heading, and before the
      // crashed file with that file too; never under "other".
      const todo = lines.indexOf("failing todo tests, which Node doesn't count as failures:");
      const own = lines.indexOf('not ok: o1 # TODO');
      const inTodo = (i) => todo >= 0 && own > todo && i > own && (other < 0 || i < other);
      const withCrash = (i) => crash >= 0 && i > crash && i < todo;
      where = c.id.includes(', before a file that crashes, ') ? at.length === 2 && withCrash(at[0]) && inTodo(at[1]) : at.length === 1 && inTodo(at[0]);
      if (!lines.some((l, i) => inTodo(i) && l === '  error: the todo test fails')) wrong.push(`${c.id}: the todo test's error is not under the todo heading`);
    }
    if (!where) wrong.push(`${c.id}: ${m1} at ${JSON.stringify(at)}, crash at ${crash}, other at ${other}`);
    if (!lines.some((l, i) => i > crash && (other < 0 || i < other) && l.includes(crashMark))) wrong.push(`${c.id}: ${crashMark} not with the crashed file`);
    if (rest.length === 2 && !lines.some((l) => l.startsWith('  error: ') && l.includes(rest[0]))) wrong.push(`${c.id}: ${rest[0]} not in the subtest's error`);
    checked++;
  }
  assert.deepEqual(wrong, []);
  assert.equal(checked, 20);
});

// Where each look-alike line is shown, worked out from the rules, not read
// from a run. A top-level line printed before the crashed file is shown with
// it; one printed after it is shown under "other", once. A failing test's
// diagnostics are shown with it, and before the crashed file with that file
// too. A subtest's line is never a top-level line, so it is shown only under
// "other", at its own indent. Lines like Node's counts that come before the
// plan are printed lines, shown as any other.
test('each line that looks like one of Node\'s is shown where the rules put it, and Node\'s own line is not', () => {
  const wrong = [];
  let checked = 0;
  for (const c of current.filter((c) => kindOf(LOOKALIKES, c))) {
    const kind = kindOf(LOOKALIKES, c);
    const before = c.id.includes(', before a file that crashes, ');
    const lines = tapRecord(c.tap, 1, c.stderr).lines;
    const other = lines.indexOf('other "#" lines in the run, each shown here only:');
    const crash = lines.findIndex((l) => l.startsWith('not ok: ') && l.includes('b-q.test.mjs'));
    const end = (from) => {
      const k = lines.findIndex((l, i) => i > from && !l.startsWith(' '));
      return k < 0 ? lines.length : k;
    };
    const failing = lines.indexOf('not ok: o1');
    const [m1, ...rest] = c.markers;
    const crashMark = rest.at(-1);
    const at = (text) => lines.flatMap((l, i) => (l.includes(text) ? [i] : []));
    const withCrash = (i) => crash >= 0 && i > crash && i < end(crash);
    const inOther = (i) => other >= 0 && i > other;
    const withFailing = (i) => failing >= 0 && i > failing && i < end(failing);
    const want = {
      'a passing test that logs a Subtest line with its own name': () => [[`  # Subtest: o1 ${m1}`, before ? [withCrash] : [inOther]]],
      "a failing test whose diagnostic looks like the next test's header": () => [
        [`  # Subtest: o2 ${m1}`, before ? [withFailing, withCrash] : [withFailing]],
        [`  # ${rest[0]} after it`, before ? [withFailing, withCrash] : [withFailing]],
      ],
      "a passing subtest whose diagnostic looks like the next subtest's header": () => [[`      # Subtest: o1b ${m1}`, [inOther]]],
      "a passing test that logs lines like Node's counts": () => [
        ['  # pass 3', before ? [withCrash] : [inOther]],
        ['  # duration_ms 12', before ? [withCrash] : [inOther]],
        [`  # ${m1} after the counts`, before ? [withCrash] : [inOther]],
      ],
    }[kind]();
    for (const [line, places] of want) {
      const found = lines.flatMap((l, i) => (l === line ? [i] : []));
      if (found.length !== places.length || !places.every((p, k) => p(found[k]))) wrong.push(`${c.id}: "${line}" at ${JSON.stringify(found)}, crash at ${crash}, failing test at ${failing}, other at ${other}`);
    }
    const shown = want.filter(([l]) => l.includes(m1)).reduce((n, [, places]) => n + places.length, 0);
    if (at(m1).length !== shown) wrong.push(`${c.id}: ${m1} is shown ${at(m1).length} times, not ${shown}`);
    if (!lines.some((l, i) => withCrash(i) && l.includes(crashMark))) wrong.push(`${c.id}: ${crashMark} not with the crashed file`);
    checked++;
  }
  assert.deepEqual(wrong, []);
  assert.equal(checked, 16);
});

// A saved run is never removed: every run in every version of the corpus in
// the repo's history is still here, the same files, TAP and stderr, apart
// from the times Node measured. With no git history, such as in the WSL
// run's copy of the files, there is nothing to check.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const log = spawnSync('git', ['log', '--format=%H', '--', 'tests/crash-corpus.json'], {cwd: ROOT, encoding: 'utf8'});
const NO_HISTORY = log.status === 0 && log.stdout.trim() ? false : 'no git history of the corpus here';
test('every run in every earlier version of the corpus is still in it', {skip: NO_HISTORY}, () => {
  const untimed = (s) => s.replace(/^( *)duration_ms: \S+$/gm, '$1duration_ms: ?').replace(/^# duration_ms \S+$/gm, '# duration_ms ?');
  const key = (c) => JSON.stringify([c.files, untimed(c.tap), untimed(c.stderr)]);
  const here = new Set(cases.map(key));
  const commits = log.stdout.trim().split('\n');
  const missing = [];
  let runs = 0;
  for (const commit of commits) {
    const old = spawnSync('git', ['show', `${commit}:tests/crash-corpus.json`], {cwd: ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024});
    assert.equal(old.status, 0, old.stderr);
    for (const c of JSON.parse(old.stdout).cases) {
      runs++;
      if (!here.has(key(c))) missing.push(`${commit.slice(0, 7)}: ${c.id}`);
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(runs > 0);
});

// The report reads the TAP on stdout. A marker only in the runner's stderr
// would be missing from it, so none may be there.
test('no marker is only in the runner\'s stderr', () => {
  const only = cases.flatMap((c) => c.markers.filter((m) => where(c, m) === 'stderr').map((m) => `${c.id}: ${m}`));
  assert.deepEqual(only, []);
});

// Node 22.23.5 drops part of some thrown reasons before the report sees them.
// When an error reaches the test runner after a test has run in the file,
// Node prints only its first line ('... created the error "Error: ..."'), so
// an Error's cause, an AggregateError's errors and a thrown object are lost,
// while the Error's own message stays. When a rejected promise's reason is a
// plain object, Node prints only "#<Object>". Each lost marker must be one
// of these parts, in a case whose TAP holds Node's text for it, so a marker
// lost any other way fails here.
test('every marker Node didn\'t print is lost the way Node 22.23.5 loses it', () => {
  const AFTER = 'generated asynchronous activity after the test ended';
  const OBJECT = 'The promise rejected with the reason "\\#<Object>"';
  const lost = cases.flatMap((c) => c.markers.filter((m) => where(c, m) === 'nowhere').map((m) => ({c, m})));
  const explained = ({c, m}) => {
    if (!/^a file that (throws|rejects|leaves)/.test(c.id)) return false;
    const part = m.slice(m.indexOf('-') + 1, -1);
    if (c.id.includes(' an Error with a cause, ')) return part !== '1' && c.tap.includes(AFTER);
    if (c.id.includes(' an AggregateError, ')) return part !== '3' && c.tap.includes(AFTER);
    if (c.id.includes(' a multi-line object, ')) return c.tap.includes(AFTER) || c.tap.includes(OBJECT);
    return false;
  };
  assert.deepEqual(lost.filter((x) => !explained(x)).map(({c, m}) => `${c.id}: ${m}`), []);
  // 135 in the 2,287 runs before review round 4's second review, 2 in its
  // 23 new runs, and 60 in the 256 earlier versions; then 4 in 2 later runs
  // of cases whose file throws a multi-line object after its test ended;
  // then 2 in the third review's later run of a case whose file throws an
  // AggregateError after its test ended.
  assert.equal(lost.length, 203);
});

// merge (dev/crash-corpus.mjs), on small runs written here, with what it
// must give worked out by hand: a saved run is kept as it was saved, a new
// run only when it differs, and a run of a case that changed, or that is no
// longer built, kept as an earlier version of it. Nothing is dropped.
const {merge, problems} = await import(new URL('../dev/crash-corpus.mjs', import.meta.url).href);
test('a build keeps every saved run, and adds only new ones', () => {
  const run = (id, files, tap, extra = {}) => ({id, before: null, args: [], markers: ['M'], where: {M: 'tap'}, files, tap, stderr: '', ...extra});
  const t = (n, ms = 1) => `TAP ${n}\n  duration_ms: ${ms}\n`;
  // The cases as built now: A as before, B with new files, D new. C is gone.
  const now = [run('A', {f: 1}, t(1, 9)), run('B', {f: 'new'}, t(2)), run('D', {f: 4}, t(4))];
  const saved = [
    run('A', {f: 1}, t(1)),
    run('A, build 2', {f: 1}, t(11)),
    run('B', {f: 'old'}, t(20)),
    run('B, build 2', {f: 'old'}, t(21)),
    run('C', {f: 3}, t(3)),
    // A saved run from before args and before were recorded.
    {id: 'E', markers: ['M'], where: {M: 'tap'}, files: {f: 5}, tap: t(5), stderr: ''},
  ];
  now.push(run('E', {f: 5}, t(5, 7), {before: 'alone'}));
  const kept = [];
  const also = [run('A', {f: 1}, t(11, 3)), run('B', {f: 'older'}, t(30)), run('C', {f: 3}, t(31))];
  const out = merge(saved, now, also, kept);
  const changed = "the case's files, markers or arguments changed";
  const gone = 'the case is no longer built';
  assert.deepEqual(out.map((c) => [c.id, c.tap, c.why ?? '', JSON.stringify(c.files)]), [
    ['A', t(1), '', '{"f":1}'],
    ['A, build 2', t(11), '', '{"f":1}'],
    ['B', t(2), '', '{"f":"new"}'],
    ['D', t(4), '', '{"f":4}'],
    ['E', t(5), '', '{"f":5}'],
    ['B, earlier version 1', t(20), changed, '{"f":"old"}'],
    ['B, earlier version 1, build 2', t(21), changed, '{"f":"old"}'],
    ['C, earlier version 1', t(3), gone, '{"f":3}'],
    ['C, earlier version 1, build 2', t(31), gone, '{"f":3}'],
    ['B, earlier version 2', t(30), changed, '{"f":"older"}'],
  ]);
  // The run from `also` that was the same as a saved one, apart from its
  // times, is listed, not added.
  assert.deepEqual(kept, ['A']);
  // A saved run that didn't record before or args takes its case's.
  assert.deepEqual([out[4].before, out[4].args], ['alone', []]);
  // An earlier version's own fields stay; one it didn't record is null.
  assert.deepEqual(out.filter((c) => c.why).map((c) => [c.before, c.args]), Array(5).fill([null, []]));
  // Nothing saved or kept is dropped.
  const has = (c) => out.some((o) => JSON.stringify([o.files, o.tap, o.stderr]) === JSON.stringify([c.files, c.tap, c.stderr]));
  assert.deepEqual([...saved, ...also.filter((a) => a.id !== 'A')].filter((c) => !has(c)).map((c) => c.id), []);
  // A second build with the same runs changes nothing, and a run of an
  // earlier version's files joins that version.
  assert.deepEqual(merge(out, now), out);
  const again = merge(out, now, [run('B', {f: 'old'}, t(22))]);
  assert.equal(again.length, out.length + 1);
  assert.deepEqual(again.filter((c) => c.id.startsWith('B, earlier version 1')).map((c) => c.id), ['B, earlier version 1', 'B, earlier version 1, build 2', 'B, earlier version 1, build 3']);
});

// The third review: a case changed twice gave its second earlier version
// the id of its first, and a run from another branch's corpus joined the
// earlier version its id named, whatever its files. Each set of files,
// markers, arguments and before-part gets its own N, and a run joins the set
// that is its own.
test('each earlier version of a case gets its own number, however many builds and corpora it comes from', () => {
  const run = (id, files, tap, extra = {}) => ({id, before: null, args: [], markers: ['M'], where: {M: 'tap'}, files, tap, stderr: '', ...extra});
  const t = (n, ms = 1) => `TAP ${n}\n  duration_ms: ${ms}\n`;
  const changed = "the case's files, markers or arguments changed";
  const ids = (cs) => cs.map((c) => [c.id, JSON.stringify(c.files), c.tap]);
  // X changed three times, one build each.
  let corpus = merge([], [run('X', {a: 1}, t(1))]);
  for (const n of [2, 3, 4]) corpus = merge(corpus, [run('X', {a: n}, t(n))]);
  assert.deepEqual(ids(corpus), [
    ['X', '{"a":4}', t(4)],
    ['X, earlier version 3', '{"a":3}', t(3)],
    ['X, earlier version 2', '{"a":2}', t(2)],
    ['X, earlier version 1', '{"a":1}', t(1)],
  ]);
  assert.deepEqual(corpus.slice(1).map((c) => c.why), Array(3).fill(changed));
  assert.deepEqual(problems([], corpus), []);
  // Another branch's corpus, kept with --keep: X changed from {a: 1} to
  // {a: 5} there. Its version 1 is this one's version 1, and its {a: 5} runs
  // are a new version, though their ids there say version 1 or none.
  const other = merge(merge([], [run('X', {a: 1}, t(10))]), [run('X', {a: 5}, t(50))]);
  assert.deepEqual(ids(other), [['X', '{"a":5}', t(50)], ['X, earlier version 1', '{"a":1}', t(10)]]);
  const kept = [];
  const both = merge(corpus, [run('X', {a: 4}, t(4, 8))], other, kept);
  assert.deepEqual(ids(both), [
    ['X', '{"a":4}', t(4)],
    ['X, earlier version 3', '{"a":3}', t(3)],
    ['X, earlier version 2', '{"a":2}', t(2)],
    ['X, earlier version 1', '{"a":1}', t(1)],
    ['X, earlier version 1, build 2', '{"a":1}', t(10)],
    ['X, earlier version 4', '{"a":5}', t(50)],
  ]);
  assert.deepEqual(kept, []);
  assert.deepEqual(problems([...corpus, ...other], both), []);
  // A run from another corpus the same as one here, apart from the times
  // Node measured, is listed, not added; two saved runs that differ only in
  // their times both stay, as they were saved.
  const timed = [run('Y', {a: 1}, t(1, 1)), run('Y, build 2', {a: 1}, t(1, 2))];
  const k2 = [];
  const y = merge(timed, [run('Y', {a: 1}, t(1, 3))], [run('Y', {a: 1}, t(1, 4))], k2);
  assert.deepEqual(y.map((c) => [c.id, c.tap]), [['Y', t(1, 1)], ['Y, build 2', t(1, 2)]]);
  assert.deepEqual(k2, ['Y']);
  // A build's run the same as a saved one, apart from its times, is not
  // added either, and is not listed as kept from another corpus.
  const k3 = [];
  assert.deepEqual(merge([run('Z', {a: 1}, t(1))], [run('Z', {a: 1}, t(1, 5))], [], k3).map((c) => c.id), ['Z']);
  assert.deepEqual(k3, []);
  // A saved run whose markers, arguments or before-part differ from its
  // case's is an earlier version, as much as one whose files differ.
  for (const [field, was] of [['markers', ['N']], ['args', ['--x']], ['before', 'alone']]) {
    const s = run('W', {a: 1}, t(1), {[field]: was});
    const out = merge([s], [run('W', {a: 1}, t(2))]);
    assert.deepEqual(out.map((c) => [c.id, c.tap, c[field]]), [['W', t(2), field === 'before' ? null : field === 'args' ? [] : ['M']], ['W, earlier version 1', t(1), was]], field);
  }
});

// problems() is what the build checks before it writes: a lost saved run,
// two runs with one id, and one case or version with two sets of files.
test('the build finds a lost saved run, a shared id and a version with two sets of files', () => {
  const run = (id, files, tap) => ({id, before: null, args: [], markers: ['M'], files, tap, stderr: ''});
  const a = run('A', {f: 1}, 'a');
  assert.deepEqual(problems([a], [a]), []);
  assert.deepEqual(problems([a], []), ['a saved run is lost: A']);
  assert.deepEqual(problems([a], [{...a, stderr: 'x'}]), ['a saved run is lost: A']);
  assert.deepEqual(problems([a], [{...a, files: {f: 2}}]), ['a saved run is lost: A']);
  assert.deepEqual(problems([], [a, {...a, tap: 'b'}]), ['two runs have the id A']);
  assert.deepEqual(problems([], [run('A, earlier version 1', {f: 1}, 'a'), run('A, earlier version 1, build 2', {f: 2}, 'b')]), ['the runs of A, earlier version 1 differ in files, markers, arguments or before-part']);
  assert.deepEqual(problems([], [run('A', {f: 1}, 'a'), {...run('A, build 2', {f: 1}, 'b'), markers: ['N']}]), ['the runs of A differ in files, markers, arguments or before-part']);
  assert.deepEqual(problems([], [run('A', {f: 1}, 'a'), run('A, earlier version 1', {f: 2}, 'b')]), []);
});
