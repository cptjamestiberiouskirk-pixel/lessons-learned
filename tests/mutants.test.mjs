// The mutant list in dev/mutants.mjs must match dev/tap.mjs as it is now:
// each mutant's text is in tap.mjs exactly once, so a change to tap.mjs that
// moves a mutant's text fails here, not only when the slow runner runs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MUTANTS, NO_TIMEOUT_LINE, misplaced} from '../dev/mutants.mjs';
import {spawn, spawnSync} from './child.mjs';

// Whether the node these tests run on has --test-timeout: from 20.11.0 and
// 21.2.0 (Node's doc/api/cli.md); Node 18.19.1 refuses it, exit 9.
const [NODE_MAJOR, NODE_MINOR] = process.versions.node.split('.').map(Number);
const HAS_TEST_TIMEOUT = NODE_MAJOR > 21 || (NODE_MAJOR === 21 && NODE_MINOR >= 2) || (NODE_MAJOR === 20 && NODE_MINOR >= 11);

test('each mutant changes text that is in dev/tap.mjs exactly once', () => {
  assert.deepEqual(misplaced(), []);
});

// The watcher's 7 mutants from PR 53 (2c3dba7), which each failed the watcher
// test by hand, with a fast and a slow start, before they were in this list.
test('each watcher mutant changes text that is in tests/child.mjs exactly once', async () => {
  const {WATCH_MUTANTS} = await import('../dev/mutants.mjs');
  const source = readFileSync(new URL('./child.mjs', import.meta.url), 'utf8');
  assert.deepEqual(WATCH_MUTANTS.map(([name]) => name), [
    'watch_never_kills',
    'watch_always_kills',
    'watch_slow_check',
    'watch_kills_command_only',
    'watch_ignores_ps_failure',
    'watch_ne_for_eq',
    'watch_kills_after_parent_seen',
  ]);
  assert.deepEqual(misplaced(source, WATCH_MUTANTS), []);
  assert.ok(misplaced(source.replace(WATCH_MUTANTS[0][2], () => ''), WATCH_MUTANTS).includes(`${WATCH_MUTANTS[0][0]}: 0 matches`));
});

test('each mutant has a name, a reason and a change, and no two share a name', async () => {
  const {WATCH_MUTANTS} = await import('../dev/mutants.mjs');
  const names = new Set();
  for (const m of [...MUTANTS, ...WATCH_MUTANTS]) {
    assert.equal(m.length, 4, String(m[0]));
    const [name, why, from, to] = m;
    assert.match(name, /^[a-z0-9_]+$/);
    assert.ok(!names.has(name), `two mutants are named ${name}`);
    names.add(name);
    assert.ok(why.length > 10, name);
    assert.ok(from.length > 0 && from !== to, name);
  }
});

test('misplaced names a mutant whose text is missing or found twice', () => {
  const source = readFileSync(new URL('../dev/tap.mjs', import.meta.url), 'utf8');
  const [first] = MUTANTS;
  const gone = source.replace(first[2], () => '');
  assert.ok(misplaced(gone).includes(`${first[0]}: 0 matches`));
  const twice = `${source}\n${first[2]}`;
  assert.ok(misplaced(twice).includes(`${first[0]}: 2 matches`));
});

const NO_GROUPS = process.platform === 'win32' && 'no process groups on Windows';
const pause = (ms) => new Promise((go) => setTimeout(go, ms));
// How a child started through tests/child.mjs ended: {status, signal}.
const ended = ({child, done}) => done.then(({status}) => ({status, signal: child.signalCode}));
// What promise gives, or a line that says it had not by ms milliseconds, so a
// process that was not stopped fails the test instead of keeping it waiting.
// The timer is cleared once either comes, so it doesn't keep the file open.
function within(promise, ms) {
  let timer;
  const late = new Promise((go) => (timer = setTimeout(() => go(`nothing after ${ms} ms`), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// A process in a group of its own, standing in for a test run.
function standIn() {
  const run = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  return {child: run.child, ended: ended(run)};
}

// A process in a group of its own that makes a file named ready in dir, then
// writes in dir as fast as it can, for ms milliseconds or until it is stopped:
// a test's child that still writes in its run's folder after the run is
// stopped, until the test watcher stops it. It makes a new folder with a file
// in it each time, so dir grows to thousands of folders.
async function writer(dir, ms) {
  const {existsSync} = await import('node:fs');
  const {join} = await import('node:path');
  const code = [
    "const {mkdirSync, writeFileSync} = require('node:fs');",
    "const {join} = require('node:path');",
    'const [, dir, ms] = process.argv;',
    "writeFileSync(join(dir, 'ready'), '');",
    'const end = Date.now() + Number(ms);',
    'for (let i = 0; Date.now() < end; i++) {',
    "  try { mkdirSync(join(dir, `d${i}`)); writeFileSync(join(dir, `d${i}`, 'f'), ''); } catch { /* the folder is gone */ }",
    '}',
  ].join('\n');
  const run = spawn(process.execPath, ['-e', code, dir, String(ms)]);
  const until = Date.now() + 10000;
  while (!existsSync(join(dir, 'ready')) && Date.now() < until) await pause(10);
  assert.ok(existsSync(join(dir, 'ready')), 'the writer started within 10 s');
  return {child: run.child, ended: ended(run)};
}

// Stops a process group that a test started, if it still runs.
function stopGroup({child}) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // It has ended.
  }
}

test('removeRun says nothing for a folder it removed or that is not there, and names one it could not remove', async () => {
  const {removeRun} = await import('../dev/mutants.mjs');
  const {existsSync, mkdtempSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'remove-run-'));
  writeFileSync(join(dir, 'f'), '');
  assert.equal(removeRun(dir), null);
  assert.equal(existsSync(dir), false);
  assert.equal(removeRun(dir), null);
  assert.equal(removeRun('no\0such'), 'no\0such was not removed: ERR_INVALID_ARG_VALUE');
});

// A real folder can't be kept from being removed on purpose, and a real
// writer can't tell 20 tries 100 ms apart from 20 at once (a quick removal
// wins the race within a few tries either way), so a stand-in for rmSync
// fails as told here and notes when it was called.
test('removeRun tries again 100 ms apart on a folder not empty or busy, up to 20 times, and on nothing else', async () => {
  const {removeRun} = await import('../dev/mutants.mjs');
  const failing = (code, times) => {
    const calls = [];
    const remove = (dir, options) => {
      calls.push({at: performance.now(), dir, options});
      if (calls.length <= times) throw Object.assign(new Error(code), {code});
    };
    return {calls, remove};
  };
  const apart = (calls) => calls.slice(1).map((c, i) => c.at - calls[i].at);
  for (const code of ['EEXIST', 'EBUSY', 'EPERM']) {
    const {calls, remove} = failing(code, 1);
    assert.equal(removeRun('d', remove), null, code);
    assert.equal(calls.length, 2, code);
    assert.ok(apart(calls)[0] >= 99, `${code}: tried again ${apart(calls)[0]} ms later`);
  }
  const once = failing('ENOTEMPTY', 19);
  assert.equal(removeRun('d', once.remove), null);
  assert.equal(once.calls.length, 20);
  const never = failing('ENOTEMPTY', Infinity);
  assert.equal(removeRun('d', never.remove), 'd was not removed: ENOTEMPTY');
  assert.equal(never.calls.length, 20);
  assert.deepEqual(never.calls.map(({dir, options}) => [dir, options]), Array(20).fill(['d', {recursive: true, force: true}]));
  assert.ok(apart(never.calls).every((ms) => ms >= 99), `tried again after ${apart(never.calls).map(Math.round).join(', ')} ms`);
  const other = failing('EACCES', Infinity);
  assert.equal(removeRun('d', other.remove), 'd was not removed: EACCES');
  assert.equal(other.calls.length, 1);
  const noCode = {calls: 0, remove: () => {
    noCode.calls++;
    throw new Error('no code');
  }};
  assert.equal(removeRun('d', noCode.remove), 'd was not removed: no code');
  assert.equal(noCode.calls, 1);
});

// A test's child in a process group of its own can still make files in its
// run's folder for up to about 200 ms after the run is stopped, until the test
// watcher stops it. The writer here writes for 400 ms. Without the removal's
// retries, rmSync can fail there with ENOTEMPTY and leave the folder.
test('stopRuns stops a run and removes its folder while a child of it still writes there', {skip: NO_GROUPS}, async () => {
  const {stopRuns} = await import('../dev/mutants.mjs');
  const {existsSync, mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'stop-runs-'));
  const run = standIn();
  let child;
  try {
    child = await writer(dir, 400);
    assert.deepEqual(stopRuns([{pid: run.child.pid, dir}]), []);
    assert.equal(existsSync(dir), false);
    assert.deepEqual(await within(run.ended, 10000), {status: null, signal: 'SIGKILL'});
    assert.notEqual(await within(child.ended, 10000), 'nothing after 10000 ms', 'the writer ended');
    assert.equal(existsSync(dir), false, 'the folder is still gone once the writer has ended');
  } finally {
    stopGroup(run);
    if (child) stopGroup(child);
    rmSync(dir, {recursive: true, force: true});
  }
});

// Real runs: each is stopped and each folder removed. That the kill goes to
// the run's whole group is checked by the call-order test below and by the
// runner's SIGTERM test, as tests/child.mjs's watcher here would stop what a
// kill of the run alone left.
test('stopRuns stops each run and removes each folder', {skip: NO_GROUPS}, async () => {
  const {stopRuns} = await import('../dev/mutants.mjs');
  const {existsSync, mkdtempSync, rmSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const a = mkdtempSync(join(tmpdir(), 'stop-runs-'));
  const b = mkdtempSync(join(tmpdir(), 'stop-runs-'));
  writeFileSync(join(a, 'f'), '');
  writeFileSync(join(b, 'f'), '');
  const first = standIn();
  const second = standIn();
  try {
    assert.deepEqual(stopRuns([{pid: first.child.pid, dir: a}, {pid: second.child.pid, dir: b}]), []);
    assert.equal(existsSync(a), false);
    assert.equal(existsSync(b), false);
    assert.deepEqual(await within(first.ended, 10000), {status: null, signal: 'SIGKILL'});
    assert.deepEqual(await within(second.ended, 10000), {status: null, signal: 'SIGKILL'});
  } finally {
    stopGroup(first);
    stopGroup(second);
    rmSync(a, {recursive: true, force: true});
    rmSync(b, {recursive: true, force: true});
  }
});

// Every run is stopped before any folder is removed, as a run still going
// could write in another run's folder. Stand-ins for process.kill and rmSync
// note each call in order; one run has ended already, so its kill throws, and
// one folder can't be removed.
test('stopRuns stops every run before it removes any folder, goes on past a run that has ended, and names a folder it could not remove', async () => {
  const {stopRuns} = await import('../dev/mutants.mjs');
  // The runs' process ids are ones no process should have: above the highest
  // pid_max Linux allows (4194304) and macOS's highest pid (99999), and none a
  // multiple of 4, as Windows ids have been. So a stopRuns that passed them to
  // the real process.kill would stop nothing. With 1, 2 and 3 it sent SIGKILL
  // to -1, every process the test may signal, and to groups 2 and 3: a mutant
  // that did so stopped every process on the test machine.
  const [p1, p2, p3] = [4194305, 4194306, 4194307];
  const calls = [];
  const kill = (pid, signal) => {
    calls.push(['kill', pid, signal]);
    if (Math.abs(pid) === p2) throw Object.assign(new Error('ESRCH'), {code: 'ESRCH'});
  };
  const remove = (dir) => {
    calls.push(['remove', dir]);
    if (dir === 'c') throw Object.assign(new Error('EACCES'), {code: 'EACCES'});
  };
  const runs = new Set([{pid: p1, dir: 'a'}, {pid: p2, dir: 'b'}, {pid: p3, dir: 'c'}]);
  const sweep = (dirs) => calls.push(['sweep', dirs]);
  assert.deepEqual(stopRuns(runs, kill, remove, sweep), ['c was not removed: EACCES']);
  const group = process.platform === 'win32' ? 1 : -1;
  assert.deepEqual(calls, [
    ['kill', group * p1, 'SIGKILL'],
    ['kill', group * p2, 'SIGKILL'],
    ['kill', group * p3, 'SIGKILL'],
    ['sweep', ['a', 'b', 'c']],
    ['remove', 'a'],
    ['remove', 'b'],
    ['remove', 'c'],
  ]);
});

// The runner stopped with SIGTERM or Ctrl-C stops each run it holds, prints
// each folder it could not remove and exits 130.
test('the runner stopped prints each folder it could not remove and exits 130', {skip: NO_GROUPS}, async () => {
  const run = standIn();
  try {
    const mutants = new URL('../dev/mutants.mjs', import.meta.url).href;
    const code = [
      `import {running} from ${JSON.stringify(mutants)};`,
      `running.add({pid: ${run.child.pid}, dir: 'no\\0such'});`,
      'process.kill(process.pid, process.argv[1]);',
      'setInterval(() => {}, 1000);',
    ].join('\n');
    for (const signal of ['SIGTERM', 'SIGINT']) {
      const runner = spawn(process.execPath, ['--input-type=module', '-e', code, signal]);
      let out = '';
      runner.child.stdout.on('data', (d) => (out += d));
      runner.child.stderr.on('data', (d) => (out += d));
      const end = await within(ended(runner), 30000);
      if (typeof end === 'string') runner.child.kill('SIGKILL');
      assert.deepEqual(end, {status: 130, signal: null}, signal);
      assert.equal(out, '-- stopped 0 process groups the runs left\nno\0such was not removed: ERR_INVALID_ARG_VALUE\n', signal);
    }
    assert.deepEqual(await within(run.ended, 10000), {status: null, signal: 'SIGKILL'});
  } finally {
    stopGroup(run);
  }
});

// A run's tests get a temp folder of its own in TMPDIR, TMP and TEMP (the last
// two are what Windows reads), inside the run's folder, so what they make and
// leave there goes with that folder once the run ends. Here a test file of
// this test's own stands in for the two the runner runs.
test('a run gives its tests a temp folder inside its own, removes both once it ends or prints why not, and says how it went', async () => {
  const {runOne} = await import('../dev/mutants.mjs');
  const {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {basename, dirname, join} = await import('node:path');
  const here = mkdtempSync(join(tmpdir(), 'run-one-'));
  try {
    const seen = join(here, 'seen.json');
    const pass = join(here, 'pass.test.mjs');
    writeFileSync(pass, [
      "import {test} from 'node:test';",
      "import {mkdtempSync, writeFileSync} from 'node:fs';",
      "import {tmpdir} from 'node:os';",
      "import {join} from 'node:path';",
      "test('sees its temp folder', () => {",
      "  const made = mkdtempSync(join(tmpdir(), 'left-'));",
      `  writeFileSync(${JSON.stringify(seen)}, JSON.stringify({TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP, tmpdir: tmpdir(), made, script: process.env.TAP_SCRIPT}));`,
      '});',
    ].join('\n'));
    assert.deepEqual(await runOne(['passes', 'nothing', '', ''], [pass]), {name: 'passes', caught: false, how: 'exit 0, 1 pass, 0 fail, 0 cancelled', failed: [], left: 0});
    const s = JSON.parse(readFileSync(seen, 'utf8'));
    assert.equal(s.TMP, s.TMPDIR);
    assert.equal(s.TEMP, s.TMPDIR);
    assert.equal(s.tmpdir, s.TMPDIR);
    assert.equal(basename(s.TMPDIR), 'tmp');
    const dir = dirname(s.TMPDIR);
    assert.match(basename(dir), /^tap-mutant-/);
    assert.equal(dirname(dir), tmpdir());
    assert.equal(s.script, join(dir, 'tap.mjs'));
    assert.equal(dirname(s.made), s.TMPDIR);
    assert.equal(existsSync(dir), false, 'the run folder is gone, with what its test made in it');
    const fail = join(here, 'fail.test.mjs');
    writeFileSync(fail, ["import {test} from 'node:test';", "import assert from 'node:assert/strict';", "test('fails here', () => assert.fail());"].join('\n'));
    assert.deepEqual(await runOne(['fails', 'nothing', '', ''], [fail]), {name: 'fails', caught: true, how: 'exit 1, 0 pass, 1 fail, 0 cancelled', failed: ['fails here'], left: 0});
    // A folder it could not remove is printed, and the result is the same.
    const printed = [];
    const log = console.log;
    let left;
    console.log = (line) => printed.push(line);
    try {
      const refused = (folder) => {
        left = folder;
        throw Object.assign(new Error('EACCES'), {code: 'EACCES'});
      };
      assert.deepEqual(await runOne(['refused', 'nothing', '', ''], [fail], refused), {name: 'refused', caught: true, how: 'exit 1, 0 pass, 1 fail, 0 cancelled', failed: ['fails here'], left: 0});
    } finally {
      console.log = log;
      if (left) rmSync(left, {recursive: true, force: true});
    }
    assert.match(basename(left), /^tap-mutant-/);
    assert.deepEqual(printed, [`${left} was not removed: EACCES`]);
  } finally {
    rmSync(here, {recursive: true, force: true});
  }
});

// The Supervisor's WSL check of PR 53 at 878ef75 (2026-12-13): a run passed
// --test-timeout to every node, and on Node 18.19.1, which has none, each run
// stopped at it, exit 9. A run told the node has none goes without it, and
// each file has a limit of its own instead (fileLimit), so a test that hangs
// still ends its run, as a failure. Told the node has it, a run passes it:
// on a node that has none, such as this one on Node 18, that run stops at it.
test('a run on a node with no --test-timeout goes without it, and a file that hangs is stopped at its own limit', async () => {
  const {runOne} = await import('../dev/mutants.mjs');
  const {mkdtempSync, rmSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const here = mkdtempSync(join(tmpdir(), 'run-one-'));
  try {
    const pass = join(here, 'pass.test.mjs');
    writeFileSync(pass, "import {test} from 'node:test';\ntest('passes', () => {});\n");
    const hang = join(here, 'hang.test.mjs');
    writeFileSync(hang, "import {test} from 'node:test';\ntest('HANGMARK hangs', () => new Promise(() => { setInterval(() => {}, 1000); }));\n");
    assert.deepEqual(await runOne(['passes', 'nothing', '', ''], [pass], undefined, false, 2), {name: 'passes', caught: false, how: 'exit 0, 1 pass, 0 fail, 0 cancelled', failed: [], left: 0});
    const start = Date.now();
    const hung = await runOne(['hangs', 'nothing', '', ''], [hang], undefined, false, 2);
    assert.ok(Date.now() - start < 30_000, `took ${Date.now() - start} ms`);
    assert.equal(hung.caught, true, JSON.stringify(hung));
    assert.match(hung.how, /^exit 1, 0 pass, 1 fail, 0 cancelled$/);
    const told = await runOne(['passes', 'nothing', '', ''], [pass], undefined, true, 2);
    assert.deepEqual(told, HAS_TEST_TIMEOUT
      ? {name: 'passes', caught: false, how: 'exit 0, 1 pass, 0 fail, 0 cancelled', failed: [], left: 0}
      : {name: 'passes', caught: true, how: 'exit 9, ? pass, ? fail, ? cancelled', failed: [], left: 0});
  } finally {
    rmSync(here, {recursive: true, force: true});
  }
});

// A watcher mutant's run copies tests/child.mjs with its change into the
// run's folder and runs tests/child.test.mjs on the copy (CHILD_SCRIPT). The
// change here leaves the copy loadable and fails one test of the file, on
// every system, which tests/child.mjs as it is, or a copy of another file,
// does not.
test('a watcher mutant runs tests/child.test.mjs against a copy of tests/child.mjs with its change', async () => {
  const {TARGETS, runOne} = await import('../dev/mutants.mjs');
  const r = await runOne(['kill_ms', "killGroup's limit is 11 ms", 'const KILL_MS = 10;', 'const KILL_MS = 11;'], undefined, undefined, undefined, undefined, TARGETS.watch);
  assert.equal(r.caught, true, JSON.stringify(r));
  assert.match(r.how, /^exit 1, [1-9]\d* pass, [1-9]\d* fail, /, JSON.stringify(r));
  assert.ok(r.failed.every((f) => !f.endsWith('child.test.mjs')), `the file did not load: ${JSON.stringify(r)}`);
  assert.ok(r.failed.includes('killGroup kills the group again, at least a millisecond apart, until it is gone, at least twice, for at most its limit'), JSON.stringify(r));
});

// What a run's tests left running in groups of their own, such as the
// watcher of a mutant that never stops it: each group that holds a process
// whose command line names a path in a run's folder is stopped once, other
// than this process's own group, and never a group of 0 or 1. The ids are ones
// no process can have, as in the stopRuns test above.
test('stopLeft stops each group, but its own, that holds a process naming a path in a run folder', {skip: NO_GROUPS}, async () => {
  const {stopLeft} = await import('../dev/mutants.mjs');
  const dir = '/x/tap-mutant-abc123';
  const own = 4194309;
  const ps = [
    {pid: process.pid, pgid: own, args: `node dev/mutants.mjs ${dir}/a`},
    {pid: 4194313, pgid: own, args: `sh ${dir}/tmp/a`},
    {pid: 4194305, pgid: 4194305, args: `/bin/sh -c WATCH sh 1 /usr/bin/sleep ${dir}/tmp/child-test-1/ps-empty`},
    {pid: 4194306, pgid: 4194305, args: `/usr/bin/sleep 0.2 ${dir}/tmp/b`},
    {pid: 4194310, pgid: 4194310, args: `node ${dir}0/tmp/a`},
    {pid: 4194311, pgid: 4194311, args: 'sleep 0.2'},
    {pid: 4194314, pgid: 1, args: `${dir}/tmp/a`},
    {pid: 4194315, pgid: 0, args: `${dir}/tmp/a`},
    {pid: 4194317, pgid: 4194317, args: `x ${dir}/tmp/c`},
  ];
  const calls = [];
  const kill = (pid, signal) => {
    calls.push([pid, signal]);
    if (pid === -4194317) throw Object.assign(new Error('ESRCH'), {code: 'ESRCH'});
  };
  const owns = (pid, path) => {
    assert.equal(path, `${dir}/`);
    return true;
  };
  assert.equal(stopLeft([dir], () => ps, kill, owns), 1);
  assert.deepEqual(calls, [[-4194305, 'SIGKILL'], [-4194317, 'SIGKILL']]);
  calls.length = 0;
  // A process that names the folder but whose TMPDIR is elsewhere (on Linux)
  // is not the run's, and its group is left.
  assert.equal(stopLeft([dir], () => ps, kill, (pid) => pid !== 4194305 && pid !== 4194306), 0);
  assert.deepEqual(calls, [[-4194317, 'SIGKILL']]);
  calls.length = 0;
  assert.equal(stopLeft([dir], () => ps.slice(1), kill, owns), null, 'with no line for this process, its own group is not known');
  assert.equal(stopLeft([dir], () => null, kill, owns), null, 'ps failed');
  assert.equal(stopLeft(['tap-mutant-abc123'], () => ps, kill, owns), 0, 'a folder named by a relative path');
  assert.deepEqual(calls, []);
});

// A guard, should a ps print a newline in a command line as it is; WATCH
// holds several. No record confirms a ps that does (F6 of Q255's round 1, in
// dev/release-state.md, read macOS's ps).
test('parsePs reads each process, and a line that starts with no pid and group as more of the line before', async () => {
  const {parsePs} = await import('../dev/mutants.mjs');
  const text = ['  4194305  4194305 /bin/sh -c p=$1; s=$2', '(', ') </dev/null', '4194306 4194305 /usr/bin/sleep 0.2', '4194307 4194307', ''].join('\n');
  assert.deepEqual(parsePs(text), [
    {pid: 4194305, pgid: 4194305, args: '/bin/sh -c p=$1; s=$2 ( ) </dev/null'},
    {pid: 4194306, pgid: 4194305, args: '/usr/bin/sleep 0.2'},
    {pid: 4194307, pgid: 4194307, args: ''},
  ]);
});

test('stopLeft stops a real process left in a group of its own that names a path in a run folder', {skip: NO_GROUPS}, async () => {
  const {stopLeft} = await import('../dev/mutants.mjs');
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'stop-left-'));
  const run = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(dir, 'tmp', 'a')], {env: {...process.env, TMPDIR: join(dir, 'tmp')}});
  const end = ended(run);
  // Another job that only names a path in the folder, with a TMPDIR of its
  // own: on Linux, where TMPDIR is read, its group is not the run's and is
  // left. Off Linux the command line alone decides, so its group is stopped
  // too, though the run did not start it (RS-A-macos-tmpdir).
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(dir, 'tmp', 'watched.log')]);
  try {
    assert.equal(stopLeft([dir]), process.platform === 'linux' ? 1 : 2);
    assert.deepEqual(await within(end, 10000), {status: null, signal: 'SIGKILL'});
    if (process.platform === 'linux') {
      assert.equal(other.child.exitCode ?? other.child.signalCode, null, 'the other job was stopped');
      assert.equal(stopLeft([dir]), 0);
    }
  } finally {
    stopGroup(run);
    stopGroup(other);
    rmSync(dir, {recursive: true, force: true});
  }
});

// What a run's tests left running in a group of its own, with its TMPDIR in
// the run's folder, is stopped once the run ends, and the result counts it.
// Here a test file of this test's own leaves such a process and writes its
// pid where this test can read it.
test('a run stops what its tests left running and counts the groups', {skip: NO_GROUPS}, async () => {
  const {runOne} = await import('../dev/mutants.mjs');
  const {mkdtempSync, readFileSync, rmSync, writeFileSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const here = mkdtempSync(join(tmpdir(), 'run-one-'));
  let pid = 0;
  try {
    const pidFile = join(here, 'pid');
    const leaves = join(here, 'leaves.test.mjs');
    writeFileSync(leaves, [
      "import {test} from 'node:test';",
      "import {spawn} from 'node:child_process';",
      "import {writeFileSync} from 'node:fs';",
      "import {tmpdir} from 'node:os';",
      "import {join} from 'node:path';",
      "test('leaves a process running', () => {",
      "  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(tmpdir(), 'x')], {detached: true, stdio: 'ignore'});",
      '  c.unref();',
      `  writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));`,
      '});',
    ].join('\n'));
    const r = await runOne(['leaves', 'nothing', '', ''], [leaves]);
    pid = Number(readFileSync(pidFile, 'utf8'));
    assert.deepEqual(r, {name: 'leaves', caught: false, how: 'exit 0, 1 pass, 0 fail, 0 cancelled', failed: [], left: 1});
    const alive = () => {
      try {
        process.kill(pid, 0);
        return spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {encoding: 'utf8'}).stdout.trim()[0] !== 'Z';
      } catch {
        return false;
      }
    };
    const until = Date.now() + 5000;
    while (alive() && Date.now() < until) await pause(50);
    assert.equal(alive(), false, `process ${pid} that the run left is still running`);
  } finally {
    if (pid > 1) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // It has ended.
      }
    }
    rmSync(here, {recursive: true, force: true});
  }
});

// The runner stopped by a signal stops what its runs left too, and says how
// many groups. The run here is a stand-in in a group of its own; what it left
// is a process in another group whose TMPDIR is in the run's folder.
test('the runner stopped stops what its runs left and says how many groups', {skip: NO_GROUPS}, async () => {
  const {existsSync, mkdtempSync, mkdirSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'tap-mutant-'));
  mkdirSync(join(dir, 'tmp'));
  const run = standIn();
  const left = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(dir, 'tmp', 'a')], {env: {...process.env, TMPDIR: join(dir, 'tmp')}});
  const leftEnded = ended(left);
  try {
    const mutants = new URL('../dev/mutants.mjs', import.meta.url).href;
    const code = [
      `import {running} from ${JSON.stringify(mutants)};`,
      `running.add({pid: ${run.child.pid}, dir: ${JSON.stringify(dir)}});`,
      "process.kill(process.pid, 'SIGTERM');",
      'setInterval(() => {}, 1000);',
    ].join('\n');
    const runner = spawn(process.execPath, ['--input-type=module', '-e', code]);
    let out = '';
    runner.child.stdout.on('data', (d) => (out += d));
    runner.child.stderr.on('data', (d) => (out += d));
    const end = await within(ended(runner), 30000);
    if (typeof end === 'string') runner.child.kill('SIGKILL');
    assert.deepEqual(end, {status: 130, signal: null});
    assert.equal(out, '-- stopped 1 process groups the runs left\n');
    assert.deepEqual(await within(leftEnded, 10000), {status: null, signal: 'SIGKILL'});
    assert.deepEqual(await within(run.ended, 10000), {status: null, signal: 'SIGKILL'});
    assert.equal(existsSync(dir), false);
  } finally {
    stopGroup(run);
    stopGroup(left);
    rmSync(dir, {recursive: true, force: true});
  }
});

// The runner stopped with SIGTERM while a test run goes stops that run and
// every process it started, and removes its folder, so nothing is left. It is
// stopped once the run's tests have made a folder of their own (tap.test.mjs's
// tap-test-...), which a stopped test file can't remove: before the runner
// gave each run a temp folder inside its own, those were left (CI on aa3d3da,
// Ubuntu Node 22 and macOS Node 24), and this test caught it only when the
// stop came late enough. The run's own processes name its folder only in
// their environment (TMPDIR), which is read on Linux; elsewhere only their
// command lines are checked.
test('the runner stopped with SIGTERM leaves no test run going and no folder', {skip: NO_GROUPS}, async () => {
  const {mkdtempSync, readdirSync, readFileSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const temp = mkdtempSync(join(tmpdir(), 'mutants-stop-'));
  const env = {...process.env, TMPDIR: temp};
  delete env.NODE_TEST_CONTEXT;
  const run = spawn(process.execPath, ['dev/mutants.mjs', MUTANTS[0][0]], {cwd: new URL('..', import.meta.url), env});
  const runner = run.child;
  let out = '';
  runner.stdout.on('data', (d) => (out += d));
  runner.stderr.on('data', (d) => (out += d));
  const end = ended(run);
  // What is in temp at any depth, or null when a folder went while it was read.
  const list = () => {
    try {
      return readdirSync(temp, {recursive: true});
    } catch {
      return null;
    }
  };
  const made = () => (list() ?? []).some((p) => p.split(/[\\/]/).some((part) => part.startsWith('tap-test-')));
  // Each process that names temp in its command line or, on Linux, has its
  // TMPDIR at or under where.
  const left = (where = temp) => {
    const found = spawnSync('ps', ['-A', '-o', 'pid=,args='], {encoding: 'utf8'}).stdout.split('\n').filter((l) => l.includes(temp));
    if (process.platform === 'linux') {
      for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
        try {
          if (readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').some((e) => e.startsWith(`TMPDIR=${where}`))) found.push(`${pid}: TMPDIR in ${where}`);
        } catch {
          // It has ended, or is not ours to read.
        }
      }
    }
    return found;
  };
  try {
    let until = Date.now() + 5000;
    while (!readdirSync(temp).length && Date.now() < until) await pause(50);
    assert.equal(readdirSync(temp).length, 1, 'the runner made one folder for its first run within 5 s');
    until = Date.now() + 30000;
    while (!made() && Date.now() < until) await pause(50);
    assert.ok(made(), 'a test of the run made a folder of its own within 30 s');
    // The runner's own TMPDIR is temp, and its run's is a folder inside it.
    if (process.platform === 'linux') assert.notDeepEqual(left(join(temp, 'tap-mutant-')), [], 'the run is seen running before the stop');
    runner.kill('SIGTERM');
    assert.deepEqual(await within(end, 30000), {status: 130, signal: null});
    // On a node with no --test-timeout it prints that first, then how many
    // groups the run left that it stopped, and nothing else.
    const first = HAS_TEST_TIMEOUT ? '' : `${NO_TIMEOUT_LINE}\n`;
    assert.ok(out.startsWith(first) && /^-- stopped \d+ process groups the runs left\n$/.test(out.slice(first.length)), `the runner printed another line, so it did not remove every folder: ${JSON.stringify(out)}`);
    assert.deepEqual(readdirSync(temp), []);
    // The test watcher stops a child in a group of its own within about 200
    // ms of its run ending.
    until = Date.now() + 2000;
    while (left().length && Date.now() < until) await pause(100);
    assert.deepEqual(left(), [], 'no process of the run is left');
    assert.deepEqual(readdirSync(temp), [], 'nothing made a folder after the stop');
  } finally {
    if (runner.exitCode === null && runner.signalCode === null) {
      runner.kill('SIGTERM');
      if (typeof await within(end, 30000) === 'string') runner.kill('SIGKILL');
    }
    rmSync(temp, {recursive: true, force: true});
  }
});
