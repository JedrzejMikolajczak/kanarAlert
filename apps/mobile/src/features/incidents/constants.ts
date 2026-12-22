import type { LatLon } from '@kanaralert/shared';

/** Centrum Poznania (Rondo Kaponiera) — punkt startowy mapy bez zgody na lokalizację. */
export const POZNAN_CENTER: LatLon = {
  lat: 52.4079,
  lon: 16.9125,
};

export const DEFAULT_MAP_DELTA = {
  latitudeDelta: 0.035,
  longitudeDelta: 0.035,
} as const;

export const FOCUSED_MAP_DELTA = {
  latitudeDelta: 0.015,
  longitudeDelta: 0.015,
} as const;

export const INCIDENTS_POLL_INTERVAL_MS = 5_000;
