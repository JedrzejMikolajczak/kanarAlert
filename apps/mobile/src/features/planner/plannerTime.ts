import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';

export const WARSAW_TIME_ZONE = 'Europe/Warsaw';

const ONE_MINUTE_MS = 60_000;

export type WarsawDateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export type ResolvedCustomDeparture = {
  iso: string;
  day: 'today' | 'tomorrow';
  dayLabel: string;
  dateLabel: string;
  timeLabel: string;
};

const warsawPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function getWarsawParts(ms: number): WarsawDateTimeParts {
  const parts = warsawPartsFormatter.formatToParts(new Date(ms));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number.parseInt(part.value, 10);
    }
  }
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: (map.hour ?? 0) % 24,
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

export function parseIsoToMs(isoOrMs: string | number): number | null {
  if (typeof isoOrMs === 'number') {
    return Number.isFinite(isoOrMs) ? isoOrMs : null;
  }
  const parsed = Date.parse(isoOrMs);
  return Number.isNaN(parsed) ? null : parsed;
}

export function formatWarsawTimeHHMM(isoOrMs: string | number): string {
  const ms = parseIsoToMs(isoOrMs);
  if (ms === null) {
    return '--:--';
  }
  const parts = getWarsawParts(ms);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

export function formatWarsawDateShort(isoOrMs: string | number): string {
  const ms = parseIsoToMs(isoOrMs);
  if (ms === null) {
    return '';
  }
  const parts = getWarsawParts(ms);
  return `${pad2(parts.day)}.${pad2(parts.month)}`;
}

export function getWarsawDateKey(isoOrMs: string | number): string | null {
  const ms = parseIsoToMs(isoOrMs);
  if (ms === null) {
    return null;
  }
  const parts = getWarsawParts(ms);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * Zwraca różnicę w dniach kalendarzowych w strefie Europe/Warsaw między
 * dwoma znacznikami czasu (np. 0 = ten sam dzień, 1 = następny dzień po północy).
 */
export function getWarsawDayDiff(startIso: string, endIso: string): number {
  const startMs = parseIsoToMs(startIso);
  const endMs = parseIsoToMs(endIso);
  if (startMs === null || endMs === null) {
    return 0;
  }
  const start = getWarsawParts(startMs);
  const end = getWarsawParts(endMs);
  const startUtcMidnight = Date.UTC(start.year, start.month - 1, start.day);
  const endUtcMidnight = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endUtcMidnight - startUtcMidnight) / 86_400_000);
}

/**
 * Oblicza przesunięcie UTC (w minutach) dla strefy Europe/Warsaw w podanym momencie UTC.
 */
function getWarsawOffsetMinutesAtUtcMs(utcMs: number): number {
  const parts = getWarsawParts(utcMs);
  const asUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((asUtcMs - utcMs) / 60_000);
}

function formatOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `${sign}${pad2(hours)}:${pad2(minutes)}`;
}

/**
 * Zamienia lokalną datę i godzinę w strefie Europe/Warsaw na ISO 8601 z offsetem (+01:00 / +02:00).
 */
export function buildWarsawIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  // Dwuetapowe przybliżenie obsługuje poprawnie zmianę czasu (CET/CEST).
  const firstOffsetMin = getWarsawOffsetMinutesAtUtcMs(wallAsUtcMs);
  const refinedUtcMs = wallAsUtcMs - firstOffsetMin * 60_000;
  const finalOffsetMin = getWarsawOffsetMinutesAtUtcMs(refinedUtcMs);
  const offsetStr = formatOffset(finalOffsetMin);

  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00${offsetStr}`;
}

/**
 * Formatuje znacznik czasu UTC (ms) jako ISO 8601 w strefie Europe/Warsaw z offsetem i sekundami.
 */
export function formatWarsawIsoFromMs(ms: number): string {
  const parts = getWarsawParts(ms);
  const offsetStr = formatOffset(getWarsawOffsetMinutesAtUtcMs(ms));
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}${offsetStr}`;
}

/**
 * Zwraca różnicę w minutach między dwoma znacznikami czasu liczoną z wyświetlanych minut
 * (`Math.floor(ms / 60_000)`), dzięki czemu odejmowanie widocznych na ekranie godzin HH:MM
 * zawsze się zgadza (także przy sekundach :29/:30/:59 i przejściu przez północ).
 */
export function computeDisplayedMinuteDiff(
  laterIsoOrMs: string | number,
  earlierIsoOrMs: string | number,
): number | null {
  const laterMs = parseIsoToMs(laterIsoOrMs);
  const earlierMs = parseIsoToMs(earlierIsoOrMs);
  if (laterMs === null || earlierMs === null) {
    return null;
  }
  return Math.floor(laterMs / ONE_MINUTE_MS) - Math.floor(earlierMs / ONE_MINUTE_MS);
}

/**
 * Wyznacza czas trwania (w sekundach, wielokrotność 60 s) spójny z wyświetlanymi
 * godzinami HH:MM odjazdu i przyjazdu.
 */
export function computeDisplayedDurationS(
  departIsoOrMs: string | number,
  arriveIsoOrMs: string | number,
): number | null {
  const diffMin = computeDisplayedMinuteDiff(arriveIsoOrMs, departIsoOrMs);
  if (diffMin === null || diffMin < 0) {
    return null;
  }
  return diffMin * 60;
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  daysToAdd: number,
): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(year, month - 1, day + daysToAdd));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

/**
 * Wyznacza dokładną datę i ISO odjazdu dla wybranej godziny HH:MM w strefie Europe/Warsaw,
 * względem czasu aplikacji (`nowMs` z `appClock`).
 * Jeśli wybrana godzina dzisiaj już minęła, planuje ją na jutro.
 */
export function resolveCustomDeparture(
  nowMs: number,
  hour: number,
  minute: number,
): ResolvedCustomDeparture {
  const nowParts = getWarsawParts(nowMs);
  const nowMinutes = nowParts.hour * 60 + nowParts.minute;
  const chosenMinutes = hour * 60 + minute;

  const isTomorrow = chosenMinutes < nowMinutes;
  const targetDate = isTomorrow
    ? addCalendarDays(nowParts.year, nowParts.month, nowParts.day, 1)
    : { year: nowParts.year, month: nowParts.month, day: nowParts.day };

  const iso = buildWarsawIso(targetDate.year, targetDate.month, targetDate.day, hour, minute);
  const dateLabel = `${pad2(targetDate.day)}.${pad2(targetDate.month)}`;
  const timeLabel = `${pad2(hour)}:${pad2(minute)}`;
  const day = isTomorrow ? 'tomorrow' : 'today';
  const dayLabel = isTomorrow
    ? MOBILE_TEXTS.planner.departTomorrow
    : MOBILE_TEXTS.planner.departToday;

  return {
    iso,
    day,
    dayLabel,
    dateLabel,
    timeLabel,
  };
}

/**
 * Tworzy obiekt Date dla natywnego DateTimePicker tak, aby wyświetlał
 * podaną godzinę i minutę niezależnie od strefy czasowej telefonu.
 */
export function warsawTimeToPickerDate(nowMs: number, hour: number, minute: number): Date {
  const nowParts = getWarsawParts(nowMs);
  return new Date(nowParts.year, nowParts.month - 1, nowParts.day, hour, minute, 0, 0);
}

/**
 * Sprawdza, czy podany znacznik czasu (HH:MM) minął względem `nowMs` z `appClock`.
 * Porównanie odbywa się w dokładności do minuty, spójnie z wyświetlanym HH:MM:
 * dla 15:39 o 15:39:59 nadal zwraca `false`, a od 15:40:00 zwraca `true`.
 * Działa poprawnie również przy przejściu przez północ (porównuje znaczniki epoch).
 */
export function isDepartureTimePassed(departAtIso: string, nowMs: number): boolean {
  const departMs = parseIsoToMs(departAtIso);
  if (departMs === null || !Number.isFinite(nowMs)) {
    return false;
  }
  return Math.floor(nowMs / ONE_MINUTE_MS) > Math.floor(departMs / ONE_MINUTE_MS);
}

/**
 * Zwraca czas odjazdu pierwszego odcinka przejazdu (`kind === 'ride'`) w połączeniu
 * lub `null`, gdy trasa jest wyłącznie piesza (nie ma pojazdu, który może odjechać).
 */
export function getFirstRideDepartAt(journey: Pick<Journey, 'legs'>): string | null {
  const firstRide = journey.legs.find((leg) => leg.kind === 'ride');
  return firstRide ? firstRide.departAt : null;
}

/**
 * Sprawdza, czy pierwszy pojazd połączenia już odjechał według `appClock`.
 * - Dla trasy z dojściem pieszym decyduje odjazd pierwszego przejazdu (`ride`), nie godzina wyjścia z domu.
 * - Trasa wyłącznie piesza nigdy nie jest „odjechana”.
 */
export function isJourneyDeparted(journey: Pick<Journey, 'legs'>, nowMs: number): boolean {
  const firstRideDepartAt = getFirstRideDepartAt(journey);
  if (firstRideDepartAt === null) {
    return false;
  }
  return isDepartureTimePassed(firstRideDepartAt, nowMs);
}
