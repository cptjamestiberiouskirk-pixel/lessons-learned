# Checks before a merge or commit

The setup skill reads this file for step 3's plan and for step 4.

- **Checks before a merge or commit** (two offers): add each only if the user named it. Both run `node dev/lessons.mjs --doctor`, which exits 1 on an error and 0 on warnings only, so they fail on an error and never on a warning. If the script was moved, use its path.
  - **CI:** if the repo has `.github/workflows/`, add a step to the job that runs before a merge, after its checkout and where Node 18 or later is set up. Otherwise add the command to the check script that runs before a merge. Use `--doctor --json` only where the CI reads JSON.

    ```
    - name: Lessons check
      run: node dev/lessons.mjs --doctor
    ```

  - **Pre-commit:** use the hook manager the repo has. For husky, a line `node dev/lessons.mjs --doctor` in `.husky/pre-commit`. For lefthook, a command under `pre-commit` in `lefthook.yml` with `run: node dev/lessons.mjs --doctor`. For the pre-commit framework, a hook under `repo: local` in `.pre-commit-config.yaml` with `entry: node dev/lessons.mjs --doctor`, `language: system` and `pass_filenames: false`. For a folder that `core.hooksPath` names, a line in its `pre-commit` file. With none of these, create `.githooks/pre-commit` holding the three lines below. Git runs that file only once `core.hooksPath` names its folder, and on Linux or macOS only once the file can be run. Both of those change the user's setup, so don't run them: give the user `git config core.hooksPath .githooks` and, on Linux or macOS, `chmod +x .githooks/pre-commit`. Skipping the hook for one commit (`git commit --no-verify`) is the user's call.

    ```
    #!/bin/sh
    # The lessons check: fails a commit on an error, never on a warning.
    exec node dev/lessons.mjs --doctor
    ```

