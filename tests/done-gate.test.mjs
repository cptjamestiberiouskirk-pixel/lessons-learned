// Tests for plugins/lessons-learned/hooks/done-gate.mjs, the Stop hook that
// asks once for a test run when a turn changed code and ran no listed test
// command. Each test builds a repo and a transcript in a temp folder and runs
// the hook as Claude Code does: the payload on stdin, a block on stdout.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from './child.mjs';
import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(ROOT, 'plugins/lessons-learned');
const HOOK = process.env.LESSONS_DONE_SCRIPT || join(PLUGIN, 'hooks/done-gate.mjs');
const WIN = process.platform === 'win32';
const reason = (list) =>
  `Done gate (PLAYBOOK.md, 'The done gate'): this turn changed code files (${list}) and ran none of the test commands that section lists. Run the one that covers the change, or say in your reply why it was not run. This is asked once: the next stop passes. To turn this check off: LESSONS_DONE_GATE=off (see the lessons-learned README).`;
const COMMANDS = ['- `node dev/unit-tests.mjs`', '- `npm test`', '- `node --test tests/`', '- `pwsh -NoProfile -File dev/check.ps1`'];
const FOLDERS = ['- `src/`', '- `tests/`'];
const playbook = (items = [...COMMANDS, ...FOLDERS]) => ['# PLAYBOOK', '', '## The done gate', '', 'Turn off with `echo off`. The lists:', '', ...items, '', '## Next', '', '- `echo next`', ''].join('\n');

const folders = [];
after(() => folders.forEach((f) => rmSync(f, {recursive: true, force: true})));
function scratch() {
  const d = mkdtempSync(join(tmpdir(), 'done-gate-'));
  folders.push(d);
  return realpathSync.native(d);
}
function makeRepo(text = playbook()) {
  const root = join(scratch(), 'repo');
  for (const d of ['.git', 'src', 'tests', 'docs']) mkdirSync(join(root, d), {recursive: true});
  if (text !== null) writeFileSync(join(root, 'PLAYBOOK.md'), text);
  return root;
}

// A transcript, a record a line, as Claude Code 2.1.354 writes them.
let n = 0;
function turn(root) {
  const records = [];
  const add = (r) => (records.push({isSidechain: false, cwd: root, sessionId: 'sess-1', ...r}), t);
  const t = {
    records,
    add,
    prompt: (text = 'go', extra = {}) => add({type: 'user', message: {role: 'user', content: text}, turnPosition: {turn: ++n}, turnOrigin: 'human', origin: {kind: 'human'}, ...extra}),
    notice: () => t.prompt('<task-notification>done</task-notification>', {turnOrigin: 'task_notification', origin: {kind: 'task-notification'}}),
    use: (name, input, id, extra = {}) => add({type: 'assistant', message: {role: 'assistant', content: [{type: 'tool_use', id, name, input}]}, ...extra}),
    result: (id, content = 'ok', extra = {}, block = {}) => add({type: 'user', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: id, content, ...block}]}, ...extra}),
    call: (name, input, content, extra, block) => {
      const id = `toolu_${++n}`;
      return t.use(name, input, id).result(id, content, extra, block);
    },
    edit: (file = 'src/a.js', name = 'Edit') => t.call(name, {[name === 'NotebookEdit' ? 'notebook_path' : 'file_path']: file.includes(':') || file.startsWith('/') ? file : join(root, file)}),
    sh: (command, extra, block, content) => t.call('Bash', {command}, content, extra, block),
    ps: (command) => t.call('PowerShell', {command}),
    text: () => ['', ...records.map((r) => JSON.stringify(r))].join('\n').slice(1) + '\n',
  };
  return t;
}
const save = (text) => {
  const f = join(scratch(), 'transcript.jsonl');
  writeFileSync(f, text);
  return f;
};
function hook(payload, env = {}) {
  const e = {...process.env, ...env};
  if (!('LESSONS_DONE_GATE' in env)) delete e.LESSONS_DONE_GATE;
  const r = spawnSync(process.execPath, [HOOK], {input: typeof payload === 'string' ? payload : JSON.stringify(payload), encoding: 'utf8', env: e});
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ['decision', 'reason']);
  assert.equal(out.decision, 'block');
  return out.reason;
}
const stop = (root, t, extra = {}, env = {}) =>
  hook({session_id: 'sess-1', transcript_path: typeof t === 'string' ? t : save(t.text()), cwd: root, prompt_id: 'prompt-1', hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.', ...extra}, env);
// Runs `make` in a fresh repo and says what the hook answered.
const after1 = (make, text) => {
  const root = makeRepo(text);
  return stop(root, make(turn(root).prompt(), root));
};
const A = reason('`src/a.js`');

// ---- It asks -------------------------------------------------------------------

for (const name of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
  test(`asks after a code change with ${name} and no test`, () => assert.equal(after1((t) => t.edit('src/a.js', name)), A));
}
test('names three files in the order they changed, and counts the rest and the odd names', () => {
  assert.equal(after1((t) => t.edit('src/c.js').edit('src/b.js').edit('src/c.js').edit('src/a.js').edit('src/d.js').edit('src/run `x`.js')), reason('`src/b.js`, `src/c.js`, `src/a.js` and 2 more'));
  assert.equal(after1((t) => t.edit('src/run this.js')), reason('1 with a name not shown'));
});
test('asks after a shell change that Claude Code recorded, also when the command failed', () => {
  for (const key of ['changedFiles', 'createdFiles']) {
    assert.equal(after1((t, root) => t.sh('sed -i s/a/b/ src/a.js', {toolUseResult: {bashEditDiff: {[key]: [join(root, 'src/a.js')]}}})), A);
  }
  assert.equal(after1((t, root) => t.sh('sed -i s/a/b/ src/a.js; exit 3', {toolUseResult: {bashEditDiff: {changedFiles: [join(root, 'src/a.js')]}}}, {is_error: true}, 'Exit code 3')), A);
});
// The record of a failed command that changed files, as Claude Code 2.1.354
// wrote it: every key is kept, and text and paths are replaced. The list is on
// the record, and toolUseResult is the error's text.
test('asks after a failed shell command whose changes are on the record itself', () => {
  const failed = (root, lists, more = {}) => ({
    promptId: 'p', uuid: 'u', timestamp: '2026-12-26T00:00:00.000Z', toolUseResult: 'Error: Exit code 1', sandboxed: false, sourceToolAssistantUUID: 'u0',
    bashEditDiff: {files: [], moreFiles: 1, ...lists, shared: true, screened: true},
    permissionDecision: {decision: 'accept', source: 'config', reasonType: 'rule'}, userType: 'external', entrypoint: 'cli', version: '2.1.354', gitBranch: 'main', slug: 's', dataFlowOn: true, ...more,
  });
  const ran = (lists, more) => after1((t, root) => t.sh('node build.mjs', failed(root, lists(join(root, 'src/a.js')), more), {is_error: true}, 'Exit code 1'));
  assert.equal(ran((f) => ({changedFiles: [f], createdFiles: [f]})), A);
  assert.equal(ran((f) => ({changedFiles: [f], changedLines: [{added: 1, removed: 0}]})), A);
  assert.equal(ran(() => ({unavailable: true})), null);
  assert.equal(ran((f) => ({changedFiles: [f]}), {toolDenialKind: 'permission-rule'}), null);
});
test('names the files of one shell call in the order Claude Code lists them, after those of earlier calls', () => {
  const lists = (root, changed, created) => ({toolUseResult: {bashEditDiff: {changedFiles: changed.map((f) => join(root, f)), createdFiles: created.map((f) => join(root, f))}}});
  assert.equal(after1((t, root) => t.sh('x', lists(root, ['src/b.js', 'src/a.js', 'src/c.js'], ['src/b.js']))), reason('`src/b.js`, `src/a.js`, `src/c.js`'));
  assert.equal(after1((t, root) => t.edit('src/z.js').sh('x', lists(root, ['src/b.js', 'src/a.js'], []))), reason('`src/z.js`, `src/b.js`, `src/a.js`'));
});
test('asks when the test ran in an earlier turn, or before a background notice', () => {
  assert.equal(after1((t) => t.sh('npm test').prompt('next').edit()), A);
  assert.equal(after1((t) => t.sh('npm test').notice().edit()), A);
});
test('a turn is told without prompt_id too', () => {
  const root = makeRepo();
  const t = turn(root).sh('npm test').add({type: 'user', message: {role: 'user', content: 'go'}}).edit();
  assert.equal(stop(root, t, {prompt_id: undefined}), A);
});

// ---- Which command is a test ---------------------------------------------------

const RUNS = [
  'npm test', 'npm test -- --watch=false', 'cd src && npm test', 'npm test 2>&1 | tail -5', 'npm test>out.txt', 'CI=1 npm test', 'timeout 60 npm test', 'env CI=1 npm test',
  'if npm test; then echo ok; fi', 'x=$(npm test)', 'echo "$(npm test)"', "bash -c 'cd . && npm test'", 'pwsh -NoProfile -Command "npm test"', 'cmd /c "npm test"',
  'node ./dev/unit-tests.mjs boat', '"node.exe" "dev/unit-tests.mjs"', 'node --test tests/a.test.mjs', 'pwsh -NoProfile -File dev/check.ps1 -Fast', 'npm \\\n  test',
  'cat > src/x.js <<\'EOF\'\nit\'s\nEOF\nnpm test', '# it\'s a comment\nnpm test',
];
for (const c of RUNS) test(`a test in Bash: ${JSON.stringify(c)}`, () => assert.equal(after1((t) => t.edit().sh(c)), null));
const PS_RUNS = [
  'npm test', '& npm test', '$out = npm test', 'node .\\dev\\unit-tests.mjs', "& 'C:\\Program Files\\nodejs\\node.exe' dev/unit-tests.mjs", 'Set-Location src; npm test | Select-Object -Last 5',
  'npm `\n  test', "@'\nit's\n'@ | Set-Content src/x.js\nnpm test", 'try { npm test } finally { 1 }', 'pwsh -NoProfile -File dev\\check.ps1', 'bash -c "npm test"',
];
for (const c of PS_RUNS) test(`a test in PowerShell: ${JSON.stringify(c)}`, () => assert.equal(after1((t) => t.edit().ps(c)), null));
const NOT_RUNS = [
  'echo npm test', 'echo "npm test"', "git commit -m 'npm test'", 'npm testing', 'npm run build', 'node dev/unit-tests.mjs.bak', 'node --test src/a.js', '# npm test', 'grep -n "npm test" README.md',
  "cat > notes.md <<'EOF'\nnpm test\nEOF", 'cat <<-EOF\n\tnpm test\n\tEOF\necho x', "echo 'a\nnpm test\n'", 'echo next', 'echo off',
];
for (const c of NOT_RUNS) test(`not a test in Bash: ${JSON.stringify(c)}`, () => assert.equal(after1((t) => t.edit().sh(c)), A));
for (const c of ["Write-Output 'npm test'", "@'\nnpm test\n'@ | Set-Content notes.md", '@"\nnpm test\n"@', '# npm test', 'Get-Content dev/unit-tests.mjs']) {
  test(`not a test in PowerShell: ${JSON.stringify(c)}`, () => assert.equal(after1((t) => t.edit().ps(c)), A));
}
test('a test by its full path counts', () => {
  assert.equal(after1((t, root) => t.edit().sh(`node "${join(root, 'dev/unit-tests.mjs').replaceAll('\\', '/')}"`)), null);
});
test('a test before the change, in the background, with a red result or without a result yet counts', () => {
  assert.equal(after1((t) => t.sh('npm test').edit()), null);
  assert.equal(after1((t) => t.edit().call('Bash', {command: 'npm test', run_in_background: true}, 'Command running in background', {toolUseResult: {backgroundTaskId: 'b1'}})), null);
  assert.equal(after1((t) => t.edit().call('Monitor', {command: 'npm test'})), null);
  assert.equal(after1((t) => t.edit().sh('npm test', {}, {is_error: true}, 'Exit code 1\n1 failed')), null);
  assert.equal(after1((t) => t.edit().use('Bash', {command: 'npm test'}, 'toolu_open')), null);
});
// A listed command that sets a variable, joins commands or starts a shell
// counts when it runs as it is listed, whole. A part of it doesn't count.
const WRITTEN = [
  ['CI=1 npm test', [
    'CI=1 npm test', 'CI=1 npm test 2>&1 | tail -5', 'cd src && CI=1 npm test', 'git status\nCI=1 npm test -- --watch=false', 'echo "$(CI=1 npm test)"', "bash -c 'CI=1 npm test'", '(CI=1 npm test)',
  ], ['npm test', 'CI=0 npm test', 'CI=1 npm testing', 'CI=1 npm run build', 'CI=1', 'echo CI=1 npm test', 'echo "CI=1 npm test"', '# CI=1 npm test']],
  ['cd app && npm test', [
    'cd app && npm test', 'cd app && npm test 2>&1 | tail -5', 'git status; cd app && npm test', 'cd app && npm test>out.txt', "bash -c 'cd app && npm test'", '(cd app && npm test)',
  ], [
    'cd app', 'npm test', 'npm test || true', 'cd app; echo npm test', 'cd app || npm test', 'cd app && npm testing', 'cd app && npm test:lint', 'cd app && npm run build', 'cd app && echo npm test',
    'echo cd app && npm test', 'echo "cd app && npm test"', "git commit -m 'cd app && npm test'", '# cd app && npm test', "cat > notes.md <<'EOF'\ncd app && npm test\nEOF",
  ]],
  ['bash -c "npm test"', ['bash -c "npm test"', 'cd src && bash -c "npm test" | tail -5', 'timeout 60 true; bash -c "npm test"'], [
    'npm test', 'bash -c "npm testing"', 'bash -c "echo npm test"', 'bash', 'echo bash -c "npm test"', "echo 'bash -c \"npm test\"'", '# bash -c "npm test"',
  ]],
  ['CI=1 node --test tests/', ['CI=1 node --test tests/', 'CI=1 node --test tests/a.test.mjs'], ['CI=1 node --test src/a.js', 'CI=1 node --test testsuite/a.js']],
  ['(cd app && npm test)', [
    '(cd app && npm test)', '(cd app && npm test) 2>&1 | tail -5', 'git status; (cd app && npm test)', 'git status && (cd app && npm test)', 'echo $(date)\n(cd app && npm test)', "bash -c '(cd app && npm test)'",
  ], [
    'cd app && npm test', 'npm test', '(npm test)', '(cd app)', '(cd app && npm testing)', '(cd app && npm test -- a)', '(cd app; npm test)', 'echo (cd app && npm test)', 'echo "(cd app && npm test)"',
    "echo '(cd app && npm test)'", 'echo \\(cd app && npm test)', 'x=(cd app && npm test)', 'f() (cd app && npm test)', '# (cd app && npm test)', "cat > notes.md <<'EOF'\n(cd app && npm test)\nEOF",
  ]],
  ['{ npm test; }', ['{ npm test; }', '{ npm test; } 2>&1 | tail -5', 'cd src && { npm test; }', "bash -c '{ npm test; }'"], [
    'npm test', '{ npm testing; }', '{ npm test -- a; }', '{ npm run build; }', 'echo { npm test; }', "echo '{ npm test; }'", 'f() { npm test; }', 'echo ${GREEN} { npm test; }', '# { npm test; }',
  ]],
];
// The same for PowerShell's call operator, and its brackets.
const PS_WRITTEN = [
  ['& .\\dev\\check.ps1', [
    '& .\\dev\\check.ps1', '& .\\dev\\check.ps1 -Fast', 'Set-Location src; & .\\dev\\check.ps1', 'git status && & .\\dev\\check.ps1', 'if ($x) { & .\\dev\\check.ps1 }', 'pwsh -NoProfile -Command "& .\\dev\\check.ps1"',
  ], [
    '.\\dev\\check.ps1', '& .\\dev\\check.ps1.bak', '& .\\dev\\other.ps1', '&', "Write-Output '& .\\dev\\check.ps1'", 'Write-Output "& .\\dev\\check.ps1"', 'git status & .\\dev\\check.ps1', '# & .\\dev\\check.ps1',
    "@'\n& .\\dev\\check.ps1\n'@ | Set-Content notes.md",
  ]],
  ['& "./dev/run tests.ps1"', ['& "./dev/run tests.ps1"', '& "./dev/run tests.ps1" -Fast | Select-Object -Last 5'], ['"./dev/run tests.ps1"', '& "./dev/run"', '& "./dev/run tests.ps1x"', 'Write-Output \'& "./dev/run tests.ps1"\'']],
  ['(cd app && npm test)', ['(cd app && npm test)', '$x = 1; (cd app && npm test)'], ['npm test', 'cd app && npm test', "Write-Output '(cd app && npm test)'"]],
  // A script block on its own runs nothing in PowerShell.
  ['{ npm test; }', [], ['{ npm test; }', 'npm test']],
];
for (const [shell, tables] of [['sh', WRITTEN], ['ps', PS_WRITTEN]]) {
  const where = shell === 'ps' ? ' in PowerShell' : '';
  for (const [item, runs, others] of tables) {
    const list = playbook([`- \`${item}\``, '- `src/`']);
    for (const c of runs) test(`listed as ${JSON.stringify(item)}, a test${where}: ${JSON.stringify(c)}`, () => assert.equal(after1((t) => t.edit()[shell](c), list), null));
    for (const c of others) test(`listed as ${JSON.stringify(item)}, not a test${where}: ${JSON.stringify(c)}`, () => assert.equal(after1((t) => t.edit()[shell](c), list), A));
  }
}
test('a listed ./name or script is that file, not the shell\'s own test and not one in another folder', () => {
  const CASES = [
    ['./test.cmd', ['./test.cmd', '.\\test.cmd -a', 'test.cmd'], ['test -f src/a.js && echo yes', './test -a', 'other/test.cmd']],
    ['./test', ['./test', '.\\test -a'], ['test -f src/a.js && echo yes', 'other/test', '/usr/bin/test -f src/a.js']],
    ['test.bat', ['test.bat', '.\\test.bat -a'], ['test -f src/a.js && echo yes', 'other/test.bat']],
    ['./run.sh', ['./run.sh', './run.sh -a'], ['other/dir/run.sh', '../run.sh', './run', 'run']],
    ['dev/run.sh', ['dev/run.sh', './dev/run.sh -a'], ['run.sh', './run.sh', 'other/dev/run.sh']],
  ];
  for (const [item, runs, others] of CASES) {
    const list = playbook([`- \`${item}\``, '- `src/`']);
    for (const c of runs) assert.equal(after1((t) => t.edit().ps(c), list), null, `${item}: ${c}`);
    for (const c of others) assert.equal(after1((t) => t.edit().sh(c), list), A, `${item}: ${c}`);
  }
  assert.equal(after1((t, root) => t.edit().sh(`"${join(root, 'test').replaceAll('\\', '/')}" -a`), playbook(['- `./test`', '- `src/`'])), null);
});
test('a listed bare name counts with .cmd and by a full path', () => {
  for (const c of ['npm test', 'npm.cmd test', '/usr/local/bin/npm test', '"C:/Program Files/nodejs/npm.cmd" test']) assert.equal(after1((t) => t.edit().sh(c)), null, c);
});
test('a listed command that joins two or starts a shell counts in PowerShell too, whole only', () => {
  for (const c of ['cd app && npm test', 'bash -c "npm test"']) {
    const list = playbook([`- \`${c}\``, '- `src/`']);
    assert.equal(after1((t) => t.edit().ps(c), list), null, c);
    assert.equal(after1((t) => t.edit().ps(`Write-Output '${c}'`), list), A, c);
    assert.equal(after1((t) => t.edit().ps('npm test'), list), A, c);
  }
});
test('the parts of a listed command in two calls don\'t count for the whole', () => {
  assert.equal(after1((t) => t.edit().sh('cd app').sh('npm test'), playbook(['- `cd app && npm test`', '- `src/`'])), A);
});
test('property: a listed command after random text in quotes, a comment or a here-document is not run', () => {
  let seed = 20261226;
  const pick = (from) => from[(seed = (seed * 48271) % 2147483647) % from.length];
  const root = makeRepo(playbook(['- `cd app && npm test`', '- `CI=1 npm test`', '- `bash -c "npm test"`', '- `src/`']));
  const t = turn(root).prompt().edit();
  for (let k = 0; k < 300; k++) {
    const text = Array.from({length: k % 12}, () => pick(['a', ' ', ';', '&&', '|', '(', ')', '{', '}', '"', '$(', '#', '`', '\\', '<', '>'])).join('');
    const item = pick(['cd app && npm test', 'CI=1 npm test', 'bash -c "npm test"']);
    t.sh(pick([`echo '${text}${item}'`, `# ${text}${item}`, `cat <<'EOF'\n${text}${item}\nEOF`]));
  }
  assert.equal(stop(root, t), A);
});
const REFUSED = [
  ['a rule', {toolDenialKind: 'permission-rule'}, 'Permission denied'],
  ['a kind not seen before', {toolDenialKind: 'some-new-kind'}, 'No'],
  ['the tool', {}, '<tool_use_error>InputValidationError</tool_use_error>'],
  ['a hook', {}, 'PreToolUse:Bash hook error: no'],
];
for (const [who, extra, content] of REFUSED) {
  test(`a call refused by ${who} neither tests nor changes`, () => {
    assert.equal(after1((t) => t.edit().sh('npm test', extra, {is_error: true}, content)), A);
    assert.equal(after1((t, root) => t.call('Edit', {file_path: join(root, 'src/a.js')}, content, extra, {is_error: true})), null);
    // A failed shell call still changes files, so only the refusal can keep
    // this one's file out.
    assert.equal(after1((t, root) => t.sh('sed -i s/a/b/ src/a.js', {...extra, toolUseResult: {bashEditDiff: {changedFiles: [join(root, 'src/a.js')]}}}, {is_error: true}, content)), null);
    // Nor does an edit count that is marked as refused and not as an error.
    if (extra.toolDenialKind) assert.equal(after1((t, root) => t.call('Edit', {file_path: join(root, 'src/a.js')}, content, extra)), null);
  });
}

// ---- It stays silent -----------------------------------------------------------

test('silent when nothing changed, or an edit failed or has no result', () => {
  assert.equal(after1((t) => t.sh('ls')), null);
  assert.equal(after1((t, root) => t.call('Edit', {file_path: join(root, 'src/a.js')}, 'String to replace not found', {}, {is_error: true})), null);
  assert.equal(after1((t, root) => t.use('Edit', {file_path: join(root, 'src/a.js')}, 'toolu_open')), null);
});
test('silent on the stop after a block, for a subagent, for another event, and when turned off', () => {
  const root = makeRepo();
  const t = turn(root).prompt().edit();
  assert.equal(stop(root, t), A);
  assert.equal(stop(root, t, {stop_hook_active: true}), null);
  assert.equal(stop(root, t, {agent_id: 'a1'}), null);
  assert.equal(stop(root, t, {hook_event_name: 'SubagentStop'}), null);
  assert.equal(stop(root, t, {}, {LESSONS_DONE_GATE: 'off'}), null);
  assert.equal(stop(root, t, {}, {LESSONS_GATE: 'off'}), A);
});
test('the folder list decides what is code: notes and HTML outside it pass, inside it count', () => {
  for (const f of ['README.md', 'docs/guide.html', 'docs/tool.js', 'srcs/a.js']) assert.equal(after1((t) => t.edit(f)), null, f);
  assert.equal(after1((t) => t.edit('src/page.html')), reason('`src/page.html`'));
});
test('without a folder list, every file but notes and HTML is code', () => {
  for (const f of ['README.md', 'docs/guide.html', 'a.HTM', 'b.txt']) assert.equal(after1((t) => t.edit(f), playbook(COMMANDS)), null, f);
  assert.equal(after1((t) => t.edit('docs/tool.js'), playbook(COMMANDS)), reason('`docs/tool.js`'));
});
test('a file outside this repo, or in a repo inside it, is not its code', () => {
  assert.equal(after1((t) => t.edit(join(scratch(), 'src/a.js'))), null);
  assert.equal(after1((t, root) => {
    mkdirSync(join(root, 'src/inner/.git'), {recursive: true});
    return t.edit('src/inner/a.js');
  }), null);
});
test('files a git merge, pull or checkout brought in are not the turn\'s work', () => {
  const bring = (command) => after1((t, root) => t.sh(command, {toolUseResult: {bashEditDiff: {changedFiles: [join(root, 'src/a.js')]}}}));
  for (const c of ['git pull', 'git -C . merge origin/main', 'git fetch && git checkout main']) assert.equal(bring(c), null, c);
  assert.equal(bring('git log -1 && echo x > src/a.js'), A);
});
test('files that gh pr checkout or git am brought in are not the turn\'s work', () => {
  const bring = (command) => after1((t, root) => t.sh(command, {toolUseResult: {bashEditDiff: {changedFiles: [join(root, 'src/a.js')]}}}));
  for (const c of ['gh pr checkout 5', 'gh -R o/r pr checkout 5', 'gh pr -R o/r checkout 5', 'gh co 5', 'git am x.patch', 'git am --3way < x.patch', 'git --git-dir .git checkout main']) assert.equal(bring(c), null, c);
  for (const c of ['gh pr view 5 > src/a.js', 'gh pr diff checkout > src/a.js', 'git apply x.patch', 'gh api checkout > src/a.js', 'git show am > src/a.js']) assert.equal(bring(c), A, c);
});
test('git\'s own files are not code without a folder list', () => {
  for (const f of ['.git/COMMIT_EDITMSG', '.git/info/exclude', '.git']) assert.equal(after1((t) => t.edit(f), playbook(COMMANDS)), null, f);
  for (const f of ['.gitignore', '.github/workflows/tests.yml', 'src/x.git/a']) assert.equal(after1((t) => t.edit(f), playbook(COMMANDS)), reason(`\`${f}\``), f);
});
test('a subagent\'s records in the same file are left out', () => {
  assert.equal(after1((t, root) => t.use('Edit', {file_path: join(root, 'src/a.js')}, 'toolu_side', {isSidechain: true}).result('toolu_side')), null);
});
test('silent with no PLAYBOOK.md, no section, or a section that lists no test command', () => {
  for (const text of [null, '# PLAYBOOK\n\n- `npm test`\n', '## The done gate, later\n\n- `npm test`\n', playbook(FOLDERS), playbook(['Run `npm test`.']), playbook(['- `<your test command>`', '- `src/`'])]) {
    assert.equal(after1((t) => t.edit(), text), null, String(text));
  }
});
test('a section with CRLF line ends and a BOM is read', () => {
  assert.equal(after1((t) => t.edit(), `${String.fromCharCode(0xfeff)}${playbook().slice(12)}`.replaceAll('\n', '\r\n')), A);
});
test('the session may stand in a folder of the repo, and an edit path may be relative', () => {
  const root = makeRepo();
  const t = turn(root).prompt().call('Edit', {file_path: 'src/a.js'});
  assert.equal(stop(root, t, {cwd: join(root, 'docs')}), A);
});
test('Windows paths: drive letters, slashes, case and Git Bash paths', {skip: !WIN && 'Windows only'}, () => {
  for (const f of [(p) => p, (p) => p.replaceAll('\\', '/'), (p) => p[0].toLowerCase() + p.slice(1), (p) => p.toUpperCase(), (p) => `/${p[0].toLowerCase()}/${p.slice(3).replaceAll('\\', '/')}`]) {
    const root = makeRepo();
    writeFileSync(join(root, 'src/a.js'), '');
    assert.equal(stop(root, turn(root).prompt().call('Edit', {file_path: f(join(root, 'src', 'a.js'))})), A);
  }
});

// ---- A transcript it can't use -------------------------------------------------

test('a missing, empty or broken transcript, or input that is not JSON, lets the stop through', () => {
  const root = makeRepo();
  assert.equal(stop(root, join(root, 'none.jsonl')), null);
  assert.equal(stop(root, root), null);
  assert.equal(stop(root, save('')), null);
  assert.equal(stop(root, save('{"type":"user"\nnot json\n[]\nnull\n')), null);
  assert.equal(stop(root, turn(root).prompt().edit(), {transcript_path: undefined}), null);
  for (const p of ['', '{', '[]', 'null', '7']) assert.equal(hook(p), null);
});
test('broken lines around good ones are left out', () => {
  const root = makeRepo();
  assert.equal(stop(root, save(`{"type":"user\n${turn(root).prompt().edit().text()}{"type":"assistant","message":{"content":[{"type":"tool_use"`)), A);
});
test('a turn whose start is not in the file, or further back than it reads, lets the stop through', () => {
  const root = makeRepo();
  assert.equal(stop(root, turn(root).edit()), null);
  const f = save(turn(root).prompt().sh('npm test').text());
  const filler = `${JSON.stringify({type: 'progress', data: 'x'.repeat(1024 * 1024)})}\n`;
  for (let i = 0; i < 34; i++) appendFileSync(f, filler);
  appendFileSync(f, turn(root).edit().text());
  assert.equal(stop(root, f), null);
});
test('a transcript longer than a Node string is read from its end only', () => {
  const root = makeRepo();
  const f = join(scratch(), 'transcript.jsonl');
  const filler = Buffer.from(`${JSON.stringify({type: 'progress', data: 'x'.repeat(32 * 1024 * 1024)})}\n`);
  for (let i = 0; i < 17; i++) appendFileSync(f, filler);
  appendFileSync(f, turn(root).prompt().edit().text());
  assert.ok(statSync(f).size > 0x1fffffe8, 'the file is shorter than the longest string');
  assert.equal(stop(root, f), A);
  rmSync(f);
});
test('it writes nothing in the repo', () => {
  const root = makeRepo();
  const before = readdirSync(root, {recursive: true}).sort();
  assert.equal(stop(root, turn(root).prompt().edit()), A);
  assert.deepEqual(readdirSync(root, {recursive: true}).sort(), before);
});

// ---- The files -----------------------------------------------------------------

test('hooks.json starts it at a stop only, in the Claude Code copy only', () => {
  const {hooks} = JSON.parse(readFileSync(join(PLUGIN, 'hooks/hooks.json'), 'utf8'));
  assert.deepEqual(hooks.Stop, [{hooks: [{type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/done-gate.mjs'], timeout: 10}]}]);
  assert.equal(hooks.SubagentStop, undefined);
  assert.throws(() => readFileSync(join(ROOT, 'plugins/lessons-learned-codex/hooks/done-gate.mjs')), {code: 'ENOENT'});
  assert.ok(!readFileSync(join(ROOT, 'plugins/lessons-learned-codex/hooks/hooks.json'), 'utf8').includes('done-gate'));
});
test('the functions it shares with the scope check are the same text there', () => {
  const read = (f) => readFileSync(join(PLUGIN, 'hooks', f), 'utf8').replaceAll('\r\n', '\n');
  const mine = read('done-gate.mjs');
  const theirs = read('scope-check.mjs');
  for (const name of ['realOf', 'nearestReal', 'findRoot', 'readPlain', 'section', 'readAt', 'readBack', 'startsTurn', 'readPayload']) {
    const body = (s) => new RegExp(`^function ${name}\\([^]*?^}$`, 'm').exec(s)?.[0];
    assert.ok(body(mine), name);
    assert.equal(body(mine), body(theirs), name);
  }
});
