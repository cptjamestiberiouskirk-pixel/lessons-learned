# Testing and verifying a change

How this repo checks its own work, and why. Adapted from "How the Claude Code team thinks about verification" (Addy Osmani, 2026-11-16, https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/). Its idea: when an agent writes most of the code, checks that produce evidence are what let you trust the work without reading every line. Your job becomes saying what "done" means and reading the evidence.

The `verify` skill (`.claude/skills/verify/SKILL.md`) runs the steps below. `REVIEW.md` says what a review looks at.

## Run the change, not only the tests

A change is verified when it has been run the way a user runs it. Here that means a real setup session in Claude Code and in Codex on a fresh test repo (`dev/e2e/`), and then a look at the repo it left: `git status`, `node dev/lessons.mjs --check`, the fingerprint. The session's own report is a claim, not evidence. Unit tests can all pass while setup is broken: a live run once showed a tool writing the script's BOM escape as the character itself, which no unit test saw.

## Five kinds of tests worth having

- **End to end** (`dev/e2e/`). A setup run either works or it doesn't, and a failure says which step broke. These are slow and count against the signed-in account's usage (or are charged, with an API key), so they run before a commit of a skill or template change, not on every edit.
- **Property tests** (`tests/property.test.mjs`). A property is a statement that must hold for any input. The test tries it on random text built from the characters the rules care about. Examples here are hard to pick well, since the cases that break code are the ones nobody thought of. The first run of these tests found a bug the example tests had missed for three review rounds. Properties used here:
  - Safety: printed text holds no hidden character but the few allowed.
  - Idempotence: printing text that was already printed changes nothing.
  - Agreement: `--check` reports a rule when the lookup spelled out something in it that has no ordinary use, and never one printed exactly as written.
  
  The generator is seeded, so a failure names the seed and the text to rerun it. The gate's property tests (`tests/gate.test.mjs`) take a new seed on each run, print it, and name it in a failure: with `GATE_SEED=<seed>` set, `node --test` makes the same inputs again. A `GATE_SEED` that is not a whole number from 0 to 4294967295 fails the test. The generators of the two quote-nesting properties are functions (`psExpr`, `shWord`), so a scratch script can print what they make and run it in the real shells. Other patterns worth using: a round trip (write, then read back), an invariant (output never over its cap), and equivalence (a fast version matches a slow, plain one).
- **Real failures as fixtures** (`tests/lint-fixtures.mjs`, run by `tests/lint.test.mjs`). Each `--lint` rule is tried on text from a real case where a rule could not be followed, before and after it was fixed: the rule must fire on the first and stay quiet on the second. A case from another project keeps only its shape, with neutral names and no paths, session names or wording from that project. Each fixture says where it came from (`real`, `shape` or `hand`).
- **Fail before, pass after** (`LESSONS_SCRIPT=<old copy> node --test`). The version before the change is the oracle: a test for a fix must fail on it. A test that passes on both doesn't prove the fix. `LESSONS_SCRIPT` swaps in the script for the lessons, hardening, property, stale, lint and review tests only; the gate tests take `LESSONS_GATE_SCRIPT`, the lint hook's test `LESSONS_LINT_HOOK`, the scope check's test `LESSONS_SCOPE_SCRIPT`, the done gate's test `LESSONS_DONE_SCRIPT`, and any other change runs in a copy of the whole repo (`PLAYBOOK.md` "Running a test against old code" step 3). For a change that should keep behavior the same, run both versions on the same input and compare the output. Any difference is either a bug or a change that is listed in `CHANGELOG.md`.
- **Mutants** (`node dev/mutants.mjs`). A mutant is a copy of the code with one small change that breaks one thing it must do. A test must fail on each one, or the tests have a gap. The list holds 136 mutants of `dev/tap.mjs`, run against `tests/tap.test.mjs` and `tests/crash-corpus.test.mjs` (`TAP_SCRIPT`), and 7 of the test watcher in `tests/child.mjs`, run against `tests/child.test.mjs` (`CHILD_SCRIPT`). `tests/mutants.test.mjs` checks that each mutant's text is in its file once, so a change to the code that moves it fails `node --test`. The runner itself is slow and is run by hand, not by `node --test` or the release check. The watcher's tests need process groups, so on Windows the runner doesn't run its mutants, says so and exits 1: run them on Linux or macOS, or under WSL.

## Keep checks fast and honest

- A slow check gets run less. `node --test` takes seconds. Keep it that way.
- One machine's results are not the code's. CI runs Linux, Windows and macOS, and a failure there comes after a push. `node dev/release-check.mjs` also runs `node --test` on Linux: on Windows under WSL, from a copy on WSL's own file system, since a test run on the Windows drive through WSL would get Windows file system behavior. In 0.2.1 that run found two failures the Windows run hid: Linux gave a deleted file's inode number to the next new file, and the new script needed more heap on Node 18 than the test allowed. macOS is left to CI.
- A flaky test teaches you to rerun it instead of fixing the code. Don't add a sleep or a retry. Find the cause, or delete the test and log why in `LESSONS.md`.
- A timing test compares growth, not seconds. It times the full input and a quarter of it, and fails when the full run takes more than 8 times as long: linear work grows about 4 times, quadratic about 16. A busy machine or a slow CI runner slows both runs alike, so the ratio holds where a fixed limit would fail for no reason. Its input must make the slow version fail, and the test is run against the slow version before it is trusted. Growth can't see a cost that an output cap repeats at most a fixed number of times (50 problem messages, say): that cost is linear. Test it by keeping the input and changing only the repeat count, 50 against 1. The growth tests in `tests/gate.test.mjs`, `tests/gate-codex.test.mjs` and `tests/lint-hook.test.mjs` print their times and ratio as `#` lines, with `t.diagnostic`. The other timing tests put their times in the assertion's message. When one fails in `node dev/release-check.mjs`, the report shows the first lines of its error and its `#` lines under the test's name. It also saves the run's full TAP in a new folder in the OS temp folder and names the file.
- The growth tests that use `growth()` in `tests/gate.test.mjs` and `tests/gate-codex.test.mjs` judge two clocks (Q252, `tests/two-clock.mjs`). The rule is the same on each. The test fails if either clock fails it. A load that starts and stops can slow one size's wall time and not the others, which a ratio can't tell from growth.
  - The CPU clock is the hook child's own CPU time. A preload, `tests/clock.mjs`, writes it to a temp file when the child exits. The tests start the hook with it through `CLOCK_ENV`. A sample with no record throws: the CPU clock is never dropped.
  - On Windows the CPU clock moves in steps of about 15.6 ms (CI's windows-latest logs show 46, 61, 92, 109, 124 ms). Against the 20 ms floor, one step moves a ratio by up to about 0.8. At the floor, a ratio of 8 needs the full run 160 ms past the fixed cost, about 10 steps, while a linear hook's ratio of about 4 is about 5 steps. A step or two moves a ratio near 8 across it, not one near 4.
  - The wall clock on Linux is the wall time less the main thread's wait to run (`/proc/self/schedstat`). Where that can't be read, it is the plain wall time, and the line says so.
  - On Windows and macOS the wall clock is the plain wall time. It is judged only when the PC's busy share was under 0.9 in each of the three samples that set the fixed, quarter and full best. The busy share is 1 less the idle time over CPUs times the sample's time, from `os.cpus()` before and after it. Otherwise the line says `not judged` and the CPU clock decides. No sample is taken again.
  - What the exception gives up: a hook that grows by sleeping or waiting on I/O uses little CPU, so only the wall clock sees it. On Windows or macOS, a size with no sample under 0.9 lets such a hook pass. None of the slow versions the tests name grows by sleeping: each reads, scans or copies again.
  - Each line prints both clocks: their times, their ratios, rdMain or the busy share, and which failed.
  - The joined-assignments test doesn't use `growth()` but judges the same two clocks with its own rule (`judge` with `withBase`). The escapes test keeps the wall rule only.

## A change can't grade itself

- If a change edits a test along with the code that test checks, the edit to the test is named and justified in the report.
- A review reads `REVIEW.md` from `origin/main` after a `git fetch`, not from the branch it reviews or from a local `main`, which can be behind. (Until `REVIEW.md` is on `origin/main`, the reviewer gets the branch copy and the report says so.)
- Cheap checks first: `node dev/release-check.mjs` before a review, CI or a push.

## When a check keeps failing

Fix and rerun as many times as the user set, or three if they set none. If it still fails, stop and bring it to the user with what was tried. A person's attention goes where the checks say something is wrong.

## Reviews

One reviewer per area, briefed by `REVIEW.md`, over several rounds that build on each other. `dev/release-state.md` holds each round's findings, so the next round reads them and skips what was ruled out. A new reviewer is given the diff, not the author's conclusions. When rounds stop: `REVIEW.md` "Rounds".

## Say how each commit was verified

A commit message ends its body with a `Verified:` line naming the checks that ran, such as `Verified: release-check 6/6, fail-before 5/5, e2e claude+codex node-app`. If none ran, write `Verified: none` and why. Then a log search shows what went in unchecked.

## Turn misses into rules, and prune them

This repo's own method is the plugin's: a mistake gets a `LESSONS.md` entry, and one seen twice becomes a step in `PLAYBOOK.md`. A bug a review or a live run found, that a test should have caught, gets a test that fails before the fix. Checks and notes only grow unless they are pruned. Close a lesson only as `PLAYBOOK.md` "The lessons check" step 6 says, when a test or a tool enforces its whole rule (`node dev/lessons.mjs --stale` finds leads: evidence naming a file that is gone or no longer holds the quoted text), drop a test that another test fully covers, and keep `dev/release-state.md` to the current release.

## Not used here

The article also describes a commit gate with off, observe and enforce modes, a checklist of reliability checks chosen by the diff, and a formal eval of the reviewer built from past incidents. This repo is small and has one maintainer, so these would cost more than they find. `PLAYBOOK.md` sections chosen by the lessons check do the job of the diff-triggered checklist.
