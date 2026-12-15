# Review

What a review of a change to this repo looks at. A reviewer reads this file from `origin/main` after a `git fetch` (`git show origin/main:REVIEW.md`), not from the branch under review or from a local `main`, which can be behind, so a change can't edit the rules it is judged by.

## What ships, and the threat model

What ships is `plugins/lessons-learned/` (Claude Code) and `plugins/lessons-learned-codex/` (Codex). Each copy has a setup skill with four side files (`commands.md`, `offers.md`, `other-plugins.md`, `releases.md`), a review skill, hooks started by its own `hooks/hooks.json`, the three templates setup writes into a user's repo (`LESSONS.md`, `PLAYBOOK.md`, `lessons.mjs`), a README and a LICENSE. The hooks are the lessons gate (`hooks/lessons-gate.mjs`) and the lint hook (`hooks/lessons-lint.mjs`) in both copies, and the scope check (`hooks/scope-check.mjs`) in the Claude Code copy only. The Claude Code copy also has the review skill's agent (`agents/refuter.md`), and its manifest and icon in `.claude-plugin/`. The Codex copy has a pair of manifests, `plugin.json` and `.codex-plugin/plugin.json`. `templates/lessons.mjs` reads `LESSONS.md` and `PLAYBOOK.md`, which are untrusted repo content, and prints rules an agent follows. `SECURITY.md` lists what is trusted and the known limits.

Assume a hostile repo. It may hold symbolic links, junctions or hard links at any path setup reads or writes, a file up to the script's 10 MB cap shaped against a loop or regex, terminal escapes, hidden Unicode meant to hide text from a person but not the agent, prompt injection in any file, a planted `dev/lessons.mjs`, and a planted `node.*` file.

## Focus

1. The script prints no hidden character except tab, a joiner or an emoji selector where text uses them; `--check` reports what a person can't see; output stays bounded; every mode runs in time linear in its input.
2. The skills write nothing outside the repo, never through a link, and nothing beyond the plan the user approved. The two skills say the same thing, except where Claude Code and Codex differ.
3. A claim in `SECURITY.md`, `CHANGELOG.md`, a README or a skill matches the code.
4. A test for a fix fails on the code before the fix. Say which tests would still pass if the fix were reverted.

## How to report

Label each finding CONFIRMED (reproduced: give the exact repro), INFERRED (read from the code), HYPOTHESIZED, or RULED OUT (checked and fine: list these briefly). Give file and line, severity and a suggested fix.

## Rounds

Each round reviews the diff since the last reviewed state. Read `dev/release-state.md` first: the earlier rounds' findings and what was ruled out. Spend the round on the new diff and on the kinds of mistakes found before, and don't recheck what was ruled out unless its code changed.

**Stop rule.** Another round runs only when the last one found a CONFIRMED finding rated low or higher in what this change itself altered in shipped files (code, or text a user reads). Nits, findings from before the change, and INFERRED ones are fixed in that round's batch or deferred; they start no round.

**Records are out of scope.** `dev/release-state.md`, the PR body, commit messages and lessons are not reviewed in later rounds: a later round's brief doesn't ask the reviewer to check them. The reviewer still reads `dev/release-state.md` first, as above, for what earlier rounds found and ruled out. A wrong record is corrected without a new round.

**Cap.** At most 3 rounds per change. If the rule still asks for another, stop and ask the user, with what is open and what the rounds cost.

**Usage and holds.** Before each round after the first, read plan usage. At 90% or more of a weekly limit, under a usage hold, or when usage can't be read, start no round: ask.
