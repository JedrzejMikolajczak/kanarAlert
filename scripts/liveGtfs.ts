import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import yauzl from 'yauzl';
import type { Clock } from '../apps/api/src/clock';
import { buildColumnIndex, getField, parseCsvStream } from '../apps/api/src/gtfs/importCsv';
import {
  formatGtfsDateToIso,
  toWarsawGtfsDate,
  warsawWallTimeToEpochMs,
} from '../apps/api/src/gtfs/importHelpers';

export const DEFAULT_ZTM_GTFS_LIST_URL = 'https://www.ztm.poznan.pl/otwarte-dane/gtfsfiles/';
export const DEFAULT_ZTM_GTFS_FILE_BASE_URL =
  'https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/';
export const LIVE_DATA_DIR_REL = 'data/live';
export const LIVE_DB_PATH_REL = './data/live.sqlite';

export const ZTM_ARCHIVE_FILENAME_RE = /^(\d{8})_(\d{8})\.zip$/;
const ZTM_MODIFIED_RE = /^(\d{2})\.(\d{2})\.(\d{4}),?\s+(\d{2}):(\d{2}):(\d{2})$/;
const GTFS_YMD_RE = /^(\d{4})(\d{2})(\d{2})$/;

export const DEFAULT_LIST_TIMEOUT_MS = 10_000;
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_LIST_BYTES = 5 * 1024 * 1024; // 5 MiB
export const DEFAULT_MAX_ZIP_BYTES = 50 * 1024 * 1024; // 50 MiB

const REQUIRED_GTFS_ZIP_FILES = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'] as const;

export interface ParsedArchiveFileName {
  readonly fileName: string;
  readonly startYmd: string;
  readonly endYmd: string;
}

export interface ZtmGtfsArchiveEntry extends ParsedArchiveFileName {
  readonly sizeText: string | null;
  readonly modifiedText: string | null;
  readonly modifiedAtMs: number | null;
}

export type FetchListingResult =
  | {
      readonly ok: true;
      readonly entries: readonly ZtmGtfsArchiveEntry[];
    }
  | {
      readonly ok: false;
      readonly errorKind: 'network' | 'http' | 'parse';
      readonly message: string;
    };

export interface LocalLiveArchive extends ParsedArchiveFileName {
  readonly filePath: string;
  readonly validFromYmd: string;
  readonly validToYmd: string;
  readonly mtimeMs: number | null;
  readonly sha256: string;
  readonly validForToday: boolean;
}

export interface LiveImportedDbMeta {
  readonly fileName: string;
  readonly sha256: string;
  readonly validFromIso: string;
  readonly validToIso: string;
}

export interface LiveDbGtfsStatus {
  readonly hasData: boolean;
  readonly validFromIso: string;
  readonly validToIso: string;
  readonly validFromYmd: string;
  readonly validToYmd: string;
  readonly sourceFile: string | null;
  readonly sourceSha256: string | null;
}

export type LiveFallbackOption =
  | {
      readonly kind: 'use_existing_db';
      readonly fileName: string;
      readonly filePath: string | null;
      readonly validFromIso: string;
      readonly validToIso: string;
    }
  | {
      readonly kind: 'use_cached_zip';
      readonly fileName: string;
      readonly filePath: string;
      readonly sha256: string;
      readonly validFromIso: string;
      readonly validToIso: string;
    };

export type LiveArchivePlan =
  | {
      readonly kind: 'use_existing_db';
      readonly fileName: string;
      readonly filePath: string | null;
      readonly validFromIso: string;
      readonly validToIso: string;
      readonly warning?: string;
    }
  | {
      readonly kind: 'use_cached_zip';
      readonly fileName: string;
      readonly filePath: string;
      readonly sha256: string;
      readonly validFromIso: string;
      readonly validToIso: string;
      readonly fallbacks: readonly LiveFallbackOption[];
      readonly warning?: string;
    }
  | {
      readonly kind: 'download_and_import';
      readonly entry: ZtmGtfsArchiveEntry;
      readonly fallbacks: readonly LiveFallbackOption[];
    }
  | {
      readonly kind: 'error';
      readonly message: string;
    };

export type InspectZipValidityResult =
  | {
      readonly ok: true;
      readonly validFromYmd: string;
      readonly validToYmd: string;
      readonly validFromIso: string;
      readonly validToIso: string;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

export function isValidCalendarYmd(ymd: string): boolean {
  const match = GTFS_YMD_RE.exec(ymd.trim());
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
}

/**
 * Waliduje nazwę archiwum GTFS ze strony ZTM (ściśle `^\d{8}_\d{8}\.zip$`
 * z poprawnymi datami kalendarzowymi i `start <= end`), zanim trafi do ścieżki lub URL.
 */
export function parseArchiveFileName(rawName: string): ParsedArchiveFileName | null {
  const trimmed = rawName.trim();
  const match = ZTM_ARCHIVE_FILENAME_RE.exec(trimmed);
  if (!match) {
    return null;
  }
  const startYmd = match[1]!;
  const endYmd = match[2]!;
  if (!isValidCalendarYmd(startYmd) || !isValidCalendarYmd(endYmd)) {
    return null;
  }
  if (startYmd > endYmd) {
    return null;
  }
  return {
    fileName: trimmed,
    startYmd,
    endYmd,
  };
}

/**
 * Parsuje datę modyfikacji ze strony ZTM (np. „29.12.2026, 10:19:40”)
 * jako czas w strefie Europe/Warsaw.
 */
export function parseZtmModifiedTimestamp(raw: string): number | null {
  const match = ZTM_MODIFIED_RE.exec(raw.trim());
  if (!match) {
    return null;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  const ymd = `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  if (!isValidCalendarYmd(ymd)) {
    return null;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  return warsawWallTimeToEpochMs(year, month, day, hour, minute, second);
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Odczytuje listę archiwów GTFS z tabeli HTML na stronie ZTM Poznań.
 * Ignoruje wiersze nagłówków i inne tabele; przy braku jakichkolwiek poprawnych
 * archiwów `YYYYMMDD_YYYYMMDD.zip` zgłasza błąd zmiany formatu strony.
 */
export function parseZtmGtfsListingHtml(html: string): FetchListingResult {
  const byFileName = new Map<string, ZtmGtfsArchiveEntry>();

  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1]!;
    const cells: string[] = [];
    let cellMatch: RegExpExecArray | null;
    cellRegex.lastIndex = 0;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      cells.push(stripHtmlTags(cellMatch[1]!));
    }

    if (cells.length === 0) {
      continue;
    }

    const parsedName = parseArchiveFileName(cells[0]!);
    if (!parsedName) {
      continue;
    }

    const sizeText = cells[1] && cells[1].length > 0 ? cells[1] : null;
    const modifiedText = cells[2] && cells[2].length > 0 ? cells[2] : null;
    const modifiedAtMs = modifiedText ? parseZtmModifiedTimestamp(modifiedText) : null;

    const entry: ZtmGtfsArchiveEntry = {
      ...parsedName,
      sizeText,
      modifiedText,
      modifiedAtMs,
    };

    const existing = byFileName.get(entry.fileName);
    if (
      !existing ||
      (entry.modifiedAtMs !== null &&
        (existing.modifiedAtMs === null || entry.modifiedAtMs > existing.modifiedAtMs))
    ) {
      byFileName.set(entry.fileName, entry);
    }
  }

  if (byFileName.size === 0) {
    return {
      ok: false,
      errorKind: 'parse',
      message:
        'Strona ZTM Poznań z listą plików GTFS ma nieoczekiwany format ' +
        '(nie znaleziono w tabeli archiwów o nazwie YYYYMMDD_YYYYMMDD.zip).',
    };
  }

  return {
    ok: true,
    entries: Array.from(byFileName.values()),
  };
}

function compareArchivePriorityDesc(
  a: {
    readonly startYmd: string;
    readonly endYmd: string;
    readonly fileName: string;
    readonly modifiedAtMs?: number | null;
  },
  b: {
    readonly startYmd: string;
    readonly endYmd: string;
    readonly fileName: string;
    readonly modifiedAtMs?: number | null;
  },
): number {
  // Najpóźniejszy początek obowiązywania wygrywa (nakładające się archiwa ZTM).
  if (a.startYmd !== b.startYmd) {
    return a.startYmd > b.startYmd ? -1 : 1;
  }
  const modA = a.modifiedAtMs ?? -1;
  const modB = b.modifiedAtMs ?? -1;
  if (modA !== modB) {
    return modA > modB ? -1 : 1;
  }
  if (a.endYmd !== b.endYmd) {
    return a.endYmd > b.endYmd ? -1 : 1;
  }
  return a.fileName > b.fileName ? -1 : a.fileName < b.fileName ? 1 : 0;
}

/**
 * Wybiera archiwum obowiązujące w zadanym dniu `todayYmd` (YYYYMMDD w strefie Europe/Warsaw).
 * Gdy pasuje kilka nakładających się archiwów, wybiera to z najpóźniejszym początkiem.
 */
export function selectArchiveForDate(
  entries: readonly ZtmGtfsArchiveEntry[],
  todayYmd: string,
): ZtmGtfsArchiveEntry | null {
  const matching = entries.filter(
    (entry) => entry.startYmd <= todayYmd && todayYmd <= entry.endYmd,
  );
  if (matching.length === 0) {
    return null;
  }
  matching.sort(compareArchivePriorityDesc);
  return matching[0]!;
}

/**
 * Buduje adres pobierania pliku GTFS ZTM po uprzedniej ścisłej walidacji nazwy pliku.
 */
export function buildZtmArchiveDownloadUrl(
  fileName: string,
  baseUrl: string = DEFAULT_ZTM_GTFS_FILE_BASE_URL,
): string {
  const parsed = parseArchiveFileName(fileName);
  if (!parsed) {
    throw new Error(`Nieprawidłowa nazwa archiwum ZTM: "${fileName}".`);
  }
  const url = new URL(baseUrl);
  url.searchParams.set('file', parsed.fileName);
  return url.toString();
}

export function getWarsawTodayYmd(clock: Clock): string {
  return toWarsawGtfsDate(clock.now());
}

function isDbMatchingArchive(
  dbStatus: LiveDbGtfsStatus | null,
  archive: LocalLiveArchive,
  todayYmd: string,
): boolean {
  if (!dbStatus || !dbStatus.hasData) {
    return false;
  }
  if (dbStatus.validFromYmd > todayYmd || todayYmd > dbStatus.validToYmd) {
    return false;
  }
  if (dbStatus.sourceFile !== archive.fileName) {
    return false;
  }
  // Baza jest uznawana za aktualną tylko wtedy, gdy zapisany po udanym imporcie
  // skrót SHA-256 zgadza się ze skrótem pliku w cache.
  return dbStatus.sourceSha256 !== null && dbStatus.sourceSha256 === archive.sha256;
}

/**
 * Czysta funkcja decyzyjna: na podstawie dzisiejszej daty (Warszawa), wyniku odczytu strony ZTM,
 * lokalnie zapisanych archiwów i stanu bazy `data/live.sqlite` rozstrzyga, czy:
 * - użyć już zaimportowanej bazy bez pobierania i importu,
 * - zaimportować zapisany lokalnie plik ZIP bez pobierania (z listą planów awaryjnych),
 * - pobrać nowe archiwum ze strony ZTM i zaimportować je (z listą planów awaryjnych),
 * - czy zgłosić czytelny błąd.
 */
export function decideLiveArchivePlan(input: {
  readonly todayYmd: string;
  readonly remoteResult: FetchListingResult;
  readonly localArchives: readonly LocalLiveArchive[];
  readonly dbStatus: LiveDbGtfsStatus | null;
}): LiveArchivePlan {
  const { todayYmd, remoteResult, localArchives, dbStatus } = input;
  const todayIso = formatGtfsDateToIso(todayYmd);

  const validLocalZips = localArchives
    .filter((archive) => archive.validForToday)
    .slice()
    .sort((a, b) =>
      compareArchivePriorityDesc(
        {
          startYmd: a.startYmd,
          endYmd: a.endYmd,
          fileName: a.fileName,
          modifiedAtMs: a.mtimeMs,
        },
        {
          startYmd: b.startYmd,
          endYmd: b.endYmd,
          fileName: b.fileName,
          modifiedAtMs: b.mtimeMs,
        },
      ),
    );

  const dbCoversToday =
    dbStatus !== null &&
    dbStatus.hasData &&
    dbStatus.validFromYmd <= todayYmd &&
    todayYmd <= dbStatus.validToYmd;

  const toCachedZipOption = (archive: LocalLiveArchive): LiveFallbackOption => ({
    kind: 'use_cached_zip',
    fileName: archive.fileName,
    filePath: archive.filePath,
    sha256: archive.sha256,
    validFromIso: formatGtfsDateToIso(archive.validFromYmd),
    validToIso: formatGtfsDateToIso(archive.validToYmd),
  });

  const buildFallbacks = (excludeFilePath?: string): LiveFallbackOption[] => {
    const candidateZips = validLocalZips.filter((z) => z.filePath !== excludeFilePath);
    const result: LiveFallbackOption[] = [];

    if (dbCoversToday && dbStatus) {
      const matchingZip = candidateZips.find((z) => isDbMatchingArchive(dbStatus, z, todayYmd));
      const dbOption: LiveFallbackOption = {
        kind: 'use_existing_db',
        fileName: dbStatus.sourceFile ?? `${dbStatus.validFromYmd}_${dbStatus.validToYmd}.zip`,
        filePath: matchingZip?.filePath ?? null,
        validFromIso: dbStatus.validFromIso,
        validToIso: dbStatus.validToIso,
      };

      const topZip = candidateZips[0];
      const topZipIsNewerThanDb =
        topZip !== undefined &&
        !isDbMatchingArchive(dbStatus, topZip, todayYmd) &&
        (topZip.startYmd > dbStatus.validFromYmd || topZip.fileName === dbStatus.sourceFile);

      if (topZipIsNewerThanDb && topZip) {
        result.push(toCachedZipOption(topZip));
        result.push(dbOption);
        for (const extra of candidateZips.slice(1)) {
          if (!isDbMatchingArchive(dbStatus, extra, todayYmd)) {
            result.push(toCachedZipOption(extra));
          }
        }
      } else {
        result.push(dbOption);
        for (const extra of candidateZips) {
          if (!isDbMatchingArchive(dbStatus, extra, todayYmd)) {
            result.push(toCachedZipOption(extra));
          }
        }
      }
    } else {
      for (const zip of candidateZips) {
        result.push(toCachedZipOption(zip));
      }
    }

    return result;
  };

  const toFallbackPlan = (
    fallbacks: readonly LiveFallbackOption[],
    reasonPrefix: string,
  ): LiveArchivePlan | null => {
    const primary = fallbacks[0];
    if (!primary) {
      return null;
    }
    const warning =
      `${reasonPrefix} ` +
      `Uruchamiam aplikację na zapisanym rozkładzie (${primary.fileName}, ważny ${primary.validFromIso}..${primary.validToIso}).`;
    if (primary.kind === 'use_existing_db') {
      return {
        kind: 'use_existing_db',
        fileName: primary.fileName,
        filePath: primary.filePath,
        validFromIso: primary.validFromIso,
        validToIso: primary.validToIso,
        warning,
      };
    }
    return {
      kind: 'use_cached_zip',
      fileName: primary.fileName,
      filePath: primary.filePath,
      sha256: primary.sha256,
      validFromIso: primary.validFromIso,
      validToIso: primary.validToIso,
      fallbacks: fallbacks.slice(1),
      warning,
    };
  };

  if (!remoteResult.ok) {
    const fallbackPlan = toFallbackPlan(buildFallbacks(), remoteResult.message);
    if (fallbackPlan) {
      return fallbackPlan;
    }

    return {
      kind: 'error',
      message: [
        remoteResult.message,
        `Brak zapisanego lokalnie rozkładu GTFS obejmującego dziś (${todayIso}).`,
        'Sprawdź połączenie z internetem i uruchom ponownie: npm run demo -- --live',
      ].join('\n'),
    };
  }

  const selected = selectArchiveForDate(remoteResult.entries, todayYmd);
  if (!selected) {
    const fallbackPlan = toFallbackPlan(
      buildFallbacks(),
      `Na stronie ZTM Poznań nie znaleziono archiwum GTFS obejmującego dziś (${todayIso}).`,
    );
    if (fallbackPlan) {
      return fallbackPlan;
    }

    return {
      kind: 'error',
      message: [
        `Na stronie ZTM Poznań nie znaleziono archiwum GTFS obowiązującego dziś (${todayIso}).`,
        'Brak też lokalnie zapisanego rozkładu obejmującego dzisiejszą datę.',
      ].join('\n'),
    };
  }

  const localMatch = localArchives.find(
    (archive) => archive.fileName === selected.fileName && archive.validForToday,
  );
  const remoteUpdatedAfterLocal =
    localMatch !== undefined &&
    selected.modifiedAtMs !== null &&
    localMatch.mtimeMs !== null &&
    selected.modifiedAtMs > localMatch.mtimeMs;

  if (localMatch && !remoteUpdatedAfterLocal) {
    if (isDbMatchingArchive(dbStatus, localMatch, todayYmd)) {
      return {
        kind: 'use_existing_db',
        fileName: selected.fileName,
        filePath: localMatch.filePath,
        validFromIso: dbStatus!.validFromIso,
        validToIso: dbStatus!.validToIso,
      };
    }

    return {
      kind: 'use_cached_zip',
      fileName: selected.fileName,
      filePath: localMatch.filePath,
      sha256: localMatch.sha256,
      validFromIso: formatGtfsDateToIso(localMatch.validFromYmd),
      validToIso: formatGtfsDateToIso(localMatch.validToYmd),
      fallbacks: buildFallbacks(localMatch.filePath),
    };
  }

  return {
    kind: 'download_and_import',
    entry: selected,
    fallbacks: buildFallbacks(),
  };
}

async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
  label: string,
): Promise<string> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Przekroczono limit rozmiaru dla ${label} (${declared} > ${maxBytes} B).`);
    }
  }

  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new Error(
        `Przekroczono limit rozmiaru dla ${label} (${buf.byteLength} > ${maxBytes} B).`,
      );
    }
    return new TextDecoder('utf-8').decode(buf);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`Przekroczono limit rozmiaru dla ${label} (> ${maxBytes} B).`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

/**
 * Pobiera stronę z listą plików GTFS ZTM Poznań (pojedyncze żądanie z limitem czasu i rozmiaru).
 */
export async function fetchZtmGtfsListing(
  options: {
    readonly listUrl?: string;
    readonly timeoutMs?: number;
    readonly maxBytes?: number;
    readonly fetchImpl?: typeof fetch;
  } = {},
): Promise<FetchListingResult> {
  const listUrl = options.listUrl ?? DEFAULT_ZTM_GTFS_LIST_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LIST_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_LIST_BYTES;
  const fetchImpl = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  timeoutId.unref?.();

  try {
    const response = await fetchImpl(listUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    if (!response.ok) {
      return {
        ok: false,
        errorKind: 'http',
        message: `Strona ZTM Poznań zwróciła błąd HTTP ${response.status} przy odczycie listy archiwów GTFS.`,
      };
    }

    const html = await readResponseTextWithLimit(response, maxBytes, 'listy archiwów ZTM');
    return parseZtmGtfsListingHtml(html);
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const detail = isTimeout
      ? `przekroczono limit czasu (${Math.round(timeoutMs / 1000)} s)`
      : err instanceof Error
        ? err.message
        : 'nieznany błąd sieci';
    return {
      ok: false,
      errorKind: 'network',
      message: `Nie udało się pobrać listy archiwów GTFS ze strony ZTM Poznań (${detail}).`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function openZipFile(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (err, zipfile) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(zipfile);
    });
  });
}

function readZipEntryMap(zipfile: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>();
    zipfile.on('error', reject);
    zipfile.on('end', () => resolve(entries));
    zipfile.on('entry', (entry: yauzl.Entry) => {
      if (!entry.fileName.endsWith('/')) {
        const baseName = path.posix.basename(entry.fileName);
        if (!entries.has(baseName)) {
          entries.set(baseName, entry);
        }
      }
      zipfile.readEntry();
    });
    zipfile.readEntry();
  });
}

function openZipEntryStream(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(stream);
    });
  });
}

/**
 * Sprawdza poprawność pliku ZIP oraz potwierdza zakres dat obowiązywania wewnątrz archiwum
 * (`feed_info.txt`, `calendar.txt`, a przy braku kalendarza także `calendar_dates.txt`).
 */
export async function inspectGtfsZipValidity(zipPath: string): Promise<InspectZipValidityResult> {
  if (!fs.existsSync(zipPath)) {
    return { ok: false, reason: `Plik archiwum nie istnieje: ${zipPath}` };
  }

  let zipfile: yauzl.ZipFile;
  try {
    zipfile = await openZipFile(zipPath);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `Uszkodzony lub nieprawidłowy plik ZIP (${detail}).` };
  }

  try {
    const entries = await readZipEntryMap(zipfile);

    for (const required of REQUIRED_GTFS_ZIP_FILES) {
      const entry = entries.get(required);
      if (!entry || entry.uncompressedSize === 0) {
        return {
          ok: false,
          reason: `Archiwum GTFS jest niekompletne (brak lub pusty plik ${required}).`,
        };
      }
    }

    let feedStartDate: string | null = null;
    let feedEndDate: string | null = null;
    const feedInfoEntry = entries.get('feed_info.txt');
    if (feedInfoEntry) {
      const stream = await openZipEntryStream(zipfile, feedInfoEntry);
      let colIndex: Map<string, number> | null = null;
      await parseCsvStream(stream, (fields, rowNumber) => {
        if (rowNumber === 1) {
          colIndex = buildColumnIndex(fields, [], 'feed_info.txt');
          return;
        }
        const startRaw = getField(fields, colIndex!, 'feed_start_date').trim();
        const endRaw = getField(fields, colIndex!, 'feed_end_date').trim();
        if (startRaw.length > 0 && feedStartDate === null) {
          feedStartDate = startRaw;
        }
        if (endRaw.length > 0 && feedEndDate === null) {
          feedEndDate = endRaw;
        }
      });
    }

    let minCalendarDate: string | null = null;
    let maxCalendarDate: string | null = null;
    const calendarEntry = entries.get('calendar.txt');
    if (calendarEntry) {
      const stream = await openZipEntryStream(zipfile, calendarEntry);
      let colIndex: Map<string, number> | null = null;
      await parseCsvStream(stream, (fields, rowNumber) => {
        if (rowNumber === 1) {
          colIndex = buildColumnIndex(fields, ['start_date', 'end_date'], 'calendar.txt');
          return;
        }
        const startDate = getField(fields, colIndex!, 'start_date').trim();
        const endDate = getField(fields, colIndex!, 'end_date').trim();
        if (isValidCalendarYmd(startDate)) {
          if (minCalendarDate === null || startDate < minCalendarDate) {
            minCalendarDate = startDate;
          }
        }
        if (isValidCalendarYmd(endDate)) {
          if (maxCalendarDate === null || endDate > maxCalendarDate) {
            maxCalendarDate = endDate;
          }
        }
      });
    }

    if (minCalendarDate === null || maxCalendarDate === null) {
      const calendarDatesEntry = entries.get('calendar_dates.txt');
      if (calendarDatesEntry) {
        const stream = await openZipEntryStream(zipfile, calendarDatesEntry);
        let colIndex: Map<string, number> | null = null;
        await parseCsvStream(stream, (fields, rowNumber) => {
          if (rowNumber === 1) {
            colIndex = buildColumnIndex(fields, ['date', 'exception_type'], 'calendar_dates.txt');
            return;
          }
          const exceptionType = getField(fields, colIndex!, 'exception_type').trim();
          if (exceptionType !== '1') {
            return;
          }
          const dateRaw = getField(fields, colIndex!, 'date').trim();
          if (isValidCalendarYmd(dateRaw)) {
            if (minCalendarDate === null || dateRaw < minCalendarDate) {
              minCalendarDate = dateRaw;
            }
            if (maxCalendarDate === null || dateRaw > maxCalendarDate) {
              maxCalendarDate = dateRaw;
            }
          }
        });
      }
    }

    const validFromYmd = feedStartDate ?? minCalendarDate;
    const validToYmd = feedEndDate ?? maxCalendarDate;

    if (!validFromYmd || !validToYmd) {
      return {
        ok: false,
        reason:
          'Wewnątrz archiwum GTFS nie znaleziono zakresu dat obowiązywania (feed_info.txt / calendar.txt).',
      };
    }

    if (!isValidCalendarYmd(validFromYmd) || !isValidCalendarYmd(validToYmd)) {
      return {
        ok: false,
        reason: `Nieprawidłowy zakres dat wewnątrz archiwum GTFS (${validFromYmd}..${validToYmd}).`,
      };
    }

    if (validFromYmd > validToYmd) {
      return {
        ok: false,
        reason: `Niespójny zakres dat wewnątrz archiwum GTFS (${validFromYmd} > ${validToYmd}).`,
      };
    }

    return {
      ok: true,
      validFromYmd,
      validToYmd,
      validFromIso: formatGtfsDateToIso(validFromYmd),
      validToIso: formatGtfsDateToIso(validToYmd),
    };
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: `Uszkodzony plik archiwum GTFS (${detail}).`,
    };
  } finally {
    zipfile.close();
  }
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const STAGING_DIR_PREFIX = '.staging-';

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  try {
    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) {
        break;
      }
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function getLiveDbMetaPath(dbPath: string): string {
  return `${dbPath}.live-meta.json`;
}

export function readLiveDbImportedMeta(dbPath: string): LiveImportedDbMeta | null {
  if (dbPath === ':memory:') {
    return null;
  }
  const metaPath = getLiveDbMetaPath(dbPath);
  if (!fs.existsSync(metaPath)) {
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    if (
      typeof raw.fileName === 'string' &&
      typeof raw.sha256 === 'string' &&
      SHA256_HEX_RE.test(raw.sha256) &&
      typeof raw.validFromIso === 'string' &&
      typeof raw.validToIso === 'string'
    ) {
      return {
        fileName: raw.fileName,
        sha256: raw.sha256,
        validFromIso: raw.validFromIso,
        validToIso: raw.validToIso,
      };
    }
  } catch {
    // Uszkodzony plik metadanych traktujemy jak brak potwierdzonego skrótu.
  }
  return null;
}

export function writeLiveDbImportedMeta(dbPath: string, meta: LiveImportedDbMeta): void {
  if (dbPath === ':memory:') {
    return;
  }
  const metaPath = getLiveDbMetaPath(dbPath);
  const dir = path.dirname(metaPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(
    dir,
    `.${path.basename(metaPath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(meta, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tempPath, metaPath);
  } finally {
    if (fs.existsSync(tempPath)) {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // Ignorujemy błąd sprzątania pliku tymczasowego.
      }
    }
  }
}

export function cleanupStaleStagingDirs(liveDir: string): void {
  if (!fs.existsSync(liveDir)) {
    return;
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(liveDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.startsWith(STAGING_DIR_PREFIX)) {
      try {
        fs.rmSync(path.join(liveDir, entry.name), { recursive: true, force: true });
      } catch {
        // Ignorujemy błąd sprzątania osieroconego katalogu tymczasowego.
      }
    }
  }
}

/**
 * Skanuje katalog `data/live/` w poszukiwaniu lokalnie zapisanych archiwów pasujących do
 * `^\d{8}_\d{8}\.zip$` i potwierdza ich zakres dat wewnątrz pliku ZIP.
 */
export async function scanLocalLiveArchives(
  liveDir: string,
  todayYmd: string,
): Promise<LocalLiveArchive[]> {
  if (!fs.existsSync(liveDir)) {
    return [];
  }

  let dirEntries: fs.Dirent[];
  try {
    dirEntries = fs.readdirSync(liveDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: LocalLiveArchive[] = [];
  for (const dirent of dirEntries) {
    if (!dirent.isFile()) {
      continue;
    }
    const parsed = parseArchiveFileName(dirent.name);
    if (!parsed) {
      continue;
    }
    const filePath = path.join(liveDir, parsed.fileName);
    const validity = await inspectGtfsZipValidity(filePath);
    if (!validity.ok) {
      continue;
    }

    let mtimeMs: number;
    let sha256: string;
    try {
      mtimeMs = fs.statSync(filePath).mtimeMs;
      sha256 = computeFileSha256(filePath);
    } catch {
      continue;
    }

    results.push({
      ...parsed,
      filePath,
      validFromYmd: validity.validFromYmd,
      validToYmd: validity.validToYmd,
      mtimeMs,
      sha256,
      validForToday: validity.validFromYmd <= todayYmd && todayYmd <= validity.validToYmd,
    });
  }

  return results;
}

async function writeResponseStreamToFile(
  response: Response,
  destPath: string,
  maxBytes: number,
): Promise<number> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Plik archiwum przekracza limit rozmiaru (${declared} > ${maxBytes} B).`);
    }
  }

  const fd = fs.openSync(destPath, 'w', 0o600);
  let totalBytes = 0;

  try {
    if (!response.body) {
      const buf = new Uint8Array(await response.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        throw new Error(
          `Plik archiwum przekracza limit rozmiaru (${buf.byteLength} > ${maxBytes} B).`,
        );
      }
      totalBytes = buf.byteLength;
      if (buf.byteLength > 0) {
        fs.writeSync(fd, buf, 0, buf.byteLength);
      }
      return totalBytes;
    }

    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value && value.byteLength > 0) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            throw new Error(`Plik archiwum przekracza limit rozmiaru (> ${maxBytes} B).`);
          }
          fs.writeSync(fd, value, 0, value.byteLength);
        }
      }
    } finally {
      reader.releaseLock();
    }

    return totalBytes;
  } finally {
    fs.closeSync(fd);
  }
}

export type DownloadArchiveResult =
  | {
      readonly ok: true;
      readonly filePath: string;
      readonly fileName: string;
      readonly sha256: string;
      readonly validFromIso: string;
      readonly validToIso: string;
      readonly bytes: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type StageArchiveResult =
  | {
      readonly ok: true;
      readonly stagedPath: string;
      readonly finalPath: string;
      readonly fileName: string;
      readonly sha256: string;
      readonly validFromIso: string;
      readonly validToIso: string;
      readonly bytes: number;
      readonly promote: () => string;
      readonly cleanup: () => void;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

/**
 * Pobiera archiwum GTFS do katalogu tymczasowego `.staging-*` w `liveDir` pod docelową nazwą
 * pliku (dzięki czemu `gtfs_meta.source_file` zapisuje właściwą nazwę podczas importu),
 * sprawdza poprawność ZIP, zakres dat w środku i liczy SHA-256.
 * Plik trafia do `liveDir/<fileName>` dopiero po wywołaniu `promote()` (po udanym imporcie).
 */
export async function downloadAndStageZtmArchive(options: {
  readonly fileName: string;
  readonly liveDir: string;
  readonly todayYmd: string;
  readonly fileBaseUrl?: string;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof fetch;
}): Promise<StageArchiveResult> {
  const parsed = parseArchiveFileName(options.fileName);
  if (!parsed) {
    return {
      ok: false,
      message: `Odrzucono nieprawidłową nazwę archiwum ZTM: "${options.fileName}".`,
    };
  }

  const resolvedLiveDir = path.resolve(options.liveDir);
  const finalPath = path.join(resolvedLiveDir, parsed.fileName);
  if (path.dirname(finalPath) !== resolvedLiveDir) {
    return {
      ok: false,
      message: `Odrzucono niebezpieczną ścieżkę docelową dla archiwum: "${options.fileName}".`,
    };
  }

  fs.mkdirSync(resolvedLiveDir, { recursive: true });
  const stagingDir = path.join(
    resolvedLiveDir,
    `${STAGING_DIR_PREFIX}${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );
  fs.mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  const stagedPath = path.join(stagingDir, parsed.fileName);

  const cleanup = (): void => {
    if (fs.existsSync(stagingDir)) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // Ignorujemy błąd sprzątania katalogu tymczasowego.
      }
    }
  };

  const downloadUrl = buildZtmArchiveDownloadUrl(parsed.fileName, options.fileBaseUrl);
  const timeoutMs = options.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_ZIP_BYTES;
  const fetchImpl = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  timeoutId.unref?.();

  let keepStaged = false;

  try {
    const response = await fetchImpl(downloadUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/octet-stream, application/zip',
      },
    });

    if (!response.ok) {
      return {
        ok: false,
        message: `Nie udało się pobrać archiwum ${parsed.fileName} ze strony ZTM (HTTP ${response.status}).`,
      };
    }

    const bytes = await writeResponseStreamToFile(response, stagedPath, maxBytes);

    const validity = await inspectGtfsZipValidity(stagedPath);
    if (!validity.ok) {
      return {
        ok: false,
        message: `Pobrany plik ${parsed.fileName} jest uszkodzony lub niepoprawny: ${validity.reason}`,
      };
    }

    if (options.todayYmd < validity.validFromYmd || options.todayYmd > validity.validToYmd) {
      const todayIso = formatGtfsDateToIso(options.todayYmd);
      return {
        ok: false,
        message:
          `Pobrany plik ${parsed.fileName} ma wewnątrz zakres dat ${validity.validFromIso}..${validity.validToIso}, ` +
          `który nie obejmuje dzisiejszej daty (${todayIso}).`,
      };
    }

    const sha256 = computeFileSha256(stagedPath);
    keepStaged = true;

    return {
      ok: true,
      stagedPath,
      finalPath,
      fileName: parsed.fileName,
      sha256,
      validFromIso: validity.validFromIso,
      validToIso: validity.validToIso,
      bytes,
      promote() {
        fs.renameSync(stagedPath, finalPath);
        cleanup();
        return finalPath;
      },
      cleanup,
    };
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const detail = isTimeout
      ? `przekroczono limit czasu (${Math.round(timeoutMs / 1000)} s)`
      : err instanceof Error
        ? err.message
        : 'nieznany błąd pobierania';
    return {
      ok: false,
      message: `Nie udało się pobrać archiwum ${parsed.fileName} ze strony ZTM (${detail}).`,
    };
  } finally {
    clearTimeout(timeoutId);
    if (!keepStaged) {
      cleanup();
    }
  }
}

/**
 * Pobiera archiwum GTFS do pliku tymczasowego w `liveDir`, sprawdza poprawność ZIP
 * i zakres dat w środku (musi obejmować `todayYmd`), a następnie atomowo przenosi do `liveDir/<fileName>`.
 */
export async function downloadAndVerifyZtmArchive(options: {
  readonly fileName: string;
  readonly liveDir: string;
  readonly todayYmd: string;
  readonly fileBaseUrl?: string;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly fetchImpl?: typeof fetch;
}): Promise<DownloadArchiveResult> {
  const staged = await downloadAndStageZtmArchive(options);
  if (!staged.ok) {
    return staged;
  }
  try {
    const filePath = staged.promote();
    return {
      ok: true,
      filePath,
      fileName: staged.fileName,
      sha256: staged.sha256,
      validFromIso: staged.validFromIso,
      validToIso: staged.validToIso,
      bytes: staged.bytes,
    };
  } catch (err: unknown) {
    staged.cleanup();
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `Nie udało się zapisać archiwum ${staged.fileName} w katalogu cache (${detail}).`,
    };
  }
}

export interface PreparedLiveGtfsResult {
  readonly fileName: string;
  readonly zipPath: string | null;
  readonly dbPath: string;
  readonly validFromIso: string;
  readonly validToIso: string;
  readonly downloaded: boolean;
  readonly imported: boolean;
  readonly warnings: readonly string[];
}

export interface PrepareLiveGtfsOptions {
  readonly liveDir: string;
  readonly dbPath: string;
  readonly clock: Clock;
  readonly listUrl?: string;
  readonly fileBaseUrl?: string;
  readonly listTimeoutMs?: number;
  readonly downloadTimeoutMs?: number;
  readonly maxListBytes?: number;
  readonly maxZipBytes?: number;
  readonly fetchImpl?: typeof fetch;
  readonly readDbStatus: (dbPath: string) => Promise<LiveDbGtfsStatus | null>;
  readonly importGtfs: (input: {
    readonly dbPath: string;
    readonly gtfsZip: string;
  }) => Promise<void>;
  readonly recordImportedMeta?: (meta: LiveImportedDbMeta) => void;
  readonly onProgress?: (message: string) => void;
}

/**
 * Orkiestruje przygotowanie rozkładu GTFS dla trybu live:
 * 1. Sprząta osierocone katalogi `.staging-*` po ewentualnym przerwaniu (Ctrl+C),
 * 2. Jednokrotnie sprawdza listę na stronie ZTM i wybiera archiwum na dziś w Warszawie,
 * 3. Reużywa zapisanego pliku i bazy tylko wtedy, gdy skrót SHA-256 bazy zgadza się z cache,
 * 4. Nowy plik trafia do cache i zapisuje swój skrót dopiero po udanym imporcie do SQLite,
 * 5. Przy błędzie sieci / zmiany strony / uszkodzonego pliku lub nieudanych importów startuje
 *    z zapisanym rozkładem obejmującym dziś (z ostrzeżeniem).
 */
export async function prepareLiveGtfs(
  options: PrepareLiveGtfsOptions,
): Promise<PreparedLiveGtfsResult> {
  const todayYmd = getWarsawTodayYmd(options.clock);
  const todayIso = formatGtfsDateToIso(todayYmd);
  const warnings: string[] = [];

  cleanupStaleStagingDirs(options.liveDir);

  options.onProgress?.('Sprawdzam aktualny rozkład GTFS na stronie ZTM Poznań...');
  const [remoteResult, localArchives, dbStatus] = await Promise.all([
    fetchZtmGtfsListing({
      listUrl: options.listUrl,
      timeoutMs: options.listTimeoutMs,
      maxBytes: options.maxListBytes,
      fetchImpl: options.fetchImpl,
    }),
    scanLocalLiveArchives(options.liveDir, todayYmd),
    options.readDbStatus(options.dbPath),
  ]);

  const plan = decideLiveArchivePlan({
    todayYmd,
    remoteResult,
    localArchives,
    dbStatus,
  });

  if (plan.kind === 'error') {
    throw new Error(plan.message);
  }

  const executeFallbacks = async (
    fallbacks: readonly LiveFallbackOption[],
    primaryFailureMessage: string,
  ): Promise<PreparedLiveGtfsResult> => {
    const extraFailures: string[] = [];

    for (const fallback of fallbacks) {
      if (fallback.kind === 'use_existing_db') {
        warnings.push(
          `${primaryFailureMessage} Uruchamiam aplikację na zapisanym rozkładzie (${fallback.fileName}, ważny ${fallback.validFromIso}..${fallback.validToIso}).`,
        );
        return {
          fileName: fallback.fileName,
          zipPath: fallback.filePath,
          dbPath: options.dbPath,
          validFromIso: fallback.validFromIso,
          validToIso: fallback.validToIso,
          downloaded: false,
          imported: false,
          warnings,
        };
      }

      options.onProgress?.(
        `Importuję zapasowe archiwum GTFS (${fallback.fileName}) do bazy ${options.dbPath}...`,
      );
      try {
        await options.importGtfs({ dbPath: options.dbPath, gtfsZip: fallback.filePath });
        options.recordImportedMeta?.({
          fileName: fallback.fileName,
          sha256: fallback.sha256,
          validFromIso: fallback.validFromIso,
          validToIso: fallback.validToIso,
        });
        warnings.push(
          `${primaryFailureMessage} Uruchamiam aplikację na zapisanym rozkładzie (${fallback.fileName}, ważny ${fallback.validFromIso}..${fallback.validToIso}).`,
        );
        return {
          fileName: fallback.fileName,
          zipPath: fallback.filePath,
          dbPath: options.dbPath,
          validFromIso: fallback.validFromIso,
          validToIso: fallback.validToIso,
          downloaded: false,
          imported: true,
          warnings,
        };
      } catch (err: unknown) {
        const detail = err instanceof Error ? err.message : String(err);
        extraFailures.push(
          `Import zapasowego archiwum ${fallback.fileName} nie powiódł się (${detail}).`,
        );
      }
    }

    const lines = [primaryFailureMessage, ...extraFailures];
    lines.push(`Brak działającego zapisanego rozkładu GTFS obejmującego dziś (${todayIso}).`);
    throw new Error(lines.join('\n'));
  };

  if (plan.kind === 'use_existing_db') {
    if (plan.warning) {
      warnings.push(plan.warning);
    }
    return {
      fileName: plan.fileName,
      zipPath: plan.filePath,
      dbPath: options.dbPath,
      validFromIso: plan.validFromIso,
      validToIso: plan.validToIso,
      downloaded: false,
      imported: false,
      warnings,
    };
  }

  if (plan.kind === 'use_cached_zip') {
    options.onProgress?.(
      `Importuję zapisane archiwum GTFS (${plan.fileName}) do bazy ${options.dbPath}...`,
    );
    try {
      await options.importGtfs({ dbPath: options.dbPath, gtfsZip: plan.filePath });
      options.recordImportedMeta?.({
        fileName: plan.fileName,
        sha256: plan.sha256,
        validFromIso: plan.validFromIso,
        validToIso: plan.validToIso,
      });
      if (plan.warning) {
        warnings.push(plan.warning);
      }
      return {
        fileName: plan.fileName,
        zipPath: plan.filePath,
        dbPath: options.dbPath,
        validFromIso: plan.validFromIso,
        validToIso: plan.validToIso,
        downloaded: false,
        imported: true,
        warnings,
      };
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      return executeFallbacks(
        plan.fallbacks,
        `Import zapisanego archiwum ${plan.fileName} nie powiódł się (${detail}).`,
      );
    }
  }

  // plan.kind === 'download_and_import'
  options.onProgress?.(
    `Pobieram aktualne archiwum GTFS ZTM (${plan.entry.fileName}) do ${options.liveDir}...`,
  );
  const staged = await downloadAndStageZtmArchive({
    fileName: plan.entry.fileName,
    liveDir: options.liveDir,
    todayYmd,
    fileBaseUrl: options.fileBaseUrl,
    timeoutMs: options.downloadTimeoutMs,
    maxBytes: options.maxZipBytes,
    fetchImpl: options.fetchImpl,
  });

  if (!staged.ok) {
    return executeFallbacks(plan.fallbacks, staged.message);
  }

  options.onProgress?.(
    `Importuję pobrane archiwum GTFS (${staged.fileName}) do bazy ${options.dbPath}...`,
  );
  let promotedPath: string;
  try {
    await options.importGtfs({ dbPath: options.dbPath, gtfsZip: staged.stagedPath });
    promotedPath = staged.promote();
    options.recordImportedMeta?.({
      fileName: staged.fileName,
      sha256: staged.sha256,
      validFromIso: staged.validFromIso,
      validToIso: staged.validToIso,
    });
  } catch (err: unknown) {
    staged.cleanup();
    const detail = err instanceof Error ? err.message : String(err);
    return executeFallbacks(
      plan.fallbacks,
      `Import pobranego archiwum ${staged.fileName} nie powiódł się (${detail}).`,
    );
  } finally {
    staged.cleanup();
  }

  return {
    fileName: staged.fileName,
    zipPath: promotedPath,
    dbPath: options.dbPath,
    validFromIso: staged.validFromIso,
    validToIso: staged.validToIso,
    downloaded: true,
    imported: true,
    warnings,
  };
}
