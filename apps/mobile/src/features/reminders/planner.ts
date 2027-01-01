import type { Journey, RideLeg } from '@kanaralert/shared';
import {
  formatReminderDelayMinutes,
  formatReminderSourceWithTime,
  formatReminderStatusAndSource,
  getReminderSourceShortLabel,
  REMINDER_TEXTS,
} from './texts';
import {
  REMINDER_ID_PREFIX,
  type JourneyCountdownState,
  type JourneyDepartureTiming,
  type PlannedReminder,
  type ReminderCalculationInput,
  type ReminderKind,
  type ReminderSlot,
  type ReminderSourceMode,
  type ReminderWalkSource,
} from './types';

export const WARSAW_TIME_ZONE = 'Europe/Warsaw';

const ONE_MINUTE_MS = 60_000;
const ONE_DAY_MS = 86_400_000;

/** Zapas bezpieczeństwa wliczony w chwilę wyjścia (2 min przed wymaganym startem dojścia). */
export const LEAVE_BUFFER_S = 2 * 60;
/** Przypomnienie 5 min przed chwilą wyjścia. */
export const BEFORE_LEAVE_OFFSET_S = 5 * 60;
/** Przypomnienie 2 min przed przewidywanym odjazdem pierwszego pojazdu. */
export const BEFORE_DEPARTURE_OFFSET_S = 2 * 60;
/** Próg łączenia bliskich przypomnień (90 s — 0 lub 1 min odstępu łączy się, >= 2 min pozostaje osobne). */
export const REMINDER_MERGE_WINDOW_S = 90;

const LEAVE_BUFFER_MS = LEAVE_BUFFER_S * 1_000;
const BEFORE_LEAVE_OFFSET_MS = BEFORE_LEAVE_OFFSET_S * 1_000;
const BEFORE_DEPARTURE_OFFSET_MS = BEFORE_DEPARTURE_OFFSET_S * 1_000;
const REMINDER_MERGE_WINDOW_MS = REMINDER_MERGE_WINDOW_S * 1_000;

const warsawPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: WARSAW_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

type WarsawParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function getWarsawParts(ms: number): WarsawParts {
  const parts = warsawPartsFormatter.formatToParts(new Date(ms));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === 'year') {
      year = Number.parseInt(part.value, 10);
    } else if (part.type === 'month') {
      month = Number.parseInt(part.value, 10);
    } else if (part.type === 'day') {
      day = Number.parseInt(part.value, 10);
    } else if (part.type === 'hour') {
      hour = Number.parseInt(part.value, 10) % 24;
    } else if (part.type === 'minute') {
      minute = Number.parseInt(part.value, 10);
    }
  }
  return { year, month, day, hour, minute };
}

export function formatReminderTimeHHMM(ms: number): string {
  if (!Number.isFinite(ms)) {
    return '--:--';
  }
  const parts = getWarsawParts(ms);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function getWarsawDayDiffMs(startMs: number, endMs: number): number {
  const start = getWarsawParts(startMs);
  const end = getWarsawParts(endMs);
  const startUtcMidnight = Date.UTC(start.year, start.month - 1, start.day);
  const endUtcMidnight = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endUtcMidnight - startUtcMidnight) / ONE_DAY_MS);
}

/**
 * Zwraca numer minuty epoch spójny z wyświetlanym HH:MM (jak w plannerTime.ts).
 * Strefa Europe/Warsaw ma przesunięcie będące całkowitą liczbą godzin (+01:00 / +02:00),
 * więc `Math.floor(ms / 60_000)` dokładnie odpowiada wyświetlanemu HH:MM i działa przez północ.
 */
export function toDisplayedMinute(ms: number): number {
  return Math.floor(ms / ONE_MINUTE_MS);
}

export function toReminderIdentifier(slot: ReminderSlot): string {
  return `${REMINDER_ID_PREFIX}${slot}`;
}

export function isOwnReminderIdentifier(identifier: string): boolean {
  return identifier.startsWith(REMINDER_ID_PREFIX);
}

function parseIsoMs(iso: string): number | null {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveReminderSource(realtime: boolean, demoMode: boolean): ReminderSourceMode {
  if (!realtime) {
    return 'schedule';
  }
  return demoMode ? 'demo' : 'live';
}

function findFirstRideWithInitialWalk(journey: Pick<Journey, 'legs'>): {
  firstRide: RideLeg;
  initialWalkDurationS: number | null;
} | null {
  let firstRideIndex = -1;
  for (let i = 0; i < journey.legs.length; i += 1) {
    if (journey.legs[i]?.kind === 'ride') {
      firstRideIndex = i;
      break;
    }
  }

  if (firstRideIndex === -1) {
    return null;
  }

  const firstRide = journey.legs[firstRideIndex];
  if (!firstRide || firstRide.kind !== 'ride') {
    return null;
  }

  if (firstRideIndex === 0) {
    return { firstRide, initialWalkDurationS: null };
  }

  // Sumujemy odcinki piesze występujące przed pierwszym przejazdem (dojście z punktu startowego).
  let totalWalkMs = 0;
  let foundWalkLeg = false;
  for (let i = 0; i < firstRideIndex; i += 1) {
    const leg = journey.legs[i];
    if (leg && leg.kind === 'walk') {
      foundWalkLeg = true;
      const startMs = parseIsoMs(leg.departAt);
      const endMs = parseIsoMs(leg.arriveAt);
      if (startMs !== null && endMs !== null && endMs > startMs) {
        totalWalkMs += endMs - startMs;
      }
    }
  }

  return {
    firstRide,
    initialWalkDurationS: foundWalkLeg ? Math.max(0, Math.round(totalWalkMs / 1_000)) : null,
  };
}

/**
 * Wspólne wyliczenie czasu wyjścia, odjazdu, opóźnienia i pochodzenia danych
 * używane zarówno przez przypomnienia, jak i pasek aktywnej podróży (T39).
 * Zwraca `null` dla trasy wyłącznie pieszej (brak pojazdu).
 */
export function computeJourneyDepartureTiming(
  input: ReminderCalculationInput,
): JourneyDepartureTiming | null {
  if (!Number.isFinite(input.nowMs)) {
    return null;
  }

  const found = findFirstRideWithInitialWalk(input.journey);
  if (!found) {
    return null;
  }

  const { firstRide, initialWalkDurationS } = found;
  const rawDepartAtMs = parseIsoMs(firstRide.departAt);
  const rawScheduledDepartAtMs = parseIsoMs(firstRide.scheduledDepartAt);
  if (rawDepartAtMs === null || rawScheduledDepartAtMs === null) {
    return null;
  }

  let walkDurationS = 0;
  let walkSource: ReminderWalkSource = 'none';
  if (initialWalkDurationS !== null) {
    walkDurationS = initialWalkDurationS;
    walkSource = 'journey';
  } else if (
    typeof input.externalWalkDurationS === 'number' &&
    Number.isFinite(input.externalWalkDurationS) &&
    input.externalWalkDurationS > 0
  ) {
    walkDurationS = Math.round(input.externalWalkDurationS);
    walkSource = 'external';
  }

  const departMinute = toDisplayedMinute(rawDepartAtMs);
  const departAtMs = departMinute * ONE_MINUTE_MS;
  const scheduledDepartMinute = toDisplayedMinute(rawScheduledDepartAtMs);
  const scheduledDepartAtMs = scheduledDepartMinute * ONE_MINUTE_MS;

  // Chwila wyjścia = przewidywany odjazd - dojście - zapas 2 min, wyrównana w dół do pełnej minuty HH:MM,
  // żeby wyświetlana godzina wyjścia nigdy nie spóźniała pasażera o ułamek minuty.
  const rawLeaveAtMs = departAtMs - walkDurationS * 1_000 - LEAVE_BUFFER_MS;
  const leaveMinute = toDisplayedMinute(rawLeaveAtMs);
  const leaveAtMs = leaveMinute * ONE_MINUTE_MS;

  const nowMinute = toDisplayedMinute(input.nowMs);
  const minutesToLeave = leaveMinute - nowMinute;
  const minutesToDeparture = departMinute - nowMinute;

  const source = resolveReminderSource(firstRide.realtime, Boolean(input.demoMode));
  let delayMinutes: number | null = null;
  if (firstRide.realtime) {
    const rawDelayMin =
      firstRide.delayS !== null
        ? Math.round(firstRide.delayS / 60)
        : departMinute - scheduledDepartMinute;
    delayMinutes = rawDelayMin === 0 ? null : rawDelayMin;
  }

  const dataUpdatedAtMs =
    typeof input.dataUpdatedAtMs === 'number' && Number.isFinite(input.dataUpdatedAtMs)
      ? input.dataUpdatedAtMs
      : input.nowMs;

  return {
    line: firstRide.line,
    stopName: firstRide.from,
    departAtMs,
    departMinute,
    departAtHHMM: formatReminderTimeHHMM(departAtMs),
    scheduledDepartAtMs,
    scheduledDepartAtHHMM: formatReminderTimeHHMM(scheduledDepartAtMs),
    leaveAtMs,
    leaveMinute,
    leaveAtHHMM: formatReminderTimeHHMM(leaveAtMs),
    walkDurationS,
    walkSource,
    minutesToLeave,
    minutesToDeparture,
    delayMinutes,
    delayLabel: formatReminderDelayMinutes(delayMinutes),
    source,
    dataUpdatedAtMs,
    dataUpdatedAtHHMM: formatReminderTimeHHMM(dataUpdatedAtMs),
    canceled: Boolean(input.firstRideCanceled),
    leaveIsNextDay: getWarsawDayDiffMs(input.nowMs, leaveAtMs) > 0,
    departIsNextDay: getWarsawDayDiffMs(input.nowMs, departAtMs) > 0,
  };
}

function buildStartReminder(
  timing: JourneyDepartureTiming,
  nowMs: number,
  mergedKinds: readonly ReminderKind[],
): PlannedReminder {
  const { notifications } = REMINDER_TEXTS;
  const title =
    timing.minutesToLeave > 0
      ? `${notifications.leaveAtPrefix} ${timing.leaveAtHHMM} · ${timing.line} o ${timing.departAtHHMM}, ${timing.stopName}`
      : `${notifications.leaveNow} · ${timing.line} o ${timing.departAtHHMM}, ${timing.stopName}`;

  const body = formatReminderStatusAndSource({
    source: timing.source,
    delayMinutes: timing.delayMinutes,
    delayLabel: timing.delayLabel,
    dataUpdatedAtHHMM: timing.dataUpdatedAtHHMM,
  });

  return {
    kind: 'start',
    slot: 'immediate',
    identifier: toReminderIdentifier('immediate'),
    immediate: true,
    silent: true,
    triggerAtMs: nowMs,
    delayMs: 0,
    delaySeconds: 0,
    title,
    body,
    mergedKinds,
  };
}

function buildCanceledReminder(timing: JourneyDepartureTiming, nowMs: number): PlannedReminder {
  const { countdown, notifications } = REMINDER_TEXTS;
  const sourceLine = formatReminderSourceWithTime(timing.source, timing.dataUpdatedAtHHMM);
  return {
    kind: 'canceled',
    slot: 'immediate',
    identifier: toReminderIdentifier('immediate'),
    immediate: true,
    silent: false,
    triggerAtMs: nowMs,
    delayMs: 0,
    delaySeconds: 0,
    title: `${countdown.canceledPrefix} ${timing.line} ${countdown.canceledSuffix} (${timing.departAtHHMM})`,
    body: `${notifications.stopPrefix} ${timing.stopName} · ${notifications.canceledCheckOther} · ${sourceLine}`,
    mergedKinds: ['canceled'],
  };
}

function buildBeforeLeaveReminder(
  timing: JourneyDepartureTiming,
  triggerAtMs: number,
  nowMs: number,
): PlannedReminder {
  const { notifications } = REMINDER_TEXTS;
  const delayMs = Math.max(0, triggerAtMs - nowMs);
  const statusLine = formatReminderStatusAndSource({
    source: timing.source,
    delayMinutes: timing.delayMinutes,
    delayLabel: timing.delayLabel,
    dataUpdatedAtHHMM: timing.dataUpdatedAtHHMM,
  });

  return {
    kind: 'before_leave',
    slot: 'before_leave',
    identifier: toReminderIdentifier('before_leave'),
    immediate: false,
    silent: false,
    triggerAtMs,
    delayMs,
    delaySeconds: Math.max(1, Math.round(delayMs / 1_000)),
    title: `${notifications.leaveIn5MinPrefix} (${timing.leaveAtHHMM})`,
    body: `${notifications.linePrefix} ${timing.line} o ${timing.departAtHHMM}, ${timing.stopName} · ${statusLine}`,
    mergedKinds: ['before_leave'],
  };
}

function buildLeaveNowReminder(
  timing: JourneyDepartureTiming,
  triggerAtMs: number,
  nowMs: number,
  mergedWithBeforeDeparture: boolean,
): PlannedReminder {
  const { notifications } = REMINDER_TEXTS;
  const delayMs = Math.max(0, triggerAtMs - nowMs);
  const statusLine = formatReminderStatusAndSource({
    source: timing.source,
    delayMinutes: timing.delayMinutes,
    delayLabel: timing.delayLabel,
    dataUpdatedAtHHMM: timing.dataUpdatedAtHHMM,
  });

  let title: string;
  if (mergedWithBeforeDeparture && timing.departAtMs - triggerAtMs === BEFORE_DEPARTURE_OFFSET_MS) {
    // Brak dojścia: chwila wyjścia to dokładnie 2 min przed odjazdem.
    title = `${notifications.leaveNow} · ${timing.line} ${notifications.in2MinLabel} (${timing.departAtHHMM})`;
  } else if (mergedWithBeforeDeparture) {
    title = `${notifications.leaveNow} (${timing.leaveAtHHMM}) · ${timing.line} o ${timing.departAtHHMM}`;
  } else {
    title = `${notifications.leaveNow} (${timing.leaveAtHHMM})`;
  }

  return {
    kind: 'leave_now',
    slot: 'leave_now',
    identifier: toReminderIdentifier('leave_now'),
    immediate: false,
    silent: false,
    triggerAtMs,
    delayMs,
    delaySeconds: Math.max(1, Math.round(delayMs / 1_000)),
    title,
    body: `${notifications.linePrefix} ${timing.line} o ${timing.departAtHHMM}, ${timing.stopName} · ${statusLine}`,
    mergedKinds: mergedWithBeforeDeparture ? ['leave_now', 'before_departure'] : ['leave_now'],
  };
}

function buildBeforeDepartureReminder(
  timing: JourneyDepartureTiming,
  triggerAtMs: number,
  nowMs: number,
): PlannedReminder {
  const { notifications } = REMINDER_TEXTS;
  const delayMs = Math.max(0, triggerAtMs - nowMs);
  const statusLine = formatReminderStatusAndSource({
    source: timing.source,
    delayMinutes: timing.delayMinutes,
    delayLabel: timing.delayLabel,
    dataUpdatedAtHHMM: timing.dataUpdatedAtHHMM,
  });

  return {
    kind: 'before_departure',
    slot: 'before_departure',
    identifier: toReminderIdentifier('before_departure'),
    immediate: false,
    silent: false,
    triggerAtMs,
    delayMs,
    delaySeconds: Math.max(1, Math.round(delayMs / 1_000)),
    title: `${notifications.linePrefix} ${timing.line} ${notifications.in2MinLabel} (${timing.departAtHHMM})`,
    body: `${notifications.stopPrefix} ${timing.stopName} · ${statusLine}`,
    mergedKinds: ['before_departure'],
  };
}

export type PlanJourneyRemindersOptions = {
  /**
   * Czy łączyć przypomnienia przypadające <= 90 s po `nowMs` z natychmiastowym
   * podsumowaniem startowym (domyślnie `true` — właściwe przy starcie podróży).
   * Przy odświeżaniu trwającej podróży ustaw `false`, aby nie kasować zbliżających się
   * przypomnień (np. „Wyjdź teraz” za 60 s), gdy nie wysyłamy podsumowania startowego.
   */
  readonly mergeWithNow?: boolean;
};

/**
 * Czysta funkcja planująca listę przypomnień dla rozpoczętego połączenia:
 * 1. od razu po starcie („Wyjdź o 15:37 · 13 o 15:42, Politechnika” lub „Wyjdź teraz …”),
 * 2. 5 min przed wyjściem,
 * 3. w chwili wyjścia (z zapasem 2 min wliczonym w `leaveAt`),
 * 4. 2 min przed odjazdem.
 *
 * Chwile, które minęły, są pomijane. Bliskie sobie (<= 90 s) są łączone w jedno powiadomienie.
 */
export function planJourneyReminders(
  input: ReminderCalculationInput,
  options: PlanJourneyRemindersOptions = {},
): PlannedReminder[] {
  const timing = computeJourneyDepartureTiming(input);
  if (!timing) {
    return [];
  }

  if (timing.canceled) {
    return [buildCanceledReminder(timing, input.nowMs)];
  }

  // Jeśli pierwszy pojazd już odjechał (wg wyświetlanej minuty HH:MM), nie planujemy przypomnień.
  if (timing.minutesToDeparture < 0) {
    return [];
  }

  const nowMs = input.nowMs;
  const mergeWithNow = options.mergeWithNow ?? true;
  const startMergedKinds: ReminderKind[] = ['start'];
  const futureReminders: PlannedReminder[] = [];

  const beforeLeaveAtMs = timing.leaveAtMs - BEFORE_LEAVE_OFFSET_MS;
  const leaveNowAtMs = timing.leaveAtMs;
  const beforeDepartureAtMs = timing.departAtMs - BEFORE_DEPARTURE_OFFSET_MS;

  let lastTriggerAtMs: number | null = mergeWithNow ? nowMs : null;
  let leaveNowIndex: number | null = null;

  // 1. 5 min przed wyjściem
  if (beforeLeaveAtMs > nowMs) {
    if (lastTriggerAtMs !== null && beforeLeaveAtMs - lastTriggerAtMs <= REMINDER_MERGE_WINDOW_MS) {
      startMergedKinds.push('before_leave');
    } else {
      futureReminders.push(buildBeforeLeaveReminder(timing, beforeLeaveAtMs, nowMs));
      lastTriggerAtMs = beforeLeaveAtMs;
    }
  }

  // 2. W chwili wyjścia (z zapasem 2 min)
  if (leaveNowAtMs > nowMs) {
    if (lastTriggerAtMs !== null && leaveNowAtMs - lastTriggerAtMs <= REMINDER_MERGE_WINDOW_MS) {
      if (futureReminders.length === 0) {
        startMergedKinds.push('leave_now');
      }
    } else {
      leaveNowIndex = futureReminders.length;
      futureReminders.push(buildLeaveNowReminder(timing, leaveNowAtMs, nowMs, false));
      lastTriggerAtMs = leaveNowAtMs;
    }
  }

  // 3. 2 min przed odjazdem
  if (beforeDepartureAtMs > nowMs) {
    if (
      lastTriggerAtMs !== null &&
      beforeDepartureAtMs - lastTriggerAtMs <= REMINDER_MERGE_WINDOW_MS
    ) {
      if (leaveNowIndex !== null) {
        futureReminders[leaveNowIndex] = buildLeaveNowReminder(timing, leaveNowAtMs, nowMs, true);
      } else if (futureReminders.length === 0) {
        startMergedKinds.push('before_departure');
      }
    } else {
      futureReminders.push(buildBeforeDepartureReminder(timing, beforeDepartureAtMs, nowMs));
    }
  }

  const startReminder = buildStartReminder(timing, nowMs, startMergedKinds);
  return [startReminder, ...futureReminders];
}

/**
 * Tworzy pojedyncze powiadomienie natychmiastowe po zmianie godziny odjazdu (>= 1 min)
 * lub gdy pojazd nadrobił opóźnienie i nowa chwila wyjścia już minęła („Wyjdź teraz”).
 */
export function buildTimeChangeReminder(params: {
  readonly previousTiming: JourneyDepartureTiming;
  readonly nextTiming: JourneyDepartureTiming;
  readonly nowMs: number;
  /** Opcjonalna minuta odjazdu z ostatniego wysłanego alertu (dla trafnego kierunku zmiany). */
  readonly referenceDepartMinute?: number;
}): PlannedReminder {
  const { previousTiming, nextTiming, nowMs, referenceDepartMinute } = params;
  const { notifications } = REMINDER_TEXTS;
  const statusLine = formatReminderStatusAndSource({
    source: nextTiming.source,
    delayMinutes: nextTiming.delayMinutes,
    delayLabel: nextTiming.delayLabel,
    dataUpdatedAtHHMM: nextTiming.dataUpdatedAtHHMM,
  });

  const departDeltaMin =
    nextTiming.departMinute - (referenceDepartMinute ?? previousTiming.departMinute);

  // Gdy nowa chwila wyjścia już minęła (np. pojazd nadrobił opóźnienie), mówimy to od razu.
  if (nextTiming.minutesToLeave <= 0) {
    const reasonNote =
      departDeltaMin < 0 ? notifications.earlierDepartureNote : notifications.timeChangedNote;
    return {
      kind: 'time_change',
      slot: 'immediate',
      identifier: toReminderIdentifier('immediate'),
      immediate: true,
      silent: false,
      triggerAtMs: nowMs,
      delayMs: 0,
      delaySeconds: 0,
      title: `${notifications.leaveNow} · ${nextTiming.line} o ${nextTiming.departAtHHMM}, ${nextTiming.stopName}`,
      body: `${reasonNote} · ${statusLine}`,
      mergedKinds: ['time_change'],
    };
  }

  let title: string;
  if (departDeltaMin > 0) {
    title = `${notifications.delayTitlePrefix} ${nextTiming.line} o ${nextTiming.departAtHHMM} · ${notifications.leaveAtPrefix.toLowerCase()} ${nextTiming.leaveAtHHMM}`;
  } else if (departDeltaMin < 0) {
    title = `${notifications.earlierTitlePrefix} ${nextTiming.line} o ${nextTiming.departAtHHMM} · ${notifications.leaveAtPrefix.toLowerCase()} ${nextTiming.leaveAtHHMM}`;
  } else {
    title = `${notifications.leaveAtPrefix} ${nextTiming.leaveAtHHMM} · ${nextTiming.line} o ${nextTiming.departAtHHMM}, ${nextTiming.stopName}`;
  }

  const body =
    departDeltaMin !== 0
      ? `${notifications.stopPrefix} ${nextTiming.stopName} · ${statusLine}`
      : statusLine;

  return {
    kind: 'time_change',
    slot: 'immediate',
    identifier: toReminderIdentifier('immediate'),
    immediate: true,
    silent: false,
    triggerAtMs: nowMs,
    delayMs: 0,
    delaySeconds: 0,
    title,
    body,
    mergedKinds: ['time_change'],
  };
}

/**
 * Sprawdza, czy zmiana między poprzednim a nowym rozliczeniem wymaga podmiany
 * zaplanowanych przypomnień (zmiana godziny odjazdu lub wyjścia o >= 1 min,
 * zmiana odwołania, źródła, opóźnienia, linii lub przystanku).
 */
export function hasSignificantTimingChange(
  previous: JourneyDepartureTiming,
  next: JourneyDepartureTiming,
): boolean {
  return (
    previous.departMinute !== next.departMinute ||
    previous.leaveMinute !== next.leaveMinute ||
    previous.canceled !== next.canceled ||
    previous.delayMinutes !== next.delayMinutes ||
    previous.source !== next.source ||
    previous.line !== next.line ||
    previous.stopName !== next.stopName
  );
}

/**
 * Wylicza stan odliczania dla paska aktywnej podróży (T39) dokładnie tą samą logiką
 * co moduł przypomnień („Wyjdź za 6 min”, „Wyjdź teraz”, „13 za 4 min”, „13 teraz”).
 */
export function computeJourneyCountdown(input: ReminderCalculationInput): JourneyCountdownState {
  const dataUpdatedAtMs =
    typeof input.dataUpdatedAtMs === 'number' && Number.isFinite(input.dataUpdatedAtMs)
      ? input.dataUpdatedAtMs
      : input.nowMs;
  const dataUpdatedAtHHMM = formatReminderTimeHHMM(dataUpdatedAtMs);

  const timing = computeJourneyDepartureTiming(input);
  if (!timing) {
    return {
      phase: 'walk_only',
      primaryLabel: REMINDER_TEXTS.countdown.walkOnly,
      secondaryLabel: null,
      line: null,
      stopName: null,
      leaveAtMs: null,
      leaveAtHHMM: null,
      departAtMs: null,
      departAtHHMM: null,
      scheduledDepartAtHHMM: null,
      minutesToLeave: null,
      minutesToDeparture: null,
      walkDurationS: 0,
      walkSource: 'none',
      delayMinutes: null,
      delayLabel: null,
      source: 'schedule',
      sourceLabel: getReminderSourceShortLabel('schedule'),
      dataUpdatedAtHHMM,
      leaveIsNextDay: false,
      departIsNextDay: false,
    };
  }

  const { countdown } = REMINDER_TEXTS;
  const sourceLabel = getReminderSourceShortLabel(timing.source);
  const delaySuffix = timing.delayLabel ? ` (${timing.delayLabel})` : '';

  const base = {
    line: timing.line,
    stopName: timing.stopName,
    leaveAtMs: timing.leaveAtMs,
    leaveAtHHMM: timing.leaveAtHHMM,
    departAtMs: timing.departAtMs,
    departAtHHMM: timing.departAtHHMM,
    scheduledDepartAtHHMM: timing.scheduledDepartAtHHMM,
    minutesToLeave: timing.minutesToLeave,
    minutesToDeparture: timing.minutesToDeparture,
    walkDurationS: timing.walkDurationS,
    walkSource: timing.walkSource,
    delayMinutes: timing.delayMinutes,
    delayLabel: timing.delayLabel,
    source: timing.source,
    sourceLabel,
    dataUpdatedAtHHMM: timing.dataUpdatedAtHHMM,
    leaveIsNextDay: timing.leaveIsNextDay,
    departIsNextDay: timing.departIsNextDay,
  };

  if (timing.canceled) {
    return {
      ...base,
      phase: 'canceled',
      primaryLabel: `${countdown.canceledPrefix} ${timing.line} ${countdown.canceledSuffix}`,
      secondaryLabel: `${countdown.plannedDeparturePrefix} ${timing.departAtHHMM} · ${timing.stopName}`,
    };
  }

  if (timing.minutesToDeparture < 0) {
    return {
      ...base,
      phase: 'departed',
      primaryLabel: `${timing.line} · ${countdown.departedSuffix}`,
      secondaryLabel: `${countdown.departurePrefix} ${timing.departAtHHMM}${delaySuffix}`,
    };
  }

  if (timing.minutesToLeave > 0) {
    let primaryLabel: string;
    if (timing.minutesToLeave < 60) {
      primaryLabel = `${countdown.leaveInPrefix} ${timing.minutesToLeave} ${countdown.minutesSuffix}`;
    } else if (timing.leaveIsNextDay) {
      primaryLabel = `${countdown.leaveTomorrowPrefix} ${timing.leaveAtHHMM}`;
    } else {
      primaryLabel = `${countdown.leaveAtPrefix} ${timing.leaveAtHHMM}`;
    }

    return {
      ...base,
      phase: 'before_leave',
      primaryLabel,
      secondaryLabel: `${timing.line} o ${timing.departAtHHMM}${delaySuffix}`,
    };
  }

  if (timing.minutesToLeave === 0) {
    const depCountdown =
      timing.minutesToDeparture > 0
        ? `${timing.line} za ${timing.minutesToDeparture} ${countdown.minutesSuffix}`
        : `${timing.line} ${countdown.now}`;
    return {
      ...base,
      phase: 'leave_now',
      primaryLabel: countdown.leaveNow,
      secondaryLabel: `${depCountdown} (${timing.departAtHHMM})${delaySuffix}`,
    };
  }

  // Po chwili wyjścia, przed odjazdem: „13 za 4 min” lub „13 teraz”.
  const primaryLabel =
    timing.minutesToDeparture > 0
      ? `${timing.line} za ${timing.minutesToDeparture} ${countdown.minutesSuffix}`
      : `${timing.line} ${countdown.now}`;

  return {
    ...base,
    phase: 'before_departure',
    primaryLabel,
    secondaryLabel: `${countdown.departurePrefix} ${timing.departAtHHMM}${delaySuffix}`,
  };
}
