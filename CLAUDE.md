# Working on lessons-learned

Before each step listed under "The lessons check" in `PLAYBOOK.md`, follow that section: it runs `node dev/lessons.mjs` and says when to add to `LESSONS.md`.

<!-- lint-ignore stale-path: relative to plugins/<copy>/, in both copies -->
This repo is a plugin marketplace for Claude Code (`.claude-plugin/`) and Codex (`.agents/plugins/`), with one plugin in two copies. What ships is `plugins/lessons-learned/` (Claude Code) and `plugins/lessons-learned-codex/` (Codex): a setup skill and a review skill each, the hooks, and the three templates setup writes into a user's repo. The templates are the same files in both. The hooks are the lessons gate (`hooks/lessons-gate.mjs`) and the lint hook (`hooks/lessons-lint.mjs`), the same files in both copies, and the scope check (`hooks/scope-check.mjs`) and the done gate (`hooks/done-gate.mjs`), in the Claude Code copy only. The functions those two share are the same text in both, and all four hooks share the one that follows links (`follow`). Each copy has its own `hooks/hooks.json`, which starts the hooks that copy ships. The Claude Code copy also has the review skill's agent (`agents/refuter.md`). Everything else (`dev/`, `tests/`, `.claude/`, this file, `LESSONS.md`, `PLAYBOOK.md`, `REVIEW.md`) is for working on the plugin.

## Checking a change

Before a commit, run the `verify` skill (`.claude/skills/verify/SKILL.md`). Why each check is there, and what makes a test worth having: `dev/TESTING.md`. What a review looks at: `REVIEW.md`, read from `origin/main` after a `git fetch` (`git show origin/main:REVIEW.md`), not from a local `main`, which can be behind.

- `node dev/release-check.mjs` runs all of the below that don't need a model and prints what each found. In a fresh checkout or worktree, run `npm ci --ignore-scripts` first. Without it the check reports ESLint as SKIPPED, and a skipped check fails the run unless `--allow-skip` is given.
<!-- lint-ignore stale-path: relative to plugins/<copy>/, in both copies -->
- `node --test`: the template script's lookup, `--check` and hardening, and properties tried on random text (`tests/property.test.mjs`); that all four skills' fingerprints match `templates/lessons.mjs`; that the shared files are the same in both copies; that this repo's own `dev/lessons.mjs` matches the template.
- `node --test` on Linux. On Windows the release check runs it under WSL, from a copy on WSL's own file system. Inode reuse, case and heap use differ there, and in 0.2.1 two tests that passed on Windows failed on Linux.
- `claude plugin validate .` and `claude plugin validate plugins/lessons-learned --profile directory`. Codex has no validate command: `tests/codex.test.mjs` checks the Codex manifests and marketplace, and installing with `codex plugin add` is the real check.
- `node dev/lessons.mjs --check`, and `node dev/lessons.mjs --doctor` for the lint rules.
<!-- lint-ignore stale-path: installed by npm ci, in node_modules/, which git ignores -->
- ESLint on this repo's JavaScript: `npm ci --ignore-scripts` once, then `node node_modules/eslint/bin/eslint.js .`. It is a dev tool only: nothing that ships imports a package.
- A change to a setup skill or the templates also gets an end-to-end run: `PLAYBOOK.md`, "Changing the setup skill or templates".

## Conventions

<!-- lint-ignore stale-path: relative to plugins/<copy>/, in both copies -->
- `templates/lessons.mjs` in both copies and `dev/lessons.mjs` stay the same text. After a change to the template, copy it to the other two places and update the value after "This plugin's version prints" in all four `SKILL.md` files (both setup skills, under "The script's fingerprint", and both review skills) and `FINGERPRINT` in `plugins/lessons-learned/hooks/lessons-gate.mjs`, then copy the hook to `plugins/lessons-learned-codex/hooks/`; the tests fail until all are done. A change to the hook is copied the same way.
- A change to a step of `plugins/lessons-learned/templates/PLAYBOOK.md` also changes `SHIPPED_STEPS` in the script, so `--pairs` keeps the template's steps apart. The test that checks it prints the new list. That is a change to the script, copied as above.
- A change to one setup skill gets the same change in the other, unless it is about how the two tools differ.
- A change a user would notice gets a line in `CHANGELOG.md`, under a `## Unreleased` heading at the top. While that heading is there, the release check's "versions agree" line fails: it compares the heading's first word with the version in the Claude Code manifest, in `plugins/lessons-learned-codex/.codex-plugin/plugin.json` and in the script's header (`dev/release-check.mjs`). Between releases that failure is expected. Name it in the report, as step 1 of the `verify` skill says. It passes at a release, when the heading takes the version.
- A release bumps the version in every place that names it, not only the manifests. The 0.8.0 bump (`git show --stat 7d719a8`) changed these:
  - Both plugins' manifests: `plugins/lessons-learned/.claude-plugin/plugin.json`, and the Codex pair `plugins/lessons-learned-codex/plugin.json` and `plugins/lessons-learned-codex/.codex-plugin/plugin.json`.
  - The script's header and its `VERSION`, in `plugins/lessons-learned/templates/lessons.mjs`, its Codex copy and `dev/lessons.mjs`.
  - The script's fingerprint, which changes with the header: `FINGERPRINT` and a new line in `RELEASED` in the gate (both copies), the value in all four `SKILL.md` files, and the list in `releases.md` beside each setup skill. In each `releases.md` the "to this release" line also takes the version, with a new one above it. The tag `v0.8.0` joins `RELEASES` in `tests/gate.test.mjs`.
  - The range of releases ("0.2.0 to ...") in the gate's header comment (both copies), both `hooks.json` files, both plugin READMEs, `SECURITY.md`, the root `README.md`, and the "Limit:" line of this repo's `PLAYBOOK.md` and of both template copies.
  - In the root `README.md`, the release badge (a file under `docs/badges/`, renamed) and the notes that said "new on `main`".
  - The top heading of `CHANGELOG.md`, and a record in `dev/release-state.md`.

  That list is a record of one release, not the method. The standing step is `dev/release-state.md` "RS-A-releasefingerprint". `LESSONS.md` "The root README kept release ranges at 0.4.0 and 0.5.0 after later releases" says to search for each shape before a release commit, and not to rely on a list of places.
- Deferred findings and review rounds are recorded in `dev/release-state.md`.
- A test for a fix fails on the code before the fix. `LESSONS_SCRIPT=<old copy> node --test` swaps in an old script for the script's tests only: the lessons, hardening, property, stale, lint and review tests. The gate tests (`tests/gate.test.mjs`, `tests/gate-codex.test.mjs`) take the old gate from `LESSONS_GATE_SCRIPT`, `tests/lint-hook.test.mjs` takes the old lint hook from `LESSONS_LINT_HOOK`, `tests/scope-check.test.mjs` takes the old scope check from `LESSONS_SCOPE_SCRIPT`, and `tests/done-gate.test.mjs` takes the old done gate from `LESSONS_DONE_SCRIPT`. `tests/network-links.test.mjs` runs all four hooks and takes each from its own variable. A change to anything else (a skill, a template, a dev script) runs the tests in a copy of the whole repo: `PLAYBOOK.md` "Running a test against old code" step 3.
- A check still failing after the number of tries at fixing it that the user set, or three if they set none, goes to the user (`PLAYBOOK.md` "Checking your work" step 5).
- A commit message ends its body with a `Verified:` line naming the checks that ran, or `Verified: none` and why.
- PowerShell means `pwsh` 7, never Windows PowerShell 5.1.
- Docs and the skill are plain and direct: no em or en dashes, short sentences.
- Ask before pushing, publishing or creating a remote.
