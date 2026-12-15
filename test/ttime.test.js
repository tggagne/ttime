import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { requestJson } from '../lib/client.js';
import { detectProcessAncestry } from '../lib/runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const binPath = path.join(rootDir, 'bin', 'ttime.js');
const daemonScript = path.join(rootDir, 'lib', 'daemon.js');

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ttime-test-'));
}

function runCli(args, { env = {}, cwd = rootDir } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('prints zsh-style timing summary and preserves stdout & exit code 0', async () => {
  const home = makeTempHome();
  try {
    const res = await runCli(
      ['--no-app', '--label', 'hello job', '--', process.execPath, '-e', 'console.log("hello ttime"); for (let i=0; i<1e6; i++) {}'],
      { env: { TTIME_HOME: home } }
    );
    assert.equal(res.code, 0);
    assert.equal(res.stdout.trim(), 'hello ttime');
    assert.match(res.stderr, /hello job\s+\d+\.\d{2}s user \d+\.\d{2}s system \d+% cpu \d+\.\d{3} total/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('supports POSIX -p format and preserves non-zero exit code', async () => {
  const home = makeTempHome();
  try {
    const res = await runCli(
      ['--no-app', '-p', process.execPath, '-e', 'process.exit(42)'],
      { env: { TTIME_HOME: home } }
    );
    assert.equal(res.code, 42);
    assert.match(res.stderr, /real \d+\.\d{2}\nuser \d+\.\d{2}\nsys \d+\.\d{2}/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('records privacy-safe history by default, masks secrets with --record-args, and supports --no-history', async () => {
  const home = makeTempHome();
  try {
    // Default: records command name only, not arguments
    await runCli(['--no-app', 'sleep', '0.05'], { env: { TTIME_HOME: home } });
    // --no-history: skipped
    await runCli(['--no-app', '--no-history', 'sleep', '0.05'], { env: { TTIME_HOME: home } });
    // --record-args: records args with secret values masked
    await runCli(['--no-app', '--record-args', '--', 'echo', '--token', 'supersecret123', 'API_KEY=abc123', 'ok'], {
      env: { TTIME_HOME: home },
    });

    const histJsonRes = await runCli(['history', '--json'], { env: { TTIME_HOME: home } });
    assert.equal(histJsonRes.code, 0);
    const parsed = JSON.parse(histJsonRes.stdout);
    assert.equal(parsed.totalMatched, 2);

    const echoRun = parsed.runs.find((r) => r.command === 'echo');
    assert.ok(echoRun);
    assert.doesNotMatch(echoRun.displayCommand, /supersecret123/);
    assert.doesNotMatch(echoRun.displayCommand, /abc123/);
    assert.match(echoRun.displayCommand, /\*\*\*/);

    const sleepRun = parsed.runs.find((r) => r.command === 'sleep');
    assert.ok(sleepRun);
    assert.equal(sleepRun.displayCommand, 'sleep');

    const summaryRes = await runCli(['history', '--summary', '--cmd', 'sleep'], {
      env: { TTIME_HOME: home },
    });
    assert.equal(summaryRes.code, 0);
    assert.match(summaryRes.stdout, /1 runs \(100% ok\)/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('daemon tracks concurrent running commands, directories, exit codes, alwaysOnTop, and history API', async () => {
  const home = makeTempHome();
  const daemonProc = spawn(process.execPath, [daemonScript], {
    env: { ...process.env, TTIME_HOME: home },
    stdio: 'ignore',
  });

  try {
    const daemonFile = path.join(home, 'daemon.json');
    let info = null;
    for (let i = 0; i < 40; i++) {
      if (fs.existsSync(daemonFile)) {
        info = JSON.parse(fs.readFileSync(daemonFile, 'utf8'));
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(info && info.port, 'daemon should write daemon.json with port');

    const dirA = '/tmp/proj-a';
    const dirB = '/tmp/proj-b';
    await requestJson(info.port, 'POST', '/api/runs', {
      id: 'run-1',
      command: 'npm',
      commandName: 'npm test',
      args: ['test'],
      fullCommand: 'npm test',
      label: 'Unit tests',
      displayCommand: 'Unit tests',
      cwd: dirA,
      gitBranch: 'main',
      runnerPid: 12345,
      parents: [
        { pid: 12340, name: 'zsh' },
        { pid: 12000, name: 'claude' },
      ],
      launcher: 'claude',
      startedAt: Date.now() - 500,
      openWindow: false,
    });
    await requestJson(info.port, 'POST', '/api/runs', {
      id: 'run-2',
      command: 'cargo',
      commandName: 'cargo build',
      args: ['build'],
      displayCommand: 'cargo build',
      cwd: dirB,
      gitBranch: 'feat-x',
      startedAt: Date.now() - 200,
      openWindow: false,
    });

    const state1 = (await requestJson(info.port, 'GET', '/api/state')).data;
    assert.equal(state1.active.length, 2);
    assert.equal(state1.active[0].cwd, dirA);
    assert.equal(state1.active[0].gitBranch, 'main');
    assert.equal(state1.active[0].fullCommand, 'npm test');
    assert.equal(state1.active[0].launcher, 'claude');
    assert.equal(state1.active[0].parents.length, 2);
    assert.equal(state1.active[1].cwd, dirB);

    await requestJson(info.port, 'PATCH', '/api/runs/run-1', {
      realMs: 1200,
      userMs: 300,
      sysMs: 50,
      exitCode: 0,
    });
    await requestJson(info.port, 'PATCH', '/api/runs/run-2', {
      realMs: 3400,
      userMs: 1000,
      sysMs: 200,
      exitCode: 1,
    });

    const state2 = (await requestJson(info.port, 'GET', '/api/state')).data;
    assert.equal(state2.active.length, 0);
    assert.equal(state2.recent.length, 2);
    assert.equal(state2.recent[0].exitCode, 1);
    assert.equal(state2.recent[1].exitCode, 0);

    const cfgRes = (
      await requestJson(info.port, 'POST', '/api/config', { alwaysOnTop: false })
    ).data;
    assert.equal(cfgRes.config.alwaysOnTop, false);

    const hist = (
      await requestJson(info.port, 'GET', '/api/history?command=' + encodeURIComponent('npm test'))
    ).data;
    assert.equal(hist.stats.count, 1);
    assert.equal(hist.stats.avgRealMs, 1200);
    assert.equal(hist.stats.successRate, 100);

    const uiRes = await requestJson(info.port, 'GET', '/');
    assert.equal(uiRes.status, 200);
    assert.match(String(uiRes.data), /<title>ttime<\/title>/);
  } finally {
    daemonProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 100));
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('supports standalone -- separator so everything after it is treated as the command', async () => {
  const home = makeTempHome();
  try {
    const res1 = await runCli(['--no-app', '--', 'sleep', '0.05'], {
      env: { TTIME_HOME: home },
    });
    assert.equal(res1.code, 0);
    assert.match(res1.stderr, /sleep 0\.05\s+\d+\.\d{2}s user/);

    const res2 = await runCli(['--no-app', '--', 'echo', '--help', '-v', '-p'], {
      env: { TTIME_HOME: home },
    });
    assert.equal(res2.code, 0);
    assert.equal(res2.stdout.trim(), '--help -v -p');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('detectProcessAncestry returns parent chain and non-shell launcher', () => {
  const ancestry = detectProcessAncestry();
  assert.ok(Array.isArray(ancestry.parents));
  assert.ok(ancestry.parents.length >= 1, 'should find at least one parent process');
  assert.ok(ancestry.parents[0].pid > 0);
  assert.ok(typeof ancestry.parents[0].name === 'string' && ancestry.parents[0].name.length > 0);
  assert.ok(typeof ancestry.launcher === 'string' && ancestry.launcher.length > 0);
});

test('skill install supports --dry-run and --dir', async () => {
  const home = makeTempHome();
  const target = path.join(home, 'custom-skill-dir');
  try {
    const dry = await runCli(['skill', 'install', '--dry-run', '--dir', target], {
      env: { TTIME_HOME: home },
    });
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /\[dry-run\]/);
    assert.ok(!fs.existsSync(path.join(target, 'SKILL.md')));

    const res = await runCli(['skill', 'install', '--dir', target], {
      env: { TTIME_HOME: home },
    });
    assert.equal(res.code, 0);
    const skillPath = path.join(target, 'SKILL.md');
    assert.ok(fs.existsSync(skillPath));
    const content = fs.readFileSync(skillPath, 'utf8');
    assert.match(content, /longer than 10 seconds/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
