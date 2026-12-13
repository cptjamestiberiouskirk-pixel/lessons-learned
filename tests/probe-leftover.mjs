// A probe for PR 53, not a test: node --test does not pick this file up (its
// name matches none of the runner's default patterns). In run 49118745483 at
// 3ce2610, tests/child.test.mjs:126 failed on both macOS jobs: right after
// spawnSync returned, ps still listed a process in the child's group
// ("2886 R<" at line 160, the refused/126 case, on Node 22; "2749 S<" at line
// 153, the unnamed/127 case, on Node 24).
//
// This runs that test's cases many times through tests/child.mjs, the same
// code path, round by round so a slow moment of the machine falls on every
// case alike. For each process found in the child's group right after the
// helper returns, it prints the pid, state, nice, flags, comm, ppid and pgid,
// which process its parent is, and then watches it for up to 1000 ms:
// kill(pid, 0) every 1 ms on a timer, and ps one run after another, 1 ms
// apart (so ps looks come as often as ps can run): when ps stops listing it,
// whether it went through state Z, and what kill(pid, 0) said at each look.
//
// Two more kinds of run take child.mjs's own steps (watched, then node's
// spawnSync with the options child.mjs gives it, then the group kill) but keep
// what the group kill returned, which child.mjs's killGroup throws away:
// "kill1" kills once, as child.mjs does; "kill2" kills once more straight
// after.
//
// PROBE_ITERATIONS: runs of each case (default 300). PROBE_DEADLINE_S: no new
// round starts after this many seconds (default 480), so a slow machine still
// prints its summary inside the job's limit.
import {execFile, spawnSync as nodeSpawnSync} from 'node:child_process';
import {appendFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {release, tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {spawn, spawnSync, watched} from './child.mjs';

if (process.platform === 'win32') {
  console.log('Windows has no process groups: nothing to probe.');
  process.exit(0);
}

const N = Number(process.env.PROBE_ITERATIONS ?? 300);
const DEADLINE = Date.now() + 1000 * Number(process.env.PROBE_DEADLINE_S ?? 480);
const WATCH_MS = 1000;

// The same ps as the test's inGroup (found on PATH, -A), with more columns.
const COLS = 'pid=,ppid=,pgid=,stat=,nice=,flags=,comm=';
const ROW = /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.*)$/;
const parse = (line) => {
  const m = line.trim().match(ROW);
  return m ? {pid: +m[1], ppid: +m[2], pgid: +m[3], stat: m[4], nice: m[5], flags: m[6], comm: m[7]} : null;
};
const snapshot = () => nodeSpawnSync('ps', ['-A', '-o', COLS], {encoding: 'utf8'}).stdout.split('\n').map(parse).filter(Boolean);
const one = (pid) => {
  const r = nodeSpawnSync('ps', ['-o', 'stat=,ppid=,comm=', '-p', String(pid)], {encoding: 'utf8'});
  const m = r.stdout.trim().match(/^(\S+)\s+(\d+)\s+(.*)$/);
  return m ? {stat: m[1], ppid: +m[2], comm: m[3]} : null;
};
// The same look as `one`, without blocking the event loop.
const oneAsync = (pid) => new Promise((resolve) => {
  execFile('ps', ['-o', 'stat=,ppid=,comm=', '-p', String(pid)], {encoding: 'utf8'}, (_err, stdout) => {
    const m = String(stdout ?? '').trim().match(/^(\S+)\s+(\d+)\s+(.*)$/);
    resolve(m ? {stat: m[1], ppid: +m[2], comm: m[3]} : null);
  });
});
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return 'ok';
  } catch (e) {
    return e.code;
  }
};
// Only for a leftover still there after WATCH_MS: it is in a group this probe started.
const killOne = (pid) => {
  try {
    process.kill(pid, 'SIGKILL');
    return 'yes';
  } catch (e) {
    return e.code;
  }
};
const killGroup = (pid) => {
  try {
    process.kill(-pid, 'SIGKILL');
    return 'ok';
  } catch (e) {
    return e.code;
  }
};

const dir = mkdtempSync(join(tmpdir(), 'probe-leftover-'));
const plain = join(dir, 'not-runnable');
writeFileSync(plain, '#!/bin/sh\necho RANMARK\n', {mode: 0o644});
const EXIT7 = [process.execPath, ['-e', 'process.stdout.write(String(process.pid)); process.exitCode = 7;'], {encoding: 'utf8'}];
const UNNAMED = ['no-such-command-of-child-test', [], {encoding: 'utf8', env: {...process.env, PATH: dir}}];
const REFUSED = [plain, [], {encoding: 'utf8'}];
const FOLDER = [dir, [], {encoding: 'utf8'}];
const SIGNAL = "process.on('SIGTERM', () => { process.stdout.write('TERMMARK'); process.exit(5); }); process.stdout.write('READY'); setInterval(() => {}, 1000);";

// child.mjs's spawnSync steps (tests/child.mjs:141-144) with the kill's result kept.
const kept = (kills) => ([cmd, args, options]) => {
  const r = nodeSpawnSync(...watched(cmd, args, options), {timeout: 60_000, killSignal: 'SIGKILL', detached: true, ...options});
  const kill = [];
  for (let i = 0; i < kills; i++) kill.push(killGroup(r.pid));
  return {pid: r.pid, status: r.status, signal: r.signal, kill: kill.join('+') || 'none'};
};
const sync = (r) => ({pid: r.pid, status: r.status, signal: r.signal});

// Each case: how to run it once, the status it should end with, and at most
// how many rounds it runs in (all of them when not given). "control (no
// kill)" runs child.mjs's steps with no group kill, so its watcher is left
// on purpose: it shows the probe finds, names and times a leftover.
const CASES = [
  ['control (no kill)', () => kept(0)(['/bin/sh', ['-c', 'exit 0'], {encoding: 'utf8'}]), '0', 10],
  ['exit7 (line 129)', () => sync(spawnSync(...EXIT7)), '7'],
  ['term (line 130)', () => sync(spawnSync(process.execPath, ['-e', "process.kill(process.pid, 'SIGTERM')"])), 'SIGTERM'],
  ['spawn+SIGTERM (line 137)', async () => {
    const {child, done} = spawn(process.execPath, ['-e', SIGNAL]);
    await new Promise((resolve) => child.stdout.on('data', (d) => String(d).includes('READY') && resolve()));
    child.kill('SIGTERM');
    const {status} = await done;
    return {pid: child.pid, status, signal: null};
  }, '5'],
  ['none/127 (line 148)', () => sync(spawnSync(join(dir, 'no-such-command'), [], {encoding: 'utf8'})), '127'],
  ['unnamed/127 (line 153)', () => sync(spawnSync(...UNNAMED)), '127'],
  ['refused/126 (line 160)', () => sync(spawnSync(...REFUSED)), '126'],
  ['past/127 (line 163)', () => sync(spawnSync(join(plain, 'x'), [], {encoding: 'utf8'})), '127'],
  ['folder/126 (line 167)', () => sync(spawnSync(...FOLDER)), '126'],
  ['kill1 exit7', () => kept(1)(EXIT7), '7'],
  ['kill1 unnamed/127', () => kept(1)(UNNAMED), '127'],
  ['kill1 refused/126', () => kept(1)(REFUSED), '126'],
  ['kill1 folder/126', () => kept(1)(FOLDER), '126'],
  ['kill2 unnamed/127', () => kept(2)(UNNAMED), '127'],
  ['kill2 refused/126', () => kept(2)(REFUSED), '126'],
];

// Which process a leftover's parent is.
const parentOf = (p, snap, pgid) => {
  if (p.ppid === 1) return 'launchd/init (1)';
  if (p.ppid === process.pid) return 'this node';
  if (p.ppid === pgid) return 'the command (group leader)';
  const q = snap.find((x) => x.pid === p.ppid);
  if (!q) return 'not listed';
  if (q.pgid === pgid && /(^|\/)-?sh$/.test(q.comm)) return 'a sh in the group (the watcher)';
  return `other: ${q.comm}`;
};

// Watch the leftovers for up to WATCH_MS, then kill any still there.
// kill(pid, 0) runs on a 1 ms timer (deadMs: its first failure; kill0: what
// it returned, counted). ps runs one after another, 1 ms apart, without
// blocking that timer (goneMs: the first ps that no longer listed it; path:
// each change of state, comm or parent, with the ms it was first seen).
async function watch(leftovers) {
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  const track = leftovers.map((p) => ({pid: p.pid, path: [], sawZ: false, goneMs: null, deadMs: null, kill0: {}}));
  const tick = setInterval(() => {
    for (const t of track.filter((x) => x.goneMs === null)) {
      const k = alive(t.pid);
      t.kill0[k] = (t.kill0[k] ?? 0) + 1;
      if (k !== 'ok' && t.deadMs === null) t.deadMs = ms();
    }
  }, 1);
  let looks = 0;
  while (track.some((t) => t.goneMs === null) && ms() < WATCH_MS) {
    looks++;
    for (const t of track.filter((x) => x.goneMs === null)) {
      const s = await oneAsync(t.pid);
      if (!s) {
        t.goneMs = ms();
        continue;
      }
      if (s.stat.startsWith('Z')) t.sawZ = true;
      const label = `${s.stat}/${s.comm}/ppid ${s.ppid}`;
      if (t.path.at(-1)?.label !== label) t.path.push({label, ms: ms()});
    }
    await pause(1);
  }
  clearInterval(tick);
  const lookMs = looks ? ms() / looks : 0;
  for (const t of track.filter((x) => x.goneMs === null)) {
    t.killedByProbe = killOne(t.pid);
  }
  return {track, looks, lookMs: Math.round(lookMs * 10) / 10};
}

const stats = Object.fromEntries(CASES.map(([name]) => [name, {runs: 0, wrongStatus: 0, withLeftover: 0, leftovers: [], snapMs: [], kill: {}, zombiesOnly: 0}]));
const own = one(process.pid);
const nice = nodeSpawnSync('ps', ['-o', 'nice=', '-p', String(process.pid)], {encoding: 'utf8'}).stdout.trim();
const sw = nodeSpawnSync('sw_vers', [], {encoding: 'utf8'}).stdout?.trim().replace(/\s+/g, ' ') ?? '';
console.log(`probe: node ${process.version} ${process.arch}, ${process.platform} ${release()} ${sw}`);
console.log(`probe: this node is pid ${process.pid}, stat ${own?.stat}, nice ${nice}; ${N} runs of each of ${CASES.length} cases`);
// How a detached child looks to ps while it runs (an "s" in stat: a session leader).
const leader = nodeSpawnSync('/bin/sh', ['-c', 'ps -o pid=,pgid=,stat=,nice= -p $$'], {detached: true, encoding: 'utf8'}).stdout.trim();
console.log(`probe: a detached child, as ps lists itself (pid pgid stat nice): ${leader}`);

let rounds = 0;
for (let i = 0; i < N && Date.now() < DEADLINE; i++, rounds++) {
  for (const [name, run, want, most = N] of CASES) {
    if (i >= most) continue;
    const s = stats[name];
    const r = await run();
    const t0 = performance.now();
    const snap = snapshot();
    s.snapMs.push(performance.now() - t0);
    s.runs++;
    if (String(r.status ?? r.signal) !== want) s.wrongStatus++;
    if (r.kill) s.kill[r.kill] = (s.kill[r.kill] ?? 0) + 1;
    const group = snap.filter((p) => p.pgid === r.pid);
    const left = group.filter((p) => !p.stat.startsWith('Z'));
    if (!left.length) {
      if (group.length) s.zombiesOnly++;
      continue;
    }
    s.withLeftover++;
    const {track, looks, lookMs} = await watch(left);
    for (const p of left) {
      const t = track.find((x) => x.pid === p.pid);
      const rec = {
        case: name, round: i, pgid: r.pid, kill: r.kill ?? 'child.mjs (kept no result)',
        pid: p.pid, stat: p.stat, nice: p.nice, flags: p.flags, comm: p.comm, ppid: p.ppid, parent: parentOf(p, snap, r.pid),
        group: group.map((g) => `${g.pid} ${g.stat} ${g.comm} ppid ${g.ppid}`),
        goneMs: t.goneMs, deadMs: t.deadMs, sawZ: t.sawZ, kill0: t.kill0, path: t.path.map((x) => `${x.label}@${x.ms}`),
        killedByProbe: t.killedByProbe ?? 'no', looks, lookMs,
      };
      s.leftovers.push(rec);
      console.log(`LEFTOVER ${JSON.stringify(rec)}`);
    }
  }
}
rmSync(dir, {recursive: true, force: true});

const count = (xs) => Object.entries(xs.reduce((a, x) => ({...a, [x]: (a[x] ?? 0) + 1}), {})).map(([k, v]) => `${k}: ${v}`).join(', ') || '-';
// The smallest, the median or the largest of xs, rounded.
const q = (xs, f) => {
  if (!xs.length) return '-';
  const v = [...xs].sort((a, b) => a - b);
  return String(Math.round(f === 0 ? v[0] : f === 1 ? v.at(-1) : v[Math.floor(v.length / 2)]));
};
const head = '| case | runs | wrong status | runs with a leftover | only zombies | first stat | comm | parent | E in stat | went through Z | gone after ms (min/med/max) | still there at 1000 ms | kill() returned | ps -A took ms (med/max) |';
const lines = [
  `### probe-leftover: node ${process.version}, ${sw || release()}, ${rounds} rounds`,
  '',
  head,
  `|${head.split('|').slice(1, -1).map(() => '---').join('|')}|`,
];
for (const [name, s] of Object.entries(stats)) {
  const L = s.leftovers;
  const gone = L.filter((x) => x.goneMs !== null).map((x) => x.goneMs);
  lines.push(`| ${name} | ${s.runs} | ${s.wrongStatus} | ${s.withLeftover} | ${s.zombiesOnly} | ${count(L.map((x) => x.stat))} | ${count(L.map((x) => x.comm))} | ${count(L.map((x) => x.parent))} | ${L.filter((x) => x.stat.includes('E')).length} | ${L.filter((x) => x.sawZ).length} | ${gone.length ? `${q(gone, 0)}/${q(gone, 0.5)}/${q(gone, 1)}` : '-'} | ${L.filter((x) => x.goneMs === null).length} | ${count(Object.entries(s.kill).flatMap(([k, v]) => Array(v).fill(k)))} | ${q(s.snapMs, 0.5)}/${q(s.snapMs, 1)} |`);
}
const table = lines.join('\n');
console.log(`\n${table}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
