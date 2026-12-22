import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import {
  formatDistance,
  formatDuration,
  formatJourneyAccessibilityLabel,
  formatTransfers,
  getJourneyRideLegs,
  isWalkOnlyJourney,
} from './plannerFormatting';
import { formatWarsawTimeHHMM, getWarsawDayDiff } from './plannerTime';

type JourneyCardProps = {
  journey: Journey;
  onPress: (journey: Journey) => void;
};

export function JourneyCard({ journey, onPress }: JourneyCardProps) {
  const departTime = formatWarsawTimeHHMM(journey.departAt);
  const arriveTime = formatWarsawTimeHHMM(journey.arriveAt);
  const dayDiff = getWarsawDayDiff(journey.departAt, journey.arriveAt);
  const durationLabel = formatDuration(journey.durationS);
  const walkOnly = isWalkOnlyJourney(journey);
  const rideLegs = getJourneyRideLegs(journey);
  const transfersLabel = formatTransfers(journey.transfers, walkOnly);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={formatJourneyAccessibilityLabel(journey)}
      onPress={() => onPress(journey)}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.topRow}>
        <View style={styles.timesWrap}>
          <Text style={styles.timesText}>
            {departTime} → {arriveTime}
          </Text>
          {dayDiff > 0 ? (
            <View style={styles.nextDayBadge}>
              <Text style={styles.nextDayText}>{MOBILE_TEXTS.planner.card.nextDayBadge}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.durationText}>{durationLabel}</Text>
      </View>

      <View style={styles.linesRow}>
        {walkOnly ? (
          <View style={styles.walkOnlyBadge}>
            <Ionicons
              name="walk-outline"
              size={16}
              color={colors.textPrimary}
              accessibilityElementsHidden
            />
            <Text style={styles.walkOnlyText}>{MOBILE_TEXTS.planner.card.walkOnlyTitle}</Text>
          </View>
        ) : (
          rideLegs.map((leg, index) => (
            <View key={`${leg.line}-${leg.departAt}-${index}`} style={styles.lineStep}>
              {index > 0 ? (
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={colors.textMuted}
                  accessibilityElementsHidden
                />
              ) : null}
              <LineBadge line={leg.line} mode={leg.mode} color={leg.color} size="sm" />
            </View>
          ))
        )}
      </View>

      <View style={styles.metaRow}>
        <Text style={styles.metaText}>{transfersLabel}</Text>
        {journey.walkM > 0 ? (
          <View style={styles.walkMeta}>
            <Ionicons
              name="walk-outline"
              size={15}
              color={colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text style={styles.metaText}>
              {MOBILE_TEXTS.planner.card.walkPrefix} {formatDistance(journey.walkM)}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.lg,
    minHeight: MIN_TOUCH_TARGET,
    gap: spacing.sm,
  },
  cardPressed: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  timesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 1,
  },
  timesText: {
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
  durationText: {
    ...typography.subheading,
    color: colors.primary,
  },
  linesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  lineStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  walkOnlyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  walkOnlyText: {
    ...typography.label,
    color: colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
  },
  walkMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
