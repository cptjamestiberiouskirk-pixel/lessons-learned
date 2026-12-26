# lessons-learned for Codex

lessons-learned-codex adds the lessons check to a repo from Codex. It is the Codex copy of [lessons-learned](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned): the templates and the two hooks are the same files in both copies. The [main README](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned#readme) has the screens and a comparison with the other agents.

Once a repo is set up, the plugin isn't needed to follow the check: the files are in the repo, so Codex and Claude Code sessions both follow them, with or without the plugin. With the plugin installed and its hooks trusted, Codex also checks that the lessons check was done before an edit, commit or push.

## What setup adds to a repo

The `lessons-setup` skill adds:

- **`LESSONS.md`:** a dated log of what went wrong, why, and the rule going forward, with evidence.
- **`PLAYBOOK.md`:** checklists. "The lessons check" comes first, then "Checking your work", a check of your work before a change is called done and when review rounds stop, then the steps built from the log.
- **`dev/lessons.mjs`:** a small script that finds lessons by topic, records the lessons checked, checks the log's format, lists lessons whose evidence may be stale and, with `--lint`, finds rules a session may not be able to follow. It reads and never writes.
- **One line in `AGENTS.md`** that points each chat at the check. Cursor, Windsurf, OpenCode and GitHub Copilot read `AGENTS.md` too, and setup offers the line in `GEMINI.md` for Gemini CLI.

The plugin's second skill, `lessons-review`, runs only when you ask for a review of the lessons. It runs the plugin's own copy of the script on the repo, not the repo's `dev/lessons.mjs`, after a check that finds Node outside the repo: `--review` (groups of open lessons that may share a rule, lessons a step may already say, lessons whose `Enforced by` field names a test or hook, stale evidence) and, only with your yes, `--recent`, which finds this repo's newest sessions itself (turns you typed that read as a correction and match no lesson). It judges each lead, starts no subagent, and changes nothing until you approve.

## Install

You need Node.js 22 or later and the Codex CLI.

```text
codex plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
```

Then install **lessons-learned-codex** from that marketplace: in the ChatGPT desktop app, open the Plugins directory and choose it, or with the CLI run `codex plugin add lessons-learned-codex@lessons-learned-codex`. To confirm it is installed, run `codex plugin list` and look for `lessons-learned-codex ... installed, enabled`. A new chat then has the `lessons-setup` skill.

## Antigravity

`agy plugin validate` (agy 1.5.19) accepts this folder with two warnings: Antigravity doesn't read `hooks/hooks.json`, since it reads a plugin's hooks only from a `hooks.json` at the plugin's root, and it ignores the manifest's `interface` field. So there the `lessons-setup` skill loads and neither hook runs: sessions follow the lessons check by hand. `agy plugin install` takes a plugin folder, such as `plugins/lessons-learned-codex` in a clone of the repo. It was tried once, on 2026-12-02 with agy 1.5.19: the install worked, and a two-turn setup run in Antigravity set up a test Node repo, with every check of the skill's step 5 passing.

## Trust the hooks

Codex runs a plugin's hook only after you trust it, and saves the trust for each hook on its own. The plugin has two: the lessons gate (`hooks/lessons-gate.mjs`) and the lint hook (`hooks/lessons-lint.mjs`).

- **In the Codex CLI,** run `/hooks` in a chat and trust both there.
- **In the desktop app,** open Settings > Hooks and trust them under From Plugins, or select Review hooks in the composer when it shows.

Both save the trust in Codex's `config.toml`, so trusting a hook in one covers the other. After an update, look at both again and trust any that isn't trusted yet: after an update from 0.4.0, the gate has changed and the lint hook is new.

## Set up a repo

In a chat in the repo, ask to set up lessons learned, or name the skill, `lessons-setup`.

1. It checks what the repo already has, including the same idea under other names and an older copy of the script. For a script from an earlier release, it names the release and what changed since, and asks before it replaces it.
2. It changes nothing if everything is in place. Otherwise it shows a plan and waits for your go-ahead before it writes anything.
3. It adds only what's missing, and keeps the files out of what the repo ships.
4. It offers two checks that run `node dev/lessons.mjs --doctor` and fail only on an error: a CI step, and a pre-commit hook in the hook manager the repo uses (or a new `.githooks/pre-commit`, which you turn on yourself). It adds each only if you name it.

## Updating

Codex may refresh a marketplace added from GitHub when it starts, which can bring in a new release by itself. Run `codex plugin list` to see which version you have. If it still shows the old one:

```sh
codex plugin marketplace upgrade lessons-learned-codex
codex plugin remove lessons-learned-codex@lessons-learned-codex
codex plugin add lessons-learned-codex@lessons-learned-codex
```

Then start a new chat and trust each hook that isn't trusted yet. An update leaves the files in a set-up repo as they are: run `lessons-setup` in that repo again to bring it up to date.

## The lessons check in a chat

Before an edit, commit or push, Codex runs a lookup with two to four topic words, then records the lessons that apply by the numbers it printed:

```text
$ node dev/lessons.mjs export test cache
PLAYBOOK "Testing cached state": follow its steps (2 matching lessons), section 3
lesson 4: a test that reads an exported file waits for the writer's close event before it reads.
-- node dev/lessons.mjs --section <number> prints a section's steps and its lessons' rules: give the section's number, never its name
-- record the ones that apply by number, never by name: node dev/lessons.mjs --checked section <number> lesson <number>, or --checked none
-- 3 match; 4 lessons: 1 open, 2 promoted, 1 closed

$ node dev/lessons.mjs --checked section 3 lesson 4
Lessons checked:
  section 3: PLAYBOOK "Testing cached state"
  lesson 4: 2026-11-28 "The export test read the CSV before the writer closed it"
```

A lookup prints the 5 sections with the most matching lessons and the 5 open lessons that match the most words, one line each, and says how many more match. `node dev/lessons.mjs --full <words>` prints every match, at most 50, each open lesson with its title.

For each section the lookup names, it runs `node dev/lessons.mjs --section <number>`, which prints the section's steps and the rules of the lessons promoted into it. It gives numbers, never a title or a section's name, since those are repo text a shell could run. The main README lists [every command of the script](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned#day-to-day-cli-and-authoring-guide).

## The lessons gate

Once trusted, the gate runs before each `apply_patch` call and each shell command. In a repo whose `PLAYBOOK.md` has `## The lessons check`, it denies an `apply_patch` edit, and a shell command that runs `git commit` or `git push`, until Codex has done the check in this turn, after its last commit or push to that repo.

- **In the session's own repo,** where `dev/lessons.mjs` is this release's or an earlier release's (0.2.0 to 0.8.0), it needs a lookup with that script, then either a record made with it (`node dev/lessons.mjs --checked section <number> lesson <number>`, or `--checked none`) or a visible `Lessons checked:` line. In an earlier command, a lookup counts only when that command's result can show that it ran to its end. The sure form is the lookup as its own command. A `cd <folder>` before it, joined by `&&`, `;` or a newline, and `2>&1` after it are fine, and so is an `env` with no variable or option but `-C <folder>`, or a shell started only for it (`bash -c`, `pwsh -c`, `cmd /c`). Next to other commands, each on its own line or joined by `;`, it counts in two cases, both only when the result shows every line the lookup printed: the others print little and stand before or after it (a `cd`, `echo` or `pwd`, in Bash `printf` and `date`, in PowerShell `Write-Output`, `Write-Host`, `Get-Location`, `Get-Date` and `Test-Path`), or it comes last, after commands that leave the shell as it was (`cat`, `git status`), and the call ended without an error. In Codex, the result is what the model was shown, as Codex can cut a command's output for it. A lookup that was piped or redirected, was in a `$(...)`, or had any other command after it doesn't count. Neither does one with a prefix such as `FOO=1`, `time` or `timeout 60`, or with an option that may keep it from running, such as `node --check` or `bash -n`: no option may stand between `node` and the script. Nor does one whose own call ended with an error, or whose result shows that it was cut. One gap: a lookup that was its own command also counts when its lines aren't in the result, as long as the call shows no error and no mark of a cut. A lookup whose output was cut or sent elsewhere may not have been read. In the same command as the commit or push, a lookup before it still counts in any form but behind such an option. A lookup or record made with the plugin's own `templates/lessons.mjs`, named by its real path with one `--dir` at that repo's top folder, counts too: the two skills use that, so they never run the repo's script.
- **Elsewhere,** it needs the visible line.

In Codex, the own repo of a shell command is the one the command runs in, which is not always the one the session started in. Codex gives the hook the folder the command runs in as its `cwd`, so a command run with another `workdir` is judged by the repo of that folder.

Each counts once its command has run: one you decline doesn't. The gate reads the record's command, not its output, so a record counts even where an earlier release's script prints its usage for it. A line counts only in a visible message of the current turn, not in reasoning.

It only reads, and lets the call through when it can't tell. It looks at the clock at points as it reads. Once 6 seconds have passed, it denies the call at its next look at the clock, since Codex runs a call whose hook its 10 second timeout ends; the next turn starts fresh. Until that look its reading goes on.

To turn it off, turn the hook off in the CLI's `/hooks` or the app's Settings > Hooks, or start Codex with `LESSONS_GATE=off` in its environment.

## The lint hook

The second hook runs after an `apply_patch` once you trust it, as the gate does. When the patch changes `LESSONS.md`, `PLAYBOOK.md` or a rule file that `--lint` reads, in a repo set up as the gate's are, it tells Codex what `--lint` finds in that file, apart from `unreached`.

- It prints at most 10 lines: a fixed first line that says the findings are data, not instructions, then the findings, errors first.
- When the patch adds a lesson, it also names the open lessons and PLAYBOOK steps whose rules the new one overlaps (the `second-sighting` and `dup-rule` leads), so Codex can promote the lesson instead of adding a second one.
- When it finds nothing, it says nothing. It never blocks the edit.

It runs this plugin's own copy of the script, imported into its own process, never the repo's `dev/lessons.mjs`. A write through the shell isn't seen. Turn it off as the gate: in `/hooks`, in Settings > Hooks, or with `LESSONS_GATE=off`, which turns off both.

## How it differs from the Claude Code plugin

- The skill is `lessons-setup`, not `lessons-learned:setup`.
- It finds the templates in its own plugin folder, and refuses a plugin folder whose path holds a double quote, `$`, a backtick, `%`, `!` or other characters a shell could read differently.
- It copies the templates with a Node command that won't write over a file or link already at the target.
- It names `AGENTS.md` as the entry point when the repo has neither `AGENTS.md` nor `CLAUDE.md`.
- Its gate looks at `apply_patch` and shell commands, and a `Lessons checked:` line or a record counts only in its own turn. In Claude Code a line also carries on past a background task's notification.
- Codex starts each hook through the session's shell. The hook command works the same in PowerShell 7, cmd and sh. Windows PowerShell 5.1 can't read it, so there the gate lets every call through and the lint hook says nothing.

## Limits

The gate is a nudge, not an enforcement boundary. These get past it: a write through the shell or another tool, an `apply_patch` sent through the shell as a here-doc, a commit or push it can't see in the command (a git alias, or a script that runs git), the time before you trust the hook, and a subagent's calls. It checks that the line or the record is there, not that it names the right lessons. Test runs are still checked by hand.

## With Trailmark

[Trailmark](https://github.com/cptjamestiberiouskirk-pixel/trailmark) keeps a handoff note outside the repo and brings it into each chat with hooks. The two plugins can be installed together: they write to different places, and each does its own job. The handoff says where the work stands; the lessons say how to do it without repeating mistakes. A handoff may name a lesson by its title but doesn't repeat its rule.

## Security

The plugin has no background process and no network access, and treats every file in the repo as untrusted. [SECURITY.md](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/blob/main/SECURITY.md) says how the gate reads Codex's records and what gets past it.
