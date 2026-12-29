import type { RtSnapshot, TripStopRtState } from './types';

/**
 * Sekcja 5 backlogu: opóźnienie dotyczy kursu, który jedzie teraz albo rusza w ciągu 120 min,
 * w tym konkretnym dniu kursowania.
 */
export const RT_START_HORIZON_MS = 120 * 60 * 1000;

/**
 * Górny limit cofnięcia względem rozkładowego końca kursu (3 h),
 * chroniący przed przeniesieniem opóźnienia na kurs z poprzedniego dnia o tym samym `trip_id`.
 */
export const RT_MAX_PAST_SCHEDULED_END_MS = 3 * 60 * 60 * 1000;

export interface TripApplicabilityInput {
  scheduledStartMs: number;
  scheduledEndMs: number;
  maxPositiveDelayS?: number;
}

export interface TripApplicabilityWindow {
  /** Najwcześniejszy moment `nowMs`, od którego RT dotyczy tej instancji kursu (włącznie). */
  applicableFromMs: number;
  /** Najpóźniejszy moment `nowMs`, do którego RT dotyczy tej instancji kursu (włącznie). */
  applicableUntilMs: number;
}

/**
 * Wyznacza dokładny przedział `[applicableFromMs, applicableUntilMs]` czasu biznesowego `nowMs`,
 * w którym dane RT dotyczą tej konkretnej instancji kursu (w tym dniu kursowania).
 */
export function computeTripRtApplicabilityWindow(
  input: TripApplicabilityInput,
): TripApplicabilityWindow {
  const maxDelayMs = Math.max(0, input.maxPositiveDelayS ?? 0) * 1000;
  const applicableFromMs = input.scheduledStartMs - RT_START_HORIZON_MS;
  const delayedEndMs = input.scheduledEndMs + maxDelayMs;
  const cappedEndMs = input.scheduledEndMs + RT_MAX_PAST_SCHEDULED_END_MS;
  const applicableUntilMs = Math.min(cappedEndMs, Math.max(input.scheduledEndMs, delayedEndMs));
  return {
    applicableFromMs,
    applicableUntilMs,
  };
}

/**
 * Wspólna reguła stosowana przez planer, odświeżanie i Odjazdy:
 * czy dane RT mogą dotyczyć tej instancji kursu (dzień kursowania) w chwili `nowMs`.
 */
export function isRtApplicableToTripInstance(
  input: TripApplicabilityInput & { nowMs: number },
): boolean {
  const window = computeTripRtApplicabilityWindow(input);
  return input.nowMs >= window.applicableFromMs && input.nowMs <= window.applicableUntilMs;
}

export interface ComputeTripRtScheduleInput {
  tripId: string;
  originMs: number;
  stopSequences: ArrayLike<number>;
  schedArrS: ArrayLike<number>;
  schedDepS: ArrayLike<number>;
  offset?: number;
  length?: number;
  nowMs: number;
  rtSnapshot: RtSnapshot;
}

export interface ComputedTripRtSchedule {
  /** Czy RT w ogóle wpływa na tę instancję kursu w chwili `nowMs`. */
  applicable: boolean;
  /** Czy kurs ma jakąkolwiek zmianę względem rozkładu (opóźnienie, odwołanie, minięcie lub pominięcie). */
  modified: boolean;
  /** Czy cały kurs został odwołany (`TRIP_SCHEDULE_CANCELED`). */
  canceled: boolean;
  /** Dokładny przedział ważności reguły stosowalności dla tej instancji kursu. */
  applicableFromMs: number;
  applicableUntilMs: number;
  /** Przewidywane czasy przyjazdu (sekundy względem `originMs`), monotoniczne wzdłuż trasy. */
  expArrS: Int32Array;
  /** Przewidywane czasy odjazdu (sekundy względem `originMs`), monotoniczne wzdłuż trasy. */
  expDepS: Int32Array;
  /** 1 = pojazd już minął przystanek (`stopSequence < minReportedStopSequence`), 0 = nie. */
  passed: Uint8Array;
  /** 1 = przystanek pominięty (`STOP_TIME_SCHEDULE_SKIPPED`), 0 = nie. */
  skipped: Uint8Array;
  /** 1 = czas pochodzi z danych RT (bezpośrednio lub przez propagację monotoniczności), 0 = sam rozkład. */
  realtime: Uint8Array;
}

/**
 * Wspólne wyznaczanie przewidywanych godzin całego kursu dla jednej instancji `(tripId, serviceDate)`:
 * 1. Sprawdza wspólną regułę stosowalności (jedzie teraz albo rusza w ciągu 120 min).
 * 2. Obsługuje odwołanie kursu (`canceled`), pominięte (`skipped`) i minięte (`passed`) przystanki.
 * 3. Wymusza niemalejące czasy wzdłuż trasy (także przy wielu wpisach na kurs),
 *    bez blokowania przyspieszonego kursu przez czasy już miniętych przystanków.
 */
export function computeTripRtSchedule(input: ComputeTripRtScheduleInput): ComputedTripRtSchedule {
  const offset = input.offset ?? 0;
  const sCount = input.length ?? input.stopSequences.length - offset;

  const expArrS = new Int32Array(sCount);
  const expDepS = new Int32Array(sCount);
  const passed = new Uint8Array(sCount);
  const skipped = new Uint8Array(sCount);
  const realtime = new Uint8Array(sCount);

  for (let i = 0; i < sCount; i += 1) {
    expArrS[i] = input.schedArrS[offset + i]!;
    expDepS[i] = input.schedDepS[offset + i]!;
  }

  if (sCount === 0 || !input.rtSnapshot.hasData || !input.rtSnapshot.hasTripUpdate(input.tripId)) {
    return {
      applicable: false,
      modified: false,
      canceled: false,
      applicableFromMs: Number.NEGATIVE_INFINITY,
      applicableUntilMs: Number.POSITIVE_INFINITY,
      expArrS,
      expDepS,
      passed,
      skipped,
      realtime,
    };
  }

  const states: TripStopRtState[] = new Array(sCount);
  const firstStopSeq = input.stopSequences[offset]!;
  let propagatedFirstStopNegDelay: number | null = null;
  let maxPositiveDelayS = 0;
  let isCanceled = false;
  let hasAnyNonScheduled = false;

  for (let i = 0; i < sCount; i += 1) {
    let st = input.rtSnapshot.getTripStopState(input.tripId, input.stopSequences[offset + i]!);

    // Pułapka 4 (sekcja 5): pojazd czekający na pętli ma duże ujemne opóźnienie na pierwszym
    // przystanku kursu (także gdy `stop_sequence > 0`, np. 1). Zerujemy to opóźnienie
    // na pierwszym przystanku i wszędzie tam, dokąd się ono przenosi dalej po trasie.
    // Ujemne opóźnienie zgłoszone w trasie (na przystanku po pierwszym) zostaje bez zmian.
    if (st.status === 'realtime') {
      if (i === 0) {
        if (st.delayS < 0) {
          if (st.sourceStopSequence === undefined) {
            propagatedFirstStopNegDelay = st.delayS;
          }
          st = {
            status: 'realtime',
            delayS: 0,
            ...(st.sourceStopSequence !== undefined
              ? { sourceStopSequence: st.sourceStopSequence }
              : {}),
          };
        }
      } else if (st.delayS < 0) {
        if (st.sourceStopSequence !== undefined) {
          if (st.sourceStopSequence <= firstStopSeq) {
            st = {
              status: 'realtime',
              delayS: 0,
              sourceStopSequence: st.sourceStopSequence,
            };
          }
        } else if (
          propagatedFirstStopNegDelay !== null &&
          st.delayS === propagatedFirstStopNegDelay
        ) {
          st = { status: 'realtime', delayS: 0 };
        } else {
          propagatedFirstStopNegDelay = null;
        }
      } else {
        propagatedFirstStopNegDelay = null;
      }
    }

    states[i] = st;
    if (st.status === 'canceled') {
      isCanceled = true;
      hasAnyNonScheduled = true;
    } else if (st.status === 'realtime') {
      hasAnyNonScheduled = true;
      if (st.delayS > maxPositiveDelayS) {
        maxPositiveDelayS = st.delayS;
      }
    } else if (st.status === 'passed' || st.status === 'skipped') {
      hasAnyNonScheduled = true;
    }
  }

  if (!hasAnyNonScheduled) {
    return {
      applicable: false,
      modified: false,
      canceled: false,
      applicableFromMs: Number.NEGATIVE_INFINITY,
      applicableUntilMs: Number.POSITIVE_INFINITY,
      expArrS,
      expDepS,
      passed,
      skipped,
      realtime,
    };
  }

  const scheduledStartMs = input.originMs + input.schedDepS[offset]! * 1000;
  const scheduledEndMs = input.originMs + input.schedArrS[offset + sCount - 1]! * 1000;
  const window = computeTripRtApplicabilityWindow({
    scheduledStartMs,
    scheduledEndMs,
    maxPositiveDelayS,
  });

  if (input.nowMs < window.applicableFromMs || input.nowMs > window.applicableUntilMs) {
    return {
      applicable: false,
      modified: false,
      canceled: false,
      applicableFromMs: window.applicableFromMs,
      applicableUntilMs: window.applicableUntilMs,
      expArrS,
      expDepS,
      passed,
      skipped,
      realtime,
    };
  }

  if (isCanceled) {
    return {
      applicable: true,
      modified: true,
      canceled: true,
      applicableFromMs: window.applicableFromMs,
      applicableUntilMs: window.applicableUntilMs,
      expArrS,
      expDepS,
      passed,
      skipped,
      realtime,
    };
  }

  let prevDep = Number.NEGATIVE_INFINITY;
  let anyModified = false;
  let hasPassedStops = false;
  let firstReportedDelayS: number | null = null;

  for (let i = 0; i < sCount; i += 1) {
    const st = states[i]!;
    const sArr = input.schedArrS[offset + i]!;
    const sDep = input.schedDepS[offset + i]!;

    if (st.status === 'passed') {
      passed[i] = 1;
      hasPassedStops = true;
      anyModified = true;
      continue;
    }

    if (st.status === 'skipped') {
      skipped[i] = 1;
      anyModified = true;
      continue;
    }

    if (st.status === 'realtime' && firstReportedDelayS === null) {
      firstReportedDelayS = st.delayS;
    }

    let arr = st.status === 'realtime' ? sArr + st.delayS : sArr;
    let dep = st.status === 'realtime' ? sDep + st.delayS : sDep;

    if (arr < prevDep) {
      arr = prevDep;
    }
    if (dep < arr) {
      dep = arr;
    }

    expArrS[i] = arr;
    expDepS[i] = dep;
    prevDep = dep;

    const isRt = st.status === 'realtime' || arr !== sArr || dep !== sDep;
    if (isRt) {
      realtime[i] = 1;
      anyModified = true;
    }
  }

  // Dla przystanków już miniętych (`passed`): szacujemy ich przewidywaną godzinę z rozkładu
  // i opóźnienia pierwszego zgłoszonego przystanku, przycinając wstecz (w dół) do pierwszego
  // nie-miniętego przystanku. Dzięki temu godziny w `/v1/plan/refresh` nie cofają się do rozkładu,
  // ciąg `stops` pozostaje niemalejący, a kurs przyspieszony nie jest wypychany w górę.
  if (hasPassedStops) {
    const fallbackDelayS = firstReportedDelayS ?? 0;
    let nextLimit = Number.POSITIVE_INFINITY;

    for (let i = sCount - 1; i >= 0; i -= 1) {
      if (skipped[i] === 1) {
        continue;
      }
      if (passed[i] === 0) {
        if (expArrS[i]! < nextLimit) {
          nextLimit = expArrS[i]!;
        }
        continue;
      }

      let dep = input.schedDepS[offset + i]! + fallbackDelayS;
      let arr = input.schedArrS[offset + i]! + fallbackDelayS;
      if (dep > nextLimit) {
        dep = nextLimit;
      }
      if (arr > dep) {
        arr = dep;
      }
      expArrS[i] = arr;
      expDepS[i] = dep;
      nextLimit = arr;
      if (firstReportedDelayS !== null) {
        realtime[i] = 1;
      }
    }
  }

  return {
    applicable: true,
    modified: anyModified,
    canceled: false,
    applicableFromMs: window.applicableFromMs,
    applicableUntilMs: window.applicableUntilMs,
    expArrS,
    expDepS,
    passed,
    skipped,
    realtime,
  };
}
