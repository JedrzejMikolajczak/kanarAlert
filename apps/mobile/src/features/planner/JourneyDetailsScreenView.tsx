import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyState, ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { getActiveJourney, startActiveJourney, useActiveJourney } from '../journey';
import { JourneyMap } from './JourneyMap';
import { JourneyStartSection } from './JourneyStartSection';
import { JourneyTimeline } from './JourneyTimeline';
import { getPlannedJourneyById, resolveRetainedJourney } from './journeyStore';
import {
  formatDistance,
  formatDuration,
  formatTransfers,
  isWalkOnlyJourney,
} from './plannerFormatting';
import { formatWarsawTimeHHMM, getWarsawDayDiff } from './plannerTime';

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

export function JourneyDetailsScreenView({ journeyId }: JourneyDetailsScreenViewProps) {
  const router = useRouter();
  const activeJourney = useActiveJourney();
  const [retained, setRetained] = useState<{ id: string | undefined; journey: Journey | null }>(
    () => ({
      id: journeyId,
      journey: lookupJourneyById(journeyId),
    }),
  );

  useEffect(() => {
    setRetained((prev) => resolveRetainedJourney(prev, journeyId, lookupJourneyById));
  }, [journeyId]);

  const baseJourney = retained.id === journeyId ? retained.journey : lookupJourneyById(journeyId);
  const isThisJourneyActive = Boolean(
    journeyId && activeJourney && activeJourney.journey.id === journeyId,
  );
  const journey = isThisJourneyActive && activeJourney ? activeJourney.journey : baseJourney;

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
    startActiveJourney(journey);
    router.navigate('/(tabs)/map');
  }, [journey, router]);

  const handleShowOnMap = useCallback(() => {
    router.navigate('/(tabs)/map');
  }, [router]);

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

      {!journey ? (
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
                  <Text style={styles.summaryTimes}>
                    {formatWarsawTimeHHMM(journey.departAt)} →{' '}
                    {formatWarsawTimeHHMM(journey.arriveAt)}
                  </Text>
                  {getWarsawDayDiff(journey.departAt, journey.arriveAt) > 0 ? (
                    <View style={styles.nextDayBadge}>
                      <Text maxFontSizeMultiplier={1.3} style={styles.nextDayText}>
                        {MOBILE_TEXTS.planner.card.nextDayBadge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.summaryDuration}>{formatDuration(journey.durationS)}</Text>
              </View>
              <Text style={styles.summaryMeta}>
                {formatTransfers(journey.transfers, isWalkOnlyJourney(journey))}
                {journey.walkM > 0
                  ? ` · ${MOBILE_TEXTS.planner.card.walkPrefix} ${formatDistance(journey.walkM)}`
                  : ''}
              </Text>
            </View>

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

            <JourneyTimeline journey={journey} />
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
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 1,
  },
  summaryTimes: {
    ...typography.timeDisplay,
    color: colors.textPrimary,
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
});
