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
 * Format zsh-style timing summary:
 *   sleep 5  0.00s user 0.00s system 0% cpu 5.010 total
 */
export function formatZshTime({ label, realMs, userMs, sysMs }) {
  const realSec = Math.max(0, Number(realMs) || 0) / 1000;
  const userSec = Math.max(0, Number(userMs) || 0) / 1000;
  const sysSec = Math.max(0, Number(sysMs) || 0) / 1000;
  const cpuPct = realSec > 0 ? Math.round(((userSec + sysSec) / realSec) * 100) : 0;
  const totalStr =
    realSec >= 60
      ? `${Math.floor(realSec / 60)}:${(realSec % 60).toFixed(2).padStart(5, '0')}`
      : realSec.toFixed(3);
  const prefix = label ? `${label}  ` : '';
  return `${prefix}${userSec.toFixed(2)}s user ${sysSec.toFixed(2)}s system ${cpuPct}% cpu ${totalStr} total`;
}

/**
 * Format `time` summary block written to stderr.
 */
export function formatTimeOutput({ label, realMs, userMs, sysMs }, { posix = false } = {}) {
  if (posix) {
    return [
      `real ${formatPosixTime(realMs)}`,
      `user ${formatPosixTime(userMs ?? 0)}`,
      `sys ${formatPosixTime(sysMs ?? 0)}`,
    ].join('\n');
  }
  return formatZshTime({ label, realMs, userMs, sysMs });
}

const SUBCOMMAND_TOOLS = new Set([
  'npm',
  'npx',
  'yarn',
  'pnpm',
  'bun',
  'git',
  'gh',
  'docker',
  'podman',
  'kubectl',
  'helm',
  'cargo',
  'go',
  'aws',
  'gcloud',
  'az',
  'brew',
  'pip',
  'pip3',
  'uv',
  'poetry',
  'terraform',
  'cdk',
  'sam',
  'make',
  'gradle',
  'mvn',
  'dotnet',
  'swift',
  'bazel',
]);

/**
 * Extract a privacy-safe command name (e.g. "npm test", "npm run build", "git push", "sleep")
 * without recording raw arguments.
 */
export function extractCommandName(command, args = []) {
  const base = command.includes('/') ? command.split('/').pop() : command;
  if (!SUBCOMMAND_TOOLS.has(base)) {
    return base;
  }
  const nonFlagArgs = [];
  for (const a of args) {
    if (a.startsWith('-')) break;
    nonFlagArgs.push(a);
    if (nonFlagArgs.length === 2) break;
  }
  if (nonFlagArgs.length === 0) return base;
  // Keep "npm run <script>" (2 words) or "<tool> <subcmd>" (1 word)
  if ((base === 'npm' || base === 'yarn' || base === 'pnpm' || base === 'bun') && nonFlagArgs[0] === 'run' && nonFlagArgs[1]) {
    return `${base} run ${nonFlagArgs[1]}`;
  }
  if (base === 'docker' && nonFlagArgs[0] === 'compose' && nonFlagArgs[1]) {
    return `${base} compose ${nonFlagArgs[1]}`;
  }
  return `${base} ${nonFlagArgs[0]}`;
}

const SECRET_KEY_RE = /(token|secret|pass(word|wd|phrase)?|api[_-]?key|auth(orization)?|credential|private[_-]?key|cookie|session)/i;
const SECRET_VAL_RE = /^(gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|Bearer\s+.+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

/**
 * Mask secret-looking argument values before recording to history.
 */
export function maskSecretArgs(args = []) {
  const masked = [];
  let maskNext = false;

  for (const raw of args) {
    const arg = String(raw);
    if (maskNext) {
      masked.push('***');
      maskNext = false;
      continue;
    }

    // --flag=value or KEY=value
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0) {
      const k = arg.slice(0, eqIdx);
      const v = arg.slice(eqIdx + 1);
      if (SECRET_KEY_RE.test(k) || SECRET_VAL_RE.test(v)) {
        masked.push(`${k}=***`);
        continue;
      }
    }

    // Header like "Authorization: Bearer ..."
    if (/^authorization:/i.test(arg)) {
      masked.push('Authorization: ***');
      continue;
    }

    // Flag whose next argument is a secret (e.g. --token <val>)
    if (arg.startsWith('-') && SECRET_KEY_RE.test(arg)) {
      masked.push(arg);
      maskNext = true;
      continue;
    }

    // Raw token value
    if (SECRET_VAL_RE.test(arg)) {
      masked.push('***');
      continue;
    }

    masked.push(arg);
  }
  return masked;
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
