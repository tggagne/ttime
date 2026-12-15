#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR, SKILLS_DIR } from '../lib/config.js';
import { ensureDaemon, getRunningDaemon, requestJson } from '../lib/client.js';
import { formatCommand, formatHumanDuration, shortenPath } from '../lib/format.js';
import { runTimedCommand } from '../lib/runner.js';
import { getAllCommandSummaries, getCommandHistory } from '../lib/store.js';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

function printHelp() {
  console.log(`ttime v${pkg.version} — drop-in \`time\` replacement with a live floating dialog

Usage:
  ttime [options] [--] <command> [args...]
  ttime ui [--on-top | --no-on-top]
  ttime history [command...]
  ttime install-skill [--target <dir>]
  ttime stop

Options (must appear before <command>):
  -p, --posix       Output in POSIX \`time -p\` format
  --no-gui          Do not open or update the floating GUI dialog
  --on-top          Keep the floating dialog always on top
  --no-on-top       Allow other windows above the dialog
  -q, --quiet       Suppress stderr timing summary
  -v, --version     Show version
  -h, --help        Show this help

Examples:
  ttime npm run build
  ttime -p pytest -q
  ttime --no-on-top docker compose up --build
  ttime history "npm run build"
  ttime install-skill`);
}

function handleHistory(cmdArgs) {
  if (cmdArgs.length === 0) {
    const summaries = Object.values(getAllCommandSummaries()).sort(
      (a, b) => (b.lastFinishedAt || 0) - (a.lastFinishedAt || 0)
    );
    if (summaries.length === 0) {
      console.log('No command history recorded yet.');
      return;
    }
    console.log('Command History (most recent first):\n');
    for (const s of summaries.slice(0, 30)) {
      const status = s.lastExitCode === 0 ? 'OK' : `ERR(${s.lastExitCode})`;
      console.log(
        `  ${s.displayCommand}\n    avg ${formatHumanDuration(s.avgRealMs)} | min ${formatHumanDuration(
          s.minRealMs
        )} | max ${formatHumanDuration(s.maxRealMs)} | ${s.count} runs (${s.successRate}% ok) | last: ${status}`
      );
    }
    return;
  }

  const query = cmdArgs.length === 1 ? cmdArgs[0] : formatCommand(cmdArgs[0], cmdArgs.slice(1));
  const data = getCommandHistory(query);
  if (data.stats.count === 0) {
    console.log(`No history found for: ${query}`);
    return;
  }
  const st = data.stats;
  console.log(`History for: ${query}`);
  console.log(
    `  Runs: ${st.count} (${st.successRate}% ok) | Avg: ${formatHumanDuration(
      st.avgRealMs
    )} | Median: ${formatHumanDuration(st.medianRealMs)} | Min: ${formatHumanDuration(
      st.minRealMs
    )} | Max: ${formatHumanDuration(st.maxRealMs)}\n`
  );
  for (const r of data.runs.slice(0, 20)) {
    const badge = r.exitCode === 0 ? '✓ 0' : `✗ ${r.exitCode}`;
    const when = new Date(r.startedAt).toLocaleString();
    console.log(
      `  [${badge}] ${formatHumanDuration(r.realMs).padEnd(9)} ${shortenPath(r.cwd)}  (${when})`
    );
  }
}

function handleInstallSkill(subArgs) {
  const srcSkill = path.join(SKILLS_DIR, 'ttime', 'SKILL.md');
  if (!fs.existsSync(srcSkill)) {
    console.error('Error: bundled SKILL.md not found.');
    process.exit(1);
  }

  const targets = [];
  let customTarget = null;
  for (let i = 0; i < subArgs.length; i++) {
    if (subArgs[i] === '--target' && subArgs[i + 1]) {
      customTarget = subArgs[i + 1];
      i++;
    }
  }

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
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, 'SKILL.md');
    fs.copyFileSync(srcSkill, dest);
    console.log(`Installed ttime skill -> ${dest}`);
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
    if (arg === '--no-gui' || arg === '--headless') {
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
    if (sub === 'install-skill') {
      handleInstallSkill(rest.slice(1));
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
