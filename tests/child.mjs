// spawnSync for the tests, with a time limit. A child process that never exits
// would otherwise hold its test file until CI cancels the whole job, and the
// log would name no test: node --test prints a file's results only when the
// file ends. In PR 2's CI this cost one job its full 10 minutes.
//
// After 60 seconds the child is killed and the test fails with an error that
// names the command, how its input came, and what it printed by then. The
// slowest child in these tests takes about a second.
import {spawn as nodeSpawn, spawnSync as nodeSpawnSync} from 'node:child_process';
import {closeSync, existsSync, mkdtempSync, openSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';

const LIMIT_MS = 60_000;

// On Linux and macOS each child runs in a process group of its own, and the
// whole group is killed with SIGKILL once the child ends or is killed, so that
// a process the child started and left running can't outlive its test. On
// Windows a child has no such group.
const GROUP = process.platform !== 'win32';
// One SIGKILL to the group is not always enough on macOS. A probe there (macOS
// 26.7.3, Node 22 and 24, 300 runs of each case, PR 59, closed) found the
// watcher's own sleep left alive in the group after the kill, in up to 91 of
// 300 runs of a command that can't be run: the watcher was forking that sleep
// as the kill came, the kernel's group kill passes over a process still being
// forked (XNU's killpg skips a P_REF_NEW process; read in the source for macOS
// 26.0 and 26.5, not for the 26.7.3 that ran), and the sleep lived on until its
// 0.2 s ended. So the group is killed again, with a wait of at least a
// millisecond between kills (on macOS a 1 ms wait often lasted several), until
// kill(-pid, 0) finds it empty, and no longer once 10 ms have passed since the
// first kill (the last round can end a little after that). The limit is short
// because kill(-pid, 0) also succeeds while a killed process waits to be
// reaped: where pid 1 is slow to reap (in the Linux container this was written
// in, killed processes stayed zombies past 300 ms), every child pays the whole
// 10 ms or a little more, with this thread blocked, and the answer is 'left'
// with nothing alive. So 'left' is not reported as a failure; a test that needs
// the group empty checks it with ps. The same happens after a child is killed
// at its time limit, whose own process is not reaped while this thread waits.
// EPERM, which a second kill gave in up to 28 of 300 runs there, and the check
// in about 10 to 35% of runs of this code, for a reason not yet known, counts
// as "still there". A probe of this code (PR 61, closed; 300 runs of each case
// on macOS 26.7.3 and Ubuntu, Node 22 and 24) left nothing in the group in any
// run; on macOS a call usually took 2 kills and 1 check, a median of 5.4 to 7
// ms, and reached the 10 ms limit in 13 of 2,400 runs, with nothing alive after
// any of them. The group is killed at least twice, at least a millisecond
// apart, even when the first check finds it empty or the first kill came after
// the limit (this thread can be held up between the two): a process still being
// forked may be passed over by the check as it is by the kill. killGroup
// returns 'gone', 'left' (the limit came first), or 'none' (no group). `kill`,
// `wait` and `now` are for the tests of this.
const KILL_MS = 10;
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function killGroup(pid, {group = GROUP, kill = process.kill.bind(process), wait = nap, now = () => performance.now(), limitMs = KILL_MS} = {}) {
  if (!group || !pid) return 'none';
  const end = now() + limitMs;
  for (let round = 0; ; round++) {
    let gone = false;
    try {
      kill(-pid, 'SIGKILL');
    } catch (e) {
      gone = e.code === 'ESRCH';
    }
    if (!gone) {
      try {
        kill(-pid, 0);
      } catch (e) {
        gone = e.code === 'ESRCH';
      }
    }
    if (gone && round > 0) return 'gone';
    if (round > 0 && now() >= end) return 'left';
    wait(1);
  }
}

// A group of its own also puts the child out of reach of a kill sent to this
// test's group, and killGroup runs only while this process lives. Codex's
// review of PR 53 (5aa25d3) found that a child then outlived a test file that
// a time limit stopped. So the child starts under WATCH: sh, given this
// process's pid, the system's sleep and ps, then the command. In the child's
// group, a subshell looks every 200 ms at the command's parent. It kills the
// whole group with SIGKILL, itself with it, once the command's parent is no
// longer this process (this process ended, and the command was given to
// another parent), or once ps can't find the command (it ended, and this
// process was gone before it could kill the group): ps then prints no number,
// and `[` fails on it as it does on a parent that isn't this one. Then sh runs the command
// in its own place (exec), so the command has the pid spawn gives, takes the
// signals sent to the child, and ends the way the result says. One
// difference: a command that can't be run is an exit code and a message on
// stderr, not spawn's error. A path (a command with a slash) where `[ -e ]`
// finds nothing (nothing there, or a folder on the way that is a file or
// can't be searched) is exit 127 and "<path>: not found", which WATCH writes
// itself before it starts the watcher: macOS's sh gave 126 for exec of a
// missing path in CI (Node 22 and 24, PR 53), where dash and bash 5 give 127.
// Its sh is bash 3.2, whose exec is thought to give 126 for any file it can't
// run, a missing one too; its source wasn't read here. A name with no slash
// that PATH doesn't find is sh's own 127 and message. A file or folder that
// is there but can't be run is sh's own 126. A script whose #! program is
// missing is sh's own 127 on dash and bash 5 (the fresh review of this fix
// ran it), and no test here checks it on macOS. sleep and ps are taken by their full paths, so a
// test's PATH can't take them away. Where either is missing, the child starts
// with no watcher, as before.
const WATCH = [
  'p=$1; s=$2; ps=$3; shift 3',
  'case $1 in */*) [ -e "$1" ] || { printf \'%s: not found\\n\' "$1" >&2; exit 127; } ;; esac',
  '(',
  '  while "$s" 0.2; do',
  '    q=$("$ps" -o ppid= -p $$)',
  '    [ $q -eq $p ] || kill -9 0',
  '  done',
  ') </dev/null >/dev/null 2>&1 &',
  'exec "$@"',
].join('\n');
const system = (name) => ['/usr/bin', '/bin'].map((d) => join(d, name)).find((p) => existsSync(p)) ?? null;
const TOOLS = GROUP ? {sleep: system('sleep'), ps: system('ps')} : {};
// The command and arguments a child is started with: under WATCH where it has
// a group of its own and both tools were found. A `shell` option is passed on
// as it came. A caller that asks for no group of its own (detached false)
// gets no watcher either: its kill would reach the caller's own group, the
// test file and its runner with it (the fresh review of this fix found that
// one). `tools` is for the tests of this.
export function watched(cmd, args, options = {}, tools = TOOLS) {
  if (!GROUP || options.shell || ('detached' in options && !options.detached) || !tools.sleep || !tools.ps) return [cmd, args];
  return ['/bin/sh', ['-c', WATCH, 'sh', String(process.pid), tools.sleep, tools.ps, cmd, ...args]];
}
// An argument past 80 characters is cut: a path keeps its end, which names the
// file, and anything else keeps its start.
const cut = (a) => {
  const s = String(a);
  if (s.length <= 80) return s;
  return isAbsolute(s) ? `...${s.slice(-77)}` : `${s.slice(0, 80)}...`;
};
const named = (cmd, args) => [cmd, ...args].map(cut).join(' ');

// On macOS, spawnSync can write all of a large input to the child's pipe and
// never close it. The child then waits for the end of its input until it is
// killed. In CI this killed seven hook children in four runs, on Node 22 and
// 24, each sent from about 80 KB to 1.5 MB. No Linux or Windows child was
// killed this way in the 43 runs since the 60 s limit came in
// (RS-T-lint-macos-hang in dev/release-state.md). So on macOS the input goes
// to a file, and the child reads that file as its stdin: a file always ends.
// Elsewhere it still goes through a pipe, as Claude Code and Codex send a hook
// its payload. `stdinFile` sets it either way, for the tests of this.
const FILE_INPUT = process.platform === 'darwin';
let dir = null;
let files = 0;
process.on('exit', () => {
  if (dir) rmSync(dir, {recursive: true, force: true});
});

// spawn, for a test that must act while the child runs. `done` resolves with
// {status, stdout} when it exits; after 60 seconds the child is killed and
// `done` rejects with an error that names the command. The close listener is
// attached at once, so a child that exits early is never missed.
export function spawn(cmd, args = [], options = {}) {
  const child = nodeSpawn(...watched(cmd, args, options), {stdio: ['pipe', 'pipe', 'pipe'], detached: GROUP, ...options});
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  const done = new Promise((resolve, reject) => {
    const limit = setTimeout(() => {
      child.kill('SIGKILL');
      killGroup(child.pid);
      reject(new Error(`a child process did not finish in ${LIMIT_MS / 1000} s and was killed: ${named(cmd, args)}`));
    }, LIMIT_MS);
    child.on('close', (status) => {
      clearTimeout(limit);
      killGroup(child.pid);
      resolve({status, stdout});
    });
  });
  return {child, done};
}

export function spawnSync(cmd, args = [], {stdinFile = FILE_INPUT, ...options} = {}) {
  const {input} = options;
  const bytes = input == null ? 0 : typeof input === 'string' ? Buffer.byteLength(input) : input.byteLength;
  let file = null;
  let fd = null;
  let run = options;
  if (stdinFile && input != null && options.stdio === undefined) {
    dir ??= mkdtempSync(join(tmpdir(), 'child-input-'));
    file = join(dir, `${++files}`);
    writeFileSync(file, input);
    fd = openSync(file, 'r');
    run = {...options, input: undefined, stdio: [fd, 'pipe', 'pipe']};
  }
  let r;
  try {
    r = nodeSpawnSync(...watched(cmd, args, run), {timeout: LIMIT_MS, killSignal: 'SIGKILL', detached: GROUP, ...run});
    killGroup(r.pid);
  } finally {
    if (fd !== null) closeSync(fd);
    if (file !== null) rmSync(file, {force: true});
  }
  if (r.error?.code === 'ETIMEDOUT') {
    const how = input == null ? 'none' : `${bytes} bytes ${fd === null ? 'through a pipe' : 'from a file'}`;
    const printed = (s) => String(s ?? '').length;
    throw new Error(
      `a child process did not finish in ${(options.timeout ?? LIMIT_MS) / 1000} s and was killed: ${named(cmd, args)}. ` +
        `Its input: ${how}. It printed ${printed(r.stdout)} characters to stdout and ${printed(r.stderr)} to stderr.`,
    );
  }
  return r;
}
