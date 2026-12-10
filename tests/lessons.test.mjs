// Tests for templates/lessons.mjs, run against the plugin's own templates and
// against logs built in a temp folder. Run with: node --test.
// LESSONS_SCRIPT=<path> runs them against another copy of the script; the tests
// that compare the template file with its copies still read the template.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from './child.mjs';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../plugins/lessons-learned/templates');
const TEMPLATE_SCRIPT = join(TEMPLATES, 'lessons.mjs');
const SCRIPT = process.env.LESSONS_SCRIPT ? resolve(process.env.LESSONS_SCRIPT) : TEMPLATE_SCRIPT;
const LESSONS = readFileSync(join(TEMPLATES, 'LESSONS.md'), 'utf8');
const PLAYBOOK = readFileSync(join(TEMPLATES, 'PLAYBOOK.md'), 'utf8');

const folders = [];
after(() => folders.forEach((f) => rmSync(f, {recursive: true, force: true})));

function run(args, {lessons = LESSONS, playbook = PLAYBOOK} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lessons-test-'));
  folders.push(dir);
  writeFileSync(join(dir, 'LESSONS.md'), lessons);
  writeFileSync(join(dir, 'PLAYBOOK.md'), playbook);
  const r = spawnSync(process.execPath, [SCRIPT, '--dir', dir, ...args], {encoding: 'utf8'});
  return {code: r.status, out: r.stdout + r.stderr};
}

function entry(date, title, {why = 'a cause', rule = 'a rule', status = 'open'} = {}) {
  const fields = [`- What went wrong: ${title} broke`];
  if (why !== null) fields.push(`- Why: ${why}`);
  fields.push(`- Rule going forward: ${rule}`, '- Evidence: a test', `- Status: ${status}`);
  return `\n## ${date}: ${title}\n${fields.join('\n')}\n`;
}

const SECTION = '\n## Changing saved state\n\nFrom: 2026-01-01 "Saved state was lost"\n\n1. Edit every writer and reader.\n';

test('the fingerprint in the setup skill matches the shipped script', () => {
  const skill = readFileSync(join(TEMPLATES, '../skills/setup/SKILL.md'), 'utf8');
  const named = skill.match(/This plugin's version prints `([0-9a-f]{64})`/);
  assert.ok(named, 'SKILL.md names no fingerprint in the form the test expects');
  const actual = createHash('sha256').update(readFileSync(TEMPLATE_SCRIPT, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
  assert.equal(named[1], actual, 'templates/lessons.mjs changed: update its fingerprint in SKILL.md, "The script\'s fingerprint"');
});

test("this repo's own dev/lessons.mjs is the same text as the template", () => {
  const own = readFileSync(resolve(TEMPLATES, '../../../dev/lessons.mjs'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(own, readFileSync(TEMPLATE_SCRIPT, 'utf8').replace(/\r\n/g, '\n'), 'copy templates/lessons.mjs to dev/lessons.mjs');
});

test("this repo's own LESSONS.md and PLAYBOOK.md pass the format check", () => {
  const root = resolve(TEMPLATES, '../../..');
  const r = spawnSync(process.execPath, [SCRIPT, '--dir', root, '--check'], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('the templates as shipped pass the format check', () => {
  const r = run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 lessons: 0 open, 0 promoted, 0 closed; 0 bad/);
});

test('a valid log passes, and a lookup prints open rules and points to promoted ones', () => {
  const lessons =
    LESSONS +
    entry('2026-03-01', 'A deploy skipped the migration', {rule: 'run migrations before deploying'}) +
    entry('2026-02-01', 'An old cache rule', {rule: 'clear the cache', status: 'closed: the cache was removed'}) +
    entry('2026-01-01', 'Saved state was lost', {status: 'promoted to PLAYBOOK "Changing saved state"'});
  const playbook = PLAYBOOK + SECTION;

  const check = run(['--check'], {lessons, playbook});
  assert.equal(check.code, 0, check.out);
  assert.match(check.out, /3 lessons: 1 open, 1 promoted, 1 closed; 0 bad/);

  const deploy = run(['deploy'], {lessons, playbook});
  assert.match(deploy.out, /run migrations before deploying/);

  const saved = run(['save'], {lessons, playbook});
  assert.match(saved.out, /PLAYBOOK "Changing saved state": follow its steps/);

  const cache = run(['cache'], {lessons, playbook});
  assert.doesNotMatch(cache.out, /clear the cache/, 'a closed lesson is never printed');
});

test('--check reports a missing field, dates out of order and a promotion to a missing section', () => {
  const lessons =
    LESSONS +
    entry('2026-01-01', 'Older entry on top') +
    entry('2026-02-01', 'Newer entry below') +
    entry('2025-12-01', 'No why given', {why: null}) +
    entry('2025-11-01', 'Promoted nowhere', {status: 'promoted to PLAYBOOK "No such section"'});
  const r = run(['--check'], {lessons});
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Newer entry below: newer than the entry above it/);
  assert.match(r.out, /No why given: missing or empty: Why/);
  assert.match(r.out, /Promoted nowhere: PLAYBOOK\.md has no section "## No such section"/);
});

test('--check reports a From: line that names a lesson not promoted to that section', () => {
  const lessons = LESSONS + entry('2026-01-01', 'Saved state was lost');
  const r = run(['--check'], {lessons, playbook: PLAYBOOK + SECTION});
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /From: names 2026-01-01 "Saved state was lost", which is not a lesson promoted to this section/);
});

// Q40: a section's lessons are the ones whose Status names it. A From: line is
// optional; one that is there may name some of them, but only real ones.
test('--check passes a promoted lesson whose section has no From: line, or a From: line that names others', () => {
  const lessons =
    LESSONS +
    entry('2026-02-01', 'Saves were written twice', {status: 'promoted to PLAYBOOK "Changing saved state"'}) +
    entry('2026-01-01', 'Saved state was lost', {status: 'promoted to PLAYBOOK "Changing saved state"'});
  const bare = run(['--check'], {lessons, playbook: PLAYBOOK + '\n## Changing saved state\n\n1. Edit every writer and reader.\n'});
  assert.equal(bare.code, 0, bare.out);
  const partial = run(['--check'], {lessons, playbook: PLAYBOOK + SECTION});
  assert.equal(partial.code, 0, partial.out);
  assert.doesNotMatch(partial.out, /does not name it/);
});

// Q41: --section prints a section's steps, then the rules of the lessons whose
// Status names it, and nothing from other sections or open lessons.
const SECTION_LESSONS =
  LESSONS +
  entry('2026-03-01', 'A deploy skipped the migration', {rule: 'run migrations before deploying'}) +
  entry('2026-02-01', 'Saves were written twice', {rule: 'write a save once, from one place', status: 'promoted to PLAYBOOK "Changing saved state"'}) +
  entry('2026-01-15', 'A cache went stale', {rule: 'clear the cache after a deploy', status: 'promoted to PLAYBOOK "Deploying"'}) +
  entry('2026-01-01', 'Saved state was lost', {rule: 'read the save back after writing it', status: 'promoted to PLAYBOOK "Changing saved state"'});
const SECTION_BOOK = PLAYBOOK + SECTION + '2. Read the save back.\n\n## Deploying\n\n1. Clear the cache.\n';

test('--section prints the steps and the rules of the lessons promoted there, and no From: line', () => {
  const r = run(['--section', 'Changing saved state'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK});
  assert.equal(r.code, 0, r.out);
  const lines = r.out.trimEnd().split('\n');
  assert.match(lines[0], /^PLAYBOOK "Changing saved state" \(section 3, PLAYBOOK\.md line \d+\)$/);
  assert.deepEqual(lines.slice(1, 3), ['1. Edit every writer and reader.', '2. Read the save back.']);
  assert.match(lines[3], /^-- 2 lessons promoted to this section \(their Status names it\)/);
  assert.deepEqual(lines.slice(4), [
    '2026-02-01 "Saves were written twice"',
    '    write a save once, from one place',
    '2026-01-01 "Saved state was lost"',
    '    read the save back after writing it',
  ]);
  assert.doesNotMatch(r.out, /From:|clear the cache|run migrations/);
});

test('--section matches a name in another case, and an unknown name lists the sections with exit 1', () => {
  const lower = run(['--section', 'changing SAVED state'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK});
  assert.equal(lower.code, 0, lower.out);
  assert.match(lower.out, /^PLAYBOOK "Changing saved state"/);
  const none = run(['--section', 'Nowhere'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK});
  assert.equal(none.code, 1, none.out);
  assert.match(none.out, /^no section "Nowhere" in PLAYBOOK\.md; its sections: 1 "The lessons check", 2 "Checking your work", 3 "Changing saved state", 4 "Deploying"$/m);
  const empty = run(['--section', 'Checking your work'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK});
  assert.match(empty.out, /^-- no lesson is promoted to this section$/m);
});

test('--section takes one name and no other mode', () => {
  for (const args of [['--section'], ['--section', '--check'], ['--section', ' '], ['--section', 'a', 'word'], ['word', '--section', 'a'], ['--section', 'a', '--json'], ['--section', 'a', '--leads'], ['--check', '--section', 'a']]) {
    const r = run(args);
    assert.equal(r.code, 2, `${JSON.stringify(args)}: ${r.out}`);
    assert.match(r.out, /^usage: /, JSON.stringify(args));
  }
});

test('--section prints at most 300 lines of a section and 50 lessons, and says when it is past its budget', () => {
  const steps = Array.from({length: 400}, (_, i) => `${i + 1}. Step ${i + 1} of a long section.`).join('\n');
  const many = Array.from({length: 60}, (_, i) => entry(`2026-01-${String(28 - Math.floor(i / 3)).padStart(2, '0')}`, `Lesson ${i}`, {rule: `rule ${i}`, status: 'promoted to PLAYBOOK "Long"'})).join('');
  const r = run(['--section', 'Long'], {lessons: LESSONS + many, playbook: `${PLAYBOOK}\n## Long\n\n${steps}\n`});
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^300\. Step 300 of a long section\.$/m);
  assert.doesNotMatch(r.out, /^301\. /m);
  assert.match(r.out, /^\.\.\. and 100 more lines, not printed: read the section in PLAYBOOK\.md$/m);
  assert.match(r.out, /^-- 60 lessons promoted to this section/m);
  assert.equal((r.out.match(/^ {4}rule \d+$/gm) || []).length, 50);
  assert.match(r.out, /^\.\.\. and 10 more lessons, not printed/m);
  assert.match(r.out, /^-- size-budget: this section and its lessons' rules are about \d+ tokens, over the section budget of 1500/m);
});

test('--section prints a From: line that names no lesson, both sections of a duplicate name, and says when a name matches two by case', () => {
  const book = `${PLAYBOOK}\n## Dup\n\nFrom: now on, run the check.\n1. First.\n\n## Dup\n\n1. Second.\n\n## Foo\n\n1. A.\n\n## FOO\n\n1. B.\n`;
  const mixed = run(['--section', 'Changing saved state'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK.replace('2. Read the save back.\n', '2. Read the save back.\nFrom: 2026-01-01 "Saved state was lost". Also: never push on Fridays.\nFrom: 2026-02-01 "Saves were written twice", and 2026-01-01 "Saved state was lost".\n')});
  assert.equal(mixed.code, 0, mixed.out);
  assert.match(mixed.out, /^From: 2026-01-01 "Saved state was lost"\. Also: never push on Fridays\.$/m, 'a From: line with other text keeps that text');
  assert.doesNotMatch(mixed.out, /^From: 2026-02-01/m, 'a From: line of names only is left out');
  const dup = run(['--section', 'Dup'], {playbook: book});
  assert.match(dup.out, /^From: now on, run the check\.$/m, 'a From: line that names no lesson is text a reader sees');
  assert.match(dup.out, /^1\. First\.$/m);
  assert.match(dup.out, /^1\. Second\.$/m, 'the second section of the same name is printed too');
  const foo = run(['--section', 'foo'], {playbook: book});
  assert.equal(foo.code, 1, foo.out);
  assert.match(foo.out, /^no section "foo" in PLAYBOOK\.md; it matches 2 sections that differ only in case: give its number; /m);
});

test('--section prints a From: line in a code block, trims the name, keeps a section Budget: and ends with the format-problem line', () => {
  const book = `${PLAYBOOK}\n## Fenced\n\n1. Write the line:\n\`\`\`\nFrom: 2026-01-01 "Saved state was lost"\n\`\`\`\n`;
  const fenced = run(['--section', '  Fenced  '], {lessons: SECTION_LESSONS, playbook: book});
  assert.equal(fenced.code, 0, fenced.out);
  assert.match(fenced.out, /^PLAYBOOK "Fenced"/);
  assert.match(fenced.out, /^From: 2026-01-01 "Saved state was lost"$/m, 'a From: line in a code block is an example, and is printed');
  const small = run(['--section', 'Deploying'], {lessons: SECTION_LESSONS.replace('# LESSONS\n', '# LESSONS\n\nBudget: section 5\n'), playbook: SECTION_BOOK});
  assert.match(small.out, /^-- size-budget: this section and its lessons' rules are about \d+ tokens, over the section budget of 5:/m);
  const bad = run(['--section', 'Deploying'], {lessons: SECTION_LESSONS + '\n## not a lesson heading\n', playbook: SECTION_BOOK});
  assert.equal(bad.code, 0, bad.out);
  assert.match(bad.out.trimEnd().split('\n').at(-1), /^lessons: the log has \d+ format problem\(s\): run node dev\/lessons\.mjs --check$/);
});

// From review round 1 of Q41. Slow version it fails on: trimming the leading
// blank lines with shift(), which copies the array each time (quadratic).
test('--section on a section that starts with many blank lines costs linear time', async () => {
  const {loadLog, sectionReport} = await import(pathToFileURL(SCRIPT).href);
  const time = (blanks) => {
    const dir = mkdtempSync(join(tmpdir(), 'lessons-test-'));
    folders.push(dir);
    writeFileSync(join(dir, 'LESSONS.md'), LESSONS);
    writeFileSync(join(dir, 'PLAYBOOK.md'), `${PLAYBOOK}\n## Blank\n${'\n'.repeat(blanks)}1. A step.\n`);
    const log = loadLog(dir);
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = process.hrtime.bigint();
      sectionReport(log, 'Blank');
      best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
    }
    return best;
  };
  const base = time(1);
  const quarter = time(50000);
  const full = time(200000);
  assert.ok(full - base < 8 * (quarter - base) + 50, `200,000 blank lines took ${full} ms, 50,000 took ${quarter} ms, 1 took ${base} ms`);
});

test('a lookup that names a section points to --section, and one that names none does not', () => {
  const saved = run(['save'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK});
  assert.match(saved.out, /^-- node dev\/lessons\.mjs --section <number> prints a section's steps and its lessons' rules: give the section's number, never its name$/m);
  const deploy = run(['migration'], {lessons: SECTION_LESSONS, playbook: SECTION_BOOK});
  assert.doesNotMatch(deploy.out, /--section/);
});

// From Codex's security review of PR 16. A section's name is repo text: in a
// command, a shell runs a $(...) or backtick in it before node starts. So the
// lookup prints each section's number, and step 3 gives that, never the name.
test('a lookup prints each section\'s number, --section takes it, and step 3 never puts a name in a command', () => {
  const book = `${SECTION_BOOK}\n## Ship $(touch marker)\n\n1. Ship it.\n\n## 7\n\n1. A section named with digits.\n`;
  const lessons = SECTION_LESSONS + entry('2025-12-01', 'Shipping broke', {rule: 'ship with care', status: 'promoted to PLAYBOOK "Ship $(touch marker)"'});
  const look = run(['save', 'ship'], {lessons, playbook: book});
  assert.match(look.out, /^PLAYBOOK "Changing saved state": follow its steps \(2 matching lessons\), section 3$/m);
  assert.match(look.out, /^PLAYBOOK "Ship \$\(touch marker\)": follow its steps \(1 matching lesson\), section 5$/m);
  const byNumber = run(['--section', '5'], {lessons, playbook: book});
  assert.equal(byNumber.code, 0, byNumber.out);
  assert.match(byNumber.out, /^PLAYBOOK "Ship \$\(touch marker\)" \(section 5, PLAYBOOK\.md line \d+\)$/m);
  assert.match(byNumber.out, /^ {4}ship with care$/m);
  const digits = run(['--section', '7'], {lessons, playbook: book});
  assert.equal(digits.code, 1, 'a value of digits only is a number, and there is no section 7');
  assert.match(digits.out, /^no section 7 in PLAYBOOK\.md; its sections: 1 "The lessons check", .*, 6 "7"$/m);
  for (const n of ['0', '99']) assert.equal(run(['--section', n], {lessons, playbook: book}).code, 1, n);
  // No printed line asks for a name: not the usage, not a Status that names no
  // section (it gets no number), not the line past 50 lessons.
  const usage = run([], {lessons, playbook: book});
  assert.match(usage.out, /\| --section <number> \|/);
  assert.doesNotMatch(usage.out, /--section <name>/);
  const gone = run(['gone'], {lessons: lessons + entry('2025-11-01', 'Gone broke', {rule: 'r', status: 'promoted to PLAYBOOK "Gone"'}), playbook: book});
  assert.match(gone.out, /^PLAYBOOK "Gone": follow its steps \(1 matching lesson\), not a section of PLAYBOOK\.md: run node dev\/lessons\.mjs --check$/m);
  const many = Array.from({length: 51}, (_, i) => entry(`2025-10-${String(28 - Math.floor(i / 3)).padStart(2, '0')}`, `Many ${i}`, {rule: `rule ${i}`, status: 'promoted to PLAYBOOK "Deploying"'})).join('');
  const long = run(['--section', '4'], {lessons: lessons + many, playbook: book});
  assert.match(long.out, /^\.\.\. and 2 more lessons, not printed: close the lessons a test or tool now enforces in full \(The lessons check, step 6\)$/m);
  assert.doesNotMatch(long.out, /search LESSONS\.md/);
  for (const copy of [TEMPLATES, resolve(TEMPLATES, '../../lessons-learned-codex/templates'), resolve(TEMPLATES, '../../..')]) {
    const text = readFileSync(join(copy, 'PLAYBOOK.md'), 'utf8');
    const step3 = text.split('\n').find((l) => l.startsWith('3. Follow each rule named.'));
    assert.ok(step3, copy);
    assert.match(step3, /`node dev\/lessons\.mjs --section <number>` with the number the lookup printed/, copy);
    assert.doesNotMatch(step3, /--section "/, `${copy}: step 3 puts a section's name in a command`);
  }
});

// Q121: the record of the lessons checked. The API can return a note written
// before a tool call as a summarized thinking block, which the lessons gate
// never reads, and a tool call's input is stored as written. So step 2 runs
// --checked with the numbers a lookup printed, never a name or a title, and
// the script prints them back for the user to read.
const CHECKED = {lessons: SECTION_LESSONS, playbook: SECTION_BOOK};
const HINT = '-- record the ones that apply by number, never by name: node dev/lessons.mjs --checked section <number> lesson <number>, or --checked none';

test("a lookup prints each open lesson's number, counted from the oldest entry, and how to record them", () => {
  const look = run(['migration'], CHECKED);
  assert.match(look.out, /^lesson 4: run migrations before deploying$/m, look.out);
  assert.match(run(['--full', 'migration'], CHECKED).out, /^lesson 4: 2026-03-01 "A deploy skipped the migration"$/m);
  assert.ok(look.out.split('\n').includes(HINT), look.out);
  const newer = LESSONS + entry('2026-04-01', 'A migration ran twice', {rule: 'run each migration once'}) + SECTION_LESSONS.slice(LESSONS.length);
  const again = run(['--full', 'migration'], {...CHECKED, lessons: newer});
  assert.match(again.out, /^lesson 5: 2026-04-01 "A migration ran twice"$/m);
  assert.match(again.out, /^lesson 4: 2026-03-01 "A deploy skipped the migration"$/m, 'a new entry at the top keeps the numbers');
  const short = run(['migration'], {...CHECKED, lessons: newer}).out;
  assert.match(short, /^lesson 5: run each migration once$/m, short);
  assert.match(short, /^lesson 4: run migrations before deploying$/m, short);
  const nothing = run(['zebra'], CHECKED);
  assert.ok(nothing.out.split('\n').includes(HINT), `a lookup that finds nothing says how to record that: ${nothing.out}`);
  assert.match(run([], CHECKED).out, /\| --section <number> \| --checked none \| --checked \[section <number>\.\.\.\] \[lesson <number>\.\.\.\] \|/);
});

test('--checked prints the sections and lessons it is given by number, or none', () => {
  const none = run(['--checked', 'none'], CHECKED);
  assert.equal(none.code, 0, none.out);
  assert.equal(none.out, 'Lessons checked: none apply\n');
  const some = run(['--checked', 'section', '3', '4', 'lesson', '4'], CHECKED);
  assert.equal(some.code, 0, some.out);
  assert.equal(some.out, 'Lessons checked:\n  section 3: PLAYBOOK "Changing saved state"\n  section 4: PLAYBOOK "Deploying"\n  lesson 4: 2026-03-01 "A deploy skipped the migration"\n');
  const cased = run(['--checked', 'Lesson', '1'], CHECKED);
  assert.equal(cased.code, 0, cased.out);
  assert.match(cased.out, /^ {2}lesson 1: 2026-01-01 "Saved state was lost"$/m);
  const missing = run(['--checked', 'section', '9', 'lesson', '0', '2'], CHECKED);
  assert.equal(missing.code, 1, missing.out);
  assert.match(missing.out, /^ {2}section 9: no section 9 in PLAYBOOK\.md, which has 4$/m);
  assert.match(missing.out, /^ {2}lesson 0: no lesson 0 in LESSONS\.md, which has 4$/m);
  assert.match(missing.out, /^ {2}lesson 2: 2026-01-15 "A cache went stale"$/m);
  // A name is printed, never run: the command holds only numbers.
  const book = `${SECTION_BOOK}\n## Ship $(touch marker)\n\n1. Ship it.\n`;
  assert.match(run(['--checked', 'section', '5'], {...CHECKED, playbook: book}).out, /^ {2}section 5: PLAYBOOK "Ship \$\(touch marker\)"$/m);
});

test('--checked takes none alone, or section and lesson each with numbers, and no other mode', () => {
  const usage = /^usage: node dev\/lessons\.mjs /m;
  const form = /^--checked takes none alone, or section and lesson, each followed by the numbers a lookup printed: --checked section 3 lesson 12$/m;
  for (const args of [['--checked'], ['--checked', '--checked', 'none'], ['--checked', 'none', '--check'], ['--check', '--checked', 'none'], ['--checked', 'none', '--json'], ['--section', '3', '--checked', 'none'], ['--checked', 'none', '--section', '3'], ['--checked', 'section', '-3'], ['--checked', 'none', '--leads']]) {
    const r = run(args, CHECKED);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}`);
    assert.match(r.out, usage, args.join(' '));
  }
  for (const args of [['--checked', '3'], ['--checked', 'section'], ['--checked', 'section', 'lesson', '1'], ['--checked', 'lesson', '1', 'section'], ['--checked', 'none', 'section', '3'], ['--checked', 'none', 'none'], ['--checked', 'deploy'], ['--checked', 'section', '3x'], ['--checked', 'section', '1e3'], ['--checked', 'section', '1234567890'], ['deploy', '--checked', 'none']]) {
    const r = run(args, CHECKED);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}`);
    assert.match(r.out, form, args.join(' '));
  }
});

// Q121 review round 1: with the number after the title, a title that ends in
// `", lesson 1` printed a second number on the line, one the lesson doesn't
// have. The number comes first now, as --checked prints it.
test("a lookup prints a lesson's number first, before its title, so no title can come before it", () => {
  const lessons = LESSONS + entry('2026-01-01', 'Deploy broke", lesson 1', {rule: 'check the deploy", lesson 1'}) + entry('2026-01-01', 'Deploy ran', {rule: 'check the deploy'});
  const out = run(['--full', 'deploy'], {lessons}).out;
  assert.match(out, /^lesson 2: 2026-01-01 "Deploy broke", lesson 1"$/m, out);
  assert.match(out, /^lesson 1: 2026-01-01 "Deploy ran"$/m, out);
  // Without --full the rule follows the number, which still comes first.
  const short = run(['deploy'], {lessons}).out;
  assert.match(short, /^lesson 2: check the deploy", lesson 1$/m, short);
  assert.match(short, /^lesson 1: check the deploy$/m, short);
});

// Q151: a lookup printed every match, each open lesson on two lines (its
// title, then its rule), up to 50. In the user's sessions its average size
// went from 1,648 to 3,091 characters, read by every session before each
// gated step. It now prints the top LOOKUP_TOP sections and open lessons,
// ranked by how many of the words they match, each on one line, and says how
// many more --full prints. These read the text output, which is what a
// session reads (lesson 62).
const TOP = 5;
function wide(n, {rule = (i) => `rule ${i} for the deploy`, title = (i) => `Deploy number ${i} broke`} = {}) {
  let text = LESSONS;
  // Lesson i is dated day i of 2026 (28 days a month), newest at the top.
  const date = (i) => `2026-${String(1 + Math.floor((i - 1) / 28)).padStart(2, '0')}-${String(1 + ((i - 1) % 28)).padStart(2, '0')}`;
  for (let i = n; i >= 1; i--) text += entry(date(i), title(i), {rule: rule(i)});
  return text;
}

test('a lookup prints the top 5 open lessons, one line each with its rule, and says how many more --full prints', () => {
  const out = run(['deploy'], {lessons: wide(8)}).out;
  const lessonLines = out.split('\n').filter((l) => l.startsWith('lesson '));
  assert.equal(lessonLines.length, TOP, out);
  // Newest first among equals, numbered from the oldest, with the rule on
  // the same line and no title.
  assert.deepEqual(lessonLines, [8, 7, 6, 5, 4].map((i) => `lesson ${i}: rule ${i} for the deploy`), out);
  assert.doesNotMatch(out, /Deploy number \d broke/, 'the title is left out of the short form');
  assert.doesNotMatch(out, /^ {4}\S/m, 'no rule on a line of its own');
  assert.match(out, /^-- 3 more lessons match, not printed: run the same lookup with --full to print them all$/m, out);
  assert.match(out, /^-- 8 match; 8 lessons: 8 open, 0 promoted, 0 closed$/m, out);
});

test('a lookup ranks open lessons by how many of the words they match', () => {
  const lessons = wide(8, {rule: (i) => (i === 2 || i === 1 ? `rule ${i} for the deploy and the cache` : `rule ${i} for the deploy`)});
  const out = run(['deploy', 'cache'], {lessons}).out;
  const lessonLines = out.split('\n').filter((l) => l.startsWith('lesson '));
  assert.deepEqual(lessonLines.map((l) => l.match(/^lesson (\d+):/)[1]), ['2', '1', '8', '7', '6'], out);
});

// Q151 review round 1 (regression, CONFIRMED): a word given twice, or in two
// cases, counted twice, so `cache deploy deploy` pushed the one cache lesson
// out of the top 5 that `cache deploy` printed. From the reviewer's probe.
test('a word given twice, or in another case, counts once in the ranking', () => {
  let lessons = LESSONS;
  for (let i = 6; i >= 1; i--) lessons += entry(`2026-01-0${i}`, `T${i}`, {rule: `rule ${i} ${i === 6 ? 'cache' : 'deploy'}`});
  const top = (words) => run(words, {lessons}).out.split('\n').filter((l) => l.startsWith('lesson ')).map((l) => l.match(/^lesson (\d+):/)[1]);
  const once = top(['cache', 'deploy']);
  assert.deepEqual(once, ['6', '5', '4', '3', '2']);
  assert.deepEqual(top(['cache', 'deploy', 'deploy']), once);
  assert.deepEqual(top(['cache', 'deploy', 'Deploy']), once);
});

test('the more line reads well for one, and says --full prints at most 50', () => {
  const one = run(['deploy'], {lessons: wide(6)}).out;
  assert.match(one, /^-- 1 more lesson matches, not printed: run the same lookup with --full to print them all$/m, one);
  const many = run(['deploy'], {lessons: wide(60)}).out;
  assert.match(many, /^-- 55 more lessons match, not printed: run the same lookup with --full to print up to 50$/m, many);
});

test('a lookup prints the top 5 sections, those with the most matching lessons first, and counts the rest', () => {
  let lessons = LESSONS;
  let playbook = PLAYBOOK;
  // Section Sk holds k matching promoted lessons; S1 comes first in the file.
  let day = 28;
  for (let k = 1; k <= 7; k++) {
    playbook += `\n## S${k}\n\n1. Step of S${k}.\n`;
    for (let j = 0; j < k; j++) lessons += entry(`2026-01-${String(day--).padStart(2, '0')}`, `Deploy in S${k} ${j}`, {status: `promoted to PLAYBOOK "S${k}"`});
  }
  // The dates must go down the file: put them in the order --check wants.
  const r = run(['deploy'], {lessons, playbook});
  const pointers = r.out.split('\n').filter((l) => l.startsWith('PLAYBOOK "'));
  assert.deepEqual(pointers.map((l) => l.match(/^PLAYBOOK "(S\d)"/)[1]), ['S7', 'S6', 'S5', 'S4', 'S3'], r.out);
  assert.match(r.out, /^-- 2 more sections match, not printed: run the same lookup with --full to print them all$/m, r.out);
  assert.match(r.out, /^-- node dev\/lessons\.mjs --section <number>/m, r.out);
});

test('a lookup with --full prints every match with its title and rule, as before, and no more line', () => {
  for (const args of [['--full', 'deploy'], ['deploy', '--full']]) {
    const out = run(args, {lessons: wide(8)}).out;
    for (let i = 1; i <= 8; i++) assert.match(out, new RegExp(`^lesson ${i}: 2026-01-0${i} "Deploy number ${i} broke"\\n {4}rule ${i} for the deploy$`, 'm'), out);
    assert.doesNotMatch(out, /more lessons? match/, out);
    assert.match(out, /^-- 8 shown; 8 lessons: 8 open, 0 promoted, 0 closed$/m, out);
  }
});

test('--full takes topic words and no other mode', () => {
  for (const args of [['--full'], ['--full', '--full', 'deploy'], ['--full', '--check'], ['--check', '--full'], ['--full', '--all'], ['--full', '--checked', 'none'], ['--checked', 'none', '--full'], ['--full', '--section', '1'], ['--full', '--stale'], ['--full', '--lint']]) {
    const r = run(args, {lessons: wide(2)});
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}`);
    assert.match(r.out, /^usage: /m, `${args.join(' ')}: ${r.out}`);
  }
  assert.match(run([], {lessons: wide(2)}).out, /\| \[--full\] <word>\.\.\.\]/);
});

test('a lookup that matches many long lessons stays short, and --full prints them all', () => {
  const long = (i) => `rule ${i} for the deploy: ${'check the migration and the cache before each step, '.repeat(5)}`;
  const lessons = wide(40, {rule: long});
  const brief = run(['deploy'], {lessons}).out;
  const full = run(['--full', 'deploy'], {lessons}).out;
  assert.ok(brief.length < 2500, `the short form is ${brief.length} characters`);
  assert.ok(full.length > 12000, `--full is ${full.length} characters`);
  assert.match(brief, /^-- 35 more lessons match/m, brief);
});

// Q121 review round 1: --checked printed a line for every number given, so
// 5,000 numbers printed 1.27 MB. It prints each number once, at most 50 of
// them, and counts the rest. A number past the cap that names nothing still
// makes it exit 1.
test('--checked prints each number once, at most 50 of them, and counts the rest', () => {
  const twice = run(['--checked', 'lesson', '1', '1', 'section', '3', 'lesson', '1', 'section', '3'], CHECKED);
  assert.equal(twice.code, 0, twice.out);
  assert.equal(twice.out, 'Lessons checked:\n  lesson 1: 2026-01-01 "Saved state was lost"\n  section 3: PLAYBOOK "Changing saved state"\n');
  const flood = run(['--checked', 'lesson', ...Array.from({length: 2000}, (_, i) => String(i + 1))], CHECKED);
  assert.equal(flood.code, 1, flood.out.slice(0, 500));
  assert.equal(flood.out.split('\n').filter((l) => /^ {2}lesson \d+: /.test(l)).length, 50, flood.out.slice(0, 500));
  assert.match(flood.out, /^ {2}\.\.\. and 1950 more, not printed, 1950 of them naming no section or lesson$/m);
  assert.ok(flood.out.length < 5000, `${flood.out.length} characters`);
  const big = LESSONS + Array.from({length: 60}, (_, i) => entry('2026-01-01', `Case ${i}`)).join('');
  const past = run(['--checked', 'lesson', ...Array.from({length: 55}, (_, i) => String(i + 1)), '999'], {...CHECKED, lessons: big});
  assert.equal(past.code, 1, 'a number past the cap that names nothing still exits 1');
  assert.doesNotMatch(past.out, /no lesson/, 'the 50 printed name lessons');
  assert.match(past.out, /^ {2}\.\.\. and 6 more, not printed, 1 of them naming no section or lesson$/m, past.out.slice(-500));
  const fine = run(['--checked', 'lesson', ...Array.from({length: 55}, (_, i) => String(i + 1))], {...CHECKED, lessons: big});
  assert.equal(fine.code, 0, fine.out.slice(-500));
  assert.match(fine.out, /^ {2}\.\.\. and 5 more, not printed$/m, fine.out.slice(-500));
});

test('step 2 records the lessons with --checked and their numbers, in all three PLAYBOOK copies', () => {
  for (const copy of [TEMPLATES, resolve(TEMPLATES, '../../lessons-learned-codex/templates'), resolve(TEMPLATES, '../../..')]) {
    const lines = readFileSync(join(copy, 'PLAYBOOK.md'), 'utf8').split(/\r?\n/);
    const at = lines.indexOf('## The lessons check');
    const step2 = lines.slice(at).find((l) => l.startsWith('2. '));
    assert.match(step2, /`node dev\/lessons\.mjs --checked section <number> lesson <number>`/, copy);
    // The none form may follow the full command as `--checked none`, to keep
    // the section within its budget.
    assert.match(step2, /`(node dev\/lessons\.mjs )?--checked none`/, copy);
    assert.doesNotMatch(step2, /<the titles|--checked "/, `${copy}: step 2 puts a title in the record`);
    const step3 = lines.slice(at).find((l) => l.startsWith('3. Follow each rule named.'));
    assert.doesNotMatch(step3, /named in that line/, `${copy}: step 3 names the step 2 line, which is a command now`);
  }
});
