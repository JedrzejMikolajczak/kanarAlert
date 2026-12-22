/**
 * Jedyny plik w apps/admin, w którym wolno używać Date.now() oraz new Date().
 * Przesunięcie zegara jest liczone względem serverTime z GET /v1/config.
 * Wszystkie godziny prezentowane w panelu są formatowane w strefie Europe/Warsaw.
 */

export const WARSAW_TIME_ZONE = 'Europe/Warsaw';

const timeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: WARSAW_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const dateTimeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: WARSAW_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fullDateTimeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const dayKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export interface AdminClock {
  nowMs: () => number;
  isSynced: () => boolean;
  getOffsetMs: () => number;
  syncServerTime: (serverTimeIso: string) => boolean;
  reset: () => void;
}

export function createAdminClock(getLocalNowMs: () => number = () => Date.now()): AdminClock {
  let offsetMs = 0;
  let synced = false;

  return {
    nowMs: () => getLocalNowMs() + offsetMs,
    isSynced: () => synced,
    getOffsetMs: () => offsetMs,
    syncServerTime: (serverTimeIso: string) => {
      const serverMs = Date.parse(serverTimeIso);
      if (Number.isNaN(serverMs)) {
        return false;
      }
      offsetMs = serverMs - getLocalNowMs();
      synced = true;
      return true;
    },
    reset: () => {
      offsetMs = 0;
      synced = false;
    },
  };
}

export function formatWarsawTime(isoString: string): string {
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) {
    return '—';
  }
  return timeFormatter.format(new Date(ms));
}

export function formatWarsawCompact(isoString: string, referenceNowMs: number): string {
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) {
    return '—';
  }
  const targetDate = new Date(ms);
  const referenceDate = new Date(referenceNowMs);
  if (dayKeyFormatter.format(targetDate) === dayKeyFormatter.format(referenceDate)) {
    return timeFormatter.format(targetDate);
  }
  return dateTimeFormatter.format(targetDate);
}

export function formatWarsawFull(isoString: string): string {
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) {
    return '—';
  }
  return fullDateTimeFormatter.format(new Date(ms));
}

export function formatWarsawClockLabel(nowMs: number): string {
  return dateTimeFormatter.format(new Date(nowMs));
}

export function formatRemainingTime(expiresAtIso: string, nowMs: number): string {
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) {
    return '';
  }
  const diffMs = expiresMs - nowMs;
  if (diffMs <= 0) {
    return 'wygasło';
  }
  const diffMin = Math.ceil(diffMs / 60_000);
  if (diffMin <= 1) {
    return 'za < 1 min';
  }
  return `za ${diffMin} min`;
}

export const adminClock = createAdminClock();
