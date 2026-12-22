import { createSystemClock, type Clock } from '../clock';
import { DEFAULT_GTFS_RT_URL } from '../config';
import { decodeTripUpdatesFeed, type DecodedTripUpdatesFeed } from './protobuf';
import type { GetTripStopDelay, RtDelayService, RtLogger } from './types';

export const DEFAULT_REFRESH_INTERVAL_MS = 30_000;
export const DEFAULT_MAX_AGE_MS = 3 * 60 * 1000; // 3 min
export const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB

export interface NormalizedStopDelayEntry {
  stopSequence: number;
  delayS: number;
}

export interface LiveDelaySnapshot {
  timestampMs: number;
  byTripId: Map<string, NormalizedStopDelayEntry[]>;
}

/**
 * Normalizuje opóźnienie z GTFS-RT zgodnie z pułapkami z sekcji 5:
 * - pułapka 4: pojazd na pętli (`stop_sequence = 0`) z ujemnym opóźnieniem to `0`,
 * - zwykłe ujemne opóźnienie w trasie (`stop_sequence > 0`) zostaje bez zmian.
 */
export function normalizeLiveDelay(stopSequence: number, delayS: number): number {
  if (stopSequence === 0 && delayS < 0) {
    return 0;
  }
  return delayS;
}

/**
 * Buduje zindeksowany snapshot w pamięci z dekodowanego pliku `trip_updates.pb`.
 * Brak `header.timestamp` dyskwalifikuje feed (nie da się zweryfikować świeżości 3 min).
 */
export function buildLiveDelaySnapshot(feed: DecodedTripUpdatesFeed): LiveDelaySnapshot | null {
  if (feed.timestampS === null) {
    return null;
  }

  const byTripId = new Map<string, NormalizedStopDelayEntry[]>();

  for (const tripUpdate of feed.tripUpdates) {
    const existing = byTripId.get(tripUpdate.tripId);
    const target = existing ?? [];

    for (const stu of tripUpdate.stopTimeUpdates) {
      target.push({
        stopSequence: stu.stopSequence,
        delayS: normalizeLiveDelay(stu.stopSequence, stu.delayS),
      });
    }

    if (target.length > 0 && !existing) {
      byTripId.set(tripUpdate.tripId, target);
    }
  }

  // Sortujemy wpisy rosnąco po `stopSequence` (deduplikując powtórzone stopSequence — wygrywa późniejszy wpis).
  for (const [tripId, entries] of byTripId) {
    if (entries.length <= 1) {
      continue;
    }
    entries.sort((a, b) => a.stopSequence - b.stopSequence);
    const deduped: NormalizedStopDelayEntry[] = [];
    for (const entry of entries) {
      const last = deduped[deduped.length - 1];
      if (last && last.stopSequence === entry.stopSequence) {
        last.delayS = entry.delayS;
      } else {
        deduped.push(entry);
      }
    }
    byTripId.set(tripId, deduped);
  }

  return {
    timestampMs: feed.timestampS * 1000,
    byTripId,
  };
}

/**
 * Odczytuje opóźnienie dla `(tripId, stopSequence)` ze snapshotu w pamięci.
 * - Dane starsze niż `maxAgeMs` (liczone od `header.timestamp` względem zegara rzeczywistego) zwracają `null`.
 * - Wpis dotyczy przystanku o danym `stop_sequence` i przenosi się na **dalsze**, nigdy na wcześniejsze.
 */
export function lookupDelayInSnapshot(
  snapshot: LiveDelaySnapshot | null,
  tripId: string,
  stopSequence: number,
  realNowMs: number,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): number | null {
  if (!snapshot) {
    return null;
  }

  if (realNowMs - snapshot.timestampMs > maxAgeMs) {
    return null;
  }

  const entries = snapshot.byTripId.get(tripId);
  if (!entries || entries.length === 0) {
    return null;
  }

  // Najczęstszy przypadek w ZTM Poznań: 1 wpis na kurs.
  if (entries.length === 1) {
    const only = entries[0]!;
    return stopSequence >= only.stopSequence ? only.delayS : null;
  }

  // Dla wielu wpisów na kurs bierzemy ostatni wpis z `entry.stopSequence <= stopSequence`.
  let matched: number | null = null;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.stopSequence <= stopSequence) {
      matched = entry.delayS;
      break;
    }
  }
  return matched;
}

async function readResponseWithLimit(
  response: Response,
  maxBodyBytes: number,
): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
      throw new Error(
        `Przekroczono limit rozmiaru GTFS-RT (${declaredLength} > ${maxBodyBytes} B).`,
      );
    }
  }

  if (!response.body) {
    const arrBuf = await response.arrayBuffer();
    if (arrBuf.byteLength > maxBodyBytes) {
      throw new Error(
        `Przekroczono limit rozmiaru GTFS-RT (${arrBuf.byteLength} > ${maxBodyBytes} B).`,
      );
    }
    return new Uint8Array(arrBuf);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBodyBytes) {
          await reader.cancel();
          throw new Error(`Przekroczono limit rozmiaru GTFS-RT (> ${maxBodyBytes} B).`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export interface LiveDelayServiceOptions {
  url?: string;
  refreshIntervalMs?: number;
  maxAgeMs?: number;
  fetchTimeoutMs?: number;
  maxBodyBytes?: number;
  /** Zegar rzeczywisty (nie demo!) do sprawdzania wieku `header.timestamp`. */
  realClock?: Clock;
  fetchImpl?: typeof fetch;
  logger?: RtLogger;
}

export interface LiveDelayService extends RtDelayService {
  /** Jednorazowe odświeżenie (używane przez timer oraz testy). Nigdy nie rzuca wyjątku. */
  refreshOnce(): Promise<boolean>;
}

/**
 * Serwis trybu `live`: pobiera `trip_updates.pb` w tle co 30 s, dekoduje do mapy w pamięci
 * i udostępnia synchroniczne `getDelay(tripId, stopSequence)`.
 */
export function createLiveDelayService(options: LiveDelayServiceOptions = {}): LiveDelayService {
  const url = options.url ?? DEFAULT_GTFS_RT_URL;
  const refreshIntervalMs = options.refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const realClock = options.realClock ?? createSystemClock();
  const fetchImpl = options.fetchImpl ?? fetch;
  const logger = options.logger;

  let snapshot: LiveDelaySnapshot | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  let stopped = false;
  let activeController: AbortController | null = null;

  // Tłumienie logów: powtarzające się błędy nie zalewają logów serwera.
  let consecutiveFailures = 0;
  let lastErrorKey: string | null = null;

  const logFailure = (reason: string): void => {
    consecutiveFailures += 1;
    if (logger && (consecutiveFailures === 1 || reason !== lastErrorKey)) {
      logger.warn(
        { rtMode: 'live', consecutiveFailures, reason },
        'Nie udało się odświeżyć opóźnień GTFS-RT',
      );
    }
    lastErrorKey = reason;
  };

  const logRecovery = (): void => {
    if (consecutiveFailures > 0 && logger?.info) {
      logger.info(
        { rtMode: 'live', failedAttempts: consecutiveFailures },
        'Przywrócono pobieranie opóźnień GTFS-RT',
      );
    }
    consecutiveFailures = 0;
    lastErrorKey = null;
  };

  const refreshOnce = async (): Promise<boolean> => {
    if (inFlight || stopped) {
      return false;
    }

    inFlight = true;
    const controller = new AbortController();
    activeController = controller;
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, fetchTimeoutMs);
    timeoutId.unref?.();

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'application/x-protobuf, application/octet-stream',
        },
      });

      if (!response.ok) {
        logFailure(`HTTP ${response.status}`);
        return false;
      }

      const body = await readResponseWithLimit(response, maxBodyBytes);
      const feed = decodeTripUpdatesFeed(body);
      const nextSnapshot = buildLiveDelaySnapshot(feed);

      if (!nextSnapshot) {
        logFailure('Brak znacznika czasu header.timestamp w pliku GTFS-RT');
        return false;
      }

      if (!stopped) {
        snapshot = nextSnapshot;
        logRecovery();
      }
      return true;
    } catch (err: unknown) {
      if (!stopped) {
        const message =
          err instanceof Error
            ? err.name === 'AbortError'
              ? `Przekroczono limit czasu (${fetchTimeoutMs} ms)`
              : err.message
            : 'Nieznany błąd pobierania';
        logFailure(message);
      }
      return false;
    } finally {
      clearTimeout(timeoutId);
      if (activeController === controller) {
        activeController = null;
      }
      inFlight = false;
    }
  };

  const getDelay: GetTripStopDelay = (tripId, stopSequence) => {
    return lookupDelayInSnapshot(snapshot, tripId, stopSequence, realClock.now(), maxAgeMs);
  };

  const start = (): void => {
    if (timer !== null) {
      return;
    }
    stopped = false;
    void refreshOnce();
    timer = setInterval(() => {
      void refreshOnce();
    }, refreshIntervalMs);
    timer.unref?.();
  };

  const stop = (): void => {
    stopped = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    if (activeController !== null) {
      activeController.abort();
      activeController = null;
    }
  };

  return {
    mode: 'live',
    getDelay,
    start,
    stop,
    refreshOnce,
  };
}
