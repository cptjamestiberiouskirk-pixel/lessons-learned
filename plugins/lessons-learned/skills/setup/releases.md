# Earlier releases

The setup skill reads this file when the fingerprint command prints a value other than this plugin's (step 1), and when a repo's script is an earlier release (step 2).

## Their fingerprints

Earlier releases of this plugin print these:

- 0.2.0: `e6b41bf9d1ddda284178590e08a7abcdf6c5b0d7877f05b2b7290f3dc9ffa130`
- 0.2.1: `ec55848c3c07540568dd52be8e0a2cba47408f153490ae7976b9cd591333e455`
- 0.3.0: `ae8257c08a861066ec1bc5c4eca66b88e4a3e44ba68bde7c17111964041a1622`
- 0.3.1: `86d3cd28d4d1cbb16eeb04e21fc9bbe542cc86ac1326c03d84deb09f8e5d04ea`
- 0.4.0: `909da94a2c53a0b0e46aa7d34e4d3e483bb080d4a822a37a94248400cf39881a`
- 0.5.0: `e6fbdd657db38749bc55b6d7eb040dcbdaf1ad54c3fda6f6b48ea83516cf8218`
- 0.6.0: `4758a1a84d78768004a0b761ebaac0a655b14b9635d1ef9831c3807845e9437f`
- 0.7.0: `3a7362216445a6065578a6bd63309e9800947add857b3136210ab9cf713966a3`
- 0.8.0: `1a9d618a4119fe775259a779109943499dcdd63c1da6236c4ccfdc7196eedc53`

## What changed since earlier releases

For a repo whose script is an earlier release. Each line is what that step brought.

- **0.8.0 to this release:** nothing yet: the script and the templates are as in 0.8.0.
- **0.7.0 to 0.8.0:** the script reads an optional `Enforced by` field and shows a test or hook after the rule, `--check` reports a closed lesson whose field says hand, and it has `--review` (proposals to promote or close), `--corrections=<file>` (corrections the user typed in a transcript) and `--recent` (the same for this repo's newest sessions, which the script finds itself). The lessons template lists the field. A review skill comes with the plugin. In the playbook template, only the range of releases in the "Limit:" line of "The lessons check" changed: it now ends at 0.8.0.
- **0.6.0 to 0.7.0:** a lookup prints the 5 playbook sections with the most matching lessons and the 5 open lessons that match the most of its words, each on one line (an open lesson as its number and its rule, without its title), and counts the rest. `--full` with the words prints every match, at most 50, as 0.6.0 did. The lessons template didn't change. In the playbook template, only the range of releases in the "Limit:" line of "The lessons check" changed: it now ends at 0.7.0.
- **0.5.0 to 0.6.0:** the playbook template's "Checking your work" has step 6, which says when review rounds stop: another round only for a confirmed problem, worse than a nit, in what the change altered; later rounds leave out the records; at most 3 rounds, then ask the user; and no round after the first at 90% or more of a weekly usage limit, under a usage hold, or when usage can't be read. The script's `--pairs` doesn't pair it with the template's other steps. Setup compares only "The lessons check" with the template, so a repo set up before doesn't get this step from setup: the user can copy it from the template. The template's "Limit:" line in "The lessons check" says the gate asks for a lookup with an earlier release's script (0.2.0 to 0.6.0) too, as it does.
- **0.4.0 to 0.5.0:** the script's `--lint` also reads a promoted lesson's rule, since step 3 now has a session follow it. It has `--leads`, warnings that compare the words of rules and steps: a lesson a step may already cover, two open lessons with one rule, a lesson that looks filed in the wrong section, pasted tool output in Evidence, and a cause stated with no label. It also has `--pairs`, which lists rule pairs that may pull in opposite directions, for a review. The playbook template's step 5 makes lessons that share a rule one short step that wins where they conflict. Step 3 reads those lessons' rules for their details with `--section <number>`, which prints a section's steps and the rules of the lessons whose Status names it. It gives the number the lookup prints, never the section's name, which is repo text a shell could run. Step 6 closes a lesson only when a test or a tool enforces its whole rule, not when the code changed, and `--stale` finds Evidence to fix, not lessons to close. It removes the parts of a step that came only from a closed lesson. A section needs no `From:` line: `--check` no longer asks for one. Setup leaves a repo's `From:` lines as they are, and removing one is safe. One that stays lists only the lessons promoted before 0.5.0, since step 5 no longer adds to it, and `--check` still checks each name on it. The plugin has a second hook, which tells the agent what `--lint` finds after an edit to `LESSONS.md`, `PLAYBOOK.md` or a rule file (in Codex, once it is trusted in `/hooks`). The playbook template's step 2 records the lessons checked with `node dev/lessons.mjs --checked`, which takes the numbers a lookup prints for sections and lessons, never a title, and prints them back under a `Lessons checked:` line. The lookup prints each open lesson's number. The lessons gate counts that command as the line, since a line in the reply's text can come back from the API as a summarized thinking block, which the gate doesn't read.
- **0.3.1 to 0.4.0:** the script has `--lint` and `--doctor`, which find rules a session may not be able to follow and a lookup over its size budget. The playbook template's "Limit:" line says what the lessons gate checks.
- **0.3.0 to 0.3.1:** the script reads each file through one handle and refuses one swapped while it is read. The playbook template's step 6 says that `--stale` also names a file it didn't check. The lessons template says a search text is on one line.
- **0.2.1 to 0.3.0:** the script has `--stale`, which lists lessons whose evidence names a file that is gone. The playbook template has step 5's reviewer and step 6's `--stale` run. The lessons template says what makes a good entry, and shows the `Evidence` form `--stale` reads.
- **0.2.0 to 0.2.1:** `--check` needs far less memory for a playbook with many bad `From:` names. The templates didn't change.

