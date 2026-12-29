import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Incident, IncidentsResponse, LineSummary } from '@kanaralert/shared';
import { appClock, useApi, useStickyQueryState } from '../../api';
import { useAuth } from '../auth';
import {
  buildJourneyRouteIndex,
  resolveScopedIncidents,
  type ActiveJourneyState,
} from '../journey';
import { INCIDENTS_POLL_INTERVAL_MS } from './constants';
import {
  buildIncidentDetailQueryKey,
  buildIncidentsQueryKey,
  INITIAL_INCIDENT_FILTERS,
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

const FULL_INCIDENTS_LIST_QUERY_KEY = buildIncidentsQueryKey(INITIAL_INCIDENT_FILTERS);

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
  allIncidents: Incident[];
  offRouteCount: number;
  isRouteScopeActive: boolean;
  effectiveFiltersActive: boolean;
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
  activeJourney: ActiveJourneyState | null = null,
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

  // Zawsze pobieramy pełną listę aktywnych zgłoszeń i zawężamy ją lokalnie,
  // dzięki czemu przełączanie „Moja trasa” / „Wszystko” oraz filtrów działa natychmiast i bez sieci.
  const incidentsQuery = useQuery<IncidentsResponse>({
    queryKey: FULL_INCIDENTS_LIST_QUERY_KEY,
    queryFn: async () => {
      const fetchStartSeq = trackerRef.current.beginFetch();
      const response = await client.getIncidents({});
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

  const allIncidents = useMemo(
    () => incidentsQuery.data?.incidents ?? [],
    [incidentsQuery.data?.incidents],
  );

  const selectedFromList = useMemo(() => {
    if (!selectedIncidentId) {
      return null;
    }
    return allIncidents.find((item) => item.id === selectedIncidentId) ?? null;
  }, [allIncidents, selectedIncidentId]);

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

  const activeJourneyObject = activeJourney?.journey ?? null;
  const activeJourneyScope = activeJourney?.scope ?? null;

  const routeIndex = useMemo(
    () => (activeJourneyObject ? buildJourneyRouteIndex(activeJourneyObject) : null),
    [activeJourneyObject],
  );

  const scopedForActiveJourney = useMemo(
    () =>
      activeJourneyObject && activeJourneyScope
        ? { journey: activeJourneyObject, scope: activeJourneyScope }
        : null,
    [activeJourneyObject, activeJourneyScope],
  );

  const scopedResult = useMemo(
    () =>
      resolveScopedIncidents({
        incidents: allIncidents,
        filters,
        activeJourney: scopedForActiveJourney,
        routeIndex,
      }),
    [allIncidents, filters, scopedForActiveJourney, routeIndex],
  );

  const filteredPreview = useMemo(() => {
    if (incidentsQuery.data !== undefined || previousIncidentsForPreview.length === 0) {
      return [];
    }
    return resolveScopedIncidents({
      incidents: previousIncidentsForPreview,
      filters,
      activeJourney: scopedForActiveJourney,
      routeIndex,
    }).visibleIncidents;
  }, [
    incidentsQuery.data,
    previousIncidentsForPreview,
    filters,
    scopedForActiveJourney,
    routeIndex,
  ]);

  const viewState = useMemo(() => {
    if (incidentsQuery.data === undefined) {
      const base = resolveIncidentsViewState({
        data: undefined,
        isPending: incidentsQuery.isPending,
        isFetching: incidentsQuery.isFetching,
        error: stickyState.error,
      });
      if (base.isLoading && filteredPreview.length > 0) {
        return {
          ...base,
          incidents: filteredPreview,
        };
      }
      return base;
    }

    return resolveIncidentsViewState({
      data: { incidents: scopedResult.visibleIncidents },
      isPending: incidentsQuery.isPending,
      isFetching: incidentsQuery.isFetching,
      error: incidentsQuery.error,
    });
  }, [
    incidentsQuery.data,
    incidentsQuery.isPending,
    incidentsQuery.isFetching,
    incidentsQuery.error,
    stickyState.error,
    filteredPreview,
    scopedResult.visibleIncidents,
  ]);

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
    allIncidents,
    offRouteCount: scopedResult.offRouteCount,
    isRouteScopeActive: scopedResult.isRouteScopeActive,
    effectiveFiltersActive: scopedResult.filtersActive,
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
