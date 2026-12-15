# ttime

A drop-in replacement for `time` that prints the same `real` / `user` / `sys` stats while showing a lightweight live floating dialog for all currently running commands.

## Features

- **Drop-in `time` stats**: Measures exact kernel `real`, `user`, and `sys` CPU time (via POSIX `wait4` on macOS/Linux) and preserves stdio & exit codes.
- **Live floating dialog**: Lightweight native macOS window (`Swift` + `WKWebView`, ~instant startup, zero npm dependencies; automatic browser fallback on Linux/Windows).
- **Concurrent commands**: Multiple `ttime` invocations report to a shared local daemon and display together with live ticking elapsed seconds and each command's working directory.
- **Always on Top toggle**: Pin or unpin the dialog above other windows from the header button or via `--on-top` / `--no-on-top`.
- **Red / Green exit code labels**: Finished commands show a green `✓ exit 0` badge on success or a red `✗ exit N` badge on failure.
- **Click-to-inspect history & average runtime**: Click any running or finished command to see its average runtime, min/max/median, success rate, recent runs chart, and full run history.
- **Agent skill included**: Ships with `skills/ttime/SKILL.md` so AI coding agents automatically use `ttime` for commands expected to take longer than 10 seconds.

## Install

Install directly from GitHub via tarball URL (pure HTTPS — no `git`, SSH key, or npm auth token required):

```bash
npm install -g https://github.com/tggagne/ttime/archive/refs/heads/main.tar.gz
```

Or run from a local clone:

```bash
git clone https://github.com/tggagne/ttime.git
cd ttime
npm link
```

### Install the Agent Skill

```bash
ttime install-skill
```

This copies `SKILL.md` into:
- `~/.agents/skills/ttime/SKILL.md` (Antigravity, Codex, and other Agent Skills–compatible tools)
- `~/.gemini/skills/ttime/SKILL.md` (Gemini CLI, if `~/.gemini` exists)
- `~/.claude/skills/ttime/SKILL.md` (Claude Code, if `~/.claude` exists)

You can also pass `--target <dir>` to install to a custom directory.

## Usage

```bash
# Time any command (opens the floating dialog automatically)
ttime npm run build
ttime pytest -v

# Run multiple commands concurrently — all appear in the same dialog
ttime sleep 15 &
ttime npm test &

# POSIX `time -p` output format
ttime -p make all

# Toggle Always on Top from the CLI
ttime --on-top cargo build
ttime --no-on-top cargo build

# Run without opening the GUI dialog (still logs to history & prints stats)
ttime --no-gui npm test

# Open the dialog manually or view history in the terminal
ttime ui
ttime history
ttime history "npm run build"

# Stop the background daemon and close the dialog
ttime stop
```

## How It Works

- `native/ttime-exec.c` is compiled automatically on `npm install` (via `postinstall`) using `cc` to capture exact kernel `ru_utime` / `ru_stime` via `wait4()` without polluting `stderr`.
- `native/TTimeWindow.swift` is compiled automatically on macOS using `swiftc` to provide a fast, native floating `NSWindow` + `WKWebView` with an Always-on-Top JS bridge.
- `lib/daemon.js` runs a tiny local `127.0.0.1` HTTP + SSE server (ephemeral port, state saved in `~/.ttime/`) that coordinates concurrent `ttime` runs and persists history to `~/.ttime/history.json`.

## License

MIT
