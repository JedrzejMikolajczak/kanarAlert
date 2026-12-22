import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { appClock, useApi, useStickyQueryState } from '../../api';
import {
  assignDepartureKeys,
  DEPARTURES_FETCH_LIMIT,
  DEPARTURES_POLL_INTERVAL_MS,
  DEPARTURES_TICK_INTERVAL_MS,
  formatDepartureCountdown,
  shouldPollDepartures,
  type DepartureCountdown,
  type KeyedDeparture,
} from './departuresLogic';

export type VisibleDepartureItem = KeyedDeparture & {
  readonly countdown: Exclude<DepartureCountdown, { kind: 'departed' }>;
};

export function useDeparturesBoard(stopGroupId: string) {
  const { client } = useApi();
  const isScreenFocused = useIsFocused();
  const [isAppActive, setIsAppActive] = useState<boolean>(() => AppState.currentState === 'active');

  useEffect(() => {
    const handleAppStateChange = (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    };
    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, []);

  const pollingActive = shouldPollDepartures({
    hasSelectedStop: Boolean(stopGroupId),
    isScreenFocused,
    isAppActive,
  });

  const query = useQuery({
    queryKey: ['departures', stopGroupId] as const,
    queryFn: () => client.getStopDepartures(stopGroupId, { limit: DEPARTURES_FETCH_LIMIT }),
    enabled: Boolean(stopGroupId),
    staleTime: 0,
    refetchInterval: pollingActive ? DEPARTURES_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });

  const sticky = useStickyQueryState(query);
  const { refetch } = query;

  // Natychmiastowe odświeżenie po powrocie na zakładkę lub na pierwszy plan aplikacji.
  const prevPollingActiveRef = useRef(pollingActive);
  useEffect(() => {
    const resumed = !prevPollingActiveRef.current && pollingActive;
    prevPollingActiveRef.current = pollingActive;
    if (resumed) {
      void refetch();
    }
  }, [pollingActive, refetch]);

  // Lokalny zegar odświeżający „za X min” pomiędzy 15-sekundowymi zapytaniami do API.
  const [nowMs, setNowMs] = useState<number>(() => appClock.nowMs());

  useEffect(() => {
    setNowMs(appClock.nowMs());
  }, [query.dataUpdatedAt]);

  useEffect(() => {
    if (!pollingActive) {
      return;
    }
    setNowMs(appClock.nowMs());
    const interval = setInterval(() => {
      setNowMs(appClock.nowMs());
    }, DEPARTURES_TICK_INTERVAL_MS);
    return () => {
      clearInterval(interval);
    };
  }, [pollingActive]);

  const visibleDepartures = useMemo<VisibleDepartureItem[]>(() => {
    const raw = sticky.data?.departures;
    if (!raw || raw.length === 0) {
      return [];
    }
    const keyed = assignDepartureKeys(raw);
    const items: VisibleDepartureItem[] = [];
    for (const entry of keyed) {
      const countdown = formatDepartureCountdown(entry.departure.expectedAt, nowMs);
      if (countdown.kind !== 'departed') {
        items.push({
          ...entry,
          countdown,
        });
      }
    }
    return items;
  }, [sticky.data?.departures, nowMs]);

  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const hasRefreshError = Boolean(sticky.data && query.error);

  return {
    stop: sticky.data?.stop ?? null,
    departures: visibleDepartures,
    isInitialLoading: sticky.isInitialLoading,
    isRetrying: sticky.isRetrying,
    isRefreshing: query.isFetching && !sticky.isInitialLoading,
    error: sticky.error,
    hasRefreshError,
    pollingActive,
    retry,
  };
}
