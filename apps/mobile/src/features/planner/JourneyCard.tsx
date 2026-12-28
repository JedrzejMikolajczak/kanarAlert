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
  departed?: boolean;
  onPress: (journey: Journey) => void;
};

export function JourneyCard({ journey, departed = false, onPress }: JourneyCardProps) {
  const departTime = formatWarsawTimeHHMM(journey.departAt);
  const arriveTime = formatWarsawTimeHHMM(journey.arriveAt);
  const dayDiff = getWarsawDayDiff(journey.departAt, journey.arriveAt);
  const durationLabel = formatDuration(journey.durationS);
  const walkOnly = isWalkOnlyJourney(journey);
  const isDeparted = departed && !walkOnly;
  const rideLegs = getJourneyRideLegs(journey);
  const transfersLabel = formatTransfers(journey.transfers, walkOnly);
  const metaLabel =
    journey.walkM > 0
      ? `${transfersLabel}\u00A0· ${MOBILE_TEXTS.planner.card.walkPrefix} ${formatDistance(journey.walkM)}`
      : transfersLabel;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={formatJourneyAccessibilityLabel(journey, { departed: isDeparted })}
      onPress={() => onPress(journey)}
      style={({ pressed }) => [
        styles.row,
        isDeparted && styles.rowDeparted,
        pressed && (isDeparted ? styles.rowDepartedPressed : styles.rowPressed),
      ]}
    >
      <View style={styles.main}>
        <View style={styles.topRow}>
          <View style={styles.timesWrap}>
            <Text
              maxFontSizeMultiplier={1.4}
              style={[styles.timesText, isDeparted && styles.timesTextDeparted]}
            >
              {departTime} → {arriveTime}
            </Text>
            {dayDiff > 0 ? (
              <View style={[styles.nextDayBadge, isDeparted && styles.nextDayBadgeDeparted]}>
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={[styles.nextDayText, isDeparted && styles.nextDayTextDeparted]}
                >
                  {MOBILE_TEXTS.planner.card.nextDayBadge}
                </Text>
              </View>
            ) : null}
            {isDeparted ? (
              <View style={styles.departedBadge}>
                <Text maxFontSizeMultiplier={1.35} style={styles.departedBadgeText}>
                  {MOBILE_TEXTS.planner.card.departedBadge}
                </Text>
              </View>
            ) : null}
          </View>
          <Text
            maxFontSizeMultiplier={1.4}
            style={[styles.durationText, isDeparted && styles.durationTextDeparted]}
          >
            {durationLabel}
          </Text>
        </View>

        <View style={[styles.linesRow, isDeparted && styles.linesRowDeparted]}>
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
          <Text style={[styles.metaText, isDeparted && styles.metaTextDeparted]}>{metaLabel}</Text>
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
  rowDeparted: {
    backgroundColor: colors.surface,
  },
  rowDepartedPressed: {
    backgroundColor: colors.surfaceMuted,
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
  timesTextDeparted: {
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
  nextDayBadgeDeparted: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
  },
  nextDayText: {
    ...typography.label,
    color: colors.warning,
  },
  nextDayTextDeparted: {
    color: colors.textSecondary,
  },
  departedBadge: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
  },
  departedBadgeText: {
    ...typography.label,
    color: colors.textSecondary,
  },
  durationText: {
    ...typography.timeRegular,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  durationTextDeparted: {
    color: colors.textMuted,
  },
  linesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  linesRowDeparted: {
    opacity: 0.72,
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
  metaTextDeparted: {
    color: colors.textMuted,
  },
});
