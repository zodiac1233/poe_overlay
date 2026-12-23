// Lightweight millisecond profiler for hotkey -> ring -> copy -> panel latency.
// Writes timing/state numbers only (no item text, no cookies, no account info)
// to %APPDATA%/XileHUD/hotkey-debug.log so PC stalls can be diagnosed directly.
import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { monitorEventLoopDelay, performance, type IntervalHistogram } from 'node:perf_hooks';

const MAX_BYTES = 256 * 1024;
const bootAt = performance.now();

let logPath = '';
let bytesWritten = 0;
let seq = 0;
let writing = false;
const queue: string[] = [];
let loopMonitor: IntervalHistogram | undefined;

const round = (n: number) => Math.round(n * 10) / 10;

function flush() {
  if (writing || !logPath || !queue.length) return;
  if (bytesWritten >= MAX_BYTES) {
    queue.length = 0;
    return;
  }
  writing = true;
  const chunk = queue.splice(0, queue.length).join('');
  bytesWritten += Buffer.byteLength(chunk, 'utf8');
  fs.appendFile(logPath, chunk, 'utf8', () => {
    writing = false;
    if (queue.length) flush();
  });
}

export function initHotkeyDebug(bootInfo: Record<string, unknown>): string {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    logPath = path.join(dir, 'hotkey-debug.log');
    if (fs.existsSync(logPath)) {
      try { fs.copyFileSync(logPath, path.join(dir, 'hotkey-debug.prev.log')); } catch {}
    }
    fs.writeFileSync(logPath, '');
    bytesWritten = 0;
  } catch {
    logPath = '';
  }
  if (!loopMonitor) {
    try {
      loopMonitor = monitorEventLoopDelay({ resolution: 10 });
      loopMonitor.enable();
    } catch {}
  }
  logHotkeyEvent('boot', bootInfo);
  return logPath;
}

export function stopHotkeyDebug(): void {
  try { loopMonitor?.disable(); } catch {}
  loopMonitor = undefined;
}

export function nextHotkeySeq(): number {
  return ++seq;
}

export function nowMs(): number {
  return performance.now();
}

export function msSince(start: number): number {
  return round(performance.now() - start);
}

export function sampleLoopDelay(): { loopMaxMs?: number; loopP99Ms?: number; loopMeanMs?: number } {
  if (!loopMonitor) return {};
  try {
    const max = loopMonitor.max;
    const p99 = loopMonitor.percentile(99);
    const mean = loopMonitor.mean;
    loopMonitor.reset();
    return {
      ...(Number.isFinite(max) && max >= 0 ? { loopMaxMs: round(max / 1e6) } : {}),
      ...(Number.isFinite(p99) && p99 >= 0 ? { loopP99Ms: round(p99 / 1e6) } : {}),
      ...(Number.isFinite(mean) && mean >= 0 ? { loopMeanMs: round(mean / 1e6) } : {})
    };
  } catch {
    return {};
  }
}

export function logHotkeyEvent(event: string, data: Record<string, unknown> = {}): void {
  if (!logPath) return;
  const line = `${new Date().toISOString()} +${round(performance.now() - bootAt)}ms ${event} ${JSON.stringify(data)}\n`;
  queue.push(line);
  flush();
}
