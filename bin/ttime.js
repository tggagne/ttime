#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR, SKILLS_DIR } from '../lib/config.js';
import { ensureDaemon, getRunningDaemon, requestJson } from '../lib/client.js';
import { formatHumanDuration, shortenPath } from '../lib/format.js';
import { runTimedCommand } from '../lib/runner.js';
import { getAllCommandSummaries, queryHistory } from '../lib/store.js';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

function printHelp() {
  console.log(`Usage: ttime [options] [--] <command> [args...]
       ttime history [filters] [--summary] [--json]
       ttime skill install [--dry-run] [--dir <path>]
       ttime ui | stop

Runs <command>, preserving its output and exit status, and shows it in the
ttime window with wall, user, and system time. When the command finishes,
ttime prints a zsh-style timing summary to stderr:

  sleep 5  0.00s user 0.00s system 0% cpu 5.010 total

Options:
  --no-app         Do not launch or contact the ttime window (alias: --no-gui)
  -q, --quiet      Do not print the timing summary
  --label <text>   Show <text> instead of the command line in the window
  --no-history     Do not record this run in the history file
  --record-args    Also record the arguments (secret-looking values masked)
  --on-top         Keep the floating window always on top
  --no-on-top      Allow other windows above the ttime window
  -p, --posix      Print POSIX \`time -p\` output instead of zsh-style
  -h, --help       Show this help
  -v, --version    Show the ttime version

Environment:
  TTIME_NO_LAUNCH=1          Report to a running window but never launch one
  TTIME_QUIET=1              Do not print the timing summary (same as --quiet)
  TTIME_NO_HISTORY=1         Do not record runs (same as --no-history)
  TTIME_HISTORY_ARGS=1       Record arguments too (same as --record-args)
  TTIME_HISTORY=path         Use this history file
  TTIME_HISTORY_MAX_BYTES=n  Rotate the history file at n bytes (default 10 MB)

Each finished run is appended to the history file with its command name
(such as "npm test" or "git push"), never its arguments unless asked.
Run "ttime history --help" to query it.

Pipelines and shell syntax need a shell: ttime sh -c 'make | tee build.log'
To time a command named history or skill: ttime -- history`);
}

function printHistoryHelp() {
  console.log(`Usage: ttime history [command] [options]

Options:
  --cmd <text>      Filter by command name or label (substring match)
  --cwd <path>      Filter by working directory (substring match)
  --branch <name>   Filter by git branch (substring match)
  --exit <val>      Filter by exit code, "ok", or "fail"
  --limit <n>       Maximum runs to display (default: 30)
  --summary         Show per-command summary stats (avg, min, max, success rate)
  --json            Output machine-readable JSON
  -h, --help        Show this help`);
}

function handleHistory(subArgs) {
  let cmd = null;
  let cwd = null;
  let branch = null;
  let exit = null;
  let limit = 30;
  let summary = false;
  let asJson = false;
  const positional = [];

  for (let i = 0; i < subArgs.length; i++) {
    const arg = subArgs[i];
    if (arg === '-h' || arg === '--help') {
      printHistoryHelp();
      return;
    }
    if (arg === '--summary') {
      summary = true;
      continue;
    }
    if (arg === '--json') {
      asJson = true;
      continue;
    }
    if (arg === '--cmd' && subArgs[i + 1]) {
      cmd = subArgs[++i];
      continue;
    }
    if (arg === '--cwd' && subArgs[i + 1]) {
      cwd = subArgs[++i];
      continue;
    }
    if (arg === '--branch' && subArgs[i + 1]) {
      branch = subArgs[++i];
      continue;
    }
    if (arg === '--exit' && subArgs[i + 1]) {
      exit = subArgs[++i];
      continue;
    }
    if (arg === '--limit' && subArgs[i + 1]) {
      const n = Number(subArgs[++i]);
      if (Number.isFinite(n) && n > 0) limit = n;
      continue;
    }
    positional.push(arg);
  }

  if (!cmd && positional.length > 0) {
    cmd = positional.join(' ');
  }

  const result = queryHistory({ cmd, cwd, branch, exit, limit: summary ? 10000 : limit });

  if (summary) {
    const summaries = Object.values(getAllCommandSummaries(result.runs.slice().reverse())).sort(
      (a, b) => (b.lastFinishedAt || 0) - (a.lastFinishedAt || 0)
    );
    if (asJson) {
      console.log(JSON.stringify({ totalMatched: result.totalMatched, summaries }, null, 2));
      return;
    }
    if (summaries.length === 0) {
      console.log('No matching history found.');
      return;
    }
    for (const s of summaries.slice(0, limit)) {
      const status = s.lastExitCode === 0 ? 'OK' : `ERR(${s.lastExitCode})`;
      console.log(
        `${s.displayCommand}\n  avg ${formatHumanDuration(s.avgRealMs)} | med ${formatHumanDuration(
          s.medianRealMs
        )} | min ${formatHumanDuration(s.minRealMs)} | max ${formatHumanDuration(
          s.maxRealMs
        )} | ${s.count} runs (${s.successRate}% ok) | last: ${status}`
      );
    }
    return;
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (result.runs.length === 0) {
    console.log(cmd ? `No history found for: ${cmd}` : 'No command history recorded yet.');
    return;
  }

  const st = result.stats;
  console.log(
    `Matched ${result.totalMatched} runs (${st.successRate}% ok) | Avg: ${formatHumanDuration(
      st.avgRealMs
    )} | Median: ${formatHumanDuration(st.medianRealMs)} | Min: ${formatHumanDuration(
      st.minRealMs
    )} | Max: ${formatHumanDuration(st.maxRealMs)}\n`
  );
  for (const r of result.runs) {
    const badge = r.exitCode === 0 ? 'exit 0' : `exit ${r.exitCode}`;
    const when = new Date(r.startedAt).toLocaleString();
    const br = r.gitBranch ? ` (${r.gitBranch})` : '';
    console.log(
      `  [${badge}] ${formatHumanDuration(r.realMs).padEnd(8)} ${r.displayCommand}  —  ${shortenPath(
        r.cwd
      )}${br}  (${when})`
    );
  }
}

function handleSkillInstall(subArgs) {
  const srcSkill = path.join(SKILLS_DIR, 'ttime', 'SKILL.md');
  if (!fs.existsSync(srcSkill)) {
    console.error('Error: bundled SKILL.md not found.');
    process.exit(1);
  }

  let dryRun = false;
  let customTarget = null;

  for (let i = 0; i < subArgs.length; i++) {
    const arg = subArgs[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if ((arg === '--dir' || arg === '--target') && subArgs[i + 1]) {
      customTarget = subArgs[++i];
    } else if (arg === '-h' || arg === '--help') {
      console.log('Usage: ttime skill install [--dry-run] [--dir <path>]');
      return;
    }
  }

  const targets = [];
  if (customTarget) {
    targets.push(path.resolve(customTarget));
  } else {
    targets.push(path.join(os.homedir(), '.agents', 'skills', 'ttime'));
    const geminiDir = path.join(os.homedir(), '.gemini');
    if (fs.existsSync(geminiDir)) {
      targets.push(path.join(geminiDir, 'skills', 'ttime'));
    }
    const claudeDir = path.join(os.homedir(), '.claude');
    if (fs.existsSync(claudeDir)) {
      targets.push(path.join(claudeDir, 'skills', 'ttime'));
    }
  }

  for (const dir of targets) {
    const dest = path.join(dir, 'SKILL.md');
    if (dryRun) {
      console.log(`[dry-run] Would install ttime skill -> ${dest}`);
    } else {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(srcSkill, dest);
      console.log(`Installed ttime skill -> ${dest}`);
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    printHelp();
    process.exit(0);
  }

  const opts = {
    posix: false,
    gui: true,
    onTop: null,
    quietTime: false,
    label: null,
    noHistory: false,
    recordArgs: false,
  };

  let i = 0;
  let explicitCommand = false;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === '--') {
      explicitCommand = true;
      i++;
      break;
    }
    if (arg === '-p' || arg === '--posix') {
      opts.posix = true;
      i++;
      continue;
    }
    if (arg === '--no-app' || arg === '--no-gui' || arg === '--headless') {
      opts.gui = false;
      i++;
      continue;
    }
    if (arg === '--on-top') {
      opts.onTop = true;
      i++;
      continue;
    }
    if (arg === '--no-on-top') {
      opts.onTop = false;
      i++;
      continue;
    }
    if (arg === '-q' || arg === '--quiet') {
      opts.quietTime = true;
      i++;
      continue;
    }
    if (arg === '--no-history') {
      opts.noHistory = true;
      i++;
      continue;
    }
    if (arg === '--record-args') {
      opts.recordArgs = true;
      i++;
      continue;
    }
    if (arg === '--label') {
      if (i + 1 >= argv.length) {
        console.error('ttime: --label requires a value');
        process.exit(2);
      }
      opts.label = argv[i + 1];
      i += 2;
      continue;
    }
    if (arg.startsWith('--label=')) {
      opts.label = arg.slice('--label='.length);
      i++;
      continue;
    }
    if (arg === '-h' || arg === '--help') {
      printHelp();
      process.exit(0);
    }
    if (arg === '-v' || arg === '--version') {
      console.log(pkg.version);
      process.exit(0);
    }
    break;
  }

  const rest = argv.slice(i);
  if (rest.length === 0) {
    printHelp();
    process.exit(0);
  }

  if (!explicitCommand) {
    const sub = rest[0];
    if (sub === 'ui') {
      const daemon = await ensureDaemon();
      if (typeof opts.onTop === 'boolean') {
        await requestJson(daemon.port, 'POST', '/api/config', { alwaysOnTop: opts.onTop });
      }
      await requestJson(daemon.port, 'POST', '/api/window/show', { activate: true });
      process.exit(0);
    }
    if (sub === 'history') {
      handleHistory(rest.slice(1));
      process.exit(0);
    }
    if (sub === 'skill') {
      if (rest[1] === 'install') {
        handleSkillInstall(rest.slice(2));
        process.exit(0);
      }
      console.log('Usage: ttime skill install [--dry-run] [--dir <path>]');
      process.exit(rest[1] === '--help' || rest[1] === '-h' ? 0 : 1);
    }
    if (sub === 'install-skill') {
      handleSkillInstall(rest.slice(1));
      process.exit(0);
    }
    if (sub === 'stop') {
      const daemon = await getRunningDaemon();
      if (daemon) {
        await requestJson(daemon.port, 'POST', '/api/shutdown');
        console.log('Stopped ttime daemon.');
      } else {
        console.log('ttime daemon is not running.');
      }
      process.exit(0);
    }
  }

  const [command, ...cmdArgs] = rest;
  const result = await runTimedCommand(command, cmdArgs, opts);
  process.exit(result.exitCode);
}

main().catch((err) => {
  console.error(`ttime: ${err.message}`);
  process.exit(1);
});
