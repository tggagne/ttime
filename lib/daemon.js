#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NATIVE_DIR,
  ROOT_DIR,
  UI_DIR,
  ensureDataDir,
  getPaths,
  loadConfig,
  saveConfig,
} from './config.js';
import {
  appendHistoryEntry,
  getAllCommandSummaries,
  getCommandHistory,
  loadAllHistory,
} from './store.js';
import { buildNative } from '../scripts/build-native.js';

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
const activeRuns = new Map();
let recentRuns = [];
const MAX_RECENT = 500;
const sseClients = new Set();

function hydrateRecentRuns() {
  const cfg = loadConfig();
  const clearedAt = Number(cfg.clearedAt) || 0;
  const all = loadAllHistory();
  recentRuns = all
    .filter((r) => (r.finishedAt || r.startedAt || 0) > clearedAt)
    .slice(-MAX_RECENT)
    .reverse();
}

let server = null;
let serverPort = 0;
let uiProcess = null;

function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function getFullState() {
  return {
    active: Array.from(activeRuns.values()).sort((a, b) => a.startedAt - b.startedAt),
    recent: recentRuns,
    config: loadConfig(),
    summaries: getAllCommandSummaries(),
    platform: process.platform,
    now: Date.now(),
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function ensureWindow({ activate = false } = {}) {
  const url = `http://127.0.0.1:${serverPort}/`;
  const config = loadConfig();

  if (process.platform === 'darwin') {
    if (uiProcess && !uiProcess.killed && uiProcess.exitCode === null) {
      broadcast('window:show', { activate, alwaysOnTop: config.alwaysOnTop });
      return { launched: false, alreadyOpen: true, mode: 'macos-native' };
    }

    const uiBin = path.join(NATIVE_DIR, 'ttime-ui');
    if (!fs.existsSync(uiBin)) {
      buildNative({ quiet: true });
    }

    if (fs.existsSync(uiBin)) {
      const args = [
        '--url',
        url,
        '--on-top',
        config.alwaysOnTop ? 'true' : 'false',
        '--version',
        pkg.version,
      ];
      if (activate) args.push('--activate');

      uiProcess = spawn(uiBin, args, {
        detached: false,
        stdio: 'ignore',
      });
      uiProcess.on('exit', () => {
        uiProcess = null;
      });
      uiProcess.on('error', () => {
        uiProcess = null;
      });
      return { launched: true, mode: 'macos-native' };
    }
  }

  // Fallback for Linux/Windows or if Swift binary couldn't be compiled: open browser if no SSE client is connected
  if (sseClients.size === 0) {
    if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'linux') {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    }
    return { launched: true, mode: 'browser' };
  }

  return { launched: false, alreadyOpen: true, mode: 'browser' };
}

function sweepStaleRuns() {
  let changed = false;
  for (const [id, run] of activeRuns.entries()) {
    if (run.runnerPid && !isPidAlive(run.runnerPid)) {
      const finishedAt = Date.now();
      const finished = {
        ...run,
        status: 'finished',
        finishedAt,
        realMs: Math.max(0, finishedAt - run.startedAt),
        userMs: 0,
        sysMs: 0,
        exitCode: 137,
        signal: 'SIGKILL',
        aborted: true,
      };
      activeRuns.delete(id);
      recentRuns.unshift(finished);
      if (recentRuns.length > MAX_RECENT) recentRuns = recentRuns.slice(0, MAX_RECENT);
      appendHistoryEntry(finished);
      changed = true;
    }
  }
  if (changed) {
    broadcast('state', getFullState());
  }
}

async function handleRequest(req, res) {
  const urlObj = new URL(req.url, `http://127.0.0.1:${serverPort}`);
  const pathname = urlObj.pathname;
  const method = req.method;

  try {
    if (method === 'GET' && pathname === '/') {
      const htmlPath = path.join(UI_DIR, 'index.html');
      const html = fs.readFileSync(htmlPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, pid: process.pid, port: serverPort, version: pkg.version });
      return;
    }

    if (method === 'GET' && pathname === '/api/state') {
      sendJson(res, 200, getFullState());
      return;
    }

    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(getFullState())}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/runs') {
      const body = await readJsonBody(req);
      const run = {
        id: body.id,
        command: body.command,
        commandName: body.commandName || body.command,
        args: Array.isArray(body.args) ? body.args : [],
        fullCommand: body.fullCommand || body.displayCommand,
        label: body.label || null,
        displayCommand: body.displayCommand,
        cwd: body.cwd,
        gitBranch: body.gitBranch || null,
        runnerPid: body.runnerPid || null,
        parents: Array.isArray(body.parents) ? body.parents : [],
        launcher: body.launcher || null,
        startedAt: body.startedAt || Date.now(),
        status: 'running',
      };
      activeRuns.set(run.id, run);

      if (body.openWindow !== false) {
        ensureWindow({ activate: Boolean(body.activateWindow) });
      }

      broadcast('state', getFullState());
      sendJson(res, 201, { ok: true, run });
      return;
    }

    if (method === 'PATCH' && pathname.startsWith('/api/runs/')) {
      const id = decodeURIComponent(pathname.slice('/api/runs/'.length));
      const body = await readJsonBody(req);
      const existing = activeRuns.get(id);
      const finishedAt = body.finishedAt || Date.now();

      const completed = {
        id,
        command: body.command ?? existing?.command ?? '',
        commandName: body.commandName ?? existing?.commandName ?? body.command ?? '',
        args: body.args ?? existing?.args ?? [],
        fullCommand: body.fullCommand ?? existing?.fullCommand ?? body.displayCommand ?? existing?.displayCommand ?? '',
        label: body.label ?? existing?.label ?? null,
        displayCommand: body.displayCommand ?? existing?.displayCommand ?? '',
        cwd: body.cwd ?? existing?.cwd ?? '',
        gitBranch: body.gitBranch ?? existing?.gitBranch ?? null,
        runnerPid: body.runnerPid ?? existing?.runnerPid ?? null,
        parents: Array.isArray(body.parents) ? body.parents : (existing?.parents ?? []),
        launcher: body.launcher ?? existing?.launcher ?? null,
        startedAt: body.startedAt ?? existing?.startedAt ?? finishedAt,
        finishedAt,
        realMs: Number(body.realMs ?? Math.max(0, finishedAt - (existing?.startedAt ?? finishedAt))),
        userMs: Number(body.userMs ?? 0),
        sysMs: Number(body.sysMs ?? 0),
        exitCode: typeof body.exitCode === 'number' ? body.exitCode : 0,
        signal: body.signal || null,
        status: 'finished',
      };

      activeRuns.delete(id);
      recentRuns.unshift(completed);
      if (recentRuns.length > MAX_RECENT) {
        recentRuns = recentRuns.slice(0, MAX_RECENT);
      }
      if (body.recordHistory !== false) {
        appendHistoryEntry({
          ...completed,
          displayCommand: body.historyDisplay ?? completed.displayCommand,
        });
      }
      broadcast('state', getFullState());
      sendJson(res, 200, { ok: true, run: completed });
      return;
    }

    if (method === 'POST' && pathname === '/api/runs/clear') {
      recentRuns = [];
      saveConfig({ clearedAt: Date.now() });
      broadcast('state', getFullState());
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'DELETE' && pathname.startsWith('/api/runs/')) {
      const id = decodeURIComponent(pathname.slice('/api/runs/'.length));
      recentRuns = recentRuns.filter((r) => r.id !== id);
      broadcast('state', getFullState());
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && pathname === '/api/history') {
      const command = urlObj.searchParams.get('command');
      const cwd = urlObj.searchParams.get('cwd') || null;
      if (!command) {
        sendJson(res, 200, { summaries: getAllCommandSummaries() });
        return;
      }
      sendJson(res, 200, getCommandHistory(command, { cwd }));
      return;
    }

    if (method === 'POST' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      const updates = {};
      if (typeof body.alwaysOnTop === 'boolean') {
        updates.alwaysOnTop = body.alwaysOnTop;
      }
      const next = saveConfig(updates);
      broadcast('config', next);
      broadcast('state', getFullState());
      sendJson(res, 200, { ok: true, config: next });
      return;
    }

    if (method === 'POST' && pathname === '/api/window/show') {
      const body = await readJsonBody(req);
      const result = ensureWindow({ activate: body.activate !== false });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (method === 'POST' && pathname === '/api/shutdown') {
      cleanupDaemonFile();
      sendJson(res, 200, { ok: true });
      setTimeout(() => shutdown(), 20);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
}

function cleanupDaemonFile() {
  const { daemonFile } = getPaths();
  try {
    if (fs.existsSync(daemonFile)) {
      const data = JSON.parse(fs.readFileSync(daemonFile, 'utf8'));
      if (data.pid === process.pid) {
        fs.unlinkSync(daemonFile);
      }
    }
  } catch {
    // ignore
  }
}

function shutdown() {
  if (uiProcess && !uiProcess.killed) {
    try {
      uiProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  cleanupDaemonFile();
  if (server) {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  } else {
    process.exit(0);
  }
}

export function startDaemon({ port = Number(process.env.TTIME_PORT) || 0 } = {}) {
  ensureDataDir();
  hydrateRecentRuns();
  server = http.createServer(handleRequest);

  server.listen(port, '127.0.0.1', () => {
    const addr = server.address();
    serverPort = addr.port;
    const { daemonFile } = getPaths();
    const tmp = `${daemonFile}.${process.pid}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ pid: process.pid, port: serverPort, version: pkg.version, startedAt: Date.now() }) + '\n',
      'utf8'
    );
    fs.renameSync(tmp, daemonFile);
  });

  const sweeper = setInterval(sweepStaleRuns, 5000);
  sweeper.unref();

  // Keep SSE connections alive with periodic comments
  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 20000);
  heartbeat.unref();

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('exit', cleanupDaemonFile);

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startDaemon();
}
