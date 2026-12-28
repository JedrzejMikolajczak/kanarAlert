import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import type { LatLon } from '@kanaralert/shared';
import { useAppConfig } from './ApiProvider';
import { appClock } from './clock';
import {
  applyGpsFetchOutcome,
  fetchGpsPosition,
  raceGpsFetchWithTimeout,
  resolveLocationSource,
  type GpsFetchOutcome,
  type GpsLocationSnapshot,
  type LocationState,
  type RefreshLocationOptions,
} from './location';

export type UseLocationResult = LocationState & {
  refresh: (options?: RefreshLocationOptions) => Promise<LocationState>;
};

/**
 * Hook lokalizacji (wyłącznie podczas używania aplikacji):
 * - gdy demoLocation != null, zwraca je od razu i nie pyta o uprawnienia GPS,
 * - automatyczne pobranie GPS wykonuje się najwyżej raz (kolejne ponowienia /v1/config go nie powtarzają),
 * - ręczne `refresh(options?)` ponawia odczyt GPS (z opcjonalnym `timeoutMs`),
 *   nie kasuje poprzedniej niedawnej pozycji przy chwilowym błędzie/limicie czasu,
 * - nigdy nie loguje współrzędnych.
 */
export function useLocation(demoLocationOverride?: LatLon | null): UseLocationResult {
  const { config, hasSettled } = useAppConfig();
  const hasOverride = demoLocationOverride !== undefined;
  const effectiveDemoLocation = hasOverride ? demoLocationOverride : (config?.demoLocation ?? null);
  const waitingForConfig = !hasOverride && !hasSettled;

  const mountedRef = useRef(true);
  const hasAutoRequestedGpsRef = useRef(false);
  const requestSeqRef = useRef(0);
  const inFlightRef = useRef<{ seq: number; promise: Promise<GpsFetchOutcome> } | null>(null);

  const [gpsState, setGpsState] = useState<GpsLocationSnapshot>({
    status: 'loading',
    coords: null,
    updatedAtMs: null,
  });
  const gpsStateRef = useRef<GpsLocationSnapshot>(gpsState);
  gpsStateRef.current = gpsState;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const commitGpsState = useCallback((next: GpsLocationSnapshot): GpsLocationSnapshot => {
    gpsStateRef.current = next;
    if (mountedRef.current) {
      setGpsState(next);
    }
    return next;
  }, []);

  const requestGpsLocation = useCallback(
    async (options?: RefreshLocationOptions): Promise<LocationState> => {
      if (effectiveDemoLocation !== null) {
        return resolveLocationSource(effectiveDemoLocation, gpsStateRef.current);
      }

      let active = inFlightRef.current;
      if (!active) {
        const seq = ++requestSeqRef.current;
        const prev = gpsStateRef.current;
        commitGpsState({
          status: 'loading',
          coords: prev.coords,
          updatedAtMs: prev.updatedAtMs ?? null,
        });

        const fetchPromise = fetchGpsPosition({
          hasServicesEnabled: () => Location.hasServicesEnabledAsync(),
          requestPermission: async () => {
            const permission = await Location.requestForegroundPermissionsAsync();
            return permission.status === Location.PermissionStatus.GRANTED;
          },
          getCurrentPosition: async () => {
            const position = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            });
            return {
              lat: position.coords.latitude,
              lon: position.coords.longitude,
            };
          },
          nowMs: () => appClock.nowMs(),
        }).then((outcome) => {
          if (inFlightRef.current?.seq === seq) {
            inFlightRef.current = null;
          }
          // Jeśli w międzyczasie nie ruszyło nowsze odświeżenie, zapisujemy spóźniony
          // wynik (np. świeżą pozycję albo odebranie zgody) dla kolejnych wywołań.
          if (seq === requestSeqRef.current) {
            commitGpsState(applyGpsFetchOutcome(gpsStateRef.current, outcome, appClock.nowMs()));
          }
          return outcome;
        });

        active = { seq, promise: fetchPromise };
        inFlightRef.current = active;
      }

      const outcome = await raceGpsFetchWithTimeout(active.promise, options?.timeoutMs);

      if (outcome.kind === 'timeout') {
        if (inFlightRef.current?.seq === active.seq) {
          inFlightRef.current = null;
        }
        const fallbackSnapshot = applyGpsFetchOutcome(
          gpsStateRef.current,
          outcome,
          appClock.nowMs(),
        );
        if (active.seq === requestSeqRef.current) {
          commitGpsState(fallbackSnapshot);
        }
        return resolveLocationSource(null, fallbackSnapshot);
      }

      return resolveLocationSource(null, gpsStateRef.current);
    },
    [effectiveDemoLocation, commitGpsState],
  );

  useEffect(() => {
    if (waitingForConfig || effectiveDemoLocation !== null || hasAutoRequestedGpsRef.current) {
      return;
    }
    hasAutoRequestedGpsRef.current = true;
    void requestGpsLocation();
  }, [waitingForConfig, effectiveDemoLocation, requestGpsLocation]);

  if (waitingForConfig) {
    return {
      status: 'loading',
      coords: null,
      source: 'none',
      updatedAtMs: null,
      refresh: requestGpsLocation,
    };
  }

  const resolved = resolveLocationSource(effectiveDemoLocation, gpsState);
  return {
    ...resolved,
    refresh: requestGpsLocation,
  };
}
