import type { Clock } from '../apps/api/src/clock';
import {
  formatLiveMatchMessage,
  formatLiveMatchWarning,
  formatScheduleExpiredWarning,
  isScheduleExpired,
  type LiveTripMatchStats,
} from '../apps/api/src/rt/matchStats';

export type ApiLiveLogEvent =
  | {
      readonly type: 'rt_live_match';
      readonly stats: LiveTripMatchStats;
    }
  | {
      readonly type: 'rt_live_fetch_failed';
      readonly reason: string;
    }
  | {
      readonly type: 'rt_live_fetch_recovered';
    }
  | {
      readonly type: 'gtfs_schedule_expired';
      readonly validTo: string;
    };

/**
 * Parsuje pojedynczą linię JSON z logu Fastify i rozpoznaje zdarzenia trybu live.
 * Nigdy nie rzuca wyjątku dla linii spoza JSON.
 */
export function parseApiLiveLogEvent(line: string): ApiLiveLogEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const event = record.event;

  if (event === 'rt_live_match') {
    const matched = record.matched;
    const total = record.total;
    const percent = record.percent;
    const lowMatchWarning = record.lowMatchWarning;
    if (
      typeof matched === 'number' &&
      typeof total === 'number' &&
      typeof percent === 'number' &&
      typeof lowMatchWarning === 'boolean'
    ) {
      return {
        type: 'rt_live_match',
        stats: {
          matched,
          total,
          ratio: total > 0 ? matched / total : 1,
          percent,
          lowMatchWarning,
        },
      };
    }
  }

  if (event === 'rt_live_fetch_failed') {
    const reason = typeof record.reason === 'string' ? record.reason : 'nieznany błąd';
    return { type: 'rt_live_fetch_failed', reason };
  }

  if (event === 'rt_live_fetch_recovered') {
    return { type: 'rt_live_fetch_recovered' };
  }

  if (event === 'gtfs_schedule_expired' && typeof record.validTo === 'string') {
    return { type: 'gtfs_schedule_expired', validTo: record.validTo };
  }

  return null;
}

/**
 * Buforuje strumień tekstu po fragmentach i wywołuje `onLine` dla każdej pełnej linii.
 */
export function createLineStreamParser(onLine: (line: string) => void): {
  push: (chunk: Buffer | string) => void;
  flush: () => void;
} {
  let buffer = '';
  return {
    push(chunk) {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
        buffer = buffer.slice(newlineIndex + 1);
        if (line.length > 0) {
          onLine(line);
        }
        newlineIndex = buffer.indexOf('\n');
      }
    },
    flush() {
      const remaining = buffer.replace(/\r$/, '');
      buffer = '';
      if (remaining.length > 0) {
        onLine(remaining);
      }
    },
  };
}

export interface ScheduleValidityWatcher {
  checkNow: () => boolean;
  stop: () => void;
}

/**
 * Okresowo sprawdza, czy rozkład GTFS stracił ważność względem daty w Warszawie.
 * Gdy data przekroczy `validToIso`, wywołuje `onExpired` dokładnie raz, bez zatrzymywania serwera.
 */
export function createScheduleValidityWatcher(options: {
  readonly validToIso: string;
  readonly clock: Clock;
  readonly onExpired: (warningMessage: string) => void;
  readonly intervalMs?: number;
}): ScheduleValidityWatcher {
  let notified = false;

  const checkNow = (): boolean => {
    if (notified) {
      return true;
    }
    if (isScheduleExpired(options.validToIso, options.clock.now())) {
      notified = true;
      options.onExpired(formatScheduleExpiredWarning(options.validToIso));
      return true;
    }
    return false;
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  if (options.intervalMs !== undefined && options.intervalMs > 0) {
    timer = setInterval(() => {
      checkNow();
    }, options.intervalMs);
    timer.unref?.();
  }

  return {
    checkNow,
    stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

export { formatLiveMatchMessage, formatLiveMatchWarning, formatScheduleExpiredWarning };
