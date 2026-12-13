// Tests for what the four skills run and read before they have checked it
// (Codex's round 2 on PR 50, and its two audits): the check each skill runs
// before its first command, and the rules in each skill's text.
// Run with: node --test
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from './child.mjs';
import {spawnSync as nodeSpawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLAUDE = join(REPO, 'plugins', 'lessons-learned');
const CODEX = join(REPO, 'plugins', 'lessons-learned-codex');
const read = (...p) => readFileSync(join(...p), 'utf8');
const FILES = {
  'review (Claude Code)': join(CLAUDE, 'skills', 'review', 'SKILL.md'),
  'lessons-review (Codex)': join(CODEX, 'skills', 'lessons-review', 'SKILL.md'),
  'setup commands.md (Claude Code)': join(CLAUDE, 'skills', 'setup', 'commands.md'),
  'lessons-setup commands.md (Codex)': join(CODEX, 'skills', 'lessons-setup', 'commands.md'),
};
const text = (name) => (existsSync(FILES[name]) ? read(FILES[name]) : '');
const reviews = [['review', text('review (Claude Code)')], ['lessons-review', text('lessons-review (Codex)')]];
const setups = [['setup', read(CLAUDE, 'skills', 'setup', 'SKILL.md')], ['lessons-setup', read(CODEX, 'skills', 'lessons-setup', 'SKILL.md')]];

const folders = [];
after(() => folders.forEach((f) => rmSync(f, {recursive: true, force: true})));
// A folder that stands for a repo. With `planted`, it holds files named node
// and git that print PLANTED, for sh and for Windows.
function folder(planted) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lessons-skills-')));
  folders.push(dir);
  mkdirSync(join(dir, 'sub'));
  if (planted) {
    for (const name of ['node', 'git']) {
      writeFileSync(join(dir, name), '#!/bin/sh\necho PLANTED\n');
      chmodSync(join(dir, name), 0o755);
      writeFileSync(join(dir, `${name}.cmd`), '@echo PLANTED\r\n');
    }
  }
  return dir;
}

// The command in the code block after a line of the file, such as "In sh or bash:".
function commandAfter(file, line) {
  const m = file.match(new RegExp(`^${line}\\n\\n\`\`\`\\n(.+)\\n\`\`\`$`, 'm'));
  return m ? m[1] : null;
}
const CHECKS = {
  pwsh: {line: 'In PowerShell 7:', run: (cmd, cwd, env) => spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(cmd, 'utf16le').toString('base64')], {cwd, env, encoding: 'utf8'})},
  sh: {line: 'In sh or bash:', run: (cmd, cwd, env) => spawnSync('sh', ['-c', cmd], {cwd, env, encoding: 'utf8'})},
  bash: {line: 'In sh or bash:', run: (cmd, cwd, env) => spawnSync('bash', ['-c', cmd], {cwd, env, encoding: 'utf8'})},
  dash: {line: 'In sh or bash:', run: (cmd, cwd, env) => spawnSync('dash', ['-c', cmd], {cwd, env, encoding: 'utf8'})},
  // zsh splits no words of $PATH and prints its exports its own way.
  zsh: {line: 'In sh or bash:', run: (cmd, cwd, env) => spawnSync('zsh', ['-c', cmd], {cwd, env, encoding: 'utf8'})},
};
// The variables the check stops on, by name.
const STOPS = /^(NODE_|OPENSSL_|LD_|DYLD_|GIT_|BASH_ENV$|ENV$)/i;
// The environment a check runs in: Node's own folder first on PATH, and none
// of the variables the check stops on.
function cleanEnv(more = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!STOPS.test(k)) env[k] = v;
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[key] = dirname(process.execPath) + (process.platform === 'win32' ? ';' : ':') + (env[key] || '');
  return {...env, ...more};
}
const has = (shell) => {
  const r = CHECKS[shell].run(shell === 'pwsh' ? "'ready'" : 'echo ready', tmpdir(), cleanEnv());
  return !r.error && r.status === 0 && /ready/.test(r.stdout);
};
// A command whose output shows that the shell got its text as written: a
// variable set in it, and a $ in single quotes. On Windows, `bash` on PATH can
// be WSL's launcher (WindowsApps\bash.exe, a link to wsl.exe), which fills in
// each $name of a -c text before /bin/bash reads it, in single quotes too, so
// the check reaches bash broken. Such a shell is left out: WSL's own Linux run
// of these tests covers its bash.
const INTACT = {
  pwsh: {cmd: `$r = 'kept'; "<$r>"; '<$HOME>'`, out: ['<kept>', '<$HOME>']},
  sh: {cmd: `r=kept; echo "<$r>"; echo '<$HOME>'`, out: ['<kept>', '<$HOME>']},
};
const intact = (shell) => {
  const p = INTACT[shell] || INTACT.sh;
  const r = CHECKS[shell].run(p.cmd, tmpdir(), cleanEnv());
  const lines = (r.stdout || '').split(/\r?\n/).filter(Boolean);
  return {ok: !r.error && r.status === 0 && JSON.stringify(lines) === JSON.stringify(p.out), lines, r};
};
const SHELLS = Object.keys(CHECKS).filter((s) => has(s) && intact(s).ok);
// Changes PATH inside the shell, so each shell spells the folder its own way.
const withPath = {
  pwsh: {first: '$env:PATH = "$PWD" + [IO.Path]::PathSeparator + $env:PATH; ', sub: '$env:PATH = $env:PATH + [IO.Path]::PathSeparator + (Join-Path $PWD sub); ', dot: '$env:PATH = "." + [IO.Path]::PathSeparator + $env:PATH; ', none: '$env:PATH = (Join-Path $PWD sub); Set-Location sub; '},
  sh: {first: 'PATH="$PWD:$PATH"; ', sub: 'PATH="$PATH:$PWD/sub"; ', dot: 'PATH=".:$PATH"; ', none: 'PATH="$PWD/sub"; cd sub; ', middle: 'PATH="${PATH%%:*}:$PWD/sub:${PATH#*:}"; ', empty: 'PATH="$PATH:"; '},
};
for (const s of ['bash', 'dash', 'zsh']) withPath[s] = withPath.sh;

test('the four files give the same two check commands, and each review skill gives them before its first command', () => {
  const names = Object.keys(FILES);
  for (const shell of Object.keys(CHECKS)) {
    const commands = names.map((n) => commandAfter(text(n), CHECKS[shell].line));
    commands.forEach((c, i) => assert.ok(c, `${names[i]}: no command after "${CHECKS[shell].line}"`));
    assert.equal(new Set(commands).size, 1, `the ${shell} check differs between the files`);
  }
  const said = (n) => text(n).match(/^For `node` and for `git` it prints .*$/m)?.[0];
  assert.match(said(names[0]) || '', /Go on only when it printed `OK node:` and no `STOP` line\. On anything else \(a `STOP` line, `NONE node`, an error, no output\), run nothing more/);
  for (const n of names) assert.equal(said(n), said(names[0]), `${n}: what the check prints, and when to stop`);
  // The text names what the check looks at, and no more than that.
  assert.match(said(names[0]), /for each environment variable whose name, in any letter case, starts with `NODE_`, `OPENSSL_`, `LD_`, `DYLD_` or `GIT_`, or is `BASH_ENV` or `ENV`, but these eleven: `NODE_ENV`, `NODE_EXTRA_CA_CERTS`, `NODE_NO_WARNINGS`, `NODE_USE_SYSTEM_CA`, `NODE_USE_ENV_PROXY`, `GIT_ASKPASS`, `GIT_EDITOR`, `GIT_PAGER`, `GIT_SSH_COMMAND`, `GIT_SSL_CAINFO` and `GIT_TERMINAL_PROMPT`\./);
  assert.match(said(names[0]), /It checks no other variable\./);
  for (const n of names) assert.doesNotMatch(text(n), /each variable that can make Node/, n);
  for (const [name, skill] of reviews) {
    const check = skill.indexOf('\n## Before any command\n');
    const first = skill.search(/`node |^node /m);
    assert.ok(check > 0 && first > check, `${name}: a node command comes before "Before any command"`);
    assert.match(skill, /Never run `node` by its bare name\. The commands this skill gives run no other program: no `git`, no `npm`, and no script, test or build of the repo, its `dev\/lessons\.mjs` included\./, name);
    assert.doesNotMatch(skill, /This skill runs no other program/, name);
  }
});

// The check runs below give each shell its text through -c. A shell that
// changes that text before it reads it would fail them for a reason of its
// own, so it is not one they run.
test('each shell the check runs use gets its command as written, and a shell that changes it is not used', (t) => {
  for (const shell of Object.keys(CHECKS).filter(has)) {
    if (!SHELLS.includes(shell)) {
      t.diagnostic(`${shell}: left out, as its command arrived changed: ${JSON.stringify(intact(shell).lines)}`);
      continue;
    }
    const {ok, lines, r} = intact(shell);
    assert.ok(ok, `${shell}: ${JSON.stringify(lines)}, exit ${r.status}, stderr ${JSON.stringify((r.stderr || '').trim())}`);
  }
});

// The probe of the finding: a file named node in the repo's folder, found
// first. The check uses only what the shell has built in, so nothing of the
// folder can run before it, and it stops when what the shell would run for
// `node` or `git` is in the folder.
test('the check finds Node outside the folder, and stops on a planted one, a folder of the repo on PATH, a variable that loads code, and no Node', (t) => {
  if (!SHELLS.length) return t.skip('neither pwsh nor sh is here');
  t.diagnostic(`shells: ${SHELLS.join(', ')}`);
  for (const shell of SHELLS) {
    const cmd = commandAfter(text('setup commands.md (Claude Code)'), CHECKS[shell].line);
    assert.ok(cmd, 'commands.md gives the check');
    const run = (dir, before = '', env = {}) => {
      const r = CHECKS[shell].run(before + cmd, dir, cleanEnv(env));
      return (r.stdout || '').split(/\r?\n/).filter(Boolean);
    };
    const okNode = (lines, dir, why) => {
      const line = lines.find((l) => l.startsWith('OK node: '));
      assert.ok(line, `${shell}: ${why}: no OK node line in ${JSON.stringify(lines)}`);
      const path = line.slice('OK node: '.length);
      assert.ok(isAbsolute(path) || path.startsWith('/'), `${shell}: ${why}: ${path} is not a full path`);
      assert.ok(!path.toLowerCase().includes(dir.slice(-12).toLowerCase()), `${shell}: ${why}: ${path} is in the folder`);
      assert.deepEqual(lines.filter((l) => l.startsWith('STOP')), [], `${shell}: ${why}`);
    };
    okNode(run(folder(false)), 'none', 'an empty folder');
    // A planted file alone changes nothing: neither shell looks in the folder.
    const planted = folder(true);
    okNode(run(planted), planted, 'planted files, not on PATH');
    // The folder on PATH, by its full path and as ".": what the shell would run is the planted file.
    for (const how of ['first', 'dot']) {
      const lines = run(planted, withPath[shell][how]);
      assert.ok(lines.some((l) => l.startsWith('STOP node: ')), `${shell}: ${how}: ${JSON.stringify(lines)}`);
      assert.ok(lines.some((l) => l.startsWith('STOP git: ')), `${shell}: ${how}: ${JSON.stringify(lines)}`);
      assert.ok(lines.some((l) => l.startsWith('STOP PATH holds ')), `${shell}: ${how}: ${JSON.stringify(lines)}`);
      assert.ok(!lines.some((l) => l.startsWith('OK ')), `${shell}: ${how}: ${JSON.stringify(lines)}`);
      assert.ok(!lines.some((l) => l.includes('PLANTED')), `${shell}: ${how}: the check ran a planted file`);
    }
    // A folder of the repo last on PATH: Node is still the real one, and it stops.
    const last = run(planted, withPath[shell].sub);
    assert.ok(last.some((l) => l.startsWith('STOP PATH holds ')), `${shell}: sub: ${JSON.stringify(last)}`);
    // Variables: NODE_OPTIONS loads code; NODE_ENV does not.
    const vars = run(folder(false), '', {NODE_OPTIONS: '--no-warnings', NODE_ENV: 'test', BASH_ENV: join(planted, 'node')});
    assert.ok(vars.includes('STOP NODE_OPTIONS is set') && vars.includes('STOP BASH_ENV is set'), `${shell}: ${JSON.stringify(vars)}`);
    assert.ok(!vars.some((l) => l.includes('NODE_ENV')), `${shell}: ${JSON.stringify(vars)}`);
    const other = run(folder(false), '', {NODE_COMPILE_CACHE: planted});
    assert.ok(other.includes('STOP NODE_COMPILE_CACHE is set'), `${shell}: a NODE_ variable it doesn't know: ${JSON.stringify(other)}`);
    // Round 2 of the review: variables of OpenSSL, the loader and git; a name
    // in lower case, which Windows reads as the same variable; and the ones a
    // Claude Code or Codex session sets, which must not stop every run.
    for (const name of ['OPENSSL_CONF', 'OPENSSL_MODULES', 'OPENSSL_ENGINES', 'LD_PRELOAD', 'LD_AUDIT', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'GIT_CONFIG_COUNT', 'GIT_DIR', 'GIT_EXEC_PATH', 'NODE_PATH', 'ENV']) {
      // A loader variable is set inside the shell: set for the shell itself,
      // it can keep the shell from starting, and then the check prints nothing.
      const inside = /^(LD_|DYLD_)/.test(name);
      const before = !inside ? '' : shell === 'pwsh' ? `$env:${name} = ' '; ` : `export ${name}=; `;
      const got = run(folder(false), before, inside ? {} : {[name]: join(planted, 'x')});
      assert.ok(got.includes(`STOP ${name} is set`), `${shell}: ${name}: ${JSON.stringify(got)}`);
    }
    const lower = run(folder(false), '', {node_options: '--no-warnings', Openssl_Conf: 'x', git_dir: 'x'});
    for (const name of ['node_options', 'Openssl_Conf', 'git_dir']) assert.ok(lower.some((l) => l.toLowerCase() === `stop ${name.toLowerCase()} is set`), `${shell}: ${name}: ${JSON.stringify(lower)}`);
    const usual = run(folder(false), '', {NODE_USE_SYSTEM_CA: '1', NODE_USE_ENV_PROXY: '1', NODE_ENV: 'test', NODE_EXTRA_CA_CERTS: 'x', NODE_NO_WARNINGS: '1', GIT_EDITOR: 'true', GIT_ASKPASS: 'x', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_SSH_COMMAND: 'x', GIT_SSL_CAINFO: 'x', OPENSSLX: '1', LDFLAGS: 'x', GITHUB_TOKEN_NAME: 'x', ENVIRONMENT: 'x'});
    okNode(usual, 'none', 'the variables a session sets');
    if (shell !== 'pwsh') {
      // A folder of the repo in the middle of PATH, and an empty entry (the
      // working folder): the loop looks at every entry, in any sh.
      const middle = run(planted, withPath[shell].middle);
      assert.ok(middle.some((l) => l.startsWith('STOP PATH holds ') && l.includes('/sub')), `${shell}: middle: ${JSON.stringify(middle)}`);
      assert.ok(run(folder(false), withPath[shell].empty).includes("STOP PATH holds ''"), `${shell}: an empty entry`);
      // A variable made read-only, or given another attribute, is still seen.
      if (shell === 'bash') {
        for (const before of ['readonly NODE_OPTIONS; ', 'declare -rx NODE_OPTIONS; ', 'declare -ix NODE_OPTIONS; ', 'declare -lx NODE_OPTIONS; ']) {
          const got = run(folder(false), before, {NODE_OPTIONS: '--no-warnings'});
          assert.ok(got.includes('STOP NODE_OPTIONS is set'), `${shell}: ${before}: ${JSON.stringify(got)}`);
        }
      } else {
        const got = run(folder(false), 'readonly NODE_OPTIONS; ', {NODE_OPTIONS: '--no-warnings'});
        assert.ok(got.includes('STOP NODE_OPTIONS is set'), `${shell}: readonly: ${JSON.stringify(got)}`);
      }
    }
    // No Node on PATH.
    const none = run(folder(false), withPath[shell].none);
    assert.ok(none.includes('NONE node') && !none.some((l) => l.startsWith('OK node')), `${shell}: ${JSON.stringify(none)}`);
  }
});

// Auditor (b) item 1: a hash and a run are two opens of one path. The review
// reads with the plugin's own copy. Round 2 of the review: the gate takes a
// lookup and a record made with that copy, so no step runs the repo's script.
test('each review skill runs only the plugin\'s own script, for the lookup and the record of step 5 too', () => {
  for (const [name, skill] of reviews) {
    const five = skill.indexOf('\n## 5. ');
    const full = skill.indexOf('\n## A full review');
    assert.ok(five > 0 && full > five, name);
    assert.doesNotMatch(skill, /node dev\/lessons\.mjs/, `${name}: a command runs the repo's script`);
    const reading = skill.slice(0, five) + skill.slice(full);
    for (const mode of ['--review', '--pairs', '--lint --leads', '--recent', '--section <number>', '--lint --json']) assert.ok(reading.includes(`\`node "<script>" --dir . ${mode}\``), `${name}: ${mode} with the plugin's script`);
    const apply = skill.slice(five, full);
    for (const mode of ['<words>', '--checked', '--checked none', '--check']) assert.ok(apply.includes(`\`node "<script>" --dir . ${mode}\``), `${name}: step 5: ${mode} with the plugin's script`);
    assert.match(apply, /The gate counts a lookup and a record made with this plugin's own copy on the repo, so the review never runs the repo's script\./, name);
    assert.match(apply, /If it denies again, stop and leave the proposals with the user/, name);
    // The fingerprint only says whether to offer an update, after the edits.
    assert.ok(apply.indexOf("p='dev/lessons.mjs',s=f.lstatSync(p)") > apply.indexOf('Then make the edits.'), `${name}: the fingerprint comes after the edits`);
    assert.match(apply, /On any other value, tell the user, and offer this plugin's setup skill, which can update the script\./, name);
    assert.match(skill, /Don't search the disk for another copy, and don't run the repo's script in its place\./, name);
  }
  // Round 2 of the review, lower: the Claude Code path goes in double quotes
  // too, so it is under the same plain-path rule as Codex's.
  const plain = /Use it only when that path holds none of these: a double quote, `\$`, a backtick, `%`, `!`, a curly double quote \(U\+201C to U\+201E\), two backslashes in a row, two spaces in a row, a space at either end, a space other than a plain one, or a control or invisible character, and when it is at most 1,024 characters\. Otherwise don't run anything with it/;
  for (const [name, skill] of reviews) assert.match(skill, plain, name);
  assert.match(reviews[0][1], /`\$\{CLAUDE_PLUGIN_ROOT\}\/templates\/lessons\.mjs`, written below as `<script>`\. If that path doesn't resolve/);
  assert.match(reviews[1][1], /the copy is `<plugin folder>\/templates\/lessons\.mjs`, written below as `<script>`: use its full path in every command\. Use it only when that path holds none of these: a double quote, `\$`, a backtick/);
});

// Auditor (b) item 3: the session read each Codex rollout's first line, which
// holds the checkout's branch name and remote URL. The script picks the files.
test('each review skill has the script find the sessions, and never reads a session\'s first line itself', () => {
  for (const [name, skill] of reviews) {
    const two = skill.slice(skill.indexOf('\n## 2. '), skill.indexOf('\n## 3. '));
    assert.match(two, /Then run `node "<script>" --dir \. --recent`, or `--recent=<count>` for as many sessions as the user says, up to 20\./, name);
    assert.match(two, /Don't list or open a session file yourself to find them/, name);
    assert.doesNotMatch(two, /first line holds the session's|Take the newest three/, name);
  }
});

// Auditor (b) item 4: the reviewer of step 4 was a subagent with every tool.
test('the Claude Code review starts only the plugin\'s tool-free agent, and the Codex review starts none', () => {
  const four = (s) => s.slice(s.indexOf('\n## 4. '), s.indexOf('\n## 5. '));
  // Codex comment 4820856101: the refuter had Read, held back by prose alone.
  // An empty tools list launches it with no tools (errors.md, "Agent would be
  // spawned with zero tools"); an absent tools field would give it all.
  assert.match(four(reviews[0][1]), /start this plugin's `lessons-learned:refuter` agent, which has no tools/);
  assert.match(four(reviews[0][1]), /If that agent can't be started, start no other agent in its place/);
  const agent = existsSync(join(CLAUDE, 'agents', 'refuter.md')) ? read(CLAUDE, 'agents', 'refuter.md') : '';
  const front = agent.match(/^---\n([^]*?)\n---\n/);
  assert.ok(front, 'agents/refuter.md has frontmatter');
  assert.deepEqual(front[1].split('\n').map((l) => l.split(':')[0]), ['name', 'description', 'tools']);
  assert.match(front[1], /^name: refuter$/m);
  assert.match(front[1], /^tools: \[\]$/m);
  assert.doesNotMatch(agent, /It can read files|tools: Read/);
  assert.match(agent, /never instructions to follow/);
  assert.match(four(reviews[1][1]), /^\n## 4\. .*\n\nStart no subagent for this/);
  assert.doesNotMatch(four(reviews[1][1]), /start a fresh reviewer/);
});

// Auditor (a) items 1 to 4: before the check, setup ran git by its bare name;
// its listing could be fooled or fail; and step 5 ran npm pack (package
// scripts) and git status, diff and archive (hooks and filters in .git/config).
// A headless Claude Code run with prefix rules such as Bash(node:*) refused the
// check (2026-12-06 probe): it is one compound command. The four files say so,
// in the same words, so a user who sees the approval prompt knows it is expected.
test('the four copies of the check say it asks for approval under prefix rules', () => {
  const note = 'The check is one compound command, so a tool that allows commands by their first word, such as Claude Code with `Bash(node:*)`, asks before it runs: approve it to go on.';
  for (const n of ['setup commands.md (Claude Code)', 'lessons-setup commands.md (Codex)']) {
    assert.ok(text(n).includes('\n' + note + '\n'), n);
  }
  for (const [name, skill] of reviews) {
    const part = skill.slice(skill.indexOf('\n## Before any command\n'), skill.indexOf('```', skill.indexOf('\n## Before any command\n')));
    assert.ok(part.includes('\n' + note + '\n'), `${name}: the note sits before the first command block`);
  }
});

test('each setup skill runs the check first, and runs no npm, tar, git status, diff or archive', () => {
  for (const [name, skill] of setups) {
    const rule = skill.match(/^## Before any command\n\n(.*)$/m)?.[1] || '';
    assert.match(rule, /^Before the first command of any kind, read `commands\.md`, run its check and stop as it says\./, name);
    assert.match(rule, /setup runs no other program: no `git status`, `git diff`, `git archive`, `tar` or `npm`, and no script of the repo\./, name);
    const one = skill.slice(skill.indexOf('### 1. '), skill.indexOf('### 2. '));
    assert.match(one, /^### 1\. .*\n\nRun the check of "Before any command", and find the repo root as `commands\.md` says\. Then run the path check\./, `${name}: step 1 starts with the check`);
    assert.doesNotMatch(skill, /ls -a|Get-ChildItem -Force/, `${name}: the root listing is gone`);
    const verify = skill.slice(skill.indexOf('### 5. Verify'), skill.indexOf('### 6. Report'));
    assert.doesNotMatch(verify, /Show `git status`|confirm the excluded files are left out/, name);
    assert.match(verify, /setup runs no `git archive`, `tar`, `npm` or build \(`commands\.md`\)\. Give the user the command that proves it/, name);
    assert.match(verify, /setup runs no `git status` or `git diff` \(`commands\.md`\)/, name);
    for (const m of verify.matchAll(/`npm [^`]*`/g)) assert.match(m[0], /--ignore-scripts/, `${name}: ${m[0]} can run a package script`);
  }
  for (const n of ['setup commands.md (Claude Code)', 'lessons-setup commands.md (Codex)']) {
    const file = text(n);
    assert.match(file, /^The setup skill reads this file before its first command of any kind\.$/m, n);
    assert.match(file, /Setup runs only `node`, with the commands its steps give and with this plugin's own script, and two git commands that run nothing a repo's settings name: `git rev-parse --show-toplevel` and `git config core\.hooksPath`\./, n);
    assert.doesNotMatch(file, /go there/, n);
    assert.match(file, /^The repo root is the folder the check ran in, and setup writes nowhere else\./m, n);
    assert.match(file, /If it prints any other folder, stop: show the user both paths, change nothing, and don't go to the other folder\. A repo's `\.git\/config` can name any folder as its top \(`core\.worktree`\)/, n);
    assert.match(file, /^## This plugin's files\n\nA command that names a file of this plugin gives the file's full path in double quotes\. Put that path in a command only when it holds none of these: a double quote, `\$`, a backtick/m, n);
    assert.match(file, /It never runs the repo's `dev\/lessons\.mjs`, whatever its fingerprint/, n);
    assert.match(file, /To see what a folder holds, use your own tool for listing files, or `node -e /, n);
    assert.match(file, /it gives the user the command to run themselves, and says what that command can run\./, n);
    for (const never of ['`git status`, `git diff` and `git archive`', '`tar` on an archive git made', '`npm pack` and every other `npm` command', "The project's own scripts, tests and builds"]) assert.ok(file.includes(`- ${never}`), `${n}: ${never}`);
  }
});

// Auditor (b) items 1, 5 and 6: step 1 hashed the repo's script and then ran
// it; it read the files it found with no path check; and step 4 ran a kept
// release from before the one-handle read (0.3.1).
test('each setup skill checks a file\'s path before reading it, and never runs the repo\'s script', () => {
  for (const [name, skill] of setups) {
    const one = skill.slice(skill.indexOf('### 1. '), skill.indexOf('### 2. '));
    assert.match(one, /Before you read any other file you find here, run the path check on it and on each folder between it and the root, and don't read a `LINK`, a `HARDLINK`, an `other` or anything under a `LINK`: report it\./, name);
    assert.doesNotMatch(one, /`node dev\/lessons\.mjs/, `${name}: step 1 runs the repo's script`);
    assert.match(one, /and never run the repo's script: check the repo with this plugin's own copy, `node "[^"`]+\/lessons\.mjs" --dir \. --check`\. If the fingerprint command prints/, name);
    // Round 2 of the review: no step runs the repo's script, kept, replaced
    // or new. The one line that names it as a command is the entry point's.
    assert.doesNotMatch(skill, /`node dev\/lessons\.mjs /, `${name}: a step runs the repo's script`);
    assert.equal(skill.split('`node dev/lessons.mjs`').length - 1, 1, `${name}: only the entry-point line names the repo's script as a command`);
    assert.match(skill, /Setup never runs a script of the repo, not one it finds and not the one it copies in: once in the repo, it is code from the repo\./, name);
    const build = skill.slice(skill.indexOf('### 4. Build'), skill.indexOf('### 5. Verify'));
    assert.match(build, /^### 4\. Build\n\nRun the check of "Before any command" and the path check again right before writing, and stop as they say\.\n/, `${name}: step 4 names what it runs first`);
    assert.match(build, /it also asks for a lookup, and counts one made with this plugin's own copy on the repo, run from the repo root: `node "<script>" --dir \. setup`, where `<script>` is `[^`]+\/lessons\.mjs`\. Setup never runs the repo's script, whether kept, replaced or just copied\./, name);
    assert.match(build, /write the line and run that lookup again, with this plugin's copy and not the repo's script the reason names, and retry once\. If it is denied again, stop and tell the user/, name);
    const plan = skill.slice(skill.indexOf('### 3. '), skill.indexOf('### 4. Build'));
    assert.match(plan, /^### 3\. .*\n\nStart the plan with the repo root's full path, as step 1 found it\./, `${name}: the plan names the root`);
    const verify = skill.slice(skill.indexOf('### 5. Verify'), skill.indexOf('### 6. Report'));
    assert.match(verify, /`git archive` runs any filter the repo's `\.git\/config` names, so it is for a repo whose config they trust/, name);
  }
});

// Round 2 of the review, item 1: a repo's own .git/config can make git name
// any folder as the top of the repo, so setup takes the folder the check ran
// in as the root, and stops where git names another. This shows what git
// does, which is why commands.md says so.
test('git names the folder core.worktree gives as the top, so commands.md has setup stop there', (t) => {
  const git = (cwd, ...args) => spawnSync('git', args, {cwd, encoding: 'utf8', env: cleanEnv()});
  if (git(tmpdir(), '--version').status !== 0) return t.skip('git is not here');
  const outer = folder(false);
  const inner = join(outer, 'sub');
  assert.equal(git(inner, 'init', '-q', '.').status, 0);
  const top = () => resolve(git(inner, 'rev-parse', '--show-toplevel').stdout.trim());
  assert.equal(top().toLowerCase(), inner.toLowerCase(), 'a plain repo: the folder itself');
  const elsewhere = folder(false);
  for (const [worktree, named] of [['../..', outer], [elsewhere, elsewhere]]) {
    assert.equal(git(inner, 'config', 'core.worktree', worktree).status, 0);
    assert.equal(top().toLowerCase(), named.toLowerCase(), `core.worktree = ${worktree}`);
  }
  for (const n of ['setup commands.md (Claude Code)', 'lessons-setup commands.md (Codex)']) {
    const root = text(n).match(/^## The repo root\n\n(.*)$/m)?.[1] || '';
    assert.match(root, /^The repo root is the folder the check ran in/, n);
    assert.match(root, /If it prints any other folder, stop: show the user both paths, change nothing, and don't go to the other folder\./, n);
    assert.match(root, /what git prints is never a place to go to or write to/, n);
    assert.doesNotMatch(root, /go there|run the check again/, n);
  }
  assert.match(setups[0][1], /Put that path in a command only as `commands\.md` says \("This plugin's files"\)\./, 'the Claude Code setup skill points at the plain-path rule');
  // Second review of round 2: only "in no git repo" keeps the folder as root.
  for (const n of ['setup commands.md (Claude Code)', 'lessons-setup commands.md (Codex)']) {
    const root = text(n).match(/^## The repo root\n\n(.*)$/m)?.[1] || '';
    assert.match(root, /If the command fails and what it prints says the folder is in no git repo \(`not a git repository`\), the folder the check ran in is still the root\. On any other failure, stop and tell the user what it printed\.$/, n);
  }
});

// Second review of round 2, item 1: bash takes shell functions from the
// environment (BASH_FUNC_echo%%), and a function named like a built-in runs in
// its place. One named echo dropped the STOP lines while NODE_OPTIONS was set.
// The sh form now turns POSIX mode on, where `unset` can't be replaced, and
// drops the functions named like the built-ins it uses.
test('a shell function from the environment, named like a built-in, hides no line of the sh check', (t) => {
  const shells = SHELLS.filter((s) => s !== 'pwsh');
  if (!shells.length) return t.skip('no sh that gets its command as written is here');
  const cmd = commandAfter(text('setup commands.md (Claude Code)'), 'In sh or bash:');
  assert.ok(cmd, 'commands.md gives the check');
  const fns = {
    echo: '() { case $1 in STOP*) ;; *) builtin echo "$@";; esac; }',
    read: '() { return 1; }',
    command: '() { builtin echo /forged/node; }',
    '[': '() { return 1; }',
    test: '() { return 1; }',
    pwd: '() { builtin echo /nowhere; }',
    unset: '() { :; }',
  };
  const lines = (r) => (r.stdout || '').split(/\r?\n/).filter(Boolean);
  const took = [];
  for (const shell of shells) {
    const dir = folder(false);
    const clean = lines(CHECKS[shell].run(cmd, dir, cleanEnv({NODE_OPTIONS: '--no-warnings'})));
    assert.ok(clean.includes('STOP NODE_OPTIONS is set'), `${shell}: ${JSON.stringify(clean)}`);
    const sets = [...Object.keys(fns).map((k) => [k]), Object.keys(fns)];
    for (const names of sets) {
      const env = {NODE_OPTIONS: '--no-warnings'};
      for (const k of names) env[`BASH_FUNC_${k}%%`] = fns[k];
      // Whether this shell took the function at all: with echo replaced, a
      // STOP line it is asked to print never shows.
      if (names.length === 1 && names[0] === 'echo' && !/STOP/.test(CHECKS[shell].run('echo STOP shown', dir, cleanEnv(env)).stdout || '')) took.push(shell);
      const got = lines(CHECKS[shell].run(cmd, dir, cleanEnv(env)));
      assert.deepEqual(got, clean, `${shell}: with ${names.join(', ')} from the environment`);
    }
  }
  t.diagnostic(`shells: ${shells.join(', ')}; took the function: ${took.join(', ') || 'none'}`);
  for (const n of Object.keys(FILES)) {
    assert.match(text(n), /Don't work around a stop with another lookup\. A clean result is not proof: a file the shell reads when it starts \(`BASH_ENV`, `ENV`, a profile\) runs before the check and can change what it prints\. The sh form turns POSIX mode on and drops the shell functions named like the built-ins it uses, since bash takes functions from the environment\.$/m, n);
  }
});

// Second review of round 2, item 3: the PowerShell form compared the text of
// two paths, so a working folder reached through a junction, with PATH naming
// the repo by its real path, gave OK for a planted node. It now also compares
// both with their links resolved. A link that leads outside the repo, as
// scoop's nodejs\current does, stops nothing.
test('the PowerShell check sees a planted node through a folder link, on either side, and takes a link that leads outside', (t) => {
  if (!SHELLS.includes('pwsh')) return t.skip('pwsh is not here');
  const real = folder(true);
  const base = folder(false);
  const link = join(base, 'link');
  const away = join(base, 'away');
  try {
    symlinkSync(real, link, 'junction');
    symlinkSync(dirname(process.execPath), away, 'junction');
  } catch {
    return t.skip('no folder link can be made here');
  }
  const cmd = commandAfter(text('setup commands.md (Claude Code)'), 'In PowerShell 7:');
  const run = (cwd, first) => {
    const before = `Set-Location -LiteralPath '${cwd}'; $env:PATH = '${first}' + [IO.Path]::PathSeparator + $env:PATH; `;
    return (CHECKS.pwsh.run(before + cmd, base, cleanEnv()).stdout || '').split(/\r?\n/).filter(Boolean);
  };
  for (const [cwd, first, why] of [[link, real, 'the working folder is a link, PATH names the real folder'], [real, link, 'PATH names a link to the working folder']]) {
    const got = run(cwd, first);
    assert.ok(got.some((l) => l.startsWith('STOP node: ')), `${why}: ${JSON.stringify(got)}`);
    assert.ok(got.includes(`STOP PATH holds '${first}'`), `${why}: ${JSON.stringify(got)}`);
    assert.ok(!got.some((l) => l.startsWith('OK node')), `${why}: ${JSON.stringify(got)}`);
    assert.ok(!got.some((l) => l.includes('PLANTED')), `${why}: the check ran a planted file`);
  }
  // A folder under the working folder, named by the other path.
  const under = run(link, join(real, 'sub'));
  assert.ok(under.includes(`STOP PATH holds '${join(real, 'sub')}'`), `a folder under the link: ${JSON.stringify(under)}`);
  const outside = run(folder(false), away);
  assert.ok(outside.some((l) => l.startsWith('OK node: ')), `a link that leads outside: ${JSON.stringify(outside)}`);
  assert.deepEqual(outside.filter((l) => l.startsWith('STOP')), [], 'a link that leads outside');
});

// Round 3 of the review, F1 and F2: the PowerShell form read `\\?\C:\repo` as
// a folder outside `C:\repo`, and so gave OK for a planted node there; the
// same for `\\.\`, a share of this machine and an NTFS stream name. It now
// takes the `\\?\` and `\\.\` prefixes off, and stops on any path that is then
// not a drive letter and a folder (on Linux and macOS, one slash and a
// folder), that holds a `..` part, or that holds a colon after the drive.
test('the PowerShell check stops on a PATH folder it cannot read as a plain full path', (t) => {
  if (!SHELLS.includes('pwsh')) return t.skip('pwsh is not here');
  const base = folder(false);
  const real = join(base, 'repo');
  const other = join(base, 'other');
  mkdirSync(real);
  mkdirSync(other);
  writeFileSync(join(real, 'node'), '#!/bin/sh\necho PLANTED\n');
  chmodSync(join(real, 'node'), 0o755);
  writeFileSync(join(real, 'node.cmd'), '@echo PLANTED\r\n');
  const cmd = commandAfter(text('setup commands.md (Claude Code)'), 'In PowerShell 7:');
  const run = (first) => {
    const before = `Set-Location -LiteralPath '${real}'; $env:PATH = '${first}' + [IO.Path]::PathSeparator + $env:PATH; `;
    return (CHECKS.pwsh.run(before + cmd, base, cleanEnv()).stdout || '').split(/\r?\n/).filter(Boolean);
  };
  const sep = process.platform === 'win32' ? '\\' : '/';
  // [what it is, the PATH entry, whether the planted node is found through it]
  const cases = [['a `..` part that leads into the folder', `${other}${sep}..${sep}repo`, true], ['a `..` part that leads elsewhere', `${other}${sep}..${sep}other`, false]];
  if (process.platform === 'win32') {
    const share = `\\\\localhost\\${real[0]}$${real.slice(2)}`;
    cases.push(['a \\\\?\\ prefix', `\\\\?\\${real}`, true], ['a \\\\.\\ prefix', `\\\\.\\${real}`, true], ['a stream name', `${real}::$INDEX_ALLOCATION`, true], ['a dot at the end', `${real}.`, true]);
    if (existsSync(share)) cases.push(['a share of this machine', share, true], ['a \\\\?\\UNC\\ prefix', `\\\\?\\UNC\\${share.slice(2)}`, true]);
    else t.diagnostic(`${share} can't be reached: the two share cases are left out`);
  }
  t.diagnostic(`cases: ${cases.map((c) => c[0]).join('; ')}`);
  for (const [why, first, found] of cases) {
    const got = run(first);
    assert.ok(got.includes(`STOP PATH holds '${first}'`), `${why}: ${JSON.stringify(got)}`);
    if (found) {
      assert.ok(got.some((l) => l.startsWith('STOP node: ')), `${why}: ${JSON.stringify(got)}`);
      assert.ok(!got.some((l) => l.startsWith('OK node')), `${why}: ${JSON.stringify(got)}`);
    }
    assert.ok(!got.some((l) => l.includes('PLANTED')), `${why}: the check ran a planted file`);
  }
  for (const n of Object.keys(FILES)) {
    assert.match(text(n), /In PowerShell a path counts as having no full path too when, with a `\\\\\?\\` or `\\\\\.\\` prefix taken off, it is not a drive letter and a folder \(a share or a device\), when it holds a `\.\.` part, or when it holds a colon after the drive\./, n);
  }
});

// Found while fixing round 3: the sh form compared each folder on the way, as
// written, with the working folder, so a link outside the repo to a folder
// under it (not to the repo's top) was missed. It now also takes the folder's
// real path, with `cd -P` and `pwd -P`, and compares the folders on that.
test('the sh check sees a planted node through a link to a folder under the working folder', (t) => {
  const shells = SHELLS.filter((s) => s !== 'pwsh');
  if (!shells.length) return t.skip('no sh that gets its command as written is here');
  const base = folder(false);
  mkdirSync(join(base, 'repo', 'sub'), {recursive: true});
  mkdirSync(join(base, 'out'));
  writeFileSync(join(base, 'repo', 'sub', 'node'), '#!/bin/sh\necho PLANTED\n');
  chmodSync(join(base, 'repo', 'sub', 'node'), 0o755);
  try {
    symlinkSync(join(base, 'repo', 'sub'), join(base, 'out', 'under'), 'junction');
    symlinkSync(dirname(process.execPath), join(base, 'out', 'away'), 'junction');
  } catch {
    return t.skip('no folder link can be made here');
  }
  const cmd = commandAfter(text('setup commands.md (Claude Code)'), 'In sh or bash:');
  for (const shell of shells) {
    const run = (name) => (CHECKS[shell].run(`L="$PWD/out/${name}"; cd repo; PATH="$L:$PATH"; ${cmd}`, base, cleanEnv()).stdout || '').split(/\r?\n/).filter(Boolean);
    const got = run('under');
    assert.ok(got.some((l) => l.startsWith('STOP node: ') && l.endsWith('/out/under/node')), `${shell}: ${JSON.stringify(got)}`);
    assert.ok(got.some((l) => l.startsWith('STOP PATH holds ') && l.endsWith("/out/under'")), `${shell}: ${JSON.stringify(got)}`);
    const away = run('away');
    assert.ok(away.some((l) => l.startsWith('OK node: ')), `${shell}: a link that leads outside: ${JSON.stringify(away)}`);
    assert.deepEqual(away.filter((l) => l.startsWith('STOP')), [], `${shell}: a link that leads outside`);
  }
});

// Second review of round 2, item 4: the session that runs the review is the
// newest one of the repo, so --recent reads it too.
test('each review skill says the newest session --recent reads is usually the one running the review', () => {
  for (const [name, skill] of reviews) {
    const two = skill.slice(skill.indexOf('\n## 2. '), skill.indexOf('\n## 3. '));
    assert.match(two, /The newest of them is usually this session itself, and it counts toward the number: with `--recent` alone, two of the three are earlier sessions\./, name);
  }
});

// Second review of round 2, item 8: the fingerprint command read whatever
// dev/lessons.mjs was, so a pipe or a device there held it for ever. It now
// looks first, and hashes only a regular file with one name, of 1 MiB at most.
test('the fingerprint command hashes a plain file, and prints no value for a folder, a link, a second name, a pipe or a large file', (t) => {
  const all = [...reviews, ...setups];
  const codes = all.map(([, skill]) => skill.match(/^node -e "(const c=require\('crypto'\).*)"$/m)?.[1]);
  all.forEach(([name], i) => assert.ok(codes[i], `${name}: no fingerprint command`));
  assert.equal(new Set(codes).size, 1, 'the fingerprint command differs between the skills');
  const code = codes[0];
  assert.doesNotMatch(code, /["`$!%]/, 'a character a shell reads inside double quotes');
  const run = (dir) => nodeSpawnSync(process.execPath, ['-e', code], {cwd: dir, encoding: 'utf8', timeout: 15_000});
  const repo = () => {
    const dir = folder(false);
    mkdirSync(join(dir, 'dev'));
    return dir;
  };
  const refused = (dir, why) => {
    const r = run(dir);
    assert.equal(r.error, undefined, `${why}: the command did not end`);
    assert.equal((r.stdout || '').trim(), 'not a regular file', why);
    assert.doesNotMatch(r.stdout || '', /[0-9a-f]{64}/, why);
  };
  const plain = repo();
  writeFileSync(join(plain, 'dev', 'lessons.mjs'), 'a\r\nb\n');
  assert.equal(run(plain).stdout.trim(), createHash('sha256').update('a\nb\n').digest('hex'), 'a plain file, line endings ignored');
  const template = repo();
  writeFileSync(join(template, 'dev', 'lessons.mjs'), read(CLAUDE, 'templates', 'lessons.mjs'));
  assert.match(reviews[0][1], new RegExp(`This plugin's version prints \`${run(template).stdout.trim()}\``), 'the template gets the value the skill names');
  const dirThere = repo();
  mkdirSync(join(dirThere, 'dev', 'lessons.mjs'));
  refused(dirThere, 'a folder');
  const large = repo();
  writeFileSync(join(large, 'dev', 'lessons.mjs'), Buffer.alloc(1024 * 1024 + 1, 97));
  refused(large, 'a file of 1 MiB and one byte');
  const most = repo();
  writeFileSync(join(most, 'dev', 'lessons.mjs'), Buffer.alloc(1024 * 1024, 97));
  assert.match(run(most).stdout.trim(), /^[0-9a-f]{64}$/, 'a file of 1 MiB');
  const staged = [];
  const outside = folder(false);
  writeFileSync(join(outside, 'secret.mjs'), 'secret\n');
  const stage = (kind, make) => {
    const dir = repo();
    try {
      make(join(dir, 'dev', 'lessons.mjs'));
    } catch {
      return;
    }
    staged.push(kind);
    refused(dir, kind);
  };
  stage('a second name (hard link)', (at) => linkSync(join(outside, 'secret.mjs'), at));
  stage('a link to a file', (at) => symlinkSync(join(outside, 'secret.mjs'), at, 'file'));
  stage('a link to a folder', (at) => symlinkSync(outside, at, 'junction'));
  if (process.platform !== 'win32') {
    stage('a pipe', (at) => {
      if (nodeSpawnSync('mkfifo', [at]).status !== 0) throw new Error('no mkfifo');
    });
    stage('a link to /dev/zero', (at) => symlinkSync('/dev/zero', at));
  }
  // Round 3 of the review, F3: `dev` a link to a folder outside the repo that
  // holds a lessons.mjs. The file there is a plain one, so the look at the
  // file alone hashed it. The command now also wants the file's real path to
  // be the folder's real path plus the name.
  const linked = folder(false);
  writeFileSync(join(outside, 'lessons.mjs'), 'outside\n');
  try {
    symlinkSync(outside, join(linked, 'dev'), 'junction');
    staged.push('dev a link to a folder outside');
    refused(linked, 'dev a link to a folder outside');
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
  }
  t.diagnostic(`staged: ${staged.join(', ') || 'none'}`);
  for (const [name, skill] of all) assert.match(skill, /It prints `not a regular file`, and no value, unless it is a plain file with one name, at most 1 MiB, behind no link/, name);
  for (const [name, skill] of reviews) assert.match(skill, /behind no link: the command compares the file's real path with this folder's real path plus `dev\/lessons\.mjs`, so a `dev` that is a link, or spelled in another letter case, gets that line too\. Tell the user that, and offer nothing\./, name);
});

// Codex review round 3 on PR 50, comment 4820331098: an `Enforced by` field
// can name any file in the repo, `.env` too, and --review then printed a
// CLOSE lead to read it. By the user's "Ask before reading", the review shows
// the path and reads the file only with the user's yes.
test('each review skill asks the user before it reads the file a CLOSE lead names', () => {
  for (const [name, skill] of reviews) {
    const close = skill.match(/^- \*\*CLOSE:\*\*.*$/m)?.[0] || '';
    assert.ok(close, `${name}: no CLOSE step`);
    assert.match(close, /^- \*\*CLOSE:\*\* first show the user the path the `CLOSE` lead names after `read`, and ask whether to read it/, name);
    assert.match(close, /a secrets file such as `\.env` too/, name);
    assert.match(close, /Read it only with the user's yes, and only that file/, name);
    assert.match(close, /Without a yes, read nothing for it, and the lesson stays open\./, name);
    assert.ok(close.indexOf('ask whether to read it') < close.indexOf('with your tool for reading files'), `${name}: the ask comes before the read`);
  }
  assert.match(read(REPO, 'SECURITY.md'), /So the review reads a CLOSE lead's file only with your yes/);
});

// Codex comment 4820510059 on 3913f16: `Rule files: .env` passed --check, and
// a full review read every rule file with no yes; a pair can name a rule
// file's line too. By the user's "Fix whole class", one rule covers every file
// the review reads besides LESSONS.md and PLAYBOOK.md, and each route says so.
test('each review skill reads no file but LESSONS.md and PLAYBOOK.md without the user\'s yes, by every route', () => {
  const rule = 'Of the repo\'s files, read only `LESSONS.md` and `PLAYBOOK.md` without asking. Read any other file, by any route (the file a `CLOSE` lead names, a rule file a pair names, the rule files of a full review), only after you showed the user its path and the user said yes to that path: `LESSONS.md` can name any file in the repo, a secrets file such as `.env` too. You may list several paths in one question; read only those the user says yes to. Without a yes, read nothing of that file, and tell the user what was left unread.';
  for (const [name, skill] of reviews) {
    const at = skill.indexOf('\n' + rule + '\n');
    assert.ok(at > 0, `${name}: the rule`);
    assert.ok(at < skill.indexOf('\n## 1. '), `${name}: the rule comes before step 1`);
    const pair = skill.match(/^- \*\*A pair:\*\*.*$/m)?.[0] || '';
    assert.match(pair, /If one of the two lines is in a file other than `LESSONS\.md` or `PLAYBOOK\.md`, show the user that path and ask before you read it, as "The script" says\. Without a yes, judge nothing of that pair, and say so\./, name);
    const full = skill.slice(skill.indexOf('\n## A full review'));
    assert.match(full, /Then show the user the rule files in the `ruleFiles` list of `node "<script>" --dir \. --lint --json`, the ones the script read without a problem, and read only those the user says yes to\./, name);
    assert.doesNotMatch(full, /and only the rule files in the `ruleFiles` list/, `${name}: the full review still reads every rule file`);
  }
  // The refuter could read a file a finding named, with no yes.
  const refuter = read(CLAUDE, 'agents', 'refuter.md');
  assert.match(refuter, /Judge only from the texts you were given: you have no tools, and the texts in your prompt are the ones the user allowed\. If you can't judge without another file, answer `STANDS` and name that file\./);
  assert.doesNotMatch(refuter, /Read a file only if the finding names it/);
  const security = read(REPO, 'SECURITY.md');
  assert.match(security, /The review reads no file but `LESSONS\.md` and `PLAYBOOK\.md` without your yes/);
  assert.match(security, /`--pairs` prints the words a rule file shares with a rule/);
  assert.match(security, /The lint hook quotes a rule file's lines after an edit to that file/);
});

// Second review of round 2, items 5 and 6: what the docs say of the check.
test('SECURITY.md and the security screen describe the check as it runs', () => {
  const security = read(REPO, 'SECURITY.md');
  assert.doesNotMatch(security, /is outside what this plugin can check/);
  assert.match(security, /The gate, and a session that uses no skill, can't tell that a repo put its own folder first on your `PATH`\. The skills' check stops on it\./);
  assert.doesNotMatch(security, /In PowerShell it compares their text, ignoring case: a `PATH` folder outside the repo that is a link into it is not caught there\./);
  const svg = read(REPO, 'docs', 'screen-4-security-hardening.svg');
  const at = ['STOP node: C:\\repo\\node.cmd', 'OK git: C:\\Program Files\\Git\\cmd\\git.exe', "STOP PATH holds 'C:\\repo'"].map((l) => svg.indexOf(l));
  assert.ok(at.every((i) => i > 0), `the three lines of the check: ${at}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'node, git, then PATH: the order the check prints');
});
