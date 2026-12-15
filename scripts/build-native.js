#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const nativeDir = path.join(rootDir, 'native');

function isUpToDate(src, bin) {
  if (!fs.existsSync(bin)) return false;
  try {
    return fs.statSync(bin).mtimeMs >= fs.statSync(src).mtimeMs;
  } catch {
    return false;
  }
}

export function buildNative({ quiet = false } = {}) {
  const results = { execBuilt: false, uiBuilt: false };

  // 1. Build POSIX wait4 timing helper (macOS & Linux)
  if (process.platform === 'darwin' || process.platform === 'linux') {
    const src = path.join(nativeDir, 'ttime-exec.c');
    const bin = path.join(nativeDir, 'ttime-exec');
    if (fs.existsSync(src)) {
      if (isUpToDate(src, bin)) {
        results.execBuilt = true;
      } else {
        try {
          execFileSync('cc', ['-O2', '-Wall', '-o', bin, src], {
            stdio: quiet ? 'ignore' : 'inherit',
          });
          results.execBuilt = true;
          if (!quiet) console.log('[ttime] Built native timing helper (ttime-exec)');
        } catch (err) {
          if (!quiet) {
            console.warn(
              '[ttime] Could not compile ttime-exec (falling back to Node wall-clock timer):',
              err.message
            );
          }
        }
      }
    }
  }

  // 2. Build lightweight macOS floating WKWebView dialog (macOS only)
  if (process.platform === 'darwin') {
    const src = path.join(nativeDir, 'TTimeWindow.swift');
    const bin = path.join(nativeDir, 'ttime-ui');
    if (fs.existsSync(src)) {
      if (isUpToDate(src, bin)) {
        results.uiBuilt = true;
      } else {
        try {
          const cacheDir = path.join(os.tmpdir(), 'ttime-swift-module-cache');
          fs.mkdirSync(cacheDir, { recursive: true });
          execFileSync(
            'swiftc',
            [
              '-O',
              '-module-cache-path',
              cacheDir,
              '-framework',
              'Cocoa',
              '-framework',
              'WebKit',
              '-o',
              bin,
              src,
            ],
            { stdio: quiet ? 'ignore' : 'inherit' }
          );
          results.uiBuilt = true;
          if (!quiet) console.log('[ttime] Built native macOS dialog (ttime-ui)');
        } catch (err) {
          if (!quiet) {
            console.warn(
              '[ttime] Could not compile native macOS dialog (will fall back to browser):',
              err.message
            );
          }
        }
      }
    }
  }

  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildNative({ quiet: false });
}
