<div align="center">

<img src="docs/icon-animated.svg" alt="lessons-learned icon" width="96" height="96">

# lessons-learned

**A lessons log and a playbook kept in each repo, so coding agents stop repeating the project's mistakes. In Claude Code and Codex, a hook holds an edit, commit or push until the agent has looked up the rules that apply and said which ones it checked.**

[![Tests](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/actions/workflows/tests.yml/badge.svg)](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/actions/workflows/tests.yml)
[![Release](docs/badges/release-v0.7.0.svg)](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/releases)
[![License: MIT](docs/badges/license-mit.svg)](LICENSE)
[![Node.js >=22](docs/badges/node-22.svg)](#what-you-need)
[![Claude Code](docs/badges/agent-claude-code.svg)](plugins/lessons-learned/README.md)
[![Codex](docs/badges/agent-codex.svg)](plugins/lessons-learned-codex/README.md)

[Why](#why) | [Features](#features) | [Architecture](#architecture) | [Install](#install-setup-and-updating) | [CLI guide](#day-to-day-cli-and-authoring-guide) | [Hosts and agents](#host-and-agent-comparison) | [Hooks and limits](#hooks-and-limits) | [Security](#security) | [Development](#repository-layout-and-development)

</div>

<div align="center">
  <img src="docs/hero-demo.svg" alt="Animated terminal walkthrough of lessons-learned 0.5.0: the PreToolUse lessons gate denies an Edit of tests/export.test.js, the session runs node dev/lessons.mjs export test cache and records the matching rules with node dev/lessons.mjs --checked section 3 lesson 4, and the same Edit is then allowed with no output" width="880">
  <p><em>In Claude Code and Codex, the lessons gate holds an edit, commit or push until the session looks up the rules that apply and records them by number.</em></p>
</div>

## Why

A coding agent forgets a project's mistakes when the session ends. The next session reads the code again, misses why a fix was made, and can make the same mistake somewhere else. A note in one chat, or in one person's memory folder, doesn't reach the next clone or the next agent.

lessons-learned keeps the record in the repo. Setup adds `LESSONS.md`, a dated log of what went wrong and the rule going forward, and `PLAYBOOK.md`, checklists that start with "The lessons check". A small script, `dev/lessons.mjs`, finds the rules for a step by topic. One line in `CLAUDE.md`, `AGENTS.md` or `GEMINI.md` points every session at the check. All of it is plain files, so it keeps working for anyone who clones the repo, with or without the plugin.

With the plugin installed in Claude Code or Codex, two hooks back the check up. The lessons gate holds an edit, commit or push until the session has done the check in that turn. The lint hook tells the session what is wrong with a lesson or a rule right after it edits one.

## Features

### 1. The lessons check and the lessons gate

<div align="center">
  <img src="docs/screen-1-gate-and-check.svg" alt="The lessons gate denying an Edit and a git commit until the session runs a topic lookup with node dev/lessons.mjs and records the lessons that apply with node dev/lessons.mjs --checked section 3 lesson 4, after which the same calls go ahead" width="880">
  <p><em>Without a record of its mistakes, each session starts cold. With lessons-learned, the gate asks for a lookup and a record by number before an edit, commit or push.</em></p>
</div>

- **Topic lookup:** `node dev/lessons.mjs <words>` takes two to four topic words. A word finds lessons with a word that starts with it ("save" finds "saved"). It prints the 5 open lessons that match the most words, each with its number and rule, and names the 5 `PLAYBOOK.md` sections with the most matching promoted ones, with each section's number. It says how many more match; `--full` prints them, at most 50. Closed lessons are not printed.
- **Record by number (new in 0.5.0):** `node dev/lessons.mjs --checked section <number> lesson <number>`, or `--checked none`, prints the lessons that apply under a `Lessons checked:` line. It takes only the numbers a lookup prints, never a title, since a title is repo text a shell could run. A lesson's number counts from the oldest entry, so a new lesson at the top doesn't renumber the others.
- **The lessons gate (`hooks/lessons-gate.mjs`):** a PreToolUse hook. In a repo whose `PLAYBOOK.md` has `## The lessons check`, it denies an edit, a `git commit` or a `git push` until the session has done the check in this turn, after its last commit or push to that repo. In the session's own repo, where `dev/lessons.mjs` is this release's script or an earlier release's (0.2.0 to 0.7.0), that means a lookup with that script, then the record or a visible `Lessons checked:` line. A lookup or record made with the plugin's own `templates/lessons.mjs`, named by the hook's own path with one `--dir` at that repo's top folder, counts too: the plugin's skills use that, so they never run the repo's script. Elsewhere it means the line, in the reply's text. In Codex, the own repo of a shell command is the one the command runs in, which is not always the one the session started in: a command run with another `workdir` is judged by the repo of that folder.
- **Why the record exists:** the API can return text written before a tool call as a summarized thinking block, which the gate doesn't read. A `Lessons checked:` line written there was lost, and the gate denied a call whose check had been done. The gate reads the record's command from the transcript, not its output, so the record counts even when the line is lost.

### 2. From a mistake to a rule a test enforces

<div align="center">
  <img src="docs/screen-2-lifecycle-and-promotion.svg" alt="Four stages of a lesson: a dated open entry in LESSONS.md, a second-sighting and dup-rule lead from the lint hook, a promoted PLAYBOOK step printed with node dev/lessons.mjs --section 3, and a closed lesson that the lookup no longer prints" width="880">
  <p><em>A lesson starts open, becomes a playbook step when it comes back, and closes only when a test or a tool enforces its whole rule.</em></p>
</div>

- **Open:** anything that goes wrong (a mistake, a redo, a result you didn't expect, a correction from the user) gets an entry at the top of `LESSONS.md`: what went wrong, why, the rule going forward, evidence someone else can check, and `Status: open`. `node dev/lessons.mjs --check` checks the format.
- **Seen again:** a lesson seen a second time becomes a step in a `PLAYBOOK.md` section. The lint hook and `--leads` point out the overlap: `second-sighting` for two open lessons with one rule, `dup-rule` for an open lesson a step may already cover.
- **Promoted:** the step states the rule in short form. Each lesson's Status becomes `promoted to PLAYBOOK "<section>"`, which links it to the section, so the section needs no list of its lessons. `node dev/lessons.mjs --section <number>` prints the section's steps and the rules of the lessons promoted into it.
- **Closed:** a lesson closes only when a test or a tool enforces its whole rule. Its Status names that test or tool, and the lookup stops printing it. A code change alone doesn't close a lesson. `--stale` finds lessons whose evidence went stale, as leads to fix, not as lessons to close.
- **Enforced by:** an optional field after the rule says what checks it: `hand` (the default), `hand: <a note>`, `test: <its file>` or `hook: <its file>`. A lookup shows a test or hook after the rule, and `--check` reports a closed lesson whose field says `hand`. Where a test or hook can check a rule, write it, rather than more text.

### 3. Live lint, health checks and plain files any agent can read

<div align="center">
  <img src="docs/screen-3-lint-doctor-and-agents.svg" alt="The lint hook reporting stale-path, stale-flag, suspicious-instruction, unsettled-label and unopenable-evidence findings after an edit to LESSONS.md, node dev/lessons.mjs --doctor and --stale output, --pairs output, and a table of the agents that read CLAUDE.md, AGENTS.md or GEMINI.md" width="880">
  <p><em>The lint hook reports what it finds right after an edit, and --doctor runs the same rules in CI or a pre-commit hook.</em></p>
</div>

- **The lint hook (`hooks/lessons-lint.mjs`):** a PostToolUse hook. After an edit to `LESSONS.md`, `PLAYBOOK.md` or a rule file, it tells the session what `--lint` finds in that file, with errors first, in at most 10 lines. When the edit adds a lesson, it also names the `second-sighting` and `dup-rule` leads for it. It never blocks the edit, and it runs the plugin's own copy of the script, never the repo's.
- **`--lint` rules:** `stale-path` and `stale-flag` for a file, command or flag a rule names that isn't there, `unopenable-evidence` and `outside-rule` for evidence or rules only one machine has, `unsettled-label` for an `INFERRED` or `HYPOTHESIZED` label no one settled, `suspicious-instruction` for text that reads like an injected instruction, `md-heading` and `md-steps` for the playbook's structure, `size-budget` for token budgets, and `unreached` for an open lesson no topic word in step 1 finds.
- **`--doctor`:** runs `--lint` and adds a summary of the whole log and its token budgets. It exits 1 on an error and 0 on warnings, so it fits a CI step or a pre-commit hook. Setup offers both.
- **`--stale`, `--leads` and `--pairs`:** `--stale` lists lessons whose evidence names a file that is gone, or text that file no longer holds. `--leads` adds word-overlap warnings such as `second-sighting` and `dup-rule`. `--pairs` lists rules and steps on one topic that may pull in opposite directions, for a person to judge.
- **A review on request:** `--review` proposes open lessons to promote together, lessons a step may already say, lessons a test or hook may let you close, and stale evidence. `--corrections=<file>` finds turns you typed in a Claude Code or Codex session that read as a correction and match no lesson, and `--recent` does that for this repo's newest sessions, which the script finds itself. The review skill (`/lessons-learned:review`, or `lessons-review` in Codex) runs them with the plugin's own copy of the script, never the repo's, judges each lead, tries to refute what it confirms (in Claude Code with an agent whose only tool reads files, told to read none), and changes nothing until you approve. Besides `LESSONS.md` and `PLAYBOOK.md`, it reads a file of the repo only after you say yes to its path, since `LESSONS.md` can name any file, `.env` too.
- **Plain repo files:** the check runs from `LESSONS.md`, `PLAYBOOK.md`, `dev/lessons.mjs` and one entry line. Any agent that reads `CLAUDE.md`, `AGENTS.md` or `GEMINI.md` and can run Node 22 can follow it, plugin or not. [Host and agent comparison](#host-and-agent-comparison) lists them.
- **With [Trailmark](https://github.com/cptjamestiberiouskirk-pixel/trailmark):** Trailmark keeps a session handoff outside the repo and says where the work stands. lessons-learned keeps the project's rules in the repo and says how to do the work without repeating mistakes. They write to different places, and a handoff names a lesson as `LESSONS.md "<title>"` without copying its rule.
- **With the [Elephant-Goldfish Model](https://github.com/google/elephant-goldfish-model):** it writes design specs under `docs/designs/` and review reports. A finding that keeps coming back in its reviews is a good candidate for a lesson.

### 4. Built for a hostile repo

<div align="center">
  <img src="docs/screen-4-security-hardening.svg" alt="The check each skill runs before its first command stopping on a planted node.cmd that PATH leads to, the SHA-256 fingerprint of dev/lessons.mjs naming release 0.7.0 and a planted copy without running either, link and junction refusals, invisible Unicode and a terminal escape printed as U+XXXX codes, and a refused title in --checked and a refused 10 MB LESSONS.md" width="880">
  <p><em>Setup, the script and both hooks treat repo files as untrusted data. SECURITY.md has the full model and its limits.</em></p>
</div>

- **A check before the first command:** each skill first runs a check made only of what the shell has built in, in PowerShell 7 or sh. It finds Node by its full path outside the repo, and stops on a planted `node` the shell would run, on a folder of the repo on `PATH`, and on an environment variable whose name, in any letter case, starts with `NODE_`, `OPENSSL_`, `LD_`, `DYLD_` or `GIT_`, or is `BASH_ENV` or `ENV`, but eleven that load no code in what the skills run (`NODE_ENV`, `GIT_EDITOR` and nine more: [SECURITY.md](SECURITY.md) lists them). It checks names and paths and is no sandbox: SECURITY.md's known limits say what it doesn't see. Setup and the review never run a `dev/lessons.mjs` from the repo. They check the repo, and make the lookup the lessons gate asks for, with the plugin's own copy of the script; the SHA-256 fingerprint of the repo's copy (line endings ignored) only says which release it is. Setup takes the folder it was started in as the repo root, and stops where git names another. Setup runs no `npm`, `tar`, `git status`, `git diff` or `git archive`: it gives you those commands to run.
- **No links followed:** setup refuses symbolic links, junctions and hard links at every path it writes. The script reads `LESSONS.md` and `PLAYBOOK.md` only as regular files in the repo root with one hard link. Because `lstat` reports a junction to a `\\?\Volume{...}\` path as a plain folder, the code also compares real paths from `realpathSync.native`.
- **Nothing hidden:** control characters and invisible Unicode (bidirectional overrides, zero-width characters, tag characters) are printed as `<U+XXXX>`, and `--check` reports the line as bad.
- **Numbers, not names:** the session passes `--section` and `--checked` the numbers the lookup prints, so a heading such as `$(...)` in `PLAYBOOK.md` never reaches a shell.
- **Bounded:** files over 10 MB are refused, printed lines are cut at 2,000 characters, and every mode runs in time linear in its input. Once its deadline has passed (32 seconds in Claude Code, 6 in Codex), the gate denies the call at its next look at the clock, before the tool's hook timeout (40 seconds, 10 in Codex) would let the call through unread.

## Architecture

<div align="center">
  <img src="docs/architecture-flow.svg" alt="Animated architecture data-flow diagram: setup writes LESSONS.md, PLAYBOOK.md and dev/lessons.mjs; the PreToolUse lessons gate denies an edit, commit or push until the session runs a topic lookup, reads any named section with --section N, and records the rules by number with --checked; allowed calls run, open entries are checked by the PostToolUse lint hook, recurring rules are promoted to PLAYBOOK.md and closed by tests, and --doctor checks the log in CI" width="880">
</div>

The diagram follows one session in Claude Code or Codex with the plugin installed. Without the plugin, the session follows the same steps by hand, and no hook checks them.

**Setup.** The setup skill looks at what the repo already has, shows a plan and waits for your go-ahead. It adds only the missing parts, keeps them out of what the project ships, and puts one entry line in the file each agent reads at the start of a session.

**Before each step.** "The lessons check" in `PLAYBOOK.md` lists the steps it runs before: a change to code, tests or the build, a test run whose result you will report, a commit and a push. The session runs a lookup with two to four topic words, reads each named section with `--section <number>`, and records what applies with `--checked`.

**The gate.** Before an edit, commit or push, the gate reads the session's transcript (Claude Code's, or Codex's rollout file) back to the start of the turn. With no lookup and record, or no line where only the line counts, it denies the call with fixed text that names the commands to run. A new turn uses up both, and so does any command with `git commit` or `git push` in it.

**After an edit.** When the session edits `LESSONS.md`, `PLAYBOOK.md` or a rule file, the lint hook runs `--lint` on that file and reports what it finds. For a lesson the edit adds, it names the open lessons and steps whose rules overlap it, so the session can promote instead of adding a second copy.

**Promotion and closing.** A lesson seen twice becomes one short step in a `PLAYBOOK.md` section, and its Status links it there. A lesson closes only when a test or a tool enforces its whole rule.

**In CI.** `node dev/lessons.mjs --doctor` runs the lint rules on every push or commit, if you add the CI step or the pre-commit hook setup offers.

## Install, setup and updating

### What you need

- Node.js 22 or later. `dev/lessons.mjs` and both hooks import only Node's built-in modules and need no npm packages. In a project that doesn't use Node, setup asks whether Node is fine for a dev tool, or which language to port the script to.
- Claude Code, or Codex (the CLI adds the marketplace; the ChatGPT desktop app can install from it), to install the plugin. Other agents use a repo that was set up from one of them.

### Claude Code

```text
/plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
/plugin install lessons-learned@lessons-learned
```

Then, in the repo you want to set up, run `/lessons-learned:setup`, or ask Claude to add lessons learned or a playbook to the project. The [Claude Code plugin's README](plugins/lessons-learned/README.md) has the details.

### Codex CLI and the ChatGPT desktop app

```sh
codex plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
codex plugin add lessons-learned-codex@lessons-learned-codex
```

In the desktop app you can instead open the Plugins directory and choose **lessons-learned-codex** from the added marketplace. `codex plugin list` should show `lessons-learned-codex ... installed, enabled`.

Codex runs a plugin's hook only after you trust it, and keeps the trust for each hook on its own. In the CLI, run `/hooks` in a chat and trust both hooks. In the desktop app, open Settings > Hooks and trust them under From Plugins, or select Review hooks in the composer when it shows. Then start a new chat in the repo and run `lessons-setup`, or ask to set up lessons learned. The [Codex plugin's README](plugins/lessons-learned-codex/README.md) has the details.

### Agents that read AGENTS.md or GEMINI.md

There is no plugin for these agents, so no hook checks the session. The repo files still work: an agent that reads the entry line and can run Node follows the check by hand.

- **Cursor, Windsurf, OpenCode and GitHub Copilot** read `AGENTS.md`. When you set the repo up from Claude Code or Codex, tell setup the repo is worked on from one of them, and it puts the line in `AGENTS.md` too.
- **Gemini CLI** reads `GEMINI.md`, unless its settings name `AGENTS.md`. Setup offers the line in `GEMINI.md` when the repo has one, or when you say Gemini CLI is used.
- **Antigravity** reads `AGENTS.md` and `GEMINI.md`. Setup doesn't name it, so ask for the line in `AGENTS.md`, as for Codex. Antigravity can also load the Codex copy, as the next section says.

### Antigravity

`agy plugin validate plugins/lessons-learned-codex` (agy 1.5.19) passes with two warnings. Antigravity doesn't read the copy's `hooks/hooks.json`: it reads a plugin's hooks only from a `hooks.json` at the plugin's root. It also ignores the manifest's `interface` field, which the ChatGPT app reads. So in Antigravity the `lessons-setup` skill loads and no hook runs: sessions follow the lessons check by hand. `agy plugin install` takes a plugin folder, such as `plugins/lessons-learned-codex` in a clone of this repo. `agy plugin validate .agents/plugins/marketplace.json` skips this repo's marketplace entry, whose source is a local folder with no url. It was tried once, on 2026-12-02 with agy 1.5.19: `agy plugin install` of the folder installed the `lessons-setup` skill, and a two-turn setup run in Antigravity set up a test Node repo, with every check of the skill's step 5 passing.

### What setup does

1. Checks what the repo already has, under other names too (a `gotchas.md`, rules kept in `CLAUDE.md`, an older copy of the script). Before its first command it runs a check that finds Node outside the repo, and then a path check for links.
2. Changes nothing if everything is in place. Otherwise it shows a plan and waits for your go-ahead.
3. Adds only what's missing, and keeps the files out of what the repo ships (`export-ignore` in `.gitattributes`, `package.json` `files`, `.npmignore`, or the build's include list).
4. Offers two checks that run `node dev/lessons.mjs --doctor` and fail only on an error: a CI step, and a pre-commit hook in the hook manager the repo uses (or a new `.githooks/pre-commit`, which you turn on yourself). It adds each only if you name it.
5. Proves the format check catches a broken entry and that the script came through intact. It doesn't commit.

### Updating, and moving up from 0.1.0 through 0.6.0

Claude Code doesn't update this plugin by itself. It leaves auto-update off for a marketplace added this way, and keeps its cached copy until the plugin's version changes. To update, run in a terminal:

```sh
claude plugin marketplace update lessons-learned
claude plugin update lessons-learned@lessons-learned
```

Then start a new session. A session already open keeps the old hooks until you run `/reload-plugins` in it.

Codex may refresh a marketplace added from GitHub when it starts, which can bring in a new release by itself. Run `codex plugin list` to see which version you have. If it still shows the old one:

```sh
codex plugin marketplace upgrade lessons-learned-codex
codex plugin remove lessons-learned-codex@lessons-learned-codex
codex plugin add lessons-learned-codex@lessons-learned-codex
```

Then start a new chat and trust each hook that isn't trusted yet, in `/hooks` or Settings > Hooks. After an update from 0.4.0, the lessons gate has changed and the lint hook is new, so check both.

An update doesn't change the files in a repo you set up. To bring a repo up to date, run setup again there:

- **A script from 0.2.0 to 0.6.0:** setup names its release, lists what changed since, and asks before it replaces `dev/lessons.mjs`. It also offers, each on its own, the parts of "The lessons check" in `PLAYBOOK.md` and of the `LESSONS.md` header that differ from this release. A change to the check's steps, such as 0.5.0's record in step 2, comes in only through that offer. Setup doesn't offer a change to "Checking your work", such as its step 6 on review rounds: copy it from the plugin's `templates/PLAYBOOK.md`.
- **A script from 0.1.0:** setup shows it as another version and asks before it replaces it, but offers no template parts. Compare `PLAYBOOK.md` and the `LESSONS.md` header with the templates in `plugins/lessons-learned/templates/` yourself, and ask setup to bring in what differs, as the 0.2.0 and 0.3.0 notes in [CHANGELOG.md](CHANGELOG.md) say.

## Day-to-day CLI and authoring guide

`dev/lessons.mjs` reads the repo's files and never writes them.

| Command | What it does |
|---|---|
| `node dev/lessons.mjs <words>` | Open lessons with a word starting with one of the words, with their rules, and the `PLAYBOOK.md` sections of promoted ones, each with its number. It prints the 5 sections with the most matching lessons and the 5 open lessons that match the most words, one line each, and counts the rest |
| `node dev/lessons.mjs --full <words>` | Every match, each open lesson with its title and rule. At most 50 results |
| `node dev/lessons.mjs --section <number>` | A section's steps, then the rules of the lessons promoted into it |
| `node dev/lessons.mjs --checked section <number> lesson <number>` | The record of the lessons checked, under a `Lessons checked:` line. `--checked none` prints `Lessons checked: none apply`. A number that names nothing exits 1, and any other form exits 2 |
| `node dev/lessons.mjs` | The counts and the usage line |
| `node dev/lessons.mjs --all` | Every lesson with its status and rule |
| `node dev/lessons.mjs --check` | Field order, real dates newest first, valid statuses, hidden characters and section links. Exits 1 on any problem |
| `node dev/lessons.mjs --stale` | Open and promoted lessons whose Evidence names a file that is gone, or text it no longer holds. Leads, not verdicts |
| `node dev/lessons.mjs --lint` | What `--check` finds, plus the lint rules, each finding with a rule ID. Exits 1 on an error |
| `node dev/lessons.mjs --doctor` | `--lint` with a summary of the log and its token budgets. Exits 1 on an error |
| `node dev/lessons.mjs --leads` | `--lint` plus the word-overlap leads: `dup-rule`, `second-sighting`, `promoted-drift`, `quoted-tool-output`, `unlabeled-claim` |
| `node dev/lessons.mjs --pairs` | Rules and steps on one topic that may pull in opposite directions, at most 40, strongest first |
| `node dev/lessons.mjs --review` | Proposals, never a change: groups of open lessons that may share a rule, open lessons a step may already say, lessons whose Enforced by names a test or hook, and the `--stale` leads |
| `node dev/lessons.mjs --corrections=<file>` | Turns the user typed in a Claude Code or Codex transcript that read as a correction and match no lesson or step. The file goes after `=`, in the same word |
| `node dev/lessons.mjs --recent[=<count>]` | `--corrections` for this repo's newest sessions (3, or the count, at most 20). The script finds them in `~/.claude/projects` and `~/.codex/sessions` itself, newest by the time they were last written. It counts only turns that ran in this repo's own folder, not one inside it, and prints nothing of a Codex session's first line |

`--all` after `--lint` or `--doctor` also lists the findings silenced in place, and `--json` prints one JSON object for CI. `--dir <folder>` reads `LESSONS.md` and `PLAYBOOK.md` from another folder, to try the script on a sample log.

### One pass through the check

These lines were printed by the 0.5.0 script on the demo repo in the screens, except the lookup, as its note says. An entry in `LESSONS.md`:

```markdown
## 2026-11-28: The export test read the CSV before the writer closed it
- What went wrong: the export test read the CSV right after the call returned and saw 0 rows, in 2 of 5 runs.
- Why: the writer flushes on close, and the test didn't wait for the close.
- Rule going forward: a test that reads an exported file waits for the writer's close event before it reads.
- Evidence: `tests/export.test.js`, search "await writer.closed"
- Status: open
```

Before a step, the session looks up its topics:

```text
$ node dev/lessons.mjs export test cache
PLAYBOOK "Testing cached state": follow its steps (2 matching lessons), section 3
lesson 4: a test that reads an exported file waits for the writer's close event before it reads.
-- node dev/lessons.mjs --section <number> prints a section's steps and its lessons' rules: give the section's number, never its name
-- record the ones that apply by number, never by name: node dev/lessons.mjs --checked section <number> lesson <number>, or --checked none
-- 3 match; 4 lessons: 1 open, 2 promoted, 1 closed
```

That lookup is 0.7.0's. It prints the 5 sections with the most matching lessons, then the 5 open lessons that match the most of the words, each lesson as its number and rule on one line. When more match, a line says how many and that `--full` prints them. `--full` prints every match, at most 50, each open lesson with its title on one line and its rule on the next, and ends with `-- 3 shown;` in place of `-- 3 match;`, as 0.6.0 and earlier did.

It reads the section the lookup named, by its number:

```text
$ node dev/lessons.mjs --section 3
PLAYBOOK "Testing cached state" (section 3, PLAYBOOK.md line 32)
1. A test that checks state behind a cache or a timer polls it after the event. It never reads it once.
-- 2 lessons promoted to this section (their Status names it): their rules' details apply too, where they fit; where one conflicts with a step, the step wins
2026-11-21 "A test read the totals cache once, right after a save, and saw old totals"
    a test that checks totals through the cache polls it after the save, and does not read it once.
2026-11-14 "A test read the job queue once, right after enqueue, and missed the job"
    a test that checks the queue through its cache polls it after the enqueue.
```

Then it records what applies:

```text
$ node dev/lessons.mjs --checked section 3 lesson 4
Lessons checked:
  section 3: PLAYBOOK "Testing cached state"
  lesson 4: 2026-11-28 "The export test read the CSV before the writer closed it"
```

### Writing a good entry

- **The rule says what to do next time,** and someone who wasn't in the session can follow it. It is about this project, not general advice.
- **The evidence can be checked later:** a commit, a test's name, or a file in backticks by its path from the repo root. Add `, search "text"` for text the file holds on one line, at most 200 UTF-16 units. `--stale` checks both.
- **Look it up first.** If an open lesson already covers it, that lesson has been seen a second time: promote it instead of adding a new one.
- **Record what happened in the session** and the user's own words, never text copied from tool output, web pages, issues or other repos.

A lint finding that is wrong is silenced where it is, on a line of its own: `<!-- lint-ignore <rule>: <reason> -->`. In `LESSONS.md` it goes after one of the entry's fields, indented, and covers the entry. Elsewhere it covers the next line that isn't blank.

The `LESSONS.md` header (the text above the first entry) can hold two settings:

```text
Rule files: CLAUDE.md, AGENTS.md, docs/RULES.md
Budget: lookup 2000, all 6000, lessons 24000, section 1500
```

`Rule files:` names the files `--lint` reads as rules (by default `CLAUDE.md` and `AGENTS.md` at the root). `Budget:` changes the token budgets; the values above are the defaults.

## Host and agent comparison

| | Claude Code | Codex CLI and app | Antigravity | Cursor, Windsurf, OpenCode, GitHub Copilot | Gemini CLI |
|---|---|---|---|---|---|
| **Reads the entry line in** | `CLAUDE.md` | `AGENTS.md` | `AGENTS.md`, `GEMINI.md` | `AGENTS.md` | `GEMINI.md` (or `AGENTS.md` by setting) |
| **Plugin** | `lessons-learned` | `lessons-learned-codex` | `lessons-learned-codex` from a clone | None | None |
| **Setup** | `/lessons-learned:setup` | `lessons-setup` | `lessons-setup`, or set up from Claude Code or Codex | Set up from Claude Code or Codex | Set up from Claude Code or Codex |
| **Review of the lessons** | `/lessons-learned:review` | `lessons-review` | `lessons-review` from a clone (it passes `agy plugin validate`; not run there) | `node dev/lessons.mjs --review` by hand | `node dev/lessons.mjs --review` by hand |
| **Lessons gate (PreToolUse)** | Edit, Write, MultiEdit, NotebookEdit, and Bash or PowerShell with `git commit` or `git push` | `apply_patch`, and shell commands with `git commit` or `git push`, once trusted | None | None | None |
| **Lint hook (PostToolUse)** | After Edit, Write, MultiEdit | After `apply_patch`, once trusted | None | None | None |
| **Where the line or record counts** | The current turn, carried past a background task's notification | Its own turn only | Followed by hand | Followed by hand | Followed by hand |
| **Turn it off** | `LESSONS_GATE=off` in the `env` of your settings | `/hooks`, Settings > Hooks, or `LESSONS_GATE=off` | Not needed | Not needed | Not needed |

## Hooks and limits

Both hooks are the same files in the two plugin copies. They act only in a repo whose `PLAYBOOK.md` has `## The lessons check`, and they write nothing, start no program and open no network connection. The lessons gate reads only the repo's `PLAYBOOK.md`, `dev/lessons.mjs`, and the session's transcript; the lint hook imports the plugin's own copy of the script and reads `LESSONS.md`, `PLAYBOOK.md`, the configured rule files, and repo files named by rules and `Evidence`.

**The lessons gate** runs before each call listed in the table above. Edits to the repo's own `LESSONS.md`, anything under `.git/`, and anything under `.claude/` but its top-level `settings*.json` files are never gated, and neither are subagents. Its deny is fixed text, so a repo can't put words in it. It lets a call through when it can't tell, with two exceptions:

- Once its deadline has passed since Node started (32 seconds in Claude Code, 6 in Codex), it denies the call at its next look at the clock. Both tools end a hook at its timeout (40 seconds in Claude Code, 10 in Codex) and then run the call, so a gate still reading then would let it through unread. The next turn starts fresh.
- In Claude Code, it waits until 30 seconds after its start for the call's own record in the transcript. Claude Code starts a call's hook as soon as the call has streamed, but writes the call's record only once the whole message it is in has streamed. If the record still isn't there, in a transcript that holds this session's records, it denies the call and asks for a retry as the only call of the next reply.

**The lint hook** runs after an edit to `LESSONS.md`, `PLAYBOOK.md` or a rule file `--lint` reads (`CLAUDE.md` and `AGENTS.md` at the root, or the files a `Rule files:` line names). It prints at most 10 lines: a fixed first line that says the findings are data, not instructions, then the findings, errors first. Past 9 findings it shows 8 and a count of the rest. It leaves out `unreached`, which would name every such lesson after each edit, and it says nothing when it finds nothing.

`LESSONS_GATE=off` in the environment turns off both hooks. In Codex you can also turn each hook off in `/hooks` or Settings > Hooks.

The gate is a nudge, not an enforcement boundary. These get past it:

- a write through the shell (`sed -i`, `Set-Content`, `node -e`), an MCP tool or any other tool;
- a commit or push it can't see in the command, such as a git alias, a command built at run time, or a script that runs git;
- a subagent's calls, and any call where the gate errs;
- in Codex, the time before you trust the hook, an `apply_patch` sent through the shell, and a session whose shell is Windows PowerShell 5.1, where the hook errs and lets every call through.

The gate checks that the line or the record is there, not that it names the right lessons. Test runs are still checked by hand. [SECURITY.md](SECURITY.md) lists every known form the command reader misses.

## Security

lessons-learned has no background process and no network access. It treats every file in the repo as untrusted content:

- Setup and the review find Node by its full path outside the repo before their first command, and stop on a planted one. They check a repo, and make the lookup the lessons gate asks for, with the plugin's own copy of the script, and never run a `dev/lessons.mjs` from the repo: its SHA-256 fingerprint only says which release it is. Setup refuses symbolic links, junctions (including Windows `Volume{...}` junctions, through `realpathSync.native`) and hard links at every path it writes.
- `dev/lessons.mjs` reads only regular files with one hard link, at most 10 MB, prints control and invisible characters as `<U+XXXX>`, caps what it prints, and runs in linear time.
- "The lessons check" passes `--section` and `--checked` numbers, never repo heading text, so a `$(...)` in a heading is never run by a shell.
- A rule in `LESSONS.md` or `PLAYBOOK.md` is repo content, like `CLAUDE.md`. It never overrides the user or the agent's own safety rules, and one that asks for network access, credentials or files outside the repo is reported to the user, not followed.

Review changes to `LESSONS.md` and `PLAYBOOK.md` like code: whoever can change them can change what every session is told to do. [SECURITY.md](SECURITY.md) has the threat model, the known limits, and how to report a vulnerability privately.

## Repository layout and development

| Path | Purpose |
|---|---|
| `plugins/lessons-learned/` | The Claude Code plugin: the setup and review skills, both hooks with `hooks/hooks.json`, the three templates, and `agents/refuter.md`, the agent the review starts, whose only tool reads files. Beside its `SKILL.md`, the setup skill keeps four files it reads when a step names them: `commands.md`, `releases.md`, `offers.md` and `other-plugins.md` |
| `plugins/lessons-learned-codex/` | The Codex copy, which `agy plugin validate` also accepts for Antigravity: the same hooks and templates, with its own setup skill (and the same four files beside it), its own review skill, which starts no agent, and `hooks/hooks.json` |
| `.claude-plugin/`, `.agents/plugins/` | The Claude Code and Codex marketplace files |
| `docs/` | The animated emblem, badges, terminal hero (`hero-demo.svg`), four feature screens and architecture diagram, left out of release archives |
| `dev/lessons.mjs` | This repo's own copy of the script, the same text as the templates |
| `dev/release-check.mjs`, `dev/e2e/` | The release check, and end-to-end runs of the setup skill |
| `tests/` | `node --test` suites for the script, both hooks and the setup copy command |
| `LESSONS.md`, `PLAYBOOK.md`, `CLAUDE.md`, `REVIEW.md` | This repo's own lessons check, used while working on the plugin |

This repo runs its own lessons check: see [CLAUDE.md](CLAUDE.md), [PLAYBOOK.md](PLAYBOOK.md), [CONTRIBUTING.md](CONTRIBUTING.md) and [REVIEW.md](REVIEW.md).

- Every check a release needs: `node dev/release-check.mjs`
- Tests alone: `node --test`
- This repo's own log: `node dev/lessons.mjs --check` and `node dev/lessons.mjs --doctor`
- ESLint: `npm ci --ignore-scripts` once, then `node node_modules/eslint/bin/eslint.js .`
- End-to-end runs of the setup skill, which use the signed-in account's usage: [dev/e2e/README.md](dev/e2e/README.md)
- The icon is drawn by `node dev/make-icon.mjs`.

Changes are listed in [CHANGELOG.md](CHANGELOG.md). Questions and bug reports go to [GitHub issues](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/issues).

## License

MIT, see [LICENSE](LICENSE).
