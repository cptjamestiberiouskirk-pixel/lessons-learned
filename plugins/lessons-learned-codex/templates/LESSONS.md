# LESSONS

A dated log of what went wrong while working on this project, newest first. For development only: whatever the project builds, packages or releases never includes it. When to add, promote or close an entry: `PLAYBOOK.md`, "The lessons check".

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

Entries go below this line, newest first: a new one goes right here, above the others. An entry inside the block above is never read.
