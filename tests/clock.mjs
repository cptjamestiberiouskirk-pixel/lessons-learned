// Test-only preload for the timing tests' two-clock check (tests/two-clock.mjs).
// Nothing that ships loads it. The timing tests start each hook child with it,
// through NODE_OPTIONS (--import), and only when LESSONS_TEST_CLOCK_FILE names
// a file. At exit it appends one JSON line to that file:
// - cpu_ms: the process's CPU time, user plus system, all its threads
//   (process.cpuUsage).
// - On Linux, rdMain_ms: the main thread's time spent waiting to run, the
//   second field of /proc/self/schedstat; null when that can't be read.
// It writes to a file, not to stderr, as the tests read the hook's stdout and
// stderr, and a line there would change what they check.
import {appendFileSync, readFileSync} from 'node:fs';

const file = process.env.LESSONS_TEST_CLOCK_FILE;
const once = Symbol.for('lessons-learned.test-clock');
// The guard keeps it to one line per process, even if it is imported twice
// under URLs that differ in a query, a hash or, on Windows, the case of the
// path, which Node caches apart.
if (file && !globalThis[once]) {
  globalThis[once] = true;
  process.on('exit', () => {
    const u = process.cpuUsage();
    const rec = {pid: process.pid, cpu_ms: (u.user + u.system) / 1000};
    if (process.platform === 'linux') {
      try {
        const wait = Number(readFileSync('/proc/self/schedstat', 'utf8').trim().split(/\s+/)[1]);
        rec.rdMain_ms = Number.isFinite(wait) ? wait / 1e6 : null;
      } catch {
        rec.rdMain_ms = null;
      }
    }
    appendFileSync(file, `${JSON.stringify(rec)}\n`);
  });
}
