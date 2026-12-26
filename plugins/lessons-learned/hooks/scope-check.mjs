#!/usr/bin/env node
// scope-check.mjs from the lessons-learned plugin: a PreToolUse hook for
// Claude Code. In a repo whose PLAYBOOK.md has "## Text for the user or a
// session", it denies outgoing text that asks to delete, push or force-change
// a branch, a tag or history without naming where: local, origin or another
// remote, GitHub, a PR, a fork, upstream, or `git` or `gh` before another
// word (taken as a command).
//
// The text it reads: a SendMessage message, an mcp__ccd_session_mgmt__send_message
// message, an mcp__ccd_session__start_session prompt and background, and the
// lines an Edit, MultiEdit or Write adds to a file that section names in
// backticks (performance-monitor's names `waiting.md`). The repo is the
// session's folder's for a message, and the file's for an edit.
//
// A nudge, not a security boundary: other tools and the reply's own text get
// past it. It reads the repo's PLAYBOOK.md, the file a Write replaces, and,
// only when it has found a sentence to deny, the session transcript, to count
// its own denies in the turn: after MAX_DENIES it lets every later call of
// the turn through, so a sentence it misreads
// can't hold a session up. It writes nothing, starts no program and opens no
// network connection. Every error lets the call through, and so does Claude
// Code when the hook runs past its timeout. LESSONS_SCOPE_CHECK=off in its
// environment turns it off. A call from a subagent (agent_id) passes: see
// the README.

import {closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, readlinkSync, realpathSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, resolve, sep} from 'node:path';

const HEADING = '## Text for the user or a session';
// Fixed text but for two pieces: the edited file's own name, for an edit
// (ASCII letters, digits, '.', '_' and '-' only: FILE_NAME), and the sentence
// of the call's own text it found, cleaned (shown).
const DENY_MARK = 'Scope check (PLAYBOOK.md';
const OFF = ' To turn this check off: LESSONS_SCOPE_CHECK=off (see the lessons-learned README).';
const MAX_DENIES = 2; // denies in a turn, after which every later call passes
const MAX_FILE = 1024 * 1024; // bytes of PLAYBOOK.md or an edited file read
const MAX_TEXT = 1024 * 1024; // characters of outgoing text looked at; a longer one passes
const MAX_PATH = 4096;
const MAX_PARTS = 512;
const CHUNK = 1024 * 1024; // bytes of transcript read at a time
const MAX_WINDOW = 32 * 1024 * 1024; // bytes of transcript read back at most
const MESSAGE_TOOLS = new Map([
  ['SendMessage', ['message', 'content']],
  ['mcp__ccd_session_mgmt__send_message', ['message']],
  ['mcp__ccd_session__start_session', ['prompt', 'background']],
]);
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write']);

const reason = (sentence, where) =>
  `${DENY_MARK}, 'Text for the user or a session'): ${where} asks to delete, push or force-change something without saying where. In the same sentence, name the copy (local, origin or another remote, GitHub), or give the exact command (such as \`git push origin --delete <branch>\` or \`git branch -D <branch>\`), and send it again. The sentence: "${sentence}". If it already names that, send it again as it is: after ${MAX_DENIES} denies in a turn this check lets the text through.${OFF}`;

// ---- Finding the sentence -----------------------------------------------------
//
// Text is read a line at a time, and a line a sentence at a time (split after
// . ! or ? and a space). A line that is a `git` or `gh` command, alone or
// after list marks, block-quote marks (>) or a prompt ($, PS>), is an exact
// command. A sentence is flagged
// when it holds an action word used as a verb and an object word, outside
// code spans, with no negation in the 60 characters before the action and no
// article or possessive right before it (a noun, not a verb), and
// no scope word or command anywhere in it, code spans included.
//
// The words were tuned on 3,438 texts that sessions in this plugin's author's
// repos sent with the tools it checks (dev/release-state.md, Q107).

// Base forms only: "deleted" or "pushes" reports, and "deleting it is the
// user's call" describes; neither asks.
const ACTION = /\b(?:delete|remove|prune|drop|push|force[- ]?push|hard[- ]?reset|rewrite|overwrite|clean up|destroy)\b/g;
// Things with a local and a remote copy. Not a commit (mostly the verb, as in
// "commit and push"), not a worktree (only ever local), and not a ref (mostly
// "reference", as in "(ref q195-push)").
const OBJECT = /\b(?:branch|branches|tag|tags|history)\b/;
// A word right before the action that makes it a noun: "before your push",
// "the push to main", "the owner's push word".
// A right single quote (U+2019) stands for an apostrophe, as in don't.
const APOS = `['${String.fromCharCode(0x2019)}]?`;
const NOUN_BEFORE = new RegExp(`(?:\\b(?:a|an|the|your|my|its|their|our|his|her|each|every|any|this|that|one|per|of|for|before|after)|[a-z]${APOS.slice(0, -1)}s)\\s+$`);
const NEGATION = new RegExp(`\\b(?:not|never|no|nor|without|don${APOS}t|doesn${APOS}t|didn${APOS}t|won${APOS}t|can${APOS}t|isn${APOS}t|aren${APOS}t|shouldn${APOS}t|mustn${APOS}t|cannot)\\b`);
const SCOPE = /\b(?:local|locally|origin|remote|remotes|remotely|upstream|github|pr|prs|pull request|pull requests|fork)\b/;
// `git branch -d x`, `git -C <dir> push`, `gh pr merge`, in code or not.
const COMMAND = /\b(?:git|gh)\s+-{0,2}[a-z]/;
const COMMAND_LINE = /^\s*(?:(?:[-*+>]|\d+[.)]|\$|PS>)\s*)*(?:git|gh)\s/i;

// `s` with each code span (a run of backticks, up to the next run of the same
// length) put as one space. One pass, and each run's next run of its length
// is found by a pointer that only moves forward, so the time is linear: a
// regex with a back-reference took quadratic time on a line of backticks.
function codeless(s) {
  const runs = [];
  for (let i = 0; i < s.length; ) {
    if (s.charCodeAt(i) !== 96) {
      i++;
      continue;
    }
    let j = i;
    while (j < s.length && s.charCodeAt(j) === 96) j++;
    runs.push([i, j - i]);
    i = j;
  }
  if (runs.length === 0) return s;
  const byLen = new Map();
  runs.forEach(([, len], k) => {
    if (!byLen.has(len)) byLen.set(len, []);
    byLen.get(len).push(k);
  });
  const next = new Map();
  let out = '';
  let from = 0;
  for (let k = 0; k < runs.length; k++) {
    const [start, len] = runs[k];
    const list = byLen.get(len);
    let p = next.get(len) ?? 0;
    while (p < list.length && list[p] <= k) p++;
    next.set(len, p);
    if (p === list.length) continue;
    out += `${s.slice(from, start)} `;
    from = runs[list[p]][0] + len;
    k = list[p];
  }
  return out + s.slice(from);
}

// Control and format characters (bidi marks, zero-width characters, the BOM,
// Unicode tag characters), every other default-ignorable code point and the
// line and paragraph separators: shown as a space. The class is the
// template's (templates/lessons.mjs, HIDDEN_CANDIDATE).
const HIDDEN = /^[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]$/u;
const shown = (s) => {
  const t = Array.from(s, (ch) => (HIDDEN.test(ch) ? ' ' : ch)).join('').replace(/\s+/g, ' ').trim();
  return t.length > 200 ? `${t.slice(0, 200)}...` : t;
};

// The first sentence of `text` that asks for an unscoped change, or null.
export function unscoped(text) {
  if (typeof text !== 'string' || text === '' || text.length > MAX_TEXT) return null;
  for (const line of text.split(/\r?\n|\r/)) {
    if (COMMAND_LINE.test(line)) continue;
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (flagged(sentence)) return shown(sentence);
    }
  }
  return null;
}

function flagged(sentence) {
  const all = sentence.toLowerCase();
  if (SCOPE.test(all) || COMMAND.test(all)) return false;
  const prose = codeless(all);
  if (!OBJECT.test(prose)) return false;
  ACTION.lastIndex = 0;
  for (let m; (m = ACTION.exec(prose)); ) {
    const before = prose.slice(Math.max(0, m.index - 60), m.index);
    if (!NEGATION.test(before) && !NOUN_BEFORE.test(before)) return true;
  }
  return false;
}

// ---- The repo -----------------------------------------------------------------

const foldAscii = (p) => (/^(win32|darwin)$/.test(process.platform) ? p.replace(/[A-Z]/g, (c) => c.toLowerCase()) : p);
const unc = (p) => /^[\\/]{2}/.test(p);
const tooLong = (p) => p.length > MAX_PATH || p.split(/[\\/]/).length > MAX_PARTS;
const withSep = (dir) => join(dir, 'x').slice(0, -1);
// On Windows, a Git Bash path (/c/Users/x) or a WSL one (/mnt/c/Users/x) is
// the drive path it stands for.
const native = (p) => {
  if (process.platform !== 'win32') return p;
  const m = /^(?:\/mnt)?\/([A-Za-z])(?:\/|$)/.exec(p);
  return m ? `${m[1].toUpperCase()}:\\${p.slice(m[0].length)}` : p;
};

// Where `path` leads, with every link on the way and at its end followed by
// hand: `at` is the part that is there, with no link in it, and `rest` the
// names after it that are not. Null when a link leads to a network or device
// path, when what a link names isn't there, when Windows won't say what a name
// in a repo is, or after 40 links.
//
// The system's own lookups (realpath, open, and lstat of a name below a link)
// go where a link leads, and on Windows that contacts the host of a network
// path. lstat and readlink of the link itself don't. So the names are looked
// at one by one from the top, and a link's target is read as text before
// anything there is touched. A drive letter mapped to a share looks like any
// other drive here.
function follow(path, links = {left: 40}) {
  const win = process.platform === 'win32';
  const p = win || !isAbsolute(path) ? resolve(path) : path;
  if (unc(p)) return null;
  const top = win ? p.slice(0, 3) : '/';
  const names = p.slice(top.length).split(win ? /[\\/]/ : '/').filter((x) => x !== '' && x !== '.');
  let at = top;
  for (let k = 0; k < names.length; k++) {
    if (names[k] === '..') {
      at = dirname(at);
      continue;
    }
    const next = join(at, names[k]);
    let link;
    try {
      link = lstatSync(next).isSymbolicLink();
    } catch (e) {
      if (!win || !['EPERM', 'EACCES'].includes(e.code)) return {at, rest: names.slice(k)};
      // On Windows a sandbox can keep this process from looking at a folder
      // above the repo and still let it use the repo: that one is taken as a
      // plain folder. In a repo it could be a link, so the walk ends there.
      if (findRoot(at)) return null;
    }
    if (!link) {
      at = next;
      continue;
    }
    if (links.left-- <= 0) return null;
    let to = readlinkSync(next);
    if (win) {
      to = to.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '');
      if (/^[\\/]\?/.test(to)) return null; // a device path (\??\...)
      if (/^[\\/](?![\\/])/.test(to)) to = at.slice(0, 2) + to; // from the drive's top
    }
    if (unc(to)) return null;
    const there = follow(isAbsolute(to) ? to : withSep(at) + to, links);
    if (!there || there.rest.length) return null;
    at = there.at;
  }
  return {at, rest: []};
}

function realOf(p) {
  try {
    const to = follow(p);
    if (!to || to.rest.length) return null;
    const r = realpathSync.native(to.at);
    return unc(r) ? null : r;
  } catch {
    return null;
  }
}

// The real path of a target that may not exist yet: the nearest existing
// folder's real path, with the missing names joined back on.
function nearestReal(target) {
  let to;
  try {
    to = follow(resolve(target));
  } catch {
    return null;
  }
  const real = to && realOf(to.at);
  if (!real) return null;
  const {rest} = to;
  return rest.length ? join(real, ...rest) : real;
}

// The nearest folder at or above `dir` (a real path) that holds a .git file
// or folder.
function findRoot(dir) {
  let d = dir;
  for (;;) {
    try {
      lstatSync(join(d, '.git'));
      return d;
    } catch {}
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
}

// A regular file with one hard link and at most `max` bytes, read through one
// handle that must be the file `lstat` saw, and no link. Null if anything is
// off, or the file isn't there.
const OPEN = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
function readPlain(path, max) {
  let seen;
  try {
    seen = lstatSync(path, {bigint: true});
  } catch {
    return null;
  }
  if (!seen.isFile() || seen.nlink !== 1n || seen.size > BigInt(max)) return null;
  let fd;
  try {
    fd = openSync(path, OPEN);
  } catch {
    return null;
  }
  try {
    const now = fstatSync(fd, {bigint: true});
    if (now.dev !== seen.dev || now.ino !== seen.ino || !now.isFile() || now.size > BigInt(max)) return null;
    const buf = Buffer.alloc(Number(now.size) + 1);
    let got = 0;
    for (let n; got < buf.length && (n = readSync(fd, buf, got, buf.length - got, null)) > 0; ) got += n;
    if (got !== Number(now.size)) return null;
    return buf.toString('utf8', 0, got);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

// The section's text, from its heading to the next heading of level 1 or 2;
// null if the repo's PLAYBOOK.md (a plain file at the root, not a link) has
// no such heading.
function section(root) {
  // Its real path is the root's real path, exactly, then the name, with only
  // ASCII case ignored in the name and only on Windows and macOS.
  const real = realOf(join(root, 'PLAYBOOK.md'));
  const base = withSep(root);
  if (!real || !real.startsWith(base) || foldAscii(real.slice(base.length)) !== foldAscii('PLAYBOOK.md')) return null;
  let text = readPlain(join(root, 'PLAYBOOK.md'), MAX_FILE);
  if (text === null) return null;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.replace(/\r/g, '').split('\n');
  const at = lines.indexOf(HEADING);
  if (at < 0) return null;
  const out = [];
  for (let k = at + 1; k < lines.length && !/^#{1,2}\s/.test(lines[k]); k++) out.push(lines[k]);
  return out.join('\n');
}

// The files a section names in backticks: a relative path or a bare file
// name, with an extension, and no `..` part.
const FILE_NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.[A-Za-z0-9]+$/;
function namedFiles(text) {
  const out = [];
  for (const m of text.matchAll(/`([^`\s]{1,200})`/g)) {
    if (FILE_NAME.test(m[1]) && !m[1].split('/').some((x) => x === '..' || x === '.')) out.push(m[1]);
  }
  return out;
}

// Whether `real`, a real path under `root`, is one of the named files: by its
// path under the root when the name has a slash, else by its own name.
function isNamed(real, root, names) {
  const base = withSep(root);
  if (!real.startsWith(base)) return false;
  const rel = foldAscii(real.slice(base.length).split(sep).join('/'));
  return names.some((n) => (n.includes('/') ? rel === foldAscii(n) : foldAscii(basename(rel)) === foldAscii(n)));
}

// ---- What a call sends ---------------------------------------------------------

// Lines of `after` that `before` doesn't hold: what an edit adds.
function added(before, after) {
  if (typeof after !== 'string') return '';
  if (typeof before !== 'string' || before === '') return after;
  const had = new Set(before.split(/\r?\n/));
  return after.split(/\r?\n/).filter((l) => !had.has(l)).join('\n');
}

// The text a call sends to a session or the user, and where, or null.
function outgoing(p, input) {
  const name = p.tool_name;
  if (MESSAGE_TOOLS.has(name)) {
    const parts = MESSAGE_TOOLS.get(name).map((k) => input[k]).filter((x) => typeof x === 'string' && x !== '');
    if (!parts.length) return null;
    const cwd = typeof p.cwd === 'string' && isAbsolute(p.cwd) && !unc(p.cwd) && !tooLong(p.cwd) ? p.cwd : null;
    const real = cwd && realOf(cwd);
    const root = real && findRoot(real);
    if (!root || section(root) === null) return null;
    return {text: parts.join('\n'), where: 'This message'};
  }
  if (!EDIT_TOOLS.has(name)) return null;
  const raw = input.file_path;
  if (typeof raw !== 'string' || !raw || unc(raw) || tooLong(raw)) return null;
  const given = native(raw);
  const cwd = typeof p.cwd === 'string' && isAbsolute(p.cwd) ? p.cwd : null;
  const abs = isAbsolute(given) ? given : cwd && resolve(cwd, given);
  if (!abs) return null;
  const real = nearestReal(abs);
  const root = real && findRoot(dirname(real));
  const text = root && section(root);
  if (text === null || text === undefined || !isNamed(real, root, namedFiles(text))) return null;
  let sent;
  if (name === 'Write') sent = added(readPlain(abs, MAX_FILE), input.content);
  else if (name === 'Edit') sent = added(input.old_string, input.new_string);
  else sent = Array.isArray(input.edits) ? input.edits.map((e) => (e && typeof e === 'object' ? added(e.old_string, e.new_string) : '')).join('\n') : '';
  return sent ? {text: sent, where: `The text this ${name} adds to ${basename(real)}`} : null;
}

// ---- The transcript ------------------------------------------------------------

function readAt(fd, buf, pos) {
  let got = 0;
  while (got < buf.length) {
    const n = readSync(fd, buf, got, buf.length - got, pos + got);
    if (n <= 0) break;
    got += n;
  }
  return got === buf.length ? buf : buf.subarray(0, got);
}
const parse = (line) => {
  try {
    const v = JSON.parse(line.toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};
const blocks = (r) => (r.message && Array.isArray(r.message.content) ? r.message.content.filter((b) => b && typeof b === 'object') : []);

// Each line of the file, last first, given to `take` as a Buffer, until
// `take` returns true or MAX_WINDOW bytes have been read. A cut first line at
// the window's start is left out.
function readBack(fd, size, take) {
  let pos = size;
  let carry = Buffer.alloc(0);
  let read = 0;
  outer: while (pos > 0 && read < MAX_WINDOW) {
    const n = Math.min(CHUNK, pos, MAX_WINDOW - read);
    pos -= n;
    read += n;
    const buf = Buffer.concat([readAt(fd, Buffer.alloc(n), pos), carry]);
    let first = 0;
    if (pos > 0 && read < MAX_WINDOW) {
      const nl = buf.indexOf(10);
      if (nl < 0) {
        carry = buf;
        continue;
      }
      carry = buf.subarray(0, nl);
      first = nl + 1;
    }
    let end = buf.length;
    while (end > first) {
      while (end > first && buf[end - 1] === 10) end--;
      if (end <= first) break;
      const nl = buf.lastIndexOf(10, end - 1);
      const from = nl < first ? first : nl + 1;
      if (take(buf.subarray(from, end))) break outer;
      end = nl < first ? first : nl;
    }
  }
}

// A record that starts a turn, as lessons-gate.mjs reads one. With the
// payload's prompt_id (current Claude Code), a user record with turnPosition
// that isn't a compaction summary. Without it (older versions), a user record
// that a person typed: not meta, not a tool result, not a slash command's
// record, not the interrupt marker. Unlike the gate, a background task's
// notice starts a turn here too: the count starts again.
function startsTurn(r, modern) {
  if (r.type !== 'user' || r.isSidechain === true || r.isCompactSummary === true) return false;
  if (r.turnPosition) return true;
  if (modern || 'turnPosition' in r || r.isMeta === true) return false;
  const content = r.message && r.message.content;
  let text;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    if (content.some((b) => b && b.type === 'tool_result')) return false;
    const first = content.find((b) => b && b.type === 'text');
    text = first && typeof first.text === 'string' ? first.text : '';
  } else return false;
  return !/^\s*(<command-|<local-command|\[Request interrupted)/.test(text);
}

// How many calls this hook denied in the current turn: tool results marked as
// errors whose text holds DENY_MARK (Claude Code records a deny as
// "PreToolUse:<tool> hook error: <reason>"), back to the turn's start.
function deniesThisTurn(path, modern) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error('not a file');
    let count = 0;
    readBack(fd, Number(fstatSync(fd).size), (line) => {
      const mark = line.includes(DENY_MARK);
      const start = modern ? line.includes('"turnPosition"') : !line.includes('"tool_result"');
      if (!line.includes('"user"') || (!mark && !start)) return false;
      const r = parse(line);
      if (!r || r.type !== 'user' || r.isSidechain === true) return false;
      if (startsTurn(r, modern)) return true;
      for (const b of blocks(r)) {
        if (b.type !== 'tool_result' || b.is_error !== true) continue;
        const c = b.content;
        const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
        if (text.includes(DENY_MARK)) count++;
      }
      return count >= MAX_DENIES;
    });
    return count;
  } finally {
    closeSync(fd);
  }
}

// ---- The hook ------------------------------------------------------------------

function readPayload() {
  let text = readFileSync(0, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const p = JSON.parse(text);
  return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
}

function main() {
  if (process.env.LESSONS_SCOPE_CHECK === 'off') return;
  const p = readPayload();
  if (!p || p.agent_id) return;
  if (p.hook_event_name !== undefined && p.hook_event_name !== 'PreToolUse') return;
  const input = p.tool_input && typeof p.tool_input === 'object' && !Array.isArray(p.tool_input) ? p.tool_input : null;
  if (!input) return;
  const out = outgoing(p, input);
  if (!out) return;
  const sentence = unscoped(out.text);
  if (sentence === null) return;
  // Past MAX_DENIES in this turn, the text passes. The deny says so, so it
  // is denied only after a count: without a transcript to count in (no
  // absolute local path, or one that isn't a file it can read), it passes.
  const tp = p.transcript_path;
  if (typeof tp !== 'string' || !isAbsolute(tp) || unc(tp)) return;
  const modern = typeof p.prompt_id === 'string' && p.prompt_id !== '';
  if (deniesThisTurn(tp, modern) >= MAX_DENIES) return;
  process.stdout.write(`${JSON.stringify({hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason(sentence, out.where)}})}\n`);
}

// Any error lets the call through.
try {
  main();
} catch {}
