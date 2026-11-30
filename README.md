<div align="center">
  <img src="plugins/lessons-learned/.claude-plugin/icon.png" alt="lessons-learned icon" width="96" height="96" />

  # lessons-learned

  **A lessons-learned log and playbook for each repo, so coding agents stop repeating the same mistakes.**

  [![Tests](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/actions/workflows/tests.yml/badge.svg)](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/actions/workflows/tests.yml)
  [![Release](https://img.shields.io/github/v/release/cptjamestiberiouskirk-pixel/lessons-learned)](https://github.com/cptjamestiberiouskirk-pixel/lessons-learned/releases)
  [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
  [![Node.js >=22](https://img.shields.io/badge/node-%3E%3D22-339933.svg?logo=node.js&logoColor=white)](#requirements)

  [How It Works](#how-it-works) | [Install and Setup](#install-and-setup) | [What Lives in the Repo](#what-lives-in-the-repo) | [CLI Reference](#cli-reference) | [Hooks](#hooks) | [Security](#security) | [Development](#development)
</div>

---

Coding agents forget a project's mistakes between sessions, so the same bugs come back. `lessons-learned` is a plugin for Claude Code and Codex that adds a lessons log (`LESSONS.md`), a playbook (`PLAYBOOK.md`), and a lookup script (`dev/lessons.mjs`) to a repo.

Everything setup writes stays inside the repo. Once a repo is set up, every clone and agent session can use the check, even without the plugin installed.

## How It Works

```mermaid
flowchart LR
  A["Mistake or Review Finding"] --> B["LESSONS.md"]
  B -->|"Seen twice"| C["PLAYBOOK.md"]
  B --> D["dev/lessons.mjs"]
  C --> D
  D --> E["Next Session Check"]
```

1. **Check lessons before working:** Before each edit, commit, or push, the agent runs `node dev/lessons.mjs <words>`, then records the rules that apply by the numbers the lookup prints (`node dev/lessons.mjs --checked`), which prints them back under a `Lessons checked:` line.
2. **Log mistakes as they happen:** Any mistake, redo, or correction gets a dated entry at the top of `LESSONS.md` with what went wrong, why, the rule going forward, and evidence.
3. **Promote a lesson seen twice:** When a mistake happens a second time, add it as a step in `PLAYBOOK.md`. Lookups show that section's number, and `node dev/lessons.mjs --section <number>` prints its steps and rules.
4. **Close only when enforced:** A lesson closes only when a test or tool enforces its rule automatically.

## Install and Setup

This repo holds two copies of the plugin with the same templates and hooks:

- **Claude Code:** [plugins/lessons-learned](plugins/lessons-learned/README.md)
- **Codex:** [plugins/lessons-learned-codex](plugins/lessons-learned-codex/README.md)

| Agent / Tool | Entry File | Plugin Install | Repo Setup |
|---|---|---|---|
| **Claude Code** | `CLAUDE.md` | `/plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned` then `/plugin install lessons-learned@lessons-learned` | Run `/lessons-learned:setup` |
| **Codex** (CLI and Desktop) | `AGENTS.md` | `codex plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned` then `codex plugin add lessons-learned-codex@lessons-learned-codex` | Run `lessons-setup` (or ask to set up lessons learned) |
| **Cursor, Windsurf, OpenCode, GitHub Copilot** | `AGENTS.md` | None required after repo setup | Reads the entry line in `AGENTS.md` (setup offers to add both `CLAUDE.md` and `AGENTS.md`) |
| **Gemini CLI** | `GEMINI.md` | None required after repo setup | Setup offers the entry line in `GEMINI.md` unless settings already point to `AGENTS.md` |

### Claude Code

```text
/plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
/plugin install lessons-learned@lessons-learned
```

Then run `/lessons-learned:setup` inside the target repository.

### Codex

```sh
codex plugin marketplace add cptjamestiberiouskirk-pixel/lessons-learned
codex plugin add lessons-learned-codex@lessons-learned-codex
```

In the ChatGPT desktop app, you can also open the Plugins directory and choose **lessons-learned-codex** from the added marketplace. Confirm with `codex plugin list`, then start a new chat in the target repository and run `lessons-setup`.

### Updating

Claude Code doesn't update this plugin by itself. It leaves auto-update off for a marketplace added this way, and it keeps its cached copy until the plugin's version changes. To update in Claude Code, run in a terminal:

```sh
claude plugin marketplace update lessons-learned
claude plugin update lessons-learned@lessons-learned
```

Then start a new session. A session that is already open keeps the old hooks until you run `/reload-plugins` in it.

Codex may refresh a marketplace added from GitHub when it starts, and that can bring in the new release by itself. To see which version you have, run `codex plugin list`. If it still shows the old one, update in a terminal:

```sh
codex plugin marketplace upgrade lessons-learned-codex
codex plugin remove lessons-learned-codex@lessons-learned-codex
codex plugin add lessons-learned-codex@lessons-learned-codex
```

Either way, start a new chat, then check the plugin's hooks: in the CLI, run `/hooks` in a chat, and in the desktop app, open Settings > Hooks. Codex runs a plugin's hook only after you trust it, and keeps the trust for each hook on its own. Trust each of this plugin's hooks that isn't trusted yet. After an update from 0.4.0, the lessons gate has changed and the lint hook is new.

An update doesn't change the files in a repo you set up. To bring a repo up to date, run setup again in that repo. For a script from 0.2.0 or later, setup names its release and lists what changed since. It asks before it replaces `dev/lessons.mjs`. It also offers, each on its own, the parts of `PLAYBOOK.md`'s "The lessons check" and of the `LESSONS.md` header that differ from this release. A change to the lessons check's steps, such as 0.5.0's record in step 2, comes in only through that offer. A script from 0.1.0 shows as another version: setup asks before it replaces it, but offers no template parts. Compare `PLAYBOOK.md` and the `LESSONS.md` header with the templates yourself and ask setup to bring in what differs, as the 0.2.0 and 0.3.0 notes in `CHANGELOG.md` say.

### What Setup Does

Setup inspects the repo first, shows what it plans to write, and waits for your approval. It adds what is missing, replaces an older script only on your yes (see "Updating" above), marks the lessons files to stay out of releases and git archives, and can add a CI check or pre-commit hook running `node dev/lessons.mjs --doctor` if you want one.

### Requirements

Node.js 22 or later for `dev/lessons.mjs`. The script imports only built-in Node modules and needs no npm packages. If a project does not use Node.js, setup asks whether Node is fine for a dev tool or what language to use instead.

## What Lives in the Repo

| Path | Purpose | Shipped in releases? |
|---|---|---|
| `LESSONS.md` | Dated log of mistakes, root causes, rules going forward, evidence, and status (`open`, `promoted`, `closed`). | Excluded |
| `PLAYBOOK.md` | Recurring checklists: "The lessons check", "Checking your work", and sections promoted from `LESSONS.md`. | Excluded |
| `dev/lessons.mjs` | Read-only topic lookup, section reader, format validator, stale-evidence checker, and rule linter. | Excluded |
| `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` | One line pointing sessions at "The lessons check" in `PLAYBOOK.md`. | Repo-dependent |

Setup adds exclusions to `.gitattributes` (`export-ignore`), `package.json` `files`, `.npmignore`, or your build include list so development logs stay out of published packages and release archives.

## CLI Reference

`dev/lessons.mjs` reads repository files and never modifies them.

| Command | What It Does |
|---|---|
| `node dev/lessons.mjs <words>` | Finds open lessons and promoted `PLAYBOOK.md` sections matching two to four topic prefixes. |
| `node dev/lessons.mjs --section <number>` | Prints a `PLAYBOOK.md` section's steps and the rules of lessons promoted to it, using the safe numeric index from a lookup. |
| `node dev/lessons.mjs --checked section <number> lesson <number>` | Records the lessons checked by the numbers a lookup prints, or `--checked none`. Prints each one's name once under a `Lessons checked:` line, at most 50 and then a count, and exits `1` when a number names nothing. |
| `node dev/lessons.mjs --check` | Validates field order, dates, statuses, hidden characters, and `PLAYBOOK.md` section links. Exits `1` on any problem. |
| `node dev/lessons.mjs --stale` | Lists open and promoted lessons whose `Evidence` names a missing file or missing quoted line as leads to review. |
| `node dev/lessons.mjs --lint` | Checks rules, steps, and rule files for missing paths or flags, machine-local evidence, unsettled labels, prompt-injection patterns, heading order, and token budgets. |
| `node dev/lessons.mjs --doctor` | Runs `--lint` and prints a health and token-budget summary for CI and pre-commit checks. Exits `1` on errors only. |
| `node dev/lessons.mjs --leads` | Adds word-overlap leads (`dup-rule`, `second-sighting`, `promoted-drift`, `quoted-tool-output`, `unlabeled-claim`). |
| `node dev/lessons.mjs --pairs` | Lists rules and steps on the same topic that seem in tension, for review. |

Add `--all` to include silenced lint findings (`<!-- lint-ignore <rule>: <reason> -->`), or `--json` for structured CI output.

<details>
<summary><strong>Example lesson entry and session lookup</strong></summary>

An entry in `LESSONS.md`:

```markdown
## 2026-11-15: A test read the save once, right after a toast, and saw old values
- What went wrong: the test read the save as soon as the toast showed and got 250 instead of 2750, in 2 of 3 runs.
- Why: the game saves on a timer (about every 5 s), so the save can trail what the page shows.
- Rule going forward: a test that checks state through the save polls it after the event, and does not read it once.
- Evidence: `tests/lategame.spec.ts`, search "The run is saved every few seconds".
- Status: open
```

Before a step, the agent runs a topic lookup:

```text
$ node dev/lessons.mjs save test
PLAYBOOK "Changing saved state": follow its steps (2 matching lessons), section 3
lesson 3: 2026-11-15 "A test read the save once, right after a toast, and saw old values"
    a test that checks state through the save polls it after the event, and does not read it once.
-- node dev/lessons.mjs --section <number> prints a section's steps and its lessons' rules: give the section's number, never its name
-- record the ones that apply by number, never by name: node dev/lessons.mjs --checked section <number> lesson <number>, or --checked none
-- 3 shown; 3 lessons: 1 open, 2 promoted, 0 closed
```

Then it records the ones that apply, by number:

```text
$ node dev/lessons.mjs --checked lesson 3 section 3
Lessons checked:
  lesson 3: 2026-11-15 "A test read the save once, right after a toast, and saw old values"
  section 3: PLAYBOOK "Changing saved state"
```

</details>

## Hooks

When the plugin is installed (and hooks are trusted in `/hooks` or Settings > Hooks in Codex), two hooks run in repos whose `PLAYBOOK.md` has `## The lessons check`:

- **The lessons gate (`hooks/lessons-gate.mjs`):** Runs before file edits and before `git commit` or `git push`. It denies the call until the turn has a visible `Lessons checked:` line after the last commit or push. In the session's own repo, when its script is a version the plugin knows, it also asks for a `node dev/lessons.mjs <words>` lookup, and there a record made with `node dev/lessons.mjs --checked` counts as the line.
- **The lint hook (`hooks/lessons-lint.mjs`):** Runs after edits to `LESSONS.md`, `PLAYBOOK.md`, or configured rule files. It reports up to 9 lint findings (and leads on duplicate rules or second sightings) without blocking the edit.

<details>
<summary><strong>Hook scope, opt-out, and known limits</strong></summary>

- **Opt-out:** Set `LESSONS_GATE=off` in your Claude Code `env` settings or Codex environment to turn off both hooks. In Codex, you can also toggle each hook in `/hooks` or Settings > Hooks.
- **Ungated paths:** Edits to the repo's own `LESSONS.md`, paths under `.git/`, subagent calls, and paths under `.claude/` other than top-level `settings*.json` files are not gated.
- **Nudge, not a sandbox:** Direct shell file writes, git aliases, or commits run inside wrapper scripts can bypass the gate. See the full [Claude Code plugin README](plugins/lessons-learned/README.md), [Codex plugin README](plugins/lessons-learned-codex/README.md), and [SECURITY.md](SECURITY.md) for exact shell-parsing rules and known limits.

</details>

## Other tools

- **[Trailmark](https://github.com/cptjamestiberiouskirk-pixel/trailmark):** Trailmark keeps session handoffs outside the repo, while `lessons-learned` keeps project rules in `LESSONS.md` and `PLAYBOOK.md`. They write to different places and do different jobs. A handoff can name a lesson as `LESSONS.md "<title>"` without repeating the rule.
- **[Elephant-Goldfish Model](https://github.com/google/elephant-goldfish-model):** Writes design specs under `docs/designs/` and review reports. A finding that keeps coming back in its reviews is a good candidate for a lesson.

## Security

`lessons-learned` has no background process and opens no network connections. It treats repository files as untrusted content:

- Setup refuses planted `node.*` binaries in the repo root, verifies `dev/lessons.mjs` by SHA-256 fingerprint before running it, and refuses symbolic links, junctions (including Windows `Volume{...}` junctions via `realpathSync.native`), and multi-link files.
- `dev/lessons.mjs` reads regular single-link files through verified file handles, spells out control and invisible Unicode characters (such as bidirectional overrides, zero-width characters, and tag characters) as `<U+XXXX>`, caps output sizes, and runs in linear time.
- Step 3 always passes numeric section IDs (`--section <number>`) rather than repo heading text so shell command substitutions in untrusted headings are never evaluated.

Full threat model, trust boundaries, and vulnerability reporting instructions: [SECURITY.md](SECURITY.md).

## Development

This repo uses its own lessons check: see [CLAUDE.md](CLAUDE.md), [PLAYBOOK.md](PLAYBOOK.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [REVIEW.md](REVIEW.md).

- Every check a release needs: `node dev/release-check.mjs`
- Tests alone: `node --test`
- Format and rule checks on this repo's own log: `node dev/lessons.mjs --check` and `node dev/lessons.mjs --doctor`
- End-to-end runs of the setup skill (they use the signed-in account's usage): [dev/e2e/README.md](dev/e2e/README.md)
- The icon is drawn by `node dev/make-icon.mjs`.

Changes are listed in [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
