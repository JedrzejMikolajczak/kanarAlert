import { haversine, MOBILE_TEXTS, type Departure, type LatLon } from '@kanaralert/shared';

export const DEPARTURES_POLL_INTERVAL_MS = 15_000;
export const DEPARTURES_TICK_INTERVAL_MS = 10_000;
export const DEPARTURES_FETCH_LIMIT = 20;
export const NEARBY_MOVE_THRESHOLD_M = 50;
export const WARSAW_TIME_ZONE = 'Europe/Warsaw';

const DEPARTED_GRACE_MS = 60_000;
const ONE_MINUTE_MS = 60_000;
const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;

export type DepartureDataSource = 'schedule' | 'live' | 'demo';

export type DepartureCountdown =
  | { readonly kind: 'departed' }
  | { readonly kind: 'now'; readonly label: string; readonly isRelative: true }
  | {
      readonly kind: 'minutes';
      readonly minutes: number;
      readonly label: string;
      readonly isRelative: true;
    }
  | {
      readonly kind: 'time';
      readonly label: string;
      readonly isRelative: false;
      readonly isTomorrow: boolean;
    };

export type KeyedDeparture = {
  readonly key: string;
  readonly departure: Departure;
};

export type PollingConditionInput = {
  readonly hasSelectedStop: boolean;
  readonly isScreenFocused: boolean;
  readonly isAppActive: boolean;
};

const warsawTimeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: WARSAW_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const warsawDatePartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

type CalendarDateParts = {
  year: number;
  month: number;
  day: number;
};

function getWarsawDateParts(ms: number): CalendarDateParts {
  const parts = warsawDatePartsFormatter.formatToParts(new Date(ms));
  let year = 0;
  let month = 0;
  let day = 0;
  for (const part of parts) {
    if (part.type === 'year') {
      year = Number.parseInt(part.value, 10);
    } else if (part.type === 'month') {
      month = Number.parseInt(part.value, 10);
    } else if (part.type === 'day') {
      day = Number.parseInt(part.value, 10);
    }
  }
  return { year, month, day };
}

function getWarsawDayDifference(nowMs: number, targetMs: number): number {
  const nowParts = getWarsawDateParts(nowMs);
  const targetParts = getWarsawDateParts(targetMs);
  const nowDayUtc = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day);
  const targetDayUtc = Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day);
  return Math.round((targetDayUtc - nowDayUtc) / ONE_DAY_MS);
}

/**
 * Formatuje godzinę w strefie Europe/Warsaw (HH:MM), niezależnie od strefy urządzenia.
 */
export function formatTimeWarsaw(isoOrMs: string | number): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (Number.isNaN(ms)) {
    return '--:--';
  }
  const formatted = warsawTimeFormatter.format(new Date(ms));
  // Niektóre środowiska ICU zwracają "24:xx" o północy mimo hourCycle: h23.
  return formatted.startsWith('24:') ? `00:${formatted.slice(3)}` : formatted;
}

/**
 * Uczciwe rozróżnienie źródła danych odjazdu (zgodnie z T13/T16):
 * - realtime=false → 'schedule' („rozkład”)
 * - realtime=true i demoMode=true → 'demo' („demo”)
 * - realtime=true i demoMode=false → 'live' („na żywo”)
 */
export function resolveDepartureDataSource(
  realtime: boolean,
  demoMode: boolean,
): DepartureDataSource {
  if (!realtime) {
    return 'schedule';
  }
  return demoMode ? 'demo' : 'live';
}

export function getDepartureDataSourceLabel(source: DepartureDataSource): string {
  switch (source) {
    case 'live':
      return MOBILE_TEXTS.departures.sourceLive;
    case 'demo':
      return MOBILE_TEXTS.departures.sourceDemo;
    case 'schedule':
      return MOBILE_TEXTS.departures.sourceSchedule;
  }
}

export function getDepartureDataSourceLongLabel(source: DepartureDataSource): string {
  switch (source) {
    case 'live':
      return MOBILE_TEXTS.departures.sourceLiveLong;
    case 'demo':
      return MOBILE_TEXTS.departures.sourceDemoLong;
    case 'schedule':
      return MOBILE_TEXTS.departures.sourceScheduleLong;
  }
}

/**
 * Wyznacza etykietę czasu do odjazdu na podstawie `expectedAt` i `nowMs` (z `appClock`).
 * - kurs sprzed ponad 1 minuty znika (`kind: 'departed'`),
 * - kurs odjeżdżający teraz (-60 s .. +59 s) pokazuje „teraz” (nigdy „za -1 min”),
 * - 1..59 min pokazuje „za X min”,
 * - >= 60 min pokazuje godzinę w Europe/Warsaw, a dla kolejnego dnia „jutro HH:MM”.
 */
export function formatDepartureCountdown(expectedAtIso: string, nowMs: number): DepartureCountdown {
  const expectedMs = Date.parse(expectedAtIso);
  if (Number.isNaN(expectedMs)) {
    return { kind: 'departed' };
  }

  const diffMs = expectedMs - nowMs;

  if (diffMs < -DEPARTED_GRACE_MS) {
    return { kind: 'departed' };
  }

  if (diffMs < ONE_MINUTE_MS) {
    return {
      kind: 'now',
      label: MOBILE_TEXTS.departures.now,
      isRelative: true,
    };
  }

  if (diffMs < ONE_HOUR_MS) {
    const minutes = Math.floor(diffMs / ONE_MINUTE_MS);
    return {
      kind: 'minutes',
      minutes,
      label: `za ${minutes} min`,
      isRelative: true,
    };
  }

  const timeLabel = formatTimeWarsaw(expectedMs);
  const dayDiff = getWarsawDayDifference(nowMs, expectedMs);

  if (dayDiff === 1) {
    return {
      kind: 'time',
      label: `${MOBILE_TEXTS.departures.tomorrow} ${timeLabel}`,
      isRelative: false,
      isTomorrow: true,
    };
  }

  if (dayDiff > 1) {
    const parts = getWarsawDateParts(expectedMs);
    const dd = String(parts.day).padStart(2, '0');
    const mm = String(parts.month).padStart(2, '0');
    return {
      kind: 'time',
      label: `${dd}.${mm} ${timeLabel}`,
      isRelative: false,
      isTomorrow: false,
    };
  }

  return {
    kind: 'time',
    label: timeLabel,
    isRelative: false,
    isTomorrow: false,
  };
}

/**
 * Formatuje opóźnienie w minutach (np. „+4 min”, „-2 min”) lub zwraca null,
 * gdy brak danych albo pojazd jedzie o czasie (0 min).
 */
export function formatDelayMinutes(delayS: number | null): string | null {
  if (delayS === null) {
    return null;
  }
  const delayMin = Math.round(delayS / 60);
  if (delayMin === 0) {
    return null;
  }
  return delayMin > 0 ? `+${delayMin} min` : `${delayMin} min`;
}

/**
 * Nadaje unikalne i stabilne klucze wierszom tablicy odjazdów, nawet jeśli
 * ta sama linia, kierunek i godzina wystąpią wielokrotnie.
 */
export function assignDepartureKeys(departures: readonly Departure[]): KeyedDeparture[] {
  const counts = new Map<string, number>();
  return departures.map((departure) => {
    const baseKey = `${departure.line}|${departure.mode}|${departure.headsign}|${departure.scheduledAt}|${departure.expectedAt}`;
    const occurrence = counts.get(baseKey) ?? 0;
    counts.set(baseKey, occurrence + 1);
    return {
      key: `${baseKey}#${occurrence}`,
      departure,
    };
  });
}

/**
 * Odświeżanie tablicy co 15 s jest aktywne wyłącznie, gdy wybrano przystanek,
 * zakładka Odjazdy jest widoczna oraz aplikacja znajduje się na pierwszym planie.
 */
export function shouldPollDepartures(input: PollingConditionInput): boolean {
  return input.hasSelectedStop && input.isScreenFocused && input.isAppActive;
}

/**
 * Stabilizuje współrzędne GPS dla zapytań o najbliższe przystanki, aby drobny
 * szum GPS nie powodował ciągłych zapytań do POST /v1/stops/nearby.
 */
export function shouldUpdateNearbyCoords(
  previous: LatLon | null,
  next: LatLon | null,
  thresholdM: number = NEARBY_MOVE_THRESHOLD_M,
): boolean {
  if (next === null) {
    return previous !== null;
  }
  if (previous === null) {
    return true;
  }
  return haversine(previous, next) >= thresholdM;
}

/**
 * Buduje jedno pełne zdanie po polsku dla czytnika ekranu (VoiceOver / TalkBack).
 */
export function buildDepartureAccessibilityLabel(params: {
  departure: Departure;
  countdown: Exclude<DepartureCountdown, { kind: 'departed' }>;
  expectedTimeHHMM: string;
  scheduledTimeHHMM: string;
  delayLabel: string | null;
  source: DepartureDataSource;
}): string {
  const { departure, countdown, expectedTimeHHMM, scheduledTimeHHMM, delayLabel, source } = params;
  const modeLabel =
    departure.mode === 'tram' ? MOBILE_TEXTS.departures.modeTram : MOBILE_TEXTS.departures.modeBus;

  const parts: string[] = [
    `${modeLabel} linia ${departure.line}`,
    `kierunek ${departure.headsign}`,
    `odjazd ${countdown.label}`,
  ];

  if (countdown.isRelative) {
    parts.push(`godzina ${expectedTimeHHMM}`);
  }

  if (delayLabel !== null) {
    const prefix = delayLabel.startsWith('-')
      ? MOBILE_TEXTS.departures.earlyPrefix
      : MOBILE_TEXTS.departures.delayPrefix;
    parts.push(`${MOBILE_TEXTS.departures.scheduledPrefix.toLowerCase()} ${scheduledTimeHHMM}`);
    parts.push(`${prefix} ${delayLabel}`);
  }

  parts.push(getDepartureDataSourceLongLabel(source));

  return `${parts.join(', ')}.`;
}
