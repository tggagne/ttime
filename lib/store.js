import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDir, getHistoryMaxBytes, getPaths, loadConfig } from './config.js';

function readHistoryRaw() {
  const { historyFile } = getPaths();
  try {
    if (!fs.existsSync(historyFile)) {
      return { version: 1, runs: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    if (parsed && Array.isArray(parsed.runs)) {
      return parsed;
    }
  } catch {
    // ignore corrupt history file
  }
  return { version: 1, runs: [] };
}

function writeHistoryRaw(data) {
  ensureDataDir();
  const { historyFile } = getPaths();
  fs.mkdirSync(path.dirname(historyFile), { recursive: true });

  const maxBytes = getHistoryMaxBytes();
  let serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes && data.runs.length > 1) {
    // Rotate oldest entries out to stay under maxBytes
    while (data.runs.length > 1 && Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      const drop = Math.max(1, Math.floor(data.runs.length * 0.2));
      data.runs = data.runs.slice(drop);
      serialized = JSON.stringify(data);
    }
  }

  const tmp = `${historyFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, serialized, 'utf8');
  fs.renameSync(tmp, historyFile);
}

export function appendHistoryEntry(entry) {
  const config = loadConfig();
  const maxEntries = config.maxHistoryEntries || 5000;
  const data = readHistoryRaw();
  data.runs.push(entry);
  if (data.runs.length > maxEntries) {
    data.runs = data.runs.slice(data.runs.length - maxEntries);
  }
  writeHistoryRaw(data);
  return entry;
}

export function loadAllHistory() {
  return readHistoryRaw().runs;
}

export function computeStats(runs) {
  if (!runs || runs.length === 0) {
    return {
      count: 0,
      successCount: 0,
      failureCount: 0,
      successRate: 0,
      avgRealMs: null,
      minRealMs: null,
      maxRealMs: null,
      medianRealMs: null,
      lastRealMs: null,
      avgUserMs: null,
      avgSysMs: null,
    };
  }

  let sumReal = 0;
  let sumUser = 0;
  let sumSys = 0;
  let minReal = Infinity;
  let maxReal = -Infinity;
  let successCount = 0;
  const reals = [];

  for (const r of runs) {
    const real = Number(r.realMs) || 0;
    const user = Number(r.userMs) || 0;
    const sys = Number(r.sysMs) || 0;
    sumReal += real;
    sumUser += user;
    sumSys += sys;
    if (real < minReal) minReal = real;
    if (real > maxReal) maxReal = real;
    if (r.exitCode === 0) successCount++;
    reals.push(real);
  }

  reals.sort((a, b) => a - b);
  const mid = Math.floor(reals.length / 2);
  const medianRealMs =
    reals.length % 2 === 0 ? (reals[mid - 1] + reals[mid]) / 2 : reals[mid];

  const count = runs.length;
  const failureCount = count - successCount;
  const latest = runs[runs.length - 1];

  return {
    count,
    successCount,
    failureCount,
    successRate: count > 0 ? Math.round((successCount / count) * 100) : 0,
    avgRealMs: sumReal / count,
    minRealMs: minReal,
    maxRealMs: maxReal,
    medianRealMs,
    lastRealMs: Number(latest.realMs) || 0,
    avgUserMs: sumUser / count,
    avgSysMs: sumSys / count,
  };
}

export function getCommandHistory(queryKey, { cwd = null, limit = 100 } = {}) {
  const all = loadAllHistory();
  const matched = all.filter((r) => {
    const matchesCmd =
      r.displayCommand === queryKey ||
      r.commandName === queryKey;
    if (!matchesCmd) return false;
    if (cwd && r.cwd !== cwd) return false;
    return true;
  });

  const stats = computeStats(matched);
  const runsNewestFirst = matched.slice(-limit).reverse();

  return {
    displayCommand: queryKey,
    cwd: cwd || null,
    stats,
    runs: runsNewestFirst,
  };
}

export function queryHistory({
  cmd = null,
  cwd = null,
  branch = null,
  exit = null,
  limit = 100,
} = {}) {
  const all = loadAllHistory();
  const cmdLower = cmd ? cmd.toLowerCase() : null;
  const cwdLower = cwd ? cwd.toLowerCase() : null;
  const branchLower = branch ? branch.toLowerCase() : null;

  const matched = all.filter((r) => {
    if (cmdLower) {
      const hay = `${r.commandName || ''} ${r.displayCommand || ''}`.toLowerCase();
      if (!hay.includes(cmdLower)) return false;
    }
    if (cwdLower && !(r.cwd || '').toLowerCase().includes(cwdLower)) {
      return false;
    }
    if (branchLower && !(r.gitBranch || '').toLowerCase().includes(branchLower)) {
      return false;
    }
    if (exit !== null && exit !== undefined) {
      if (exit === 'ok' || exit === 'success') {
        if (r.exitCode !== 0) return false;
      } else if (exit === 'fail' || exit === 'error') {
        if (r.exitCode === 0) return false;
      } else if (Number(r.exitCode) !== Number(exit)) {
        return false;
      }
    }
    return true;
  });

  const stats = computeStats(matched);
  const runs = matched.slice(-limit).reverse();
  return { stats, runs, totalMatched: matched.length };
}

export function getAllCommandSummaries(runsInput = null) {
  const all = runsInput || loadAllHistory();
  const grouped = new Map();

  for (const r of all) {
    const key = r.commandName || r.displayCommand;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(r);
  }

  const summaries = {};
  for (const [cmd, runs] of grouped.entries()) {
    const stats = computeStats(runs);
    const last = runs[runs.length - 1];
    summaries[cmd] = {
      displayCommand: cmd,
      commandName: cmd,
      count: stats.count,
      avgRealMs: stats.avgRealMs,
      medianRealMs: stats.medianRealMs,
      minRealMs: stats.minRealMs,
      maxRealMs: stats.maxRealMs,
      successRate: stats.successRate,
      lastExitCode: last ? last.exitCode : null,
      lastFinishedAt: last ? last.finishedAt : null,
      lastCwd: last ? last.cwd : null,
    };
  }

  return summaries;
}
