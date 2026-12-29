import {
  SCHEDULED_RT_STATE,
  type GetTripStopDelay,
  type RtSnapshot,
  type TripStopRtState,
} from './types';

export const DEFAULT_SIMULATED_SEED = 'kanaralert-demo-rt-v1';
export const DEFAULT_DELAYED_RATIO = 0.4;
export const MAX_SIMULATED_DELAY_S = 8 * 60; // 480 s (8 min)

export interface SimulatedDelayOptions {
  /** Stałe ziarno zapewniające powtarzalność po restarcie serwera. */
  seed?: string;
  /** Odsetek kursów otrzymujących opóźnienie (domyślnie 0.4 = 40%). */
  delayedRatio?: number;
  /** Maksymalne opóźnienie w sekundach (domyślnie 480 s = 8 min). */
  maxDelayS?: number;
}

/**
 * Deterministyczny 32-bitowy hash (FNV-1a + finalizer MurmurHash3 fmix32),
 * dający jednorodny rozkład również dla sekwencyjnych identyfikatorów `trip_id`.
 */
function hashString32(input: string, initialHash: number): number {
  let h = initialHash >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // MurmurHash3 fmix32 — eliminuje korelacje dla podobnych napisów (np. 1_5756094, 1_5756095).
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function hashToUnitFloat(hash: number): number {
  return (hash >>> 0) / 0x1_0000_0000;
}

/**
 * Tworzy niemutowalny snapshot symulowanych opóźnień dla trybu demo (`RT_MODE=simulated`).
 */
export function createSimulatedRtSnapshot(options: SimulatedDelayOptions = {}): RtSnapshot {
  const seed = options.seed ?? DEFAULT_SIMULATED_SEED;
  const delayedRatio = options.delayedRatio ?? DEFAULT_DELAYED_RATIO;
  const maxDelayS = options.maxDelayS ?? MAX_SIMULATED_DELAY_S;

  const seedHashA = hashString32(`${seed}#select`, 0x811c9dc5);
  const seedHashB = hashString32(`${seed}#delay`, 0x9e3779b9);

  const computeDelay = (tripId: string): number | null => {
    const selectValue = hashToUnitFloat(hashString32(tripId, seedHashA));
    if (selectValue >= delayedRatio) {
      return null;
    }

    const delayValue = hashToUnitFloat(hashString32(tripId, seedHashB));
    return Math.floor(delayValue * (maxDelayS + 1));
  };

  return {
    version: `simulated:${seed}:${delayedRatio}:${maxDelayS}`,
    hasData: delayedRatio > 0,
    hasTripUpdate(tripId: string): boolean {
      return hashToUnitFloat(hashString32(tripId, seedHashA)) < delayedRatio;
    },
    getTripStopState(tripId: string, _stopSequence: number): TripStopRtState {
      void _stopSequence;
      const delayS = computeDelay(tripId);
      if (delayS === null) {
        return SCHEDULED_RT_STATE;
      }
      return { status: 'realtime', delayS };
    },
    getDelay(tripId: string, _stopSequence: number): number | null {
      void _stopSequence;
      return computeDelay(tripId);
    },
  };
}

/**
 * Tworzy powtarzalny provider symulowanych opóźnień dla trybu demo (`RT_MODE=simulated`).
 *
 * Zasady:
 * - Brak `Math.random()`: wynik zależy wyłącznie od `(seed, tripId)` i jest identyczny po restarcie.
 * - Opóźnienie jest stałe dla całego kursu (niezależne od `stopSequence`), więc nie odwraca kolejności przystanków.
 * - Ok. 40% kursów dostaje opóźnienie całkowite z przedziału 0..480 s (0–8 min), czyli `realtime: true`.
 * - Pozostałe ~60% kursów zwraca `null` (`realtime: false`, etykieta „rozkład”), dzięki czemu tablica
 *   pokazuje mieszankę kursów z opóźnieniem demo i kursów wyłącznie rozkładowych.
 */
export function createSimulatedDelayProvider(
  options: SimulatedDelayOptions = {},
): GetTripStopDelay {
  const snapshot = createSimulatedRtSnapshot(options);
  return snapshot.getDelay;
}
