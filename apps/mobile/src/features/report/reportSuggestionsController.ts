import { haversine, type LatLon, type ReportSuggestionsResponse } from '@kanaralert/shared';
import type { LocationSource, LocationStatus } from '../../api/location';
import {
  CLOCK_REWIND_TOLERANCE_MS,
  GPS_READING_MAX_AGE_MS,
  SUGGESTION_INVALIDATE_DISTANCE_M,
  SUGGESTION_MAX_AGE_MS,
  SUGGESTION_MOVE_THRESHOLD_M,
  SUGGESTION_REFRESH_INTERVAL_MS,
} from './constants';

export type ReportLocationInput = {
  coords: LatLon | null;
  status: LocationStatus;
  source: LocationSource;
  /** Czas (appClock.nowMs()) ostatniego świeżego odczytu GPS; null dla demo lub braku odczytu. */
  gpsReadingAtMs: number | null;
};

export type SuggestionsSnapshot = {
  suggestion: ReportSuggestionsResponse | null;
  fetchedAtMs: number | null;
  fetchedCoords: LatLon | null;
  fetchedSource: LocationSource;
  fetchedGpsReadingAtMs: number | null;
  isLoading: boolean;
  error: unknown;
};

export type SuggestionsControllerDeps = {
  fetchSuggestions: (coords: LatLon) => Promise<ReportSuggestionsResponse>;
  nowMs: () => number;
};

export type SuggestionsController = {
  getState: () => SuggestionsSnapshot;
  subscribe: (listener: (state: SuggestionsSnapshot) => void) => () => void;
  syncLocation: (
    location: ReportLocationInput,
    options?: { force?: boolean; allowFetch?: boolean },
  ) => Promise<void>;
  getFreshSuggestion: (location: ReportLocationInput) => ReportSuggestionsResponse | null;
  getFreshSuggestionSnapshot: (location: ReportLocationInput) => SuggestionsSnapshot | null;
  dispose: () => void;
};

export function isGpsReadingFresh(
  source: LocationSource,
  gpsReadingAtMs: number | null,
  nowMs: number,
): boolean {
  if (source === 'demo') {
    return true;
  }
  if (source !== 'gps' || gpsReadingAtMs === null) {
    return false;
  }
  const ageMs = nowMs - gpsReadingAtMs;
  return ageMs <= GPS_READING_MAX_AGE_MS && ageMs >= -CLOCK_REWIND_TOLERANCE_MS;
}

export function isSuggestionFresh(
  fetchedAtMs: number | null,
  fetchedCoords: LatLon | null,
  currentCoords: LatLon | null,
  nowMs: number,
  options?: {
    fetchedSource?: LocationSource;
    fetchedGpsReadingAtMs?: number | null;
    isRefreshingLocation?: boolean;
  },
): boolean {
  if (fetchedAtMs === null || fetchedCoords === null) {
    return false;
  }
  const ageMs = nowMs - fetchedAtMs;
  if (ageMs > SUGGESTION_MAX_AGE_MS || ageMs < -CLOCK_REWIND_TOLERANCE_MS) {
    return false;
  }

  const fetchedSource = options?.fetchedSource ?? 'demo';
  if (
    fetchedSource === 'gps' &&
    !isGpsReadingFresh('gps', options?.fetchedGpsReadingAtMs ?? null, nowMs)
  ) {
    return false;
  }

  // Podczas odświeżania GPS (`status === 'loading'`) nie kasujemy ważnej podpowiedzi
  if (currentCoords === null) {
    return options?.isRefreshingLocation === true;
  }

  const movedM = haversine(fetchedCoords, currentCoords);
  if (movedM >= SUGGESTION_INVALIDATE_DISTANCE_M) {
    return false;
  }
  return true;
}

export function shouldFetchSuggestion(
  state: Pick<
    SuggestionsSnapshot,
    'fetchedAtMs' | 'fetchedCoords' | 'fetchedSource' | 'fetchedGpsReadingAtMs'
  >,
  location: ReportLocationInput,
  nowMs: number,
): boolean {
  if (location.coords === null) {
    return false;
  }
  if (!isGpsReadingFresh(location.source, location.gpsReadingAtMs, nowMs)) {
    return false;
  }
  if (state.fetchedAtMs === null || state.fetchedCoords === null) {
    return true;
  }
  if (
    !isSuggestionFresh(state.fetchedAtMs, state.fetchedCoords, location.coords, nowMs, {
      fetchedSource: state.fetchedSource,
      fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
    })
  ) {
    return true;
  }
  const ageMs = nowMs - state.fetchedAtMs;
  if (ageMs >= SUGGESTION_REFRESH_INTERVAL_MS) {
    return true;
  }
  const movedM = haversine(state.fetchedCoords, location.coords);
  if (movedM >= SUGGESTION_MOVE_THRESHOLD_M) {
    return true;
  }
  return false;
}

const EMPTY_CACHE = {
  suggestion: null,
  fetchedAtMs: null,
  fetchedCoords: null,
  fetchedSource: 'none' as LocationSource,
  fetchedGpsReadingAtMs: null,
};

/**
 * Kontroler podpowiedzi pobieranych w tle (przed otwarciem arkusza „Zgłoś”).
 * - Nie umieszcza współrzędnych w logach ani kluczach zapytań.
 * - Odrzuca spóźnione odpowiedzi (numer sekwencji).
 * - Odświeżanie GPS w toku (`status === 'loading'`) nie kasuje ważnej podpowiedzi.
 * - Zbyt stary odczyt GPS (np. po powrocie z tła) unieważnia podpowiedź i nie służy do nowego zapytania.
 */
export function createSuggestionsController(
  deps: SuggestionsControllerDeps,
): SuggestionsController {
  let state: SuggestionsSnapshot = {
    ...EMPTY_CACHE,
    isLoading: false,
    error: null,
  };
  let requestSeq = 0;
  let inFlightCoords: LatLon | null = null;
  let disposed = false;
  const listeners = new Set<(next: SuggestionsSnapshot) => void>();

  function setState(next: SuggestionsSnapshot): void {
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  }

  return {
    getState: () => state,

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    syncLocation: async (location, options = {}) => {
      if (disposed) {
        return;
      }
      const allowFetch = options.allowFetch ?? true;
      const force = options.force ?? false;
      const now = deps.nowMs();

      // Odświeżanie GPS w toku: zachowaj podpowiedź, jeśli nadal mieści się w limicie wieku
      if (location.status === 'loading') {
        const stillFreshWhileLoading = isSuggestionFresh(
          state.fetchedAtMs,
          state.fetchedCoords,
          null,
          now,
          {
            fetchedSource: state.fetchedSource,
            fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
            isRefreshingLocation: true,
          },
        );
        if (!stillFreshWhileLoading && (state.suggestion !== null || state.fetchedAtMs !== null)) {
          setState({
            ...state,
            ...EMPTY_CACHE,
          });
        }
        return;
      }

      // Faktyczna utrata lokalizacji (odmowa, wyłączony GPS, błąd)
      if (location.coords === null) {
        requestSeq += 1;
        inFlightCoords = null;
        if (
          state.suggestion !== null ||
          state.fetchedAtMs !== null ||
          state.isLoading ||
          state.error !== null
        ) {
          setState({
            ...EMPTY_CACHE,
            isLoading: false,
            error: null,
          });
        }
        return;
      }

      // Zbyt stary odczyt GPS (np. po powrocie z tła zanim przyjdzie nowy odczyt):
      // unieważniamy starą podpowiedź i NIE pytamy serwera o stare współrzędne.
      if (!isGpsReadingFresh(location.source, location.gpsReadingAtMs, now)) {
        requestSeq += 1;
        inFlightCoords = null;
        if (state.suggestion !== null || state.fetchedAtMs !== null || state.isLoading) {
          setState({
            ...state,
            ...EMPTY_CACHE,
            isLoading: false,
          });
        }
        return;
      }

      // Jeśli obecna podpowiedź jest już przestarzała lub za daleko, unieważniamy ją od razu
      const hasValidCache = isSuggestionFresh(
        state.fetchedAtMs,
        state.fetchedCoords,
        location.coords,
        now,
        {
          fetchedSource: state.fetchedSource,
          fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
        },
      );

      if (!hasValidCache && (state.suggestion !== null || state.fetchedAtMs !== null)) {
        setState({
          ...state,
          ...EMPTY_CACHE,
        });
      }

      if (!allowFetch) {
        return;
      }

      if (
        !force &&
        state.isLoading &&
        inFlightCoords !== null &&
        haversine(inFlightCoords, location.coords) < SUGGESTION_MOVE_THRESHOLD_M
      ) {
        return;
      }

      if (!force && !shouldFetchSuggestion(state, location, now)) {
        return;
      }

      const seq = ++requestSeq;
      const requestedCoords: LatLon = { lat: location.coords.lat, lon: location.coords.lon };
      const requestedSource = location.source;
      const requestedGpsReadingAtMs = location.gpsReadingAtMs;
      inFlightCoords = requestedCoords;

      setState({
        ...state,
        isLoading: true,
        error: null,
      });

      try {
        const result = await deps.fetchSuggestions(requestedCoords);
        if (disposed || seq !== requestSeq) {
          return;
        }
        inFlightCoords = null;
        setState({
          suggestion: result,
          fetchedAtMs: deps.nowMs(),
          fetchedCoords: requestedCoords,
          fetchedSource: requestedSource,
          fetchedGpsReadingAtMs: requestedGpsReadingAtMs,
          isLoading: false,
          error: null,
        });
      } catch (err) {
        if (disposed || seq !== requestSeq) {
          return;
        }
        inFlightCoords = null;
        setState({
          ...state,
          isLoading: false,
          error: err,
        });
      }
    },

    getFreshSuggestion: (location) => {
      if (state.suggestion === null) {
        return null;
      }
      const now = deps.nowMs();
      if (location.status === 'loading') {
        return isSuggestionFresh(state.fetchedAtMs, state.fetchedCoords, null, now, {
          fetchedSource: state.fetchedSource,
          fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
          isRefreshingLocation: true,
        })
          ? state.suggestion
          : null;
      }
      if (location.coords === null) {
        return null;
      }
      if (!isGpsReadingFresh(location.source, location.gpsReadingAtMs, now)) {
        return null;
      }
      if (
        !isSuggestionFresh(state.fetchedAtMs, state.fetchedCoords, location.coords, now, {
          fetchedSource: state.fetchedSource,
          fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
        })
      ) {
        return null;
      }
      return state.suggestion;
    },

    getFreshSuggestionSnapshot: (location) => {
      if (state.suggestion === null || state.fetchedAtMs === null) {
        return null;
      }
      const now = deps.nowMs();
      if (location.status === 'loading') {
        return isSuggestionFresh(state.fetchedAtMs, state.fetchedCoords, null, now, {
          fetchedSource: state.fetchedSource,
          fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
          isRefreshingLocation: true,
        })
          ? state
          : null;
      }
      if (location.coords === null) {
        return null;
      }
      if (!isGpsReadingFresh(location.source, location.gpsReadingAtMs, now)) {
        return null;
      }
      if (
        !isSuggestionFresh(state.fetchedAtMs, state.fetchedCoords, location.coords, now, {
          fetchedSource: state.fetchedSource,
          fetchedGpsReadingAtMs: state.fetchedGpsReadingAtMs,
        })
      ) {
        return null;
      }
      return state;
    },

    dispose: () => {
      disposed = true;
      requestSeq += 1;
      inFlightCoords = null;
      listeners.clear();
    },
  };
}
