import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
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
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <View style={styles.main}>
        <View style={styles.topRow}>
          <View style={styles.timesWrap}>
            <Text maxFontSizeMultiplier={1.4} style={styles.timesText}>
              {departTime} → {arriveTime}
            </Text>
            {dayDiff > 0 ? (
              <View style={styles.nextDayBadge}>
                <Text maxFontSizeMultiplier={1.3} style={styles.nextDayText}>
                  {MOBILE_TEXTS.planner.card.nextDayBadge}
                </Text>
              </View>
            ) : null}
          </View>
          <Text maxFontSizeMultiplier={1.4} style={styles.durationText}>
            {durationLabel}
          </Text>
        </View>

        <View style={styles.linesRow}>
          {walkOnly ? (
            <View style={styles.walkOnlyBadge}>
              <Ionicons
                name="walk-outline"
                size={15}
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
                    size={13}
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
            <Text style={styles.metaText}>
              · {MOBILE_TEXTS.planner.card.walkPrefix} {formatDistance(journey.walkM)}
            </Text>
          ) : null}
        </View>
      </View>

      <Ionicons
        name="chevron-forward"
        size={18}
        color={colors.textMuted}
        accessibilityElementsHidden
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    minHeight: MIN_TOUCH_TARGET + 24,
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  main: {
    flex: 1,
    minWidth: 0,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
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
  durationText: {
    ...typography.timeRegular,
    color: colors.textSecondary,
    flexShrink: 0,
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
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  walkOnlyText: {
    ...typography.label,
    color: colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
