// The mutant list in dev/mutants.mjs must match dev/tap.mjs as it is now:
// each mutant's text is in tap.mjs exactly once, so a change to tap.mjs that
// moves a mutant's text fails here, not only when the slow runner runs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MUTANTS, misplaced} from '../dev/mutants.mjs';

test('each mutant changes text that is in dev/tap.mjs exactly once', () => {
  assert.deepEqual(misplaced(), []);
});

test('each mutant has a name, a reason and a change, and no two share a name', () => {
  const names = new Set();
  for (const m of MUTANTS) {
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

// The runner stopped with SIGTERM while a test run goes stops that run and
// every process it started, and removes its folder, so nothing is left.
test('the runner stopped with SIGTERM leaves no test run going and no folder', {skip: process.platform === 'win32' && 'no process groups on Windows'}, async () => {
  const {spawn} = await import('node:child_process');
  const {mkdtempSync, readdirSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const temp = mkdtempSync(join(tmpdir(), 'mutants-stop-'));
  const env = {...process.env, TMPDIR: temp};
  delete env.NODE_TEST_CONTEXT;
  const runner = spawn(process.execPath, ['dev/mutants.mjs', MUTANTS[0][0]], {cwd: new URL('..', import.meta.url), env, stdio: 'ignore'});
  const pause = (ms) => new Promise((go) => setTimeout(go, ms));
  for (let i = 0; i < 100 && !readdirSync(temp).length; i++) await pause(50);
  assert.equal(readdirSync(temp).length, 1, 'the runner made one folder for its first run');
  await pause(500);
  const ended = new Promise((go) => runner.on('close', (status, signal) => go({status, signal})));
  runner.kill('SIGTERM');
  assert.deepEqual(await ended, {status: 130, signal: null});
  await pause(200);
  assert.deepEqual(readdirSync(temp), []);
  const {spawnSync} = await import('node:child_process');
  const ps = spawnSync('ps', ['-A', '-o', 'args='], {encoding: 'utf8'});
  assert.equal(ps.stdout.split('\n').filter((l) => l.includes(temp)).length, 0, 'no process runs a mutant from its folder');
  rmSync(temp, {recursive: true, force: true});
});
