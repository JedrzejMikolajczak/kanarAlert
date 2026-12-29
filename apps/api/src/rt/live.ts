import { createSystemClock, type Clock } from '../clock';
import { DEFAULT_GTFS_RT_URL } from '../config';
import { decodeTripUpdatesFeed, type DecodedTripUpdatesFeed } from './protobuf';
import {
  CANCELED_RT_STATE,
  EMPTY_RT_SNAPSHOT,
  PASSED_RT_STATE,
  SCHEDULED_RT_STATE,
  SKIPPED_RT_STATE,
  type GetTripStopDelay,
  type RtDelayService,
  type RtLogger,
  type RtSnapshot,
  type TripStopRtState,
} from './types';

export const DEFAULT_REFRESH_INTERVAL_MS = 30_000;
export const DEFAULT_MAX_AGE_MS = 3 * 60 * 1000; // 3 min
export const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB

export interface NormalizedStopDelayEntry {
  stopSequence: number;
  delayS: number | null;
  skipped: boolean;
}

export interface LiveTripUpdate {
  canceled: boolean;
  /**
   * Najmniejsze `stop_sequence` z przewidywanym opóźnieniem dla kursu.
   * Przystanki z `stopSequence < minReportedStopSequence` pojazd już minął.
   */
  minReportedStopSequence: number | null;
  entries: NormalizedStopDelayEntry[];
}

export interface LiveDelaySnapshot {
  timestampMs: number;
  byTripId: Map<string, LiveTripUpdate>;
}

/**
 * Normalizuje opóźnienie z GTFS-RT zgodnie z pułapkami z sekcji 5:
 * - pułapka 4: pojazd na pętli (pierwszy przystanek kursu — domyślnie `stop_sequence = 0`,
 *   a w `computeTripRtSchedule` każdy pierwszy przystanek kursu niezależnie od numeru `stop_sequence`)
 *   z ujemnym opóźnieniem to `0`,
 * - zwykłe ujemne opóźnienie w trasie (na dalszym przystanku) zostaje bez zmian.
 */
export function normalizeLiveDelay(
  stopSequence: number,
  delayS: number,
  firstStopSequence: number = 0,
): number {
  if (stopSequence <= firstStopSequence && delayS < 0) {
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

  const byTripId = new Map<string, LiveTripUpdate>();

  for (const tripUpdate of feed.tripUpdates) {
    let target = byTripId.get(tripUpdate.tripId);
    if (!target) {
      target = {
        canceled: false,
        minReportedStopSequence: null,
        entries: [],
      };
      byTripId.set(tripUpdate.tripId, target);
    }

    if (tripUpdate.canceled) {
      target.canceled = true;
      continue;
    }

    for (const stu of tripUpdate.stopTimeUpdates) {
      if (stu.skipped) {
        target.entries.push({
          stopSequence: stu.stopSequence,
          delayS: null,
          skipped: true,
        });
      } else if (stu.delayS !== null) {
        target.entries.push({
          stopSequence: stu.stopSequence,
          delayS: normalizeLiveDelay(stu.stopSequence, stu.delayS),
          skipped: false,
        });
      }
    }
  }

  // Sortujemy wpisy rosnąco po `stopSequence` (deduplikując powtórzone stopSequence — wygrywa późniejszy wpis).
  for (const [tripId, update] of byTripId) {
    if (update.canceled) {
      update.entries = [];
      update.minReportedStopSequence = null;
      continue;
    }

    if (update.entries.length === 0) {
      byTripId.delete(tripId);
      continue;
    }

    if (update.entries.length > 1) {
      update.entries.sort((a, b) => a.stopSequence - b.stopSequence);
      const deduped: NormalizedStopDelayEntry[] = [];
      for (const entry of update.entries) {
        const last = deduped[deduped.length - 1];
        if (last && last.stopSequence === entry.stopSequence) {
          last.delayS = entry.delayS;
          last.skipped = entry.skipped;
        } else {
          deduped.push(entry);
        }
      }
      update.entries = deduped;
    }

    let minDelaySeq: number | null = null;
    for (const entry of update.entries) {
      if (!entry.skipped && entry.delayS !== null) {
        minDelaySeq = entry.stopSequence;
        break;
      }
    }
    update.minReportedStopSequence = minDelaySeq;
  }

  return {
    timestampMs: feed.timestampS * 1000,
    byTripId,
  };
}

function lookupTripStopStateInLiveUpdate(
  update: LiveTripUpdate,
  stopSequence: number,
): TripStopRtState {
  if (update.canceled) {
    return CANCELED_RT_STATE;
  }

  const entries = update.entries;
  if (entries.length === 0) {
    return SCHEDULED_RT_STATE;
  }

  // Najczęstszy przypadek w ZTM Poznań: 1 wpis na kurs.
  if (entries.length === 1) {
    const only = entries[0]!;
    if (only.skipped) {
      return stopSequence === only.stopSequence ? SKIPPED_RT_STATE : SCHEDULED_RT_STATE;
    }
    if (stopSequence < only.stopSequence) {
      return PASSED_RT_STATE;
    }
    return only.delayS !== null
      ? { status: 'realtime', delayS: only.delayS, sourceStopSequence: only.stopSequence }
      : SCHEDULED_RT_STATE;
  }

  // Najpierw sprawdź dokładny wpis SKIPPED dla tego przystanku.
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.stopSequence === stopSequence && entry.skipped) {
      return SKIPPED_RT_STATE;
    }
    if (entry.stopSequence > stopSequence) {
      break;
    }
  }

  if (update.minReportedStopSequence !== null && stopSequence < update.minReportedStopSequence) {
    return PASSED_RT_STATE;
  }

  // Ostatni niepominięty wpis z `entry.stopSequence <= stopSequence`.
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.stopSequence <= stopSequence && !entry.skipped && entry.delayS !== null) {
      return { status: 'realtime', delayS: entry.delayS, sourceStopSequence: entry.stopSequence };
    }
  }

  return SCHEDULED_RT_STATE;
}

/**
 * Odczytuje pełny stan RT dla `(tripId, stopSequence)` ze snapshotu w pamięci.
 */
export function lookupTripStopStateInSnapshot(
  snapshot: LiveDelaySnapshot | null,
  tripId: string,
  stopSequence: number,
  realNowMs: number,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): TripStopRtState {
  if (!snapshot) {
    return SCHEDULED_RT_STATE;
  }

  if (realNowMs - snapshot.timestampMs > maxAgeMs) {
    return SCHEDULED_RT_STATE;
  }

  const update = snapshot.byTripId.get(tripId);
  if (!update) {
    return SCHEDULED_RT_STATE;
  }

  return lookupTripStopStateInLiveUpdate(update, stopSequence);
}

/**
 * Odczytuje liczbowe opóźnienie dla `(tripId, stopSequence)` ze snapshotu w pamięci.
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
  const state = lookupTripStopStateInSnapshot(snapshot, tripId, stopSequence, realNowMs, maxAgeMs);
  return state.status === 'realtime' ? state.delayS : null;
}

/**
 * Tworzy niemutowalny `RtSnapshot` z `LiveDelaySnapshot` (już po zweryfikowaniu świeżości).
 */
export function createRtSnapshotFromLiveSnapshot(
  snapshot: LiveDelaySnapshot,
  version: string,
): RtSnapshot {
  const hasData = snapshot.byTripId.size > 0;
  return {
    version,
    hasData,
    hasTripUpdate(tripId: string): boolean {
      return snapshot.byTripId.has(tripId);
    },
    getTripStopState(tripId: string, stopSequence: number): TripStopRtState {
      const update = snapshot.byTripId.get(tripId);
      if (!update) {
        return SCHEDULED_RT_STATE;
      }
      return lookupTripStopStateInLiveUpdate(update, stopSequence);
    },
    getDelay(tripId: string, stopSequence: number): number | null {
      const update = snapshot.byTripId.get(tripId);
      if (!update) {
        return null;
      }
      const state = lookupTripStopStateInLiveUpdate(update, stopSequence);
      return state.status === 'realtime' ? state.delayS : null;
    },
    getTripIds(): Iterable<string> {
      return snapshot.byTripId.keys();
    },
  };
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
 * i udostępnia synchroniczne `getDelay` oraz spójne snapshoty `getSnapshot()`.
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
  let rtSnapshot: RtSnapshot = EMPTY_RT_SNAPSHOT;
  let snapshotSeq = 0;
  const listeners = new Set<() => void>();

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
        { event: 'rt_live_fetch_failed', rtMode: 'live', consecutiveFailures, reason },
        'Nie udało się odświeżyć opóźnień GTFS-RT',
      );
    }
    lastErrorKey = reason;
  };

  const logRecovery = (): void => {
    if (consecutiveFailures > 0 && logger?.info) {
      logger.info(
        { event: 'rt_live_fetch_recovered', rtMode: 'live', failedAttempts: consecutiveFailures },
        'Przywrócono pobieranie opóźnień GTFS-RT',
      );
    }
    consecutiveFailures = 0;
    lastErrorKey = null;
  };

  const notifyListeners = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Błąd odbiorcy powiadomienia nie może przerwać pętli odświeżania GTFS-RT.
      }
    }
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
        snapshotSeq += 1;
        snapshot = nextSnapshot;
        rtSnapshot = createRtSnapshotFromLiveSnapshot(
          nextSnapshot,
          `live:${snapshotSeq}:${nextSnapshot.timestampMs}`,
        );
        logRecovery();
        notifyListeners();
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

  const getSnapshot = (): RtSnapshot => {
    if (!snapshot) {
      return EMPTY_RT_SNAPSHOT;
    }
    if (realClock.now() - snapshot.timestampMs > maxAgeMs) {
      return EMPTY_RT_SNAPSHOT;
    }
    return rtSnapshot;
  };

  const getDelay: GetTripStopDelay = (tripId, stopSequence) => {
    return lookupDelayInSnapshot(snapshot, tripId, stopSequence, realClock.now(), maxAgeMs);
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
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
    getSnapshot,
    subscribe,
    start,
    stop,
    refreshOnce,
  };
}
