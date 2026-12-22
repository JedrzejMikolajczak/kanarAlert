import type { LatLon } from '@kanaralert/shared';

export type LocationStatus = 'loading' | 'granted' | 'denied' | 'unavailable' | 'error';

export type LocationSource = 'demo' | 'gps' | 'none';

export type LocationState = {
  readonly status: LocationStatus;
  readonly coords: LatLon | null;
  readonly source: LocationSource;
};

export type GpsLocationSnapshot = {
  readonly status: LocationStatus;
  readonly coords: LatLon | null;
};

/**
 * Wybiera źródło lokalizacji:
 * - gdy demoLocation != null, zwraca je od razu bez pytania o uprawnienia GPS,
 * - w przeciwnym razie używa stanu GPS (nigdy nie blokuje ekranu).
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

  if (gpsState.status === 'granted' && gpsState.coords !== null) {
    return {
      status: 'granted',
      coords: gpsState.coords,
      source: 'gps',
    };
  }

  return {
    status: gpsState.status === 'granted' ? 'error' : gpsState.status,
    coords: null,
    source: 'none',
  };
}
