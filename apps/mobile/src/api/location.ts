import type { LatLon } from '@kanaralert/shared';

export type LocationStatus = 'loading' | 'granted' | 'denied' | 'unavailable' | 'error';

export type LocationSource = 'demo' | 'gps' | 'none';

/**
 * Maksymalny wiek ostatniego odczytu GPS (5 min), przez który poprzednia pozycja
 * pozostaje dostępna jako zapasowa po błędzie lub przekroczeniu limitu czasu odświeżenia.
 */
export const GPS_RECENT_FALLBACK_MAX_AGE_MS = 5 * 60_000;

/**
 * Tolerancja cofnięcia zegara (np. po restarcie serwera demo).
 */
export const LOCATION_CLOCK_REWIND_TOLERANCE_MS = 5_000;

export type LocationState = {
  readonly status: LocationStatus;
  readonly coords: LatLon | null;
  readonly source: LocationSource;
  readonly updatedAtMs?: number | null;
};

export type GpsLocationSnapshot = {
  readonly status: LocationStatus;
  readonly coords: LatLon | null;
  readonly updatedAtMs?: number | null;
};

export type RefreshLocationOptions = {
  readonly timeoutMs?: number;
};

export type GpsFetchOutcome =
  | { readonly kind: 'granted'; readonly coords: LatLon; readonly updatedAtMs: number }
  | { readonly kind: 'denied' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error' }
  | { readonly kind: 'timeout' };

export type GpsProviderDeps = {
  readonly hasServicesEnabled: () => Promise<boolean>;
  readonly requestPermission: () => Promise<boolean>;
  readonly getCurrentPosition: () => Promise<LatLon>;
  readonly nowMs: () => number;
};

/**
 * Sprawdza, czy odczyt GPS mieści się w dopuszczalnym wieku względem podanego zegara
 * (z tolerancją drobnego cofnięcia zegara po synchronizacji z serwerem).
 */
export function isGpsReadingWithinAge(
  updatedAtMs: number | null | undefined,
  nowMs: number,
  maxAgeMs: number,
  rewindToleranceMs: number = LOCATION_CLOCK_REWIND_TOLERANCE_MS,
): boolean {
  if (updatedAtMs === null || updatedAtMs === undefined || !Number.isFinite(updatedAtMs)) {
    return false;
  }
  const ageMs = nowMs - updatedAtMs;
  return ageMs <= maxAgeMs && ageMs >= -rewindToleranceMs;
}

/**
 * Wylicza stan GPS po nieudanym odświeżeniu (błąd lub przekroczenie limitu czasu):
 * zachowuje ostatnią niedawną pozycję (do 5 min), zamiast kasować ją bez potrzeby.
 */
export function reduceGpsRefreshFailure(
  previous: GpsLocationSnapshot,
  nowMs: number,
  maxAgeMs: number = GPS_RECENT_FALLBACK_MAX_AGE_MS,
): GpsLocationSnapshot {
  if (previous.coords !== null && isGpsReadingWithinAge(previous.updatedAtMs, nowMs, maxAgeMs)) {
    return {
      status: 'error',
      coords: previous.coords,
      updatedAtMs: previous.updatedAtMs ?? null,
    };
  }

  return {
    status: 'error',
    coords: null,
    updatedAtMs: null,
  };
}

/**
 * Zamienia wynik odczytu GPS na kolejny snapshot stanu.
 * Odmowa uprawnień lub wyłączone usługi zawsze czyszczą zapamiętane współrzędne.
 */
export function applyGpsFetchOutcome(
  previous: GpsLocationSnapshot,
  outcome: GpsFetchOutcome,
  nowMs: number,
  fallbackMaxAgeMs: number = GPS_RECENT_FALLBACK_MAX_AGE_MS,
): GpsLocationSnapshot {
  switch (outcome.kind) {
    case 'granted':
      return {
        status: 'granted',
        coords: outcome.coords,
        updatedAtMs: outcome.updatedAtMs,
      };
    case 'denied':
      return {
        status: 'denied',
        coords: null,
        updatedAtMs: null,
      };
    case 'unavailable':
      return {
        status: 'unavailable',
        coords: null,
        updatedAtMs: null,
      };
    case 'error':
    case 'timeout':
      return reduceGpsRefreshFailure(previous, nowMs, fallbackMaxAgeMs);
  }
}

/**
 * Wykonuje pojedynczy odczyt GPS (usługi → zgoda → pozycja), bez logowania współrzędnych.
 */
export async function fetchGpsPosition(deps: GpsProviderDeps): Promise<GpsFetchOutcome> {
  try {
    const servicesEnabled = await deps.hasServicesEnabled();
    if (!servicesEnabled) {
      return { kind: 'unavailable' };
    }

    const granted = await deps.requestPermission();
    if (!granted) {
      return { kind: 'denied' };
    }

    const coords = await deps.getCurrentPosition();
    return {
      kind: 'granted',
      coords,
      updatedAtMs: deps.nowMs(),
    };
  } catch {
    return { kind: 'error' };
  }
}

/**
 * Czeka na obietnicę odczytu GPS z opcjonalnym limitem czasu.
 * Zawsze sprząta timer po rozstrzygnięciu.
 */
export async function raceGpsFetchWithTimeout(
  fetchPromise: Promise<GpsFetchOutcome>,
  timeoutMs?: number,
): Promise<GpsFetchOutcome> {
  if (timeoutMs === undefined || timeoutMs <= 0) {
    return fetchPromise;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<GpsFetchOutcome>((resolve) => {
    timer = setTimeout(() => {
      timer = null;
      resolve({ kind: 'timeout' });
    }, timeoutMs);
  });

  try {
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * Wybiera źródło lokalizacji:
 * - gdy demoLocation != null, zwraca je od razu bez pytania o uprawnienia GPS,
 * - dla stanu 'granted' oraz podczas odświeżania/chwilowego błędu z niedawnym odczytem
 *   udostępnia zapamiętane współrzędne GPS wraz z czasem odczytu,
 * - przy 'denied' i 'unavailable' zawsze czyści współrzędne (nigdy nie blokuje ekranu).
 */
export function resolveLocationSource(
  demoLocation: LatLon | null | undefined,
  gpsState: GpsLocationSnapshot,
): LocationState {
  if (demoLocation !== null && demoLocation !== undefined) {
    return {
      status: 'granted',
      coords: demoLocation,
      source: 'demo',
    };
  }

  const hasUpdatedAt = gpsState.updatedAtMs !== undefined;

  if (gpsState.status === 'granted' && gpsState.coords !== null) {
    return hasUpdatedAt
      ? {
          status: 'granted',
          coords: gpsState.coords,
          source: 'gps',
          updatedAtMs: gpsState.updatedAtMs,
        }
      : {
          status: 'granted',
          coords: gpsState.coords,
          source: 'gps',
        };
  }

  if ((gpsState.status === 'loading' || gpsState.status === 'error') && gpsState.coords !== null) {
    return hasUpdatedAt
      ? {
          status: gpsState.status,
          coords: gpsState.coords,
          source: 'gps',
          updatedAtMs: gpsState.updatedAtMs,
        }
      : {
          status: gpsState.status,
          coords: gpsState.coords,
          source: 'gps',
        };
  }

  return hasUpdatedAt
    ? {
        status: gpsState.status === 'granted' ? 'error' : gpsState.status,
        coords: null,
        source: 'none',
        updatedAtMs: null,
      }
    : {
        status: gpsState.status === 'granted' ? 'error' : gpsState.status,
        coords: null,
        source: 'none',
      };
}
