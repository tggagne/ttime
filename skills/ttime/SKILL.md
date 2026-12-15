---
name: ttime
description: Wrap any shell command expected to take longer than 10 seconds with `ttime` so the user gets a live floating progress dialog (elapsed seconds, working directory, git branch, concurrent runs, exit-code badge, and runtime history) plus zsh-style `time` stats. Use whenever running builds, test suites, dependency installs, container builds, migrations, linters/typechecks on large repos, or any command likely to exceed 10 seconds.
---

# Using `ttime` for Long-Running Commands

`ttime` wraps any command, preserves its stdout/stderr and exit status, prints a zsh-style timing summary to `stderr` (`sleep 5  0.00s user 0.00s system 0% cpu 5.010 total`), and displays all concurrently running commands in a live floating window.

## Rule

Whenever you run a command expected to take **longer than 10 seconds**, prefix it with `ttime` (and consider `--label` to give the user a concise human-readable label in the window):

```bash
ttime npm run build
ttime --label "unit tests" -- npm test
ttime pytest
ttime cargo test
ttime docker build .
```

Do **not** wrap trivial sub-second commands (`ls`, `pwd`, `git status`, `cat`, `echo`, etc.) unless the user specifically asks to time them.

## Guidelines

1. **Check availability if unsure**: If `ttime` is not on `PATH` (`command -v ttime`), fall back to running the command directly without failing.
2. **Pipelines and shell syntax**: `ttime` executes a single command directly. Wrap pipelines or `&&` chains in `sh -c`:
   ```bash
   ttime --label "lint + test" -- sh -c 'npm run lint && npm test'
   ```
3. **Standalone `--` separator**: Use `--` before the command whenever the command could be confused with a `ttime` subcommand (`history`, `skill`, `ui`, `stop`) or option:
   ```bash
   ttime -- sleep 15
   ttime -- history
   ```
4. **Useful flags**:
   - `--label <text>` — display a descriptive label in the window instead of a long command line
   - `--no-app` — run without launching or contacting the GUI window
   - `--no-history` — skip recording this run in history
   - `--record-args` — also record arguments in history (secret-looking values are masked automatically)
   - `--quiet` — suppress the stderr timing summary
5. **Checking past runtimes**: Query recorded history (with optional `--summary` or `--json`):
   ```bash
   ttime history --cmd "npm test" --summary
   ttime history --json --limit 10
   ```
