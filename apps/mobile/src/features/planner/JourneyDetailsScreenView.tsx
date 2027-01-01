import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey, type PlanRefreshResponse } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { appClock, isServerUnreachableError, useAppConfig } from '../../api';
import { EmptyState, ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import {
  getActiveJourney,
  setActiveJourneyRefreshError,
  startActiveJourney,
  updateActiveJourney,
  useActiveJourney,
} from '../journey';
import {
  JourneyDataSourceBadge,
  JourneyDetailAlertCard,
  JourneyDisruptionBanner,
} from './JourneyLiveBadges';
import { JourneyMap } from './JourneyMap';
import {
  createInitialJourneyLiveMeta,
  getJourneyTimingSummary,
  mergeJourneyWithRefresh,
  resolveJourneyReplanRequest,
  sortJourneyAlertsForDisplay,
  type JourneyLiveMeta,
} from './journeyRefresh';
import { JourneyStartSection } from './JourneyStartSection';
import {
  getLastPlannerSearchContext,
  getPlannedJourneyById,
  getPlannedJourneyMetaById,
  getPlannedJourneysSnapshot,
  requestPlannerReplan,
  resolveRetainedJourney,
  subscribePlannedJourneys,
  updatePlannedJourneyById,
  type PlannerSearchContext,
} from './journeyStore';
import { JourneyTimeline } from './JourneyTimeline';
import {
  formatDistance,
  formatDuration,
  formatTransfers,
  isWalkOnlyJourney,
} from './plannerFormatting';
import { computeDisplayedDurationS, formatWarsawTimeHHMM, getWarsawDayDiff } from './plannerTime';
import { useJourneysRefresh } from './useJourneysRefresh';

type JourneyDetailsScreenViewProps = {
  journeyId: string | undefined;
};

function lookupJourneyById(id: string | undefined): Journey | null {
  if (!id) {
    return null;
  }
  const active = getActiveJourney();
  if (active && active.journey.id === id) {
    return active.journey;
  }
  return getPlannedJourneyById(id);
}

function lookupMetaById(id: string | undefined): JourneyLiveMeta | null {
  if (!id) {
    return null;
  }
  const active = getActiveJourney();
  if (active && active.journey.id === id) {
    return active.liveMeta;
  }
  return getPlannedJourneyMetaById(id);
}

function lookupSearchContextById(id: string | undefined): PlannerSearchContext | null {
  if (!id) {
    return null;
  }
  const active = getActiveJourney();
  if (active && active.journey.id === id) {
    return active.searchContext;
  }
  return getLastPlannerSearchContext();
}

export function JourneyDetailsScreenView({ journeyId }: JourneyDetailsScreenViewProps) {
  const router = useRouter();
  const { config } = useAppConfig();
  const demoMode = config?.demoMode ?? true;
  const activeJourney = useActiveJourney();
  const plannedSnapshot = useSyncExternalStore(
    subscribePlannedJourneys,
    getPlannedJourneysSnapshot,
    getPlannedJourneysSnapshot,
  );

  const [retained, setRetained] = useState<{ id: string | undefined; journey: Journey | null }>(
    () => ({
      id: journeyId,
      journey: lookupJourneyById(journeyId),
    }),
  );
  const [localMeta, setLocalMeta] = useState<JourneyLiveMeta | null>(() =>
    lookupMetaById(journeyId),
  );
  const [retainedSearchContext, setRetainedSearchContext] = useState<{
    id: string | undefined;
    context: PlannerSearchContext | null;
  }>(() => ({
    id: journeyId,
    context: lookupSearchContextById(journeyId),
  }));

  useEffect(() => {
    setRetained((prev) => resolveRetainedJourney(prev, journeyId, lookupJourneyById));
    setLocalMeta(lookupMetaById(journeyId));
    setRetainedSearchContext((prev) =>
      prev.id === journeyId ? prev : { id: journeyId, context: lookupSearchContextById(journeyId) },
    );
  }, [journeyId]);

  const isThisJourneyActive = Boolean(
    journeyId && activeJourney && activeJourney.journey.id === journeyId,
  );

  const plannedMatch = useMemo(() => {
    if (!journeyId) {
      return null;
    }
    return plannedSnapshot.journeys.find((item) => item.id === journeyId) ?? null;
  }, [journeyId, plannedSnapshot.journeys]);

  const plannedMetaMatch = useMemo(() => {
    if (!journeyId) {
      return null;
    }
    return plannedSnapshot.metaById.get(journeyId) ?? null;
  }, [journeyId, plannedSnapshot.metaById]);

  const baseJourney =
    plannedMatch ?? (retained.id === journeyId ? retained.journey : lookupJourneyById(journeyId));
  const journey = isThisJourneyActive && activeJourney ? activeJourney.journey : baseJourney;

  const liveMeta =
    (isThisJourneyActive && activeJourney ? activeJourney.liveMeta : null) ??
    plannedMetaMatch ??
    localMeta;

  const journeysForRefresh = useMemo(() => (journey ? [journey] : []), [journey]);

  const handleRefreshed = useCallback(
    (response: PlanRefreshResponse, nowMs: number) => {
      if (!journey) {
        return;
      }
      const refreshed = response.journeys.find((item) => item.id === journey.id);
      if (refreshed === undefined) {
        return;
      }
      const merged = mergeJourneyWithRefresh(
        journey,
        refreshed,
        nowMs,
        liveMeta ?? createInitialJourneyLiveMeta(nowMs),
      );
      setRetained({ id: merged.journey.id, journey: merged.journey });
      setLocalMeta(merged.meta);
      updatePlannedJourneyById(merged.journey, merged.meta, nowMs);
      if (isThisJourneyActive) {
        updateActiveJourney(merged.journey, merged.meta);
      }
    },
    [journey, liveMeta, isThisJourneyActive],
  );

  const handleRefreshError = useCallback(
    (error: unknown) => {
      if (isThisJourneyActive) {
        setActiveJourneyRefreshError(error);
      }
    },
    [isThisJourneyActive],
  );

  const { refreshError, retryRefresh } = useJourneysRefresh({
    journeys: journeysForRefresh,
    lastUpdatedAtMs: liveMeta?.updatedAtMs ?? null,
    onRefreshed: handleRefreshed,
    onError: handleRefreshError,
    enabled: journey !== null,
  });

  const effectiveRefreshError =
    refreshError ?? (isThisJourneyActive ? (activeJourney?.refreshError ?? null) : null);

  const handleBackToPlanner = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  }, [router]);

  const handleStartJourney = useCallback(() => {
    if (!journey) {
      return;
    }
    const nowMs = appClock.nowMs();
    const searchContext =
      (retainedSearchContext.id === journeyId ? retainedSearchContext.context : null) ??
      getLastPlannerSearchContext();
    startActiveJourney(journey, nowMs, {
      liveMeta: liveMeta ?? createInitialJourneyLiveMeta(nowMs),
      destinationPlace: searchContext?.to ?? null,
      searchContext,
    });
    router.navigate('/(tabs)/map');
  }, [journey, journeyId, liveMeta, retainedSearchContext, router]);

  const handleShowOnMap = useCallback(() => {
    router.navigate('/(tabs)/map');
  }, [router]);

  const handleReplan = useCallback(() => {
    if (!journey || !liveMeta?.disruption) {
      return;
    }
    const replan = resolveJourneyReplanRequest({
      journey,
      disruption: liveMeta.disruption,
      isActiveJourney: isThisJourneyActive,
      nowMs: appClock.nowMs(),
      destinationPlace: isThisJourneyActive ? (activeJourney?.destinationPlace ?? null) : null,
      searchContext: isThisJourneyActive ? (activeJourney?.searchContext ?? null) : null,
    });
    requestPlannerReplan(replan);
    router.navigate('/(tabs)');
  }, [
    journey,
    liveMeta,
    isThisJourneyActive,
    activeJourney?.destinationPlace,
    activeJourney?.searchContext,
    router,
  ]);

  const timing = journey ? getJourneyTimingSummary(journey, demoMode) : null;
  const sortedAlerts = journey ? sortJourneyAlertsForDisplay(journey.alerts) : [];
  const staleTimeHHMM = liveMeta ? formatWarsawTimeHHMM(liveMeta.updatedAtMs) : null;

  return (
    <ScreenContainer edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.planner.details.backToPlanner}
          onPress={handleBackToPlanner}
          style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
        >
          <Ionicons
            name="arrow-back"
            size={22}
            color={colors.textPrimary}
            accessibilityElementsHidden
          />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {MOBILE_TEXTS.planner.details.title}
        </Text>
      </View>

      {!journey || !timing ? (
        <EmptyState
          title={MOBILE_TEXTS.planner.details.missingTitle}
          description={MOBILE_TEXTS.planner.details.missingDescription}
          actionLabel={MOBILE_TEXTS.planner.details.backToPlanner}
          onAction={handleBackToPlanner}
        />
      ) : (
        <View style={styles.contentWrap}>
          <ScrollView
            showsVerticalScrollIndicator
            persistentScrollbar
            indicatorStyle="black"
            contentContainerStyle={styles.scrollContent}
          >
            <View style={styles.summarySection}>
              <View style={styles.summaryTopRow}>
                <View style={styles.summaryTimesWrap}>
                  <Text maxFontSizeMultiplier={1.4} style={styles.summaryTimes}>
                    {timing.expectedDepartHHMM} → {timing.expectedArriveHHMM}
                  </Text>
                  {timing.combinedDelayLabel ? (
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[
                        styles.delayText,
                        timing.isDelayed && styles.delayLate,
                        timing.isEarly && styles.delayEarly,
                      ]}
                    >
                      {timing.combinedDelayLabel}
                    </Text>
                  ) : null}
                  {getWarsawDayDiff(journey.departAt, journey.arriveAt) > 0 ? (
                    <View style={styles.nextDayBadge}>
                      <Text maxFontSizeMultiplier={1.3} style={styles.nextDayText}>
                        {MOBILE_TEXTS.planner.card.nextDayBadge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text maxFontSizeMultiplier={1.4} style={styles.summaryDuration}>
                  {formatDuration(
                    computeDisplayedDurationS(journey.departAt, journey.arriveAt) ??
                      journey.durationS,
                  )}
                </Text>
              </View>

              {timing.source ? (
                <View style={styles.liveMetaRow}>
                  <JourneyDataSourceBadge source={timing.source} />
                  {timing.hasScheduleDifference ? (
                    <Text maxFontSizeMultiplier={1.35} style={styles.scheduledText}>
                      {MOBILE_TEXTS.planner.live.scheduledTimePrefix} {timing.scheduledDepartHHMM} →{' '}
                      {timing.scheduledArriveHHMM}
                    </Text>
                  ) : timing.isOnTime ? (
                    <Text maxFontSizeMultiplier={1.35} style={styles.onTimeText}>
                      {MOBILE_TEXTS.departures.onTime}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <Text style={styles.summaryMeta}>
                {formatTransfers(journey.transfers, isWalkOnlyJourney(journey))}
                {journey.walkM > 0
                  ? ` · ${MOBILE_TEXTS.planner.card.walkPrefix} ${formatDistance(journey.walkM)}`
                  : ''}
              </Text>
            </View>

            {effectiveRefreshError && staleTimeHHMM ? (
              <View style={styles.staleBanner} accessibilityRole="alert">
                <View style={styles.staleTextWrap}>
                  <Ionicons
                    name="cloud-offline-outline"
                    size={17}
                    color={colors.warning}
                    accessibilityElementsHidden
                  />
                  <Text maxFontSizeMultiplier={1.35} style={styles.staleText}>
                    {isServerUnreachableError(effectiveRefreshError)
                      ? `${MOBILE_TEXTS.planner.live.offlineStalePrefix} ${staleTimeHHMM}`
                      : `${MOBILE_TEXTS.planner.live.refreshErrorStalePrefix} ${staleTimeHHMM}`}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={MOBILE_TEXTS.states.retry}
                  onPress={() => void retryRefresh()}
                  style={({ pressed }) => [styles.staleRetryButton, pressed && styles.pressed]}
                >
                  <Text maxFontSizeMultiplier={1.3} style={styles.staleRetryText}>
                    {MOBILE_TEXTS.states.retry}
                  </Text>
                </Pressable>
              </View>
            ) : liveMeta?.refreshUnavailable && staleTimeHHMM ? (
              <View style={styles.staleBanner} accessible accessibilityRole="text">
                <Ionicons
                  name="information-circle-outline"
                  size={17}
                  color={colors.warning}
                  accessibilityElementsHidden
                />
                <Text maxFontSizeMultiplier={1.35} style={styles.staleText}>
                  {MOBILE_TEXTS.planner.live.unavailableNoticePrefix} {staleTimeHHMM}
                </Text>
              </View>
            ) : null}

            {liveMeta?.disruption ? (
              <View style={styles.bannerSection}>
                <JourneyDisruptionBanner disruption={liveMeta.disruption} onReplan={handleReplan} />
              </View>
            ) : null}

            {sortedAlerts.length > 0 ? (
              <View style={styles.bannerSection}>
                {sortedAlerts.map((alert) => (
                  <JourneyDetailAlertCard key={alert.incidentId} alert={alert} />
                ))}
              </View>
            ) : null}

            {isThisJourneyActive ? (
              <View style={styles.startedInScroll}>
                <JourneyStartSection
                  journey={journey}
                  started
                  onStart={handleStartJourney}
                  onShowOnMap={handleShowOnMap}
                />
              </View>
            ) : null}

            <View style={styles.mapSection}>
              <JourneyMap journey={journey} />
            </View>

            <JourneyTimeline journey={journey} demoMode={demoMode} liveMeta={liveMeta} />
          </ScrollView>

          {!isThisJourneyActive ? (
            <View style={styles.startSection}>
              <JourneyStartSection journey={journey} started={false} onStart={handleStartJourney} />
            </View>
          ) : null}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.background,
  },
  backButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  backButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  headerTitle: {
    ...typography.heading,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
  },
  contentWrap: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: spacing.lg,
  },
  summarySection: {
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    gap: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  summaryTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  summaryTimesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: spacing.xs,
    flexShrink: 1,
  },
  summaryTimes: {
    ...typography.timeDisplay,
    color: colors.textPrimary,
  },
  delayText: {
    ...typography.timeCaption,
    fontWeight: '700',
  },
  delayLate: {
    color: colors.danger,
  },
  delayEarly: {
    color: colors.success,
  },
  liveMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
    rowGap: 2,
  },
  scheduledText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
  },
  onTimeText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  nextDayBadge: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
  },
  nextDayText: {
    ...typography.label,
    color: colors.warning,
  },
  summaryDuration: {
    ...typography.timeRegular,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  summaryMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  staleBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.xs,
    backgroundColor: colors.warningSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.warningBorder,
  },
  staleTextWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
    minWidth: 180,
  },
  staleText: {
    ...typography.timeCaption,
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
  bannerSection: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  mapSection: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  startedInScroll: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.md,
  },
  startSection: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.background,
  },
  pressed: {
    opacity: 0.78,
  },
});
