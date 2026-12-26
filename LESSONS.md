# LESSONS

A dated log of what went wrong while working on the lessons-learned plugin, newest first. For development only: it sits outside `plugins/lessons-learned`, so an installed plugin never includes it. When to add, promote or close an entry: `PLAYBOOK.md`, "The lessons check".

Budget: lessons 40000, section 1600

Format, checked by `node dev/lessons.mjs --check`. A field's text may go on over indented lines.

```
## YYYY-MM-DD: short title
- What went wrong:
- Why:
- Rule going forward:
- Enforced by: hand | hand: <a note> | test: <its file in the repo>, <which test> | hook: <its file in the repo>   (may be left out: then hand)
- Evidence: a commit, a test, a run, the user's words, or a file and text it holds: `path/from/root`, search "text"
- Status: open | promoted to PLAYBOOK "<section>" | closed: <the test or tool that now enforces the whole rule>
```

A good entry: its rule says what to do next time, and someone who wasn't in the session can follow it. It is about this project, not general advice. Its evidence can be checked later: a commit, a test's name, or a file in backticks by its path from the repo root, with `, search "text"` for text the file holds on one line, at most 200 UTF-16 units, where an emoji counts as two (`node dev/lessons.mjs --stale` checks both). A name counts as a file only if it holds a `/` or ends in an extension that starts with a letter (`.md`, not `.7z`), and has only letters, digits, `.`, `_`, `-` and `/`: `Makefile` alone, or `app/[id]/page.tsx`, is skipped. And no open lesson covers it already: look it up first. If one does, that lesson has now been seen a second time, so promote it (`PLAYBOOK.md`, "The lessons check", step 5).

A rule that a test or a hook can check is better checked than written again. When you add or promote a lesson, write that test or hook where one is possible, and name it in Enforced by, so a lookup shows it. A lesson is closed only with a test or hook there that checks its whole rule: `--check` reports a closed lesson whose Enforced by says hand. `node dev/lessons.mjs --review` proposes lessons to promote together and to close, and changes nothing.

## 2026-12-26: A clock look in one hook's helper broke the test that keeps two hooks' helpers the same
- What went wrong: in PR 75 I added `tick()` to the gate's `patchTargets`. The lint hook holds the same function, and a test requires the same text in both. No suite ran before the push, as another session held the test lock, so CI failed on Linux and Windows.
- Why: I chose the tests to run by hand from the gate's own two test files, and didn't look for others that read the gate's text.
- Rule going forward: before a change to a function in `plugins/lessons-learned/hooks`, search `tests/` for its name. When a suite can't run before a push, run the body of each test that the search finds.
- Evidence: `tests/lint-hook.test.mjs`, search "the path helpers are the same text as the gate"
- Status: open

## 2026-12-26: Asking the release check for its help ran the whole check
- What went wrong: I ran `node dev/release-check.mjs --help` to see its options, on a busy PC where another session held the test lock. It has no help and started every check. I stopped it after about two minutes, with no result.
- Why: I took for granted that the script knows `--help`.
- Rule going forward: to learn a dev script's options, read its `process.argv` lines or the comment at its top. Don't run it with a flag you haven't seen there.
- Evidence: `dev/release-check.mjs`, search "--allow-skip"
- Status: open

## 2026-12-26: The gate's whole-command rule went in with a loop that was quadratic in newlines
- What went wrong: `isOne`, new in PR 75, took the newlines at a command's start off a list with `shift`, one at a time, and never looked at the clock. A review found it before the merge: 400,000 newlines in one earlier command took the gate 35 seconds, past the 10 seconds after which Codex lets the call run. Two more went in later, in commits not yet pushed: each lookup searched all later results of the turn, and a regex read to the end of a word from each `${` in it. The timing runs this rule asks for found both. The fix for the first then read a result's quotes with a `replace` whose function looked at the clock: 2,000,000 quotes took 671 ms before its first look.
- Why: `shift` moves all that is left of a long list each time. The PR's tests were about which forms count, and none timed the new loop. `replace` finds every match before it calls its function.
- Rule going forward: a change to the gate that adds a loop or a regex search over something as long as a command, a result or a turn gets a timing test for it in the same change, and the loop looks at the clock (`tick` or `inTime`). Items come off the front of a list with an index and one `slice`, never with `shift` in a loop, and the matches of a long text one at a time with `exec`, never with a `replace` that takes a function.
- Evidence: `tests/gate.test.mjs`, search "command of many newlines is read in linear time"
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-12-14: Two runs of an uncatchable mutant used an unchanged copy
- What went wrong: in Q255 my script to change a mutant in a WSL copy of `dev/mutants.mjs` matched nothing, twice. The bash line ran it anyway, and it read "caught".
- Why: the search text was typed from memory, and the line went on past the failed change.
- Rule going forward: copy a search text from the file; run a changed copy only once the change step succeeded and `cmp` shows it differs. This is the second time the rule of "Mutant runs against files that were never written looked like six caught mutants" was seen.
- Evidence: `dev/release-state.md`, search "ran on an unchanged copy"
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-12-14: PR 53's watcher test checked a child's output against a stand-in that could stop it first, and failed on a busy PC
- What went wrong: the owner's WSL release check of 5e5e788 (2026-12-13, Node 18.19.1, CPU 82 to 100% for the whole run) failed "the watcher stops its child once ps finds no parent": the stand-in ps said "no parent" from the watcher's first check, 200 ms in, and the child was stopped with no output where the test expected STARTMARK. A fresh review of my first fix then found that it tested a stop at the first check only when Node started fast.
- Why: the test checked output that the child writes when it starts against a stop that didn't wait for that start. Here, a command made to start 400 ms late fails the old test the same way, at about 216 ms.
- Rule going forward: a test that checks what a child did before a stop has the stop wait, with a limit, until a file the child writes says it has done it, and keeps a run that stops the child at once and checks only the stop. This is the second time the rule of "The mutant runner left its stopped runs' temp folders, and its test passed only when the stop came early" was seen.
- Evidence: `tests/child.test.mjs`, search "-once-started"
- Status: promoted to PLAYBOOK "Starting a child process in a test"

## 2026-12-14: My runner for the watcher's mutants left the watchers they started
- What went wrong: the script that ran six mutants of the watcher in `tests/child.mjs` killed, after each run, only the groups whose command line named its copy's folder. The mutants that don't stop their group left six watcher loops running, whose command lines name the test's `child-test-` folders instead. `ps` found them after the run, and I killed them.
- Why: the script didn't do what "Running a test against old code" step 5 says: look for the test's temp folders too.
- Rule going forward: a runner's cleanup looks for both its copy's folder and the test's temp folders, and `ps` is read after the last run to check that none is left. This is the third time the rule of "My mutant runs and a probe left the test watcher running" was seen.
- Evidence: `PLAYBOOK.md`, search "the test's temp folders (such as `tap-mutant-`)"
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-12-14: A check of what a replace left cut each line before the match
- What went wrong: in Q247 the 0.8.0 bump changed "new on `main`" in the root `README.md` with a scripted replace that listed four forms of the phrase. A fifth form, at the end of a long line, stayed. I searched the file afterwards and the line was in the output, but I had printed only each line's first 200 characters, so the match was cut off and I took the line for the one before it in the list. Review round 1 found it (R1-1).
- Why: the check after the replace showed where each line started, not the text that matched.
- Rule going forward: after replacing a phrase across a file, and before the commit, search for the phrase's shortest form and print each match itself with some text on both sides (`git grep -o` with a pattern that takes in the text around it), not the start of its line. Read every match left and say why it stays.
- Enforced by: hand
- Evidence: `dev/release-state.md`, search "The base had that text four times and the bump changed three."
- Status: open

## 2026-12-14: A setup e2e started from a worktree session stopped at the skills' first check
- What went wrong: in Q247 (branch `claude/q247-release-080-20d172`) the first `dev/e2e/run-setup.ps1` turn on `node-app` stopped at the check the skills run before their first command, with "STOP GIT_CEILING_DIRECTORIES is set", before setup read the repo. The turn was used up and the scenario was run again.
- Why: the worktree session's process had `GIT_CEILING_DIRECTORIES` set (not at User or Machine level), and `run-setup.ps1` starts the headless session from the shell that calls it. With the variable removed in that shell call, the same scenario ran through. I had not read the shell's variables against the check's list before the run.
- Rule going forward: before a billed e2e run, list the launching shell's variables whose names start with `NODE_`, `OPENSSL_`, `LD_`, `DYLD_` or `GIT_`, and `BASH_ENV` and `ENV`, and compare them with the names the skills' check lets through. One that would stop the check is removed in that shell call only, after `git rev-parse --show-toplevel` in the test repo prints the test repo.
- Enforced by: hand
- Evidence: `dev/release-state.md`, search "STOP GIT_CEILING_DIRECTORIES is set"
- Status: open

## 2026-12-13: The fix for Node 18's missing --test-timeout was never run on Node 18, and 11 of PR 53's tests failed there
- What went wrong: the owner's WSL check of PR 53 at 878ef75, on Node 18.19.1, failed 11 tests the PR added. The release check's own run and `dev/mutants.mjs` still passed `--test-timeout`, `dev/crash-corpus.mjs` used `import.meta.dirname`, and a file Node 18 ended with a signal has no exitCode field, so it was not read as a file. On Node 18.18.0, which prints no location field, a stopped file was run again for the wrong time. The rest expected Node 22 and 24's TAP. Again on 2026-12-26 (PR 75): two new tests were pushed without a run on Node 18 and failed only in CI's Node 18.18.0 job. Each preloads code that assigns to `performance.now`, which is read-only there, so the hook ended with exit 1. One of them had first taken that hook's empty output for a call let through.
- Why: the suite ran only on Node 22 and 24, here and in CI. The lesson before says no Node 18 could be run here, but builds from nodejs.org, SHA-256 checked, run here.
- Rule going forward: before a push that changes `dev/` or `tests/`, run the whole suite on the oldest Node the docs name as well as on CI's, and give each test that runs Node that node's real output where its TAP differs. CI now runs Node 18.18 on Linux too, after a push. A test that preloads code into a hook checks the hook's exit status, and sets a built-in's method with `Object.defineProperty`.
- Enforced by: hand
- Evidence: `tests/tap.test.mjs`, search "a file Node 18.18 stopped at its limit, with no location field"
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-12-13: One kill of the test child's group left the watcher's sleep on macOS, and I ranked the wrong cause first
- What went wrong: CI on 3ce2610, pushed for PR 53, failed `tests/child.test.mjs` on both macOS jobs: a process was left in a child's group right after `tests/child.mjs` killed it. The same test had passed there at aa3d3da, so one passing CI run had hidden it. I ranked "macOS's ps lists a killed process for a moment" as the likely cause from a probe run on Linux only, which left nothing in 1200 runs, and offered a 100 ms wait as a fix. A probe on macOS (PR 59, 300 runs of each case) showed the leftover was the watcher's sleep, alive for up to 333 ms: the group kill came while the watcher was forking it and passed over it. The wait would not have fixed it and could have hidden a broken kill. Then my first version of the fix killed until `kill(-pid, 0)` failed, for up to 50 ms, and a timing run here showed every child paying the whole 50 ms: that check succeeds on a zombie, and this Linux container's pid 1 left the killed processes as zombies past 300 ms. The fix now in place kills the group again, at least a millisecond apart, for at most 10 ms. The killGroup tests drive it with a stand-in kill, which can't make the race happen, so I ran a loop on macOS and Ubuntu (PR 61, 300 runs of each case on Node 22 and 24): nothing was left in any run. That loop also showed my comment and test name wrong for macOS: they said "every millisecond", but there a 1 ms wait often lasted several.
- Why: I reasoned about a macOS failure from Linux evidence, and a test that checks for a race passed once on macOS, which I took as a pass. I wrote the stop condition from what the call is documented to mean, without timing it here.
- Rule going forward: when a test fails on one system only, don't rank a cause or offer a fix until a probe on that system has shown which candidate holds; a probe on another system shows nothing about it, and the report says so. A test that checks for what a race could leave is run in a loop, a few hundred times, on each CI system before a single pass counts. A fix that waits or retries is checked against how long the leftover really lives, and a stop condition that asks the kernel is timed on each system it runs on, zombies included.
- Enforced by: test: tests/child.test.mjs, killGroup kills the group again, at least a millisecond apart, until it is gone, at least twice, for at most its limit
- Evidence: `tests/child.mjs`, search "the kernel's group kill passes over a process still"
- Status: open

## 2026-12-13: A stand-in process id of 1 let a mutant kill every process, and the machine restarted three times before I looked
- What went wrong: in round 12 on PR 53, the cloud machine restarted three times while I ran hand mutants of `dev/mutants.mjs`, each time as the mutant that made stopRuns call the real `process.kill` in place of the test's stand-in came up. The test gave its runs process ids 1, 2 and 3, so that mutant sent SIGKILL to -1, every process the test could signal. I reran it twice, taking the restarts for the environment's, before I read what it did.
- Why: I picked stand-in ids for readability and didn't ask what the real call would do with them if the code under test ever reached it. After the first restart I looked at the machine, not at the mutant that was running.
- Rule going forward: a test that gives a stand-in for a call that signals or ends processes by id gives it ids that no process can have, so code that reaches the real call by mistake stops nothing. When a run of mutants ends without output or the machine restarts during one, read what the mutant that was running does before running it again.
- Enforced by: hand
- Evidence: `tests/mutants.test.mjs`, search "the real process.kill would stop nothing. With 1, 2 and 3 it sent SIGKILL"
- Status: open

## 2026-12-13: Stopping my mutant script left its test run going
- What went wrong: in round 12 on PR 53 I stopped my scratch mutant script (a python script that ran `tests/mutants.test.mjs` once for each hand mutant of `dev/mutants.mjs`) several times. Each time, its current test run and what that run had started kept going until I stopped them by pid or group.
- Why: the script stopped what a run left only once the run had ended. It didn't stop the run when the run timed out or when the script itself was stopped, and at first it didn't give each run a group of its own to stop.
- Rule going forward: a script that runs mutants or old code that starts processes starts each run in a group or session of its own, and stops what the run left when the run ends, when it times out and when the script itself is stopped, saying how many groups it stopped. This is the second time the rule of "My mutant runs and a probe left the test watcher running" was seen.
- Enforced by: hand
- Evidence: `PLAYBOOK.md`, search "the groups that the run's children made for themselves"
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-12-13: The mutant runner left its stopped runs' temp folders, and its test passed only when the stop came early
- What went wrong: CI on aa3d3da, pushed for PR 53, failed `tests/mutants.test.mjs` on Ubuntu Node 22 and macOS Node 24: `dev/mutants.mjs` stopped with SIGTERM left `tap-test-` folders that its run's tests had made in the runner's temp folder. The leak had been there since the runner's stop handler came in (4a5d118). Its test stopped the runner after a fixed 500 ms, so it passed whenever the run's tests had made no folder yet. A fresh review of my fix then found that the stop's folder removal could throw while a test's child still wrote in the folder; rmSync's own maxRetries doesn't cover that on Node 22, where it retries only the last rmdir and not what was made meanwhile. Two of my hand mutants of the fix also hung a new test for 300 s each: it waited on the stopped runner with no limit, and a synchronous removal ran against a writer that never stopped.
- Why: the test waited a fixed time instead of for the state it was there to check, and the runner gave its runs no temp folder of their own, so nothing it owned held what a stopped test file couldn't remove.
- Rule going forward: a test of a cleanup first waits, with a limit, until what is to be cleaned up is there, and fails if it never shows: never a fixed pause before the step it tests. Every wait in such a test has a limit. A program that stops a child mid-run gives it a temp folder inside one it removes. A removal that can race a writer is tried against a real writer on each CI Node version before it is relied on, and where a race can't show a part of it (a pause, a cap), a test gives it a stand-in that fails on purpose.
- Enforced by: test: tests/mutants.test.mjs, the runner stopped with SIGTERM leaves no test run going and no folder
- Evidence: `dev/mutants.mjs`, search "rmSync's own maxRetries tries again only to remove the emptied folder, not"
- Status: promoted to PLAYBOOK "Starting a child process in a test"

## 2026-12-13: The watcher's test expected dash's exit 127, and macOS's sh gave 126
- What went wrong: CI on 25e3bba, pushed for PR 53, failed one test on both macOS jobs. `tests/child.test.mjs` expected exit 127 for a missing command run under the new watcher in `tests/child.mjs`, and macOS's sh gave 126. I wrote the test and the code's comment from dash and bash 5, the only shells here.
- Why: I took the exit code from dash and from the POSIX rule, and didn't read the new test for what each system CI runs does differently. The open lesson on CI's Windows jobs named paths, file names, signals and line ends, not what a system program like `sh` returns.
- Rule going forward: before a push, read each new or changed test for what differs on each system CI runs, what a system program such as `sh` or `ps` prints and exits with included. Where the code needs one result on every system, it makes that result itself instead of taking the program's. A session without one of those systems says so in its report, and the work isn't done until CI's jobs there pass. This is the second time the rule of "Tests written and run only on Linux failed on CI's Windows jobs" was seen.
- Enforced by: test: tests/child.test.mjs, a child under the watcher keeps its own pid, output, exit code and signals, and leaves nothing running
- Evidence: `tests/child.mjs`, search "missing path in CI (Node 22 and 24, PR 53), where dash and bash 5 give 127."
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-12-13: My mutant runs and a probe left the test watcher running
- What went wrong: hand mutants of `tests/child.mjs` that break the watcher's kill left its loop running after each run: 18 processes after round 9 and 21 then 14 watcher groups in this round, all stopped by their group ids. I also ran the watcher script once in my own shell's group, where its kill could have reached that shell.
- Why: my scratch mutant runner didn't stop what a mutant left, and I ran the probe without a group of its own, which the watcher needs.
- Rule going forward: a mutant runner for code that starts processes stops what each mutant left before the next one and says how many it stopped. Run a script that kills its own group only in a group of its own.
- Enforced by: hand
- Evidence: `tests/child.mjs`, search "whole group with SIGKILL, itself with it, once the command's parent is no"
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-12-13: The WSL run passed --test-timeout to a node too old to have it
- What went wrong: Codex's review of PR 53 on 5aa25d3 found that the WSL script always passed `--test-timeout`. Node has that option only from 20.11.0 and 21.2.0, and an older node stops at it with "bad option" before it runs a test. The owner's WSL runs Node 18.19.1, and the PLAYBOOK said the WSL run needs only 18.18. So the release check's WSL run would have failed on the owner's own machine. In round 7 I had checked that `--import` works on Node 18, but not `--test-timeout`, which commit 4a5d118 added to the same line.
- Why: I checked one option of the line against the oldest node it runs on and took the rest from Node 22 and 24, the versions CI and this session have. No Node 18 could be run here.
- Rule going forward: before code relies on a Node option or behavior, check it on every Node version the code says it runs on, CI's and the oldest one the docs name (Node 18.18 in WSL), each option of a command line on its own. Where a version can't be run, read that version's source at its tag, say in the report that it was read and not run, and ask the owner for a run on their machine. This is the second time the rule of "Node 24 doesn't stop a whole test file at --test-timeout" was seen.
- Enforced by: test: tests/tap.test.mjs, the WSL script runs without --test-timeout on a node that has none, and says so
- Evidence: `dev/tap.mjs`, search "Codex's review of PR 53 found this on Node 18.20.8"
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-12-13: Test children in a group of their own outlived their killed test file
- What went wrong: commit 4a5d118 started each child of `tests/child.mjs` in a process group of its own, so `killGroup` could stop what the child left. Codex's review of PR 53 on 5aa25d3 found that this put the child out of reach of a kill sent to the test's group: a test file stopped at its limit left its children running. My fix wrapped each child in a shell watcher, and a fresh review of the fix found that a caller asking for `detached: false` would have had the watcher kill the caller's own group, the test runner with it.
- Why: I added the group for one cleanup and didn't ask what else had reached the child through its parent's group. The watcher's first version didn't ask which group its own kill would reach.
- Rule going forward: when a process gets a group of its own, name what stopped it before (a kill of its parent's group, its parent's exit) and give it something that still does, with a test that kills the parent alone and with its group. A kill sent to a whole group is checked against every way the code can start that group, including an option a caller may pass.
- Enforced by: test: tests/child.test.mjs, a child is stopped once its test process is killed, alone or with its group
- Evidence: `tests/child.mjs`, search "review of PR 53 (5aa25d3) found that a child then outlived a test file that"
- Status: open

## 2026-12-13: A full test run in the background ran in the wrong folder and found no tests
- What went wrong: fixing Codex's findings on PR 53, I started two full runs at once with `cd <repo> && (run 22) & (run 24) &`. The first `&` put the `cd` in the background with the first run, so the Node 24 run started in the shell's own folder and found 0 tests. I saw it only when I read its counts.
- Why: I joined two background runs on one line and took the `cd` to cover both.
- Rule going forward: each background run gets its own `cd` inside its own parentheses, or an absolute path. Before a run's result is read, check that its test count is the one a full run has.
- Enforced by: hand
- Evidence: the Node 24 run's own counts, 0 tests, in this session on 2026-12-13
- Status: open

## 2026-12-13: The gate refused an edit after a record, as the installed gate didn't know main's script
- What went wrong: in Q249 (branch `claude/q249-wsl-bash-tests-dd5370`) I ran the lookup and the `--checked` record, then made the first Edit with no `Lessons checked:` line in the reply. The installed gate denied it: the record doesn't count when "that repo's dev/lessons.mjs isn't this plugin's". I wrote the line and retried.
- Why: I read PLAYBOOK "Working with the lessons gate" step 1 as "with a gate newer than 0.4.0 the record is enough". A gate counts the record only when the repo's script hashes to a release it knows. Main's `dev/lessons.mjs` is newer than every installed release (0.4.0 to 0.7.0 in the plugin cache), so no installed gate knows it.
- Rule going forward: in this repo, while main's script differs from the installed plugin's release, write the `Lessons checked:` line in the reply's text before the first gated call of a turn, as well as the record.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "that repo's dev/lessons.mjs isn't this plugin's". Seen again in the same session: the first Edit after a new turn began, made after a record with no line, was denied the same way.
- Status: promoted to PLAYBOOK "Working with the lessons gate"

## 2026-12-12: I edited a test file while my own mutant run read it
- What went wrong: on PR 53 a full run of `node dev/mutants.mjs` was about two thirds through when I changed `tests/tap.test.mjs` to catch a mutant it had shown alive. The runner reads that file for each mutant, so the mutants after the edit ran a different test file from those before it. I saw it right after the edit, stopped the run by its pid, and did not count its results.
- Why: I went from reading the run's results to the fix without checking that the run had ended. The runner's header said not to change `dev/tap.mjs` while it runs, but named no other file.
- Rule going forward: while a run reads a file, don't edit that file or one the run starts or imports. Wait for the run to end, or stop it first and start it again from the top. This is the second time the rule of "A baseline test run read the hook while it was being edited" was seen.
- Enforced by: hand
- Evidence: `dev/mutants.mjs`, search "or their tests while it runs"
- Status: promoted to PLAYBOOK "Editing files"

## 2026-12-12: Tests written and run only on Linux failed on CI's Windows jobs
- What went wrong: CI on 87ffb39 failed 5 tests in `tests/tap.test.mjs` on Windows. They wrote paths with `/` where Node writes `\`, made a file name with a tab, sent `SIGTERM` and expected the signal back, and expected a rerun's lines with no CR. On Windows Node doubles each backslash in a TAP location, a process sent a signal ends with exit 1, and a rerun printed an uncaught error's lines with CRLF.
- Why: this session runs on Linux only, so no test I wrote was run on Windows before the push. I didn't read the new tests for what differs on Windows.
- Rule going forward: before a push, read each new or changed test for a path separator, a file name, a signal and a line end, and build each with `node:path` or a branch on `process.platform`. In a session with no Windows, the report says the tests were not run on Windows, and the work is not called done until CI's Windows jobs pass.
- Enforced by: hand
- Evidence: `tests/tap.test.mjs`, search "a file run again on its own has each CR before a newline taken out, and the note counts them"
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-12-12: Node 24 doesn't stop a whole test file at --test-timeout, and CI's Node 24 jobs failed on it
- What went wrong: CI on 87ffb39 failed the real `localTestRun` test and the WSL script test on Node 24. A test file that never ends was not stopped at `--test-timeout`. The release check would have waited for its 90-minute limit. The tests and PLAYBOOK step 10 assumed `--test-timeout` stops a whole file, as it does on Node 22.23.5, where I wrote and ran them.
- Why: Node 24.0.0 made `--test-timeout` apply to each test only (Node's CHANGELOG, "improve --test-timeout to be per test", pull request 57672). CI runs Node 22 and 24, and I ran the tests on Node 22 only before the push.
- Rule going forward: before a push, run the tests on every Node version CI uses. A limit or a behavior of Node that the release check relies on is checked on each of those versions with a real run, not taken from one version.
- Enforced by: hand: the test "fileLimit stops each test file that runs past its limit, and only such a file" checks the release check's own limit, not that the tests ran on each version
- Evidence: `dev/tap.mjs`, search "improve --test-timeout to be per test"
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-12-12: CI's ESLint found 5 errors the release check had skipped
- What went wrong: on PR 53 I pushed 4a5d118 and 87ffb39 with ESLint never run on them. The release check said SKIPPED, as ESLint isn't installed without `npm ci`, and I reported that skip as known. CI's ESLint job then failed with 5 errors: three unused names, an unused argument, and a control character in a regular expression in `dev/crash-corpus.mjs`.
- Why: I read the skip as a gap of this clone, not as a check the change had not passed. Installing ESLint here needs the owner's yes, and I didn't ask for it before the commit.
- Rule going forward: a check the release check skips has not passed. Before a commit, run ESLint, or ask the owner's yes to install it (`npm ci --ignore-scripts`). If it still can't run, the report says the change was never linted, and the push waits for CI's ESLint before the work is called done.
- Enforced by: hand
- Evidence: `dev/crash-corpus.mjs`, search "the class leaves out the newline and space to DEL"
- Status: open

## 2026-12-12: Six mutants lived, as no test reached what they broke
- What went wrong: on PR 53 the full mutant run after the third review of round 4 found six mutants the tests passed on: a run output too long to read not named, an empty TAP saved for it, a file run again outside a process group, what it left not named, and two in printable's parts. The mutants had been written in that review, but no full run had ended: I stopped the first, and a restart of the machine stopped the second. One test reached the rerun only through localRerun's own default run, which the release check never uses, as localTestRun passes its own.
- Why: I counted a mutant as covered when I wrote it, before a run had shown a test fail on it. And no test went through the path the release check takes for these parts.
- Rule going forward: a mutant counts only once a full run has ended and shown a test failing on it. A test for a part of the release check goes through the call the check makes (localTestRun), not a helper's default. Where the corpus can't reach a part because Node cuts its input (Node 22.23.5 splits a file's output into lines of at most 65,536 characters and cuts a failing test's error at 10,000), a test with a real run reaches it, and says which limit.
- Enforced by: test: tests/tap.test.mjs, a line longer than a part of printable is shown whole, and an emoji across a part's end is kept
- Evidence: `tests/tap.test.mjs`, search "it splits a file's"
- Status: open

## 2026-12-12: A mutant lived because a fix moved the guard it broke
- What went wrong: on PR 53 the full mutant run found one mutant the tests passed on: it took out the "--" before the file in the WSL rerun script. The test of a name that starts with "-" was run alone against it and passed. A fix earlier in the round had the script run the file's real path, which starts with "/", so the "--" could no longer change anything. The guard had moved to the "./" before the name given to realpath.
- Why: the fix changed the line the mutant was written for, and I ran only the mutants of the new code, not the ones whose text the fix touched.
- Rule going forward: after a fix changes a line a mutant changes, run that mutant before the full run. If it lives because the fix moved the guard, write the mutant against the new guard, and say in the list why the old one can't matter.
- Enforced by: hand
- Evidence: `dev/mutants.mjs`, search "script_no_dot_slash"
- Status: open

## 2026-12-12: The check's line left out Node's todo count
- What went wrong: on PR 53, while adding the failing todo tests to the report, a probe on Node 22.23.5 showed that a run whose only test was a failing todo test read "0 pass, 0 fail, 0 skipped". Node had printed "# tests 1" and "# todo 1". The line hid that the run had a test at all.
- Why: the line was written from the counts the earlier tests used, which always had "# todo 0", and no test compared the line with Node's own counts.
- Rule going forward: a result's count line shows every test count the tool printed that is not 0, so the counts add up to its tests. A corpus test works the line out again from the tool's own count lines for every run and compares it.
- Enforced by: test: tests/crash-corpus.test.mjs, each run's report is every failing entry whole, then every other "#" line, then the stderr
- Evidence: `dev/tap.mjs`, search "const todoCount = counts.todo ?"
- Status: open

## 2026-12-12: The PLAYBOOK said where a logged line shows, with no run that showed it
- What went wrong: on PR 53 the PLAYBOOK said a line a test logs comes before that test's own entry, so it shows under the failing test before it. The third fresh review of round 4 said this was not so. A probe on Node 22.23.5 showed that Node prints a logged line as soon as it arrives, and a test's entry only when the test ends. So a line can come before the entries of earlier tests too, and a line one file logged showed under a failing test of another file.
- Why: I wrote the sentence from the order of one run, and ran no case with a slow test or a second file.
- Rule going forward: before a doc says where a line of output shows, run a probe that changes what could change the order (a slow test, a second file, a crash after it) on the Node version the repo names. Write only what the probe showed.
- Enforced by: hand
- Evidence: `PLAYBOOK.md`, search "a line that one file logged as it loaded showed under a failing test of another file"
- Status: open

## 2026-12-12: A process a test file left running outlived the release check, and my first test of the fix hung
- What went wrong: on PR 53 the third fresh review of round 4 found that a process a test file started and left running outlived the release check's run, and each file run again. spawnSync's time limit kills only the process it started. In my first test of the fix, the leftover `sleep` held the stdout pipe the run read, and spawnSync waited for it, so the test hung.
- Why: the runs were started with spawnSync alone. My test let its leftover process share the run's pipe, which the release check's own runs don't do, as their output goes to files.
- Rule going forward: a check that runs other code runs it in a process group of its own. Once the run ends, it names and stops every process left in that group. A test of this gives its leftover process no pipe of the run's, as the real runs write to files.
- Enforced by: test: tests/tap.test.mjs, groupSpawnSync passes on how the command ended and stops every process it left running
- Evidence: `dev/tap.mjs`, search "export function groupSpawnSync"
- Status: open

## 2026-12-12: Most saved mutants no longer matched the code, so they tested nothing
- What went wrong: on PR 53 the mutants I ran in round 4 lived in a scratch script outside the repo, made from a copy of `dev/tap.mjs` at one point. After the third fresh review's fixes, most of their text was no longer in `dev/tap.mjs`, and nothing had checked it since they were made.
- Why: the list sat outside the repo with no test, so it was checked only once, against code that kept changing.
- Rule going forward: the mutants of a script live in the repo (`dev/mutants.mjs`). A fast test checks that each one's text is in the script exactly once. The runner runs the script unchanged before the mutants and again beside the last of them, so a test that fails under load is not counted as a catch.
- Enforced by: test: tests/mutants.test.mjs, each mutant changes text that is in dev/tap.mjs exactly once
- Evidence: `dev/mutants.mjs`, search "export function misplaced"
- Status: open

## 2026-12-12: The header rule passed every case I wrote, and failed 435 of 3000 generated runs
- What went wrong: on PR 53 the third fresh review of round 4 found that a printed "# Subtest: X" line could be taken for Node's header of a later entry with the same title. Then a failing test showed under the wrong header, or a printed line was hidden. Each of my cases held one such line in one place. A property test that builds 3000 nested runs from a fixed seed found 435 that the old code got wrong.
- Why: I wrote the cases from the layouts I pictured. No test built runs from every mix of nesting, repeated titles and printed look-alike lines, and checked them against a rule written apart from the code.
- Rule going forward: a rule that pairs lines in a stream, such as a header with its entry, gets a property test. It builds random runs from a fixed seed, with repeated names and look-alike lines at every depth, and checks every pairing against an oracle written apart from the code. It must fail on the old code before the fix is trusted.
- Enforced by: test: tests/tap.test.mjs, property: every marked "#" line is in a failed run's report, and the headers are those the rule names
- Evidence: `tests/tap.test.mjs`, search "20261212"
- Status: open

## 2026-12-11: A new part of the report had no real run in the corpus, so two mutants of it lived
- What went wrong: on PR 53 the report gained a section for "#" lines that no failing test or crashed file is shown with. Mutants that dropped a passing subtest's lines from it, or hid the lines after a failing parent or todo test, passed every test. No run in the corpus had a line in that section, and the unit test held only lines before those entries.
- Why: I added the section's unit test from the lines I thought of, and counted 0 such lines in the corpus as a fact about Node rather than a gap in the cases.
- Rule going forward: when a new part of a result is built, the corpus gets real cases for every way the input can reach it (here each kind of test that prints, before and after a crash), and a mutant of that part must fail a corpus test as well as a unit test. A count of 0 for a part is a gap to fill, not a result.
- Enforced by: test: tests/crash-corpus.test.mjs, a line no failing test or file is shown with is in the other section, once
- Evidence: `dev/crash-corpus.mjs`, search "const PRINTERS = {"
- Status: open

## 2026-12-11: A corpus rebuild dropped 256 saved runs, and no test saw it
- What went wrong: on PR 53 the second fresh review of round 4 found that the corpus rebuild in commit ada2c90 had dropped 256 runs saved at 55d148b: runs of cases whose files I had changed, and of 4 cases no longer built. The rule was that a saved run is never removed, and the corpus test passed.
- Why: the build matched saved runs to the cases it builds now, so a run of a changed or removed case had nowhere to go. The test counted the runs in the file as it was, and never compared it with the corpus in the repo's history.
- Rule going forward: a file that must only grow has a test that checks every version of it in the repo's history is still in it, and the script that writes it stops before it writes one that lacks a saved entry. An entry that no longer fits is kept, marked as an earlier version, not dropped.
- Enforced by: test: tests/crash-corpus.test.mjs, every run in every earlier version of the corpus is still in it
- Evidence: `dev/crash-corpus.mjs`, search "problems, nothing was written"
- Status: open

## 2026-12-11: The report still left out lines, as my tests checked only the parts I chose
- What went wrong: on PR 53, after the user asked for every cap to be lifted, the report still left out each failing test's YAML (its stack, an assertion's expected and actual values, a crashed file's exit code), blank error lines, `#` lines that no failing test was shown with, the runner's stderr, and every line of a run stopped at its time limit. The second fresh review of round 4 found them. The corpus oracle checked only names and `#` lines, so it passed.
- Why: I lifted the caps I knew of and checked those parts. Neither the oracle nor any test built the whole report from the raw output and compared it line by line, so a part the report never showed was not missed by anything.
- Rule going forward: a test of "nothing is left out" builds the whole result from the raw input, every part of it, and compares the result line for line. A line of the input that the result doesn't show must be one the rule names, such as Node's own counts, and the test says so.
- Enforced by: test: tests/crash-corpus.test.mjs, each run's report is every failing entry whole, then every other "#" line, then the stderr
- Evidence: `tests/crash-corpus.test.mjs`, search "each shown here only"
- Status: open

## 2026-12-11: The release check was built to report a hanging file, but passed no time limit
- What went wrong: on PR 53 the report was built to show a file stopped by `--test-timeout`, and the corpus held such runs. The fresh review found that the release check never passed `--test-timeout`, so a file that never ends held the check with no end. It also found that a crashed file run again could be another file whose path ends the same way, or a file outside the repo through a link, that it was not stopped when it ignored SIGTERM, and that output too long for one string threw instead of being shown or kept. A printed "Subtest: X" line between a parent's subtests gave a failing test inside it the wrong name.
- Why: I tested the TAP reader and the rerun with TAP from runs I made by hand with the flag. I ran the release check end to end only with a crashed file, never with a file that hangs, so its own command was not tested.
- Rule going forward: a tool that runs a command has a test that runs that command as the tool builds it, on a small repo, with a pass, a failure, a crash and a hang in one run, and checks the whole result. A file named in a tool's output is found by the full path the output gives, and checked against the repo's real path before it is run.
- Enforced by: test: tests/tap.test.mjs, the release check's node --test run stops a file that never ends, and runs each crashed file again
- Evidence: `dev/tap.mjs`, search "export const TEST_TIMEOUT_SECONDS = 1800;"
- Status: open

## 2026-12-11: The WSL script quit before reading its file list, so two tests failed now and then
- What went wrong: while rerunning the tests for PR 53, the two tests of the WSL script with no node on its PATH failed now and then. The check read as "wsl did not run" where a skip was expected. With no node, `LINUX_SCRIPT` exited before it read its stdin, so `spawnSync`'s write of the file list failed with EPIPE when the shell had already quit. A list of 2.2 MB reproduced it 10 times in 10, and none in 20 after the fix. The bug was in PR 53's code before this round.
- Why: the script's no-node line exited at once, and the tests fed it a list of 11 bytes, which the pipe took before the shell quit unless the machine was busy.
- Rule going forward: a script given input on stdin reads all of it before any exit, and its test feeds it more than a pipe holds (over 64 KB). A test that fails now and then is first run again with a larger input or on a busy machine until it fails every time, before it is called noise.
- Enforced by: test: tests/tap.test.mjs, with no node, the WSL script reads its whole file list first, so a long list is still a skip
- Evidence: `dev/tap.mjs`, search "while read -r _; do :; done"
- Status: open

## 2026-12-11: The crash corpus passed while the report's caps hid reasons, and some case names said more than their runs held
- What went wrong: on PR 53 the corpus test passed on 1,116 real runs. The fresh review after it found that the report's caps (3 failing tests, 3 error lines, 4 `#` lines of 200 characters, and for a crashed file only the last run of `#` lines) still hid what failing tests and crashed files had printed. Some case names also said more than their run held: a file that exits loses the results of tests it had not reported, so a case named for a passing test before the exit had no such test in its TAP. No case covered a file stopped by `--test-timeout`.
- Why: I wrote the corpus test's oracle from the report's own design, "the last run of lines, with the lines before it counted", so it expected the cut report and could not see what the cut hid. I checked that each marker Node printed was in the report, but not that each case's run showed what its name said.
- Rule going forward: a corpus test's oracle works out the whole result from the raw output and shares no limit or rule of choice with the code it checks. The corpus build refuses a case that didn't crash or time out, and a case whose TAP doesn't show how its file ends where a passing test or a timeout must show (`SHAPE_SHOWS`). The corpus test checks again what each case's earlier file left in the TAP. The corpus covers every way a run can end, a timeout included. A report shows every line it was given, unless the user chose a cap.
- Enforced by: test: tests/crash-corpus.test.mjs, the corpus holds every case it was built with, each a real crash that shows what its id says
- Evidence: `dev/crash-corpus.mjs`, search "SHAPE_SHOWS"
- Status: open

## 2026-12-11: A property test passed while the reason it was about was dropped
- What went wrong: on PR 53 the property test for crashed files checked that every shown line was capped and printable, and that a shown stack frame came with its error. The rule it covered dropped a crashed file's reason in five shapes the review found, and the test passed on each. Its "exited" branch passed even when only a stack frame was shown.
- Why: I wrote the property from what the rule promised about a line's form, not from what the report is for, which is showing the reason. Its random input held no reason it could look for.
- Rule going forward: a property test puts a marker in the part of its input the result is about and checks that the marker is in the result, as "Parsing untrusted text" step 6 says. Its kinds of input cover every kind the real output has, as the corpus (`tests/crash-corpus.json`) shows them.
- Enforced by: test: tests/tap.test.mjs, property: every line since the last crashed file is shown in order, with the reason
- Evidence: `tests/tap.test.mjs`, search "REASON-"
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-12-11: The fix for R4-1 cut off a long uncaught error and a logged object
- What went wrong: fixing review finding R4-1 on PR 53 (commit 5e9d58f), I changed which `#` lines a crashed test file is shown with: its last line that is not indented, a closing brace or `Node.js vNN`, and the lines above it. The pre-push review found two outputs where that dropped the reason (R5C-1, R5C-2). A top-level `assert.deepEqual` whose diff ran past 4 lines lost its AssertionError line. A file that logged a multi-line object and then exited lost the object's fields. Its regex also took a line that starts with U+00A0 for an indented one (R5C-3).
- Why: I probed the order in which lines arrive, as "Parsing untrusted text" step 4 says, but not the kinds of text a file can print last. I wrote the new rule from a logged error with a stack and a syntax error.
- Rule going forward: before changing which lines a parser shows from another program's output, run a probe for each kind of output that can end it (here: an uncaught error with a long or multi-line message, a thrown string, an error with a cause, a logged object, a logged error, plain lines, an exit that prints nothing), and write a test from each probe's real output that fails on the old rule.
- Enforced by: test: tests/crash-corpus.test.mjs, every marker Node printed is in the report
- Evidence: `tests/tap.test.mjs`, search "a file that exited is shown whole, a logged object or an odd space included". Seen again on 2026-12-11: the fix for R5C-1 and R5C-2 (commit dff8d9d) passed my 23 probes and its tests, and the next review found five more outputs whose reason it dropped, such as `console.error('setup failed:', err)` before an exit. Each fix chose lines by their look, from probes I picked by hand. The user chose to show a crashed file's whole run instead, and the reason is now checked on 1,102 real runs built from every combination of ending, reason and what comes before (`tests/crash-corpus.json`).
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-12-11: An Edit that moved one line of the WSL script dropped the line after it
- What went wrong: fixing review finding R4-3 on PR 53, I moved the node check to the top of `LINUX_SCRIPT` in `dev/tap.mjs` with one Edit over the whole list. The new text left out the line that prints the node version. The test that the WSL script prints its version to stderr caught it.
- Why: I retyped the list around the line I moved, and ran the tests before reading the diff.
- Rule going forward: after an edit that moves a line, read `git diff` for that file and check it shows only that line moved, before running anything.
- Evidence: `tests/tap.test.mjs`, search "the WSL script prints only TAP to stdout"
- Status: open

## 2026-12-10: The Write tool wrote a unicode escape as its character, in a PR description and a scratch script
- What went wrong: on PR 53, after the entry below, I wrote the PR description with the Write tool, and its escape for U+2028 came out as the raw character, which GitHub showed as a line break. Review round 2 found it (R2-5). A scratch script I wrote the same way had its escapes for two dashes turned into the dashes; a non-ASCII scan found that. The entry below was also marked promoted with no step changed.
- Why: the escape is likely turned into its character in the tool call's text, before a shell or the file sees it: it happened with the Write tool, which runs no shell. I had taken the heredoc for the cause, and marked that lesson promoted without writing its step.
- Rule going forward: never type a unicode escape (a backslash, `u` and hex digits) in a tool call's text, in any tool; build its backslash with `String.fromCharCode(92)` in a script and scan the file for non-ASCII characters after. A lesson is marked promoted in the same change that writes its step.
- Evidence: review round 2 (R2-5) in PR 53's description; this entry's commit, which also adds the step. Seen again on 2026-12-11: I typed the escape for U+00A0 with the Write tool in a scratch probe for PR 53, and rebuilt that string with `String.fromCharCode(160)` before it ran. The same day I typed two more in a read-only `grep` for dashes; the non-ASCII scan beside it covered that check.
- Status: promoted to PLAYBOOK "Editing files"

## 2026-12-10: Seven rules of the TAP reader had no case that failed without them
- What went wrong: on PR 53 I reported 31 mutants of `dev/tap.mjs`, each caught. Review round 2 made one mutant per rule, and 7 passed every test: the escape rules for parent names, for the lines before a crash and for quoted values, the todo check on the escaped title, the WSL output's cleanup, the WSL script's cleanup and the file check's indent.
- Why: I made mutants for the rules I had just written, not for every rule the reader holds, and counted those as the whole.
- Rule going forward: before saying a parser's rules are each pinned, list every rule in the code (each replace, check and branch) and run one mutant for each, as "Parsing untrusted text" step 3 says.
- Evidence: commit d2eba4d's message (20 mutants, one per rule, 0 survived), and review round 2 in PR 53's description.
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-12-10: The release check's crashed-file rule was built from three TAP runs, and a fourth order broke it
- What went wrong: on PR 53 I read where Node's TAP puts a crashed test file's output from three runs, and wrote that a passing test ends the lines before it. Review round 2 ran a file that logs, passes a test and then exits. Its lines came before its passing test, so the report dropped them and showed the next file's line instead.
- Why: none of my three runs had a file that passed a test of its own before it crashed, and I took the order I saw for the rule.
- Rule going forward: before a parser rule rests on the order in which another program writes its output, run a probe for each shape that could change that order (here: a file whose own tests pass before it fails, slow and fast tests, logs before and during tests), and write a test from each shape's real output.
- Evidence: commit d2eba4d, `tests/tap.test.mjs`, search "a crashed file that passed a test first". Seen again in review round 3 (R3-1 in PR 53's description): the fix for that order took an earlier file's error line as the crashed file's. Seen a third time in review round 4 (R4-1): a passing test's t.diagnostic lines, and what a file prints after its tests end, come after its entry and were taken as the next crashed file's.
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-12-10: A test's U+2028 escape was written into the file as the raw character
- What went wrong: on PR 53's branch I appended tests to `tests/tap.test.mjs` with a quoted heredoc in the Bash tool, on Linux. One string held an escape for U+2028, and the file got the raw character instead. The test still passed. The non-ASCII scan after the edit found it, and a byte-level script put the escape back before the commit.
- Why: I wrote text with backslashes through a heredoc, against PLAYBOOK "Editing files" step 1, as its lessons came from Git Bash and this shell was Linux.
- Rule going forward: text that holds a backslash goes into a file through the Edit or Write tool on every system, Linux included, and the file is scanned for non-ASCII characters after the edit.
- Evidence: commit 1052131, and this session's scan of `tests/tap.test.mjs` before it.
- Status: promoted to PLAYBOOK "Editing files"

## 2026-12-02: A wait for a PR bot's answer stopped at once on items older than the request
- What went wrong: on PR 44 (Q143) my scratch PowerShell wait for Codex's answer to "@codex review" (posted 02:32:26Z) reported FOUND two seconds after it started, on a +1 from 02:08:45Z and a comment from 02:05:29Z. It printed them as `12/03/2026 02:08:45`: pwsh's `ConvertFrom-Json` had made the dates DateTime values, and `[datetimeoffset]::Parse` of that text read them as local time (EST), five hours late. A second version would also have stopped on Codex's in-progress `eyes` reaction.
- Why: I parsed the API's timestamps in pwsh instead of comparing the strings GitHub sends, and I filtered on the bot's name without reading which reactions it uses for "started" and "done".
- Rule going forward: a script that waits for a GitHub event compares the API's ISO timestamps as strings (in `--jq`) or parses them as UTC, and matches only the answer it waits for (a `+1`, a comment, a review), not a bot's "in progress" reaction. Run it once with a short limit before the real wait, and check it reports nothing older than its start.
- Evidence: this session's run: the first wait printed `reaction +1 12/03/2026 02:08:45` as FOUND for a request made at 02:32:26Z.
- Status: open

## 2026-12-02: The release check's node --test failed and named no test
- What went wrong: on `claude/q143-antigravity` the release check (19:52 to 20:02) reported `node --test` as FAIL with only `operator: '==', | diff: 'simple' | }`. Run alone right after (20:02 to 20:06, TAP reporter), the suite passed: 557 tests, 0 fail. Which test failed in the release check can't be found now.
- Why: the release check keeps only the last 3 lines of a failed check's output, and I did not keep the full output of its `node --test` run.
- Rule going forward: when the release check reports `node --test` failed, run `node --test --test-reporter=tap` saved to a file before anything else, and name the failing test from it. If that run passes, run the release check again, and treat a second failure as a test to name and fix, not as noise.
- Evidence: commit 08924ab, whose dev/release-check.mjs kept only the last 3 lines of a failed check's output ("out.slice(-3)"). The report now shows every line.
- Status: promoted to PLAYBOOK "Reading a failed release check"

## 2026-12-02: A review round's fixes went in before the reviewed state was saved
- What went wrong: on `claude/q161-readme-ranges-bfaf10` I applied round 1's fixes without first copying the reviewed docs. The verify round's brief had to quote the old and new lines instead of diffing against a saved copy.
- Why: I had recorded "Running a review round" as checked, but did not read its step 3 again when the reviewer reported.
- Rule going forward: before the first edit that answers a review round, copy the changed folders and docs outside the repo, for a docs change of a few lines too.
- Evidence: `dev/release-state.md`, search "The reviewed state was not saved before the round 1 fixes"
- Status: promoted to PLAYBOOK "Running a review round"

## 2026-12-02: A reviewer started a second release check beside the session's own
- What went wrong: on `claude/q161-readme-ranges-bfaf10` the session's release check was running in the background when the docs reviewer started another in the same worktree, then said it stopped it before it printed anything. The session's own test checks passed.
- Why: I started the release check after the reviewer, and its brief did not say that test runs were off limits.
- Rule going forward: a reviewer's brief says not to start `node --test` or the release check while the session's own test run is going, or the session starts its run after the reviewer reports.
- Evidence: `dev/release-state.md`, search "The reviewer also started"
- Status: open

## 2026-12-02: The root README kept release ranges at 0.4.0 and 0.5.0 after later releases
- What went wrong: on `claude/q161-readme-ranges-bfaf10`, a task about one stale range in `README.md` turned up four. The two for a kept earlier script still ended at 0.4.0 at tags v0.6.0 and v0.7.0. My rewrite of the standing release step then left out the range on the README's line about the gate, which the docs reviewer found.
- Why: the standing step in `dev/release-state.md` names the places to edit one by one, and named neither range for a kept script. I wrote my new list from the places I had just read or changed.
- Rule going forward: before a release commit, and when editing a release step's list of places, search the README and what ships for the shape of a release range (`0.2.0 to`, with and without backticks) and for "moving up from", and read each hit against what it describes. Don't rely on a list of places.
- Evidence: `dev/release-state.md`, search "RS-A-releasefingerprint"; `README.md`, search "any release from 0.2.0 to 0.7.0"
- Status: open

## 2026-12-02: A change to the lookup's output was tested in one test file, and 29 tests in three others broke
- What went wrong: on `claude/q151-lookup-cap-015d79` I changed what `node dev/lessons.mjs <words>` prints (one line per open lesson, no title, the top 5). Before the release check I ran only `tests/lessons.test.mjs`. The release check then failed 29 tests in `tests/hardening.test.mjs`, `tests/property.test.mjs` and `tests/lint.test.mjs`, which parse the lookup's two-line form: the title line, then the rule after four spaces.
- Why: I searched one test file for the old output and took the others to test other modes.
- Rule going forward: before changing what a mode of the script prints, search every test file for that mode's calls and for its output's shape (such as `^ {4}` or `shown;`), and list each test that pins it before the first edit.
- Evidence: the release check of 2026-12-02, 02:24 to 02:34 local: "node --test on Linux: WSL, v18.19.1: 496 pass, 29 fail, 23 skipped"; `tests/hardening.test.mjs`, search "['--full', 'long']"
- Status: open

## 2026-12-01: A scratch copy of a worktree carried its .git file, and a scratch commit and tag hit the real repo
- What went wrong: for the 0.6.0 release PR I copied the worktree `.claude/worktrees/release-0.6.0` to a scratch folder with robocopy `/XD .git` to try the release-tag tests there. In a worktree `.git` is a file that points at the main repo, not a folder, so `/XD` kept it. `git init`, `git commit` and `git tag v0.6.0` in the copy then acted on the real repo: commit 92e3061 "scratch" on `claude/release-0.6.0` and a local tag `v0.6.0`. Neither was pushed. I deleted the tag and moved the branch back with `git reset --soft` to the base commit, which left the release changes staged.
- Why: I took `/XD .git` to leave git out of the copy, and ran git commands there without checking which repo they would use.
- Rule going forward: a scratch copy of a worktree excludes `.git` as a file too (robocopy `/XF .git` with `/XD .git`), and before any git command in a copy, `git rev-parse --git-dir` must name a folder inside the copy.
- Evidence: `dev/release-state.md`, search "scratch copy carried the worktree's .git file"
- Status: open

## 2026-12-01: The gate's wait for a call's record was sized from probes of one or two calls per message
- What went wrong: 0.5.0's gate waited 4 s for the current call's record, a figure set from Q92's probes, which timed records against their own timestamps in messages of one or two calls. In live sessions it denied calls as not found: 7 in the Supervisor's transcript and 2 in this session's on 2026-12-01, one of them this session's own Edit of the gate. Probes of 2.1.333 on `claude/gate-wait-message-end` showed why: Claude Code writes all of a message's records only once the message has streamed, so a call that a long Write follows has no record for as long as the Write takes.
- Why: the probes measured how late a record came, not what event writes it, and no probe put more content after the call in the same message.
- Rule going forward: before sizing a wait for a record another program writes, find with a probe the event that writes it, and include the shapes that delay that event: here a call followed in its message by more calls, a long Write and long text. Size the wait from that event, not from lags measured in the shapes at hand.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "its message, the call's among them, only once the whole message has"; `dev/release-state.md`, search "the lessons gate's wait for the call's record ends with the message"
- Status: promoted to PLAYBOOK "Relying on a record another program writes"

## 2026-12-01: The template's lessons check fit its budget only with the default topic words
- What went wrong: on `claude/q122-review-rounds-c2b78a`, the Limit line got longer, and "The lessons check" in the playbook template came to about 1502 tokens, over its 1500 budget. I cut it to 1499 with the template's own four topic words, and the size test passed. The setup e2e on `node-app` put in five longer words and `--doctor` warned again at about 1502. Main had left 8 tokens of room.
- Why: the test lints the template as shipped, with its default words, but setup replaces them, so a repo's section is larger.
- Rule going forward: a template change that makes "The lessons check" longer keeps at least the room main left under its budget, measured with five topic words of seven letters, not only with the default words. Measure both before the setup e2e.
- Evidence: the setup e2e `node-app` run of 2026-12-01 (turn 2), `--doctor`: "section "The lessons check" is about 1502 tokens, over its budget of 1500"; `tests/lint.test.mjs`, search "the templates, as setup copies them, lint with no size-budget finding"
- Status: open

## 2026-12-01: A wait for other heavy runs matched its own command line
- What went wrong: on `claude/q122-review-rounds-c2b78a`, before the release check, I started a background loop that ran `Get-CimInstance Win32_Process | Where-Object CommandLine -match 'release-check|boost'` until it found nothing. Its own `pwsh -Command` line held that pattern, so it would never end. I saw it only when a count gave 11, and stopped it. Another session's waiter, a `while` loop with the same pattern, was still running then.
- Why: the check the brief gives is meant to be run once by hand. Put in a loop, the loop's own process and its shell wrappers hold the pattern too.
- Rule going forward: a loop that waits until no process matches a pattern runs from a PowerShell script file and leaves out its own processes and other waiters: build the pattern from parts so its text isn't in any command line, and drop lines that hold the script's name or `Get-CimInstance`. Print what matched and the count before trusting that it will end.
- Evidence: this session's run at 09:04 local on 2026-12-01: a count of 11 matches, one of them the waiter's own `pwsh -NoProfile -Command`.
- Status: open

## 2026-11-29: Gated edits after a resume went out with a note or no text, again
- What went wrong: on `claude/gate-evidence-in-call`, after the session was resumed from a summary, three messages that edited `SECURITY.md`, both READMEs, both `hooks.json` files, `CHANGELOG.md` and `tests/gate.test.mjs` held a note to the user or no text, not the `Lessons checked:` line alone, against PLAYBOOK "Working with the lessons gate" step 1. A fourth, an edit of `dev/release-state.md` that fixed a time, held a note, after this entry was written. The gate passed each one, as the turn already held a line. This is the second time the rule of "Gated edits went out in messages whose text was a note to the user" was seen.
- Why: the harness asked for a few words to the user on what I was doing, and I put them, or nothing, in the message with the next edits, taking the turn's earlier line as enough.
- Rule going forward: a note to the user goes in a message with a read or a test run, and each message with a gated edit holds the line alone, as step 1 says, later in the same turn too.
- Evidence: `PLAYBOOK.md`, search "as the only text of the message that makes the call"
- Status: promoted to PLAYBOOK "Working with the lessons gate"

## 2026-11-29: A backslash pair in a Bash tool command reached bash as one, inside single quotes too
- What went wrong: on `claude/gate-evidence-in-call`, a script given to `node -` through a quoted heredoc in the Bash tool wrote the gate's two new deny texts with their backtick escapes gone, and the gate failed to load (`SyntaxError: Unexpected identifier 'node'`). PLAYBOOK "Editing files" step 1 already said to use the Edit or Write tool for text with a backslash.
- Why: I took a quoted heredoc to pass its text as it is. In this Bash tool it doesn't: `printf '%s\n' 'two backslashes: \\ end'` printed one backslash, and `node -` given `'a\\b'` in a quoted heredoc got a string of length 2.
- Rule going forward: as "Editing files" step 1 says, text with a backslash goes into a file through the Edit or Write tool. In the Bash tool, single quotes and a quoted heredoc don't keep a backslash pair either.
- Evidence: the two probes in Why, run in the Bash tool on 2026-11-29; the fix, a script written with the Write tool that builds the backslash with `String.fromCharCode(92)`.
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-29: The plan for a longer wait named one kind of call it slows, and the suite showed a second
- What went wrong: on `claude/late-record-wait-4s`, the plan for the gate's 4 s wait said that a call whose record comes late waits longer, and that single calls don't change. The suite, timed on main's tree and on the change, showed a second kind: a call that over 1 MB of later records follow is found only by the last look, the one that reads the whole window, so it now waits 4 s, not 1.3 s. One growth test's 9 timed runs each took the whole wait.
- Why: I worked out the cost from what the wait is for, late records, and not from the code: I didn't list which looks can find the call and when each runs. "Counting the search limit in code points let text past V8's slow-search threshold" says to time the worst input at a new limit, which I did, but not which inputs reach it.
- Rule going forward: before a plan states what a longer wait or a raised limit costs, read the code for each way out of the loop it bounds, and name the inputs that take each one. Then time the suite on the base commit and on the change, test by test (each test's `duration_ms` in TAP), before the cost is reported as known.
- Evidence: `dev/release-state.md`, search "RS-A-q94-early-window"
- Status: open

## 2026-11-29: Gated edits went out in messages whose text was a note to the user
- What went wrong: on `claude/late-record-wait-4s`, after the session was resumed from a summary, seven gated edits (of `CHANGELOG.md`, `SECURITY.md`, `dev/release-state.md` and the plugin README) went out in messages whose text was a note to the user, with no `Lessons checked:` line or with the line after the note, against PLAYBOOK "Working with the lessons gate" step 1. The gate passed each one, as the turn already held a line.
- Why: notes on what was running came during long test runs, and I put each one in the message with the next edit. A pass from the gate showed nothing wrong, as it checks the turn, not the message.
- Rule going forward: before each gated edit, check that the message's only text is the line, even when the turn already holds one. A pass from the gate doesn't show the step was followed. A note goes in a message whose call the gate doesn't check (a read, a test run).
- Evidence: `PLAYBOOK.md`, search "as the only text of the message that makes the call"
- Status: promoted to PLAYBOOK "Working with the lessons gate"

## 2026-11-29: A baseline test run read the hook while it was being edited
- What went wrong: on `claude/late-record-wait-4s`, a background run of `tests/gate.test.mjs`, started to time the suite on main's hook, was still going when the first two edits of the wait went in. For a moment the hook named `POLL_UNTIL` before it defined it, so it threw and let the call through. "time: here-doc tags that never close are read in linear time" failed on that copy (expected the lookup deny, got a pass), and the run's 116 s can't stand for main's hook.
- Why: the tests start the hook from the working tree for each case, so an edit during a run changes what the rest of the run tests. I started the run and went on to the edit without waiting for it to end.
- Rule going forward: while a test run that reads a file is going, don't edit that file. Run a baseline in the background from a copy of the repo at the base commit, or wait for it to end before the first edit.
- Evidence: `tests/gate.test.mjs`, search "here-doc tags that never close are read in linear time"
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-26: A retry put text before the Lessons checked line twice
- What went wrong: in Q93, while fixing review round 6, a message with three Edits had a paragraph and then the `Lessons checked:` line as its text, against PLAYBOOK "Working with the lessons gate" step 1. The retry, meant to send the line alone, again had a paragraph before it, with two Edits. No record of either message holds the line: each holds an empty thinking block and one whose signature holds the word "narration", with a note and no line (lines 70981 and 71020; 71020 names the words only as a mention). So the gate hook denied the later Edits of each. The next message held only the line, recorded as a text block (line 71044), and its Edit ran. The first Edit of each of the two messages went through, INFERRED as its own record landed late: the installed gate is a copy from before Q93 (its deny has 0.4.0's text), so it has the pass-through Q93 fixes. Seen a third time on 2026-11-26, after the rule was promoted, in the Codex docs fix: a message with five Edits had a note on a probe's results, then the line, as written. Its record holds a "narration" block with the note alone, ending in two line feeds, and no text block (line 73279). The first Edit ran and the other four were denied.
- Why: each time, a note to the user on what came next went into the message that made the calls, as it does in messages without a gated call. HYPOTHESIZED, not checked: the paragraph is why the text was recorded as narration and the line dropped. The open lesson's line 65216 is a "narration" block too, and it starts with a line written alone.
- Rule going forward: when a deny or a step needs a note to the user, write it in a message that makes no gated call, then send the line alone with the calls.
- Evidence: `PLAYBOOK.md`, search "Text written before the line in the same message has at times been recorded"
- Status: promoted to PLAYBOOK "Working with the lessons gate"

## 2026-11-26: A Lessons checked line written alone was recorded as thinking
- What went wrong: in Q93, the line was the only text of a message with five Edits, as PLAYBOOK "Working with the lessons gate" step 1 says. The transcript recorded it as a thinking block, and the message held no text block, so the gate denied four of the edits. The first went through, INFERRED as its own record landed late, the pass-through Q93 fixes. Tried: the five calls' records and results (lines 65217 to 65233). Stopped there, as the file records no time at which a line was written.
- Why: CONFIRMED from the transcript (lines 65215 to 65221): the message's records are two thinking blocks and five calls, and the second thinking block starts with `Lessons checked:`. Its length is RULED OUT as the cause: of the 87 text blocks that start with the line in the session's transcript up to line 65,296, five are over 300 characters (up to 2,273), and the other thinking block that starts with it is 96. Why it was recorded as thinking is not known.
- Rule going forward: a line written alone can still be lost. After the gate hook denies a call for the line, read how the message was recorded (its text and thinking blocks) before naming a cause, then write the line again alone and retry.
- Evidence: `PLAYBOOK.md`, search "as the only text of the message that makes the call"
- Status: promoted to PLAYBOOK "Working with the lessons gate"

## 2026-11-26: Three claims in round 6's record went past the sources they named
- What went wrong: in Q87 (e28b921), review round 7 found three lines of `dev/release-state.md` that their own sources contradict. RS-D-q87-commit-wording said "Twelve places" next to a `git grep` that prints 14 lines. The round 6 bullet said the deadline was lowered to 400 ms "as `tests/gate.test.mjs` does", and the tests lower it to 1 ms. Its F4 said "in each case on record" the thinking held no line, and transcript line 28030 is a thinking record that holds only a line. Seen again in round 8 (0e83484): round 7's record named the lint's leads for this lesson from a run made before a later change to the step one of them was against, so it answered a lead the lint no longer gives.
- Why: CONFIRMED by rerunning the grep, reading the tests and reading line 28030. The count left out two lines the grep prints without saying so. Round 6's probe says "as tests/gate.test.mjs does" of the variable that lowers the deadline, not of its value. "Each case" was said of the cases round 6 listed, not of a search of the records. Round 8's was CONFIRMED by running `node dev/lessons.mjs --lint --leads --all` at 0e83484.
- Rule going forward: before a record line gives a count next to the command that finds it, says what another file does, or says "each" or "only", run that command, read that file or search the records, and write the claim from what that shows, naming anything it leaves out.
- Evidence: `dev/release-state.md`, search "besides the 0.4.0 CHANGELOG entry"
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-26: A playbook step for the gate's denies covered two of its three reasons
- What went wrong: in Q87 (741a338), step 2 of "Working with the lessons gate" said to do the lookup and the line again after any deny, "whatever its reason names". Review round 6 found the gate's third reason, `REASON_LATE`, for a turn with more commands than it can read in time, which only a new turn clears: doing both again in the same turn was denied again. Seen again in round 7 (e28b921): the fix said only that this deny clears in a new turn, and there a retry without the lookup and the line was denied again, in both tools.
- Why: CONFIRMED with round 6's probe and the hook, which calls `deny(` at three places. The step was written from the two reasons Q87 changed, taken from the diff, not from the hook's list of denies. Round 7's was CONFIRMED with its probe (L7a) and, in Codex, with this session's copy of it (L8a).
- Rule going forward: before a doc line or a step says what to do after a gate deny, search the hook for each `deny(` call and check the line against each reason it can give.
- Evidence: `PLAYBOOK.md`, search "clears only in a new turn"
- Status: promoted to PLAYBOOK "Writing a message about a result"

## 2026-11-26: Three review rounds each found a cause the deny's checks left out
- What went wrong: in Q87, the deny's sentence for a deny that comes back named what to check. Round 1 found two causes it left out, round 2 three more, and round 3 three more: a commit that ran and failed, a subagent's report starting a turn, and `Set-Location -Path:..`. Each time the advice hung on the agent's own count of what had used up the line and the lookup. Round 4 then found a path where the step itself fails: in Codex, a lookup run at once with the call, in one code cell, doesn't count for that call, as the gate reads a Codex command only once it has ended. The same came back in PLAYBOOK "Working with the lessons gate" step 2 (Q87 rounds 6 to 8): each fix listed what starts a new turn, and each next round found one more thing that doesn't, such as a message that comes in while the session works.
- Why: CONFIRMED from the three rounds' probes: the gate has more paths to the same deny than each round listed, and a list of causes is only as good as the paths probed.
- Rule going forward: when a message tells the reader what to do after a result, give first a step that works whatever the cause, and list causes to check only for when that step fails. Probe that the step clears the result on each path found.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "If this deny comes back, do both again as above."
- Status: promoted to PLAYBOOK "Writing a message about a result"

## 2026-11-26: The new deny named one cause for a deny that comes back, and two others bring it back
- What went wrong: Q87's first wording (6c00b22) told the session that a deny coming back after the lookup and the line meant the line didn't reach the reply's text. Review round 1 found two other causes, each shown with a probe: a commit or push in between uses up both, and a lookup run from a subfolder runs another `dev/lessons.mjs`, which doesn't count.
- Why: CONFIRMED: the wording was checked against the one case that led to Q87, the denies of an Edit whose message went out as thinking, and not against each path in the gate that gives the same deny.
- Rule going forward: before a deny, a hint or a doc tells the reader what a result means, list each path in the code that gives that result and check the claim against each one with a probe. Name what the reader can check, rather than one cause.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "If it still comes back, check that the lookup finished before the call started"
- Status: promoted to PLAYBOOK "Writing a message about a result"

## 2026-11-26: A comment named older copies of the gate that never existed
- What went wrong: in Q87 (6c00b22), the hook's comment on `OLD_REASONS`, the tests' labels and the release state said it also covered the reasons without OFF "from the copies before" 0.4.0. Review round 1 found no such copy: all 29 commits that touch the hook, from 1ef561b on, hold OFF.
- Why: CONFIRMED with `git log` on the hook and a search of each commit's copy for OFF. The claim came from the shape of the old list, not from the history.
- Rule going forward: a comment or doc that names earlier versions of a file is checked against `git log -- <file>` and the text of each commit's copy before it is written.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "0.4.0's two texts, the out-of-time text main had from Q82 until Q93"
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-26: The release state cited transcript records by their 0-based index
- What went wrong: Q87's release-state section (6c00b22) cited the hook's three denies as records 58293, 58337 and 58379. Those were indexes into the split lines from a `node -e` script. The file's lines are 58294, 58338 and 58380, so a reader who opens a cited line finds the record before it. Seen again in Q93 review round 2 (134d106): `dev/release-state.md` gave lines 1 to 66,728 for a read of 66,727 lines, as its script counted the empty piece after the last line feed. Two of round 1's probes split the transcript with Node's readline, which also ends a line at CR, U+2028 and U+2029, where the gate ends one at LF only, so the first probe's 114 unparsed lines were pieces of such records.
- Why: CONFIRMED: the script printed `k`, the index, not `k + 1`. Round 2's were CONFIRMED by the reviewer's recount, and by `node -e` on Node v26.13.1, where readline gives six lines for `a`, U+2028, `b`, U+2029, `c`, LF, `d`, CR, `e`, CR LF, `f`.
- Rule going forward: a script that reads a transcript or log splits it on LF only, as the gate does, never with readline. A record it finds is cited by its 1-based line number, with no line for the empty piece after the last LF: the script prints `k + 1`. Read each cited line back by that number before writing it down.
- Evidence: `dev/release-state.md`, search "lines 58294, 58338 and 58380"
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-25: Round 2's here-doc lookups were timed only from places that move forward
- What went wrong: in Q83's review round 2 fix (8e29a91), `look.brace` searched for `}` again only when a search began before the last one's start, and the timing test tried only `<<${` repeated, where each search starts past the last. Review round 3 found nested tags, whose searches start before the last one's, and a tag that failed at the line's end, which `hereDocs` scanned again from each `<<` inside it. Each kept the gate reading past the 10 second hook timeout (16 seconds at 3.45 MB, 18 seconds at 160 KB), and the release record had called the tag's other scans linear.
- Why: CONFIRMED: the search was timed from one way its next call starts, and the scan that failed was never timed from inside the text it had read. This is the second time the rule of "Q83's first psKind read a long expression again at each escape" was seen.
- Rule going forward: a parse or a search that goes on across calls is timed before the commit, with one long input for each place it can stop and each place its next call can start from: past the last start, before it, and inside what the last call read. Each is followed by thousands of the calls that resume it.
- Evidence: `tests/gate.test.mjs`, search "The last three fail on round 3's reviewed gate"
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-25: A gate deny that named the lookup was for a missing line
- What went wrong: in Q83, after round 3's code reviewer handed back its report, five Edits of the hook were denied with the gate's lookup reason. A lookup had run in that turn. The session ran it again, was denied again, and took the gate to be at fault. Its `Lessons checked:` line was in its thinking only, never in its reply's text. After this entry was written, two Edits of `PLAYBOOK.md` were denied the same way. The next one, after a line written in the reply's text, passed. Then a second commit in a row was denied with a line in text, as the commit before it had used up the lookup. In Q87 round 4's fix (the Q87 session's transcript, lines 61717 to 61997), three messages that held a paragraph and then the line were recorded with the paragraph as thinking and without the line. The gate denied 9 of the first two messages' 11 calls. The line written alone, in the next message, was recorded as text, and its 9 calls and the third message's 13 passed. Q87's review round 2 had shown that a new turn, which a hand-back starts, uses up the lookup as well as the line.
- Why: CONFIRMED from the transcript and the installed gate's code. In this repo the deny names the lookup when either the lookup or the line is missing. A subagent's hand-back starts a turn (its record's `origin.kind` is `peer`), and the gate takes only a task notification as a wake-up that goes on with the turn before, so the line was needed again. The gate's `verdict` also clears the line and the lookup after each commit or push to a gated repo.
- Rule going forward: when the gate denies a call in this repo, check both the lookup and a `Lessons checked:` line in the reply's text just before the call, not in thinking. After a subagent's hand-back or another session's message, write the line again before the next gated call. A commit or a push uses up both, so run the lookup and write the line again before the next gated call.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "? REASON_LINE : cut ? NOT_WHOLE[cut] : REASON_LOOKUP"
- Status: promoted to PLAYBOOK "Working with the lessons gate"

## 2026-11-25: A copy of the old hook went through a pipe, against a PLAYBOOK step
- What went wrong: in Q83's round 3, the fail-before copy of 8e29a91's hook was made with `git show` piped to `Set-Content -NoNewline`, and its hash differed from the blob's. "Running a test against old code" step 1 names that very command as one not to use. Step 2's hash check caught it, and the copy was made again from a copy already checked.
- Why: CONFIRMED: PowerShell splits a native command's output into lines, and `-NoNewline` joins them with nothing between. The lookup before the work used words about editing the hook, so it never printed that section.
- Rule going forward: as "Running a test against old code" steps 1 and 2 say, copy an old file with a byte-exact redirect, or from a copy already checked, and check its hash before using it.
- Evidence: `PLAYBOOK.md`, search "Not `| Set-Content -NoNewline`, which joins the lines"
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-11-25: A saved review state made with git archive lacked 27 of 62 files
- What went wrong: in Q83, round 4's saved review state was first made with `git archive` of 10ee20c. It lacked 27 of the 62 tracked files: `dev/`, `tests/`, `CLAUDE.md` and the others only development uses. A check of each file's blob hash found them missing, and the state was written again from each blob.
- Why: CONFIRMED: `git archive` leaves out the paths `.gitattributes` marks `export-ignore`, and here those are the files a reviewer needs most.
- Rule going forward: save a review state by writing each file that `git ls-tree -r <rev>` lists from its blob, as bytes (`git cat-file blob`, read by Node), not with `git archive`. Then check each file as "Running a test against old code" step 2 says, and count the files against the tree.
- Evidence: `.gitattributes`, search "/tests export-ignore"
- Status: promoted to PLAYBOOK "Running a review round"

## 2026-11-25: Two inline scripts with backslash quotes broke in the PowerShell tool
- What went wrong: in Q83's round 3, a `node -e` script given in a double-quoted PowerShell string and holding `\"` failed before node ran it, and a `gh --jq` filter holding `\"\"` in a single-quoted string failed to parse. Each was redone: the script as a file written with the Write tool, the filter without the backslashes.
- Why: CONFIRMED in pwsh 7.7.0: a backslash escapes nothing there. In a double-quoted string the `"` after it ends the string ("The string is missing the terminator"), and in a single-quoted one the backslash is passed on as typed.
- Rule going forward: in the PowerShell tool, write a `"` inside single quotes as it is, with no backslash. A script that needs both kinds of quote, for `node -e` or `--jq`, goes in a scratch file written with the Write tool.
- Evidence: probes in pwsh 7.7.0 on 2026-12-06, 08:45 local: `$s = "a\"b"` fails with "The string is missing the terminator", and `'a\"b'` prints `a\"b` (length 4).
- Status: open

## 2026-11-25: A mutant script read every mutant as passing, as Node 26 prints spec into a pipe
- What went wrong: in Q83, `mut2.mjs --tests` ran the gate tests on six mutants of the new `psKind` and reported that each passed them all. The script counted TAP's `not ok` lines, and Node 26 prints the spec reporter even into a pipe, so it found none. One of those mutants, run alone through its nearest test, failed it.
- Why: CONFIRMED: `node --test` in Node 26.13.1, piped, printed the spec reporter's lines and no `not ok` line. The script had no check that it found a result at all.
- Rule going forward: a script that reads `node --test` output names the reporter it parses (`--test-reporter=tap`), and reports no result when it finds no count line (`# pass N`). Before a mutant is called a survivor, run its nearest test alone against it and read the result.
- Evidence: `dev/release-state.md`, search "prints the spec reporter into a pipe"
- Status: promoted to PLAYBOOK "Writing a script that reports a result"

## 2026-11-25: Q83's first psKind read a long expression again at each escape
- What went wrong: the first `psKind` kept a cache per word, but when it had stopped at a `.`, a `[` or a `:`, it read the last expression again from its start at each later escape. One 144 KB PowerShell call kept the gate reading for 20 seconds, past the hooks' 10 second timeout, so the tool would have run it. A timing script found it after the fix was written, before any commit.
- Why: CONFIRMED: the cache kept where the expression started, not how far it had read. The gate's 6 second deadline looks at the clock between steps of `tokenize`, and this cost was inside one step.
- Rule going forward: a parse that goes on across calls is timed before the commit, with one long input for each place it can stop (here a `.`, a `[`, a `:`, a quoted string, a `$( )`, a variable name), each followed by thousands of the calls that resume it. A cost inside one step of `tokenize` gets its own timing test, since the deadline doesn't bound it.
- Evidence: `tests/gate.test.mjs`, search "a PowerShell word with many escapes after an expression is read in linear time"
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-25: A check chain ran none of its steps and exited 0
- What went wrong: after the desktop app restart, Q83's heavy checks were rerun with `pwsh -File chain.ps1 -Only mut2-tests,mut-final,...`, the command the hand-over note gave. It finished in a second with exit code 0 and ran no step. Read as a result, it would have looked like every check passed.
- Why: CONFIRMED: `pwsh -File` passes `-Only a,b` as one string, `"a,b"`, so no step name matched it, and the script didn't check that a chosen name matched a step.
- Rule going forward: a script that runs a chosen subset of its steps fails when a chosen name matches no step. After it ends, its log is read for each chosen step's start and end before any result is used.
- Evidence: `dev/release-state.md`, search "passes `-Only a,b` as one string"
- Status: promoted to PLAYBOOK "Writing a script that reports a result"

## 2026-11-25: The Codex timeout run's planned proof, a ref on a local remote, never came
- What went wrong: Q83's one billed Codex run was to show a push the timed-out hook would have denied landing on a bare remote. Codex ran the push, but git couldn't reach the remote from Codex's `workspace-write` sandbox, though the run named it with `--add-dir`, so no ref was written. The run's command item, which holds git's own output, settled the question instead.
- Why: INFERRED: the sandbox. Checked outside Codex: `git ls-remote origin` worked from the same repo. Inside the sandbox it was not run again, as that takes another billed run.
- Rule going forward: before a billed run whose proof is a side effect outside the run's workspace, pick a proof the tool's own log records too (its command item, the hook's own log), and say in the script which one counts if the side effect doesn't happen.
- Evidence: `dev/release-state.md`, search "which the run had planned as its proof"
- Status: promoted to PLAYBOOK "Before a billed run"

## 2026-11-25: The WSL release check failed a growth test once, and kept only its name
- What went wrong: in Q79's release check after review round 2, `node --test` under WSL failed "time: reading a commit-heavy turn grows linearly", which had passed in the check before it. The check prints only a failing test's name, so the failed run's times were lost. Ten reruns under WSL, five on the new gate and five on main's, all passed, with ratios of 3.5 at most against the limit of 8.
- Why: HYPOTHESIZED, and it can't be checked without the lost times: the test takes its ratio past a fixed cost of about 110 ms, and the quarter run is only about 85 ms past it, so one slow run of either lifts the ratio past 8.
- Rule going forward: when the release check fails a timing test, run that test alone at once, 5 times on the new code and 5 on the old, and record each ratio in `dev/release-state.md` before calling it noise. A second failure of the same test gets its margin past the fixed cost widened, test first.
- Evidence: `dev/release-state.md`, search "RS-T-commitheavy-wsl"
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-24: A macOS hang that passed on its rerun was logged as a one-off, and it hit four runs
- What went wrong: after PR 17 merged, a hook child killed at 60 s on macOS CI was logged in `dev/release-state.md` as a one-off flake, because the rerun of that job passed. Two earlier runs held the same kill on their first attempt, rerun until green and recorded nowhere. PR 18's first attempt hit it twice more: seven kills in four runs.
- Why: only the one failed log was read. `gh run list` shows a run's last attempt, so the earlier failures looked green. CONFIRMED: the first attempts of runs 45329972975 and 45445923714 failed on macOS only, with the same kill.
- Rule going forward: before a CI failure that passed on a rerun is logged as a one-off or a flake, read the failed jobs of the first attempt of each recent run that has more than one (`gh api repos/{owner}/{repo}/actions/runs/<id>/attempts/1/jobs`), and compare what the failed tests share: system, helper, input size. A failure seen in more than one run gets its cause found and a test-first fix, not another rerun.
- Evidence: run 45517513781, attempt 1; `dev/release-state.md`, search "recurring, not a one-off"
- Status: open

## 2026-11-24: The template's Limit paragraph was committed before its setup e2e
- What went wrong: in phase 4, c3de3b9 changed the "Limit:" paragraph of the playbook template and was committed before any setup end-to-end run of that template. The run came after the commit. 476565c skipped the same run in Q40.
- Why: the paragraph went in with the hook's docs, and was taken as a docs line, not a template change. CONFIRMED: the step 6 run had passed before the paragraph changed, and none ran between the change and the commit.
- Rule going forward: any change to a file under `plugins/*/templates/`, a paragraph that isn't a step included, gets the setup e2e before the commit that holds it. Before staging, list the changed template files with `git status`.
- Evidence: commit c3de3b9; `dev/release-state.md`, search "committed before its setup e2e"
- Status: promoted to PLAYBOOK "Changing the setup skill or templates"

## 2026-11-24: LESSONS.md went past its budget, and Evidence was cut to fit
- What went wrong: in Q40, LESSONS.md reached its 16,000 token budget, so the Evidence of several promoted lessons was shortened, and a new lesson put it over again. The user said to raise the budget instead.
- Why: the user, from Q39's research (not recorded in this repo, not checked here): sessions read lessons through a lookup and `--section`, which keep their own budgets (2,000 and 1,500), so the whole-file budget capped a read no session makes.
- Rule going forward: never cut Evidence or close a lesson to meet the whole-file budget. A lesson closes as PLAYBOOK "The lessons check" step 6 says: only when a test or a tool enforces its whole rule. Commit ab9834e (on the user's word, 2026-11-24, later that day) put "a test or a tool" in that step in place of this lesson's first "only when a test".
- Evidence: `plugins/lessons-learned/templates/lessons.mjs`, search "lessons: 24000"
- Status: open

## 2026-11-24: Template step 3 had the session put a section's name in a shell command
- What went wrong: Q41's step 3 said to run `--section "<name>"` with a PLAYBOOK heading. Codex's security review of PR 16 found that a heading like `$(touch marker)` runs in the shell first. Three review rounds missed it.
- Why: CONFIRMED by a probe: `--check` accepts such a heading, and double quotes still expand `$()`. The rounds checked the script's parsing, not what a step tells the session to type.
- Rule going forward: a step or printed hint never has a session put repo text (a heading, title or path) in a command. It gives a value the script makes safe, such as a number. A review of a new step asks what the session will type.
- Evidence: `tests/lessons.test.mjs`, search "step 3 never puts a name in a command"
- Status: open

## 2026-11-24: A fail-before run of tests/lessons.test.mjs ran the new script, so every new test passed
- What went wrong: for Q40 and Q41, a fail-before run with `LESSONS_SCRIPT` passed all 13 tests on the old script, the new ones too.
- Why: CONFIRMED: that file never read `LESSONS_SCRIPT`, unlike the other script test files, so every fail-before run of it ran the new script.
- Rule going forward: when a new test passes on the old copy, first check that the test file reads `LESSONS_SCRIPT` before trusting the result.
- Evidence: `tests/lessons.test.mjs`, search "const SCRIPT = process.env.LESSONS_SCRIPT"
- Status: open

## 2026-11-24: A fix for errors lost among leads was tested through --json, which has no print cap
- What went wrong: round 1's fix kept errors ahead of leads, and its test read `--lint --leads --json`. Round 2 found the text output, which prints 100 findings sorted by file and line, still showed no error past 100 leads.
- Why: CONFIRMED: `lintLines` caps and sorts what it prints; `--json` lists every finding, so the test could not see the cap.
- Rule going forward: a test for what a user reads checks the text output, not only `--json`, where the two differ (a cap, an order, a summary line).
- Evidence: `tests/lint.test.mjs`, search "the print cap is 100 findings"
- Status: open

## 2026-11-24: A compare against local main read a branch that was behind the release
- What went wrong: to find which version added the stale-path errors in two other repos, I ran the script from `git show main:...`. It had no `--lint`, so it printed its usage, and my count of ERROR lines read 0. I nearly reported that 0.4.0 gave none of them.
- Why: CONFIRMED: local `main` was at a5c9e5b, and `git log main..7d59289` listed the 0.4.0 release commit. This worktree never moves local `main`; `origin/main` was at 1f95a46.
- Rule going forward: to compare with a release, use its tag (`v0.4.0`), or `origin/main` after a fetch, not local `main`. Read the old run's output before counting lines in it.
- Evidence: `dev/release-state.md`, search "v0.4.0 already gives three of them"
- Status: open

## 2026-11-24: An exit code printed inside an echo was the exit of a command substitution
- What went wrong: `node ... > out; echo "$(basename "$r"): exit $?"` printed exit 0 for v0.4.0's `--lint` on a repo with errors, so `--lint` looked like it had changed its exit code.
- Why: CONFIRMED: `$?` in that line is read after `$(basename ...)` runs, so it was basename's exit. Saved right after node, the exit was 1 in all three versions.
- Rule going forward: save a command's exit code on the next statement (`e=$?`), before anything else runs, a `$(...)` in the line that prints it included.
- Evidence: in Git Bash, `false; echo "$(true) $?"` prints 0.
- Status: open

## 2026-11-24: A continue in the pairs loop skipped the reset at the loop's end
- What went wrong: to keep a promoted lesson from being paired with its own section's steps, I added a `continue` in the loop over the items `--pairs` compares. The loop zeroes `count[j]` and `sameCommand[j]` at its end, so the `continue` left them set and the item was never compared again. A new fixture listed no pairs at all, even with the cutoff at 0.
- Why: CONFIRMED by reading the loop: the reset sits at the end of the body, after the pair logic, and I didn't read past the line I changed.
- Rule going forward: before adding a `continue` or an early `return` inside a loop in `dev/lessons.mjs`, read the rest of the loop's body for state it resets or records. Skip the work with a condition instead.
- Evidence: `plugins/lessons-learned/templates/lessons.mjs`, search "Not a `continue`: count[j] and sameCommand[j] are reset below."
- Status: open

## 2026-11-24: Phase 3 was built in a second worktree this session can't edit
- What went wrong: I cut phase 3's branch into a new worktree, `q5-phase3`, so Auto-fix could still push to PR 14 here, and had a subagent build it there. When I came to tune it, the worktree hook refused every edit from this session, since the files were in another worktree. I removed the worktree and checked its branch out here, after a rebase I had to do over.
- Why: the session runs in its own isolated worktree, and its hook refuses writes to any other one. I hadn't checked that before choosing where the work would go.
- Rule going forward: a second branch is built in this session's own worktree: commit or push the first branch, then switch with a clean tree. Don't start a worktree for work this session will edit.
- Evidence: `dev/release-state.md`, search "Phase 3 was built in a subagent"
- Status: open

## 2026-11-23: A node -e edit to the lint fixture left a bare quote in a JS string
- What went wrong: for Q32 I changed the `STEP3` fixture in `tests/lint-fixtures.mjs` with a `node -e` script. The new text's backslash was lost on the way to the file, so the file no longer parsed, and the script reported "ok". Seen again on 2026-11-24 in phase 3 (a scripted edit matched nothing twice) and in Q40 (an inline `node -e` read script lost a regex backslash).
- Why: I broke "Editing files" step 1. A text replace never parses what it writes.
- Rule going forward: as "Editing files" step 1 says, text with a backslash goes through the Edit or Write tool, also for a quick edit. After any scripted edit to a `.mjs` file, import it once (`node -e "import('./<file>')"`) before going on.
- Evidence: `tests/lint-fixtures.mjs`, search "const STEP3 ="
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-23: run-live.ps1's new options were committed without running them through the script
- What went wrong: I added `-Marketplace` and `-Resume` to `run-live.ps1` after typing the same Codex commands by hand, and the commit said they were the commands that ran. Review found two bugs a single run would have shown: `-Marketplace .` was resolved after the script moved into the test repo, so it named the repo, and the cache line used `USERPROFILE`, which Linux and macOS don't set, so the script stopped before the reply.
- Why: the hand-typed run used absolute paths from the checkout, so I took the script's version as the same and checked only that it parsed.
- Rule going forward: a change to an e2e script is run through the script before it is committed, with a fake for the billed tool on `PATH` (a `codex.cmd` that prints its arguments), and once with each environment variable it reads unset.
- Evidence: `dev/e2e/run-live.ps1`, search "Codex's home is CODEX_HOME"
- Status: promoted to PLAYBOOK "Before a billed run"

## 2026-11-23: The 0.4.0 Codex setup run tested the released plugin, not the one installed from the checkout
- What went wrong: for the 0.4.0 end-to-end run I installed the Codex plugin from this checkout with the `-c` marketplace override, then ran `run-live.ps1`. `codex exec` refreshed the GitHub marketplace when it started and put main's copy back, 26 seconds after the install. Codex built `node-app` with the old script and reported "matches the plugin fingerprint", so its reply looked like a pass.
- Why: the override covered the install commands only, and nothing checked which copy the run used. Only the fingerprint in the repo afterwards showed it.
- Rule going forward: a Codex run that tests a copy installed from here passes the same marketplace override to `codex exec` (`run-live.ps1 -Marketplace`), and the check afterwards names the plugin version the run read (the cache folder and the skill paths in its log), with the fingerprint in the repo.
- Evidence: `dev/e2e/run-live.ps1`, search "-Marketplace points"
- Status: promoted to PLAYBOOK "Before a billed run"

## 2026-11-23: The Codex gate's command was never run in the shell Codex starts hooks with
- What went wrong: the live Codex runs found that the gate never denied. Codex runs a hook through the session's shell, pwsh here, and pwsh prints a job table before the gate's JSON, so Codex let every call through. The command had been tested only under cmd. Two paid runs went by before I read the source, and a third tested a flag the source settled.
- Why: RS-H-codexhook read the source path for a session with no shell (`%COMSPEC% /C`) and took it as the only one. The tests start the command through cmd alone.
- Rule going forward: before shipping a hook command, find in the tool's source which shell runs it on the user's machine, the branch their setup takes and not the fallback, and run the command there with a real payload, checking that stdout holds only the hook's JSON. When a live run doesn't behave, replay its real input locally before spending another run.
- Evidence: `dev/release-state.md`, search "RS-A-codexhookshell"
- Status: open

## 2026-11-23: A control run asked Codex to edit a file the test repo doesn't have
- What went wrong: the first control run for RS-H-codexlive asked Codex to edit `README.md` in `full-app`, which has none. The edit failed for that reason, and the run tested nothing.
- Why: I wrote the prompt from memory of what a repo usually holds, not from the test repo's listing.
- Rule going forward: before a billed run whose prompt names a file in a test repo, list the repo and name a file that is there.
- Evidence: `dev/e2e/make-test-repos.ps1`
- Status: promoted to PLAYBOOK "Before a billed run"

## 2026-11-23: Allowing diff in the e2e runs did not let the session diff the template
- What went wrong: to fix RS-T-e2ediff I added `Bash(diff:*)`, `Bash(head:*)` and `Bash(wc:*)` to `run-setup.ps1`'s allow list and reran `old-script-app`. The diffs were refused again, and the paid run was spent.
- Why: release-state said adding `diff` to the list would settle it, and I took that as known. A Bash command that reads a path outside the session's folders is refused even when its command is allowed; a probe with Haiku in a scratch folder showed it, and `--add-dir` lets it through.
- Rule going forward: before changing a headless run's permissions to fix a refused call, reproduce the refusal in a cheap probe (Haiku, a scratch folder, the same flags) and check that the change lets it through. Then rerun the paid scenario.
- Evidence: `dev/e2e/run-setup.ps1`, search "--add-dir $plugin"
- Status: promoted to PLAYBOOK "Before a billed run"

## 2026-11-22: The old-script-app test repo had held the plugin's own script since 0.3.0
- What went wrong: `make-test-repos.ps1` makes `old-script-app` by changing the script's usage line with a `Replace`. Its search text, `[--check | --all | <word>...]`, has not been in the script since 0.3.0 added `--stale`, so the `Replace` changed nothing and the repo got the plugin's own script. The scenario that should test "other version" tested a matching fingerprint for two releases. It was found while adding `release-app` in phase 1b.
- Why: a PowerShell `Replace` that finds nothing returns the text unchanged with no error, and no step checked that the fixture differed from the template.
- Rule going forward: a script that builds a test fixture by changing a template checks that each change happened (the text differs after the replace, or the search text was found) and stops if not, as `make-test-repos.ps1` now does.
- Evidence: `dev/e2e/make-test-repos.ps1`, search "the usage line to change is not in the template"
- Status: open

## 2026-11-22: A lint fixture taken from another repo kept two of its real values
- What went wrong: the user's terms for fixtures from other repos were "trimmed, neutral names", and for two of them "keep only the shape of each problem: no paths, session names or rule wording". A shape fixture for a `.jsonl` log still held the time and the CPU figure from that repo's lesson. Three comments named the source repos, and a real fixture kept a real folder name in its path. It was caught in the last read before the commit, after the fixtures had been shown as ready.
- Why: the fixture was written from the source lesson and then judged by eye. Nobody searched the source repo for the fixture's own details.
- Rule going forward: before text drawn from another repo is shown as ready or committed, search that repo for each number, time, name and path the text holds, and replace any it finds with a neutral one. Repo names go too, in comments as well.
- Evidence: `tests/lint-fixtures.mjs`, search "its last record."
- Status: open

## 2026-11-22: A scripted edit through a heredoc lost its backslashes and stopped after two of five files
- What went wrong: a node script given in a Git Bash heredoc made five replacements for the lint review fixes. Its search text held `\\n` for the two characters backslash and n, which reached node as a newline, so the third search text matched nothing. By then the first two files were written: the script checked and wrote each file in turn. The next try, a script file whose strings were `String.raw` templates, failed to parse on the backticks in them.
- Why: the "Editing files" step was not looked up before the edit, and the script wrote each file as soon as its own replacement matched.
- Rule going forward: text that holds a backslash goes into a file through the Edit or Write tool, and a scripted edit across several files checks every replacement in every file before it writes any of them.
- Evidence: `tests/lint-fixtures.mjs`, search "a lint-ignore with an empty reason"
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-22: Three Codex gate tests expected verdicts the gate's shared parser doesn't give
- What went wrong: in the first run of `tests/gate-codex.test.mjs`, 3 of 18 tests failed on inputs, not on the gate. `GIT_X=1 git commit` was expected to be no commit in PowerShell, but the shared walker skips an `X=1` word in every dialect. `cd sub && git commit` moved to a folder that doesn't exist, so no repo was found. A message of another turn was written as both records, and the response record has no `turn_id`.
- Why: each expected verdict was written from what the parser was thought to do, without running the gate on that input first.
- Rule going forward: before a gate test asserts a verdict for a new kind of input, run the gate once on that input and read why it gives that verdict. An input meant to tell two dialects apart is one whose verdict the shared walker's code shows differs between them.
- Evidence: `tests/gate-codex.test.mjs`, search "sh runs a backtick substitution; PowerShell reads a backtick as an escape."
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-22: A property test's generator made PowerShell that pwsh refuses
- What went wrong: in review round 4's fixes, the new property test for `$( )` inside PowerShell double quotes was built from pieces each checked alone. Run through pwsh 7, some of its inputs did not parse: a string holding `` `" ``, `""`, `)`, `#`, or nothing, inside a `$( )` inside double quotes. It took three changes to the generator before 40 of 40 inputs ran, in several batches.
- Why: the pieces were checked one at a time, not in the nestings the generator makes, so the test would have checked the gate against input no shell runs.
- Rule going forward: before trusting a property test that builds shell input, run a batch of its generated inputs (40 or more, more than once) in the real shell, and change the generator until every one runs as the test expects.
- Evidence: `tests/gate.test.mjs`, search "inside double quotes, so those come only in a string at the top"
- Status: open

## 2026-11-22: The case fix missed an esac written right before ) or ;;
- What went wrong: in review round 4's fixes, the first version of the gate's case tracking read the case state before the word in front of a `)` or `;` was finished. In `esac)` and `esac;;` the `esac` was still pending, so the case looked open and the `)` was taken as a pattern's end. The new tests caught it (2 failures) before the report.
- Why: the tokenizer finishes a word only at a separator, and the new branch ran before that step.
- Rule going forward: a tokenizer branch that decides on state a word can change finishes that word first, and its tests put the word right before the separator, with no space.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "The word before it may be the esac that ends the case."
- Status: open

## 2026-11-22: Round 3's gate cases passed with the rule they were written for removed
- What went wrong: in review round 3's fixes, 13 of 59 mutants of the lessons gate survived the tests. Two of those had a case written for them. The case for "'@ inside a line does not close it" passed with that rule removed: the text the mutant added to the opening line opened a quote that hid the `git push` after it. The case for `Write-Host 'mail me @'` passed too: with no closer after it, the here-string was never closed and its lines were put back, so the commit was read either way.
- Why: each case was checked against the fixed gate only, and its input let another rule (a quote, the never-closed rule) decide the result. This is the second time the rule of "Two gate tests passed with the guard they were written for removed" was seen.
- Rule going forward: a test case written for one rule of a parser is run against a mutant that removes only that rule, and must fail there. Its input must not be decided by another rule too.
- Evidence: `tests/gate.test.mjs`, search "write '@' at the start of a line to close it"
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-11-22: A mutant pattern written through a Git Bash heredoc lost its backslashes
- What went wrong: in review round 3, a scratch script for the growth runs was written through a quoted Git Bash heredoc. Its `hasLine-quadratic` pattern held `/[\\s>*_#-]/` in a JS string, reached the file with one backslash, and so matched nothing in the gate. The script stopped with "pattern missing or not unique", and the line was redone with the Edit tool and `String.raw`.
- Why: the PLAYBOOK "Editing files" step was not looked up for a scratch script, though it covers any file with a backslash in it.
- Rule going forward: text that holds a backslash goes into a file through the Edit or Write tool, scratch scripts included. This is the third time the rule of "Backslashes in a Git Bash heredoc were lost before the text reached the file" was seen.
- Evidence: round 3's growth-run script stopping with "hasLine-quadratic: pattern missing or not unique", then the same run after the Edit tool fix (5 of 5 fail).
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-22: A growth test passed the slow version it names in 3 of 5 runs
- What went wrong: in review round 2, two growth tests of the lessons gate passed the slow versions they were meant to catch, and were changed to time past a call the gate lets through at once (Node's start). The 20 MB transcript test then failed its slow version (`readTurn-reread`) in one run, at a ratio of 9.1, and was trusted. Review round 3 ran it 5 times against that version: it passed 3 of them (7.9 to 8.4). A gated call's own fixed cost (finding the repo, hashing its script) still diluted the growth.
- Why: each test was run once against its slow version, and a ratio just past the limit was taken as a pass.
- Rule going forward: a growth test times past the fixed cost of the path it measures (the same call on the smallest input), says in the test which slow version it fails on, and is run 5 times against that version before it is trusted: it must fail all 5, with its ratio well past the limit. This is the second time the rule of "A timing test passed on the slow script it was written to catch" was seen.
- Evidence: `tests/gate.test.mjs`, search "time: a gated call on a 31 MB transcript grows linearly from a quarter of it"
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-22: A here-doc test written for a review finding passed on the old gate
- What went wrong: in review round 2's fixes, the test for "`<<` inside quotes or `$(( ))` is not a here-doc" put `git commit` on the same line as the `<<`, and the fail-before run showed it passing on the reviewed gate too: a here-doc body starts on the next line, so both gates read a commit on the `<<` line. The review's probe had the commit on the next line. With that input, the test failed on the reviewed gate and passed on the new one.
- Why: the test's input was written from the finding's summary, not copied from the probe that found it. This is the second time the rule of "A fail-before test for the BOM fix passed on the old gate" was seen.
- Rule going forward: a test for a review finding starts from the input of the probe that found it (the review's scratch scripts), and is run on the old code before it is trusted.
- Evidence: `tests/gate.test.mjs`, search "<< inside quotes or $(( )) is not a here-doc"
- Status: promoted to PLAYBOOK "Writing a test for a review finding"

## 2026-11-22: A regex written through node -e in Git Bash lost its backslash
- What went wrong: in review round 2's fixes, two changes to scratch scripts were made with a `node -e` replace run from the Bash tool. The first threw before it wrote anything. The second wrote the `\n` in a regex `[^\n]` as a line break, and the script then failed to load ("Invalid regular expression: missing /"). Both changes were then made with the Edit tool.
- Why: the loss in "Backslashes in a Git Bash heredoc were lost before the text reached the file" also hits a script given inline in a Bash tool command, and the step in PLAYBOOK "Editing files" named only a heredoc.
- Rule going forward: text that holds a backslash goes into a file through the Edit or Write tool, not through a Git Bash heredoc or a script given inline in Git Bash (`node -e`).
- Evidence: the round-2 session's change to its scratch script kill.mjs ("SyntaxError: Invalid regular expression: missing /"), then the same change made with the Edit tool.
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-22: A gate deny was marked as a permission rule in the transcript
- What went wrong: in the wake-up e2e run (session 021bca86-ff9e-40d2-978e-519cfa7e9a87), the Write the lessons gate denied got `toolDenialKind: "permission-rule"` on its tool result, not a value naming a hook. The round's notes had listed a hook kind among the values.
- Why: the list of values was read from a survey of past transcripts, not from a run of this hook.
- Rule going forward: code that reads `toolDenialKind` treats any non-empty value as a call that never ran, and never branches on which value it is.
- Evidence: `plugins/lessons-learned/hooks/lessons-gate.mjs`, search "const refused = typeof r.toolDenialKind === 'string' && r.toolDenialKind !== '';"
- Status: open

## 2026-11-22: Two gate tests passed with the guard they were written for removed
- What went wrong: in the round-1 mutant run, removing the PowerShell here-string rule and the `--git-dir` rule left every test passing. The here-string test's body had no quote in it, so the single-quote rule already hid it; the `--git-dir` test also passed `--work-tree`, which found the repo by itself.
- Why: each case was checked only against the fixed gate, not against the gate with that one rule taken out.
- Rule going forward: a test case written for one rule of a parser is run against a mutant that removes only that rule, and must fail there. Its input must not be decided by another rule too.
- Evidence: `tests/gate.test.mjs`, search "here-string with a quote in it"
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-11-22: The gate's time-budget test kept a limit in milliseconds, against an open lesson that said to compare growth
- What went wrong: the lessons gate's time-budget test asserted a gated call under 400 ms and an ungated one under 100 ms. First as wall time, where it failed at 214 ms on a busy machine; then past Node's start, as the p95 of 12 samples. Review round 1 found that version failing 3 of 3 runs with 16 busy cores: with 12 samples the p95 is the largest one, and the WSL ungated time of 98 ms sat 2 ms under its limit.
- Why: the limits came from the plan, and the open lesson "A timing test with a limit in seconds failed on a busy machine" was not looked up with the word `time` before the test was written. The fix after the first failure kept a fixed limit.
- Rule going forward: a timing test compares growth: it times the full input and a quarter of it, and fails when the full run takes more than 8 times as long. A budget in milliseconds is measured and recorded in `dev/release-state.md`, not asserted. This is the second time the rule of "A timing test with a limit in seconds failed on a busy machine" was seen.
- Evidence: `tests/gate.test.mjs`, search "time: a gated call on a 31 MB transcript grows linearly from a quarter of it" (the test was renamed in review round 3)
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-22: Two lessons logged in the gate work were second sightings of open lessons
- What went wrong: "A gate test started its child with spawn..." and "Node's own start on a busy Windows machine..." were each logged as a new open lesson. Each repeated an open lesson's rule ("A test's child process hung in CI", "A timing test with a limit in seconds failed on a busy machine"), so each should have promoted that lesson (PLAYBOOK.md, "The lessons check", step 5). Review round 1 found the first; the second was found while fixing it.
- Why: the new entries were written from what had just happened, without a lookup for the words of their own rules.
- Rule going forward: before adding a lesson, run `node dev/lessons.mjs` with two to four words from its rule. If an open lesson's rule covers it, promote that lesson as step 5 says, instead of adding a new open one.
- Evidence: `PLAYBOOK.md`, search "## Starting a child process in a test"
- Status: promoted to PLAYBOOK "The lessons check"

## 2026-11-22: A fail-before test for the BOM fix passed on the old gate
- What went wrong: the test for "a PLAYBOOK.md with a BOM goes ungated" put the BOM before the template's first line, `# PLAYBOOK`, so the heading was on a later line and the old gate found it too. The fail-before run showed it passing on both versions. With the heading as the first line after the BOM, as the review's probe had it, it failed on the old gate and passed on the new.
- Why: the test's input was written from the finding's one-line summary, not copied from the probe that found it.
- Rule going forward: a test for a review finding starts from the input of the probe that found it (the review's scratch scripts), and is run on the old code before it is trusted.
- Evidence: `tests/gate.test.mjs`, search "a BOM before the heading"
- Status: promoted to PLAYBOOK "Writing a test for a review finding"

## 2026-11-21: Two ways to see which node.exe the gate ran showed nothing
- What went wrong: to settle whether the hook runs a `node.exe` planted in the repo, a copy of `hostname.exe` was planted as a marker, and then copies of five other System32 tools were tried; none of them would run outside System32 on this machine ("Permission denied"). A process-list poller then ran beside a billed turn of three gated calls and logged no gate process at all, though a dry run had caught 4 of 5 runs of 200 ms. Two billed runs were spent before a third settled it.
- Why: the tests leaned on a marker program and on catching a short-lived process, and neither was tried in the way the live run would use it before the billed run.
- Rule going forward: to test whether a hook runs a planted program, plant a file under that name that can't run (plain text), and compare the hook's answer with a control run: a planted file that runs would fail and change the answer. Try any marker outside the billed run first, in the same folder, the same way the hook would start it.
- Evidence: `dev/release-state.md`, search "a text file named `node.exe` in its root"
- Status: open

## 2026-11-21: A gate test started its child with spawn from node:child_process, and hung on a mutant
- What went wrong: the lessons gate's polling test started the hook with `spawn` straight from `node:child_process` and listened for its exit only after a 120 ms wait. A mutant that exits at once closed before the listener was attached, and the test waited for over four minutes with no limit, until it was killed by hand. The open lesson "A test's child process hung in CI, and the log named no test" already said not to start a child that way; its lookup was not run with the words `child` or `spawn` before the test was written.
- Why: `tests/child.mjs` had only a `spawnSync`, and a test that must write to the transcript while the hook runs needs an async child, so the rule was set aside without saying so.
- Rule going forward: a test that needs an async child uses the `spawn` that `tests/child.mjs` exports, which listens for the exit at once and kills the child after 60 seconds. This is the second time the rule of "A test's child process hung in CI" was seen.
- Evidence: `tests/child.mjs`, search "spawn, for a test that must act while the child runs"
- Status: promoted to PLAYBOOK "Starting a child process in a test"

## 2026-11-21: Node's own start on a busy Windows machine was over the gate's 100 ms budget
- What went wrong: the lessons gate's time-budget test asked for an ungated call under 100 ms p95, timed from spawn to exit. It failed at 214 ms. A plain `node -e 0` on the same machine took 90 to 445 ms (median about 120 ms), so the hook added only 20 to 30 ms.
- Why: the budget was written as wall time, which counts Node's start, and on Windows under load that start alone can pass 100 ms.
- Rule going forward: a time-budget test for a script started as its own process takes Node's start off its runs (the p95 of `node -e 0` runs taken in between, off the p95 of its runs), and prints the wall time beside it.
- Evidence: `tests/gate.test.mjs`, search "past Node's own start is printed beside it"
- Status: closed: its rule kept a fixed limit in milliseconds, which review round 1 found failing 3 of 3 runs under load; `tests/gate.test.mjs` "time: a gated call on a 31 MB transcript grows linearly from a quarter of it" and PLAYBOOK "Writing a timing test" replace it with a growth ratio

## 2026-11-21: The Edit tool could not match a line holding both a unicode escape and a literal accented letter
- What went wrong: an Edit of one line in `tests/gate.test.mjs` that held two unicode escapes and a literal accented letter failed twice with "String to replace not found". Its note showed the line with an escape swapped for the character, though the file held the escape as ASCII (checked with `od -c`). A fix through a Git Bash `node -e` then failed too, its backslashes lost, as "Editing files" says they would be.
- Why: the Edit tool swaps unicode escapes and their characters when it matches, so a line with both forms matched neither way.
- Rule going forward: to change a line that holds a unicode escape, write a small script with the Write tool that builds the backslash with `String.fromCharCode(92)`, and replace the text in it at byte level. Then scan the file for non-ASCII characters.
- Evidence: `tests/gate.test.mjs`, search "String.fromCodePoint(0x2028)"
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-21: The lessons gate plan assumed the current tool call is in the transcript when PreToolUse fires
- What went wrong: the plan for a PreToolUse hook that checks for the `Lessons checked:` line allowed any call whose own tool_use_id was not yet in the transcript, on the guess that this would be rare. A probe hook in two headless runs (sessions fa8bae8f-bf99-4ab5-81c7-85449fd30ace and d6359e4d-e0ba-4994-9ee7-500b48874765) read the transcript at once on 10 main-thread calls: the call was there on 1. Polling every 10 ms, it and the text before it showed up 24 to 75 ms later on all 10. So the gate would have let 9 of 10 calls through unchecked, and the work stopped before any gate was built.
- Why: Claude Code writes the transcript asynchronously, and the hook starts before the current message is on disk. The plan named this as an open question but built the design on the hoped-for answer.
- Rule going forward: before designing a hook that reads the transcript, run a probe hook in a headless run (`dev/e2e/run-live.ps1`) and measure what is on disk when it fires, on at least ten calls. Build on the measured answer, not the hoped-for one.
- Evidence: the two probe runs of 2026-11-21 above. In the same runs, a subagent's payload had agent_id and the parent's transcript_path, and that file never held the subagent's own call, which was in the session's subagents folder.
- Status: promoted to PLAYBOOK "Relying on a record another program writes"

## 2026-11-18: The CHANGELOG named the script's message for cases that were never run, twice in one release
- What went wrong: 0.3.1's CHANGELOG said a symbolic link swapped in gives "changed while it was read"; on Linux and macOS it gives "cannot read" (review round 1). After that fix, a rewording said a file that is "grown" is not read and gives "changed"; a file grown before the open is read, and one grown past the cap gives "is over ... bytes" (review round 3).
- Why: each sentence was written from what the code was meant to do for a group of cases, and only one case of the group had been run.
- Rule going forward: a doc sentence that says what the script prints, or whether it reads a file, names only cases that were run, and quotes each message from that run's output.
- Evidence: `CHANGELOG.md`, search "is refused as over it"
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-18: A fail-before copy of the repo was made from the working tree, so it ran the new skills
- What went wrong: to run the new `..` test against 0.3.0's copy command, a copy of the repo was made with `git ls-files` and `tar`, which copy the working tree. The test passed there, on the new skills. A `grep` for the new check in the copy showed it; the run was redone with the two skills from `git show HEAD:<path>`, checked with `git hash-object`, and then the test failed as it should.
- Why: "Running a test against old code" says to check the copy's hash, and that step was skipped because the copy was of the whole repo, not one file.
- Rule going forward: in a copy of the repo made for a fail-before run, every file the fix changed comes from `git show <rev>:<path>` and is checked with `git hash-object` against `git rev-parse <rev>:<path>` before the run.
- Evidence: `tests/codex.test.mjs`, search "the copy command refuses a relative target that climbs out of the repo with .."
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-11-17: A commit's Verified line was written from memory, and said --stale listed nothing it did list
- What went wrong: the commit that promoted "Testing on more than one system" said `--stale` gave "none for these lessons' sections". The `--stale` output run just before it listed the Linux lesson, for its scratch file. The message was amended before any push.
- Why: the Verified line was written from what the check was expected to show, not copied from what it printed, the same mistake as "A new lesson quoted its evidence from memory", in a commit message.
- Rule going forward: a commit's Verified line states each check's result as its output printed it, read again while writing the line.
- Evidence: commit 41d3148, amended as 87860c4, which says "one is the Linux lesson's scratch file".
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-17: A test's child process hung in CI, and the log named no test
- What went wrong: on PR 2's first CI run, a child process started by `tests/hardening.test.mjs` never exited on ubuntu Node 24. The job waited until its 10-minute limit cancelled it, and the log named no test, because `node --test` prints a file's results only when the file ends. A rerun passed in 11 s, and 60 local runs on Node 18 and 26 did not hang, so the cause was not found.
- Why: the tests called `spawnSync` with no time limit, so one stuck child held its file until the job limit, with nothing to say which test it was.
- Rule going forward: a test starts a child process through the `spawnSync` that `tests/child.mjs` exports, never straight from `node:child_process`. It kills the child after 60 seconds and fails the test with the command named.
- Evidence: `tests/child.mjs`, search "A child process that never exits"; commit c5e46ae.
- Status: promoted to PLAYBOOK "Starting a child process in a test"

## 2026-11-17: A new lesson quoted its evidence from memory, and --stale flagged it the day it was written
- What went wrong: the exFAT lesson's evidence quoted a test name as "a rename changes a file's ID (exFAT)". The test name is in single quotes, so the file holds `file\'s`, and the search text never matched. Review round 5 found it with `--stale`.
- Why: the search text was typed from the test's meaning, not copied from the file, and `--stale` was not run after the entry was added.
- Rule going forward: copy an evidence search text from the file itself, and after adding or changing a lesson's Evidence, run `node dev/lessons.mjs --stale` and check it lists no lead for that lesson.
- Evidence: `dev/release-state.md`, search "the new lesson's evidence quotes".
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-17: The copy's end check assumed a rename keeps a file's ID, and failed every copy on exFAT
- What went wrong: the copy command falls back to a rename where a hard link fails, and its docs name a FAT drive as one such place. Its last check compared the target's ID with the ID it read from its file before the move. exFAT has no hard links, and a rename there changes a file's ID, so every copy on an exFAT drive failed with "is not the file this copy wrote", though the file was right. Another session found it with a test run on an exFAT disk.
- Why: the fallback was probed only where hard links are refused on NTFS (the Codex sandbox), where a rename keeps the ID. The FAT case was written down as a reason for the fallback but never run.
- Rule going forward: a path the code takes for a named file system or platform is run there before it ships: for the copy, an exFAT drive (a virtual disk) with the repo and `TEMP` on it. A check that compares file IDs across a move reads the moved file's ID after the move, from a handle it holds. This widens the probe rule in "A create-only write was trusted to refuse a link".
- Evidence: `tests/codex.test.mjs`, search "the copy renames the file into place and accepts it".
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-11-17: Counting the search limit in code points let text past V8's slow-search threshold
- What went wrong: round 1 capped --stale's search text at 200 to keep the search fast. Round 2 made the cap count code points, as the docs say, which lets up to 400 UTF-16 units through. V8's `includes` can turn about 100 times slower per search once the pattern is longer than about 250 units (it did for emoji), so 100 searches of 200 emoji on 1 MB took 5.7 s, against 0.4 s for the worst case under the old cap.
- Why: the change was checked for what it counts, not for the cost the cap was there to bound, and no test timed the case at the new limit.
- Rule going forward: a change to a limit that bounds a cost is tested at the new limit for that cost: time the worst input the new limit lets through, and compare it with the old limit's worst.
- Evidence: `dev/release-state.md`, search "V8's slow substring search".
- Status: open

## 2026-11-17: A real-path check folded the whole path with toLowerCase, and let a Kelvin-sign folder through
- What went wrong: round 1's fix for --stale compared real paths after `toLowerCase` on Windows and macOS, as the 0.2.1 copy does. Review round 2 put the repo under `kit` and a junction to a volume path into `Kit` spelled with the Kelvin sign (U+212A) beside it. `toLowerCase` makes both `kit`, NTFS keeps them apart, and the script searched the outside file.
- Why: the fold was copied from the copy command, which had passed its own review rounds, without asking whether Unicode case folding matches what the file system treats as one name.
- Rule going forward: a real-path check compares the repo's real path exactly (both sides come from the same `realpathSync.native` call), and folds only ASCII case in the rest, which comes from a name of ASCII characters. Never fold a whole path with `toLowerCase`.
- Evidence: `dev/lessons.mjs`, search "full case folding"; `tests/stale.test.mjs`, search "only by Unicode case"; `dev/release-state.md`, search "the Kelvin sign".
- Status: promoted to PLAYBOOK "Walking a path in the repo"

## 2026-11-17: --stale followed a junction to a volume path, the class 0.2.1 had already fixed in the copy
- What went wrong: 0.3.0's `--stale` refused a link on the way to a file by `lstat` alone. Review round 1 planted a junction to a volume path at `docs`, which `lstat` reports as a plain folder, and the script searched a file outside the repo and printed whether it held the quoted text. 0.2.1 review round 8 had found the same in the copy command, and fixed it there with a real-path check, but no lesson was logged, so the new walk was written without it.
- Why: a fix to one piece of code was not turned into a rule for the next code that walks a path.
- Rule going forward: code that refuses a link on a path in the repo also checks that the path's real path (`realpathSync.native`) is the repo's real path plus the name, with case folded only on Windows and macOS, since `lstat` calls a junction to a volume path a plain folder. Its tests make such a junction with `mklink /J` to the volume path `mountvol` prints.
- Evidence: `tests/stale.test.mjs`, search "which lstat calls a folder".
- Status: promoted to PLAYBOOK "Walking a path in the repo"

## 2026-11-17: A test asserted the cut marker's format from memory, and failed on the fixed script
- What went wrong: a new test for a long file name expected `[cut: N more characters]` right after the name, but the script puts a space before it. The test failed on both the old and the fixed script, and only reading the actual output showed why.
- Why: the expected format was written from memory, not copied from the script's output.
- Rule going forward: before asserting on the script's output in a test, run the script on the test's input once and copy the format from what it printed.
- Evidence: `tests/stale.test.mjs`, search "cuts a long name short".
- Status: promoted to PLAYBOOK "Quoting text that must match"

## 2026-11-17: Mutant runs against files that were never written looked like six caught mutants
- What went wrong: a `node -e` mutant generator inside Git Bash failed on its quoting and wrote no files. The loop that followed ran the stale tests with `LESSONS_SCRIPT` set to each missing path, and every run showed 8 of 8 failing, the same as a mutant caught by every test.
- Why: the loop didn't check that each mutant file existed, and a missing script fails every test the same way a broken one does.
- Rule going forward: write a mutant or copy generator as a script file, not nested quotes in `node -e`, and check each mutant exists and differs from the original before reading its test results. A mutant should fail the one test written for its guard, not all of them.
- Evidence: the 0.3.0 session: the "Expected ',', got 'string literal'" error above six "fail 8" lines; rerun from a script file, each mutant failed only its own test. Seen again 2026-11-24: a variant of the script built through `node -e` put an import above the shebang, and every run failed with a SyntaxError; rebuilt from a script file.
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-11-17: A scripted edit across four files wrote three before it found the fourth didn't match
- What went wrong: a node script replaced text in both playbook templates and in this repo's own `PLAYBOOK.md` and `LESSONS.md`. It wrote the first three, then stopped on the repo's `LESSONS.md`, which has no "Entries go below this line" sentence. An earlier script for the two setup skills expected a line in both word orders, which each skill holds only one of.
- Why: the script checked and wrote each file in turn, and assumed this repo's own files and the two skills hold the same text as the template where they differ.
- Rule going forward: a scripted edit across several files checks every replacement in every file before it writes any of them, and this repo's `LESSONS.md`, `PLAYBOOK.md` and the two skills are each checked for the text, not assumed to match the template.
- Evidence: the 0.3.0 session: the "MISSING in LESSONS.md" stop, after three files were written; `LESSONS.md` has no "Entries go below this line".
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-17: Two tests that passed on Windows failed on Linux, found only by a reviewer's WSL probe
- What went wrong: for eleven review rounds of 0.2.1 every test ran on Windows only. A reviewer used WSL for a probe; running the suite there then showed two failures that CI (ubuntu, windows and macOS) would have shown only after a push. The copy command's end check passed a swapped-in file, because the random-name file's handle was closed and Linux gave the next new file the same inode number. The heap test's 96 MB limit was too little for the new script on Node 18, which needs 128 MB (Node 26 needs 40).
- Why: I ran `node --test` and the release check on this Windows machine only, and took one machine's numbers (inode behavior, heap use) as the code's.
- Rule going forward: before a release commit, also run `node --test` under WSL (Linux) from a copy on its own file system. A test that measures a resource (heap, time) gets its limit from runs on more than one Node version and OS, with room on both sides.
- Evidence: the 0.2.1 work: `not ok 35 - the copy command fails when its random-name file is replaced by another plain file before the fallback rename` under WSL, and a heap probe: 128 MB on Node 18, 40 MB on Node 26.
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-11-17: Review rounds re-reviewed the whole release instead of the diff since the last round
- What went wrong: rounds 6 to 9 of the 0.2.1 review each had a fresh reviewer look at the whole diff from 643dcdd, not at the previous round's fixes. Each round found something new in that large surface, so the stop rule was never near. A reviewer quoted REVIEW.md's "Rounds" section back, which I had not read for this release.
- Why: I wrote each round's brief from the one before it, not from REVIEW.md, and only read REVIEW.md's file path into the brief for the reviewer to follow.
- Rule going forward: before writing a review round's brief, read REVIEW.md's "Rounds" section and scope the round to the diff since the last reviewed state; save that state (a copy of the changed folders and docs) before applying each round's fixes, so the next round can diff against it, and run fail-before checks in another copy, never in that one.
- Evidence: the 0.2.1 session's briefs for rounds 6 to 9 ("the uncommitted diff from commit 643dcdd to the working tree" in each) and round 10's, scoped to round 9's fixes; REVIEW.md on main, "Each round reviews the diff since the last reviewed state".
- Status: promoted to PLAYBOOK "Running a review round"

## 2026-11-17: Backslashes in a Git Bash heredoc were lost before the text reached the file
- What went wrong: an edit script for 0.2.1, written through a quoted Git Bash heredoc (`<<'EOF'`), searched for a test line holding `/staged\.md/` and found nothing: the script Node read had lost a backslash. The 0.2.0 work hit the same loss in a RegExp template, fixed then with the Edit tool and `String.raw`, but logged no lesson.
- Why: in this environment a doubled backslash in a Bash tool heredoc reaches the file as one, even when the heredoc is quoted; a single backslash before an ordinary character is kept. Tried: `one:\. two:\\. four:\\\\.` came out as `one:\. two:\. four:\\.` (`od -c`). The script had `\\.` inside a JS string, so it reached Node as `\.`, which JS reads as a plain `.`.
- Rule going forward: text that holds a backslash (a regex, an escape, a Windows path) goes into a file through the Edit or Write tool, not through a Git Bash heredoc.
- Evidence: the 0.2.1 session's round 1 fix script ("0 matches", the backslash gone), then the same change made with the Edit tool.
- Status: promoted to PLAYBOOK "Editing files"

## 2026-11-17: A command meant to run one billed setup run held a leftover call to another
- What went wrong: the command for the second Claude Code end-to-end run of 0.2.1 began with leftovers from an earlier draft: a `run-setup.ps1` call on a repo path that didn't exist, and a copy and delete that did nothing. The stray call failed before starting a session, so nothing was billed or changed.
- Why: I built the command by editing an earlier one in place and didn't read it through before running it.
- Rule going forward: before running a command that calls a billed script (`run-setup.ps1`, `run-live.ps1`), read the whole command through, and write it fresh rather than editing an earlier draft.
- Evidence: the 0.2.1 session's call that made `e2e021d-claude`; no session folder exists for the stray path.
- Status: promoted to PLAYBOOK "Before a billed run"

## 2026-11-17: A create-only write was trusted to refuse a link, and on Windows it follows one
- What went wrong: the 0.2.0 copy command relied on a create-only write (`flag: 'wx'`) as its last guard against a link made after its check, and `dev/release-state.md` said only a link made in that instant would get through. A probe for 0.2.1 showed more on Windows: the write follows a dangling file symbolic link and writes the text where it points, and a dangling junction makes it create an empty folder where the junction points.
- Why: on Linux and macOS, `O_CREAT | O_EXCL` fails on any link at the name. Windows has no such rule for `CREATE_NEW`: it follows the link, so "create only" holds for the target, not for the name.
- Rule going forward: to create a file at a name where a link may appear, write it under a random name beside it and give it the name with a hard link (`linkSync`), which fails on anything at the name and follows nothing. Where the hard link fails for any other reason (Codex's Windows sandbox refuses it with `EPERM`), rename it into place, which replaces the name and writes through nothing. Probe a guard's behavior on Windows, and in the Codex sandbox, before relying on it.
- Evidence: the 0.2.1 probes (a dangling file link: the text written at the target; `linkSync` over a link: `EEXIST`), and `tests/codex.test.mjs`, search "refuses a dangling junction at the target".
- Status: promoted to PLAYBOOK "Testing on more than one system"

## 2026-11-16: A growth test was claimed to guard a cost that an output cap keeps linear
- What went wrong: I said the 4 MB title test guarded the change that cuts a title once for all its problem messages. Review round 6 showed it passed on the script before that change, and on a mutant that cut the title again in each message.
- Why: `--check` prints at most 50 problems, so cutting the title in each one costs at most 50 walks of it. That grows with the title, linearly, so full against a quarter grows about 4 times either way, and a growth test cannot tell them apart.
- Rule going forward: when an output cap bounds how often a cost repeats, test it by holding the input the same and changing only the repeat count (50 messages against 1), and run that test on the old version before saying it guards the change.
- Evidence: `tests/hardening.test.mjs`, "a 9 MB title named in 50 problem messages costs about what one message costs": 750 ms against 100 ms on the round-5 script, 1245 ms against 205 ms on the mutant; review round 6 in `dev/release-state.md`.
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-16: A timing test with a limit in seconds failed on a busy machine
- What went wrong: the 4 MB title test failed at 10 to 14 seconds against a 10-second limit. The current script, the round-5 script and the round-6 script all took about 14 seconds on that input, so nothing had regressed: other processes were loading the machine.
- Why: a fixed limit in seconds measures the machine as much as the script. A limit wide enough for any load would also let a slow script pass.
- Rule going forward: a timing test compares growth, not seconds: it times the full input and a quarter of it, and fails when the full run takes more than 8 times as long (linear work grows about 4 times, quadratic about 16).
- Evidence: `tests/hardening.test.mjs`, the `growth` helper and its four tests, which pass under the same load and fail on the slow scripts they were written for.
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-16: A rule holding U+2028 was read as a broken field
- What went wrong: the first run of the new property tests found rules that `--check` called "missing or empty" and "not a field", though each had its `- Rule going forward:` line. The lookup printed them as empty rules. Unit tests had never put a line separator inside a field.
- Why: in a JavaScript regex, `.` doesn't match U+2028 or U+2029, which it treats as line ends. The field and heading patterns end in `(.*)$`, so a line holding one never matched.
- Rule going forward: a regex that must match a whole line of untrusted text uses the `s` flag (or `[^]`), and a new parsing rule gets a property test with random text, not only examples.
- Evidence: `tests/hardening.test.mjs`, search "a line separator (U+2028) in a rule is reported as hidden". Seen again in 0.3.0, in the `--stale` parser: `tests/stale.test.mjs`, search "property: --stale reports the file names a plain parser finds".
- Status: promoted to PLAYBOOK "Parsing untrusted text"

## 2026-11-16: A timing test passed on the slow script it was written to catch
- What went wrong: the first version of the `From:` timing test passed on the round-3 script, which round 3 had shown takes 24 seconds on such input. The test used keys of different lengths.
- Why: comparing two strings of different lengths stops at once, so the quadratic scan cost almost nothing per step. Only keys of one length that differ at the end make each comparison run long.
- Rule going forward: run a new timing test against the slow version before trusting it, and build its input so every step of the slow path does real work.
- Evidence: `tests/hardening.test.mjs`, "a From: line naming 100,000 lessons": 1.5 s on the round-3 script with the first input, 23.8 s with keys of one length.
- Status: promoted to PLAYBOOK "Writing a timing test"

## 2026-11-16: A PowerShell replacement list dropped the text after a + in each pair
- What went wrong: a batch of text replacements written as `@( ,@('old', 'new' + "`n" + 'more') )` replaced each old text with only the part before the first `+`. A table row in SECURITY.md lost its end and merged with the next row, two bullets were dropped, and two script edits never landed. The loop reported no missing anchor.
- Why: in PowerShell the comma binds tighter than `+`, so `'a', 'b' + 'c'` is the array `'a', 'b'` with `'c'` added as a third item. The pair's second item was only `'b'`.
- Rule going forward: in a PowerShell array of replacement pairs, wrap a joined item in parentheses (`@('old', ('new' + "`n" + 'more'))`) or write it as one here-string, and read each changed file back before going on.
- Evidence: the 0.2.0 session: SECURITY.md held the `node` row and the `dev/lessons.mjs` row on one line; the hard-link and `byKey` edits to `plugins/lessons-learned/templates/lessons.mjs` were missing until redone with parentheses.
- Status: open

## 2026-11-16: A setup run wrote the script's BOM escape as the character itself
- What went wrong: in the first live run next to Trailmark, setup wrote `templates/lessons.mjs` with the Write tool, and the `\uFEFF` in the BOM check became a literal U+FEFF. The fingerprint didn't match until that session found the character and fixed it. Later a PowerShell command of mine that held the same escape was refused for holding U+FEFF.
- Why: text passed through a tool call is JSON, where a single-backslash unicode escape is read as the character. Any agent that writes the template out can do this, not only the Edit tool.
- Rule going forward: the templates and skills hold no single-backslash unicode escape: match an invisible character by its code (`charCodeAt(0) === 0xfeff`) or a property class (`\p{Cf}`). A test checks the shipped files.
- Evidence: `tests/hardening.test.mjs`, search "hold no single-backslash unicode escape".
- Status: promoted to PLAYBOOK "Changing the setup skill or templates"

## 2026-11-16: A fail-before run used a copy of the old script that was one line long
- What went wrong: to show the new hardening tests fail on the old script, `git show HEAD:<script> | Set-Content -NoNewline <file>` made the old copy. Its lines were joined with no separator, so everything after the first `//` was a comment and the copy did nothing. The run reported 8 failures, which looked right but proved nothing; a guard test that should pass on both versions failing gave it away.
- Why: in PowerShell, a native program's output reaches `Set-Content` as separate lines, and `-NoNewline` drops the line breaks between them, not only the last one.
- Rule going forward: copy an old version of a file with a byte-exact redirect (`cmd /c "git show <rev>:<path> > <file>"`), and check the copy with `git hash-object <file>` against `git rev-parse <rev>:<path>` before using it.
- Evidence: the 0.2.0 hardening session's second fail-before run, with a copy whose hash matched the blob. Seen again in the round-5 timing check of the v0.1.0 copy.
- Status: promoted to PLAYBOOK "Running a test against old code"

## 2026-11-16: The Edit tool wrote a \uFEFF escape into the script as a literal BOM
- What went wrong: an edit to `templates/lessons.mjs` meant to add `.replace(/^\uFEFF/, '')` left an invisible U+FEFF character between `^` and `/` instead of the six-character escape. The code still worked, but it hid a character in the source of a change about hidden characters.
- Why: the Edit tool turned `\uFEFF` in the new text into the character itself, in the script and in this entry too (three times). `\x00`-style escapes and doubled-backslash `\\u0000` came through as text.
- Rule going forward: after an edit whose text holds a `\u` escape, in any file, scan the file for non-ASCII characters (`[^\x00-\x7F]`). Write a regex escape for an invisible character with a doubled backslash inside a string (`new RegExp('\\uFEFF')`), or fix it with a byte-level replace.
- Evidence: the 0.2.0 hardening session: a scan found 1 literal U+FEFF in `plugins/lessons-learned/templates/lessons.mjs`; after the replace, 0 non-ASCII characters.
- Status: promoted to PLAYBOOK "Changing the setup skill or templates"

## 2026-11-16: CI ran the tests with a folder argument, and Node 22 read it as a module
- What went wrong: the first CI run (43957308380) failed on Node 22 on all three systems with "Cannot find module '.../tests'", while Node 20 passed. Locally, `node --test tests/` had passed on Node 26.
- Why: CONFIRMED from the log (`gh run view 43957308380 --log-failed`, read again 2026-11-22: on Node 22, on Windows and on macOS, `node --test tests/` printed "Cannot find module" for the `tests` folder): Node 22 took the `tests/` argument as a module to load, not a folder to search. How `--test` reads its arguments differs between Node versions.
- Rule going forward: run the tests with `node --test` and no path argument. It finds `*.test.mjs` files the same way on every version CI uses.
- Evidence: `gh run view 43957308380 --log-failed`; after 52e4438, run 43957556091 passed all six jobs (three systems, Node 22 and 24).
- Status: open

## 2026-11-16: Listing a git archive through a pipe in PowerShell ran past the 2-minute limit
- What went wrong: `git archive $tree | tar -t` in the PowerShell tool ran past the 2-minute limit and was moved to the background, though the archive has 20 entries. The same listing through a file (`git archive -o <file>`, then `tar -tf <file>`) took 176 ms.
- Why: HYPOTHESIZED: the pipe between the two native programs in pwsh 7.7. On 2026-11-22, `git archive HEAD | tar -t` in pwsh 7.7.0 took 0.11 s, so the hang did not reproduce, and the cause is still not known. On 2026-12-06, 08:45 local, five runs of the same pipe in pwsh 7.7.0 took 0.10 to 0.13 s each, so it did not reproduce a second time.
- Rule going forward: in the PowerShell tool, list an archive through a temp file, not a pipe. This is a precaution, as the hang has not reproduced in two tries.
- Evidence: the MVP session, 2026-11-16: the backgrounded call, then the timed file-based listing.
- Status: open

## 2026-11-16: A shell copy out of the plugin folder was refused
- What went wrong: a change to the setup skill told it to copy the templates with `cp` or `Copy-Item`. Its end-to-end run refused both as an edit of a "sensitive file", and the session stopped with nothing set up. The change had been made without an end-to-end run.
- Why: the plugin folder is outside the repo being set up, and Claude Code's permission check asks for approval for any shell command that touches it, even one that only reads. The Read tool reads there without asking.
- Rule going forward: the setup skill brings templates in with the Read and Write tools, never with a shell command on the plugin folder. A change to the setup skill or the templates gets an end-to-end run on a fresh test repo before it is committed.
- Evidence: fc61131 ("Setup writes templates out and checks the script's fingerprint"); the run's refusal "requested permissions to edit ... templates\LESSONS.md which is a sensitive file".
- Status: promoted to PLAYBOOK "Changing the setup skill or templates"

## 2026-11-16: A setup run's copy of the script differed from the template only in line endings
- What went wrong: after the first end-to-end run of setup, a byte compare of the run's `dev/lessons.mjs` with the template failed: 8,485 bytes with no CRLF against 8,683 bytes with 198. The text was the same.
- Why: the template was a byte copy of Deep Belt's script, whose checkout had CRLF from `core.autocrlf=true`, and this repo had no `.gitattributes`. The setup session wrote the file with LF.
- Rule going forward: compare a copy of the script with its template with line endings ignored, as the setup skill's fingerprint does. Text files here are LF in every checkout, except `*.ps1`, which are CRLF (`.gitattributes`).
- Evidence: `.gitattributes`, search "eol=lf" and search "*.ps1 text eol=crlf"; `plugins/lessons-learned/skills/setup/SKILL.md`, search "line endings ignored".
- Status: open

## 2026-11-16: A commit message passed with -F - in PowerShell was read as a path
- What went wrong: the first commit, run in the PowerShell tool as `git commit -F - @'...'@`, failed with "pathspec 'Add the lessons-learned plugin ...' did not match any file(s)" and committed nothing.
- Why: `-F -` reads the message from stdin, and PowerShell passed the here-string as one more argument, not as stdin.
- Rule going forward: in the PowerShell tool, give a commit message with `-m @'...'@`.
- Evidence: the session that made 2f94516: the failed call, then the same message with `-m`, which made the commit. Seen again at the 0.2.0 commit (855302b), made after the same failure, when the lessons check was skipped before the commit.
- Status: promoted to PLAYBOOK "Committing"
