import type { RtMode } from '../config';

/**
 * Interfejs podpięcia opóźnień na żywo (T13).
 * Zwraca opóźnienie w sekundach albo `null`, gdy brak danych na żywo.
 */
export type GetTripStopDelay = (tripId: string, stopSequence: number) => number | null;

export const defaultGetTripStopDelay: GetTripStopDelay = () => null;

export type TripStopRtState =
  | { status: 'scheduled' }
  | { status: 'realtime'; delayS: number; sourceStopSequence?: number }
  | { status: 'passed' }
  | { status: 'skipped' }
  | { status: 'canceled' };

export const SCHEDULED_RT_STATE: TripStopRtState = Object.freeze({ status: 'scheduled' });
export const PASSED_RT_STATE: TripStopRtState = Object.freeze({ status: 'passed' });
export const SKIPPED_RT_STATE: TripStopRtState = Object.freeze({ status: 'skipped' });
export const CANCELED_RT_STATE: TripStopRtState = Object.freeze({ status: 'canceled' });

/**
 * Spójny, niemutowalny snapshot stanu GTFS-RT używany od początku do końca jednego żądania.
 */
export interface RtSnapshot {
  /**
   * Klucz wersji snapshotu do cache nakładek planera.
   * `null` oznacza brak gwarancji niezmienności między wywołaniami (np. niestandardowa funkcja z testu).
   */
  readonly version: string | null;
  /** Czy snapshot może wprowadzić jakiekolwiek zmiany względem rozkładu. */
  readonly hasData: boolean;
  /** Szybki filtr O(1): czy dla danego `tripId` w ogóle mogą istnieć dane RT. */
  hasTripUpdate(tripId: string): boolean;
  /** Stan RT dla pary `(tripId, stopSequence)` w ramach tego snapshotu. */
  getTripStopState(tripId: string, stopSequence: number): TripStopRtState;
  /** Liczbowe opóźnienie w sekundach lub `null` (dla zgodności z prostszymi wywołaniami). */
  getDelay(tripId: string, stopSequence: number): number | null;
  /** Opcjonalna lista `trip_id` obecnych w tym snapshocie (np. do statystyk dopasowania w trybie live). */
  getTripIds?(): Iterable<string>;
}

export const EMPTY_RT_SNAPSHOT: RtSnapshot = {
  version: 'off',
  hasData: false,
  hasTripUpdate: () => false,
  getTripStopState: () => SCHEDULED_RT_STATE,
  getDelay: () => null,
  getTripIds: () => [],
};

export interface RtDelayProvider {
  getSnapshot(): RtSnapshot;
  subscribe?(listener: () => void): () => void;
}

export const OFF_RT_PROVIDER: RtDelayProvider = {
  getSnapshot: () => EMPTY_RT_SNAPSHOT,
};

export function createRtSnapshotFromGetDelay(getDelay: GetTripStopDelay): RtSnapshot {
  return {
    version: null,
    hasData: true,
    hasTripUpdate: () => true,
    getTripStopState(tripId: string, stopSequence: number): TripStopRtState {
      const delayS = getDelay(tripId, stopSequence);
      if (delayS === null) {
        return SCHEDULED_RT_STATE;
      }
      return { status: 'realtime', delayS };
    },
    getDelay,
  };
}

export function createRtProviderFromGetDelay(getDelay: GetTripStopDelay): RtDelayProvider {
  return {
    getSnapshot: () => createRtSnapshotFromGetDelay(getDelay),
  };
}

export interface RtLogger {
  warn(obj: Record<string, unknown>, msg?: string): void;
  info?(obj: Record<string, unknown>, msg?: string): void;
}

export interface RtDelayService extends RtDelayProvider {
  readonly mode: RtMode;
  readonly getDelay: GetTripStopDelay;
  start(): void;
  stop(): void;
}
