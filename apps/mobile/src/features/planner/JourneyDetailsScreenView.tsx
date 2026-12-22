import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyState, ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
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

export function JourneyDetailsScreenView({ journeyId }: JourneyDetailsScreenViewProps) {
  const router = useRouter();
  const [started, setStarted] = useState(false);
  const [retained, setRetained] = useState<{ id: string | undefined; journey: Journey | null }>(
    () => ({
      id: journeyId,
      journey: getPlannedJourneyById(journeyId),
    }),
  );

  useEffect(() => {
    setRetained((prev) => resolveRetainedJourney(prev, journeyId));
    setStarted(false);
  }, [journeyId]);

  const journey = retained.id === journeyId ? retained.journey : getPlannedJourneyById(journeyId);

  const handleBackToPlanner = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  };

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
        <Text style={styles.headerTitle} numberOfLines={2}>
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
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.summaryCard}>
            <View style={styles.summaryTopRow}>
              <Text style={styles.summaryTimes}>
                {formatWarsawTimeHHMM(journey.departAt)} → {formatWarsawTimeHHMM(journey.arriveAt)}
              </Text>
              {getWarsawDayDiff(journey.departAt, journey.arriveAt) > 0 ? (
                <View style={styles.nextDayBadge}>
                  <Text style={styles.nextDayText}>{MOBILE_TEXTS.planner.card.nextDayBadge}</Text>
                </View>
              ) : null}
              <Text style={styles.summaryDuration}>{formatDuration(journey.durationS)}</Text>
            </View>
            <Text style={styles.summaryMeta}>
              {formatTransfers(journey.transfers, isWalkOnlyJourney(journey))}
              {journey.walkM > 0
                ? ` · ${MOBILE_TEXTS.planner.card.walkPrefix} ${formatDistance(journey.walkM)}`
                : ''}
            </Text>
          </View>

          <JourneyMap journey={journey} />

          <JourneyTimeline journey={journey} />

          <JourneyStartSection
            journey={journey}
            started={started}
            onStart={() => setStarted(true)}
          />
        </ScrollView>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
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
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  summaryTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  summaryTimes: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  nextDayBadge: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
  },
  nextDayText: {
    ...typography.label,
    color: colors.warning,
  },
  summaryDuration: {
    ...typography.subheading,
    color: colors.primary,
  },
  summaryMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
