import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import type { LatLon } from '@kanaralert/shared';
import { useAppConfig } from './ApiProvider';
import { resolveLocationSource, type GpsLocationSnapshot, type LocationState } from './location';

export type UseLocationResult = LocationState & {
  refresh: () => Promise<void>;
};

/**
 * Hook lokalizacji (wyłącznie podczas używania aplikacji):
 * - gdy demoLocation != null, zwraca je i nie pyta o uprawnienia GPS,
 * - automatyczne pobranie GPS wykonuje się najwyżej raz (kolejne ponowienia /v1/config go nie powtarzają),
 * - ręczne `refresh()` zawsze ponawia odczyt GPS,
 * - nigdy nie loguje współrzędnych.
 */
export function useLocation(demoLocationOverride?: LatLon | null): UseLocationResult {
  const { config, hasSettled } = useAppConfig();
  const hasOverride = demoLocationOverride !== undefined;
  const effectiveDemoLocation = hasOverride ? demoLocationOverride : (config?.demoLocation ?? null);
  const waitingForConfig = !hasOverride && !hasSettled;

  const hasAutoRequestedGpsRef = useRef(false);
  const [gpsState, setGpsState] = useState<GpsLocationSnapshot>({
    status: 'loading',
    coords: null,
  });

  const requestGpsLocation = useCallback(async () => {
    if (effectiveDemoLocation !== null) {
      return;
    }

    setGpsState((prev) => ({
      status: 'loading',
      coords: prev.coords,
    }));

    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        setGpsState({ status: 'unavailable', coords: null });
        return;
      }

      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== Location.PermissionStatus.GRANTED) {
        setGpsState({ status: 'denied', coords: null });
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setGpsState({
        status: 'granted',
        coords: {
          lat: position.coords.latitude,
          lon: position.coords.longitude,
        },
      });
    } catch {
      setGpsState({ status: 'error', coords: null });
    }
  }, [effectiveDemoLocation]);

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
      refresh: requestGpsLocation,
    };
  }

  const resolved = resolveLocationSource(effectiveDemoLocation, gpsState);
  return {
    ...resolved,
    refresh: requestGpsLocation,
  };
}
