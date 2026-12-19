// The two-clock growth check of the timing tests (tests/two-clock.mjs), on
// made-up samples, and its preload (tests/clock.mjs) in one real child.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from './child.mjs';
import {BUSY, CLOCK_ENV, judge, sample} from './two-clock.mjs';

// Three rounds of each size. Each size is [wall, cpu] or [wall, cpu, busy,
// rdMain], used for all three of its samples unless `rounds` overrides one.
const samples = (sizes, rounds = {}) => Object.fromEntries(Object.entries(sizes).map(([size, [wall, cpu, busy = 0.1, rdMain = null]]) => [
  size,
  [0, 1, 2].map((r) => ({wall, cpu, busy, rdMain, procs: 1, ...(rounds[size]?.[r] ?? {})})),
]));
// The wall grows 18 times past the fixed cost, the CPU time 3.5 times.
const WALL_GROWS = {fixed: [100, 50], quarter: [150, 70], full: [1000, 120]};

test('two-clock: the CPU leg failing fails the check, while the wall leg passes', () => {
  const S = samples({fixed: [100, 50], quarter: [150, 70], full: [300, 500]});
  const g = judge(S, {platform: 'win32'});
  assert.equal(g.wall.ratio, 4);
  assert.equal(g.cpu.ratio, 22.5);
  assert.equal(g.ratio, 22.5);
  assert.deepEqual(g.failed, ['cpu']);
  assert.match(g.shown, /failed: cpu$/);
});

test('two-clock: the wall leg failing fails the check, while the CPU leg passes', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const g = judge(samples(WALL_GROWS), {platform});
    assert.equal(g.cpu.ratio, 3.5, platform);
    assert.equal(g.ratio, 18, platform);
    assert.deepEqual(g.failed, ['wall'], platform);
  }
});

test('two-clock: on Windows and macOS a busy share of 0.9 or more leaves the wall leg not judged, and the CPU leg decides', () => {
  assert.equal(BUSY, 0.9);
  for (const platform of ['win32', 'darwin']) {
    for (const size of ['fixed', 'quarter', 'full']) {
      const S = samples(WALL_GROWS, {[size]: [{busy: 0.9}, {busy: 0.9}, {busy: 0.95}]});
      const g = judge(S, {platform});
      assert.equal(g.judged, false, `${platform} ${size}`);
      assert.equal(g.ratio, 3.5, `${platform} ${size}`);
      assert.deepEqual(g.failed, [], `${platform} ${size}`);
      assert.match(g.shown, /not judged \(busy share of its best/, `${platform} ${size}`);
    }
  }
});

test('two-clock: a busy share just under 0.9 on every best sample is judged', () => {
  const S = samples({fixed: [100, 50, 0.899], quarter: [150, 70, 0.899], full: [1000, 120, 0.899]});
  const g = judge(S, {platform: 'win32'});
  assert.equal(g.judged, true);
  assert.equal(g.ratio, 18);
  assert.deepEqual(g.failed, ['wall']);
});

test('two-clock: the busy share that counts is that of the sample that set the best', () => {
  // The full size's best wall is round 2, at a busy share of 0.1; the busy
  // rounds 1 and 3 were slower and don't count.
  const S = samples(WALL_GROWS, {full: [{wall: 1200, busy: 0.99}, {busy: 0.1}, {wall: 1100, busy: 0.99}]});
  const g = judge(S, {platform: 'win32'});
  assert.equal(g.judged, true);
  assert.equal(g.ratio, 18);
  // And busy on the best one leaves it not judged.
  const h = judge(samples(WALL_GROWS, {full: [{wall: 1200, busy: 0.1}, {busy: 0.99}, {wall: 1100, busy: 0.1}]}), {platform: 'win32'});
  assert.equal(h.judged, false);
  assert.equal(h.ratio, 3.5);
});

test('two-clock: on Linux the wall leg takes off the main thread\'s wait to run, and ignores the busy share', () => {
  // The full runs waited 850 ms to run: 1000 - 850 = 150 ms, no growth.
  const S = samples({fixed: [100, 50, 0.99, 0], quarter: [150, 70, 0.99, 0], full: [1000, 120, 0.99, 850]});
  const g = judge(S, {platform: 'linux'});
  assert.equal(g.judged, true);
  assert.equal(g.wall.ratio, 1);
  assert.equal(g.ratio, 3.5);
  assert.deepEqual(g.failed, []);
  assert.match(g.shown, /wall minus run-queue wait: rdMain of its best 0, 0, 850 ms/);
  // With no rdMain the plain wall is used, and the line says so.
  const p = judge(samples(WALL_GROWS), {platform: 'linux'});
  assert.equal(p.ratio, 18);
  assert.match(p.shown, /plain wall: rdMain not readable/);
});

test('two-clock: joined assignments\' rule takes the larger ratio and full over quarter over the judged legs', () => {
  // Wall: past 900 over max(20, 100, 50) = 9, full over quarter 6.7. CPU:
  // past 70 over max(20, 50, 20) = 1.4, full over quarter 1.7.
  const g = judge(samples(WALL_GROWS), {platform: 'win32', withBase: true});
  assert.equal(g.ratio, 9);
  assert.equal(g.grew, 1000 / 150);
  assert.deepEqual(g.failed, ['wall']);
  assert.match(g.shown, /with FLOOR alone 18\.0\), full over quarter 6\.7/);
});

test('two-clock: a sample with no clock record throws, and never drops the CPU leg', () => {
  const S = samples(WALL_GROWS, {quarter: [{}, {cpu: null, procs: 0}, {}]});
  assert.throws(() => judge(S, {platform: 'win32'}), /the quarter sample of round 2 has no clock record/);
  // A real sample that started no process with the preload has none.
  const none = sample(() => 5);
  assert.equal(none.cpu, null);
  assert.equal(none.procs, 0);
});

test('two-clock: the preload writes one record for a child started with CLOCK_ENV', () => {
  const s = sample(() => {
    const started = performance.now();
    const r = spawnSync(process.execPath, ['-e', 'let x = 0; for (let i = 0; i < 1e6; i++) x += i;'], {encoding: 'utf8', env: {...process.env, ...CLOCK_ENV}});
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    return performance.now() - started;
  });
  assert.equal(s.procs, 1);
  assert.ok(s.cpu > 0, `cpu ${s.cpu}`);
  assert.equal(typeof s.busy, 'number');
  if (process.platform === 'linux') assert.equal(typeof s.rdMain, 'number');
  else assert.equal(s.rdMain, null);
});
