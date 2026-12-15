// Tests for tests/child.mjs, the spawnSync and spawn that the other tests
// start their child processes with.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn as nodeSpawn, spawnSync as nodeSpawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

// CHILD_SCRIPT=<path> runs these tests against another copy of child.mjs, as
// dev/mutants.mjs does for the watcher's mutants.
const CHILD = process.env.CHILD_SCRIPT ? pathToFileURL(resolve(process.env.CHILD_SCRIPT)).href : new URL('./child.mjs', import.meta.url).href;
const {killGroup, spawn, spawnSync, watched} = await import(CHILD);

// The child says whether its stdin is a file, and what it read there.
const REPORT = `const fs = require('node:fs');
const file = fs.fstatSync(0).isFile();
const b = fs.readFileSync(0);
process.stdout.write(JSON.stringify({file, n: b.length, sha: require('node:crypto').createHash('sha256').update(b).digest('hex')}));`;
const sha = (s) => createHash('sha256').update(s).digest('hex');
// Past 1 MiB, the size of the lint hook test's payload that hung, with a
// character of two UTF-8 bytes and one of four at the end.
const BIG = `${'x'.repeat(1024 * 1024)}é\u{1f600}`;

// On macOS, seven hook children were killed at 60 s in CI, each sent a large
// input through spawnSync's pipe (RS-T-lint-macos-hang in dev/release-state.md).
// From a file, the input always ends.
test('spawnSync gives a child all of its input from a file when stdinFile is set, and the input ends', () => {
  const r = spawnSync(process.execPath, ['-e', REPORT], {input: BIG, encoding: 'utf8', stdinFile: true});
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {file: true, n: Buffer.byteLength(BIG), sha: sha(BIG)});
});

test('spawnSync gives a child its input from a file on macOS, and through a pipe on other systems', () => {
  const r = spawnSync(process.execPath, ['-e', REPORT], {input: BIG, encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {file: process.platform === 'darwin', n: Buffer.byteLength(BIG), sha: sha(BIG)});
});

test('a child killed at its time limit is named by its file, with how its input came and what it printed', () => {
  const hang = 'process.stdout.write("hi"); setInterval(() => {}, 1000);';
  // An argument past 80 characters: its end, which names the file, is kept.
  const long = join(tmpdir(), 'a'.repeat(100), 'the-hook.mjs');
  for (const [stdinFile, how] of [[true, 'from a file'], [false, 'through a pipe']]) {
    assert.throws(
      () => spawnSync(process.execPath, ['-e', hang, long], {input: 'abcde', encoding: 'utf8', timeout: 2000, stdinFile}),
      (e) => {
        assert.match(e.message, /did not finish in 2 s and was killed: /);
        assert.match(e.message, /\.\.\.[^ ]*the-hook\.mjs\./, e.message);
        assert.match(e.message, new RegExp(`Its input: 5 bytes ${how}\\. It printed 2 characters to stdout and 0 to stderr\\.`), e.message);
        return true;
      },
    );
  }
});

// Codex's review of PR 53, on 5aa25d3: each child ran in a process group of
// its own, so a kill sent to the test's group missed it, and killGroup never
// ran once the test itself was killed. A child then outlived its test file
// when a time limit stopped that file. Each child now starts under a watcher
// in its own group (WATCH in child.mjs). These tests start a stand-in test
// process that runs the helper, kill that process, and look for the child.
const GROUPS = process.platform === 'win32' ? 'Windows has no process groups' : false;
// A process counts as running until it is gone or has ended and waits to be
// reaped (a zombie, state Z), which this container's first process can leave.
const running = (pid) => {
  const r = nodeSpawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {encoding: 'utf8'});
  return r.status === 0 && !r.stdout.trim().startsWith('Z');
};
// The processes in group `pgid` that are still running, as "pid stat".
const inGroup = (pgid) => nodeSpawnSync('ps', ['-A', '-o', 'pid=,pgid=,stat='], {encoding: 'utf8'}).stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => Number(f[1]) === pgid && f[2] && !f[2].startsWith('Z')).map((f) => `${f[0]} ${f[2]}`);
const scratch = () => mkdtempSync(join(tmpdir(), 'child-test-'));
async function waitForPid(file) {
  for (let i = 0; i < 100 && !(existsSync(file) && readFileSync(file, 'utf8').trim()); i++) await pause(100);
  return Number(readFileSync(file, 'utf8'));
}
async function gone(pid) {
  // The watcher looks every 200 ms.
  for (let i = 0; i < 30 && running(pid); i++) await pause(100);
  return !running(pid);
}
// A stand-in for a test process: it runs one child with the helper named,
// and waits on it. It has a group of its own, so the "group" kill below
// reaches it and nothing of this test.
const standIn = (body) => nodeSpawn(process.execPath, ['--input-type=module', '-e', `const {spawn, spawnSync} = await import(${JSON.stringify(CHILD)});\n${body}`], {stdio: 'ignore', detached: true});

test('a child is stopped once its test process is killed, alone or with its group', {skip: GROUPS}, async () => {
  for (const helper of ['spawnSync', 'spawn']) {
    for (const how of ['test', 'group']) {
      const dir = scratch();
      const pidFile = join(dir, 'pid');
      const child = `process.execPath, ['-e', ${JSON.stringify(`require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`)}]`;
      const parent = standIn(helper === 'spawnSync' ? `spawnSync(${child});` : `await spawn(${child}).done;`);
      const pid = await waitForPid(pidFile);
      assert.equal(running(pid), true, `${helper}, ${how}: the child did not start`);
      process.kill(how === 'test' ? parent.pid : -parent.pid, 'SIGKILL');
      const ended = await gone(pid);
      if (!ended) process.kill(pid, 'SIGKILL');
      rmSync(dir, {recursive: true, force: true});
      assert.equal(ended, true, `${helper}, ${how}: child ${pid} outlived its test process`);
    }
  }
});

// The child ends itself as soon as its test process is gone (its stdin, a
// pipe from that process, closes), before the watcher looks again, and it
// leaves a process running. The watcher then finds no parent number for the
// child (ps can't find it once it is reaped) or another parent (while it
// waits to be reaped), and stops the group either way.
test('what a child left running is stopped when the child ends just after its test process was killed', {skip: GROUPS}, async () => {
  const dir = scratch();
  const pidFile = join(dir, 'pid');
  const cmd = `const g = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});
require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();`;
  const parent = standIn(`await spawn(process.execPath, ['-e', ${JSON.stringify(cmd)}]).done;`);
  const left = await waitForPid(pidFile);
  assert.equal(running(left), true, 'the process the child starts did not start');
  process.kill(parent.pid, 'SIGKILL');
  const ended = await gone(left);
  if (!ended) process.kill(left, 'SIGKILL');
  rmSync(dir, {recursive: true, force: true});
  assert.equal(ended, true, `process ${left}, left by a child that ended, outlived the test process`);
});

test('a child under the watcher keeps its own pid, output, exit code and signals, and leaves nothing running', {skip: GROUPS}, async () => {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid)); process.exitCode = 7;'], {encoding: 'utf8'});
  assert.deepEqual([r.status, r.signal, r.stdout], [7, null, String(r.pid)]);
  assert.deepEqual(inGroup(r.pid), [], 'the watcher or the child is still running after it ended');
  const term = spawnSync(process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"]);
  assert.deepEqual([term.status, term.signal], [null, 'SIGTERM']);
  // A signal sent to the child reaches the command itself.
  const {child, done} = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => { process.stdout.write('TERMMARK'); process.exit(5); }); process.stdout.write('READY'); setInterval(() => {}, 1000);"]);
  await new Promise((resolve) => child.stdout.on('data', (d) => String(d).includes('READY') && resolve()));
  child.kill('SIGTERM');
  assert.deepEqual(await done, {status: 5, stdout: 'READYTERMMARK'});
  assert.deepEqual(inGroup(child.pid), []);
  // A command that can't be run is an exit code and a message, not spawn's
  // error. A path to nothing: WATCH's own 127 and "<path>: not found", the
  // same on every sh (macOS's sh gave 126 for it when exec was left to find
  // out, in CI on Node 22 and 24).
  // Each leaves nothing running in its group.
  const dir = scratch();
  try {
    const nowhere = join(dir, 'no-such-command');
    const none = spawnSync(nowhere, [], {encoding: 'utf8'});
    assert.deepEqual([none.error, none.status, none.signal, none.stdout, none.stderr], [undefined, 127, null, '', `${nowhere}: not found\n`]);
    assert.deepEqual(inGroup(none.pid), []);
    // A name that PATH doesn't find: sh's own 127 and its "exec: <name>: not found".
    const unnamed = spawnSync('no-such-command-of-child-test', [], {encoding: 'utf8', env: {...process.env, PATH: dir}});
    assert.deepEqual([unnamed.error, unnamed.status, unnamed.signal, unnamed.stdout], [undefined, 127, null, '']);
    assert.match(unnamed.stderr, /exec: no-such-command-of-child-test: not found\n$/);
    assert.deepEqual(inGroup(unnamed.pid), []);
    // A file that is there and can't be run: sh's own 126, not WATCH's 127.
    const plain = join(dir, 'not-runnable');
    writeFileSync(plain, '#!/bin/sh\necho RANMARK\n', {mode: 0o644});
    const refused = spawnSync(plain, [], {encoding: 'utf8'});
    assert.deepEqual([refused.error, refused.status, refused.signal, refused.stdout], [undefined, 126, null, '']);
    assert.match(refused.stderr, /not-runnable: Permission denied/);
    assert.deepEqual(inGroup(refused.pid), []);
    // A path on through that file finds nothing: WATCH's own 127.
    const through = join(plain, 'x');
    const past = spawnSync(through, [], {encoding: 'utf8'});
    assert.deepEqual([past.error, past.status, past.signal, past.stdout, past.stderr], [undefined, 127, null, '', `${through}: not found\n`]);
    assert.deepEqual(inGroup(past.pid), []);
    // A folder is there too: sh's own 126 and a message that names it, as
    // dash ("Permission denied") and bash ("Is a directory") each word it.
    const folder = spawnSync(dir, [], {encoding: 'utf8'});
    assert.deepEqual([folder.error, folder.status, folder.signal, folder.stdout], [undefined, 126, null, '']);
    assert.ok(folder.stderr.includes(`${dir}: `), folder.stderr);
    assert.deepEqual(inGroup(folder.pid), []);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

// killGroup driven with a stand-in kill and clock, so each answer the kernel
// can give comes on every system. The stand-in group answers kill(-pid, 0)
// with `checks` in turn (null: there; a code: that error) and then ESRCH;
// SIGKILL to it throws `sigkill` if given. Each case states ahead of time the
// result and how many SIGKILLs, checks and 1 ms waits it takes. killGroup
// catches what the stand-in throws, so a wrong target or a run past 1000
// calls is recorded in `problems` and checked after it returns; past 1000
// calls the stand-in answers ESRCH so that killGroup stops. A limit left out,
// or a group with defaultGroup, is killGroup's own default.
const STANDIN_PID = 4194305;
const standInKill = (checks = [], sigkill = null) => {
  const seen = {sigkill: 0, check: 0, wait: 0};
  const problems = [];
  let calls = 0;
  const kill = (target, signal) => {
    if (++calls >= 1000) {
      if (calls === 1000) problems.push('killGroup did not stop');
      throw Object.assign(new Error('ESRCH'), {code: 'ESRCH'});
    }
    if (target !== -STANDIN_PID) problems.push(`target ${target}`);
    if (signal === 'SIGKILL') {
      seen.sigkill++;
      if (sigkill) throw Object.assign(new Error(sigkill), {code: sigkill});
      return true;
    }
    if (signal !== 0) problems.push(`signal ${signal}`);
    const answer = seen.check < checks.length ? checks[seen.check] : 'ESRCH';
    seen.check++;
    if (answer) throw Object.assign(new Error(answer), {code: answer});
    return true;
  };
  return {seen, problems, kill};
};
test('killGroup kills the group again, at least a millisecond apart, until it is gone, at least twice, for at most its limit', () => {
  const PID = STANDIN_PID;
  const run = ({checks = [], sigkill = null, limitMs, group = true, defaultGroup = false, pid = PID} = {}) => {
    const {seen, problems, kill} = standInKill(checks, sigkill);
    let clock = 0;
    const wait = (ms) => {
      if (ms !== 1) problems.push(`wait ${ms}`);
      seen.wait++;
      clock += 1;
    };
    const options = {kill, wait, now: () => clock, ...(defaultGroup ? {} : {group}), ...(limitMs === undefined ? {} : {limitMs})};
    const result = killGroup(pid, options);
    assert.deepEqual(problems, []);
    return {result, ...seen};
  };
  // Found empty at once: killed once more a millisecond later all the same.
  assert.deepEqual(run(), {result: 'gone', sigkill: 2, check: 2, wait: 1});
  // A process the first kill passed over: killed until the group is empty.
  assert.deepEqual(run({checks: [null, null, null]}), {result: 'gone', sigkill: 4, check: 4, wait: 3});
  // EPERM from the check counts as still there.
  assert.deepEqual(run({checks: ['EPERM', 'EPERM', null]}), {result: 'gone', sigkill: 4, check: 4, wait: 3});
  // SIGKILL's own ESRCH: the group is empty, no check needed, still twice.
  assert.deepEqual(run({sigkill: 'ESRCH'}), {result: 'gone', sigkill: 2, check: 0, wait: 1});
  // SIGKILL's EPERM is not "empty": the check decides.
  assert.deepEqual(run({sigkill: 'EPERM', checks: [null]}), {result: 'gone', sigkill: 2, check: 2, wait: 1});
  // Never empty: stops at the limit, by default 10 ms after the first kill.
  assert.deepEqual(run({checks: Array(100).fill(null)}), {result: 'left', sigkill: 11, check: 11, wait: 10});
  assert.deepEqual(run({checks: Array(100).fill(null), limitMs: 10}), {result: 'left', sigkill: 11, check: 11, wait: 10});
  assert.deepEqual(run({checks: Array(100).fill(null), limitMs: 3}), {result: 'left', sigkill: 4, check: 4, wait: 3});
  // Empty at the last kill before the limit: gone, not left.
  assert.deepEqual(run({checks: Array(10).fill(null)}), {result: 'gone', sigkill: 11, check: 11, wait: 10});
  // A limit already past at the first kill still allows the second.
  assert.deepEqual(run({limitMs: 0}), {result: 'gone', sigkill: 2, check: 2, wait: 1});
  assert.deepEqual(run({limitMs: 0, checks: [null]}), {result: 'gone', sigkill: 2, check: 2, wait: 1});
  assert.deepEqual(run({limitMs: 0, checks: [null, null]}), {result: 'left', sigkill: 2, check: 2, wait: 1});
  // No group (Windows), or no pid (the child never started): nothing is sent.
  assert.deepEqual(run({group: false}), {result: 'none', sigkill: 0, check: 0, wait: 0});
  assert.deepEqual(run({pid: 0}), {result: 'none', sigkill: 0, check: 0, wait: 0});
  // Left to its default, the group is used everywhere but Windows.
  const fallback = process.platform === 'win32' ? {result: 'none', sigkill: 0, check: 0, wait: 0} : {result: 'gone', sigkill: 2, check: 2, wait: 1};
  assert.deepEqual(run({defaultGroup: true}), fallback);
});

// The same with killGroup's own clock and wait: each wait lasts at least
// 1 ms, so a group that is never empty takes at least the limit, with at most
// one kill more than the limit's milliseconds.
test('killGroup waits at least a millisecond between kills and stops at its limit by the clock', () => {
  const {seen, problems, kill} = standInKill(Array(1000).fill(null));
  const start = performance.now();
  const result = killGroup(STANDIN_PID, {group: true, kill, limitMs: 5});
  const took = performance.now() - start;
  assert.deepEqual(problems, []);
  assert.equal(result, 'left');
  assert.equal(seen.sigkill, seen.check);
  assert.ok(seen.sigkill >= 2 && seen.sigkill <= 6, `${seen.sigkill} kills`);
  assert.ok(took >= 5, `${took} ms`);
});

test('watched starts a child under the watcher only with a process group, no shell option and both tools', () => {
  assert.deepEqual(watched('cmd', ['a'], {}, {sleep: null, ps: '/P'}), ['cmd', ['a']]);
  assert.deepEqual(watched('cmd', ['a'], {}, {sleep: '/S', ps: null}), ['cmd', ['a']]);
  assert.deepEqual(watched('cmd', ['a'], {shell: true}, {sleep: '/S', ps: '/P'}), ['cmd', ['a']]);
  // A child with no group of its own gets no watcher: its kill would reach
  // this test's own group.
  assert.deepEqual(watched('cmd', ['a'], {detached: false}, {sleep: '/S', ps: '/P'}), ['cmd', ['a']]);
  assert.equal(watched('cmd', ['a'], {detached: true}, {sleep: '/S', ps: '/P'})[0], process.platform === 'win32' ? 'cmd' : '/bin/sh');
  const w = watched('cmd', ['a', 'b'], {}, {sleep: '/S', ps: '/P'});
  if (process.platform === 'win32') {
    assert.deepEqual(w, ['cmd', ['a', 'b']]);
    return;
  }
  assert.equal(w[0], '/bin/sh');
  assert.deepEqual([w[1][0], w[1].slice(2)], ['-c', ['sh', String(process.pid), '/S', '/P', 'cmd', 'a', 'b']]);
  assert.match(w[1][1], /\nexec "\$@"$/);
});

// The watcher's own check, driven with a stand-in ps, so it doesn't hang on
// how this machine's pid 1 treats a child whose parent ended. A ps that
// prints nothing (the command ended, or ps itself failed) must stop the
// command's group, within a second of the 200 ms check; a ps that prints this
// process's pid must leave the command to end on its own.
// Each such ps is tried two ways. The first answers so from its first check,
// so the stop must come within a second of that check whenever the command
// starts, and the command may not have written its mark yet. The second says
// this process is the command's parent until the command has written its mark
// and then a file, and only then answers as tested, so the command must have
// written its mark, and the stop must come within a second of when its code
// began (after Node itself had started). In a WSL release check on 5e5e788
// (2026-12-13, CPU 82 to 100% for the whole run), the test that checked the
// mark against a ps of the first kind failed with no output at 221 ms. That
// is read as Node not having written the mark by the first check, 200 ms in:
// a command made to start 400 ms late fails the same way here.
test('the watcher stops its child once ps finds no parent, and leaves it while its parent is this process', {skip: GROUPS}, async () => {
  const dir = scratch();
  const stub = (name, body) => {
    const f = join(dir, name);
    writeFileSync(f, `#!/bin/sh\n${body}\n`, {mode: 0o755});
    return f;
  };
  const [sleep, realPs] = watched('x', [], {})[1]?.slice(4, 6) ?? [];
  assert.ok(sleep && realPs, 'no system sleep or ps found');
  // Nothing of the group is left: the watcher may take one more check.
  const empty = async (pgid) => {
    for (let i = 0; i < 30 && inGroup(pgid).length; i++) await pause(100);
    assert.deepEqual(inGroup(pgid), []);
  };
  // The command writes its mark, then the file that holds when its code
  // began: under another name, then renamed, so a ps that sees the file sees
  // all of it. writeSync, so the mark is written before the file on any system.
  const cmd = (started) => {
    const [tmp, done] = [`${started}.tmp`, started].map((f) => JSON.stringify(f));
    return [process.execPath, ['-e', `const fs = require('fs'); const t = Date.now(); fs.writeSync(1, 'STARTMARK'); fs.writeFileSync(${tmp}, String(t)); fs.renameSync(${tmp}, ${done}); setTimeout(() => {}, 3000);`]];
  };
  // The file's name is the stand-in ps's own path with .started added, so a
  // stand-in finds it as "$0.started" and no path is written into its text.
  const run = (ps) => {
    const start = Date.now();
    const r = nodeSpawnSync(...watched(...cmd(`${ps}.started`), {}, {sleep, ps}), {encoding: 'utf8', detached: true, timeout: 20_000, killSignal: 'SIGKILL'});
    const end = Date.now();
    return {r, ms: end - start, end};
  };
  const stops = [['ps-empty', 'exit 0'], ['ps-fails', 'echo PSFAILMARK >&2; exit 1']];
  for (const [name, body] of stops) {
    const ps = stub(name, body);
    const {r, ms} = run(ps);
    assert.deepEqual([r.status, r.signal], [null, 'SIGKILL'], `${ps}: ${r.stderr}`);
    assert.ok(['', 'STARTMARK'].includes(r.stdout), `${ps}: wrote ${JSON.stringify(r.stdout)}`);
    assert.ok(ms < 1500, `${ps}: stopped after ${ms} ms`);
    await empty(r.pid);
  }
  for (const [name, body] of stops) {
    const ps = stub(`${name}-once-started`, `[ -e "$0.started" ] || { echo ${process.pid}; exit 0; }\n${body}`);
    const {r, end} = run(ps);
    assert.deepEqual([r.status, r.signal, r.stdout], [null, 'SIGKILL', 'STARTMARK'], `${ps}: ${r.stderr}`);
    assert.ok(existsSync(`${ps}.started`), `${ps}: the command never wrote ${ps}.started`);
    const ms = end - Number(readFileSync(`${ps}.started`, 'utf8'));
    assert.ok(ms < 1500, `${ps}: stopped ${ms} ms after the command's code began`);
    await empty(r.pid);
  }
  // This ps says the parent is this process while the command runs, and
  // prints nothing once it has ended, as the system's ps does.
  const parent = stub('ps-parent', `case "$(${JSON.stringify(realPs)} -o stat= -p "$4")" in ''|Z*) exit 0;; esac\necho ${process.pid}`);
  const {r, ms} = run(parent);
  assert.deepEqual([r.status, r.signal, r.stdout, r.stderr], [0, null, 'STARTMARK', '']);
  assert.ok(ms >= 3000, `ended after ${ms} ms`);
  await empty(r.pid);
});
