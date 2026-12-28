import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Incident, IncidentsResponse, LineSummary } from '@kanaralert/shared';
import { appClock, useApi, useStickyQueryState } from '../../api';
import { useAuth } from '../auth';
import { INCIDENTS_POLL_INTERVAL_MS } from './constants';
import {
  buildIncidentDetailQueryKey,
  buildIncidentsQuery,
  buildIncidentsQueryKey,
  type IncidentFilterState,
} from './incidentFilters';
import { resolveIncidentsViewState, type IncidentsViewState } from './incidentViewState';
import {
  getIncidentDetailRefetchInterval,
  shouldPollIncidents,
  shouldRefetchOnVisibilityChange,
  type AppVisibilityState,
  type PollingConditionInput,
} from './polling';
import { createVoteSyncTracker } from './voteMerge';

function toVisibilityState(state: AppStateStatus | string | null | undefined): AppVisibilityState {
  if (
    state === 'active' ||
    state === 'background' ||
    state === 'inactive' ||
    state === 'unknown' ||
    state === 'extension'
  ) {
    return state;
  }
  return 'unknown';
}

export type UseIncidentsDataResult = {
  viewState: IncidentsViewState;
  listError: unknown;
  lines: LineSummary[];
  isPollingActive: boolean;
  isRefetching: boolean;
  refetchList: () => Promise<void>;
  selectedIncident: Incident | null;
  isSelectedDetailLoading: boolean;
  selectedDetailError: unknown;
  refetchSelectedDetail: () => Promise<void>;
  applyVoteResult: (updated: Incident) => void;
  refreshIncidentDetail: (incidentId: string) => Promise<void>;
  clockTickMs: number;
};

export function useIncidentsData(
  filters: IncidentFilterState,
  selectedIncidentId: string | null,
): UseIncidentsDataResult {
  const { client } = useApi();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [isScreenFocused, setIsScreenFocused] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      return () => {
        setIsScreenFocused(false);
      };
    }, []),
  );

  const [appState, setAppState] = useState<AppVisibilityState>(() =>
    toVisibilityState(AppState.currentState),
  );

  // Odświeżanie etykiety czasu do wygaśnięcia co 15 s (bez wpływu na mapę)
  const [clockTickMs, setClockTickMs] = useState<number>(() => appClock.nowMs());

  const trackerRef = useRef(createVoteSyncTracker());

  // Poprzednie zgłoszenia tego samego użytkownika (czyszczone przy zmianie konta, aby nie mieszać myVote/isMine)
  const lastResolvedIncidentsRef = useRef<Incident[]>([]);

  // Po zmianie konta (logowanie / wylogowanie) czyścimy lokalne nakładki głosów i poprzednie zgłoszenia
  const previousUserIdRef = useRef<string | null>(user?.id ?? null);
  const currentUserId = user?.id ?? null;
  if (previousUserIdRef.current !== currentUserId) {
    previousUserIdRef.current = currentUserId;
    trackerRef.current.clear();
    lastResolvedIncidentsRef.current = [];
  }

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setAppState(toVisibilityState(nextState));
    });
    return () => {
      subscription.remove();
    };
  }, []);

  const visibility: PollingConditionInput = useMemo(
    () => ({ isScreenFocused, appState }),
    [isScreenFocused, appState],
  );
  const isPollingActive = shouldPollIncidents(visibility);

  useEffect(() => {
    if (!isPollingActive) {
      return;
    }
    setClockTickMs(appClock.nowMs());
    const interval = setInterval(() => {
      setClockTickMs(appClock.nowMs());
    }, 15_000);
    return () => {
      clearInterval(interval);
    };
  }, [isPollingActive]);

  const queryParams = useMemo(() => buildIncidentsQuery(filters), [filters]);
  const listQueryKey = useMemo(() => buildIncidentsQueryKey(filters), [filters]);

  const incidentsQuery = useQuery<IncidentsResponse>({
    queryKey: listQueryKey,
    queryFn: async () => {
      const fetchStartSeq = trackerRef.current.beginFetch();
      const response = await client.getIncidents(queryParams);
      return {
        incidents: trackerRef.current.mergeList(response.incidents, fetchStartSeq),
      };
    },
    refetchInterval: isPollingActive ? INCIDENTS_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
  });

  const linesQuery = useQuery({
    queryKey: ['lines'] as const,
    queryFn: () => client.getLines(),
    staleTime: 5 * 60_000,
  });

  const incidents = useMemo(
    () => incidentsQuery.data?.incidents ?? [],
    [incidentsQuery.data?.incidents],
  );

  const selectedFromList = useMemo(() => {
    if (!selectedIncidentId) {
      return null;
    }
    return incidents.find((item) => item.id === selectedIncidentId) ?? null;
  }, [incidents, selectedIncidentId]);

  const shouldFetchDetailById = selectedIncidentId !== null && selectedFromList === null;

  const detailQuery = useQuery<Incident>({
    queryKey: buildIncidentDetailQueryKey(selectedIncidentId ?? ''),
    queryFn: async () => {
      const fetchStartSeq = trackerRef.current.beginFetch();
      const detail = await client.getIncident(selectedIncidentId!);
      return trackerRef.current.mergeDetail(detail, fetchStartSeq);
    },
    enabled: shouldFetchDetailById,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: (query) =>
      getIncidentDetailRefetchInterval({
        isPollingActive,
        isDetailEnabled: shouldFetchDetailById,
        status: query.state.data?.status,
      }),
    refetchIntervalInBackground: false,
    retry: false,
  });

  // Natychmiastowe odświeżenie szczegółów, gdy zgłoszenie właśnie zniknęło z aktywnej listy
  const prevDetailEnabledRef = useRef(shouldFetchDetailById);
  useEffect(() => {
    const justEnabled = !prevDetailEnabledRef.current && shouldFetchDetailById;
    prevDetailEnabledRef.current = shouldFetchDetailById;
    if (justEnabled) {
      void detailQuery.refetch();
    }
  }, [shouldFetchDetailById, detailQuery]);

  // Natychmiastowe odświeżenie po powrocie na zakładkę Mapa lub z tła
  const prevVisibilityRef = useRef<PollingConditionInput>(visibility);
  useEffect(() => {
    const prev = prevVisibilityRef.current;
    prevVisibilityRef.current = visibility;

    if (shouldRefetchOnVisibilityChange(prev, visibility)) {
      setClockTickMs(appClock.nowMs());
      void incidentsQuery.refetch();
      if (shouldFetchDetailById) {
        void detailQuery.refetch();
      }
    }
  }, [visibility, incidentsQuery, detailQuery, shouldFetchDetailById]);

  const applyVoteResult = useCallback(
    (updated: Incident) => {
      trackerRef.current.recordVote(updated);

      queryClient.setQueryData<Incident>(buildIncidentDetailQueryKey(updated.id), updated);

      queryClient.setQueriesData<IncidentsResponse>({ queryKey: ['incidents', 'list'] }, (prev) => {
        if (!prev) {
          return prev;
        }
        if (updated.status !== 'active') {
          return {
            incidents: prev.incidents.filter((item) => item.id !== updated.id),
          };
        }
        const exists = prev.incidents.some((item) => item.id === updated.id);
        if (!exists) {
          return prev;
        }
        return {
          incidents: prev.incidents.map((item) => (item.id === updated.id ? updated : item)),
        };
      });
    },
    [queryClient],
  );

  const refreshIncidentDetail = useCallback(
    async (incidentId: string) => {
      try {
        const fetchStartSeq = trackerRef.current.beginFetch();
        const fresh = await client.getIncident(incidentId);
        const merged = trackerRef.current.mergeDetail(fresh, fetchStartSeq);
        queryClient.setQueryData<Incident>(buildIncidentDetailQueryKey(incidentId), merged);
        if (merged.status !== 'active') {
          queryClient.setQueriesData<IncidentsResponse>(
            { queryKey: ['incidents', 'list'] },
            (prev) =>
              prev ? { incidents: prev.incidents.filter((item) => item.id !== incidentId) } : prev,
          );
        }
      } catch {
        void queryClient.invalidateQueries({
          queryKey: buildIncidentDetailQueryKey(incidentId),
        });
      }
    },
    [client, queryClient],
  );

  if (incidentsQuery.data !== undefined) {
    lastResolvedIncidentsRef.current = incidentsQuery.data.incidents;
  }

  const stickyState = useStickyQueryState({
    data: incidentsQuery.data,
    error: incidentsQuery.error,
    isPending: incidentsQuery.isPending,
    isFetching: incidentsQuery.isFetching,
  });

  const previousIncidentsForPreview = lastResolvedIncidentsRef.current;

  const viewState = useMemo(
    () =>
      resolveIncidentsViewState({
        data: incidentsQuery.data,
        isPending: incidentsQuery.isPending,
        isFetching: incidentsQuery.isFetching,
        error: incidentsQuery.data === undefined ? stickyState.error : incidentsQuery.error,
        previousIncidents: previousIncidentsForPreview,
        filters,
      }),
    [
      incidentsQuery.data,
      incidentsQuery.isPending,
      incidentsQuery.isFetching,
      incidentsQuery.error,
      stickyState.error,
      previousIncidentsForPreview,
      filters,
    ],
  );

  const selectedIncident = useMemo(() => {
    if (!selectedIncidentId) {
      return null;
    }
    if (selectedFromList) {
      return selectedFromList;
    }
    const overlay = trackerRef.current.getOverlay(selectedIncidentId);
    if (detailQuery.data) {
      return detailQuery.data;
    }
    if (overlay) {
      return overlay.incident;
    }
    return null;
  }, [selectedIncidentId, selectedFromList, detailQuery.data]);

  const refetchList = useCallback(async () => {
    setClockTickMs(appClock.nowMs());
    await incidentsQuery.refetch();
  }, [incidentsQuery]);

  const refetchSelectedDetail = useCallback(async () => {
    if (!selectedIncidentId) {
      return;
    }
    await detailQuery.refetch();
  }, [detailQuery, selectedIncidentId]);

  return {
    viewState,
    listError: stickyState.error ?? incidentsQuery.error,
    lines: linesQuery.data?.lines ?? [],
    isPollingActive,
    isRefetching: incidentsQuery.isFetching,
    refetchList,
    selectedIncident,
    isSelectedDetailLoading: shouldFetchDetailById && detailQuery.isPending && !selectedIncident,
    selectedDetailError: shouldFetchDetailById && !selectedIncident ? detailQuery.error : null,
    refetchSelectedDetail,
    applyVoteResult,
    refreshIncidentDetail,
    clockTickMs,
  };
}
