import type { Journey, PlanRefreshResponse } from '@kanaralert/shared';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { appClock, useApi, type ApiClient } from '../../api';
import {
  computeNextRefreshDelayMs,
  createJourneyRefreshCoordinator,
  isJourneyRefreshable,
  JOURNEY_REFRESH_INTERVAL_MS,
  shouldPollJourneys,
  type JourneyRefreshCoordinator,
} from './journeyRefresh';

const coordinatorByClient = new WeakMap<ApiClient, JourneyRefreshCoordinator>();

function getSharedCoordinator(client: ApiClient): JourneyRefreshCoordinator {
  let existing = coordinatorByClient.get(client);
  if (!existing) {
    existing = createJourneyRefreshCoordinator((body) => client.refreshPlan(body));
    coordinatorByClient.set(client, existing);
  }
  return existing;
}

export type UseJourneysRefreshOptions = {
  /** Lista połączeń do odświeżenia w jednym żądaniu (1–5). */
  readonly journeys: readonly Journey[];
  /** Znacznik czasu (ms z `appClock`) ostatniego udanego pobrania/odświeżenia. */
  readonly lastUpdatedAtMs: number | null;
  /** Wywoływane po udanym odświeżeniu z odpowiedzią i czasem z `appClock`. */
  readonly onRefreshed: (response: PlanRefreshResponse, nowMs: number) => void;
  /** Opcjonalne wywołanie przy błędzie sieci / serwera. */
  readonly onError?: (error: unknown) => void;
  /** Zezwolenie na odświeżanie (np. false podczas ładowania nowego zapytania `/v1/plan`). */
  readonly enabled?: boolean;
  /** Klucz bieżącego wyszukiwania / sesji — spóźnione odpowiedzi z poprzedniego zakresu są odrzucane. */
  readonly scopeKey?: number | string;
};

export type UseJourneysRefreshResult = {
  readonly isRefreshing: boolean;
  readonly refreshError: unknown | null;
  readonly retryRefresh: () => Promise<void>;
  readonly pollingActive: boolean;
};

/**
 * Odświeża podane połączenia jednym żądaniem `POST /v1/plan/refresh` co 30 s:
 * - wyłącznie na widocznym ekranie i przy aktywnej aplikacji,
 * - natychmiast po powrocie na ekran lub z tła,
 * - bez podwójnych równoległych żądań o to samo połączenie,
 * - bez nadpisywania danych przy błędzie sieci.
 */
export function useJourneysRefresh(options: UseJourneysRefreshOptions): UseJourneysRefreshResult {
  const { journeys, lastUpdatedAtMs, onRefreshed, onError, enabled = true, scopeKey } = options;
  const { client } = useApi();
  const isScreenFocused = useIsFocused();
  const [isAppActive, setIsAppActive] = useState<boolean>(() => AppState.currentState === 'active');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<unknown | null>(null);

  useEffect(() => {
    const handleAppStateChange = (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    };
    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, []);

  const journeysRef = useRef(journeys);
  journeysRef.current = journeys;

  const onRefreshedRef = useRef(onRefreshed);
  onRefreshedRef.current = onRefreshed;

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const lastUpdatedAtMsRef = useRef(lastUpdatedAtMs);
  lastUpdatedAtMsRef.current = lastUpdatedAtMs;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hasRefreshableJourneys =
    enabled && journeys.some((journey) => isJourneyRefreshable(journey));
  const isVisible = isScreenFocused && isAppActive;
  const pollingActive = shouldPollJourneys({
    hasRefreshableJourneys,
    isScreenFocused,
    isAppActive,
  });

  // Reset błędu i unieważnienie spóźnionych żądań w locie przy nowym wyszukiwaniu lub zmianie listy.
  const journeysIdentityKey = journeys.map((item) => item.id).join('|');
  const effectiveScopeKey = `${scopeKey ?? ''}|${journeysIdentityKey}`;
  const generationRef = useRef(0);
  const prevScopeKeyRef = useRef(effectiveScopeKey);
  if (prevScopeKeyRef.current !== effectiveScopeKey) {
    prevScopeKeyRef.current = effectiveScopeKey;
    generationRef.current += 1;
  }

  useEffect(() => {
    setRefreshError((prev: unknown) => (prev === null ? prev : null));
  }, [effectiveScopeKey]);

  const runRefresh = useCallback(async () => {
    const currentJourneys = journeysRef.current;
    if (!currentJourneys.some((journey) => isJourneyRefreshable(journey))) {
      return;
    }

    const requestGeneration = generationRef.current;
    const coordinator = getSharedCoordinator(client);
    if (mountedRef.current) {
      setIsRefreshing(true);
    }

    try {
      const response = await coordinator.refresh(currentJourneys);
      if (!mountedRef.current || generationRef.current !== requestGeneration) {
        return;
      }
      if (response !== null) {
        setRefreshError(null);
        onRefreshedRef.current(response, appClock.nowMs());
      }
    } catch (error) {
      if (!mountedRef.current || generationRef.current !== requestGeneration) {
        return;
      }
      setRefreshError(error);
      onErrorRef.current?.(error);
    } finally {
      if (mountedRef.current && generationRef.current === requestGeneration) {
        setIsRefreshing(false);
      }
    }
  }, [client]);

  // Cykliczne odświeżanie co 30 s na widocznym ekranie + natychmiastowe po powrocie z tła/innej zakładki.
  const prevVisibleRef = useRef(isVisible);
  useEffect(() => {
    const returnedToForeground = !prevVisibleRef.current && isVisible;
    prevVisibleRef.current = isVisible;

    if (!pollingActive) {
      return;
    }

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) {
        return;
      }
      timeoutId = setTimeout(() => {
        if (cancelled) {
          return;
        }
        void runRefresh().finally(() => {
          scheduleNext(JOURNEY_REFRESH_INTERVAL_MS);
        });
      }, delayMs);
    };

    if (returnedToForeground) {
      void runRefresh().finally(() => {
        scheduleNext(JOURNEY_REFRESH_INTERVAL_MS);
      });
    } else {
      const initialDelay = computeNextRefreshDelayMs({
        lastUpdatedAtMs: lastUpdatedAtMsRef.current,
        nowMs: appClock.nowMs(),
        intervalMs: JOURNEY_REFRESH_INTERVAL_MS,
      });
      scheduleNext(initialDelay);
    }

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    };
  }, [pollingActive, isVisible, effectiveScopeKey, runRefresh]);

  return {
    isRefreshing,
    refreshError,
    retryRefresh: runRefresh,
    pollingActive,
  };
}
