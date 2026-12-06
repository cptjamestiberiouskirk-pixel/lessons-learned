# Before any command

The setup skill reads this file before its first command of any kind.

A repo can hold a file named like a program, and a session's settings can set a variable that makes Node or git load code. So before anything else, run this check from the working folder. It uses only what the shell has built in, and starts no program.

The check is one compound command, so a tool that allows commands by their first word, such as Claude Code with `Bash(node:*)`, asks before it runs: approve it to go on.

In PowerShell 7:

```
$s=[IO.Path]::DirectorySeparatorChar; $ok=if($s -eq '\'){'^[A-Za-z]:[\\/]'}else{'^/([^/]|$)'}; $rp={ param($x) foreach($i in 1..9){ $o=[IO.Path]::GetPathRoot($x); foreach($k in $x.Substring($o.Length).Split($s,[StringSplitOptions]::RemoveEmptyEntries)){ $o=[IO.Path]::Combine($o,$k); try{$t=[IO.Directory]::ResolveLinkTarget($o,$true)}catch{$t=$null}; if($t){$o=$t.FullName} }; if($o -ceq $x){break}; $x=$o }; $x }; $r=(Get-Location).ProviderPath; $rs=@($r,(& $rp $r)) | ForEach-Object { $_.TrimEnd($s)+$s }; $in={ param($x) $x=$x -replace '^[\\/]{2}[?.][\\/]UNC[\\/]','\\' -replace '^[\\/]{2}[?.][\\/]',''; if($x -notmatch $ok -or $x -match '(^|[\\/])\.\.([\\/]|$)' -or ($x -replace '^.:','').Contains(':')){return $true}; $f=[IO.Path]::GetFullPath($x); foreach($a in $f,(& $rp $f)){ if($a -notmatch $ok){return $true}; foreach($b in $rs){ if(($a.TrimEnd($s)+$s).StartsWith($b,[StringComparison]::OrdinalIgnoreCase)){return $true} } }; $false }; foreach($p in 'node','git'){ $c=@(Get-Command -CommandType Application -Name $p -ErrorAction SilentlyContinue)[0].Source; if(-not $c){"NONE ${p}"}elseif(& $in $c){"STOP ${p}: $c"}else{"OK ${p}: $c"} }; $env:PATH -split [IO.Path]::PathSeparator | Where-Object { if($_){& $in $_}else{$s -eq '/'} } | ForEach-Object { "STOP PATH holds '$_'" }; Get-ChildItem Env: | Where-Object { $_.Name -match '^(NODE_|OPENSSL_|LD_|DYLD_|GIT_|BASH_ENV$|ENV$)' -and $_.Name -notin 'NODE_ENV','NODE_EXTRA_CA_CERTS','NODE_NO_WARNINGS','NODE_USE_SYSTEM_CA','NODE_USE_ENV_PROXY','GIT_ASKPASS','GIT_EDITOR','GIT_PAGER','GIT_SSH_COMMAND','GIT_SSL_CAINFO','GIT_TERMINAL_PROMPT' } | ForEach-Object { "STOP $($_.Name) is set" }
```

In sh or bash:

```
(POSIXLY_CORRECT=1; unset -f unset pwd cd echo command read test [ 2>/dev/null; r=$(pwd -P); w() { case $1 in /*) q=$1; [ -d "$q" ] || q=${q%/*}; if cd -P -- "$q" 2>/dev/null; then q=$PWD; cd -- "$r"; else q=; fi; for d in "$1" "$q"; do while [ -n "$d" ]; do [ "$d" -ef "$r" ] && return 0; d=${d%/*}; done; done; return 1;; esac; return 0; }; for p in node git; do c=$(command -v "$p") || c=; if [ -z "$c" ]; then echo "NONE $p"; elif w "$c"; then echo "STOP $p: $c"; else echo "OK $p: $c"; fi; done; p=$PATH:; while [ -n "$p" ]; do e=${p%%:*}; p=${p#*:}; w "$e" && echo "STOP PATH holds '$e'"; done; export -p | while IFS= read -r l; do l=${l#declare }; l=${l#typeset }; l=${l#export }; while :; do case $l in -*\ *) l=${l#* };; *) break;; esac; done; n=${l%%=*}; case $n in NODE_ENV|NODE_EXTRA_CA_CERTS|NODE_NO_WARNINGS|NODE_USE_SYSTEM_CA|NODE_USE_ENV_PROXY|GIT_ASKPASS|GIT_EDITOR|GIT_PAGER|GIT_SSH_COMMAND|GIT_SSL_CAINFO|GIT_TERMINAL_PROMPT) ;; [Nn][Oo][Dd][Ee]_*|[Oo][Pp][Ee][Nn][Ss][Ss][Ll]_*|[Ll][Dd]_*|[Dd][Yy][Ll][Dd]_*|[Gg][Ii][Tt]_*|[Bb][Aa][Ss][Hh]_[Ee][Nn][Vv]|[Ee][Nn][Vv]) echo "STOP $n is set";; esac; done)
```

For `node` and for `git` it prints `OK` with the program's full path when the shell finds it outside the working folder, `NONE` when it finds none, and `STOP` when what it finds is in the working folder or has no full path. It prints `STOP` too for each folder on `PATH` that is in the working folder or has no full path, and for each environment variable whose name, in any letter case, starts with `NODE_`, `OPENSSL_`, `LD_`, `DYLD_` or `GIT_`, or is `BASH_ENV` or `ENV`, but these eleven: `NODE_ENV`, `NODE_EXTRA_CA_CERTS`, `NODE_NO_WARNINGS`, `NODE_USE_SYSTEM_CA`, `NODE_USE_ENV_PROXY`, `GIT_ASKPASS`, `GIT_EDITOR`, `GIT_PAGER`, `GIT_SSH_COMMAND`, `GIT_SSL_CAINFO` and `GIT_TERMINAL_PROMPT`. None of the eleven makes Node load code, and the git ones name a certificate file, or a program git starts only to edit a text, to page its output, to ask for a password or to connect over ssh, which no git command of these skills does. It checks no other variable. In PowerShell a path counts as having no full path too when, with a `\\?\` or `\\.\` prefix taken off, it is not a drive letter and a folder (a share or a device), when it holds a `..` part, or when it holds a colon after the drive. Go on only when it printed `OK node:` and no `STOP` line. On anything else (a `STOP` line, `NONE node`, an error, no output), run nothing more: tell the user what it printed, and let them decide. cmd can run neither form and prints an error, so this skill doesn't run in cmd. Don't work around a stop with another lookup. A clean result is not proof: a file the shell reads when it starts (`BASH_ENV`, `ENV`, a profile) runs before the check and can change what it prints. The sh form turns POSIX mode on and drops the shell functions named like the built-ins it uses, since bash takes functions from the environment.

From then on, `node` in a command of this skill stands for the full path of the `OK node:` line, in quotes (in PowerShell, `& "<full path>"`), and `git` for that of the `OK git:` line. Never run either by its bare name. On `NONE git`, run no git command.

## The repo root

The repo root is the folder the check ran in, and setup writes nowhere else. With an `OK git:` line, run `git rev-parse --show-toplevel` to confirm it. If it prints that same folder (the slashes, a drive written as `/c/` or `C:`, and on Windows the letter case, may differ), go on. If it prints any other folder, stop: show the user both paths, change nothing, and don't go to the other folder. A repo's `.git/config` can name any folder as its top (`core.worktree`), so what git prints is never a place to go to or write to. The user can start again from the folder they mean. If the command fails and what it prints says the folder is in no git repo (`not a git repository`), the folder the check ran in is still the root. On any other failure, stop and tell the user what it printed.

## This plugin's files

A command that names a file of this plugin gives the file's full path in double quotes. Put that path in a command only when it holds none of these: a double quote, `$`, a backtick, `%`, `!`, a curly double quote (U+201C to U+201E), two backslashes in a row, two spaces in a row, a space at either end, a space other than a plain one, or a control or invisible character, and when it is at most 1,024 characters. Otherwise run nothing with it: tell the user to install the plugin in a folder with a plain path.

## What setup runs

Setup runs only `node`, with the commands its steps give and with this plugin's own script, and two git commands that run nothing a repo's settings name: `git rev-parse --show-toplevel` and `git config core.hooksPath`. It never runs the repo's `dev/lessons.mjs`, whatever its fingerprint: the lookup the lessons gate asks for runs this plugin's copy with `--dir .` (step 4). For other work on files (a folder to make, a file to copy or remove), use `node` or your own tools for files, not a program such as `cp`. To see what a folder holds, use your own tool for listing files, or `node -e "require('fs').readdirSync('.').forEach((n)=>console.log(n))"`.

Setup never runs these, because a repo can make each one run a program of its choosing:

- `git status`, `git diff` and `git archive`: a file-watch hook, a filter or a text converter named in `.git/config`.
- `tar` on an archive git made, since making it runs `git archive`.
- `npm pack` and every other `npm` command: a script in `package.json`.
- The project's own scripts, tests and builds.

Where a step would need one of them, it gives the user the command to run themselves, and says what that command can run.
