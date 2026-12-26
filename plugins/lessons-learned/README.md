# lessons-learned for Claude Code

A lessons-learned log and a playbook for Claude Code, kept in each repo.

Claude Code forgets a project's mistakes between sessions, so the same ones come back. This plugin sets up a small system in the repo that stops that, and hooks that check it is used. Everything setup writes lives in the repo, so it keeps working for anyone who clones it, with or without this plugin. The [main README](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned#readme) has the screens and a comparison with the other agents.

## What setup adds to a repo

- **`LESSONS.md`:** a dated log, newest first, of what went wrong, why, and the rule going forward, with evidence someone else can check. Each entry's Status is `open`, `promoted to PLAYBOOK "<section>"` or `closed: <the test or tool that now enforces the whole rule>`.
- **`PLAYBOOK.md`:** checklists for the project's recurring work. Its first section, "The lessons check", is what Claude runs before each significant step: look up the lessons that apply, record them by the numbers the lookup prints, follow the rules, and log anything that goes wrong before moving on. A lesson seen twice becomes a playbook step. Its second section, "Checking your work", says what to run and report before calling a change done, and when review rounds stop.
- **`dev/lessons.mjs`:** finds lessons by topic, prints a section's steps with the rules of its lessons, records the lessons checked, and checks both files. It reads and never writes.
- **One line in `CLAUDE.md`** that points every session at the lessons check. Setup also offers it in `AGENTS.md` when the repo is worked on from Codex or another agent that reads that file (Cursor, Windsurf, OpenCode, GitHub Copilot), and in `GEMINI.md` for Gemini CLI.

## Install

```text
/plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
/plugin install lessons-learned@lessons-learned
```

You need Node.js 22 or later. The script and the hooks use only Node's built-in modules.

## Set up a repo

In the repo you want to set up, run:

```text
/lessons-learned:setup
```

Or ask Claude to add lessons learned or a playbook to the project. Setup:

1. Checks what the repo already has, including the same idea under other names (a `gotchas.md`, rules kept in `CLAUDE.md`) and an older copy of the script. For a script from an earlier release, it names the release and what changed since, and asks before it replaces it.
2. Changes nothing if everything is in place. Otherwise it shows a plan and waits for your go-ahead.
3. Adds only what's missing, and keeps the files out of what the repo ships (`package.json` `files`, `.npmignore`, `export-ignore` in `.gitattributes`, or the build's include list).
4. Offers two checks that run `node dev/lessons.mjs --doctor` and fail only on an error: a CI step, and a pre-commit hook in the hook manager the repo uses (or a new `.githooks/pre-commit`, which you turn on yourself). It adds each only if you name it.
5. Proves the format check catches broken entries and that the script came through intact. It doesn't commit.

In a project without Node, setup asks whether to use Node anyway for a dev-only script, or which language to port the script to.

## Updating

Claude Code doesn't update this plugin by itself, and keeps its cached copy until the plugin's version changes. In a terminal:

```sh
claude plugin marketplace update lessons-learned
claude plugin update lessons-learned@lessons-learned
```

Then start a new session, or run `/reload-plugins` in one that is open. An update leaves the files in a set-up repo as they are. To bring a repo up to date, run `/lessons-learned:setup` there again: it names the repo's release, lists what changed since, and asks before it replaces `dev/lessons.mjs`.

## The lessons check, step by step

A lesson in `LESSONS.md`:

```markdown
## 2026-11-28: The export test read the CSV before the writer closed it
- What went wrong: the export test read the CSV right after the call returned and saw 0 rows, in 2 of 5 runs.
- Why: the writer flushes on close, and the test didn't wait for the close.
- Rule going forward: a test that reads an exported file waits for the writer's close event before it reads.
- Evidence: `tests/export.test.js`, search "await writer.closed"
- Status: open
```

Before a step, Claude looks up what applies:

```text
$ node dev/lessons.mjs export test cache
PLAYBOOK "Testing cached state": follow its steps (2 matching lessons), section 3
lesson 4: a test that reads an exported file waits for the writer's close event before it reads.
-- node dev/lessons.mjs --section <number> prints a section's steps and its lessons' rules: give the section's number, never its name
-- record the ones that apply by number, never by name: node dev/lessons.mjs --checked section <number> lesson <number>, or --checked none
-- 3 match; 4 lessons: 1 open, 2 promoted, 1 closed
```

A lookup prints the 5 sections with the most matching lessons and the 5 open lessons that match the most words, one line each, and says how many more match. `node dev/lessons.mjs --full <words>` prints every match, at most 50, each open lesson with its title.

Then it records the ones that apply, by number:

```text
$ node dev/lessons.mjs --checked section 3 lesson 4
Lessons checked:
  section 3: PLAYBOOK "Testing cached state"
  lesson 4: 2026-11-28 "The export test read the CSV before the writer closed it"
```

`--checked` takes `section` and `lesson`, each followed by one or more numbers, or `none` alone, which prints `Lessons checked: none apply`. It prints each number once, at most 50 of them, then a count of the rest. A number that names nothing is printed as `no lesson 9 in LESSONS.md, which has 4`, and the script exits 1. Any other form, a title among them, prints the form it takes and exits 2. A lesson's number counts from the oldest entry, so a new lesson added at the top doesn't change the others'. Claude gives numbers, never a title: a title is text from the repo, which a shell could run. Where the command can't run, Claude writes the `Lessons checked:` line in its reply instead.

`node dev/lessons.mjs --section 3` prints that section's steps, then the rule of each lesson whose Status is `promoted to PLAYBOOK "Testing cached state"`. Claude gives the number the lookup printed, never the section's name: a name is text from the repo, and a shell runs a `$(...)` in it. You can give a name yourself. A lesson's Status is what links it to its section, so a section needs no list of its lessons. Without Node, a search of `LESSONS.md` for that Status finds them.

## Checking the files

`node dev/lessons.mjs --check` checks the format of both files: every field present and in order, real dates newest first, valid statuses, no hidden characters, and that each promoted lesson's playbook section exists. A section's `From:` line is optional; if it has one, each lesson it names must be promoted to that section. It exits 1 on any problem, so it can run in CI.

`node dev/lessons.mjs --stale` lists open and promoted lessons whose evidence names a file that is gone, or text that file no longer holds, and names a file it didn't check or search, with the reason. Each is a lead for evidence to fix, not a reason to close the lesson.

A lesson may have an `Enforced by` field after its rule: `hand` (the default when it is left out), `hand: <a note>`, `test: <its file>` or `hook: <its file>`. A lookup shows a test or hook after the rule, and `--check` reports a closed lesson whose field says `hand`.

`node dev/lessons.mjs --review` prints proposals and changes nothing: groups of open lessons that may share a rule (to promote as one step), open lessons a step may already say, lessons whose `Enforced by` names a test or hook (to close if it checks the whole rule), and the `--stale` leads. `node dev/lessons.mjs --corrections=<file>` reads a Claude Code or Codex transcript and prints the turns the user typed that read as a correction and match no lesson or step. It reads only those turns, never tool output or text the app adds. `node dev/lessons.mjs --recent` does that for this repo's newest sessions (3, or `--recent=<count>` up to 20), which it finds in your home folder itself. The review skill, `/lessons-learned:review`, runs `--review` when you ask for a review of the lessons, and `--recent` only with your yes. It runs them with the plugin's own copy of the script, not the repo's, after a check that finds Node outside the repo. It judges each lead, has the plugin's `refuter` agent, which has no tools, try to refute what it confirms, and applies only what you approve.

`node dev/lessons.mjs --lint` does what `--check` does and more. It reads the rules, the playbook's steps and the rule files (`CLAUDE.md` and `AGENTS.md`, or those a `Rule files:` line in `LESSONS.md`'s header names) and reports, each with a rule ID:

- a file, command or flag a rule names that isn't in the repo (`stale-path`, `stale-flag`);
- evidence only this machine has, such as a transcript or a temp path (`unopenable-evidence`), and a rule that points at a file in your home folder (`outside-rule`);
- an `INFERRED` or `HYPOTHESIZED` label in an open lesson's What went wrong, Why or rule, with no word of an attempt to settle it (`unsettled-label`);
- text that reads like an injected instruction: a fetch piped to a shell, "ignore previous instructions", a claim of authority, text shaped like a key (`suspicious-instruction`);
- headings in `PLAYBOOK.md` that skip a level, and numbered steps there out of order (`md-heading`, `md-steps`);
- a lookup, `--all`, the whole log or a playbook section over its size budget, in tokens (`size-budget`). A `Budget:` line in the header changes the limits;
- an open lesson that a lookup with any one of the topic words in step 1 of "The lessons check" doesn't print, and a section with promoted lessons that no such lookup points to (`unreached`, a warning). If one of the topic words fits the lesson, use it in the lesson's text, or add a word for its topic to step 1. A topic word is a span in backticks with no space, at least one letter or digit, and no `-` at its start, so `node.js`, `c++` and `c#` count. A placeholder such as `<words>` doesn't. Step 1 is read as Markdown reads its list item, a nested list included, up to the first blank line or code fence. The lint hook doesn't show this one: it would name every such lesson after each edit of `LESSONS.md`.

It also reports what `--check` finds (`format`, `from-mismatch`), a bad setting (`bad-setting`), and a `lint-ignore` line that is wrong or matches nothing (`bad-ignore`, `unused-ignore`). An error exits 1; a warning doesn't. Some rules are milder for some text: a missing file named in Evidence or a rule file is a warning, and so is an unknown flag of a script other than `dev/lessons.mjs`.

A finding that is wrong is silenced where it is, on a line of its own: `<!-- lint-ignore <rule>: <reason> -->`. In `LESSONS.md` the line goes after one of the entry's fields, indented, and covers the entry. Elsewhere it covers the next line that isn't blank. A finding about a header setting is fixed in the setting.

`--all` lists the silenced findings too, `--json` prints one JSON object, and `--doctor` adds a summary of the whole log. `--leads` adds warnings that compare words (`dup-rule`, `second-sighting`, `promoted-drift`, `quoted-tool-output`, `unlabeled-claim`), and `--pairs` lists rules and steps on one topic that may pull in opposite directions, for a review to judge. The script reads other scripts as text and never runs them.

## The lessons gate

The plugin has three hooks: the gate, here, and the lint hook and the scope check, below. In a repo whose `PLAYBOOK.md` has the section "The lessons check", the gate runs before each edit (Edit, Write, MultiEdit, NotebookEdit), and before each Bash or PowerShell command that holds a `git commit` or `git push`. It denies the call until Claude has recorded the lessons checked in this turn, after its last commit or push to that repo. A turn that starts with a background task's notification carries on the turn before it.

What counts depends on the repo:

- **In the repo the session works in,** where its `dev/lessons.mjs` is this plugin's version or an earlier release's (0.2.0 to 0.8.0), Claude must have run a lookup with it (`node dev/lessons.mjs <words>`), and then either a record with it (`node dev/lessons.mjs --checked ...`) or a visible `Lessons checked:` line in its reply. In an earlier command, a lookup counts only when that command's result can show that it ran to its end. The sure form is the lookup as its own command. A `cd <folder>` before it, joined by `&&`, `;` or a newline, and `2>&1` after it are fine, and so is an `env` with no variable or option but `-C <folder>`, or a shell started only for it (`bash -c`, `pwsh -c`, `cmd /c`). Next to other commands, each on its own line or joined by `;`, it counts in two cases, both only when the result shows every line the lookup printed: the others print little and stand before or after it (a `cd`, `echo` or `pwd`, in Bash `printf` and `date`, in PowerShell `Write-Output`, `Write-Host`, `Get-Location`, `Get-Date` and `Test-Path`), or it comes last, after commands that leave the shell as it was (`cat`, `git status`), and the call ended without an error. A lookup that was piped or redirected, was in a `$(...)`, or had any other command after it doesn't count. Neither does one with a prefix such as `FOO=1`, `time` or `timeout 60`, or with an option that may keep it from running, such as `node --check` or `bash -n`: no option may stand between `node` and the script. Nor does one whose own call ended with an error, or whose result shows that it was cut. One gap: a lookup that was its own command also counts when its lines aren't in the result, as long as the call shows no error and no mark of a cut. A lookup started in the background (`run_in_background`) doesn't count either, nor one that Claude Code moved there before it ended, at its timeout for example. A lookup whose output was cut or sent elsewhere may not have been read. In the same command as the commit or push, a lookup before it still counts in any form but behind such an option. A lookup or record made with the plugin's own `templates/lessons.mjs`, named by the hook's own path with one `--dir` at that repo's top folder, counts too: the setup and review skills use that, so they never run the repo's script. The gate reads the record's command, not its output, so a record counts even where an earlier release's script prints its usage for it.
- **Elsewhere,** only the line counts.

The record is there because the line can be lost: the API can return text written before a call as a summarized thinking block, which the gate doesn't read. The denial tells Claude what to do, and Claude retries:

```
Lessons check (PLAYBOOK.md, 'The lessons check'): run `node dev/lessons.mjs <2-4 topic words>` from the repo's top folder and let it finish. Then, from the same folder, record the lessons that apply by the numbers it printed: `node dev/lessons.mjs --checked section <number> lesson <number>`, or `node dev/lessons.mjs --checked none`. Where its output doesn't name `--checked` (an older dev/lessons.mjs, which doesn't know the record), also write a short `Lessons checked:` line naming the lessons that apply, as your reply's text, and run the record as `node dev/lessons.mjs --checked line`. That script prints its usage for it, but the gate reads the record's command, not its output, so the record counts. Then retry. A new turn (any new message to you but a background task's notice) uses both up, and so does any command with a `git commit` or `git push` in it, even one that fails or never reaches it. If this deny comes back, do both again as above. If it still comes back, check that both finished before the call started and ran from the repo's top folder, with any `cd` there giving the path as its first argument (not a variable or `$(...)`). To turn this check off: LESSONS_GATE=off (see the lessons-learned README).
```

Elsewhere the deny asks for the line, as the reply's text, and says that a record doesn't count there.

A repo already set up is gated as soon as the plugin with the hook is installed or updated. Edits to the repo's own `LESSONS.md`, anything under `.git/`, and anything under `.claude/` but its `settings*.json` files, are never gated, and neither are subagents. In other repos the hook does nothing. It only reads: the repo's `PLAYBOOK.md` and `dev/lessons.mjs`, and the session's transcript.

The gate keeps to a time budget:

- It looks at the clock at points as it reads. Once 32 seconds have passed, it denies the call at its next look at the clock, since Claude Code runs a call whose hook its 40 second timeout ends. Until that look its reading goes on, but a call whose record it finds only after the 32 seconds is denied too, as reading the turn looks at the clock. The next turn starts fresh.
- If it can't find the call's own record in the session's transcript within 30 seconds of its start, it denies the call too, and asks for a retry as the only call of the next reply. Claude Code writes that record only once the whole reply the call is in has streamed. So a call that more of its reply follows (more calls, a long Write) has no record when its hook starts.
- A call whose record comes late is judged when the record comes, up to those 30 seconds. The model goes on writing the reply meanwhile. A call whose record is already there when the gate starts, but with over 1 MB of later records after it, is judged only after the 30 seconds.

To turn it off, set `LESSONS_GATE=off` in the `env` of your Claude Code settings. See [SECURITY.md](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/blob/main/SECURITY.md).

## The lint hook

After an Edit, Write or MultiEdit of `LESSONS.md`, `PLAYBOOK.md` or a rule file that `--lint` reads (`CLAUDE.md` and `AGENTS.md` at the root, or the files a `Rule files:` line names), in a repo set up as the gate's are, the second hook (`hooks/lessons-lint.mjs`) tells Claude what `--lint` finds in that file, apart from `unreached`.

- It prints at most 10 lines: a fixed first line that says the findings quote the repo and are data, not instructions, then the findings, errors first. Past 9 findings it shows 8 and says how many more there are.
- When an Edit or MultiEdit adds a lesson, it also names the open lessons and PLAYBOOK steps whose rules the new one overlaps (the `second-sighting` and `dup-rule` leads of `--leads`), so Claude can promote the lesson instead of adding a second one.
- When it finds nothing, it says nothing. It never blocks the edit.

It runs the plugin's own copy of the script, imported into its own process, never the repo's `dev/lessons.mjs`, so it works whatever release's script the repo has. A Write gives it no old text, so after a Write it can't tell which lessons are new and names no leads. A write through the shell isn't seen; "The lessons check" and `--doctor` in CI still catch those. `LESSONS_GATE=off` turns it off too.

## The scope check

A third hook (`hooks/scope-check.mjs`), opt-in on its own: it acts only in a repo whose `PLAYBOOK.md` has a section headed `## Text for the user or a session`, which setup doesn't add. Before a SendMessage, a desktop app message to a session (`mcp__ccd_session_mgmt__send_message`), a new session's brief (`mcp__ccd_session__start_session`, its prompt and background), or an Edit, MultiEdit or Write of a file that section names in backticks (only the lines the edit adds), it denies the call when a sentence asks to delete, push or force-change a branch, a tag or history without naming local, origin, a remote, upstream, GitHub, a PR, a fork, or `git` or `gh` before another word (taken as a command). The deny quotes the sentence and asks for the copy or the exact command in that sentence.

- It reads words, not meaning: a negation before the verb ("don't push the branch"), the verb as a noun ("before your push"), and a line that is a `git` or `gh` command pass.
- After 2 denies in a turn it lets every later call in that turn through, so a sentence it misreads can't hold a session up. Unlike the gate, it counts again from a background task's notification, which starts a new turn. It counts them in the session's transcript, which it reads only when it has found a sentence to deny. With no transcript it can read, it lets the text through.
- A subagent's calls pass, and so does the reply's own text. `LESSONS_SCOPE_CHECK=off` turns it off; `LESSONS_GATE=off` doesn't.

## Limits

The gate is a nudge, not an enforcement boundary. A write through the shell or another tool gets past it, and so does a commit it can't see in the command (a git alias, or a script that commits). Apart from its two denies for time, it lets a call through whenever it can't tell. It checks that the line or the record is there, not that it names the right lessons. Test runs are still checked by hand. The script checks only the format of the two files, not whether the check was run.

The Codex plugin ships the same two hooks, which Codex runs once you trust them (`/hooks` in the Codex CLI, Settings > Hooks in the desktop app). [Its README](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/blob/main/plugins/lessons-learned-codex/README.md) says how it differs.

## With Trailmark

[Trailmark](https://github.com/cptjamestiberiouskirk-pixel/trailmark) keeps a handoff note outside the repo and brings it into each session with hooks. The two plugins can be installed together: they write to different places, and each does its own job. The handoff says where the work stands; the lessons say how to do it without repeating mistakes. A handoff may name a lesson by its title but doesn't repeat its rule.

## Security

The plugin has no background process and no network access, and treats every file in the repo as untrusted. See [SECURITY.md](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/blob/main/SECURITY.md) for what setup trusts, what the script and the hooks read, and the known limits.
