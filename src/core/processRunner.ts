import { spawn, SpawnOptions } from 'child_process';

export interface RunProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  shell?: boolean;
}

export interface RunProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  cancelled: boolean;
  timedOut: boolean;
}

/**
 * Kills a process and its entire child tree across Windows and POSIX platforms.
 */
export function killProcessTree(pid: number): void {
  if (!pid || pid <= 0) {
    return;
  }
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        process.kill(pid, 'SIGTERM');
      }
    }
  } catch {
    // Process may have already exited
  }
}

/**
 * Cross-platform process runner with streaming output, timeout, and AbortSignal cancellation.
 */
export function runProcess(
  command: string,
  args: string[],
  options: RunProcessOptions = {}
): Promise<RunProcessResult> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const needsShell =
      options.shell ?? (isWin && /\.(bat|cmd)$/i.test(command));

    const quoteWinArg = (arg: string): string => {
      if (!/[\s"&|<>^()]/.test(arg)) {
        return arg;
      }
      return `"${arg.replace(/"/g, '\\"')}"`;
    };

    const spawnCmd = needsShell && isWin ? quoteWinArg(command) : command;
    const spawnArgs = needsShell && isWin ? args.map(quoteWinArg) : args;

    const spawnOpts: SpawnOptions = {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
      shell: needsShell,
      windowsHide: true,
      detached: !isWin,
      stdio: ['ignore', 'pipe', 'pipe'],
    };

    const child = spawn(spawnCmd, spawnArgs, spawnOpts);

    let stdout = '';
    let stderr = '';
    let cancelled = false;
    let timedOut = false;
    let settled = false;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      cancelled = true;
      if (child.pid) {
        killProcessTree(child.pid);
      }
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          if (child.pid) {
            killProcessTree(child.pid);
          }
        }, options.timeoutMs)
      : undefined;

    child.stdout?.on('data', (data: Buffer) => {
      const text = data.toString('utf8');
      stdout += text;
      options.onStdout?.(text);
    });

    child.stderr?.on('data', (data: Buffer) => {
      const text = data.toString('utf8');
      stderr += text;
      options.onStderr?.(text);
    });

    child.on('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({
        exitCode: code,
        stdout,
        stderr,
        cancelled,
        timedOut,
      });
    });
  });
}

/**
 * Spawns a detached long-lived background process (e.g. Android Emulator).
 */
export function spawnDetached(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}
): void {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env ? { ...process.env, ...options.env } : process.env,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
}
