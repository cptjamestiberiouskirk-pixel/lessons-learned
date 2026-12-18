// The two-clock growth check of the timing tests (Q252; dev/TESTING.md says
// why). The growth rule stays as it was: each size timed once in each of three
// rounds, in turn, its best kept, and the ratio past the fixed cost. It is
// applied to two clocks, and a test fails if either fails:
// - The CPU leg: the hook child's CPU time, which tests/clock.mjs writes.
// - The wall leg. On Linux: the wall time less the main thread's wait to run
//   (rdMain), in every sample; plain wall if rdMain can't be read, and the
//   line says so. On Windows and macOS: plain wall, judged only when each of
//   the three samples that set a size's best had a busy share under BUSY.
//   Otherwise the line says "not judged" and the CPU leg decides.
// A sample's busy share is the PC's: 1 - idle time / (CPUs x the sample's
// time), from os.cpus() before and after it.
import {existsSync, readFileSync, rmSync, statSync} from 'node:fs';
import {cpus, tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

export const FLOOR = 20;
export const BUSY = 0.9;
const SIZES = ['fixed', 'quarter', 'full'];

const PRELOAD = new URL('./clock.mjs', import.meta.url).href;
export const CLOCK_FILE = join(tmpdir(), `lessons-test-clock-${process.pid}-${randomUUID()}.jsonl`);
process.on('exit', () => rmSync(CLOCK_FILE, {force: true}));
export const CLOCK_ARGS = ['--import', PRELOAD];
// The env a timing test gives the hook child. NODE_OPTIONS carries the
// preload, as command() and edit() in tests/gate.test.mjs take an env and no
// args. A file URL holds no space, so it needs no quotes there.
export const CLOCK_ENV = {
  LESSONS_TEST_CLOCK_FILE: CLOCK_FILE,
  NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${PRELOAD}`].filter(Boolean).join(' '),
};

const idle = () => {
  const c = cpus();
  return {n: c.length, idle: c.reduce((x, k) => x + k.times.idle, 0)};
};

// One sample: calls fn, which runs the hook once and returns its wall time in
// ms, and adds up the clock lines the processes it started wrote. cpu is null
// when none wrote one; judge() then throws.
export function sample(fn) {
  const offset = existsSync(CLOCK_FILE) ? statSync(CLOCK_FILE).size : 0;
  const i0 = idle();
  const t0 = performance.now();
  const wall = fn();
  const span = performance.now() - t0;
  const i1 = idle();
  const text = existsSync(CLOCK_FILE) ? readFileSync(CLOCK_FILE).subarray(offset).toString('utf8') : '';
  const recs = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const sum = (k) => (recs.length && recs.every((r) => typeof r[k] === 'number') ? recs.reduce((n, r) => n + r[k], 0) : null);
  return {wall, cpu: sum('cpu_ms'), rdMain: sum('rdMain_ms'), procs: recs.length, busy: 1 - (i1.idle - i0.idle) / (i1.n * span)};
}

// The rule on one clock. f gives a sample's time, or null. withBase: the rule
// of the joined-assignments test (the divisor is also at least the fixed
// cost, and full over quarter must stay under 4).
function leg(S, f, withBase, floor) {
  const best = {};
  for (const size of SIZES) {
    let at = -1;
    S[size].forEach((s, i) => { if (at < 0 || f(s) < f(S[size][at])) at = i; });
    best[size] = S[size][at];
  }
  const base = f(best.fixed);
  const a = f(best.quarter);
  const b = f(best.full);
  const past = Math.max(0, b - base);
  const ratio = withBase ? past / Math.max(floor, base, a - base) : past / Math.max(floor, a - base);
  const grew = b / a;
  let shown = `quarter ${Math.round(a)} ms, full ${Math.round(b)} ms, fixed cost ${Math.round(base)} ms, ratio past it ${ratio.toFixed(1)}`;
  if (withBase) shown += ` (with FLOOR alone ${(past / Math.max(floor, a - base)).toFixed(1)}), full over quarter ${grew.toFixed(1)}`;
  const fails = withBase ? !(ratio < 8 && grew < 4) : !(ratio < 8);
  return {ratio, grew, shown, fails, best};
}

const two = (x) => (typeof x === 'number' ? x.toFixed(2) : String(x));

// Judges the samples of one shape: S holds 3 samples of each of fixed,
// quarter and full, in the order they were taken. Returns ratio and grew, each
// the larger over the legs judged, so a test's own assert (ratio < 8, and
// grew < 4 where it has that rule) fails when either leg fails, and shown,
// one line with both legs.
export function judge(S, {platform = process.platform, withBase = false, floor = FLOOR} = {}) {
  for (const size of SIZES) {
    if (!Array.isArray(S[size]) || S[size].length === 0) throw new Error(`two-clock: no ${size} samples`);
    S[size].forEach((s, i) => {
      if (typeof s.cpu !== 'number' || typeof s.wall !== 'number') {
        throw new Error(`two-clock: the ${size} sample of round ${i + 1} has no clock record (wall ${s.wall}, ${s.procs ?? 0} records). Start the hook with CLOCK_ENV from tests/two-clock.mjs, so tests/clock.mjs runs in it.`);
      }
    });
  }
  const cpu = leg(S, (s) => s.cpu, withBase, floor);
  let wall;
  let note;
  let judged = true;
  if (platform === 'linux') {
    if (SIZES.every((size) => S[size].every((s) => typeof s.rdMain === 'number'))) {
      wall = leg(S, (s) => s.wall - s.rdMain, withBase, floor);
      note = `wall minus run-queue wait: rdMain of its best ${SIZES.map((size) => Math.round(wall.best[size].rdMain)).join(', ')} ms`;
    } else {
      wall = leg(S, (s) => s.wall, withBase, floor);
      note = 'plain wall: rdMain not readable';
    }
  } else {
    wall = leg(S, (s) => s.wall, withBase, floor);
    const busy = SIZES.map((size) => wall.best[size].busy);
    judged = busy.every((x) => typeof x === 'number' && x < BUSY);
    note = `${judged ? 'judged' : 'not judged'} (busy share of its best ${busy.map(two).join(', ')}; judged under ${BUSY})`;
  }
  const legs = judged ? [cpu, wall] : [cpu];
  const ratio = Math.max(...legs.map((l) => l.ratio));
  const grew = Math.max(...legs.map((l) => l.grew));
  const failed = [cpu.fails ? 'cpu' : null, judged && wall.fails ? 'wall' : null].filter(Boolean);
  const shown = `wall: ${wall.shown}, ${note}; cpu: ${cpu.shown}; failed: ${failed.length ? failed.join(' and ') : 'none'}`;
  return {ratio, grew, shown, failed, judged, cpu, wall};
}
