import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import {
  JourneyCardAlertRow,
  JourneyDataSourceBadge,
  JourneyDisruptionBanner,
} from './JourneyLiveBadges';
import {
  formatStaleTimestampLabel,
  getJourneyTimingSummary,
  sortJourneyAlertsForDisplay,
  type JourneyLiveMeta,
} from './journeyRefresh';
import {
  formatDistance,
  formatDuration,
  formatJourneyAccessibilityLabel,
  formatTransfers,
  getJourneyRideLegs,
  isWalkOnlyJourney,
} from './plannerFormatting';
import { computeDisplayedDurationS, getWarsawDayDiff } from './plannerTime';

type JourneyCardProps = {
  journey: Journey;
  demoMode: boolean;
  liveMeta?: JourneyLiveMeta | null;
  departed?: boolean;
  onPress: (journey: Journey) => void;
  onReplan?: () => void;
  replanDisabled?: boolean;
};

export function JourneyCard({
  journey,
  demoMode,
  liveMeta = null,
  departed = false,
  onPress,
  onReplan,
  replanDisabled = false,
}: JourneyCardProps) {
  const dayDiff = getWarsawDayDiff(journey.departAt, journey.arriveAt);
  const displayedDurationS =
    computeDisplayedDurationS(journey.departAt, journey.arriveAt) ?? journey.durationS;
  const durationLabel = formatDuration(displayedDurationS);
  const walkOnly = isWalkOnlyJourney(journey);
  const isDeparted = departed && !walkOnly;
  const rideLegs = getJourneyRideLegs(journey);
  const transfersLabel = formatTransfers(journey.transfers, walkOnly);
  const metaLabel =
    journey.walkM > 0
      ? `${transfersLabel}\u00A0· ${MOBILE_TEXTS.planner.card.walkPrefix} ${formatDistance(journey.walkM)}`
      : transfersLabel;

  const timing = getJourneyTimingSummary(journey, demoMode);
  const sortedAlerts = sortJourneyAlertsForDisplay(journey.alerts);
  const primaryAlert = sortedAlerts[0] ?? null;
  const disruption = liveMeta?.disruption ?? null;
  const refreshUnavailable = Boolean(liveMeta?.refreshUnavailable);

  return (
    <View style={[styles.container, isDeparted && styles.containerDeparted]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={formatJourneyAccessibilityLabel(journey, {
          departed: isDeparted,
          demoMode,
          disruption,
        })}
        onPress={() => onPress(journey)}
        style={({ pressed }) => [
          styles.row,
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
                {timing.expectedDepartHHMM} → {timing.expectedArriveHHMM}
              </Text>
              {timing.combinedDelayLabel ? (
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[
                    styles.delayText,
                    timing.isDelayed && styles.delayLate,
                    timing.isEarly && styles.delayEarly,
                    isDeparted && styles.delayDeparted,
                  ]}
                >
                  {timing.combinedDelayLabel}
                </Text>
              ) : null}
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

          {timing.source ? (
            <View style={styles.liveRow}>
              <JourneyDataSourceBadge source={timing.source} dimmed={isDeparted} />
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
                <View key={`${leg.line}-${leg.ref.tripId}-${index}`} style={styles.lineStep}>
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
            <Text
              maxFontSizeMultiplier={1.4}
              style={[styles.metaText, isDeparted && styles.metaTextDeparted]}
            >
              {metaLabel}
            </Text>
            {refreshUnavailable && liveMeta ? (
              <Text maxFontSizeMultiplier={1.35} style={styles.staleMetaText}>
                {formatStaleTimestampLabel(liveMeta.updatedAtMs)}
              </Text>
            ) : null}
          </View>

          {primaryAlert ? (
            <JourneyCardAlertRow alert={primaryAlert} extraCount={sortedAlerts.length - 1} />
          ) : null}
        </View>

        <Ionicons
          name="chevron-forward"
          size={18}
          color={colors.textMuted}
          accessibilityElementsHidden
        />
      </Pressable>

      {disruption && onReplan ? (
        <View style={styles.disruptionWrap}>
          <JourneyDisruptionBanner
            disruption={disruption}
            onReplan={onReplan}
            compact
            replanDisabled={replanDisabled}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  containerDeparted: {
    backgroundColor: colors.surface,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    minHeight: MIN_TOUCH_TARGET + 24,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowDepartedPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  main: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs + 2,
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
    alignItems: 'baseline',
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
  delayDeparted: {
    color: colors.textMuted,
  },
  liveRow: {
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
  staleMetaText: {
    ...typography.timeCaption,
    color: colors.warning,
    fontWeight: '600',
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
    columnGap: spacing.md,
    rowGap: 2,
  },
  metaText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  metaTextDeparted: {
    color: colors.textMuted,
  },
  disruptionWrap: {
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.md,
  },
});
