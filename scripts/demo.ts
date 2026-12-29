import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSystemClock } from '../apps/api/src/clock';
import { toWarsawGtfsDate } from '../apps/api/src/gtfs/importHelpers';
import type { LiveTripMatchStats } from '../apps/api/src/rt/matchStats';
import { formatDemoHelp, parseDemoArgs, resolveDemoPorts } from './demoArgs';
import {
  buildInitialEnvContent,
  checkNodeModulesInstalled,
  formatEnvConfigError,
  generateDemoSecret,
  generateReadableDemoPassword,
  inspectEnvConfig,
  parseDotEnv,
} from './demoEnv';
import { isLoopbackIpv4, selectLanIp, type LanIpCandidate } from './demoNetwork';
import {
  checkPortAvailable,
  delay,
  formatBusyPortError,
  formatDemoSummary,
  terminateManagedProcesses,
  waitForHttpReady,
  type ManagedProcess,
} from './demoProcess';
import {
  LIVE_DATA_DIR_REL,
  LIVE_DB_PATH_REL,
  prepareLiveGtfs,
  readLiveDbImportedMeta,
  writeLiveDbImportedMeta,
  type LiveDbGtfsStatus,
  type PreparedLiveGtfsResult,
} from './liveGtfs';
import {
  createLineStreamParser,
  createScheduleValidityWatcher,
  formatLiveMatchMessage,
  formatLiveMatchWarning,
  formatScheduleExpiredWarning,
  parseApiLiveLogEvent,
  type ScheduleValidityWatcher,
} from './liveMonitor';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const API_LOG_REL = '.agent/demo-api.log';
const ADMIN_LOG_REL = '.agent/demo-admin.log';
const API_READY_TIMEOUT_MS = 45_000;
const ADMIN_READY_TIMEOUT_MS = 25_000;
const LIVE_INITIAL_RT_WAIT_MS = 3_000;
const LIVE_VALIDITY_CHECK_INTERVAL_MS = 60_000;

function resolveBinPath(rootDir: string, binName: string): string {
  const suffix = process.platform === 'win32' ? '.cmd' : '';
  return path.join(rootDir, 'node_modules', '.bin', `${binName}${suffix}`);
}

function createLogCollector(logFilePath: string): {
  append: (chunk: Buffer | string) => void;
  recentLines: () => string[];
  close: () => Promise<void>;
} {
  fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
  const stream = fs.createWriteStream(logFilePath, { flags: 'w' });
  const recent: string[] = [];

  return {
    append(chunk) {
      stream.write(chunk);
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.length > 0) {
          recent.push(trimmed);
          if (recent.length > 25) {
            recent.shift();
          }
        }
      }
    },
    recentLines() {
      return [...recent];
    },
    close() {
      return new Promise<void>((resolve) => {
        if (stream.writableEnded) {
          resolve();
          return;
        }
        stream.once('finish', () => resolve());
        stream.once('error', () => resolve());
        stream.end();
      });
    },
  };
}

async function checkDatabaseHasGtfs(dbPath: string): Promise<boolean> {
  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    return false;
  }
  const { openDatabase, hasGtfsData } = await import('../apps/api/src/db');
  const db = openDatabase(dbPath);
  try {
    return hasGtfsData(db);
  } finally {
    db.close();
  }
}

async function readLiveDbGtfsStatus(dbPath: string): Promise<LiveDbGtfsStatus | null> {
  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    return null;
  }
  const { openDatabase, hasGtfsData } = await import('../apps/api/src/db');
  const db = openDatabase(dbPath);
  try {
    if (!hasGtfsData(db)) {
      return null;
    }
    const tableExists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gtfs_meta'")
      .get();
    if (!tableExists) {
      return null;
    }
    const row = db
      .prepare('SELECT valid_from, valid_to, source_file FROM gtfs_meta WHERE id = 1')
      .get() as { valid_from: string; valid_to: string; source_file: string | null } | undefined;
    if (!row) {
      return null;
    }
    const importedMeta = readLiveDbImportedMeta(dbPath);
    const sourceSha256 =
      importedMeta &&
      importedMeta.fileName === row.source_file &&
      importedMeta.validFromIso === row.valid_from &&
      importedMeta.validToIso === row.valid_to
        ? importedMeta.sha256
        : null;
    return {
      hasData: true,
      validFromIso: row.valid_from,
      validToIso: row.valid_to,
      validFromYmd: toWarsawGtfsDate(row.valid_from),
      validToYmd: toWarsawGtfsDate(row.valid_to),
      sourceFile: row.source_file,
      sourceSha256,
    };
  } finally {
    db.close();
  }
}

async function importGtfsStrict(input: {
  readonly rootDir: string;
  readonly dbPath: string;
  readonly gtfsZip: string;
}): Promise<void> {
  const exitCode = await runGtfsImportSubprocess(input);
  if (exitCode !== 0) {
    throw new Error(
      `Import danych GTFS zakończył się błędem (kod ${exitCode}). Sprawdź archiwum ${input.gtfsZip}.`,
    );
  }
  const hasAfterImport = await checkDatabaseHasGtfs(input.dbPath);
  if (!hasAfterImport) {
    throw new Error(
      `Po imporcie z ${input.gtfsZip} baza (${input.dbPath}) nadal nie zawiera tabel GTFS. Sprawdź zawartość archiwum ZIP.`,
    );
  }
}

function runGtfsImportSubprocess(input: {
  readonly rootDir: string;
  readonly dbPath: string;
  readonly gtfsZip: string;
}): Promise<number> {
  return new Promise((resolve, reject) => {
    const importCli = path.join(input.rootDir, 'apps/api/src/gtfs/importCli.ts');
    const child = spawn(process.execPath, ['--import', 'tsx', importCli], {
      cwd: input.rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        DB_PATH: input.dbPath,
        GTFS_ZIP: input.gtfsZip,
      },
    });

    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) {
        resolve(1);
        return;
      }
      resolve(code ?? 1);
    });
  });
}

async function ensureGtfsReady(input: {
  readonly rootDir: string;
  readonly dbPath: string;
  readonly gtfsZip: string;
}): Promise<void> {
  if (input.dbPath === ':memory:') {
    throw new Error(
      'Zmienna DB_PATH=:memory: nie jest obsługiwana przez npm run demo (import GTFS wymaga bazy w pliku). ' +
        'Ustaw ścieżkę pliku w .env, np. DB_PATH=./data/kanaralert.sqlite.',
    );
  }

  const alreadyHasGtfs = await checkDatabaseHasGtfs(input.dbPath);
  if (alreadyHasGtfs) {
    return;
  }

  if (!fs.existsSync(input.gtfsZip)) {
    throw new Error(
      [
        `Brak danych GTFS w bazie (${input.dbPath}) oraz brak pliku archiwum GTFS (${input.gtfsZip}).`,
        'Upewnij się, że archiwum ZIP z rozkładem ZTM Poznań istnieje (lub popraw GTFS_ZIP w .env) i uruchom: npm run gtfs:import',
      ].join('\n'),
    );
  }

  console.log(`Brak danych GTFS w bazie — importuję rozkład ZTM z ${input.gtfsZip}...`);
  const exitCode = await runGtfsImportSubprocess(input);
  if (exitCode !== 0) {
    throw new Error(
      `Import danych GTFS zakończył się błędem (kod ${exitCode}). Sprawdź archiwum ${input.gtfsZip} i uruchom: npm run gtfs:import`,
    );
  }

  const hasAfterImport = await checkDatabaseHasGtfs(input.dbPath);
  if (!hasAfterImport) {
    throw new Error(
      `Po imporcie z ${input.gtfsZip} baza (${input.dbPath}) nadal nie zawiera tabel GTFS. Sprawdź zawartość archiwum ZIP.`,
    );
  }
}

async function main(): Promise<void> {
  const cli = parseDemoArgs(process.argv.slice(2), process.env);

  if (cli.help) {
    console.log(formatDemoHelp());
    return;
  }

  // 1. Sprawdzenie node_modules
  const missingModulesError = checkNodeModulesInstalled(REPO_ROOT, { admin: cli.admin });
  if (missingModulesError) {
    console.error(`Błąd: ${missingModulesError}`);
    process.exit(1);
  }

  // 2. Przygotowanie lub sprawdzenie pliku .env (bez nadpisywania istniejącego)
  const envPath = path.join(REPO_ROOT, '.env');
  const envExamplePath = path.join(REPO_ROOT, '.env.example');
  let envJustCreated = false;
  let generatedPassword: string | undefined;

  if (!fs.existsSync(envPath)) {
    if (!fs.existsSync(envExamplePath)) {
      console.error(
        `Błąd: brak pliku .env oraz wzorca ${envExamplePath}. Nie można przygotować konfiguracji.`,
      );
      process.exit(1);
    }
    const exampleContent = fs.readFileSync(envExamplePath, 'utf8');
    const jwtSecret = generateDemoSecret();
    generatedPassword = generateReadableDemoPassword();
    const initialContent = buildInitialEnvContent(exampleContent, {
      jwtSecret,
      seedPassword: generatedPassword,
    });
    fs.writeFileSync(envPath, initialContent, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    envJustCreated = true;
    console.log('Utworzono brakujący plik .env na podstawie .env.example (wygenerowano sekrety).');
  }

  const envContent = fs.readFileSync(envPath, 'utf8');
  const parsedFileEnv = parseDotEnv(envContent);
  const effectiveProcessEnv: NodeJS.ProcessEnv = cli.live
    ? {
        ...process.env,
        DEMO_MODE: '0',
        RT_MODE: 'live',
        DB_PATH: LIVE_DB_PATH_REL,
      }
    : process.env;
  const envCheck = inspectEnvConfig(parsedFileEnv, effectiveProcessEnv, REPO_ROOT, {
    requireSeedPassword: cli.live ? true : undefined,
  });
  if (!envCheck.ok) {
    console.error(`Błąd: ${formatEnvConfigError(envCheck, envPath)}`);
    process.exit(1);
  }
  const resolvedEnv = envCheck.resolved;

  // 3. Porty
  const ports = resolveDemoPorts({
    cli,
    envApiPort: resolvedEnv.port,
    processEnv: process.env,
  });

  // 4. Wykrycie lub walidacja adresu IP w sieci lokalnej
  let selectedIp: string;
  let alternatives: readonly LanIpCandidate[] = [];
  if (cli.ip) {
    selectedIp = cli.ip;
  } else {
    const ipResult = selectLanIp(os.networkInterfaces());
    if (!ipResult.ok) {
      console.error(`Błąd: ${ipResult.reason}`);
      process.exit(1);
    }
    selectedIp = ipResult.selected.address;
    alternatives = ipResult.alternatives;
  }

  // 5. Sprawdzenie dostępności portów przed uruchomieniem jakiegokolwiek procesu
  if (!(await checkPortAvailable(ports.apiPort))) {
    console.error(
      `Błąd: ${formatBusyPortError({
        serviceLabel: 'serwer API',
        port: ports.apiPort,
        flagName: '--api-port',
        suggestedPort: ports.apiPort === 3000 ? 3001 : ports.apiPort + 1,
      })}`,
    );
    process.exit(1);
  }

  if (!(await checkPortAvailable(ports.appPort))) {
    console.error(
      `Błąd: ${formatBusyPortError({
        serviceLabel: 'aplikację Expo',
        port: ports.appPort,
        flagName: '--app-port',
        suggestedPort: ports.appPort === 8081 ? 8082 : ports.appPort + 1,
      })}`,
    );
    process.exit(1);
  }

  if (cli.admin && !(await checkPortAvailable(ports.adminPort))) {
    console.error(
      `Błąd: ${formatBusyPortError({
        serviceLabel: 'panel moderatora',
        port: ports.adminPort,
        flagName: '--admin-port',
        suggestedPort: ports.adminPort === 5173 ? 5174 : ports.adminPort + 1,
      })}`,
    );
    process.exit(1);
  }

  // 6. Sprawdzenie bazy i ewentualny automatyczny import GTFS (lub pobranie z ZTM w trybie --live)
  const clock = createSystemClock();
  let liveGtfs: PreparedLiveGtfsResult | null = null;
  if (cli.live) {
    const listUrl =
      process.env.ZTM_GTFS_LIST_URL?.trim() || parsedFileEnv.ZTM_GTFS_LIST_URL?.trim() || undefined;
    const fileBaseUrl =
      process.env.ZTM_GTFS_FILE_BASE_URL?.trim() ||
      parsedFileEnv.ZTM_GTFS_FILE_BASE_URL?.trim() ||
      undefined;

    liveGtfs = await prepareLiveGtfs({
      liveDir: path.join(REPO_ROOT, LIVE_DATA_DIR_REL),
      dbPath: resolvedEnv.dbPath,
      clock,
      listUrl,
      fileBaseUrl,
      readDbStatus: readLiveDbGtfsStatus,
      importGtfs: (input) => importGtfsStrict({ rootDir: REPO_ROOT, ...input }),
      recordImportedMeta: (meta) => writeLiveDbImportedMeta(resolvedEnv.dbPath, meta),
      onProgress: (message) => console.log(message),
    });
  } else {
    await ensureGtfsReady({
      rootDir: REPO_ROOT,
      dbPath: resolvedEnv.dbPath,
      gtfsZip: resolvedEnv.gtfsZip,
    });
  }

  // 7. Zarządzanie uruchomionymi procesami i sprzątanie po Ctrl+C / awarii
  const managed: ManagedProcess[] = [];
  const logCollectors: Array<{ close: () => Promise<void> }> = [];
  let validityWatcher: ScheduleValidityWatcher | null = null;
  let shuttingDown = false;
  let shutdownPromise: Promise<void> | null = null;

  const stopAll = (): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    shuttingDown = true;
    validityWatcher?.stop();
    validityWatcher = null;
    shutdownPromise = (async () => {
      await terminateManagedProcesses(managed);
      await Promise.all(logCollectors.map((collector) => collector.close()));
    })();
    return shutdownPromise;
  };

  let requestedExitCode: number | null = null;
  let resolveRunLoop!: (exitCode: number) => void;
  const runLoopPromise = new Promise<number>((resolve) => {
    resolveRunLoop = resolve;
  });

  const triggerShutdown = (exitCode: number, message?: string): void => {
    if (requestedExitCode === null) {
      requestedExitCode = exitCode;
    }
    if (message) {
      if (exitCode === 0) {
        console.log(message);
      } else {
        console.error(message);
      }
    }
    void stopAll().finally(() => {
      resolveRunLoop(requestedExitCode ?? exitCode);
    });
  };

  const onSigInt = (): void => {
    triggerShutdown(0, '\nZatrzymywanie demo KanarAlert...');
  };
  const onSigTerm = (): void => {
    triggerShutdown(0, '\nOtrzymano SIGTERM — zatrzymywanie demo KanarAlert...');
  };
  const onSigHup = (): void => {
    triggerShutdown(0, '\nOtrzymano SIGHUP — zatrzymywanie demo KanarAlert...');
  };

  process.on('SIGINT', onSigInt);
  process.on('SIGTERM', onSigTerm);
  process.on('SIGHUP', onSigHup);

  try {
    // 8. Start serwera API
    console.log(`Uruchamiam serwer API na porcie ${ports.apiPort}...`);
    const apiLogPath = path.join(REPO_ROOT, API_LOG_REL);
    const apiLogs = createLogCollector(apiLogPath);
    logCollectors.push(apiLogs);

    const apiServerEntry = path.join(REPO_ROOT, 'apps/api/src/server.ts');
    const apiEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(ports.apiPort),
      ...(liveGtfs
        ? {
            DEMO_MODE: '0',
            RT_MODE: 'live',
            DB_PATH: liveGtfs.dbPath,
            ...(liveGtfs.zipPath ? { GTFS_ZIP: liveGtfs.zipPath } : {}),
          }
        : {}),
    };
    const apiChild = spawn(process.execPath, ['--import', 'tsx', apiServerEntry], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: apiEnv,
    });

    if (apiChild.pid === undefined) {
      throw new Error('Nie udało się uruchomić procesu serwera API (brak PID).');
    }
    managed.push({
      name: 'API',
      child: apiChild,
      pid: apiChild.pid,
      detached: process.platform !== 'win32',
    });

    let liveRtMatchStats: LiveTripMatchStats | null = null;
    let liveRtInitialError: string | null = null;
    let summaryPrinted = false;
    let expiryWarningPrinted = false;
    let liveRtFirstResolved = false;
    let resolveLiveRtFirst!: () => void;
    const liveRtFirstPromise = new Promise<void>((resolve) => {
      resolveLiveRtFirst = resolve;
    });

    const markLiveRtFirstDone = (): void => {
      if (!liveRtFirstResolved) {
        liveRtFirstResolved = true;
        resolveLiveRtFirst();
      }
    };

    const printScheduleExpiredOnce = (warningMessage: string): void => {
      if (expiryWarningPrinted) {
        return;
      }
      expiryWarningPrinted = true;
      console.warn(`\n${warningMessage}`);
    };

    const liveStdoutParser = liveGtfs
      ? createLineStreamParser((line) => {
          const event = parseApiLiveLogEvent(line);
          if (!event) {
            return;
          }
          if (event.type === 'rt_live_match') {
            const hadInitialStats = liveRtMatchStats !== null;
            const prevLowWarning = liveRtMatchStats?.lowMatchWarning ?? false;
            liveRtMatchStats = event.stats;
            markLiveRtFirstDone();
            if (summaryPrinted) {
              if (!hadInitialStats) {
                console.log(`\n${formatLiveMatchMessage(event.stats)}`);
                if (event.stats.lowMatchWarning) {
                  console.warn(formatLiveMatchWarning(event.stats));
                }
              } else if (!prevLowWarning && event.stats.lowMatchWarning) {
                console.warn(`\n${formatLiveMatchWarning(event.stats)}`);
              }
            }
          } else if (event.type === 'rt_live_fetch_failed') {
            if (liveRtInitialError === null && liveRtMatchStats === null) {
              liveRtInitialError = event.reason;
              markLiveRtFirstDone();
            }
          } else if (event.type === 'gtfs_schedule_expired') {
            if (summaryPrinted) {
              printScheduleExpiredOnce(formatScheduleExpiredWarning(event.validTo));
            }
          }
        })
      : null;

    apiChild.stdout?.on('data', (chunk: Buffer) => {
      apiLogs.append(chunk);
      liveStdoutParser?.push(chunk);
    });
    apiChild.stderr?.on('data', (chunk: Buffer) => apiLogs.append(chunk));

    let apiExitedEarly = false;
    apiChild.once('exit', (code, signal) => {
      apiExitedEarly = true;
      if (!shuttingDown) {
        const tail = apiLogs.recentLines().slice(-8).join('\n');
        const details = tail ? `\nOstatnie linie logu (${API_LOG_REL}):\n${tail}` : '';
        triggerShutdown(
          1,
          `\nBłąd: serwer API zatrzymał się nieoczekiwanie (kod=${code}, sygnał=${signal}).${details}`,
        );
      }
    });

    const apiReadyStatus = await waitForHttpReady({
      url: `http://127.0.0.1:${ports.apiPort}/health`,
      timeoutMs: API_READY_TIMEOUT_MS,
      isAborted: () => shuttingDown || apiExitedEarly,
      validateBody: async (res) => {
        try {
          const body = (await res.json()) as { status?: unknown };
          return body.status === 'ok';
        } catch {
          return false;
        }
      },
    });

    if (shuttingDown) {
      const code = await runLoopPromise;
      process.exitCode = code;
      return;
    }

    if (apiReadyStatus !== 'ready') {
      const tail = apiLogs.recentLines().slice(-12).join('\n');
      throw new Error(
        `Serwer API nie zgłosił gotowości na /health w ciągu ${API_READY_TIMEOUT_MS / 1000} s.\n` +
          `Sprawdź logi w ${API_LOG_REL}.${tail ? `\n${tail}` : ''}`,
      );
    }

    // 9. Opcjonalny start panelu moderatora (--admin)
    if (cli.admin) {
      console.log(`Uruchamiam panel moderatora na porcie ${ports.adminPort}...`);
      const adminLogPath = path.join(REPO_ROOT, ADMIN_LOG_REL);
      const adminLogs = createLogCollector(adminLogPath);
      logCollectors.push(adminLogs);

      const viteBin = resolveBinPath(REPO_ROOT, 'vite');
      const adminChild = spawn(
        viteBin,
        ['--port', String(ports.adminPort), '--strictPort', '--host', 'localhost'],
        {
          cwd: path.join(REPO_ROOT, 'apps/admin'),
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
          env: {
            ...process.env,
            VITE_API_URL: `http://localhost:${ports.apiPort}`,
          },
        },
      );

      if (adminChild.pid === undefined) {
        throw new Error('Nie udało się uruchomić procesu panelu moderatora (brak PID).');
      }
      managed.push({
        name: 'panel moderatora',
        child: adminChild,
        pid: adminChild.pid,
        detached: process.platform !== 'win32',
      });

      adminChild.stdout?.on('data', (chunk: Buffer) => adminLogs.append(chunk));
      adminChild.stderr?.on('data', (chunk: Buffer) => adminLogs.append(chunk));

      let adminExitedEarly = false;
      adminChild.once('exit', (code, signal) => {
        adminExitedEarly = true;
        if (!shuttingDown) {
          const tail = adminLogs.recentLines().slice(-8).join('\n');
          const details = tail ? `\nOstatnie linie logu (${ADMIN_LOG_REL}):\n${tail}` : '';
          triggerShutdown(
            1,
            `\nBłąd: panel moderatora zatrzymał się nieoczekiwanie (kod=${code}, sygnał=${signal}).${details}`,
          );
        }
      });

      const adminReadyStatus = await waitForHttpReady({
        url: `http://localhost:${ports.adminPort}/`,
        timeoutMs: ADMIN_READY_TIMEOUT_MS,
        isAborted: () => shuttingDown || adminExitedEarly,
      });

      if (shuttingDown) {
        const code = await runLoopPromise;
        process.exitCode = code;
        return;
      }

      if (adminReadyStatus !== 'ready') {
        const tail = adminLogs.recentLines().slice(-12).join('\n');
        throw new Error(
          `Panel moderatora nie zgłosił gotowości na porcie ${ports.adminPort} w ciągu ${ADMIN_READY_TIMEOUT_MS / 1000} s.\n` +
            `Sprawdź logi w ${ADMIN_LOG_REL}.${tail ? `\n${tail}` : ''}`,
        );
      }
    }

    // 10. Podsumowanie przed kodem QR (w trybie live czekamy chwilę na pierwszy wynik dopasowania RT)
    if (liveGtfs && !liveRtFirstResolved && !shuttingDown && !apiExitedEarly) {
      await Promise.race([liveRtFirstPromise, delay(LIVE_INITIAL_RT_WAIT_MS)]);
    }

    console.log(
      formatDemoSummary({
        ip: selectedIp,
        alternatives,
        apiPort: ports.apiPort,
        appPort: ports.appPort,
        adminEnabled: cli.admin,
        adminPort: ports.adminPort,
        demoMode: resolvedEnv.demoMode,
        live: liveGtfs
          ? {
              fileName: liveGtfs.fileName,
              validFromIso: liveGtfs.validFromIso,
              validToIso: liveGtfs.validToIso,
              dbRelativePath: LIVE_DB_PATH_REL,
              rtMatchStats: liveRtMatchStats,
              rtInitialError: liveRtInitialError,
              warnings: liveGtfs.warnings,
            }
          : undefined,
        envJustCreated,
        generatedPassword,
        apiLogRelativePath: API_LOG_REL,
        adminLogRelativePath: cli.admin ? ADMIN_LOG_REL : undefined,
        isLoopbackIp: isLoopbackIpv4(selectedIp),
      }),
    );
    summaryPrinted = true;

    if (liveGtfs) {
      validityWatcher = createScheduleValidityWatcher({
        validToIso: liveGtfs.validToIso,
        clock,
        intervalMs: LIVE_VALIDITY_CHECK_INTERVAL_MS,
        onExpired: (warningMessage) => printScheduleExpiredOnce(warningMessage),
      });
      validityWatcher.checkNow();
    }

    // 11. Start Expo z kodem QR i skrótami klawiszowymi w bieżącym terminalu
    const expoBin = resolveBinPath(REPO_ROOT, 'expo');
    const expoChild: ChildProcess = spawn(expoBin, ['start', '--port', String(ports.appPort)], {
      cwd: path.join(REPO_ROOT, 'apps/mobile'),
      stdio: 'inherit',
      env: {
        ...process.env,
        EXPO_PUBLIC_API_URL: `http://${selectedIp}:${ports.apiPort}`,
        EXPO_PUBLIC_USE_MOCKS: '0',
        REACT_NATIVE_PACKAGER_HOSTNAME: selectedIp,
      },
    });

    if (expoChild.pid === undefined) {
      throw new Error('Nie udało się uruchomić procesu Expo (brak PID).');
    }
    managed.push({
      name: 'Expo',
      child: expoChild,
      pid: expoChild.pid,
      detached: false,
    });

    expoChild.once('error', (err) => {
      if (!shuttingDown) {
        triggerShutdown(1, `\nBłąd uruchamiania Expo: ${err.message}`);
      }
    });

    expoChild.once('exit', (code, signal) => {
      if (!shuttingDown) {
        const normal = code === 0 || signal === 'SIGINT' || signal === 'SIGTERM';
        triggerShutdown(
          normal ? 0 : (code ?? 1),
          normal
            ? '\nExpo zakończyło działanie — zatrzymywanie pozostałych procesów...'
            : `\nExpo zakończyło się błędem (kod=${code}, sygnał=${signal}) — zatrzymywanie pozostałych procesów...`,
        );
      }
    });

    const finalCode = await runLoopPromise;
    process.exitCode = finalCode;
  } catch (err) {
    await stopAll();
    throw err;
  } finally {
    process.off('SIGINT', onSigInt);
    process.off('SIGTERM', onSigTerm);
    process.off('SIGHUP', onSigHup);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Błąd: ${message}`);
  process.exitCode = 1;
});
