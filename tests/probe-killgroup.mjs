// A probe for PR 53, not a test: node --test does not pick this file up (its
// name matches none of the runner's default patterns). It is run on its own
// branch and never merged.
//
// PR 59's probe found that one SIGKILL to a test child's group on macOS can
// pass over the watcher's sleep while it is being forked. tests/child.mjs's
// killGroup now kills the group again every millisecond until kill(-pid, 0)
// finds it empty, at least twice, for at most 10 ms. This checks whether that
// leaves anything in the group on this system.
//
// Each round runs every case once. For each run it looks with ps -A right
// after the helper returns, and lists every process still in the child's
// group that is not a zombie. A leftover is watched with ps every few
// milliseconds for up to 1000 ms (how long it lived, its state, command and
// parent), then killed if it is still there.
//
// Kinds of run:
// - "helper": tests/child.mjs's own spawnSync or spawn, the code the tests use.
// - "logged N ms": child.mjs's steps (watched, node's spawnSync with the same
//   options, then killGroup) with killGroup's limit set to N ms and a kill
//   that records what each call returned, so the summary shows how many kills
//   and checks a run took, what they returned, how long killGroup took, and
//   whether it returned 'gone' or 'left'.
// - "control": the same steps with no group kill at all, so the watcher is
//   left on purpose: it shows that the probe finds and times a leftover.
//
// PROBE_ITERATIONS: runs of each case (default 300). PROBE_DEADLINE_S: no new
// round starts after this many seconds (default 480). The exit code is 1 when
// any run other than the control left a process, 0 otherwise.
import {spawnSync as nodeSpawnSync} from 'node:child_process';
import {appendFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {release, tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {killGroup, spawn, spawnSync, watched} from './child.mjs';

if (process.platform === 'win32') {
  console.log('Windows has no process groups: nothing to probe.');
  process.exit(0);
}

const N = Number(process.env.PROBE_ITERATIONS ?? 300);
const DEADLINE = Date.now() + 1000 * Number(process.env.PROBE_DEADLINE_S ?? 480);
const WATCH_MS = 1000;

const ROW = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/;
const snapshot = () => nodeSpawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,stat=,comm='], {encoding: 'utf8'}).stdout.split('\n')
  .map((line) => line.trim().match(ROW))
  .filter(Boolean)
  .map((m) => ({pid: +m[1], ppid: +m[2], pgid: +m[3], stat: m[4], comm: m[5]}));
const one = (pid) => {
  const m = nodeSpawnSync('ps', ['-o', 'stat=,ppid=,comm=', '-p', String(pid)], {encoding: 'utf8'}).stdout.trim().match(/^(\S+)\s+(\d+)\s+(.*)$/);
  return m ? {stat: m[1], ppid: +m[2], comm: m[3]} : null;
};

const dir = mkdtempSync(join(tmpdir(), 'probe-killgroup-'));
const plain = join(dir, 'not-runnable');
writeFileSync(plain, '#!/bin/sh\necho RANMARK\n', {mode: 0o644});
const EXIT7 = [process.execPath, ['-e', 'process.exitCode = 7;'], {encoding: 'utf8'}];
const UNNAMED = ['no-such-command-of-child-test', [], {encoding: 'utf8', env: {...process.env, PATH: dir}}];
const REFUSED = [plain, [], {encoding: 'utf8'}];
const FOLDER = [dir, [], {encoding: 'utf8'}];
const PAST = [join(plain, 'x'), [], {encoding: 'utf8'}];
const NONE = [join(dir, 'no-such-command'), [], {encoding: 'utf8'}];
const SIGNAL = "process.on('SIGTERM', () => process.exit(5)); process.stdout.write('READY'); setInterval(() => {}, 1000);";

// child.mjs's spawnSync steps with killGroup's limit and a recording kill.
const logged = (limitMs) => ([cmd, args, options]) => {
  const r = nodeSpawnSync(...watched(cmd, args, options), {timeout: 60_000, killSignal: 'SIGKILL', detached: true, ...options});
  const calls = [];
  const kill = (target, signal) => {
    try {
      const ok = process.kill(target, signal);
      calls.push(`${signal === 0 ? 'check' : 'kill'}:ok`);
      return ok;
    } catch (e) {
      calls.push(`${signal === 0 ? 'check' : 'kill'}:${e.code}`);
      throw e;
    }
  };
  const t0 = performance.now();
  const result = r.pid ? killGroup(r.pid, {kill, limitMs}) : 'no pid';
  return {pid: r.pid, status: r.status, signal: r.signal, result, ms: performance.now() - t0, calls};
};
const control = ([cmd, args, options]) => {
  const r = nodeSpawnSync(...watched(cmd, args, options), {timeout: 60_000, killSignal: 'SIGKILL', detached: true, ...options});
  return {pid: r.pid, status: r.status, signal: r.signal};
};
const helper = (call) => {
  const r = spawnSync(...call);
  return {pid: r.pid, status: r.status, signal: r.signal};
};

// Each case: its name, how to run it once, the status it should end with,
// and at most how many rounds it runs in (all of them when not given).
const CASES = [
  ['control (no kill)', () => control(['/bin/sh', ['-c', 'exit 0'], {encoding: 'utf8'}]), '0', 10],
  ['helper exit7', () => helper(EXIT7), '7'],
  ['helper term', () => helper([process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"]]), 'SIGTERM'],
  ['helper spawn+SIGTERM', async () => {
    const {child, done} = spawn(process.execPath, ['-e', SIGNAL]);
    await new Promise((resolve) => child.stdout.on('data', (d) => String(d).includes('READY') && resolve()));
    child.kill('SIGTERM');
    const {status} = await done;
    return {pid: child.pid, status, signal: null};
  }, '5'],
  ['helper none/127', () => helper(NONE), '127'],
  ['helper unnamed/127', () => helper(UNNAMED), '127'],
  ['helper refused/126', () => helper(REFUSED), '126'],
  ['helper past/127', () => helper(PAST), '127'],
  ['helper folder/126', () => helper(FOLDER), '126'],
  ['logged 10 ms exit7', () => logged(10)(EXIT7), '7'],
  ['logged 10 ms unnamed/127', () => logged(10)(UNNAMED), '127'],
  ['logged 10 ms refused/126', () => logged(10)(REFUSED), '126'],
  ['logged 10 ms folder/126', () => logged(10)(FOLDER), '126'],
  ['logged 100 ms unnamed/127', () => logged(100)(UNNAMED), '127'],
  ['logged 100 ms refused/126', () => logged(100)(REFUSED), '126'],
];

// Watch leftovers with ps until each is gone, for up to WATCH_MS, then kill
// any still there. Every pid here is in a group this probe started.
async function watch(leftovers) {
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  const track = leftovers.map((p) => ({pid: p.pid, goneMs: null, path: []}));
  while (track.some((t) => t.goneMs === null) && ms() < WATCH_MS) {
    for (const t of track.filter((x) => x.goneMs === null)) {
      const s = one(t.pid);
      if (!s || s.stat.startsWith('Z')) {
        t.goneMs = ms();
        continue;
      }
      const label = `${s.stat}/${s.comm}/ppid ${s.ppid}`;
      if (t.path.at(-1)?.label !== label) t.path.push({label, ms: ms()});
    }
    await pause(2);
  }
  for (const t of track.filter((x) => x.goneMs === null)) {
    try {
      process.kill(t.pid, 'SIGKILL');
      t.killedByProbe = 'yes';
    } catch (e) {
      t.killedByProbe = e.code;
    }
  }
  return track;
}

const stats = Object.fromEntries(CASES.map(([name]) => [name, {runs: 0, wrongStatus: 0, withLeftover: 0, leftovers: [], result: {}, kills: [], checks: [], codes: {}, ms: []}]));
const sw = nodeSpawnSync('sw_vers', [], {encoding: 'utf8'}).stdout?.trim().replace(/\s+/g, ' ') ?? '';
console.log(`probe: node ${process.version} ${process.arch}, ${process.platform} ${release()} ${sw}`);
console.log(`probe: ${N} runs of each of ${CASES.length} cases`);

let rounds = 0;
for (let i = 0; i < N && Date.now() < DEADLINE; i++, rounds++) {
  for (const [name, run, want, most = N] of CASES) {
    if (i >= most) continue;
    const s = stats[name];
    const r = await run();
    const group = snapshot().filter((p) => p.pgid === r.pid && p.pid !== process.pid);
    s.runs++;
    if (String(r.status ?? r.signal) !== want) s.wrongStatus++;
    if (r.result) {
      s.result[r.result] = (s.result[r.result] ?? 0) + 1;
      s.kills.push(r.calls.filter((c) => c.startsWith('kill')).length);
      s.checks.push(r.calls.filter((c) => c.startsWith('check')).length);
      for (const c of r.calls) s.codes[c] = (s.codes[c] ?? 0) + 1;
      s.ms.push(r.ms);
    }
    const left = group.filter((p) => !p.stat.startsWith('Z'));
    if (!left.length) continue;
    s.withLeftover++;
    const track = await watch(left);
    for (const p of left) {
      const t = track.find((x) => x.pid === p.pid);
      const rec = {case: name, round: i, pgid: r.pid, pid: p.pid, stat: p.stat, comm: p.comm, ppid: p.ppid,
        result: r.result ?? '-', calls: r.calls ?? '-', goneMs: t.goneMs, path: t.path.map((x) => `${x.label}@${x.ms}`), killedByProbe: t.killedByProbe ?? 'no'};
      s.leftovers.push(rec);
      console.log(`LEFTOVER ${JSON.stringify(rec)}`);
    }
  }
}
rmSync(dir, {recursive: true, force: true});

const count = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ') || '-';
const q = (xs, f) => {
  if (!xs.length) return '-';
  const v = [...xs].sort((a, b) => a - b);
  const x = f === 0 ? v[0] : f === 1 ? v.at(-1) : v[Math.floor(v.length / 2)];
  return String(Math.round(x * 10) / 10);
};
const head = '| case | runs | wrong status | runs with a leftover | leftovers gone after ms (min/med/max) | killed by probe | killGroup returned | kills (min/med/max) | checks (min/med/max) | kill and check results | killGroup ms (min/med/max) |';
const lines = [`### probe-killgroup: node ${process.version}, ${sw || `${process.platform} ${release()}`}, ${rounds} rounds`, '', head, `|${head.split('|').slice(1, -1).map(() => '---').join('|')}|`];
for (const [name, s] of Object.entries(stats)) {
  const gone = s.leftovers.filter((x) => x.goneMs !== null).map((x) => x.goneMs);
  const by = s.leftovers.filter((x) => x.killedByProbe !== 'no').length;
  const three = (xs) => (xs.length ? `${q(xs, 0)}/${q(xs, 0.5)}/${q(xs, 1)}` : '-');
  lines.push(`| ${name} | ${s.runs} | ${s.wrongStatus} | ${s.withLeftover} | ${three(gone)} | ${by} | ${count(s.result)} | ${three(s.kills)} | ${three(s.checks)} | ${count(s.codes)} | ${three(s.ms)} |`);
}
const table = lines.join('\n');
console.log(`\n${table}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
const bad = Object.entries(stats).filter(([name, s]) => !name.startsWith('control') && (s.withLeftover || s.wrongStatus));
const ctl = stats['control (no kill)'];
if (!ctl.withLeftover) console.log('probe: the control left nothing, so this run could not have seen a leftover');
process.exitCode = bad.length || !ctl.withLeftover ? 1 : 0;
