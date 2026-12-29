import { execFileSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import {
  formatLiveMatchMessage,
  formatLiveMatchWarning,
  type LiveTripMatchStats,
} from '../apps/api/src/rt/matchStats';
import type { LanIpCandidate } from './demoNetwork';

export interface ProcessTableEntry {
  readonly pid: number;
  readonly ppid: number;
}

export interface ManagedProcess {
  readonly name: string;
  readonly child: ChildProcess;
  readonly pid: number;
  readonly detached: boolean;
}

export interface LiveSummaryInfo {
  readonly fileName: string;
  readonly validFromIso: string;
  readonly validToIso: string;
  readonly dbRelativePath: string;
  readonly rtMatchStats: LiveTripMatchStats | null;
  readonly rtInitialError: string | null;
  readonly warnings: readonly string[];
}

export interface DemoSummaryInput {
  readonly ip: string;
  readonly alternatives: readonly LanIpCandidate[];
  readonly apiPort: number;
  readonly appPort: number;
  readonly adminEnabled: boolean;
  readonly adminPort: number;
  readonly demoMode: boolean;
  readonly live?: LiveSummaryInfo;
  readonly envJustCreated: boolean;
  readonly generatedPassword: string | undefined;
  readonly apiLogRelativePath: string;
  readonly adminLogRelativePath: string | undefined;
  readonly isLoopbackIp: boolean;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function probeSingleBind(port: number, host: string): Promise<'free' | 'busy' | 'unsupported'> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();

    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
        resolve('busy');
        return;
      }
      if (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT' || err.code === 'EINVAL') {
        resolve('unsupported');
        return;
      }
      resolve('busy');
    });

    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve('free'));
    });
  });
}

/**
 * Sprawdza dostępność portu na interfejsach IPv4 i IPv6 (wildcard i loopback),
 * aby niezawodnie wykryć zajęty port na macOS i Linuxie niezależnie od tego,
 * na jakim adresie nasłuchuje istniejący proces.
 */
export async function checkPortAvailable(port: number): Promise<boolean> {
  const hosts = ['0.0.0.0', '127.0.0.1', '::', '::1'];
  for (const host of hosts) {
    const status = await probeSingleBind(port, host);
    if (status === 'busy') {
      return false;
    }
  }
  return true;
}

export function formatBusyPortError(input: {
  readonly serviceLabel: string;
  readonly port: number;
  readonly flagName: '--api-port' | '--app-port' | '--admin-port';
  readonly suggestedPort: number;
}): string {
  return [
    `Port ${input.port} wymagany przez ${input.serviceLabel} jest już zajęty przez inny proces.`,
    `Zatrzymaj ten proces albo uruchom demo na innym porcie, np.: npm run demo -- ${input.flagName} ${input.suggestedPort}`,
  ].join('\n');
}

export function parsePsOutput(output: string): ProcessTableEntry[] {
  const entries: ProcessTableEntry[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) {
      continue;
    }
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    if (Number.isInteger(pid) && pid > 0 && Number.isInteger(ppid) && ppid >= 0) {
      entries.push({ pid, ppid });
    }
  }
  return entries;
}

export function collectDescendantPids(
  rootPid: number,
  table: readonly ProcessTableEntry[],
): number[] {
  const childrenByParent = new Map<number, number[]>();
  for (const entry of table) {
    const list = childrenByParent.get(entry.ppid);
    if (list) {
      list.push(entry.pid);
    } else {
      childrenByParent.set(entry.ppid, [entry.pid]);
    }
  }

  const visited = new Set<number>();
  const queue: number[] = [rootPid];
  const result: number[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current);
    if (!children) {
      continue;
    }
    for (const childPid of children) {
      if (childPid === rootPid || visited.has(childPid)) {
        continue;
      }
      visited.add(childPid);
      result.push(childPid);
      queue.push(childPid);
    }
  }

  // Najpierw potomkowie najniżej w drzewie, potem ich rodzice.
  return result.reverse();
}

export function listDescendantPidsFromOs(rootPid: number): number[] {
  if (process.platform === 'win32') {
    return [];
  }
  try {
    const output = execFileSync('ps', ['-Ao', 'pid=,ppid='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return collectDescendantPids(rootPid, parsePsOutput(output));
  } catch {
    return [];
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

function sendSignalSafe(targetPid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(targetPid, signal);
  } catch {
    // Proces mógł już zakończyć działanie.
  }
}

/**
 * Zatrzymuje wskazane procesy wraz ze wszystkimi procesami potomnymi
 * (najpierw SIGTERM, po limicie czasu SIGKILL). Zawsze używa konkretnych PID-ów.
 */
export async function terminateManagedProcesses(
  processes: readonly ManagedProcess[],
  options: { readonly gracefulTimeoutMs?: number; readonly forceTimeoutMs?: number } = {},
): Promise<void> {
  const gracefulTimeoutMs = options.gracefulTimeoutMs ?? 3_200;
  const forceTimeoutMs = options.forceTimeoutMs ?? 1_500;

  if (processes.length === 0) {
    return;
  }

  const trackedPids = new Set<number>();
  for (const proc of processes) {
    const descendants = listDescendantPidsFromOs(proc.pid);
    for (const dPid of descendants) {
      trackedPids.add(dPid);
    }
    trackedPids.add(proc.pid);

    if (proc.detached && process.platform !== 'win32') {
      sendSignalSafe(-proc.pid, 'SIGTERM');
    }
    for (const dPid of descendants) {
      sendSignalSafe(dPid, 'SIGTERM');
    }
    sendSignalSafe(proc.pid, 'SIGTERM');
  }

  const gracefulDeadline = performance.now() + gracefulTimeoutMs;
  while (performance.now() < gracefulDeadline) {
    const anyAlive = [...trackedPids].some((pid) => isProcessAlive(pid));
    if (!anyAlive) {
      return;
    }
    await delay(100);
  }

  // Ponowne zebranie potomków na wypadek procesów utworzonych podczas zamykania.
  for (const proc of processes) {
    for (const dPid of listDescendantPidsFromOs(proc.pid)) {
      trackedPids.add(dPid);
    }
    if (proc.detached && process.platform !== 'win32') {
      sendSignalSafe(-proc.pid, 'SIGKILL');
    }
  }

  for (const pid of trackedPids) {
    if (isProcessAlive(pid)) {
      sendSignalSafe(pid, 'SIGKILL');
    }
  }

  const forceDeadline = performance.now() + forceTimeoutMs;
  while (performance.now() < forceDeadline) {
    const anyAlive = [...trackedPids].some((pid) => isProcessAlive(pid));
    if (!anyAlive) {
      return;
    }
    await delay(100);
  }
}

export async function waitForHttpReady(input: {
  readonly url: string;
  readonly timeoutMs: number;
  readonly isAborted: () => boolean;
  readonly validateBody?: (res: Response) => Promise<boolean>;
}): Promise<'ready' | 'aborted' | 'timeout'> {
  const deadline = performance.now() + input.timeoutMs;
  while (performance.now() < deadline) {
    if (input.isAborted()) {
      return 'aborted';
    }
    try {
      const res = await fetch(input.url, {
        signal: AbortSignal.timeout(2_000),
      });
      if (res.status === 200) {
        if (!input.validateBody || (await input.validateBody(res))) {
          return 'ready';
        }
      }
    } catch {
      // Serwer jeszcze uruchamia się.
    }
    await delay(150);
  }
  return input.isAborted() ? 'aborted' : 'timeout';
}

export function formatDemoSummary(input: DemoSummaryInput): string {
  const lines: string[] = [
    '',
    input.live ? '=== KanarAlert Live gotowe ===' : '=== KanarAlert Demo gotowe ===',
    `API (dla telefonu): http://${input.ip}:${input.apiPort}`,
    `API (lokalnie):     http://localhost:${input.apiPort}`,
  ];

  if (input.adminEnabled) {
    lines.push(`Panel moderatora:   http://localhost:${input.adminPort}`);
  }

  if (input.alternatives.length > 0) {
    const altText = input.alternatives
      .map((alt) => `${alt.address} (${alt.interfaceName})`)
      .join(', ');
    lines.push(`Inne wykryte adresy IP: ${altText} — zmiana: npm run demo -- --ip <adres>`);
  }

  if (input.isLoopbackIp) {
    lines.push(
      'Uwaga: wybrano adres loopback (127.x.x.x) — zadziała tylko lokalnie, telefon w Wi-Fi się nie połączy.',
    );
  }

  if (input.live) {
    lines.push('Tryb live: prawdziwe dane ZTM (zegar systemowy, opóźnienia z trip_updates.pb).');
    lines.push(
      `Rozkład GTFS: ${input.live.fileName}, ważny od ${input.live.validFromIso} do ${input.live.validToIso}.`,
    );
    lines.push(
      'Ograniczenie: archiwum ZTM bywa ważne tylko 1–2 dni — zapytanie poza tym zakresem (np. na jutro) może nic nie zwrócić.',
    );
    if (input.live.rtMatchStats) {
      lines.push(formatLiveMatchMessage(input.live.rtMatchStats));
      if (input.live.rtMatchStats.lowMatchWarning) {
        lines.push(formatLiveMatchWarning(input.live.rtMatchStats));
      }
    } else if (input.live.rtInitialError) {
      lines.push(
        `Dane na żywo GTFS-RT chwilowo niedostępne (${input.live.rtInitialError}) — aplikacja korzysta z rozkładu i ponawia pobieranie co 30 s.`,
      );
    } else {
      lines.push(
        'Kursy na żywo pasujące do rozkładu: trwa pierwsze pobieranie z ZTM (wynik pojawi się za chwilę).',
      );
    }
    for (const warning of input.live.warnings) {
      lines.push(`Ostrzeżenie: ${warning}`);
    }
    lines.push(
      `Różnica względem demo: telefon używa prawdziwego położenia (brak demoLocation), brak zmyślonych zgłoszeń, dane ludzi zapisywane są trwale w ${input.live.dbRelativePath}.`,
    );
    lines.push('Konta startowe (zakładane raz, bez nadpisywania):');
    lines.push(
      '  Pasażer:   ania@kanaralert.test (także: bartek@kanaralert.test, celina@kanaralert.test)',
    );
    lines.push('  Moderator: moderator@kanaralert.test');
    if (input.envJustCreated && input.generatedPassword) {
      lines.push(`  Hasło (wygenerowane i zapisane w .env): ${input.generatedPassword}`);
    } else {
      lines.push('  Hasło: wartość zmiennej SEED_PASSWORD z pliku .env');
    }
  } else if (input.demoMode) {
    lines.push('Tryb demo: każdy start kasuje konta i zgłoszenia i ładuje dane początkowe.');
    lines.push('Konta demo:');
    lines.push(
      '  Pasażer:   ania@kanaralert.test (także: bartek@kanaralert.test, celina@kanaralert.test)',
    );
    lines.push('  Moderator: moderator@kanaralert.test');
    if (input.envJustCreated && input.generatedPassword) {
      lines.push(`  Hasło (wygenerowane i zapisane w .env): ${input.generatedPassword}`);
    } else {
      lines.push('  Hasło: wartość zmiennej SEED_PASSWORD z pliku .env');
    }
  } else {
    lines.push('Tryb DEMO_MODE=0: zegar systemowy, dane w bazie nie są resetowane.');
  }

  lines.push('Telefon musi być w tej samej sieci Wi-Fi co ten komputer.');

  const logsInfo = input.adminLogRelativePath
    ? `Logi: ${input.apiLogRelativePath}, ${input.adminLogRelativePath}`
    : `Logi API: ${input.apiLogRelativePath}`;
  lines.push(`${logsInfo} | Zatrzymanie wszystkiego: Ctrl+C`);
  lines.push(`Uruchamiam Expo (port ${input.appPort}) — za chwilę pojawi się kod QR...`);
  lines.push('');

  return lines.join('\n');
}
