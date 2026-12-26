<div align="center">

<img src="docs/icon-animated.svg" alt="lessons-learned icon" width="96" height="96">

# lessons-learned

**Keeps a written record of a project's past mistakes inside the project's own folder, and makes AI coding agents (Claude Code and Codex) look up the rules that apply before they change a file, commit or push.**

[![Tests](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/actions/workflows/tests.yml/badge.svg)](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/actions/workflows/tests.yml)
[![Release](docs/badges/release-v0.8.0.svg)](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/releases)
[![License: MIT](docs/badges/license-mit.svg)](LICENSE)
[![Node.js >=22](docs/badges/node-22.svg)](#what-you-need-before-you-start)
[![Claude Code](docs/badges/agent-claude-code.svg)](plugins/lessons-learned/README.md)
[![Codex](docs/badges/agent-codex.svg)](plugins/lessons-learned-codex/README.md)

[What it does](#what-problem-this-solves) | [Words used here](#words-used-in-this-readme) | [Install](#install-the-plugin) | [Set up a project](#set-up-a-project) | [Daily use](#what-happens-in-a-session-after-setup) | [Commands](#command-reference) | [Hooks](#the-hooks) | [Other agents](#using-it-with-other-agents) | [Updating](#updating) | [Security](#security) | [Working on this repo](#working-on-this-repository)

</div>

<div align="center">
  <img src="docs/hero-demo.svg" alt="Animated terminal recording: in Claude Code, the lessons gate refuses an Edit of tests/export.test.js. The session runs node dev/lessons.mjs export test cache, which prints PLAYBOOK section 3 and open lesson 4, each on one line. It records them with node dev/lessons.mjs --checked section 3 lesson 4. The same Edit is then allowed, with no output" width="880">
  <p><em>The lessons gate refuses an edit until the session has looked up the rules for the task and recorded, by number, the ones that apply.</em></p>
</div>

> This README describes release 0.8.0. [CHANGELOG.md](CHANGELOG.md) lists what it added to 0.7.0. The additions a reader will see in this README are the `Enforced by` field, the `--review`, `--corrections` and `--recent` commands, the review skill, the scope check, and the safety check the skills run before their first command. If you installed the plugin at 0.7.0 or earlier and haven't updated since, you don't have these yet: see [Updating](#updating).

## What problem this solves

An AI coding agent such as Claude Code or Codex doesn't remember anything from one session to the next. When a session ends, whatever the agent learned about the project's mistakes is gone. The next session reads the code again, doesn't know why an earlier fix was made, and can make the same mistake in another place.

A note written in one chat, or saved in one person's private memory folder, doesn't help someone else who clones the project, and it doesn't help a different agent.

lessons-learned stores the record in the project itself, as ordinary text files that are committed with the code. Anyone who clones the project gets them, and any agent that reads the project's instruction file is told to use them.

It has two parts:

1. The files that setup adds to your project. They work on their own, with no plugin installed. An agent follows them because the project's instruction file tells it to.
2. A plugin for Claude Code and a plugin for Codex. Each one contains a setup command that adds the files for you, and two hooks (the Claude Code one has two more, each opt-in: the scope check and the done gate). A hook is a small program that the agent's app runs automatically before or after the agent uses a tool, or when a turn ends. One hook (the lessons gate) refuses to let the agent edit a file, run `git commit` or run `git push` until it has looked up the rules. The other hook (the lint hook) checks a lesson right after the agent writes it, and tells the agent what's wrong with it.

## Words used in this README

| Word | What it means here |
|---|---|
| Repo | Short for repository: the folder of your project, tracked with git. |
| Agent | An AI program that can read and change the files in your project, such as Claude Code or Codex. |
| Session | One conversation with an agent, from when you start it until you close it. |
| Turn | One message you send to the agent, and everything the agent does in answer to it before it waits for you again. |
| Lesson | One entry in `LESSONS.md` that records something that went wrong and the rule to follow so it doesn't happen again. |
| Playbook | The file `PLAYBOOK.md`. It holds numbered checklists (called sections) for work the project does again and again. |
| The lessons check | The first section of `PLAYBOOK.md`. It lists the steps an agent takes before it changes code, runs a test it will report on, commits or pushes. |
| Lookup | Running `node dev/lessons.mjs` with a few words about the task, to print the lessons and playbook sections that match those words. |
| Record | Running `node dev/lessons.mjs --checked ...` with the numbers the lookup printed, to write down which lessons and sections apply to the task. |
| Hook | A program that Claude Code or Codex runs by itself before or after the agent uses a tool, or when a turn ends. A hook that runs before can refuse the tool call. |
| Plugin | An add-on you install into Claude Code or Codex. It brings commands (called skills) and hooks. |
| Node.js | A program that runs JavaScript files on your computer. The script `dev/lessons.mjs` and the hooks need it. |
| Terminal | The window where you type commands, such as Terminal on macOS, PowerShell 7 or Windows Terminal on Windows, or any shell on Linux. |

## What setup adds to your project

| File | What it's for |
|---|---|
| `LESSONS.md` | A log of what went wrong, newest entry at the top. Each entry has a date, a title, what happened, why, the rule to follow from now on, evidence someone else can check, and a status. |
| `PLAYBOOK.md` | Checklists. It starts with two sections: "The lessons check" and "Checking your work". New sections are added over time, made from lessons that keep coming back. |
| `dev/lessons.mjs` | A script that searches `LESSONS.md` and `PLAYBOOK.md` by topic and checks that both files are written in the right format. It only reads files. It never changes them. |
| One line in `CLAUDE.md`, `AGENTS.md` or `GEMINI.md` | Agents read this file when a session starts. The line tells the agent to follow "The lessons check" in `PLAYBOOK.md`. Claude Code reads `CLAUDE.md`, Codex reads `AGENTS.md`, and Gemini CLI reads `GEMINI.md`. |

Setup also makes sure these files aren't included in whatever your project builds, packages or releases. They're for people and agents working on the project, not for its users.

## What you need before you start

1. Node.js version 22 or later. To check whether you have it, open a terminal and type `node --version`, then press Enter. If it prints `v22` or a higher number at the start (for example `v22.11.0` or `v24.1.0`), you have it. If it prints an error such as "command not found", or a lower number, download the installer marked LTS from [nodejs.org](https://nodejs.org/), run it, then close the terminal, open a new one, and type `node --version` again. The script and the hooks use only what comes with Node.js. You don't need to run `npm install` for them.
2. Claude Code or Codex installed and signed in. The plugin is installed from inside one of them. Codex here means the Codex command line program. The ChatGPT desktop app can also install Codex plugins from its Plugins directory.
3. A project folder to set up, opened in a terminal. It's usually a git repository. If your project doesn't use JavaScript, that's fine: Node.js is only needed to run the script. If your project doesn't already use Node.js, setup asks whether Node.js is acceptable as a tool for the project, or whether you want the script ported to another language.

## Install the plugin

### In Claude Code

1. Open a terminal, go to any folder, and start Claude Code by typing `claude` and pressing Enter.
2. At Claude Code's prompt, type this line and press Enter. It tells Claude Code where to find the plugin. A list of plugins that you can install from GitHub is called a marketplace.

   ```text
   /plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
   ```

3. Then type this line and press Enter. It installs the plugin named `lessons-learned` from the marketplace that's also named `lessons-learned`.

   ```text
   /plugin install lessons-learned@lessons-learned
   ```

4. Close Claude Code and start it again in the project folder you want to set up, so the new session loads the plugin.

The [Claude Code plugin's README](plugins/lessons-learned/README.md) has more detail.

### In Codex (command line program or ChatGPT desktop app)

1. Open a terminal and run these two commands, one at a time. The first adds the marketplace. The second installs the plugin from it.

   ```sh
   codex plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
   codex plugin add lessons-learned-codex@lessons-learned-codex
   ```

   In the ChatGPT desktop app, you can instead open the Plugins directory and choose **lessons-learned-codex** there, if the marketplace shows in it.
2. Check that it worked by running `codex plugin list`. The line for the plugin should read `lessons-learned-codex ... installed, enabled`.
3. Codex doesn't run a plugin's hooks until you say you trust them. It keeps that choice for each hook separately. This plugin has two hooks, so you trust both:
   - In the command line program, start a chat, type `/hooks` and trust both hooks of `lessons-learned-codex`. If Codex asks about hooks when it starts, choosing to trust all of them also works.
   - In the desktop app, open Settings, then Hooks, and trust both. You can also select Review hooks when it appears in the message box.
4. Start a new chat in the project folder you want to set up.

The [Codex plugin's README](plugins/lessons-learned-codex/README.md) has more detail.

## Set up a project

In a session started in your project's folder, run the setup command:

| Agent | What to type |
|---|---|
| Claude Code | `/lessons-learned:setup` |
| Codex | `lessons-setup` |

You can also ask in plain words, for example "add lessons learned to this project" or "set up a playbook".

Setup goes through these steps. It changes nothing until you agree to its plan.

1. Before its first command, it runs a safety check that uses only commands built into the shell (PowerShell 7 or sh). The check finds Node.js and git by their full paths outside your project, and stops if something in the project folder could be run in place of the real Node.js. The [Security](#security) section says what it checks.
2. It looks at what the project already has. It looks for the parts under other names too, for example a `gotchas.md` file, rules written inside `CLAUDE.md`, or a copy of the script from an earlier release. Before it reads a file it checks that the file isn't a link to somewhere outside the project.
3. If every part is already there and up to date, it stops and tells you so. Otherwise it shows you a plan of what it will add or change, and waits for you to say yes.
4. It adds only what's missing. It also adds the entries that keep these files out of what the project ships, using whatever your project already uses for that: `export-ignore` lines in `.gitattributes`, the `files` list in `package.json`, `.npmignore`, or your build's list of included files.
5. It offers two optional checks, and adds each one only if you ask for it by name. Both run `node dev/lessons.mjs --doctor`, which fails only when it finds an error, never on a warning. One is a step in your CI (the automated checks your Git host runs before a merge). The other is a pre-commit hook (a script git runs before each commit). For the pre-commit hook it uses the hook manager the project already has. If there isn't one, it writes `.githooks/pre-commit` and gives you the commands that turn it on, since git doesn't run it until you do.
6. It checks its own work. It copies both files to a temporary folder outside your project, adds three entries with deliberate mistakes, and confirms that `--check` reports them. It checks that the script it copied is exactly the plugin's version. It lists every file it made or changed.
7. It doesn't commit anything. It reports what it did and leaves the commit to you.

Setup never runs any script from your project, including the `dev/lessons.mjs` it just copied in. For its checks, it runs the plugin's own copy of the script against your project's files. It also doesn't run `npm`, `tar`, `git status`, `git diff` or `git archive`, because settings inside a project can make those programs run other programs. Where you'd want their output, it gives you the command to run yourself. Of git, it runs only `git rev-parse --show-toplevel` and `git config core.hooksPath`. It treats the folder it was started in as the top of the project. If git reports a different top folder, setup stops and shows you both paths.

## What happens in a session after setup

<div align="center">
  <img src="docs/screen-1-gate-and-check.svg" alt="The lessons gate refusing an Edit and a git commit until the session runs a lookup with node dev/lessons.mjs and records the lessons that apply with node dev/lessons.mjs --checked section 3 lesson 4. After that the same calls are allowed" width="880">
  <p><em>Session by session: without the record, each session starts with no knowledge of earlier mistakes. With it, the gate asks for a lookup and a record before an edit, a commit or a push.</em></p>
</div>

The line setup added to `CLAUDE.md` or `AGENTS.md` tells the agent to follow "The lessons check" in `PLAYBOOK.md`. The check says to run it once at the start of a session, and then again before each of these: a change to code, tests or the build, a test run whose result the agent will report, a commit, and a push.

Each time, the agent does this:

1. It runs a lookup with two to four words about what it's about to do. A word matches any word that starts with it, so `save` also finds `saved`. Upper and lower case don't matter.
2. If the lookup names a playbook section, it reads that section with `node dev/lessons.mjs --section <number>`.
3. It records the lessons and sections that apply, by their numbers, with `node dev/lessons.mjs --checked section <number> lesson <number>`. If none apply, it runs `node dev/lessons.mjs --checked none`.
4. It follows the rules it found while it does the work.

Here is what that looks like on a small example project. The example's `LESSONS.md` has four lessons: one open, two promoted into a playbook section named "Testing cached state", and one closed. The newest lesson in it is this one:

```markdown
## 2026-11-28: The export test read the CSV before the writer closed it
- What went wrong: the export test read the CSV right after the call returned and saw 0 rows, in 2 of 5 runs.
- Why: the writer flushes on close, and the test didn't wait for the close.
- Rule going forward: a test that reads an exported file waits for the writer's close event before it reads.
- Evidence: `tests/export.test.js`, search "await writer.closed"
- Status: open
```

Before it changes a test, the agent runs a lookup. This is the exact output of the current script on that example:

```text
$ node dev/lessons.mjs export test cache
PLAYBOOK "Testing cached state": follow its steps (2 matching lessons), section 3
lesson 4: a test that reads an exported file waits for the writer's close event before it reads.
-- node dev/lessons.mjs --section <number> prints a section's steps and its lessons' rules: give the section's number, never its name
-- record the ones that apply by number, never by name: node dev/lessons.mjs --checked section <number> lesson <number>, or --checked none
-- 3 match; 4 lessons: 1 open, 2 promoted, 1 closed
```

The first line names a playbook section and its number (3). The second line is an open lesson: its number (4) and its rule. A lookup prints at most 5 sections (the ones with the most matching lessons) and at most 5 open lessons (the ones that match the most of your words). If more match, a line says how many were left out. Adding `--full` before the words prints every match, up to 50, with each open lesson's title on one line and its rule on the next. Closed lessons are never printed.

Lessons are numbered from the oldest entry, starting at 1. Adding a new lesson at the top of the file doesn't change the numbers of the ones already there.

Next, the agent reads section 3, by its number:

```text
$ node dev/lessons.mjs --section 3
PLAYBOOK "Testing cached state" (section 3, PLAYBOOK.md line 33)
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

The section and the lessons are always given by number, never by title. A title is text from the repo, and someone could write a title that a shell would run as a command (for example one containing `$(...)`). A number can't do that.

If the plugin is installed, the lessons gate checks that the lookup and the record happened in the current turn before it lets the edit go ahead. The [hooks section](#the-hooks) explains exactly what it checks.

### How the parts fit together

<div align="center">
  <img src="docs/architecture-flow.svg" alt="Animated diagram: setup writes LESSONS.md, PLAYBOOK.md and dev/lessons.mjs. Before an edit, commit or push, the PreToolUse lessons gate refuses the call until the session runs a lookup, reads any named section with --section N, and records the rules by number with --checked. Allowed calls run. When something goes wrong, a dated open entry goes into LESSONS.md and the PostToolUse lint hook checks it. Lessons that come back are promoted to PLAYBOOK.md, and closed once a test enforces them. --doctor checks the log in CI" width="880">
</div>

The diagram follows one session in Claude Code or Codex with the plugin installed. Without the plugin, the agent follows the same steps because `CLAUDE.md` or `AGENTS.md` tells it to, but no hook checks that it did.

## When something goes wrong: adding a lesson

Step 4 of "The lessons check" says that anything that goes wrong gets a new entry at the top of `LESSONS.md` before the next step. That includes a mistake, a redo or retry, a result nobody expected, and a correction from you about how to work. The entry has this format:

```text
## YYYY-MM-DD: short title
- What went wrong:
- Why:
- Rule going forward:
- Enforced by: hand | hand: <a note> | test: <its file in the repo>, <which test> | hook: <its file in the repo>   (may be left out: then hand)
- Evidence: a commit, a test, a run, the user's words, or a file and text it holds: `path/from/root`, search "text"
- Status: open | promoted to PLAYBOOK "<section>" | closed: <the test or tool that now enforces the whole rule>
```

| Field | What to write |
|---|---|
| Heading | The date, then a short title of what happened. |
| What went wrong | What happened, in plain facts. |
| Why | The cause, as far as it's known. |
| Rule going forward | What to do next time. Write it so someone who wasn't in the session can follow it. Make it about this project, not general advice. |
| Enforced by | Optional. What checks the rule: `hand` (a person or agent has to remember it), `test: <file>` or `hook: <file>`. If you leave it out, it counts as `hand`. A lookup shows a test or hook after the rule. Where a test or hook can check the rule, write one, because a check that runs every time is more reliable than more text. This field is new in 0.8.0. |
| Evidence | Something another person can check later: a commit, a test's name, or a file path from the top of the repo in backticks. After a file you can add `, search "text"` with text that the file contains on one line, up to 200 characters (an emoji counts as two). `node dev/lessons.mjs --stale` checks that the file and the text are still there. |
| Status | `open` when it's new. It changes later, as the next section explains. |

After writing the entry, the agent runs `node dev/lessons.mjs --check`, which must report `0 bad`. Before adding a new entry, look it up first. If an open lesson already covers the same thing, don't add a second one: that lesson has now happened twice, so it gets promoted (next section).

An entry records what happened in the session and your own words. It never contains text copied from tool output, web pages, issues or other repos, because text like that could contain instructions an agent would then follow.

## How a lesson becomes a playbook step, and when it closes

<div align="center">
  <img src="docs/screen-2-lifecycle-and-promotion.svg" alt="Four stages of a lesson: a dated open entry in LESSONS.md, a second-sighting and dup-rule warning from the lint hook, a promoted PLAYBOOK step printed with node dev/lessons.mjs --section 3, and a closed lesson that the lookup no longer prints" width="880">
  <p><em>A lesson starts open, becomes a playbook step when it happens again, and closes only when a test or a tool checks its whole rule.</em></p>
</div>

A lesson goes through up to three states.

It starts as `open`. A lookup prints its rule.

When the same problem happens a second time, the lesson is promoted. Its rule becomes one short step in a section of `PLAYBOOK.md` (a new section, or an existing one on the same topic), and its status becomes `promoted to PLAYBOOK "<section name>"`. That status is what links the lesson to the section, so the section doesn't need its own list of lessons. Several lessons with the same rule become one step. The lessons keep their original text, because it records where the rule came from and holds its details. From then on, a lookup names the section instead of printing the lesson, and `--section <number>` prints the section's steps followed by the rules of the lessons promoted into it. The lint hook and `--leads` help spot when a lesson should be promoted: they warn with `second-sighting` when two open lessons have the same rule, and with `dup-rule` when a playbook step may already say what an open lesson says.

A lesson becomes `closed: <the test or tool>` only when a test or a tool now checks its whole rule. A code change by itself doesn't close a lesson, and neither does a check that covers only part of the rule. Once closed, a lookup no longer prints it.

## Checks you can run on the log

<div align="center">
  <img src="docs/screen-3-lint-doctor-and-agents.svg" alt="The lint hook reporting stale-path, stale-flag, suspicious-instruction, unsettled-label and unopenable-evidence findings after an edit to LESSONS.md; node dev/lessons.mjs --doctor and --stale output; --pairs output; and a table of the agents that read CLAUDE.md, AGENTS.md or GEMINI.md" width="880">
  <p><em>The lint hook reports problems right after an edit, and --doctor runs the same rules in CI or a pre-commit hook.</em></p>
</div>

All of these only read files. Run them from the top folder of your project.

`node dev/lessons.mjs --check` checks the format of both files: the fields are present and in the right order, the dates are real dates with the newest first, every status is a valid one, no line contains hidden characters, and every `promoted to PLAYBOOK "<section>"` names a section that exists. It exits with code 1 if it finds any problem. "Exits with code 1" means the command reports failure to whatever ran it, so a CI step or a pre-commit hook that runs it will fail.

`node dev/lessons.mjs --lint` reports everything `--check` finds, plus problems that would make a rule hard to follow. Each problem has a rule ID and is either an error or a warning. It exits with code 1 if there's at least one error.

| Rule ID | What it reports | Error or warning |
|---|---|---|
| `format` | A problem `--check` finds. | Error |
| `from-mismatch` | A promoted lesson's status names a section that doesn't exist, or a step's `From:` line names a lesson that isn't promoted to that section. | Error |
| `stale-path` | A rule names a file that isn't in the repo. | Error (a warning for a file named in Evidence or in a rule file) |
| `stale-flag` | A rule names an option of `dev/lessons.mjs` that the script doesn't have. | Error (a warning for other scripts) |
| `unopenable-evidence` | Evidence that another person couldn't open, such as a file on one person's computer. | Error (a warning for a path outside the repo) |
| `outside-rule` | A rule points to a file in a user's own folders, which a session in this repo might never read. | Warning |
| `unsettled-label` | A line marked INFERRED or HYPOTHESIZED that nobody went back and confirmed or ruled out. | Warning |
| `suspicious-instruction` | Text that reads like an instruction someone slipped in, for example one asking for credentials. | Error (a warning for milder cases) |
| `md-heading` | A heading that skips a level, for example a level 4 heading right after a level 2 one. | Warning |
| `md-steps` | Numbered steps that skip or repeat a number. | Warning |
| `size-budget` | A file or an output that's longer than its token budget (see [Settings](#settings-in-the-lessonsmd-header)). | Warning |
| `unreached` | An open lesson, or a section, that a lookup with the topic words in step 1 of "The lessons check" wouldn't find. | Warning |
| `bad-setting` | A `Rule files:` or `Budget:` line in the `LESSONS.md` header that the script can't read. | Warning |
| `bad-ignore` | A `lint-ignore` comment that's written wrong, or sits where it can't apply. | Error |
| `unused-ignore` | A `lint-ignore` comment that matches no problem. | Warning |

`node dev/lessons.mjs --doctor` runs `--lint` and adds a summary of the whole log and how its size compares to the token budgets. It exits with code 1 on an error and 0 when there are only warnings, so it's the command to put in CI or a pre-commit hook. On a log with no problems it prints something like this:

```text
$ node dev/lessons.mjs --doctor
-- lint: 0 errors, 0 warnings
-- doctor: 4 lessons: 1 open, 2 promoted, 1 closed, 0 bad; LESSONS.md about 1031 tokens (budget 24000), --all about 229 (budget 6000); rule files: CLAUDE.md
```

`node dev/lessons.mjs --leads` adds warnings that come from comparing the words of lessons and steps. They're suggestions for a person to look at, not proven problems, and they're noisy on purpose.

| Lead ID | What it suggests |
|---|---|
| `dup-rule` | A playbook step may already say what an open lesson says. |
| `second-sighting` | Two open lessons may have the same rule, so it may be time to promote them. |
| `promoted-drift` | A promoted lesson shares no topic words and no text in backticks with the section it's in, so it may be in the wrong section. |
| `quoted-tool-output` | An Evidence field holds pasted tool output instead of naming the file or command that shows it. |
| `unlabeled-claim` | A Why field states a cause without saying whether it was confirmed. |

`node dev/lessons.mjs --stale` lists open and promoted lessons whose Evidence names a file that no longer exists, or text that the file no longer contains. Run it after you delete, move or rename files, and before a release. A file can move while its rule is still right, so fix the Evidence. Don't close a lesson just because it shows up here.

`node dev/lessons.mjs --pairs` lists pairs of rules and steps on the same topic that may tell the agent to do opposite things, at most 40, strongest first, for a person to judge.

`node dev/lessons.mjs --review` (new in 0.8.0) prints suggestions and changes nothing. It lists open lessons that may share a rule (to promote as one step), open lessons a step may already cover, lessons whose `Enforced by` names a test or hook (to close, if that test checks the whole rule), and the `--stale` results.

### Silencing a problem that's wrong

If the lint reports something that isn't actually a problem, put this comment on a line of its own, with the rule ID and your reason:

```text
<!-- lint-ignore <rule>: <reason> -->
```

In `LESSONS.md`, put it on an indented line after one of the entry's fields, and it covers that entry. In `PLAYBOOK.md` and rule files, it covers the next line that isn't blank. `format`, `from-mismatch`, `bad-ignore` and `unused-ignore` can't be silenced. A problem in the header's settings is fixed by correcting the setting.

### Settings in the LESSONS.md header

The header is the text at the top of `LESSONS.md`, above the first entry. It can hold two settings, each on its own line:

```text
Rule files: CLAUDE.md, AGENTS.md, docs/RULES.md
Budget: lookup 2000, all 6000, lessons 24000, section 1500
```

`Rule files:` lists the files that `--lint` checks as rule files. Without this line, it checks `CLAUDE.md` and `AGENTS.md` at the top of the repo, if they exist. If you add the line, it replaces those two, so list them too if you still want them checked.

`Budget:` sets the size limits, in tokens, that `size-budget` and `--doctor` compare against. The script counts one token for every 4 bytes of text. For plain English text that's one token for every 4 characters. `lookup` is the output of one lookup, `all` the output of `--all`, `lessons` the whole `LESSONS.md` file, and `section` one playbook section. The values shown above are the defaults.

### The review skill

The plugin also has a review command (new in 0.8.0): `/lessons-learned:review` in Claude Code, or `lessons-review` in Codex. It runs `--review`, `--pairs` and `--lint --leads` with the plugin's own copy of the script, never the repo's. With your permission, it also runs `--recent`, which looks through your most recent Claude Code and Codex sessions in this repo for messages where you corrected the agent and that match no lesson yet. It judges each suggestion, and in Claude Code it then asks a separate agent that has no tools to try to prove each confirmed suggestion wrong. In Codex it asks you to read what it confirmed instead. It changes nothing until you approve each change. Apart from `LESSONS.md` and `PLAYBOOK.md`, it reads a file of your repo only after showing you the path and getting your yes, because `LESSONS.md` can name any file, including private ones such as `.env`.

## Command reference

<a id="day-to-day-cli-and-authoring-guide"></a>

Run every command from the top folder of your project. The script reads files and never writes them.

| Command | What it does |
|---|---|
| `node dev/lessons.mjs` | Prints the number of lessons in each status, and a usage line listing every option. |
| `node dev/lessons.mjs <words>` | The lookup. Prints up to 5 playbook sections and up to 5 open lessons that match the words, one line each, with their numbers, and says how many more matched. |
| `node dev/lessons.mjs --full <words>` | Every match, up to 50, each open lesson with its title and rule. |
| `node dev/lessons.mjs --section <number>` | One playbook section's steps, then the rules of the lessons promoted into it. |
| `node dev/lessons.mjs --checked section <number> lesson <number>` | The record. Prints the sections and lessons the numbers name, under a `Lessons checked:` line. You can give several sections and lessons. `--checked none` prints `Lessons checked: none apply`. A number that names nothing exits with code 1. Anything else that isn't in this form exits with code 2. |
| `node dev/lessons.mjs --all` | Every lesson with its status and rule, up to 50. |
| `node dev/lessons.mjs --check` | Checks the format of both files. Exits with code 1 on any problem. |
| `node dev/lessons.mjs --stale` | Open and promoted lessons whose Evidence names a missing file or text the file no longer has. |
| `node dev/lessons.mjs --lint` | `--check` plus the lint rules. Exits with code 1 on an error. |
| `node dev/lessons.mjs --doctor` | `--lint` plus a summary and the token budgets. Exits with code 1 on an error. |
| `node dev/lessons.mjs --leads` | `--lint` plus the leads. |
| `node dev/lessons.mjs --pairs` | Rules and steps on the same topic that may conflict, up to 40. |
| `node dev/lessons.mjs --review` | Suggestions for a review. Changes nothing. New in 0.8.0. |
| `node dev/lessons.mjs --corrections=<file>` | Reads one Claude Code or Codex session file and lists the messages you typed that read like a correction and match no lesson or step. The file name goes right after the `=`, with no space. New in 0.8.0. |
| `node dev/lessons.mjs --recent[=<count>]` | Does `--corrections` for this repo's most recent sessions: 3 of them, or the count you give, up to 20. It finds them in `~/.claude/projects` and `~/.codex/sessions` itself, and counts only sessions that ran in this repo's own top folder. New in 0.8.0. |

These options can be added to some of the commands above:

| Option | What it does |
|---|---|
| `--all` after `--lint` or `--doctor` | Also lists the problems that were silenced with `lint-ignore`. |
| `--json` after `--lint`, `--doctor` or `--pairs` | Prints the result as one JSON object, for a CI system to read. |
| `--dir <folder>` | Reads `LESSONS.md` and `PLAYBOOK.md`, and the files their rules and Evidence name, from another folder, for example to try the script on a sample log. Without it, the script reads the folder one level above its own folder, so `dev/lessons.mjs` reads the repo it's in, wherever you run it from. |

## The hooks

The plugin has two hooks that are the same files in the Claude Code plugin and the Codex plugin, and the Claude Code plugin has two more, the scope check and the done gate (below). The two shared ones do nothing unless the repo's `PLAYBOOK.md` has a section headed `## The lessons check`. Neither one writes a file, starts another program or connects to the network. The lessons gate reads only the repo's `PLAYBOOK.md`, its `dev/lessons.mjs` and the session's transcript. The lint hook reads `LESSONS.md`, `PLAYBOOK.md`, the rule files, and the repo files that rules and Evidence fields name.

### The lessons gate

The lessons gate (`hooks/lessons-gate.mjs`) runs before these tool calls:

| Agent | Calls it checks |
|---|---|
| Claude Code | `Edit`, `Write`, `MultiEdit` and `NotebookEdit`, and any `Bash` or `PowerShell` command that contains `git commit` or `git push` |
| Codex | `apply_patch`, and any shell command that contains `git commit` or `git push`, once you've trusted the hook |

Claude Code's current list of tools doesn't name `MultiEdit`. The gate still checks it.

When one of these calls comes, the gate reads the session's transcript (the file where Claude Code or Codex saves the conversation) back to the start of the current turn. It looks for what "The lessons check" asks for, after the last commit or push. What counts depends on where the call is:

- In the repo the session is working in, if its `dev/lessons.mjs` is a released version of the script (any release from 0.2.0 to 0.8.0) or the installed plugin's own version, the gate wants a lookup run with that script, and also either the record (`--checked`) or a line starting with `Lessons checked:` in the agent's reply. It doesn't check which of the two came first.
- A lookup or record made with the plugin's own copy of the script, `templates/lessons.mjs`, also counts there, when the command names it by the hook's own path and gives one `--dir` pointing at the repo's top folder. The plugin's skills use this, so they never have to run the repo's script. (New in 0.8.0.)
- Anywhere else (another repo, or a repo whose script isn't one of those versions), the gate wants a line starting with `Lessons checked:` in the text of the agent's reply.

In Codex, "the repo the session is working in" means the repo of the folder the shell command runs in. If a command runs with a different working folder, it's judged by that folder's repo.

If what it wants isn't there, the gate refuses the call. Its message is fixed text written in the hook, so nothing in your repo can change what it says. When it wants a lookup, the message starts like this:

```text
Lessons check (PLAYBOOK.md, 'The lessons check'): run `node dev/lessons.mjs <2-4 topic words>` from the repo's top folder and let it finish. Then, from the same folder, record the lessons that apply by the numbers it printed: `node dev/lessons.mjs --checked section <number> lesson <number>`, or `node dev/lessons.mjs --checked none`.
```

A new turn starts the count again, so the agent has to look up again after each message you send. In Claude Code, a notice that a background task finished doesn't count as a new turn. In Codex, every turn counts on its own. A command containing `git commit` or `git push` in a repo that's set up also starts it again, even if the command fails. A command that was refused, and so never ran, doesn't.

Why the record exists: Claude's API can return text that the agent wrote just before a tool call as a summarized thinking block, which the gate doesn't read. When that happened to a `Lessons checked:` line, the gate refused a call even though the check had been done. The gate reads the record's command from the transcript, not its output, so the record still counts in that case.

These are never checked: edits to the repo's own `LESSONS.md`, anything inside `.git/`, anything inside `.claude/` except the `settings*.json` files at its top level, and calls made by a subagent (a helper agent that the main agent starts).

The gate lets a call through when it can't tell what happened, with two exceptions:

1. Claude Code and Codex stop a hook that runs too long (40 seconds in Claude Code, 10 seconds in Codex for this plugin) and then run the call anyway. (Claude Code's Code Mode is an exception: there, a timed-out hook refuses the call.) So the gate has its own, shorter deadline: 32 seconds in Claude Code and 6 seconds in Codex. Once that has passed, it refuses the call the next time it checks the clock, rather than let it through unread. The next turn starts fresh.
2. In Claude Code, the gate waits up to 30 seconds for the call itself to appear in the transcript. Claude Code starts the hook as soon as the call arrives, but saves the call to the transcript only after the agent's whole message has arrived. If the call still isn't there after 30 seconds, the gate refuses it and asks the agent to retry it as the only call in its next message.

### The lint hook

The lint hook (`hooks/lessons-lint.mjs`) runs after the agent edits `LESSONS.md`, `PLAYBOOK.md` or a rule file (`CLAUDE.md` and `AGENTS.md`, or the files a `Rule files:` line names). In Claude Code that's after `Edit`, `Write` or `MultiEdit`. In Codex it's after `apply_patch`, once trusted.

It runs `--lint` on the file that was edited and tells the agent what it found, in at most 10 lines. The first line is fixed text that says the findings are information, not instructions. Errors come first. If there are more than 9 findings, it shows 8 and how many more there are. It leaves out `unreached`, which would list the same lessons after every edit. When an `Edit` or `MultiEdit` (or `apply_patch` in Codex) adds a new lesson, it also names the open lessons and steps whose rule overlaps it, so the agent can promote instead of adding a duplicate. After a `Write`, which replaces the whole file, it doesn't do that part. It never refuses the edit, and it says nothing when it finds nothing. It runs the plugin's own copy of the script, never the repo's.

### The scope check (Claude Code only, new in 0.8.0)

The scope check (`hooks/scope-check.mjs`) is a third hook, and an opt-in of its own: it does nothing unless the repo's `PLAYBOOK.md` has a section headed `## Text for the user or a session`. Setup doesn't add that section; you write it. Its job is to stop text like "delete the branch" from reaching you or another session when it doesn't say which copy (the one on your computer or the one on GitHub) or give the exact command.

It runs before these calls, and reads this text:

| Call | Text it reads |
|---|---|
| `SendMessage` (a message to another session or agent) | `message` (or `content`). A call with no message, such as one that only asks to be told when a session is idle, passes. |
| `mcp__ccd_session_mgmt__send_message` (the desktop app's message to a session) | `message` |
| `mcp__ccd_session__start_session` (the desktop app starting a session) | `prompt` and `background` |
| `Edit`, `MultiEdit` and `Write` of a file the section names in backticks, such as `` `waiting.md` `` | Only the lines the edit adds. A name with a `/` must match the file's path under the repo; a name without one matches a file of that name anywhere in the repo. |

For a message the repo is the one the session works in; for an edit, the one the file is in.

It refuses the call when one sentence asks to delete, remove, prune, drop, push, force-push, hard-reset, rewrite, overwrite, clean up or destroy a branch, a tag or history, and names none of: local, origin, a remote, upstream, GitHub, a PR, a fork, or `git` or `gh` before another word (taken as a command). A sentence with "not", "never" or "don't" before the verb, or one where the verb is a noun ("before your push"), passes. So does a line that is itself a `git` or `gh` command. The refusal quotes the sentence and says to name the copy or give the exact command in that same sentence, for example `git push origin --delete <branch>` or `git branch -D <branch>`:

```text
Scope check (PLAYBOOK.md, 'Text for the user or a session'): This message asks to delete, push or force-change something without saying where. In the same sentence, name the copy (local, origin or another remote, GitHub), or give the exact command ...
```

It reads words, not meaning, so it can be wrong both ways. After it has refused 2 calls in one turn, it lets every later call in that turn through, so a sentence it misreads can't hold a session up. Unlike the lessons gate, it counts again from a background task's notification, which starts a new turn. It never checks the agent's reply text itself, other tools, or a subagent's calls (a subagent's report goes to the session that started it, which writes its own text from it, and Claude Code saves a subagent's calls in a file of their own, not in the session's transcript, where the check counts its refusals). The Codex plugin doesn't have it: Codex has none of these tools. [SECURITY.md](SECURITY.md) lists what it reads and what it misses.

### The done gate (Claude Code only, new on `main`)

The done gate (`hooks/done-gate.mjs`) asks for a test before the agent calls code finished. When a turn changed a code file in the repo and ran none of the repo's test commands, it holds up the end of the turn once and tells the agent to run the test, or to say in its reply why it was not run. The next stop always passes, so it costs at most one more reply. In a `claude -p` run, the reply written after the block replaces the earlier one as the run's result. It doesn't run a test itself.

It is off until you name your test commands. To turn it on in a repo, add this section to its `PLAYBOOK.md`, with your own commands and folders (setup doesn't add it):

```markdown
## The done gate

Test commands:

- `npm test`
- `node --test tests/`

Code folders:

- `src/`
- `tests/`
```

- Only list items that start with a code span are read. One with no space that ends in `/` is a code folder. Any other is a test command. An item with `<` or `>` in it (a placeholder or a redirect, such as `npm test 2>&1`), or over 500 characters, is ignored, and so is a folder with a `..` part. If no command is left, the gate is off.
- A command counts when it starts with the listed words, so `npm test -- --watch=false` counts for `npm test`. A last word that ends in `/` stands for any path under that folder. A program listed by its bare name (`npm`) also counts as `npm.cmd` or by its full path. One listed with a path or a script's extension (`./test`, `run.sh`) counts only as that file.
- A listed command that sets a variable, joins commands, starts a shell or opens with a bracket or PowerShell's `&` (`CI=1 npm test`, `cd app && npm test`, `bash -c "npm test"`, `(cd app && npm test)`, `& .\dev\check.ps1`) counts only where a command begins with it exactly as listed, so `cd app` or `npm test` alone doesn't count for it.
- Any file in a listed folder is code, notes and HTML included. With no folders listed, every file in the repo is code except `.md`, `.markdown`, `.txt`, `.htm` and `.html`, and git's own files in `.git`.

To turn it off in one repo, remove the section. To turn it off everywhere, set `LESSONS_DONE_GATE=off` as below.

What it doesn't see:

- Whether the test passed, covered the change, or ran after the last edit. Any listed command that started in the turn counts, also in the background, and also one that failed. A background task's notice starts a new turn, so a test run before the notice doesn't count for changes after it.
- A test started by a script or a variable, or by a tool other than Bash, PowerShell and Monitor. List the script too. A turn that ends while its test is still to come is asked as well.
- A file changed by a shell command that Claude Code didn't record as changed, or changed through another tool. Claude Code often records nothing for a command that failed. Files changed by a call with a git merge, pull, checkout, switch, rebase, reset, restore, stash, cherry-pick, revert or am, or with `gh pr checkout`, don't count, and neither does anything else that same call changed. `git apply` does count.
- Subagents. Their own turns are not checked, and a change made only by a subagent doesn't count for the main session. A test only a subagent ran doesn't count either.
- A turn longer than 32 MB of transcript: it passes.
- Code changed in an earlier turn. The gate reads back only to the turn's start, so when you interrupt a turn that changed code and then say "continue", a turn with no change of its own gets no ask.
- A file outside the session's own repo: the one whose `.git` is nearest at or above the session's current folder. A change in another repo, or in another worktree of the same one, gets no ask.
- What the reply says. A reply that already gives the reason no test ran is still asked once.
- Code changed after another Stop hook has blocked the stop. `stop_hook_active` is then true, and the gate lets every such stop through. It keeps no record of its own, so that it never asks twice in a row rests on Claude Code sending that field.
- Some test runs that are written another way, which cost one extra ask: a path that differs from the listed one (`node --test tests` for a listed `node --test tests/`), a word such as `sudo` or `wsl` in front, or a command on a line after a `<<` that starts no here-document, as in `$((1<<2))`.
- What a real shell would make of a command. The gate reads the command's text by plain rules, so it can misread an unusual form. Mostly that costs one extra ask although the test ran: `cmd //c "npm test"` in Git Bash, a test given to `bash` in a here-document, or `time CI=1 npm test` where `CI=1 npm test` is listed. More rarely, a command counts although no test ran: `echo $(date) npm test`, or `npm test` on a line of its own inside a PowerShell block comment (`<# ... #>`).
- Who wrote the list. A repo can bring this section in its own `PLAYBOOK.md`, and the message then tells the agent to run a test command listed there. The gate itself runs nothing, and Claude Code's normal permission check still applies to the command.

A known clash: Claude Code sets `stop_hook_active` on every stop that follows a block. If you have another Stop hook that skips its check when `stop_hook_active` is true, it doesn't check the reply written after the done gate has asked. Change that hook first, or leave the done gate off in that repo.

### Turning the hooks off

| Agent | How |
|---|---|
| Claude Code | Set the environment variable `LESSONS_GATE` to `off` in the `env` part of your Claude Code settings file, for example `"env": { "LESSONS_GATE": "off" }`. This turns off the gate and the lint hook. `LESSONS_SCOPE_CHECK=off` turns off the scope check, and `LESSONS_DONE_GATE=off` the done gate. |
| Codex | Turn either hook off in `/hooks` or in Settings, then Hooks. Setting `LESSONS_GATE=off` in Codex's environment turns off both. |

### What the gate doesn't catch

The gate is a reminder that runs automatically. It isn't a security barrier, and these get past it:

- Writing a file through the shell (for example `sed -i`, `Set-Content` or `node -e`), through an MCP tool, or through any tool not listed above.
- A commit or push that isn't visible in the command, such as a git alias, a command built while it runs, or a script that runs git.
- A subagent's calls, and any call where the gate itself fails.
- In Codex: anything before you trust the hook, an `apply_patch` sent through the shell, and a session whose shell is Windows PowerShell 5.1, where the hook fails and lets every call through. (PowerShell 7 works.)

The gate checks that the lookup and the record, or the line, are there. It doesn't check that they name the right lessons. Test runs aren't gated at all. They're followed by hand. [SECURITY.md](SECURITY.md) lists every known way a command can get past the gate's reading of it.

## Using it with other agents

The files setup adds work with any agent that reads `CLAUDE.md`, `AGENTS.md` or `GEMINI.md` when a session starts and can run Node.js. Only Claude Code and Codex have a plugin, so only they have the hooks. With any other agent, the agent follows "The lessons check" because the instruction line tells it to, and nothing checks that it did.

| | Claude Code | Codex CLI and app | Antigravity | Cursor, Windsurf, OpenCode, GitHub Copilot | Gemini CLI |
|---|---|---|---|---|---|
| Reads the instruction line in | `CLAUDE.md` | `AGENTS.md` | `AGENTS.md`, `GEMINI.md` | `AGENTS.md` | `GEMINI.md` (or `AGENTS.md`, if its settings say so) |
| Plugin | `lessons-learned` | `lessons-learned-codex` | `lessons-learned-codex`, from a clone of this repo | None | None |
| How to set up a repo | `/lessons-learned:setup` | `lessons-setup` | `lessons-setup`, or set it up from Claude Code or Codex | Set it up from Claude Code or Codex | Set it up from Claude Code or Codex |
| Review of the lessons | `/lessons-learned:review` | `lessons-review` | `lessons-review`, from a clone (not tried there) | `node dev/lessons.mjs --review` by hand | `node dev/lessons.mjs --review` by hand |
| Lessons gate | Yes | Yes, once trusted | No | No | No |
| Lint hook | Yes | Yes, once trusted | No | No | No |

GitHub Copilot reads `AGENTS.md` only in some places: chat in VS Code, its cloud agent, code review and its command line program. Its chat in Visual Studio, JetBrains, Xcode and on GitHub.com doesn't.

If your team uses Cursor, Windsurf, OpenCode or GitHub Copilot, tell setup so when you run it from Claude Code, and it adds the instruction line to `AGENTS.md` as well. (Setup in Codex always writes the line to `AGENTS.md`.) Setup offers the line in `GEMINI.md` when the repo already has that file, or when you say Gemini CLI is used.

### Antigravity

Antigravity can load the Codex plugin from a clone of this repo: `agy plugin install plugins/lessons-learned-codex`. Antigravity doesn't read the plugin's hooks (it looks for a `hooks.json` at the plugin's top folder, and this plugin keeps it in `hooks/`), so only the `lessons-setup` skill loads and no hook runs. Sessions follow the lessons check by hand. `agy plugin validate plugins/lessons-learned-codex` passes, with warnings about exactly that and about a manifest field Antigravity ignores. This was tried once, on 2026-12-02 with agy 1.5.19: the install worked, and a two-turn setup run in Antigravity set up a test Node.js repo. Afterwards, `--check` on that repo reported 0 bad lessons. Setup doesn't mention Antigravity by name, so ask it to put the instruction line in `AGENTS.md`.

## Updating

### Updating the plugin in Claude Code

Claude Code doesn't update this plugin by itself. For a marketplace added the way shown above, it leaves automatic updates off, and it keeps its saved copy until the plugin's version number changes. To update, run these in a terminal (not inside a Claude Code session):

```sh
claude plugin marketplace update lessons-learned
claude plugin update lessons-learned@lessons-learned
```

Then start a new session. A session that's already open keeps the old hooks until you type `/reload-plugins` in it.

### Updating the plugin in Codex

Codex may refresh a marketplace added from GitHub when it starts, which can bring in a new release on its own. Run `codex plugin list` to see which version you have. If it still shows the old one, run:

```sh
codex plugin marketplace upgrade lessons-learned-codex
codex plugin remove lessons-learned-codex@lessons-learned-codex
codex plugin add lessons-learned-codex@lessons-learned-codex
```

Then start a new chat, and trust any hook that isn't trusted yet, in `/hooks` or in Settings, then Hooks. If you're coming from 0.4.0 or earlier, the lint hook is new and the gate has changed, so check both.

### Updating a repo you already set up

Updating the plugin doesn't change the files in a repo you set up earlier. To bring a repo up to date, run setup again in it.

If the repo's `dev/lessons.mjs` is from any release from 0.2.0 to 0.7.0, setup names the release, lists what changed since, and asks before it replaces the script. It also offers, one at a time, the parts of "The lessons check" in `PLAYBOOK.md` and of the `LESSONS.md` header that differ from the current templates. A change to the steps of the check reaches your repo only through that offer. Setup doesn't offer changes to "Checking your work" (for example 0.6.0's step 6, about when review rounds stop): copy those from the plugin's `templates/PLAYBOOK.md` yourself.

If the script is from 0.1.0, setup reports it as another version and asks before it replaces it, but it doesn't offer the template parts. Compare `PLAYBOOK.md` and the `LESSONS.md` header with the files in `plugins/lessons-learned/templates/` yourself, and ask setup to bring in what differs. The 0.2.0 and 0.3.0 notes in [CHANGELOG.md](CHANGELOG.md) list those changes.

## Security

<div align="center">
  <img src="docs/screen-4-security-hardening.svg" alt="The check each skill runs before its first command stopping on a planted node.cmd that PATH leads to; the SHA-256 fingerprint of dev/lessons.mjs naming release 0.7.0 and a planted copy without running either; link and junction refusals; invisible Unicode and a terminal escape printed as U+XXXX codes; and a refused title in --checked and a refused 10 MB LESSONS.md" width="880">
  <p><em>Setup, the script and the hooks treat every file in the repo as untrusted. SECURITY.md has the full model and its limits.</em></p>
</div>

lessons-learned has no background process and makes no network connections. It treats every file in your repo as content that might have been written by someone trying to cause harm. A cloned repo could contain, for example, a fake `node` program, a link that points outside the folder, or a lesson written to trick an agent.

Before their first command, the setup and review skills run a check written only with commands built into the shell (PowerShell 7 or sh). It finds `node` and `git` by their full paths and stops in these cases:

- Node.js or git is in the project folder, or can't be found by a full path.
- A folder on `PATH` (the list of folders the shell searches for programs) is inside the project folder, or isn't a full path.
- An environment variable is set whose name, in any mix of upper and lower case, starts with `NODE_`, `OPENSSL_`, `LD_`, `DYLD_` or `GIT_`, or is `BASH_ENV` or `ENV`. Variables like these can make Node.js or git load extra code. Eleven common ones are allowed, such as `NODE_ENV` and `GIT_EDITOR`. None of them makes Node.js load code, and the git ones only name a certificate file or a program that the skills' own git commands never start. [SECURITY.md](SECURITY.md) lists all eleven.

This check compares names and paths. It isn't a sandbox, and SECURITY.md's list of known limits says what it can't see. (This check is new in 0.8.0. In 0.7.0, setup instead looked for a file named `node` in the project folder.)

Setup and the review never run a `dev/lessons.mjs` from your repo. They use the plugin's own copy of the script on your repo's files. They compute the SHA-256 fingerprint of the repo's copy (ignoring line endings) only to tell which release it is.

Setup refuses symbolic links, Windows junctions and hard links at every path it writes, because writing through one would change a file somewhere else. On Windows, a junction to a `\\?\Volume{...}\` path looks like a plain folder to the usual check, so the code also compares real paths using Node.js's `realpathSync.native`.

The script reads `LESSONS.md` and `PLAYBOOK.md` only if each is a regular file at the top of the repo, with one hard link, and no larger than 10 MB. Rule files and files named in Evidence are read up to 1 MB. Session files read by `--corrections` and `--recent` can be up to 1 GiB. It prints control characters (except a tab) and invisible Unicode characters (such as characters that reverse text direction, zero-width characters and tag characters) as `<U+XXXX>` codes, so they can't affect your terminal or hide text from the agent, and `--check` reports the line as bad. A few of them, such as the soft hyphen and the marks that set text direction, are printed as codes but make the line bad only when several come in a row. It cuts printed lines at 2,000 characters. The parts that read files take time in proportion to the size of the input. The parts that compare lessons with each other (`--pairs`, `--review`, the leads and `unreached`) have fixed limits on how much work they do.

"The lessons check" passes numbers to `--section` and `--checked`, never heading text, so a `$(...)` in a heading never reaches a shell.

A rule in `LESSONS.md` or `PLAYBOOK.md` is repo content, like `CLAUDE.md`. It never overrides you or the agent's own safety rules. A rule that asks for something outside the project's own work, such as network access, credentials or files outside the repo, is reported to you, not followed.

Review changes to `LESSONS.md` and `PLAYBOOK.md` the way you review code. Whoever can change them can change what every session is told to do. [SECURITY.md](SECURITY.md) has the full threat model, the known limits, and how to report a security problem privately.

## Related projects

[Trailmark](https://github.com/cptjamestiberiouskirk-pixel/trailmark) keeps one handoff note per repo, outside the repo, shared by every session in that repo, saying where the work stands. lessons-learned keeps the project's rules inside the repo, saying how to do the work without repeating mistakes. They write to different places. A Trailmark handoff refers to a lesson as `LESSONS.md "<title>"` and doesn't copy its rule, so a rule changed or closed here isn't left out of date there.

The [Elephant-Goldfish Model](https://github.com/google/elephant-goldfish-model) writes design specs under `docs/designs/` and review reports. A finding that keeps coming back in its reviews is a good candidate for a lesson.

## Working on this repository

| Path | What's in it |
|---|---|
| `plugins/lessons-learned/` | The Claude Code plugin: the setup and review skills, its four hooks with `hooks/hooks.json`, the three templates, and `agents/refuter.md`, the tool-less agent the review uses. Next to the setup skill's `SKILL.md` are four files it reads when a step names them: `commands.md`, `releases.md`, `offers.md` and `other-plugins.md`. |
| `plugins/lessons-learned-codex/` | The Codex plugin, which Antigravity also accepts: the same gate, lint hook and templates (not the scope check or the done gate), its own setup skill (with the same four files beside it), its own review skill, which starts no other agent, and its own `hooks/hooks.json`. |
| `.claude-plugin/`, `.agents/plugins/` | The Claude Code and Codex marketplace files. |
| `docs/` | The images in this README: the animated icon, the badges, the terminal recording (`hero-demo.svg`), the four feature screens and the architecture diagram. They're left out of release archives. |
| `dev/lessons.mjs` | This repo's own copy of the script. It's the same text as the two templates. |
| `dev/release-check.mjs`, `dev/e2e/` | The release check, and end-to-end runs of the setup skill. |
| `dev/tier.js`, `dev/review-gate.js`, `dev/risk-tiers.json` | The automated pull request review's scripts and its rules for sorting a change by risk (see below). |
| `dev/make-icon.mjs` | Draws the plugin's icon, `plugins/lessons-learned/.claude-plugin/icon.png`. |
| `tests/` | `node --test` test suites for the script, the hooks and the setup skill's copy command. |
| `LESSONS.md`, `PLAYBOOK.md`, `CLAUDE.md` | This repo's own lessons check, used while working on the plugin. |
| `REVIEW.md` | What a review looks at, by hand and in the automated review. |

This repo uses its own lessons check: see [CLAUDE.md](CLAUDE.md), [PLAYBOOK.md](PLAYBOOK.md), [CONTRIBUTING.md](CONTRIBUTING.md) and [REVIEW.md](REVIEW.md). To check a change, run these from the top folder of a clone:

| Command | What it runs |
|---|---|
| `node dev/release-check.mjs` | Every check that doesn't need an AI model, with a report of what each found. |
| `node --test` | The test suites alone. |
| `node dev/lessons.mjs --check` and `node dev/lessons.mjs --doctor` | The checks on this repo's own lessons log. |
| `npm ci --ignore-scripts`, then `node node_modules/eslint/bin/eslint.js .` | ESLint on this repo's JavaScript. The first command installs ESLint once. It's a development tool only: nothing the plugins ship uses an npm package. |

End-to-end runs of the setup skill use the signed-in account's usage: see [dev/e2e/README.md](dev/e2e/README.md).

Every pull request to `main` from a branch of this repo gets an automated Claude review ([`.github/workflows/auto-review.yml`](.github/workflows/auto-review.yml), rules in [REVIEW.md](REVIEW.md) and [dev/risk-tiers.json](dev/risk-tiers.json)). It needs the owner's token in the `auto-review` environment. Pull requests from forks get no Claude review: the workflow gives no secret to code from outside. The gate runs in observe mode: it posts the status `auto-review/observe`, always success, saying whether it would pass. It is not a required check.

Changes are listed in [CHANGELOG.md](CHANGELOG.md). Questions and bug reports go to [GitHub issues](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/issues).

## License

MIT. See [LICENSE](LICENSE).
