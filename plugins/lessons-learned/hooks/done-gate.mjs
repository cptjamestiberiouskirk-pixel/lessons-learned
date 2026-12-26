#!/usr/bin/env node
// done-gate.mjs from the lessons-learned plugin: a Stop hook for Claude Code.
// In a repo whose PLAYBOOK.md has "## The done gate", with the repo's test
// commands listed there, it holds up the end of a turn that changed a code
// file of the repo and ran none of those commands. It asks once, to run the
// test or to say in the reply why it was not run: the stop after that has
// stop_hook_active set, and always passes.
//
// It reads the session's transcript back to the turn's start. A background
// task's notice starts a turn. A change is an edit tool's call that worked,
// or a file Claude Code recorded as changed by a shell command
// (bashEditDiff). A listed command that started counts, whatever its result
// and also in the background.
//
// A nudge, not a security boundary, and not proof that a test passed. It
// reads the repo's PLAYBOOK.md and the transcript, writes nothing, starts no
// program and opens no network connection. Every error lets the stop through,
// and so does Claude Code when the hook runs past its timeout.
// LESSONS_DONE_GATE=off in its environment turns it off. Subagents are not
// checked: they end with another event (SubagentStop).
//
// The functions under "Shared with scope-check.mjs" are the same text there
// (tests/done-gate.test.mjs compares them): a hook file runs when it is
// imported, so neither can import the other, or lessons-gate.mjs.

import {closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, readlinkSync, realpathSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, resolve, sep} from 'node:path';

const HEADING = '## The done gate';
const MAX_FILE = 1024 * 1024; // bytes of PLAYBOOK.md read
const MAX_PATH = 4096;
const MAX_PARTS = 512;
const CHUNK = 1024 * 1024; // bytes of transcript read at a time
const MAX_WINDOW = 32 * 1024 * 1024; // bytes of transcript read back at most
const MAX_COMMAND = 256 * 1024; // characters of a command read
const MAX_DEPTH = 3; // shells inside shells (bash -c "pwsh -c ...") read
const MAX_SHOWN = 3; // changed files named in the message
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// The tools that run a command, and whether it is PowerShell's.
const SHELL_TOOLS = new Map([['Bash', false], ['Monitor', false], ['PowerShell', true]]);

// Fixed text but for the changed files' names, and those only in plain ASCII
// (PLAIN). The commands are not quoted: they are repo text a shell could run.
const PLAIN = /^[A-Za-z0-9_./-]{1,150}$/;
function reason(files) {
  const named = files.filter((f) => PLAIN.test(f)).slice(0, MAX_SHOWN).map((f) => `\`${f}\``);
  const more = files.length - named.length;
  const list = named.length ? named.join(', ') + (more ? ` and ${more} more` : '') : `${more} with a name not shown`;
  return `Done gate (PLAYBOOK.md, 'The done gate'): this turn changed code files (${list}) and ran none of the test commands that section lists. Run the one that covers the change, or say in your reply why it was not run. This is asked once: the next stop passes. To turn this check off: LESSONS_DONE_GATE=off (see the lessons-learned README).`;
}

// ---- Shared with scope-check.mjs ------------------------------------------------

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

// A record that starts a turn. With the payload's prompt_id (current Claude
// Code), a user record with turnPosition that isn't a compaction summary.
// Without it (older versions), a user record that a person typed: not meta,
// not a tool result, not a slash command's record, not the interrupt marker.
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

function readPayload() {
  let text = readFileSync(0, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const p = JSON.parse(text);
  return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
}

// ---- What the section lists -----------------------------------------------------

// The list items that start with a code span. A span with no space that ends
// in "/" is a code folder, from the repo's top folder. Any other is a test
// command. A span with < or > is a placeholder, and a folder with a ".." part
// is not in the repo: both are left out.
function listed(text) {
  const commands = [];
  const folders = [];
  const spans = []; // the commands as written
  for (const line of text.split('\n')) {
    const m = /^\s*(?:[-*+]|\d+[.)])\s+`([^`]{1,500})`/.exec(line);
    if (!m || /[<>]/.test(m[1])) continue;
    const span = m[1].trim();
    if (/^\S+[\\/]$/.test(span)) {
      const parts = span.split(/[\\/]/).filter((x) => x !== '' && x !== '.');
      if (parts.length && !parts.includes('..')) folders.push(`${foldAscii(parts.join('/'))}/`);
    } else if (span) {
      commands.push(span.split(/\s+/).map((w) => w.replace(/^(["'])(.*)\1$/, '$2')));
      spans.push(span);
    }
  }
  return {commands, folders, spans};
}

// Without a folder list, every file of the repo is code but these: notes, and
// git's own files (.git/COMMIT_EDITMSG).
const NOTES = /\.(?:md|markdown|txt|html?)$/i;
const GIT_OWN = /^\.git(?:\/|$)/;

// The path of `raw` from the repo's top folder, if it is a code file of this
// repo (and not of a repo inside it), else null.
function codeFile(raw, cwd, root, folders) {
  if (typeof raw !== 'string' || !raw || unc(raw) || tooLong(raw)) return null;
  const given = native(raw);
  const abs = isAbsolute(given) ? given : typeof cwd === 'string' && isAbsolute(cwd) && !unc(cwd) ? resolve(cwd, given) : null;
  const real = abs && nearestReal(abs);
  const base = withSep(root);
  if (!real || !real.startsWith(base) || findRoot(dirname(real)) !== root) return null;
  const rel = real.slice(base.length).split(sep).join('/');
  const code = folders.length ? folders.some((f) => foldAscii(rel).startsWith(f)) : !NOTES.test(rel) && !GIT_OWN.test(foldAscii(rel));
  return code ? rel : null;
}

// ---- The commands of a call -----------------------------------------------------
//
// A plain reading, not a shell's: quotes, escapes, comments, here-documents
// and here-strings, the separators between commands, $( ) and one shell
// started from another with -c. What a command makes up when it runs (a
// variable, an alias, a script that starts the test) is not seen.

// The commands of `text`, each a list of its words. `begins` is called with
// each one's text and the place in it where the command begins. It is also
// called with the place of a mark that opens a command, for a listed one that
// starts with it: PowerShell's & and (, and the ( and { of other shells. The
// mark must stand where a command can begin: not after a word (`echo & x`),
// not after a closing bracket (`f() { x; }`), and not doubled (`a && x`).
function commandsOf(text, ps, begins, depth = 0) {
  const out = [];
  const marks = ps ? '&(' : '({';
  let free = true; // false after a closing bracket, until the next separator
  let start = 0; // where the command being read begins
  let words = [];
  let word = null; // null between words, so '' is a word of its own
  const docs = []; // here-documents that start at the next newline
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const end = () => {
    endWord();
    if (words.length) {
      begins(text, start);
      out.push(words);
    }
    words = [];
  };
  const esc = ps ? '`' : '\\';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (word === null && !words.length) start = i;
    if (ps && c === '@' && word === null && /^@(["'])[ \t]*\r?\n/.test(text.slice(i, i + 80))) {
      const close = text.indexOf(`\n${text[i + 1]}@`, i + 2);
      word = '';
      i = close < 0 ? text.length : close + 2;
    } else if (c === esc && i + 1 < text.length) {
      const crlf = text[i + 1] === '\r' && text[i + 2] === '\n';
      if (!crlf && text[i + 1] !== '\n') word = (word ?? '') + text[i + 1];
      i += crlf ? 2 : 1;
    } else if (c === "'") {
      let j = text.indexOf("'", i + 1);
      if (j < 0) j = text.length;
      word = (word ?? '') + text.slice(i + 1, j);
      i = j;
    } else if (c === '"') {
      let s = '';
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === esc && j + 1 < text.length && (ps || /["\\$`\n]/.test(text[j + 1]))) j++;
        else if (text[j] === '$' && text[j + 1] === '(') {
          const close = closing(text, j + 1);
          if (depth < MAX_DEPTH) out.push(...commandsOf(text.slice(j + 2, close), ps, begins, depth + 1));
          s += text.slice(j, close);
          j = close;
        }
        s += text[j] ?? '';
      }
      word = (word ?? '') + s;
      i = j;
    } else if (c === '#' && word === null) {
      const nl = text.indexOf('\n', i);
      i = (nl < 0 ? text.length : nl) - 1;
    } else if (!ps && c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/.exec(text.slice(i, i + 300));
      endWord();
      if (m) docs.push({tag: m[2] ?? m[3] ?? m[4], tabs: m[1] === '-'});
      i += m ? m[0].length - 1 : 1;
    } else if (c === '\n') {
      end();
      free = true;
      while (docs.length) {
        const {tag, tabs} = docs.shift();
        for (let done = false; !done && i < text.length; ) {
          let nl = text.indexOf('\n', i + 1);
          if (nl < 0) nl = text.length;
          const line = text.slice(i + 1, nl).replace(/\r$/, '');
          done = (tabs ? line.replace(/^\t+/, '') : line) === tag;
          i = nl;
        }
      }
    } else if (';&|(){}'.includes(c)) {
      if (marks.includes(c) && free && word === null && !words.length && text[i - 1] !== c) begins(text, i);
      end();
      free = c !== ')' && c !== '}';
    } else if (/[\s<>]/.test(c)) endWord();
    else word = (word ?? '') + c;
  }
  end();
  return depth < MAX_DEPTH ? out.flatMap((w) => inner(strip(w), ps, begins, depth)) : out.map(strip);
}

// The place of the bracket that closes the one at `from`, or the text's end.
function closing(text, from) {
  let open = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '(') open++;
    else if (text[i] === ')' && --open === 0) return i;
  }
  return text.length;
}

const program = (w) => basename(w.replace(/\\/g, '/')).toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
// Words before a command that leave it the command that runs.
const LEAD = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'time', 'nohup', 'command', 'exec', 'env', 'winpty', '=']);
function strip(words) {
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i];
    if (LEAD.has(w) || /^[A-Za-z_]\w*=/.test(w) || /^\$[\w:]+$/.test(w)) continue;
    if (program(w) !== 'timeout') break;
    while (i + 1 < words.length && words[i + 1].startsWith('-')) i++;
    i++; // the time itself
  }
  return words.slice(i);
}

// A command, or the commands of the shell it starts with -c.
function inner(words, ps, begins, depth) {
  if (!words.length) return [];
  const p = program(words[0]);
  let at = -1;
  if (/^(?:ba|z|da|k)?sh$/.test(p)) at = words.findIndex((w, i) => i > 0 && /^-[a-z]*c$/.test(w));
  else if (p === 'pwsh' || p === 'powershell') at = words.findIndex((w, i) => i > 0 && /^-(?:c|command)$/i.test(w));
  else if (p === 'cmd') at = words.findIndex((w, i) => i > 0 && /^\/[ck]$/i.test(w));
  if (at < 0 || at + 1 >= words.length) return [words];
  const sh = p.endsWith('sh') && p !== 'pwsh';
  return commandsOf(sh ? words[at + 1] : words.slice(at + 1).join(' '), !sh, begins, depth + 1);
}

// Whether a command's words are a listed one's: it starts with them. A listed
// last word that ends in "/" stands for any path under that folder.
//
// The first word is the program. A listed bare name (`npm`) is that program
// wherever it stands and with or without .exe, .cmd or .bat. One listed with a
// path or a script's extension (`./test`, `test.bat`) is that file only: the
// same name in another folder is another script, and `test` alone is the
// shell's own command.
const SCRIPT = /\.(?:sh|bash|zsh|cmd|bat|ps1|[cm]?js|[cm]?ts|py|rb|pl|php)$/i;
const hasPath = (w) => /[\\/]/.test(w);
function matcher(commands, root) {
  const top = foldAscii(withSep(root).split(sep).join('/'));
  const plain = (w) => {
    const s = foldAscii(native(w).replace(/\\/g, '/'));
    return s.startsWith(top) ? s.slice(top.length) : s.replace(/^(?:\.\/)+/, '');
  };
  const wanted = commands.map((c) => ({want: c.map(plain), path: hasPath(c[0]), script: SCRIPT.test(c[0])}));
  return (words) => {
    const got = words.map(plain);
    return wanted.some(({want, path, script}) => want.every((w, i) => {
      if (got[i] === undefined) return false;
      if (i === 0 && !path && !script) return program(got[0]) === program(w);
      if (i === 0) return got[0] === w && (script || hasPath(words[0]));
      return got[i] === w || (i === want.length - 1 && w.endsWith('/') && got[i].startsWith(w));
    }));
  };
}

// Whether a listed command stands in `text` as it was written, whole, from
// `at`, the place where a command begins. The words above can't tell this for
// one that sets a variable, joins commands or starts a shell (`CI=1 npm test`,
// `cd app && npm test`, `bash -c "npm test"`): the turn's commands are split
// and unwrapped. Doing the same to the listed one would let a part of it, or
// the test without its variable, count for the whole.
function asWritten(spans) {
  return (text, at) => spans.some((s) => {
    if (!text.startsWith(s, at)) return false;
    const next = at + s.length;
    return s.endsWith('/') || next === text.length || /[\s;&|<>)]/.test(text[next]);
  });
}

// Commands that bring in files from git, not the turn's own work.
const GIT_MOVES = new Set(['merge', 'pull', 'checkout', 'switch', 'rebase', 'reset', 'stash', 'restore', 'cherry-pick', 'revert', 'am']);
// The options before a subcommand whose value is a word of its own.
const TAKES = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '-R', '--repo']);
function movesGit(words) {
  const said = [];
  for (let i = 1; i < words.length && said.length < 2; i++) {
    if (TAKES.has(words[i])) i++;
    else if (!words[i].startsWith('-')) said.push(words[i]);
  }
  const p = program(words[0] ?? '');
  if (p === 'gh') return said[0] === 'co' || (said[0] === 'pr' && said[1] === 'checkout');
  return p === 'git' && GIT_MOVES.has(said[0]);
}

// ---- The turn -------------------------------------------------------------------

// What a tool result says about its call. `refused`: it never ran (Claude
// Code marks a refusal by a hook, a rule or the user with toolDenialKind; a
// call the tool rejected starts with <tool_use_error>). `failed`: an error,
// such as a command's exit code or an edit whose text wasn't found.
function outcome(r, b) {
  const c = b.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
  const failed = b.is_error === true;
  const refused = (typeof r.toolDenialKind === 'string' && r.toolDenialKind !== '') || (failed && /^\s*(?:<tool_use_error>|PreToolUse:\S+ hook error)/.test(text));
  // For a command that failed, toolUseResult is its error's text, and the
  // record itself holds the diff.
  const diff = [r.toolUseResult, r].map((x) => (x && typeof x === 'object' ? x.bashEditDiff : null)).find((x) => x && typeof x === 'object');
  const changed = diff ? [...new Set([diff.changedFiles, diff.createdFiles].flatMap((x) => (Array.isArray(x) ? x : [])))] : [];
  return {refused, failed, changed};
}

// The code files the current turn changed, in order, or none if a listed
// command ran in it. None also when the turn's start isn't in the part read:
// a test may have run before it.
function untested(path, modern, root, {commands, folders, spans}) {
  const isTest = matcher(commands, root);
  const isWritten = asWritten(spans);
  const results = new Map();
  const files = new Set();
  let started = false;
  let tested = false;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return [];
    // Last record first, so a call's result is read before the call.
    readBack(fd, stat.size, (line) => {
      if (!line.includes('"user"') && !line.includes('"tool_use"')) return false;
      const r = parse(line);
      if (!r || r.isSidechain === true) return false;
      if (r.type === 'user') {
        if (startsTurn(r, modern)) return (started = true);
        for (const b of blocks(r)) if (b.type === 'tool_result') results.set(b.tool_use_id, outcome(r, b));
        return false;
      }
      if (r.type !== 'assistant') return false;
      for (const b of blocks(r).reverse()) {
        const input = b.input;
        if (b.type !== 'tool_use' || !input || typeof input !== 'object') continue;
        const res = results.get(b.id);
        let changed = [];
        if (EDIT_TOOLS.has(b.name)) {
          if (res && !res.failed && !res.refused) changed = [input.file_path ?? input.notebook_path];
        } else if (SHELL_TOOLS.has(b.name) && typeof input.command === 'string') {
          if (res && res.refused) continue;
          let written = false;
          const begins = (text, at) => (written ||= isWritten(text, at));
          const run = input.command.length > MAX_COMMAND ? [] : commandsOf(input.command, SHELL_TOOLS.get(b.name), begins);
          if (written || run.some(isTest)) return (tested = true);
          if (res && !run.some(movesGit)) changed = res.changed;
        }
        // Last first, as the calls are: the list is turned round at the end.
        for (const raw of changed.reverse()) {
          const rel = codeFile(raw, r.cwd, root, folders);
          if (rel !== null) files.add(rel);
        }
      }
      return false;
    });
  } finally {
    closeSync(fd);
  }
  return started && !tested ? [...files].reverse() : [];
}

// ---- The hook -------------------------------------------------------------------

function main() {
  if (process.env.LESSONS_DONE_GATE === 'off') return;
  const p = readPayload();
  if (!p || p.agent_id || p.hook_event_name !== 'Stop' || p.stop_hook_active === true) return;
  if (typeof p.cwd !== 'string' || !isAbsolute(p.cwd) || unc(p.cwd) || tooLong(p.cwd)) return;
  const real = realOf(p.cwd);
  const root = real && findRoot(real);
  const text = root && section(root);
  if (typeof text !== 'string') return;
  const lists = listed(text);
  if (!lists.commands.length) return;
  const tp = p.transcript_path;
  if (typeof tp !== 'string' || !isAbsolute(tp) || unc(tp)) return;
  const files = untested(tp, typeof p.prompt_id === 'string' && p.prompt_id !== '', root, lists);
  if (files.length) process.stdout.write(`${JSON.stringify({decision: 'block', reason: reason(files)})}\n`);
}

// Any error lets the stop through.
try {
  main();
} catch {}
