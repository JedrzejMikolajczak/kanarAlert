import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  MOBILE_TEXTS,
  type CategoryId,
  type LineSummary,
  type PlanRefreshResponse,
} from '@kanaralert/shared';
import { useFocusEffect, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { appClock, getUserErrorMessage, useAppConfig, useLocation } from '../../api';
import { ErrorState, LoadingState } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { useAuth } from '../auth';
import {
  ActiveJourneyBar,
  ActiveJourneyTicketReminder,
  dismissActiveJourneyTicketReminder,
  endActiveJourney,
  expireActiveJourneyIfNeeded,
  markActiveJourneyFitted,
  reconcileIncidentSelection,
  resolveScopedIncidents,
  setActiveJourneyRefreshError,
  setActiveJourneyScope,
  updateActiveJourney,
  useActiveJourney,
  type MapIncidentsScope,
} from '../journey';
import { mergeJourneyWithRefresh, resolveJourneyReplanRequest } from '../planner/journeyRefresh';
import { requestPlannerReplan, updatePlannedJourneyById } from '../planner/journeyStore';
import { useJourneysRefresh } from '../planner/useJourneysRefresh';
import { setReportFabSuppressed } from '../report/reportFabSuppression';
import {
  shouldShowTicketReminderForIncident,
  shouldShowTicketReminderForIncidents,
  TicketReminderBanner,
} from '../ticket';
import { IncidentDetailCard } from './IncidentDetailCard';
import { IncidentFilterBar, type IncidentsViewMode } from './IncidentFilterBar';
import {
  clearIncidentFilters,
  INITIAL_INCIDENT_FILTERS,
  setLineFilter,
  toggleCategoryFilter,
  type IncidentFilterState,
} from './incidentFilters';
import { IncidentsListView } from './IncidentsListView';
import { IncidentsMapView } from './IncidentsMapView';
import { LinePickerModal } from './LinePickerModal';
import { StopIncidentsSheet } from './StopIncidentsSheet';
import { useIncidentsData } from './useIncidentsData';
import { useIncidentVote } from './useIncidentVote';

type SelectedStopGroup = {
  id: string;
  name: string;
};

export function MapScreenView() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { config } = useAppConfig();
  const demoMode = config?.demoMode ?? true;
  const location = useLocation();
  const activeJourney = useActiveJourney();

  const [viewMode, setViewMode] = useState<IncidentsViewMode>('map');
  const [filters, setFilters] = useState<IncidentFilterState>(INITIAL_INCIDENT_FILTERS);
  const [isLinePickerOpen, setIsLinePickerOpen] = useState(false);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [selectedStopGroup, setSelectedStopGroup] = useState<SelectedStopGroup | null>(null);

  const [isMapFocused, setIsMapFocused] = useState(true);

  useFocusEffect(
    useCallback(() => {
      setIsMapFocused(true);
      expireActiveJourneyIfNeeded();
      return () => {
        setIsMapFocused(false);
      };
    }, []),
  );

  // Przy rozpoczęciu nowej podróży przełączamy widok na Mapę i zamykamy otwartą wcześniej kartę
  const lastSeenSessionIdRef = useRef<number | null>(activeJourney?.sessionId ?? null);
  useEffect(() => {
    const nextSessionId = activeJourney?.sessionId ?? null;
    if (nextSessionId !== null && nextSessionId !== lastSeenSessionIdRef.current) {
      setViewMode('map');
      setSelectedIncidentId(null);
      setSelectedStopGroup(null);
    }
    lastSeenSessionIdRef.current = nextSessionId;
  }, [activeJourney?.sessionId]);

  const hasBottomPanelOpen = selectedIncidentId !== null || selectedStopGroup !== null;
  useEffect(() => {
    setReportFabSuppressed('map-bottom-panel', hasBottomPanelOpen && isMapFocused, 'map');
    return () => {
      setReportFabSuppressed('map-bottom-panel', false, 'map');
    };
  }, [hasBottomPanelOpen, isMapFocused]);

  const {
    viewState,
    allIncidents,
    offRouteCount,
    isRouteScopeActive,
    effectiveFiltersActive,
    listError,
    lines,
    isRefetching,
    refetchList,
    selectedIncident,
    isSelectedDetailLoading,
    selectedDetailError,
    refetchSelectedDetail,
    applyVoteResult,
    refreshIncidentDetail,
    clockTickMs,
  } = useIncidentsData(filters, selectedIncidentId, activeJourney);

  // Pilnujemy samoczynnego zakończenia podróży przy każdym tyknięciu zegara na ekranie Mapy
  useEffect(() => {
    if (activeJourney) {
      expireActiveJourneyIfNeeded(clockTickMs);
    }
  }, [activeJourney, clockTickMs]);

  const activeJourneyList = useMemo(
    () => (activeJourney ? [activeJourney.journey] : []),
    [activeJourney],
  );

  const handleActiveJourneyRefreshed = useCallback(
    (response: PlanRefreshResponse, nowMs: number) => {
      if (!activeJourney) {
        return;
      }
      const refreshed = response.journeys.find((item) => item.id === activeJourney.journey.id);
      if (refreshed === undefined) {
        return;
      }
      const merged = mergeJourneyWithRefresh(
        activeJourney.journey,
        refreshed,
        nowMs,
        activeJourney.liveMeta,
      );
      updateActiveJourney(merged.journey, merged.meta);
      updatePlannedJourneyById(merged.journey, merged.meta, nowMs);
    },
    [activeJourney],
  );

  const handleActiveJourneyRefreshError = useCallback((error: unknown) => {
    setActiveJourneyRefreshError(error);
  }, []);

  const { refreshError: activeJourneyRefreshError } = useJourneysRefresh({
    journeys: activeJourneyList,
    lastUpdatedAtMs: activeJourney?.liveMeta.updatedAtMs ?? null,
    onRefreshed: handleActiveJourneyRefreshed,
    onError: handleActiveJourneyRefreshError,
    enabled: activeJourney !== null,
    scopeKey: activeJourney?.sessionId ?? 0,
  });

  const linesMap = useMemo(() => {
    const map = new Map<string, LineSummary>();
    for (const line of lines) {
      map.set(line.line, line);
    }
    return map;
  }, [lines]);

  const { submittingVote, voteError, submitVote } = useIncidentVote({
    selectedIncidentId,
    onVoteApplied: applyVoteResult,
    onIncidentClosed: refreshIncidentDetail,
  });

  const reconcileSelection = useCallback(
    (nextVisibleIncidents: readonly { id: string; stopGroupId: string }[]) => {
      const decision = reconcileIncidentSelection({
        selectedIncidentId,
        selectedStopGroupId: selectedStopGroup?.id ?? null,
        allIncidents,
        nextVisibleIncidents,
      });
      if (decision.closeIncident) {
        setSelectedIncidentId(null);
      }
      if (decision.closeStopGroup) {
        setSelectedStopGroup(null);
      }
    },
    [selectedIncidentId, selectedStopGroup, allIncidents],
  );

  const handleToggleCategory = useCallback((categoryId: CategoryId) => {
    setFilters((prev) => toggleCategoryFilter(prev, categoryId));
  }, []);

  const handleSelectLine = useCallback((line: string | null) => {
    setFilters((prev) => setLineFilter(prev, line));
  }, []);

  const handleClearLine = useCallback(() => {
    setFilters((prev) => setLineFilter(prev, null));
  }, []);

  const handleClearFilters = useCallback(() => {
    setFilters((prev) =>
      isRouteScopeActive ? { ...prev, categories: [] } : clearIncidentFilters(),
    );
  }, [isRouteScopeActive]);

  const handleChangeScope = useCallback(
    (nextScope: MapIncidentsScope) => {
      if (!activeJourney || activeJourney.scope === nextScope) {
        return;
      }
      setActiveJourneyScope(nextScope);
      const nextScoped = resolveScopedIncidents({
        incidents: allIncidents,
        filters,
        activeJourney: { journey: activeJourney.journey, scope: nextScope },
      });
      reconcileSelection(nextScoped.visibleIncidents);
    },
    [activeJourney, allIncidents, filters, reconcileSelection],
  );

  const handleEndJourney = useCallback(() => {
    endActiveJourney();
    const nextScoped = resolveScopedIncidents({
      incidents: allIncidents,
      filters,
      activeJourney: null,
    });
    reconcileSelection(nextScoped.visibleIncidents);
  }, [allIncidents, filters, reconcileSelection]);

  const handleOpenJourneyDetails = useCallback(() => {
    if (!activeJourney) {
      return;
    }
    router.push({
      pathname: '/journey/[id]',
      params: { id: activeJourney.journey.id },
    });
  }, [activeJourney, router]);

  const handleReplanActiveJourney = useCallback(() => {
    if (!activeJourney || !activeJourney.liveMeta.disruption) {
      return;
    }
    const replan = resolveJourneyReplanRequest({
      journey: activeJourney.journey,
      disruption: activeJourney.liveMeta.disruption,
      isActiveJourney: true,
      nowMs: appClock.nowMs(),
      destinationPlace: activeJourney.destinationPlace,
      searchContext: activeJourney.searchContext,
    });
    requestPlannerReplan(replan);
    router.navigate('/(tabs)');
  }, [activeJourney, router]);

  const handleRouteFitted = useCallback((sessionId: number) => {
    markActiveJourneyFitted(sessionId);
  }, []);

  const handleSelectIncident = useCallback((incidentId: string) => {
    setSelectedStopGroup(null);
    setSelectedIncidentId(incidentId);
  }, []);

  const handleSelectStopGroup = useCallback((stopGroupId: string, stopName: string) => {
    setSelectedIncidentId(null);
    setSelectedStopGroup({ id: stopGroupId, name: stopName });
  }, []);

  const handleCloseDetail = useCallback(() => {
    setSelectedIncidentId(null);
  }, []);

  const handleCloseStopGroup = useCallback(() => {
    setSelectedStopGroup(null);
  }, []);

  const sameStopIncidents = useMemo(() => {
    if (!selectedIncident) {
      return [];
    }
    return viewState.incidents.filter((item) => item.stopGroupId === selectedIncident.stopGroupId);
  }, [viewState.incidents, selectedIncident]);

  const stopGroupIncidents = useMemo(() => {
    if (!selectedStopGroup) {
      return [];
    }
    return viewState.incidents.filter((item) => item.stopGroupId === selectedStopGroup.id);
  }, [viewState.incidents, selectedStopGroup]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <IncidentFilterBar
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        filters={filters}
        hideLineFilter={isRouteScopeActive}
        onToggleCategory={handleToggleCategory}
        onOpenLinePicker={() => setIsLinePickerOpen(true)}
        onClearLine={handleClearLine}
        onClearFilters={handleClearFilters}
        incidentCount={viewState.showListCount ? viewState.incidents.length : null}
      />

      {activeJourney ? (
        <ActiveJourneyBar
          journey={activeJourney.journey}
          demoMode={demoMode}
          liveMeta={activeJourney.liveMeta}
          refreshError={activeJourneyRefreshError ?? activeJourney.refreshError}
          scope={activeJourney.scope}
          offRouteCount={offRouteCount}
          showOffRouteCount={viewState.showListCount}
          onChangeScope={handleChangeScope}
          onOpenDetails={handleOpenJourneyDetails}
          onEndJourney={handleEndJourney}
          onReplan={handleReplanActiveJourney}
        />
      ) : null}

      {activeJourney && activeJourney.showMapTicketReminder && !hasBottomPanelOpen ? (
        <ActiveJourneyTicketReminder onDismiss={dismissActiveJourneyTicketReminder} />
      ) : null}

      {viewState.showStaleBanner && (
        <View style={styles.staleBanner} accessible accessibilityRole="alert">
          <Ionicons
            name="cloud-offline-outline"
            size={18}
            color={colors.warning}
            accessibilityElementsHidden
          />
          <Text style={styles.staleBannerText}>{MOBILE_TEXTS.map.staleDataBanner}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.states.retry}
            onPress={() => void refetchList()}
            style={({ pressed }) => [styles.staleRetryButton, pressed && styles.pressed]}
          >
            <Text style={styles.staleRetryText}>{MOBILE_TEXTS.states.retry}</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.content}>
        {viewState.showErrorState ? (
          <ErrorState message={getUserErrorMessage(listError)} onRetry={() => void refetchList()} />
        ) : viewMode === 'map' ? (
          <IncidentsMapView
            incidents={viewState.incidents}
            selectedIncidentId={selectedIncidentId}
            selectedStopGroupId={selectedStopGroup?.id ?? null}
            onSelectIncident={handleSelectIncident}
            onSelectStopGroup={handleSelectStopGroup}
            userCoords={location.coords}
            isLoading={viewState.isLoading}
            showEmptyState={viewState.showEmptyState}
            filtersActive={effectiveFiltersActive}
            onClearFilters={handleClearFilters}
            activeJourney={activeJourney}
            isRouteScopeActive={isRouteScopeActive}
            isFocused={isMapFocused}
            onRouteFitted={handleRouteFitted}
          />
        ) : viewState.isLoading && viewState.incidents.length === 0 ? (
          <LoadingState />
        ) : (
          <IncidentsListView
            incidents={viewState.incidents}
            linesMap={linesMap}
            selectedIncidentId={selectedIncidentId}
            onSelectIncident={handleSelectIncident}
            clockTickMs={clockTickMs}
            filtersActive={effectiveFiltersActive}
            onClearFilters={handleClearFilters}
            isRefreshing={isRefetching}
            onRefresh={() => void refetchList()}
            showEmptyState={viewState.showEmptyState}
            isRouteScopeActive={isRouteScopeActive}
            offRouteCount={offRouteCount}
            onShowAllScope={activeJourney ? () => handleChangeScope('all') : undefined}
            ticketReminderSlot={
              shouldShowTicketReminderForIncidents(viewState.incidents) ? (
                <TicketReminderBanner variant="light" />
              ) : undefined
            }
          />
        )}
      </View>

      {selectedStopGroup !== null && selectedIncidentId === null && (
        <StopIncidentsSheet
          stopName={selectedStopGroup.name}
          incidents={stopGroupIncidents}
          linesMap={linesMap}
          clockTickMs={clockTickMs}
          isLoading={viewState.isLoading}
          hasError={viewState.showErrorState}
          ticketReminderSlot={
            shouldShowTicketReminderForIncidents(stopGroupIncidents) ? (
              <TicketReminderBanner variant="light" />
            ) : undefined
          }
          onSelectIncident={handleSelectIncident}
          onClose={handleCloseStopGroup}
        />
      )}

      {selectedIncidentId !== null && (
        <IncidentDetailCard
          incident={selectedIncident}
          linesMap={linesMap}
          isLoading={isSelectedDetailLoading}
          loadError={selectedDetailError}
          onRetryLoad={() => void refetchSelectedDetail()}
          clockTickMs={clockTickMs}
          isAuthenticated={isAuthenticated}
          submittingVote={submittingVote}
          voteError={voteError}
          onVote={(incident, value) => void submitVote(incident, value)}
          onClose={handleCloseDetail}
          sameStopIncidents={sameStopIncidents}
          onSelectIncident={handleSelectIncident}
          ticketReminderSlot={
            shouldShowTicketReminderForIncident(selectedIncident) ? (
              <TicketReminderBanner variant="light" />
            ) : undefined
          }
        />
      )}

      <LinePickerModal
        visible={isLinePickerOpen && !isRouteScopeActive}
        lines={lines}
        selectedLine={filters.line}
        onSelect={handleSelectLine}
        onClose={() => setIsLinePickerOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  staleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.xs,
    backgroundColor: colors.warningSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.warningBorder,
  },
  staleBannerText: {
    ...typography.caption,
    color: colors.warning,
    fontWeight: '600',
    flex: 1,
  },
  staleRetryButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  staleRetryText: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '700',
  },
  content: {
    flex: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
