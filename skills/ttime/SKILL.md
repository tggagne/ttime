---
name: ttime
description: Wrap any shell command expected to take longer than 10 seconds with `ttime` so the user gets a live floating progress dialog (elapsed seconds, working directory, concurrent runs, exit-code badge, and runtime history) plus standard `time` stats. Use whenever running builds, test suites, dependency installs, container builds, migrations, linters/typechecks on large repos, or any command likely to exceed 10 seconds.
---

# Using `ttime` for Long-Running Commands

`ttime` is a drop-in replacement for `time` that prints standard `real` / `user` / `sys` timing stats to `stderr`, preserves the exact exit code and stdio of the wrapped command, and displays a live floating dialog showing all concurrently running commands, their working directories, elapsed seconds, red/green exit-code labels, and historical average runtimes.

## Rule

Whenever you run a command that you expect to take **longer than 10 seconds**, prefix it with `ttime`:

```bash
ttime npm run build
ttime pytest
ttime cargo test
ttime docker build .
ttime npm install
```

Do **not** wrap trivial sub-second commands (`ls`, `pwd`, `git status`, `cat`, `echo`, etc.) unless the user specifically asks to time them.

## Guidelines

1. **Check availability if unsure**: If `ttime` is not on `PATH` (`command -v ttime`), fall back to running the command directly without failing.
2. **Preserve shell syntax**: `ttime` executes a single command and its arguments directly (no implicit subshell). If you need shell pipelines, redirections, or `&&` chains timed as one unit, wrap with `sh -c` or `bash -c`:
   ```bash
   ttime bash -c 'npm run lint && npm test'
   ```
3. **Concurrent commands**: You can run multiple `ttime` commands concurrently in parallel terminals or background tasks — they all appear together in the same floating dialog with their own directories and live second counters.
4. **Flags**: Any `ttime` flags must come *before* the target command (or use `--` before the command):
   - `ttime -p <cmd>` — POSIX `time -p` format
   - `ttime --on-top <cmd>` / `ttime --no-on-top <cmd>` — toggle floating window level
   - `ttime --no-gui <cmd>` — record stats and print `time` output without opening the dialog (useful in headless CI)
5. **Checking past runtimes**: To estimate how long a command usually takes before running it, you can inspect recorded history:
   ```bash
   ttime history "npm run build"
   ```
