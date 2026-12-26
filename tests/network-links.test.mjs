// Tests that no hook follows a link in a repo to a network path. On Windows the
// system contacts the host as soon as such a link is followed, whatever the hook
// does with the answer, so each test reads the file system calls the hook made
// (tests/fs-log.cjs) and not only what it answered. The link itself may be
// looked at (lstat, readlink); nothing else may touch it, a name below it, or
// its target.
//
// Each case runs with a made-up link, on every system, and with a real one
// where the system lets the test make it. Windows needs a right for that, so the
// test skips there without it. A junction can't stand in: Windows doesn't
// follow one to a network path.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from './child.mjs';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {can, NO_FOLDER_LINKS, REFUSED} from './links.mjs';

const TESTS = dirname(fileURLToPath(import.meta.url));
const HOOKS = resolve(TESTS, '../plugins/lessons-learned/hooks');
const WIN = process.platform === 'win32';
const FILES = {
  done: process.env.LESSONS_DONE_SCRIPT || join(HOOKS, 'done-gate.mjs'),
  scope: process.env.LESSONS_SCOPE_SCRIPT || join(HOOKS, 'scope-check.mjs'),
  gate: process.env.LESSONS_GATE_SCRIPT || join(HOOKS, 'lessons-gate.mjs'),
  lint: process.env.LESSONS_LINT_HOOK || join(HOOKS, 'lessons-lint.mjs'),
};
// A name that never resolves (RFC 6761), so a run of old code reaches no one.
const SHARE = WIN ? '\\\\host.invalid\\share\\x' : '//host.invalid/share/x';
const PLAYBOOK = ['# PLAYBOOK', '', '## The lessons check', '', '1. Look.', '', '## The done gate', '', '- `npm test`', '', '## Text for the user or a session', '', '- `waiting.md`', ''].join('\n');

const folders = [];
after(() => folders.forEach((f) => rmSync(f, {recursive: true, force: true})));
function scratch() {
  const d = mkdtempSync(join(tmpdir(), 'network-links-'));
  folders.push(d);
  return realpathSync.native(d);
}
function makeRepo() {
  const root = join(scratch(), 'repo');
  for (const d of ['.git', 'src']) mkdirSync(join(root, d), {recursive: true});
  writeFileSync(join(root, 'PLAYBOOK.md'), PLAYBOOK);
  writeFileSync(join(root, 'LESSONS.md'), '# LESSONS\n');
  writeFileSync(join(root, 'src/a.js'), '');
  return root;
}

// The hook's answer and its calls, each [function, path].
function run(hook, payload, fake = {}) {
  const log = join(scratch(), 'calls.jsonl');
  writeFileSync(log, '');
  const env = {...process.env, NODE_OPTIONS: `--require "${join(TESTS, 'fs-log.cjs').replaceAll('\\', '/')}"`, FS_LOG: log, FS_FAKE: JSON.stringify(fake)};
  for (const k of ['LESSONS_GATE', 'LESSONS_DONE_GATE', 'LESSONS_SCOPE_CHECK']) delete env[k];
  const r = spawnSync(process.execPath, [FILES[hook]], {input: JSON.stringify(payload), encoding: 'utf8', env});
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return {out: r.stdout, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))};
}
function transcript(root, ...calls) {
  const records = [{type: 'user', message: {role: 'user', content: 'go'}, turnPosition: {turn: 1}}];
  calls.forEach(([name, input, result], k) => {
    records.push({type: 'assistant', cwd: root, message: {role: 'assistant', content: [{type: 'tool_use', id: `t${k}`, name, input}]}});
    records.push({type: 'user', cwd: root, message: {role: 'user', content: [{type: 'tool_result', tool_use_id: `t${k}`, content: 'ok'}]}, ...result});
  });
  const f = join(scratch(), 'transcript.jsonl');
  writeFileSync(f, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return f;
}
const base = (root, more) => ({session_id: 's', prompt_id: 'p', cwd: root, transcript_path: transcript(root), ...more});
const stop = (root, call, cwd = root) => base(root, {cwd, hook_event_name: 'Stop', stop_hook_active: false, transcript_path: transcript(root, call)});
const pre = (root, tool_name, tool_input, cwd = root) => base(root, {cwd, hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't9'});
const edit = (file) => ({file_path: file, old_string: 'a', new_string: 'b'});
const post = (root, file) => ({...pre(root, 'Edit', edit(file)), hook_event_name: 'PostToolUse'});
const edited = (file) => ['Edit', edit(file)];
const shell = (file) => ['Bash', {command: 'x'}, {toolUseResult: {bashEditDiff: {changedFiles: [file], createdFiles: [file]}}}];
const ASK = {message: 'Delete the branch now.'};

// The hook, the case, the link's place in the repo, and the payload.
const CASES = [
  ['done', 'a PLAYBOOK.md that is a link', 'PLAYBOOK.md', (root) => stop(root, edited(join(root, 'src/a.js')))],
  ['done', 'a link a shell command made', 'src/new', (root) => stop(root, shell(join(root, 'src/new')))],
  ['done', 'a changed file below a link', 'src/new', (root) => stop(root, shell(join(root, 'src/new/deep/a.js')))],
  ['done', 'an edit below a link', 'out', (root) => stop(root, edited(join(root, 'out/a.js')))],
  ['done', 'a session folder below a link', 'out', (root) => stop(root, edited(join(root, 'src/a.js')), join(root, 'out/deep'))],
  ['scope', 'a PLAYBOOK.md that is a link', 'PLAYBOOK.md', (root) => pre(root, 'SendMessage', ASK)],
  ['scope', 'a session folder that is a link', 'out', (root) => pre(root, 'SendMessage', ASK, join(root, 'out'))],
  ['scope', 'a named file that is a link', 'waiting.md', (root) => pre(root, 'Write', {file_path: join(root, 'waiting.md'), content: ASK.message})],
  ['scope', 'a named file below a link', 'out', (root) => pre(root, 'Write', {file_path: join(root, 'out/waiting.md'), content: ASK.message})],
  ['gate', 'an edit of a link', 'src/new', (root) => pre(root, 'Edit', edit(join(root, 'src/new')))],
  ['gate', 'an edit below a link', 'out', (root) => pre(root, 'Edit', edit(join(root, 'out/deep/a.js')))],
  ['gate', 'a commit in a link', 'out', (root) => pre(root, 'Bash', {command: 'cd out && git commit -m x'})],
  ['gate', 'a PLAYBOOK.md that is a link', 'PLAYBOOK.md', (root) => pre(root, 'Edit', edit(join(root, 'src/a.js')))],
  ['lint', 'an edit of a link', 'CLAUDE.md', (root) => post(root, join(root, 'CLAUDE.md'))],
  ['lint', 'an edit below a link', 'out', (root) => post(root, join(root, 'out/CLAUDE.md'))],
];

const fold = (p) => {
  const s = p.replaceAll('\\', '/');
  return WIN || process.platform === 'darwin' ? s.toLowerCase() : s;
};
// The link was looked at, and only looked at.
function assertNotFollowed({calls}, link) {
  const at = fold(link);
  const seen = calls.filter(([, p]) => fold(p) === at).map(([name]) => name);
  assert.ok(seen.includes('lstatSync'), 'the link was never looked at: the case tests nothing');
  assert.deepEqual(seen.filter((name) => name !== 'lstatSync' && name !== 'readlinkSync'), [], 'the link was followed');
  assert.deepEqual(calls.filter(([, p]) => fold(p).startsWith(`${at}/`) || /^\/\/|host\.invalid/.test(fold(p))), [], 'a path behind the link was looked up');
}

for (const [hook, what, place, payload] of CASES) {
  test(`${hook}: ${what} to a share is not followed (made-up link)`, () => {
    const root = makeRepo();
    const link = join(root, place);
    const r = run(hook, payload(root), {links: {[link]: SHARE}});
    assertNotFollowed(r, link);
    assert.equal(r.out, '');
  });
  test(`${hook}: ${what} to a share is not followed (real link)`, (t) => {
    const root = makeRepo();
    const link = join(root, place);
    rmSync(link, {force: true});
    try {
      // With a type given, Node doesn't look the target up to find one.
      symlinkSync(SHARE, link, /\.md$/.test(place) ? 'file' : 'dir');
    } catch (e) {
      if (!REFUSED.includes(e.code)) throw e;
      return t.skip(`this system refuses the link (${e.code})`);
    }
    const r = run(hook, payload(root));
    assertNotFollowed(r, link);
    assert.equal(r.out, '');
  });
}
test('a link to a link to a share, and one to a device path, are not followed', () => {
  for (const target of [SHARE, ...(WIN ? ['\\??\\GLOBALROOT\\Device\\Mup\\host.invalid\\share', '\\\\?\\UNC\\host.invalid\\share', '//host.invalid/share'] : [])]) {
    const root = makeRepo();
    const [near, far] = [join(root, 'near'), join(root, 'src/far')];
    const r = run('done', stop(root, edited(join(root, 'near/a.js'))), {links: {[near]: join('src', 'far'), [far]: target}});
    assertNotFollowed(r, near);
    assertNotFollowed(r, far);
    assert.equal(r.out, '');
  }
});

// ---- Links on this computer still work -------------------------------------------

test('done: a session in a link to the repo, and an edit through a link in it, still ask', {skip: !can.folderLink && NO_FOLDER_LINKS}, () => {
  const root = makeRepo();
  const other = join(dirname(root), 'other');
  symlinkSync(root, other, 'junction');
  symlinkSync(join(root, 'src'), join(root, 'near'), 'junction');
  assert.match(run('done', stop(root, edited(join(root, 'src/a.js')), other)).out, /`src\/a\.js`/);
  assert.match(run('done', stop(root, edited(join(root, 'near/b.js')))).out, /`src\/b\.js`/);
});
test('Windows: a folder above the repo that a sandbox hides is taken as a plain one, and one in the repo is not', {skip: !WIN && 'Windows only'}, () => {
  const root = makeRepo();
  assert.match(run('done', stop(root, edited(join(root, 'src/a.js'))), {denied: [dirname(root)]}).out, /`src\/a\.js`/);
  const out = join(root, 'out');
  const {calls} = run('done', stop(root, edited(join(out, 'deep/a.js'))), {denied: [out]});
  assert.ok(calls.some(([, p]) => p === out));
  assert.deepEqual(calls.filter(([, p]) => fold(p).startsWith(`${fold(out)}/`)), []);
});

// The helpers, taken from the hook's text: a hook file runs when it is imported.
const textOf = (hook) => readFileSync(FILES[hook], 'utf8').replaceAll('\r\n', '\n');
const piece = (text, name) => new RegExp(`^function ${name}\\([^]*?^}$`, 'm').exec(text)?.[0];
test('the four hooks walk a path with the same text', () => {
  for (const name of ['follow', 'realOf']) {
    const mine = piece(textOf('done'), name);
    assert.ok(mine, name);
    for (const hook of ['scope', 'gate', 'lint']) assert.equal(piece(textOf(hook), name), mine, `${name} in ${hook}`);
  }
});
test('property: for links on this computer, the hooks give the real path the system gives', {skip: !can.folderLink && NO_FOLDER_LINKS}, async () => {
  const text = textOf('done');
  const copy = join(scratch(), 'walk.mjs');
  writeFileSync(copy, [
    "import {lstatSync, readlinkSync, realpathSync} from 'node:fs';", "import {dirname, isAbsolute, join, resolve} from 'node:path';",
    ...['unc', 'withSep'].map((n) => new RegExp(`^const ${n} = .*$`, 'm').exec(text)[0]), ...['findRoot', 'follow', 'realOf'].map((n) => piece(text, n)), 'export {realOf};',
  ].join('\n'));
  const {realOf} = await import(pathToFileURL(copy).href);
  let seed = 20261226;
  const pick = (from) => from[(seed = (seed * 48271) % 2147483647) % from.length];
  const system = (p) => {
    try {
      return realpathSync.native(p);
    } catch {
      return null;
    }
  };
  const NAMES = ['a', 'a', 'b', 'b', 'c', 'gone'];
  let found = 0;
  let none = 0;
  for (let round = 0; round < 25; round++) {
    const top = scratch();
    const some = () => Array.from({length: pick([1, 1, 2, 3])}, () => pick(NAMES));
    for (let k = 0; k < 12; k++) {
      const at = join(top, ...some().filter((n) => n !== 'gone'));
      try {
        if (k % 2) {
          mkdirSync(dirname(at), {recursive: true});
          // A relative target only where the link is a plain one, not a junction.
          symlinkSync(WIN || k % 4 === 1 ? join(top, ...some()) : pick(['../', './', '']) + some().join('/'), at, 'junction');
        } else mkdirSync(at, {recursive: true});
      } catch {} // the name is taken, or lies below a link to nothing
    }
    for (let k = 0; k < 40; k++) {
      const path = join(top, ...some());
      const want = system(path);
      assert.equal(realOf(path), want, path);
      if (want === null) none++;
      else found++;
    }
  }
  assert.ok(found > 50 && none > 50, `${found} found, ${none} not: too few of one kind`);
});
