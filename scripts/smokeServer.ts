import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HealthResponseSchema } from '@kanaralert/shared';
import { openDatabase, runMigrations } from '../apps/api/src/db';
import { importGtfsFromZip } from '../apps/api/src/gtfs/import';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_GTFS_ZIP = path.join(REPO_ROOT, 'data/gtfs/20261215_20261223.zip');
export const DEFAULT_DEMO_NOW = '2026-12-16T15:30:00+01:00';
export const DEFAULT_TERMS_VERSION = '2026-12-demo-1';

export interface IsolatedDemoServer {
  baseUrl: string;
  port: number;
  pid: number;
  tmpDir: string;
  dbPath: string;
  seedPassword: string;
  getStatus: () => {
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
    recentLogs: string[];
  };
  stop: () => Promise<void>;
}

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Nie udało się przydzielić wolnego portu TCP.')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function terminateProcessByPid(child: ChildProcess, pid: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const exitPromise = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
  });

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }

  const gracefulTimeoutMs = 5_000;
  const deadline = performance.now() + gracefulTimeoutMs;
  while (child.exitCode === null && child.signalCode === null && performance.now() < deadline) {
    await Promise.race([exitPromise, delay(100)]);
  }

  if (child.exitCode === null && child.signalCode === null && isProcessAlive(pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      return;
    }
    await Promise.race([exitPromise, delay(2_000)]);
  }
}

/**
 * Tworzy świeżą tymczasową bazę SQLite z pełnym importem GTFS i uruchamia serwer API
 * jako osobny proces potomny (`node --import tsx apps/api/src/server.ts`) na wolnym porcie.
 * Nie dotyka `data/kanaralert.sqlite` ani pliku `.env`.
 */
export async function startIsolatedDemoServer(
  prefix: 'smoke' | 'load',
): Promise<IsolatedDemoServer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `kanaralert-${prefix}-`));
  const dbPath = path.join(tmpDir, 'kanaralert.sqlite');
  const jwtSecret = crypto.randomBytes(32).toString('hex');
  const seedPassword = crypto.randomBytes(12).toString('hex');

  let child: ChildProcess | null = null;
  let childPid: number | null = null;
  let cleanedUp = false;
  let cleanupPromise: Promise<void> | null = null;

  const removeTempDir = (): void => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignoruj ewentualny wyścig przy zamykaniu
    }
  };

  const onSigInt = (): void => {
    void stop().finally(() => {
      process.exit(130);
    });
  };

  const onSigTerm = (): void => {
    void stop().finally(() => {
      process.exit(143);
    });
  };

  const stop = (): Promise<void> => {
    if (cleanupPromise) {
      return cleanupPromise;
    }
    cleanupPromise = (async () => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);

      if (child && childPid !== null) {
        await terminateProcessByPid(child, childPid);
      }
      removeTempDir();
    })();
    return cleanupPromise;
  };

  process.once('SIGINT', onSigInt);
  process.once('SIGTERM', onSigTerm);

  try {
    // 1. Import GTFS do tymczasowej bazy SQLite (nigdy nie rusza data/kanaralert.sqlite).
    const db = openDatabase(dbPath);
    try {
      runMigrations(db);
      await importGtfsFromZip(db, DEFAULT_GTFS_ZIP);
    } finally {
      db.close();
    }

    // 2. Uruchomienie serwera w osobnym procesie Node na wolnym porcie.
    const port = await getFreePort();
    const serverEntry = path.join(REPO_ROOT, 'apps/api/src/server.ts');

    const recentLogs: string[] = [];
    const appendLog = (chunk: Buffer | string): void => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.length > 0) {
          recentLogs.push(trimmed);
          if (recentLogs.length > 30) {
            recentLogs.shift();
          }
        }
      }
    };

    child = spawn(process.execPath, ['--import', 'tsx', serverEntry], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: dbPath,
        JWT_SECRET: jwtSecret,
        SEED_PASSWORD: seedPassword,
        DEMO_MODE: '1',
        DEMO_NOW: DEFAULT_DEMO_NOW,
        GTFS_ZIP: DEFAULT_GTFS_ZIP,
        RT_MODE: 'simulated',
        TERMS_VERSION: DEFAULT_TERMS_VERSION,
      },
    });

    if (child.pid === undefined) {
      throw new Error('Nie udało się uruchomić procesu serwera API (brak PID).');
    }
    childPid = child.pid;

    child.stdout?.on('data', appendLog);
    child.stderr?.on('data', appendLog);

    let spawnError: Error | null = null;
    child.once('error', (err) => {
      spawnError = err;
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const readyDeadline = performance.now() + 45_000;
    let ready = false;

    while (performance.now() < readyDeadline) {
      if (spawnError) {
        throw spawnError;
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `Serwer API zakończył się przedwcześnie (exitCode=${child.exitCode}, signal=${child.signalCode}).\n` +
            recentLogs.join('\n'),
        );
      }

      try {
        const res = await fetch(`${baseUrl}/health`, {
          signal: AbortSignal.timeout(2_000),
        });
        if (res.status === 200) {
          const json: unknown = await res.json();
          if (HealthResponseSchema.safeParse(json).success) {
            ready = true;
            break;
          }
        }
      } catch {
        // Serwer jeszcze startuje (reset demo + rozgrzewka planera)
      }

      await delay(100);
    }

    if (!ready) {
      throw new Error(
        `Serwer API na porcie ${port} nie zgłosił gotowości w 45 s.\n${recentLogs.join('\n')}`,
      );
    }

    return {
      baseUrl,
      port,
      pid: childPid,
      tmpDir,
      dbPath,
      seedPassword,
      getStatus: () => ({
        exitCode: child?.exitCode ?? null,
        signalCode: child?.signalCode ?? null,
        recentLogs: [...recentLogs],
      }),
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}
