import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type CategoryId, type LineSummary } from '@kanaralert/shared';
import { useFocusEffect } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getUserErrorMessage, useLocation } from '../../api';
import { ErrorState, LoadingState } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { useAuth } from '../auth';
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
  hasActiveIncidentFilters,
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
  const { isAuthenticated } = useAuth();
  const location = useLocation();

  const [viewMode, setViewMode] = useState<IncidentsViewMode>('map');
  const [filters, setFilters] = useState<IncidentFilterState>(INITIAL_INCIDENT_FILTERS);
  const [isLinePickerOpen, setIsLinePickerOpen] = useState(false);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [selectedStopGroup, setSelectedStopGroup] = useState<SelectedStopGroup | null>(null);

  const [isMapFocused, setIsMapFocused] = useState(true);

  useFocusEffect(
    useCallback(() => {
      setIsMapFocused(true);
      return () => {
        setIsMapFocused(false);
      };
    }, []),
  );

  const hasBottomPanelOpen = selectedIncidentId !== null || selectedStopGroup !== null;
  useEffect(() => {
    setReportFabSuppressed('map-bottom-panel', hasBottomPanelOpen && isMapFocused, 'map');
    return () => {
      setReportFabSuppressed('map-bottom-panel', false, 'map');
    };
  }, [hasBottomPanelOpen, isMapFocused]);

  const {
    viewState,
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
  } = useIncidentsData(filters, selectedIncidentId);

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

  const filtersActive = hasActiveIncidentFilters(filters);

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
    setFilters(clearIncidentFilters());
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
        onToggleCategory={handleToggleCategory}
        onOpenLinePicker={() => setIsLinePickerOpen(true)}
        onClearLine={handleClearLine}
        onClearFilters={handleClearFilters}
        incidentCount={viewState.showListCount ? viewState.incidents.length : null}
      />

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
            filtersActive={filtersActive}
            onClearFilters={handleClearFilters}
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
            filtersActive={filtersActive}
            onClearFilters={handleClearFilters}
            isRefreshing={isRefetching}
            onRefresh={() => void refetchList()}
            showEmptyState={viewState.showEmptyState}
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
        visible={isLinePickerOpen}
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
