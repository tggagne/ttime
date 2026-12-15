import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const NATIVE_DIR = path.join(ROOT_DIR, 'native');
export const UI_DIR = path.join(ROOT_DIR, 'ui');
export const SKILLS_DIR = path.join(ROOT_DIR, 'skills');

export function getDataDir() {
  return process.env.TTIME_HOME || path.join(os.homedir(), '.ttime');
}

export function ensureDataDir() {
  const dir = getDataDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getPaths() {
  const dir = getDataDir();
  return {
    dataDir: dir,
    daemonFile: path.join(dir, 'daemon.json'),
    historyFile: process.env.TTIME_HISTORY
      ? path.resolve(process.env.TTIME_HISTORY)
      : path.join(dir, 'history.json'),
    configFile: path.join(dir, 'config.json'),
    daemonLog: path.join(dir, 'daemon.log'),
  };
}

export function getHistoryMaxBytes() {
  const envVal = Number(process.env.TTIME_HISTORY_MAX_BYTES);
  if (Number.isFinite(envVal) && envVal > 0) return envVal;
  return 10 * 1024 * 1024; // 10 MB default
}

const DEFAULT_CONFIG = {
  alwaysOnTop: true,
  maxHistoryEntries: 5000,
};

export function loadConfig() {
  const { configFile } = getPaths();
  try {
    if (fs.existsSync(configFile)) {
      const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      return { ...DEFAULT_CONFIG, ...raw };
    }
  } catch {
    // ignore corrupt config
  }
  return { ...DEFAULT_CONFIG };
}

export function saveConfig(partial) {
  ensureDataDir();
  const { configFile } = getPaths();
  const next = { ...loadConfig(), ...partial };
  const tmp = `${configFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, configFile);
  return next;
}
