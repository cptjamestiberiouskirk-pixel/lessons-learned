# Contributing to lessons-learned

Before making changes, read [CLAUDE.md](CLAUDE.md), [PLAYBOOK.md](PLAYBOOK.md), [REVIEW.md](REVIEW.md), and [SECURITY.md](SECURITY.md).

## Reporting Security Issues

Do not open a public issue or pull request for a security vulnerability (anything that lets a repository, web page, or program run code, read outside files, or plant instructions through `lessons-learned`). Report it privately through GitHub Security Advisories as described in [SECURITY.md](SECURITY.md).

## Prerequisites

- **Node.js 22 or later** (shipped code uses only built-in `node:` modules).
- **Git** and **PowerShell 7 (`pwsh`)** on Windows (never Windows PowerShell 5.1).
- **WSL on Windows** if running the Linux half of `node dev/release-check.mjs` locally.
- **ESLint (dev-only):** Run `npm ci --ignore-scripts` once in each checkout or worktree. Without it, `node dev/release-check.mjs` reports ESLint as SKIPPED, and a skipped check fails the run unless `--allow-skip` is given. `node node_modules/eslint/bin/eslint.js .` runs ESLint by itself. Nothing that ships imports an npm package.

## Repository Layout and Sync Rules

What ships to users lives in two plugin folders:

- `plugins/lessons-learned/` (Claude Code plugin)
- `plugins/lessons-learned-codex/` (Codex plugin)

Everything else (`dev/`, `tests/`, `.claude/`, `.github/`, `CLAUDE.md`, `LESSONS.md`, `PLAYBOOK.md`, `REVIEW.md`, `CONTRIBUTING.md`) is for working on this repository and is excluded from archives via `.gitattributes`.

Several files are shared across both plugin copies and this repository. Tests fail if any pair drifts apart:

1. `templates/lessons.mjs` in both plugin folders and `dev/lessons.mjs` must stay byte-for-byte identical. If you change the template script, copy it to all three places, update the SHA-256 hash after "This plugin's version prints" in all four `SKILL.md` files (both setup skills, under "The script's fingerprint", and both review skills) and `FINGERPRINT` in `plugins/lessons-learned/hooks/lessons-gate.mjs`, and copy the hook to `plugins/lessons-learned-codex/hooks/`.
2. `LICENSE`, `templates/LESSONS.md`, `templates/PLAYBOOK.md`, `hooks/lessons-gate.mjs`, and `hooks/lessons-lint.mjs` must stay byte-for-byte identical in both plugin folders.
3. If a step in `plugins/lessons-learned/templates/PLAYBOOK.md` changes, update `SHIPPED_STEPS` in `templates/lessons.mjs` as printed by the test suite.
4. `plugins/lessons-learned-codex/plugin.json` and `plugins/lessons-learned-codex/.codex-plugin/plugin.json` must stay identical.
5. Changes to one setup skill (`SKILL.md`) belong in the other as well, except where Claude Code and Codex differ.

## Workflow and Style Rules

1. **Run the lessons check first:** Before changing skills, templates, hooks, tests, or dev scripts, and before reporting test results or committing, follow "The lessons check" in [PLAYBOOK.md](PLAYBOOK.md):
   ```sh
   node dev/lessons.mjs <2-4 topic words>
   ```
   Follow every matching rule and `node dev/lessons.mjs --section <number>` checklist.
2. **Test fixes against old code first:** Any test added for a bug fix must fail on the code before the fix and pass after it. `LESSONS_SCRIPT=<old copy> node --test` swaps in an old script for the script's tests only. The hooks' tests take an old hook from `LESSONS_GATE_SCRIPT`, `LESSONS_LINT_HOOK`, `LESSONS_SCOPE_SCRIPT` or `LESSONS_DONE_SCRIPT`. Any other change runs in a copy of the whole repo. See [dev/TESTING.md](dev/TESTING.md) and "Running a test against old code" in [PLAYBOOK.md](PLAYBOOK.md).
3. **Plain, direct prose:** Keep documentation, skills, and comments concise with short sentences. Use no em dashes or en dashes. Shipped skills, hooks, and Codex manifests and READMEs must stay plain 7-bit ASCII.
4. **User-visible changes:** Add an entry under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) when behavior or user-facing documentation changes.

## Verification Checklist

Run these checks from the repository root before submitting a pull request:

```sh
node --test
node dev/lessons.mjs --check
node dev/lessons.mjs --doctor
node dev/release-check.mjs
```

Note: always invoke `node --test` with no path argument so Node 22 and newer versions discover `tests/*.test.mjs` identically. While `CHANGELOG.md` has `## Unreleased` at the top between tagged releases, `versions agree` in `release-check.mjs` will report `FAIL` until the release version is stamped.

End your commit message with a `Verified:` line naming each check that ran and what it printed, or `Verified: none` and why. Do not add co-author trailers.

## License

By contributing to `lessons-learned`, you agree that your contributions will be licensed under the [MIT License](LICENSE).
