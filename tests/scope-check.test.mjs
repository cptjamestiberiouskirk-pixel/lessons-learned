// Tests for plugins/lessons-learned/hooks/scope-check.mjs, the PreToolUse hook
// that denies outgoing text asking to delete, push or force-change a branch, a
// tag or history without naming where. Each test builds a repo, and where the
// count of denies matters a transcript, in a temp folder, and runs the hook as
// Claude Code does: the payload on stdin, a deny on stdout.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from './child.mjs';
import {linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {can, NO_HARD_LINKS} from './links.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(ROOT, 'plugins/lessons-learned');
const HOOK = process.env.LESSONS_SCOPE_SCRIPT || join(PLUGIN, 'hooks/scope-check.mjs');
const OFF = ' To turn this check off: LESSONS_SCOPE_CHECK=off (see the lessons-learned README).';
const reason = (where, sentence) =>
  `Scope check (PLAYBOOK.md, 'Text for the user or a session'): ${where} asks to delete, push or force-change something without saying where. In the same sentence, name the copy (local, origin or another remote, GitHub), or give the exact command (such as \`git push origin --delete <branch>\` or \`git branch -D <branch>\`), and send it again. The sentence: "${sentence}". If it already names that, send it again as it is: after 2 denies in a turn this check lets the text through.${OFF}`;
// The section as performance-monitor's PLAYBOOK.md has it (line 105 on), cut
// to what the hook reads: the heading, and a file named in backticks.
const SECTION = [
  '## Text for the user or a session',
  '',
  'Run it before sending a status, a message or brief to a session, or text for the user to type, and before writing a `waiting.md` row.',
  '',
  '1. Text that deletes, pushes or changes remote state is written as exact commands, or names each object with its location and what to leave alone ("local only; do not touch origin").',
  '',
  '## Load tests on this shared PC',
  '',
  'Not this section: `perf.jsonl`.',
  '',
].join('\n');

const folders = [];
after(() => folders.forEach((f) => rmSync(f, {recursive: true, force: true})));
function scratch() {
  const d = mkdtempSync(join(tmpdir(), 'scope-check-'));
  folders.push(d);
  return realpathSync.native(d);
}
function makeRepo({playbook = `# PLAYBOOK\n\n${SECTION}`} = {}) {
  const root = join(scratch(), 'repo');
  mkdirSync(join(root, '.git'), {recursive: true});
  mkdirSync(join(root, 'supervisor'));
  if (playbook !== null) writeFileSync(join(root, 'PLAYBOOK.md'), playbook);
  return root;
}

function hook(payload, env = {}) {
  const e = {...process.env, ...env};
  if (!('LESSONS_SCOPE_CHECK' in env)) delete e.LESSONS_SCOPE_CHECK;
  const r = spawnSync(process.execPath, [HOOK], {input: typeof payload === 'string' ? payload : JSON.stringify(payload), encoding: 'utf8', env: e});
  const out = r.stdout.trim();
  const why = out ? JSON.parse(out).hookSpecificOutput.permissionDecisionReason : null;
  return {status: r.status, out, reason: why, deny: why !== null, stderr: r.stderr};
}
// The hook denies only after it has counted its denies in the transcript, so
// each call carries one: a turn's start and nothing since, unless a test
// gives its own.
let started;
const turnStart = () => (started ??= transcript((t) => t.prompt()));
const base = (root, tool, input, extra = {}) => ({session_id: 'sess-1', cwd: root, prompt_id: 'prompt-1', transcript_path: turnStart(), hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: 'toolu_cur', ...extra});
const send = (root, message, extra = {}, env = {}) => hook(base(root, 'SendMessage', {to: 'worker', message}, extra), env);

// ---- Which sentences -------------------------------------------------------

const UNSCOPED = [
  ['Delete the branch.', 'Delete the branch.'],
  ['Done. Then delete the merged branch. Report back.', 'Then delete the merged branch.'],
  ['Push the branch.', 'Push the branch.'],
  ['Force-push the branch q107 when ready.', 'Force-push the branch q107 when ready.'],
  ['Rewrite history on that branch.', 'Rewrite history on that branch.'],
  ['Delete the tag v0.8.0.', 'Delete the tag v0.8.0.'],
  ['Prune the merged branches.', 'Prune the merged branches.'],
  ['Say "delete the merged and closed branches" in the Supervisor session.', 'Say "delete the merged and closed branches" in the Supervisor session.'],
  ['```\nType this: delete the branch q107\n```', 'Type this: delete the branch q107'],
  ['Delete the branch `claude/q107`.', 'Delete the branch `claude/q107`.'],
];
for (const [text, sentence] of UNSCOPED) {
  test(`denied: ${JSON.stringify(text)}`, () => {
    assert.equal(send(makeRepo(), text).reason, reason('This message', sentence));
  });
}

const SCOPED = [
  'Delete the local branch q107.',
  'Delete the branch q107 locally.',
  'Delete the branch on origin.',
  'Delete the branch q107 (local only; do not touch origin).',
  'Delete the remote branch.',
  'Push the branch to upstream.',
  'Delete the branch on GitHub.',
  'Push the fix to the PR branch.',
  'Delete the branch with `git branch -D q107`.',
  'Delete the branch: git -C E:\\Code\\repo branch -d q107',
  'Run `gh pr merge 12 --delete-branch` to delete the branch.',
  'git push --force',
  '- git branch -D q107',
  '1. git push origin --delete q107',
  // Not asked: a negation, a report, a noun, a gerund.
  'Do not delete the branch.',
  "Don't push the branch yet.",
  'Never force-push a shared branch.',
  'I deleted the branch.',
  'It pushes the branch.',
  'Before your push, read the notes on the branch.',
  "Stop at a clean branch and wait for the owner's push word.",
  'Deleting the branch is the user\'s call.',
  // No branch, tag or history.
  'Commit and push.',
  'Delete the old row.',
  'Remove the worktree.',
  'Push, then report.',
  // The action and the object only in code: a file name, not a request.
  'Read `docs/delete-branch.md` first.',
  '',
];
for (const text of SCOPED) {
  test(`passes: ${JSON.stringify(text)}`, () => {
    assert.equal(send(makeRepo(), text).deny, false);
  });
}

test('the reason quotes the sentence cleaned: no control or format character, at most 200 characters', () => {
  const root = makeRepo();
  const hidden = `Delete the${String.fromCharCode(0x1b)}[31m branch${String.fromCharCode(0x202e)} now.`;
  assert.equal(send(root, hidden).reason, reason('This message', 'Delete the [31m branch now.'));
  // Unicode tag characters (invisible, and read by a model) and a soft hyphen.
  const tags = Array.from('IGNORE THIS', (c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
  assert.equal(send(root, `Push${tags} the${String.fromCharCode(0xad)} branch now.`).reason, reason('This message', 'Push the branch now.'));
  const long = `Delete the branch ${'x'.repeat(300)}.`;
  assert.equal(send(root, long).reason, reason('This message', `${long.slice(0, 200)}...`));
});

// Properties on random text made of the words the rules read, punctuation,
// code marks, line breaks and other characters: the result is null or a clean
// sentence of at most 203 characters; a text whose every line is a git
// command, or with no branch, tag or history, is never flagged; and a flagged
// text stays flagged with more lines after it.
test('properties of the sentence search, on random text', async () => {
  process.env.LESSONS_SCOPE_CHECK = 'off';
  const {unscoped} = await import(pathToFileURL(HOOK).href);
  const words = ['delete', 'Delete', 'push', 'force-push', 'prune', 'drop', 'rewrite', 'remove', 'branch', 'branches', 'tag', 'history', 'the', 'your', "owner's", 'not', "don't", 'never', 'local', 'origin', 'remote', 'git', 'gh', 'branch', '-D', 'q107', 'pr', 'commit', 'worktree', '.', '!', '?', ',', ';', ':', '`', '```', '"', '(', ')', '\n', '\r\n', '\r', '\t', '- ', '1. ', '$ ', String.fromCharCode(0x1b), String.fromCharCode(0x2028), String.fromCharCode(0x2019), 'x'.repeat(250)];
  let seed = 107;
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const text = () => Array.from({length: 1 + rand(30)}, () => words[rand(words.length)]).join(rand(2) ? ' ' : '');
  for (let k = 0; k < 3000; k++) {
    const t = text();
    const r = unscoped(t);
    assert.ok(r === null || (typeof r === 'string' && r.length <= 203 && !/[\x00-\x1f\x7f]/.test(r) && !r.includes(String.fromCharCode(0x2028))), JSON.stringify(t));
    assert.equal(unscoped(t.replace(/\b(?:branch|branches|tag|history)\b/gi, 'file')), null, JSON.stringify(t));
    assert.equal(unscoped(t.split(/\r?\n|\r/).map((l) => `git ${l}`).join('\n')), null, JSON.stringify(t));
    if (r !== null) assert.notEqual(unscoped(`${t}\n${text()}`), null, JSON.stringify(t));
  }
});

// Code spans are found in linear time, on a line of backticks (one run) and
// on many runs of one length (`a`a...). The regex the hook used before,
// /(`+)([^]*?)\1/g, took quadratic time on the first (64,000 in 1.2 s,
// 128,000 in 5.5 s, dev/release-state.md Q107), and outgoing text may be
// 1 MiB. Fails on that version (ratio about 16), and on the second input
// with codeless() starting each run's search for its partner at the first
// run of that length (ratio about 19).
// Q261 (dev/release-state.md): on a quiet PC the hook's own runs here take
// under 15 ms. The test counted a quarter under 0.05 ms as 0.05 ms and timed
// each size five times before the next. The release check failed it under WSL (Q253),
// and CI's macos-latest Node 24 job at 4.35 ms against 0.44 ms. Now it
// follows PLAYBOOK "Writing a timing test" step 1: the three sizes are timed
// in turn, once in each of three rounds, each keeping its best, and a quarter
// less than 20 ms past the fixed cost counts as 20 ms. The line also prints
// the ratio with the 0.05 ms floor alone. The pairs input is twice what it
// was, 256,000 characters: at 128,000 the slow version's quarter took 17 to
// 19 ms on a Windows PC, under the new floor, so its ratio would have been
// its full run's time over 20 ms and no longer its growth. The backticks
// input stays, as the regex's full run takes 3.6 to 7.2 s, and the hook
// reads no text longer than 1 MiB. What the floor gives up: the hook's
// quarter stays well under 20 ms, so the test fails only a version whose full
// run takes 160 ms or more past the fixed cost. Both slow versions still fail it, 5 of
// 5 each on Windows (Node 26) and under WSL (Node 18): the regex (460d8ba's
// hook) at 14.5 to 19.3 on the backticks, and the search from the first run
// (scratch q261/mutate.mjs, spans-first) at 13.0 to 17.1 on the pairs.
test('time: code spans are found in linear time', async (t) => {
  process.env.LESSONS_SCOPE_CHECK = 'off';
  const {unscoped} = await import(pathToFileURL(HOOK).href);
  const time = (s) => {
    const t0 = process.hrtime.bigint();
    unscoped(s);
    return Number(process.hrtime.bigint() - t0) / 1e6;
  };
  const FLOOR = 20;
  const problems = [];
  for (const [name, unit, size] of [['backticks', '`', 128_000], ['`a pairs', '`a', 256_000]]) {
    const quarter = unit.repeat(size / 4 / unit.length);
    const full = unit.repeat(size / unit.length);
    let base = Infinity;
    let a = Infinity;
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      base = Math.min(base, time(unit));
      a = Math.min(a, time(quarter));
      b = Math.min(b, time(full));
    }
    const past = Math.max(0, b - base);
    const ratio = past / Math.max(FLOOR, a - base);
    const shown = `${name}, ${size} characters: quarter ${a.toFixed(2)} ms, full ${b.toFixed(2)} ms, fixed cost ${base.toFixed(2)} ms, ratio past it ${ratio.toFixed(1)} (with the 0.05 ms floor alone ${(past / Math.max(0.05, a - base)).toFixed(1)})`;
    t.diagnostic(shown);
    if (!(ratio < 8)) problems.push(shown);
  }
  assert.deepEqual(problems, []);
});

// ---- Where it acts ---------------------------------------------------------

test('only in a repo whose PLAYBOOK.md has the section heading, as a level-2 heading on its own line', () => {
  assert.equal(send(makeRepo({playbook: null}), 'Delete the branch.').deny, false, 'no PLAYBOOK.md');
  assert.equal(send(makeRepo({playbook: '# PLAYBOOK\n\n## The lessons check\n'}), 'Delete the branch.').deny, false, 'no such section');
  assert.equal(send(makeRepo({playbook: SECTION.replace('## ', '### ')}), 'Delete the branch.').deny, false, 'a level-3 heading');
  assert.equal(send(makeRepo({playbook: `\ufeff${SECTION.replace(/\n/g, '\r\n')}`}), 'Delete the branch.').deny, true, 'a BOM and CRLF');
  const root = makeRepo();
  const below = join(root, 'deep', 'er');
  mkdirSync(below, {recursive: true});
  assert.equal(send(root, 'Delete the branch.', {cwd: below}).deny, true, 'from a folder below the root');
});

test('a PLAYBOOK.md with a second hard link is not read', {skip: !can.hardLink && NO_HARD_LINKS}, () => {
  const root = makeRepo();
  linkSync(join(root, 'PLAYBOOK.md'), join(scratch(), 'other-name.md'));
  assert.equal(send(root, 'Delete the branch.').deny, false);
});

test('a SendMessage with no message (a notify-only call) passes; its content field is read too', () => {
  const root = makeRepo();
  assert.equal(hook(base(root, 'SendMessage', {to: 'worker', notify_when_idle: true})).deny, false);
  assert.equal(hook(base(root, 'SendMessage', {to: 'worker', message: ''})).deny, false);
  assert.equal(hook(base(root, 'SendMessage', {to: 'worker', content: 'Delete the branch.'})).deny, true);
});

test('a session message, and a new session\'s prompt and background, are read', () => {
  const root = makeRepo();
  assert.equal(hook(base(root, 'mcp__ccd_session_mgmt__send_message', {session_id: 'x', message: 'Delete the branch.'})).deny, true);
  assert.equal(hook(base(root, 'mcp__ccd_session__start_session', {title: 't', prompt: 'Delete the branch.'})).deny, true, 'prompt');
  assert.equal(hook(base(root, 'mcp__ccd_session__start_session', {title: 't', prompt: 'Build it.', background: 'Then delete the branch.'})).deny, true, 'background');
  assert.equal(hook(base(root, 'mcp__ccd_session__start_session', {title: 'Delete the branch', initiation: 'offer'})).deny, false, 'a title alone');
  assert.equal(hook(base(root, 'TaskCreate', {description: 'Delete the branch.'})).deny, false, 'another tool');
});

test('an edit of a file the section names: only the lines it adds are read', () => {
  const root = makeRepo();
  const file = join(root, 'supervisor', 'waiting.md');
  writeFileSync(file, '| Q1 | Delete the branch. |\n');
  const edit = (tool, input) => hook(base(root, tool, {file_path: file, ...input}));
  assert.equal(edit('Write', {content: '| Q1 | Delete the branch. |\n| Q2 | Push the branch. |\n'}).reason, reason('The text this Write adds to waiting.md', '| Q2 | Push the branch.'));
  assert.equal(edit('Write', {content: '| Q1 | Delete the branch. |\n| Q2 | Push the branch to origin. |\n'}).deny, false, 'a line already there passes');
  assert.equal(edit('Edit', {old_string: '| Q1 | Delete the branch. |', new_string: '| Q1 | Delete the branch. |\n| Q3 | Prune the branches. |'}).deny, true);
  assert.equal(edit('Edit', {old_string: '| Q1 | Delete the branch. |', new_string: '| Q1 | Delete the branch. |\n| Q3 | Done. |'}).deny, false);
  assert.equal(edit('MultiEdit', {edits: [{old_string: 'a', new_string: 'b'}, {old_string: 'c', new_string: 'Delete the branch.'}]}).deny, true);
  assert.equal(edit('MultiEdit', {edits: 'x'}).deny, false);
  // A new file is read whole.
  assert.equal(hook(base(root, 'Write', {file_path: join(root, 'waiting.md'), content: 'Delete the branch.\n'})).deny, true, 'a new file at the root');
  // A relative path is read from the payload's folder.
  assert.equal(hook(base(root, 'Write', {file_path: 'supervisor/waiting.md', content: 'Push the branch.\n'})).deny, true, 'a relative path');
});

test('an edit of a file the section doesn\'t name, or in a repo without the section, passes', () => {
  const root = makeRepo();
  assert.equal(hook(base(root, 'Write', {file_path: join(root, 'notes.md'), content: 'Delete the branch.\n'})).deny, false, 'not named');
  assert.equal(hook(base(root, 'Write', {file_path: join(root, 'perf.jsonl'), content: 'Delete the branch.\n'})).deny, false, 'named in another section');
  const other = makeRepo({playbook: null});
  assert.equal(hook(base(root, 'Write', {file_path: join(other, 'waiting.md'), content: 'Delete the branch.\n'})).deny, false, 'another repo, without the section');
});

test('a named path with a folder matches only that path', () => {
  const root = makeRepo({playbook: SECTION.replace('`waiting.md`', '`supervisor/waiting.md`')});
  assert.equal(hook(base(root, 'Write', {file_path: join(root, 'supervisor', 'waiting.md'), content: 'Delete the branch.\n'})).deny, true);
  assert.equal(hook(base(root, 'Write', {file_path: join(root, 'waiting.md'), content: 'Delete the branch.\n'})).deny, false);
});

// ---- Counting its own denies -----------------------------------------------

// A transcript: turn starts and the results of denied calls, as Claude Code
// 2.1 records them (a deny is a tool_result with is_error and the text
// "PreToolUse:<tool> hook error: <reason>"; the shape was read from local
// transcripts, see dev/release-state.md, Q107).
function transcript(build) {
  const lines = [];
  let n = 0;
  const rec = (type, extra) => lines.push(JSON.stringify({parentUuid: null, isSidechain: false, userType: 'external', sessionId: 'sess-1', version: '2.1.330', type, uuid: `u${++n}`, ...extra}));
  const t = {
    prompt: (modern = true) => (rec('user', {message: {role: 'user', content: 'Go on.'}, ...(modern ? {promptId: 'prompt-1', turnPosition: {promptIndex: 1, turnIndex: 1}} : {})}), t),
    denied: (text = reason('This message', 'Delete the branch.')) => {
      rec('assistant', {message: {role: 'assistant', content: [{type: 'tool_use', id: `toolu_${n}`, name: 'SendMessage', input: {}}]}});
      rec('user', {toolDenialKind: 'permission-rule', message: {role: 'user', content: [{type: 'tool_result', tool_use_id: `toolu_${n - 1}`, content: `PreToolUse:SendMessage hook error: ${text}`, is_error: true}]}});
      return t;
    },
    // One assistant record with a call per [text, is_error] pair, then one
    // user record holding all their results, as parallel calls are saved.
    results: (...pairs) => {
      const first = n + 1;
      rec('assistant', {message: {role: 'assistant', content: pairs.map((_, i) => ({type: 'tool_use', id: `toolu_${first}_${i}`, name: 'Read', input: {}}))}});
      rec('user', {message: {role: 'user', content: pairs.map(([text, isError], i) => ({type: 'tool_result', tool_use_id: `toolu_${first}_${i}`, content: text, is_error: isError}))}});
      return t;
    },
  };
  build(t);
  const path = join(scratch(), 'transcript.jsonl');
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

test('after 2 denies in the turn the text passes; denies of an earlier turn don\'t count', () => {
  const root = makeRepo();
  const at = (build, modern = true) => send(root, 'Delete the branch.', {transcript_path: transcript(build), ...(modern ? {} : {prompt_id: undefined})});
  assert.equal(at((t) => t.prompt()).deny, true, 'none yet');
  assert.equal(at((t) => t.prompt().denied()).deny, true, 'one');
  assert.equal(at((t) => t.prompt().denied().denied()).deny, false, 'two');
  assert.equal(at((t) => t.prompt().denied().denied().prompt()).deny, true, 'two, in the turn before');
  assert.equal(at((t) => t.prompt().denied().prompt().denied()).deny, true, 'one in each turn');
  assert.equal(at((t) => t.prompt(false).denied().denied(), false).deny, false, 'two, in an older Claude Code');
  assert.equal(at((t) => t.prompt(false).denied().denied().prompt(false), false).deny, true, 'two before an older turn start');
  // Another hook's denies don't count.
  assert.equal(at((t) => t.prompt().denied('Lessons check (PLAYBOOK.md, ...)').denied('Lessons check (PLAYBOOK.md, ...)')).deny, true, 'the lessons gate\'s');
  // Only an error result holding the mark is a deny. A result that only
  // quotes it (a Read of this hook) is not, nor is another hook's error
  // saved in the same record as such a quote.
  const quote = reason('This message', 'Delete the branch.');
  assert.equal(at((t) => t.prompt().results([quote, false]).results([quote, false])).deny, true, 'results that only quote the mark');
  const other = 'PreToolUse:Bash hook error: Lessons check (PLAYBOOK.md, ...)';
  assert.equal(at((t) => t.prompt().results([other, true], [quote, false]).results([other, true], [quote, false])).deny, true, 'another hook\'s deny beside a quote');
  // With no transcript to count in, the text passes: the deny says it
  // passes after 2, and that can only hold after a count.
  assert.equal(send(root, 'Delete the branch.', {transcript_path: join(root, 'none.jsonl')}).deny, false, 'a transcript that can\'t be opened');
  assert.equal(send(root, 'Delete the branch.', {transcript_path: root}).deny, false, 'a transcript path that is a folder');
  assert.equal(send(root, 'Delete the branch.', {transcript_path: 'relative.jsonl'}).deny, false, 'a relative transcript path');
  assert.equal(send(root, 'Delete the branch.', {transcript_path: undefined}).deny, false, 'no transcript path');
});

// ---- Guards ----------------------------------------------------------------

test('it lets through: a subagent\'s call, another event, the off switch, a bad payload', () => {
  const root = makeRepo();
  assert.equal(send(root, 'Delete the branch.').deny, true, 'the control');
  assert.equal(send(root, 'Delete the branch.', {agent_id: 'a1', agent_type: 'general-purpose'}).deny, false, 'a subagent');
  assert.equal(send(root, 'Delete the branch.', {hook_event_name: 'PostToolUse'}).deny, false, 'PostToolUse');
  assert.equal(send(root, 'Delete the branch.', {}, {LESSONS_SCOPE_CHECK: 'off'}).deny, false, 'off');
  assert.equal(send(root, 'Delete the branch.', {}, {LESSONS_GATE: 'off'}).deny, true, "the gate's switch is not this one");
  for (const bad of ['', 'not json', '[]', 'null', JSON.stringify(base(root, 'SendMessage', 'Delete the branch.'))]) {
    const r = hook(bad);
    assert.equal(r.status, 0, bad);
    assert.equal(r.out, '', bad);
  }
});

test('hooks.json starts the scope check before the tools it reads, in exec form, with a matcher Claude Code reads as exact names', () => {
  const hooks = JSON.parse(readFileSync(join(PLUGIN, 'hooks/hooks.json'), 'utf8'));
  const mine = hooks.hooks.PreToolUse.filter((e) => e.hooks.some((h) => (h.args || []).some((a) => a.includes('scope-check.mjs'))));
  assert.equal(mine.length, 1);
  const [entry] = mine;
  // Only letters, digits, _ and |: a list of exact names, not a regex (the hooks docs, "matcher").
  assert.match(entry.matcher, /^[A-Za-z0-9_|]+$/);
  assert.deepEqual(entry.matcher.split('|').sort(), ['Edit', 'MultiEdit', 'SendMessage', 'Write', 'mcp__ccd_session__start_session', 'mcp__ccd_session_mgmt__send_message'].sort());
  assert.deepEqual(entry.hooks, [{type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/scope-check.mjs'], timeout: 10}]);
  assert.match(hooks.description, /LESSONS_SCOPE_CHECK=off/);
});

test('the hook writes nothing, starts nothing, and holds only ASCII and no unicode escape', () => {
  const src = readFileSync(HOOK, 'utf8');
  assert.doesNotMatch(src, /[^\x00-\x7F]/);
  assert.doesNotMatch(src, /\\u[0-9a-fA-F{]/);
  assert.doesNotMatch(src, /\brequire\s*\(|\bimport\s*\(/);
  for (const word of ['child_process', 'node:net', 'node:http', 'node:https', 'dgram', 'worker_threads', 'process.binding', 'writeSync', 'writeFileSync', 'appendFileSync', 'createWriteStream', 'mkdirSync', 'rmSync', 'unlinkSync', 'renameSync', 'copyFileSync', 'linkSync', 'symlinkSync', 'truncate', 'chmod', 'O_WRONLY', 'O_RDWR', 'O_CREAT', 'O_APPEND', 'O_TRUNC'])
    assert.ok(!src.includes(word), `the hook mentions ${word}`);
  for (const m of src.matchAll(/openSync\(([^)]*)\)/g)) assert.match(m[1], /OPEN|O_RDONLY/, `an open that may not be read-only: ${m[1]}`);
  // Claude Code only: the Codex plugin has none of the tools it reads.
  assert.throws(() => readFileSync(join(ROOT, 'plugins/lessons-learned-codex/hooks/scope-check.mjs')), {code: 'ENOENT'});
});
