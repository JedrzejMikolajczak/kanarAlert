import type { LatLon } from '@kanaralert/shared';
import {
  GPS_RECENT_FALLBACK_MAX_AGE_MS,
  isGpsReadingWithinAge,
  LOCATION_CLOCK_REWIND_TOLERANCE_MS,
  type LocationSource,
  type LocationState,
  type LocationStatus,
  type RefreshLocationOptions,
} from '../../api/location';

/**
 * Maksymalny wiek odczytu GPS (1 min), przy którym używamy go od razu bez ponawiania odczytu.
 */
export const PLANNER_GPS_FRESH_MAX_AGE_MS = 60_000;

/**
 * Limit czasu oczekiwania na świeży odczyt GPS (3 s), aby słaby sygnał nie blokował wyszukiwania.
 */
export const PLANNER_GPS_REFRESH_TIMEOUT_MS = 3_000;

/**
 * Maksymalny wiek ostatniej znanej pozycji GPS (5 min), z której można skorzystać po błędzie lub limicie czasu.
 */
export const PLANNER_GPS_FALLBACK_MAX_AGE_MS = GPS_RECENT_FALLBACK_MAX_AGE_MS;

export const PLANNER_CLOCK_REWIND_TOLERANCE_MS = LOCATION_CLOCK_REWIND_TOLERANCE_MS;

export type ResolvePlannerLocationInput = {
  readonly location: LocationState;
  readonly refreshLocation: (options?: RefreshLocationOptions) => Promise<LocationState>;
  readonly nowMs: () => number;
  readonly freshMaxAgeMs?: number;
  readonly timeoutMs?: number;
  readonly fallbackMaxAgeMs?: number;
};

export type ResolvePlannerLocationResult =
  | {
      readonly ok: true;
      readonly coords: LatLon;
      readonly source: Exclude<LocationSource, 'none'>;
      readonly usedFallback: boolean;
      readonly refreshed: boolean;
    }
  | {
      readonly ok: false;
      readonly status: Exclude<LocationStatus, 'granted'>;
    };

export type CoordinatedLocationResolution =
  | { readonly outcome: 'ignored_busy' }
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'resolved'; readonly result: ResolvePlannerLocationResult };

export type PlannerSearchCoordinator = {
  readonly isResolving: () => boolean;
  readonly cancel: () => void;
  readonly resolveLocationForSearch: (
    input: ResolvePlannerLocationInput,
  ) => Promise<CoordinatedLocationResolution>;
};

/**
 * Sprawdza, czy obecny odczyt lokalizacji jest gotowy do użycia bez ponownego pytania GPS:
 * - przy `demoLocation` zawsze gotowy,
 * - przy GPS gotowy, gdy mamy współrzędne i odczyt nie jest starszy niż `freshMaxAgeMs` (domyślnie 1 min)
 *   oraz zegar nie cofnął się poza tolerancję.
 */
export function hasFreshPlannerLocation(
  location: LocationState,
  nowMs: number,
  freshMaxAgeMs: number = PLANNER_GPS_FRESH_MAX_AGE_MS,
): boolean {
  if (location.source === 'demo' && location.coords !== null) {
    return true;
  }
  if (location.source === 'gps' && location.coords !== null) {
    return isGpsReadingWithinAge(
      location.updatedAtMs,
      nowMs,
      freshMaxAgeMs,
      PLANNER_CLOCK_REWIND_TOLERANCE_MS,
    );
  }
  return false;
}

/**
 * Wyznacza położenie użytkownika na potrzeby wyszukiwania w Planerze:
 * - dla `demoLocation`: natychmiast zwraca współrzędne bez pytania o GPS,
 * - dla świeżego GPS (≤ 1 min): zwraca bez odświeżania,
 * - dla starszego lub brakującego GPS: ponawia odczyt z limitem ok. 3 s,
 * - po limicie czasu lub błędzie: wraca do ostatniej znanej pozycji, jeśli ma ≤ 5 min,
 * - po odmowie zgody lub wyłączonym GPS: nie używa starej pozycji i zwraca błąd.
 */
export async function resolvePlannerLocation(
  input: ResolvePlannerLocationInput,
): Promise<ResolvePlannerLocationResult> {
  const {
    location,
    refreshLocation,
    nowMs,
    freshMaxAgeMs = PLANNER_GPS_FRESH_MAX_AGE_MS,
    timeoutMs = PLANNER_GPS_REFRESH_TIMEOUT_MS,
    fallbackMaxAgeMs = PLANNER_GPS_FALLBACK_MAX_AGE_MS,
  } = input;

  if (location.source === 'demo' && location.coords !== null) {
    return {
      ok: true,
      coords: location.coords,
      source: 'demo',
      usedFallback: false,
      refreshed: false,
    };
  }

  const startNowMs = nowMs();
  if (hasFreshPlannerLocation(location, startNowMs, freshMaxAgeMs) && location.coords !== null) {
    return {
      ok: true,
      coords: location.coords,
      source: 'gps',
      usedFallback: false,
      refreshed: false,
    };
  }

  const previousCoords = location.source === 'gps' ? location.coords : null;
  const previousUpdatedAtMs = location.source === 'gps' ? (location.updatedAtMs ?? null) : null;

  let refreshed: LocationState;
  try {
    refreshed = await refreshLocation({ timeoutMs });
  } catch {
    refreshed = {
      status: 'error',
      coords: previousCoords,
      source: previousCoords ? 'gps' : 'none',
      updatedAtMs: previousUpdatedAtMs,
    };
  }

  if (refreshed.source === 'demo' && refreshed.coords !== null) {
    return {
      ok: true,
      coords: refreshed.coords,
      source: 'demo',
      usedFallback: false,
      refreshed: false,
    };
  }

  if (refreshed.status === 'granted' && refreshed.coords !== null) {
    return {
      ok: true,
      coords: refreshed.coords,
      source: 'gps',
      usedFallback: false,
      refreshed: true,
    };
  }

  if (refreshed.status === 'denied' || refreshed.status === 'unavailable') {
    return {
      ok: false,
      status: refreshed.status,
    };
  }

  const afterNowMs = nowMs();
  if (
    refreshed.source === 'gps' &&
    refreshed.coords !== null &&
    isGpsReadingWithinAge(
      refreshed.updatedAtMs,
      afterNowMs,
      fallbackMaxAgeMs,
      PLANNER_CLOCK_REWIND_TOLERANCE_MS,
    )
  ) {
    return {
      ok: true,
      coords: refreshed.coords,
      source: 'gps',
      usedFallback: true,
      refreshed: false,
    };
  }

  if (
    previousCoords !== null &&
    isGpsReadingWithinAge(
      previousUpdatedAtMs,
      afterNowMs,
      fallbackMaxAgeMs,
      PLANNER_CLOCK_REWIND_TOLERANCE_MS,
    )
  ) {
    return {
      ok: true,
      coords: previousCoords,
      source: 'gps',
      usedFallback: true,
      refreshed: false,
    };
  }

  return {
    ok: false,
    status: 'error',
  };
}

/**
 * Chroni wyszukiwanie czekające na GPS przed podwójnym dotknięciem i wyścigami:
 * - synchronicznie blokuje drugie równoległe wyszukiwanie,
 * - `cancel()` (przy zmianie pól, zamianie miejsc, zmianie godziny lub wyjściu z ekranu)
 *   natychmiast zdejmuje stan oczekiwania i unieważnia spóźniony wynik starego żądania.
 */
export function createPlannerSearchCoordinator(
  onResolvingChange?: (resolving: boolean) => void,
): PlannerSearchCoordinator {
  let seq = 0;
  let resolving = false;

  const setResolving = (next: boolean) => {
    if (resolving !== next) {
      resolving = next;
      onResolvingChange?.(next);
    }
  };

  return {
    isResolving: () => resolving,

    cancel: () => {
      seq += 1;
      setResolving(false);
    },

    resolveLocationForSearch: async (input) => {
      if (resolving) {
        return { outcome: 'ignored_busy' };
      }

      const freshMaxAgeMs = input.freshMaxAgeMs ?? PLANNER_GPS_FRESH_MAX_AGE_MS;
      if (
        hasFreshPlannerLocation(input.location, input.nowMs(), freshMaxAgeMs) &&
        input.location.coords !== null
      ) {
        return {
          outcome: 'resolved',
          result: {
            ok: true,
            coords: input.location.coords,
            source: input.location.source === 'demo' ? 'demo' : 'gps',
            usedFallback: false,
            refreshed: false,
          },
        };
      }

      const mySeq = ++seq;
      setResolving(true);

      try {
        const result = await resolvePlannerLocation(input);
        if (mySeq !== seq) {
          return { outcome: 'cancelled' };
        }
        setResolving(false);
        return { outcome: 'resolved', result };
      } catch {
        if (mySeq !== seq) {
          return { outcome: 'cancelled' };
        }
        setResolving(false);
        return { outcome: 'resolved', result: { ok: false, status: 'error' } };
      }
    },
  };
}
