# ttime

A drop-in replacement for `time` with a live window for concurrent commands. It preserves each command’s output and exit status and prints a zsh-style timing summary to stderr. Use `-p` for POSIX `real`, `user`, and `sys` output.

## Features

- **Timing stats**: Reports elapsed wall-clock time and user/system CPU time, using POSIX `wait4` for CPU timing on macOS/Linux.
- **Live floating dialog**: Lightweight native macOS window (`Swift` + `WKWebView`, ~instant startup, zero npm dependencies; automatic browser fallback on Linux/Windows).
- **Concurrent commands**: Multiple `ttime` invocations report to a shared local daemon and display together with live ticking elapsed seconds and each command's working directory.
- **Always on Top toggle**: Pin or unpin the dialog above other windows from the header button or via `--on-top` / `--no-on-top`.
- **Red / Green exit code labels**: Finished commands show a green `✓ exit 0` badge on success or a red `✗ exit N` badge on failure.
- **Filter, copy, and clear runs**: Filter by command, working directory, Git branch, or status (such as `running` or `exit 0`). Select rows and copy them as HTML, Markdown, or plain text. **Clear completed** removes finished rows from the window without deleting saved history.
- **Click-to-inspect history & average runtime**: Click any running or finished command to see its average runtime, min/max/median, success rate, recent runs chart, and full run history.
- **Agent skill included**: Ships with `skills/ttime/SKILL.md` so AI coding agents automatically use `ttime` for commands expected to take longer than 10 seconds.

## Install

Requires Node.js 18 or later.

```bash
npm install -g @tggagne/ttime
```

Or run from a local clone:

```bash
git clone https://github.com/tggagne/ttime.git
cd ttime
npm link
```

### Install the Agent Skill

```bash
# Preview install destinations without writing files
ttime skill install --dry-run

# Install the skill
ttime skill install
```

This copies `SKILL.md` into:
- `~/.agents/skills/ttime/SKILL.md` (Antigravity, Codex, and other Agent Skills–compatible tools)
- `~/.gemini/skills/ttime/SKILL.md` (Gemini CLI, if `~/.gemini` exists)
- `~/.claude/skills/ttime/SKILL.md` (Claude Code, if `~/.claude` exists)

To install to a custom directory, use `ttime skill install --dir <path>`.

## Usage

```bash
# Time any command (opens the floating dialog automatically)
ttime npm run build
ttime pytest -v

# Use standalone `--` to explicitly mark everything following as the command
ttime -- sleep 5
ttime -p -- echo --help -v

# Run multiple commands concurrently — all appear in the same dialog
ttime sleep 15 &
ttime npm test &

# POSIX `time -p` output format
ttime -p make all

# Toggle Always on Top from the CLI
ttime --on-top cargo build
ttime --no-on-top cargo build

# Run without opening the GUI dialog (still logs to history & prints stats)
ttime --no-app npm test

# Open the dialog manually or view history in the terminal
ttime ui
ttime history
ttime history --cmd "npm test" --summary

# Stop the background daemon and close the dialog
ttime stop
```

## How It Works

- `native/ttime-exec.c` is compiled automatically on `npm install` (via `postinstall`) using `cc` to capture exact kernel `ru_utime` / `ru_stime` via `wait4()` without polluting `stderr`.
- `native/TTimeWindow.swift` is compiled automatically on macOS using `swiftc` to provide a fast, native floating `NSWindow` + `WKWebView` with an Always-on-Top JS bridge.
- `lib/daemon.js` runs a tiny local `127.0.0.1` HTTP + SSE server (ephemeral port, state saved in `~/.ttime/`) that coordinates concurrent `ttime` runs and persists history to `~/.ttime/history.json`.

## License

MIT
