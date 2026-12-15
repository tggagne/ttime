import os from 'node:os';

/**
 * Format milliseconds like bash `time` (e.g., "0m1.234s").
 */
export function formatBashTime(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalSec = safeMs / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec - mins * 60;
  return `${mins}m${secs.toFixed(3)}s`;
}

/**
 * Format milliseconds like POSIX `time -p` (e.g., "1.23").
 */
export function formatPosixTime(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  return (safeMs / 1000).toFixed(2);
}

/**
 * Format milliseconds for human-readable UI display (e.g. "0.4s", "14.2s", "2m 05.3s").
 */
export function formatHumanDuration(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalSec = safeMs / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec - mins * 60;
  if (mins < 60) {
    return `${mins}m ${secs.toFixed(1).padStart(4, '0')}s`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${String(remMins).padStart(2, '0')}m ${Math.floor(secs).toString().padStart(2, '0')}s`;
}

/**
 * Format `time` summary block written to stderr.
 */
export function formatTimeOutput({ realMs, userMs, sysMs }, { posix = false } = {}) {
  if (posix) {
    return [
      `real ${formatPosixTime(realMs)}`,
      `user ${formatPosixTime(userMs ?? 0)}`,
      `sys ${formatPosixTime(sysMs ?? 0)}`,
    ].join('\n');
  }
  return [
    '',
    `real\t${formatBashTime(realMs)}`,
    `user\t${formatBashTime(userMs ?? 0)}`,
    `sys\t${formatBashTime(sysMs ?? 0)}`,
  ].join('\n');
}

/**
 * Format command + args into a clean shell-like display string.
 */
export function formatCommand(command, args = []) {
  const quoteIfNeeded = (part) => {
    if (part === '') return "''";
    if (/^[A-Za-z0-9_./:=+-]+$/.test(part)) return part;
    return `'${String(part).replace(/'/g, "'\\''")}'`;
  };
  return [command, ...args].map(quoteIfNeeded).join(' ');
}

/**
 * Shorten home directory prefix for cleaner display.
 */
export function shortenPath(p) {
  if (!p) return '';
  const home = os.homedir();
  if (p === home) return '~';
  if (p.startsWith(home + '/')) return '~' + p.slice(home.length);
  return p;
}

const SIGNAL_NAMES = {
  1: 'SIGHUP',
  2: 'SIGINT',
  3: 'SIGQUIT',
  6: 'SIGABRT',
  9: 'SIGKILL',
  13: 'SIGPIPE',
  15: 'SIGTERM',
};

export function signalName(sig) {
  if (!sig) return null;
  if (typeof sig === 'string') return sig;
  return SIGNAL_NAMES[sig] || `SIG${sig}`;
}
