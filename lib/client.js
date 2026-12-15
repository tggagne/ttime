import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR, ensureDataDir, getPaths } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DAEMON_SCRIPT = path.join(__dirname, 'daemon.js');
const CURRENT_VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')
).version;

export function requestJson(port, method, urlPath, body = null, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: data ? JSON.parse(data) : {} });
          } catch {
            resolve({ status: res.statusCode, data });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);

    if (payload) req.write(payload);
    req.end();
  });
}

function readDaemonInfo() {
  const { daemonFile } = getPaths();
  try {
    if (!fs.existsSync(daemonFile)) return null;
    const info = JSON.parse(fs.readFileSync(daemonFile, 'utf8'));
    if (info && info.port && info.pid) return info;
  } catch {
    // ignore
  }
  return null;
}

async function checkDaemonHealth(info) {
  if (!info || !info.port) return null;
  try {
    const res = await requestJson(info.port, 'GET', '/api/health', null, 500);
    if (res.status === 200 && res.data && res.data.ok === true) {
      return res.data;
    }
  } catch {
    // ignore
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function stopDaemon(info) {
  if (!info) return;
  try {
    await requestJson(info.port, 'POST', '/api/shutdown', null, 800);
  } catch {
    // ignore
  }
  // Wait up to 1.5s for the old daemon to exit cleanly
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (!(await checkDaemonHealth(info))) return;
    await sleep(40);
  }
}

export async function ensureDaemon() {
  const existing = readDaemonInfo();
  const health = await checkDaemonHealth(existing);
  if (health) {
    if (health.version === CURRENT_VERSION) {
      return existing;
    }
    // Auto-restart daemon when CLI was upgraded to a newer version
    await stopDaemon(existing);
  }

  ensureDataDir();
  const { daemonLog } = getPaths();
  const outFd = fs.openSync(daemonLog, 'a');

  const child = spawn(process.execPath, [DAEMON_SCRIPT], {
    detached: true,
    stdio: ['ignore', outFd, outFd],
    env: { ...process.env },
  });
  child.unref();
  fs.closeSync(outFd);

  // Wait up to 3 seconds for daemon to bind and write daemon.json
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    await sleep(50);
    const info = readDaemonInfo();
    if (info && info.pid === child.pid && (await checkDaemonHealth(info))) {
      return info;
    }
    // Another concurrent invocation may have started the daemon first
    if (info && (await checkDaemonHealth(info))) {
      return info;
    }
  }

  throw new Error('Timed out waiting for ttime daemon to start');
}

export async function getRunningDaemon() {
  const info = readDaemonInfo();
  if (await checkDaemonHealth(info)) return info;
  return null;
}
