import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NATIVE_DIR } from './config.js';
import { ensureDaemon, requestJson } from './client.js';
import { formatCommand, formatTimeOutput, signalName } from './format.js';
import { appendHistoryEntry } from './store.js';
import { buildNative } from '../scripts/build-native.js';

function getExecBinary() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return null;
  const bin = path.join(NATIVE_DIR, 'ttime-exec');
  if (fs.existsSync(bin)) return bin;
  buildNative({ quiet: true });
  return fs.existsSync(bin) ? bin : null;
}

function runWithNativeExec(execBin, command, args) {
  return new Promise((resolve) => {
    const statsFile = path.join(
      os.tmpdir(),
      `ttime-stats-${process.pid}-${crypto.randomBytes(4).toString('hex')}.json`
    );

    const startNs = process.hrtime.bigint();
    const child = spawn(execBin, [statsFile, command, ...args], {
      stdio: 'inherit',
    });

    const forwardSig = (sig) => {
      if (child.pid) {
        try {
          child.kill(sig);
        } catch {
          // ignore
        }
      }
    };

    process.on('SIGINT', forwardSig);
    process.on('SIGTERM', forwardSig);

    const cleanupListeners = () => {
      process.off('SIGINT', forwardSig);
      process.off('SIGTERM', forwardSig);
    };

    child.on('error', (err) => {
      cleanupListeners();
      try {
        fs.unlinkSync(statsFile);
      } catch {
        // ignore
      }
      const realMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      process.stderr.write(`ttime: ${command}: ${err.message}\n`);
      resolve({
        realMs,
        userMs: 0,
        sysMs: 0,
        exitCode: err.code === 'ENOENT' ? 127 : 126,
        signal: null,
      });
    });

    child.on('close', (code, sig) => {
      cleanupListeners();
      const fallbackRealMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      let stats = null;

      try {
        if (fs.existsSync(statsFile)) {
          stats = JSON.parse(fs.readFileSync(statsFile, 'utf8'));
          fs.unlinkSync(statsFile);
        }
      } catch {
        // ignore
      }

      if (stats) {
        resolve({
          realMs: stats.realMs,
          userMs: stats.userMs,
          sysMs: stats.sysMs,
          exitCode: stats.exitCode,
          signal: signalName(stats.signal),
        });
      } else {
        resolve({
          realMs: fallbackRealMs,
          userMs: 0,
          sysMs: 0,
          exitCode: typeof code === 'number' ? code : 1,
          signal: signalName(sig),
        });
      }
    });
  });
}

function runWithNodeSpawn(command, args) {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    const child = spawn(command, args, {
      stdio: 'inherit',
      shell: false,
    });

    const forwardSig = (sig) => {
      if (child.pid) {
        try {
          child.kill(sig);
        } catch {
          // ignore
        }
      }
    };

    process.on('SIGINT', forwardSig);
    process.on('SIGTERM', forwardSig);

    const cleanupListeners = () => {
      process.off('SIGINT', forwardSig);
      process.off('SIGTERM', forwardSig);
    };

    child.on('error', (err) => {
      cleanupListeners();
      const realMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      process.stderr.write(`ttime: ${command}: ${err.message}\n`);
      resolve({
        realMs,
        userMs: 0,
        sysMs: 0,
        exitCode: err.code === 'ENOENT' ? 127 : 126,
        signal: null,
      });
    });

    child.on('close', (code, sig) => {
      cleanupListeners();
      const realMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      resolve({
        realMs,
        userMs: 0,
        sysMs: 0,
        exitCode: typeof code === 'number' ? code : sig ? 128 : 1,
        signal: signalName(sig),
      });
    });
  });
}

function detectGitBranch(startDir) {
  try {
    let dir = path.resolve(startDir);
    for (let depth = 0; depth < 20; depth++) {
      const dotGit = path.join(dir, '.git');
      if (fs.existsSync(dotGit)) {
        const stat = fs.statSync(dotGit);
        let headPath = null;
        if (stat.isDirectory()) {
          headPath = path.join(dotGit, 'HEAD');
        } else if (stat.isFile()) {
          const content = fs.readFileSync(dotGit, 'utf8').trim();
          const m = content.match(/^gitdir:\s*(.+)$/);
          if (m) {
            const gitDir = path.isAbsolute(m[1]) ? m[1] : path.resolve(dir, m[1]);
            headPath = path.join(gitDir, 'HEAD');
          }
        }
        if (headPath && fs.existsSync(headPath)) {
          const head = fs.readFileSync(headPath, 'utf8').trim();
          if (head.startsWith('ref: refs/heads/')) {
            return head.slice('ref: refs/heads/'.length);
          }
          if (head.length >= 7) {
            return head.slice(0, 7);
          }
        }
        return null;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // ignore git detection errors
  }
  return null;
}

export async function runTimedCommand(
  command,
  args,
  {
    posix = false,
    gui = true,
    onTop = null,
    quietTime = false,
  } = {}
) {
  const id = crypto.randomUUID();
  const cwd = process.cwd();
  const gitBranch = detectGitBranch(cwd);
  const displayCommand = formatCommand(command, args);
  const startedAt = Date.now();

  let daemon = null;
  if (gui) {
    try {
      daemon = await ensureDaemon();
      if (typeof onTop === 'boolean') {
        await requestJson(daemon.port, 'POST', '/api/config', { alwaysOnTop: onTop });
      }
      await requestJson(daemon.port, 'POST', '/api/runs', {
        id,
        command,
        args,
        displayCommand,
        cwd,
        gitBranch,
        runnerPid: process.pid,
        startedAt,
        openWindow: true,
        activateWindow: false,
      });
    } catch {
      // Never block command execution if GUI daemon fails
      daemon = null;
    }
  }

  const execBin = getExecBinary();
  const result = execBin
    ? await runWithNativeExec(execBin, command, args)
    : await runWithNodeSpawn(command, args);

  const finishedAt = Date.now();
  const payload = {
    id,
    command,
    args,
    displayCommand,
    cwd,
    gitBranch,
    startedAt,
    finishedAt,
    realMs: result.realMs,
    userMs: result.userMs,
    sysMs: result.sysMs,
    exitCode: result.exitCode,
    signal: result.signal,
  };

  if (daemon) {
    try {
      await requestJson(daemon.port, 'PATCH', `/api/runs/${encodeURIComponent(id)}`, payload);
    } catch {
      appendHistoryEntry(payload);
    }
  } else {
    appendHistoryEntry(payload);
  }

  if (!quietTime) {
    process.stderr.write(formatTimeOutput(result, { posix }) + '\n');
  }

  return result;
}
