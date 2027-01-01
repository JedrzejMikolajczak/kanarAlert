import { Ionicons } from '@expo/vector-icons';
import {
  MOBILE_TEXTS,
  type Journey,
  type JourneyAlert,
  type RideLeg,
  type WalkLeg,
} from '@kanaralert/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { formatDelayMinutes, resolveDepartureDataSource } from '../departures/departuresLogic';
import { JourneyCardAlertRow, JourneyDataSourceBadge } from './JourneyLiveBadges';
import {
  formatDisruptionMessage,
  sortJourneyAlertsForDisplay,
  type JourneyLiveMeta,
} from './journeyRefresh';
import { formatDistance, formatDuration, formatStopsCount } from './plannerFormatting';
import {
  computeDisplayedDurationS,
  computeDisplayedMinuteDiff,
  formatWarsawDateShort,
  formatWarsawTimeHHMM,
  getWarsawDayDiff,
} from './plannerTime';

type JourneyTimelineProps = {
  journey: Journey;
  demoMode: boolean;
  liveMeta?: JourneyLiveMeta | null;
};

function DayBadge({ baseIso, targetIso }: { baseIso: string; targetIso: string }) {
  const diff = getWarsawDayDiff(baseIso, targetIso);
  if (diff <= 0) {
    return null;
  }
  const dateShort = formatWarsawDateShort(targetIso);
  return (
    <View style={styles.dayBadge}>
      <Text maxFontSizeMultiplier={1.3} style={styles.dayBadgeText}>
        {MOBILE_TEXTS.planner.card.nextDayBadge}
        {dateShort ? ` (${dateShort})` : ''}
      </Text>
    </View>
  );
}

function legDurationSeconds(departAt: string, arriveAt: string): number {
  return computeDisplayedDurationS(departAt, arriveAt) ?? 0;
}

function computeStopDelayLabel(
  expectedIso: string,
  scheduledIso: string,
  realtime: boolean,
): string | null {
  if (!realtime) {
    return null;
  }
  const diffMin = computeDisplayedMinuteDiff(expectedIso, scheduledIso);
  if (diffMin === null || diffMin === 0) {
    return null;
  }
  return formatDelayMinutes(diffMin * 60);
}

function WalkLegSection({ leg, journeyDepartAt }: { leg: WalkLeg; journeyDepartAt: string }) {
  const durationS = legDurationSeconds(leg.departAt, leg.arriveAt);

  return (
    <View style={styles.walkSection}>
      <View style={styles.legHeader}>
        <View style={styles.walkBadge}>
          <Ionicons
            name="walk-outline"
            size={16}
            color={colors.textSecondary}
            accessibilityElementsHidden
          />
          <Text style={styles.walkTitle}>{MOBILE_TEXTS.planner.details.walkLegTitle}</Text>
        </View>
        <Text style={styles.legMeta}>
          {formatDistance(leg.distanceM)}
          {durationS > 0 ? ` · ${formatDuration(durationS)}` : ''}
        </Text>
      </View>

      <View style={styles.stopRow}>
        <Text maxFontSizeMultiplier={1.35} style={styles.timeText}>
          {formatWarsawTimeHHMM(leg.departAt)}
        </Text>
        <View style={styles.stopInfo}>
          <Text style={styles.stopName}>{leg.from}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.departAt} />
        </View>
      </View>

      <View style={styles.stopRow}>
        <Text maxFontSizeMultiplier={1.35} style={styles.timeText}>
          {formatWarsawTimeHHMM(leg.arriveAt)}
        </Text>
        <View style={styles.stopInfo}>
          <Text style={styles.stopName}>{leg.to}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.arriveAt} />
        </View>
      </View>
    </View>
  );
}

function StopTimeBlock({
  expectedIso,
  scheduledIso,
  realtime,
  isCanceled,
}: {
  expectedIso: string;
  scheduledIso: string;
  realtime: boolean;
  isCanceled: boolean;
}) {
  const expectedHHMM = formatWarsawTimeHHMM(expectedIso);
  const scheduledHHMM = formatWarsawTimeHHMM(scheduledIso);
  const delayLabel = isCanceled ? null : computeStopDelayLabel(expectedIso, scheduledIso, realtime);
  const isLate = delayLabel !== null && !delayLabel.startsWith('-');
  const isEarly = delayLabel !== null && delayLabel.startsWith('-');
  const showScheduled = delayLabel !== null && scheduledHHMM !== expectedHHMM;

  return (
    <View style={styles.timeColumn}>
      <Text
        maxFontSizeMultiplier={1.35}
        style={[styles.timeText, isCanceled && styles.timeTextCanceled]}
      >
        {expectedHHMM}
      </Text>
      {delayLabel ? (
        <View style={styles.stopDelayRow}>
          <Text
            maxFontSizeMultiplier={1.3}
            style={[styles.delayText, isLate && styles.delayLate, isEarly && styles.delayEarly]}
          >
            {delayLabel}
          </Text>
          {showScheduled ? (
            <Text maxFontSizeMultiplier={1.3} style={styles.scheduledSmallText}>
              ({scheduledHHMM})
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function RideLegSection({
  leg,
  journeyDepartAt,
  demoMode,
  legAlerts,
  isCanceled,
}: {
  leg: RideLeg;
  journeyDepartAt: string;
  demoMode: boolean;
  legAlerts: readonly JourneyAlert[];
  isCanceled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const durationS = legDurationSeconds(leg.departAt, leg.arriveAt);
  const intermediateStops = leg.stops.length > 2 ? leg.stops.slice(1, -1) : [];
  const source = resolveDepartureDataSource(leg.realtime, demoMode);
  const legDelayLabel = isCanceled
    ? null
    : (computeStopDelayLabel(leg.departAt, leg.scheduledDepartAt, leg.realtime) ??
      computeStopDelayLabel(leg.arriveAt, leg.scheduledArriveAt, leg.realtime));
  const isOnTime = leg.realtime && !isCanceled && legDelayLabel === null && legAlerts.length === 0;

  return (
    <View style={styles.rideSection}>
      <View style={styles.legHeader}>
        <LineBadge line={leg.line} mode={leg.mode} color={leg.color} size="md" />
        <Text style={styles.headsignText} numberOfLines={2}>
          {MOBILE_TEXTS.planner.details.directionPrefix} {leg.headsign}
        </Text>
      </View>

      <View style={styles.legStatusRow}>
        <JourneyDataSourceBadge source={source} />
        {isCanceled ? (
          <View style={styles.canceledBadge}>
            <Text maxFontSizeMultiplier={1.3} style={styles.canceledBadgeText}>
              {MOBILE_TEXTS.planner.live.canceledBadge}
            </Text>
          </View>
        ) : legDelayLabel ? (
          <Text
            maxFontSizeMultiplier={1.35}
            style={[
              styles.delayText,
              !legDelayLabel.startsWith('-') ? styles.delayLate : styles.delayEarly,
            ]}
          >
            {legDelayLabel}
          </Text>
        ) : isOnTime ? (
          <Text maxFontSizeMultiplier={1.35} style={styles.onTimeText}>
            {MOBILE_TEXTS.departures.onTime}
          </Text>
        ) : null}
      </View>

      {legAlerts.length > 0 ? (
        <View style={styles.legAlertsWrap}>
          {legAlerts.map((alert) => (
            <JourneyCardAlertRow key={alert.incidentId} alert={alert} />
          ))}
        </View>
      ) : null}

      <View style={styles.stopRow}>
        <StopTimeBlock
          expectedIso={leg.departAt}
          scheduledIso={leg.scheduledDepartAt}
          realtime={leg.realtime}
          isCanceled={isCanceled}
        />
        <View style={styles.stopInfo}>
          <Text style={styles.stopNameBold}>{leg.from}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.departAt} />
        </View>
      </View>

      {intermediateStops.length > 0 ? (
        <View style={styles.intermediateSection}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel={
              expanded
                ? MOBILE_TEXTS.planner.details.hideStops
                : `${MOBILE_TEXTS.planner.details.showStops} (${formatStopsCount(intermediateStops.length)})`
            }
            onPress={() => setExpanded((prev) => !prev)}
            style={({ pressed }) => [
              styles.toggleStopsBtn,
              pressed && styles.toggleStopsBtnPressed,
            ]}
          >
            <Ionicons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text style={styles.toggleStopsText}>
              {formatStopsCount(intermediateStops.length)}
              {durationS > 0 ? ` · ${formatDuration(durationS)}` : ''}
            </Text>
          </Pressable>

          {expanded ? (
            <View style={styles.intermediateList}>
              {intermediateStops.map((stop, idx) => {
                const expHHMM = formatWarsawTimeHHMM(stop.at);
                const schedHHMM = formatWarsawTimeHHMM(stop.scheduledAt);
                const diffLabel = computeStopDelayLabel(stop.at, stop.scheduledAt, leg.realtime);
                return (
                  <View
                    key={`${stop.name}-${stop.scheduledAt}-${idx}`}
                    style={styles.intermediateRow}
                  >
                    <Text maxFontSizeMultiplier={1.35} style={styles.intermediateTime}>
                      {expHHMM}
                    </Text>
                    <Text style={styles.intermediateName}>
                      {stop.name}
                      {diffLabel && schedHHMM !== expHHMM ? ` (${schedHHMM}, ${diffLabel})` : ''}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : durationS > 0 ? (
        <Text style={styles.directDurationText}>{formatDuration(durationS)}</Text>
      ) : null}

      <View style={styles.stopRow}>
        <StopTimeBlock
          expectedIso={leg.arriveAt}
          scheduledIso={leg.scheduledArriveAt}
          realtime={leg.realtime}
          isCanceled={isCanceled}
        />
        <View style={styles.stopInfo}>
          <Text style={styles.stopNameBold}>{leg.to}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.arriveAt} />
        </View>
      </View>
    </View>
  );
}

export function JourneyTimeline({ journey, demoMode, liveMeta = null }: JourneyTimelineProps) {
  const canceledSet = new Set(liveMeta?.canceledLegIndices ?? []);
  const sortedAlerts = sortJourneyAlertsForDisplay(journey.alerts);
  const missedTransfer =
    liveMeta?.disruption?.kind === 'missed_transfer' ? liveMeta.disruption : null;

  return (
    <View style={styles.container}>
      {journey.legs.map((leg, index) => {
        const showMissedTransferAfter =
          missedTransfer !== null && missedTransfer.arrivingLegIndex === index;

        return (
          <View
            key={
              leg.kind === 'walk' ? `walk-${index}` : `ride-${leg.line}-${leg.ref.tripId}-${index}`
            }
          >
            {leg.kind === 'walk' ? (
              <WalkLegSection leg={leg} journeyDepartAt={journey.departAt} />
            ) : (
              <RideLegSection
                leg={leg}
                journeyDepartAt={journey.departAt}
                demoMode={demoMode}
                legAlerts={sortedAlerts.filter((alert) => alert.legIndex === index)}
                isCanceled={canceledSet.has(index)}
              />
            )}
            {showMissedTransferAfter ? (
              <View style={styles.missedTransferInline} accessible accessibilityRole="alert">
                <Ionicons
                  name="alert-circle"
                  size={16}
                  color={colors.danger}
                  accessibilityElementsHidden
                />
                <Text maxFontSizeMultiplier={1.35} style={styles.missedTransferInlineText}>
                  {formatDisruptionMessage(missedTransfer)}
                </Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
  walkSection: {
    backgroundColor: colors.surface,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    gap: spacing.sm,
  },
  rideSection: {
    backgroundColor: colors.background,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    gap: spacing.sm,
  },
  legHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  legStatusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
    rowGap: 2,
  },
  legAlertsWrap: {
    gap: spacing.xs,
  },
  onTimeText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  canceledBadge: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
  },
  canceledBadgeText: {
    ...typography.label,
    color: colors.danger,
  },
  walkBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  walkTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  legMeta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  headsignText: {
    ...typography.body,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  timeColumn: {
    minWidth: 64,
    flexShrink: 0,
    gap: 2,
  },
  timeText: {
    ...typography.timeRegular,
    color: colors.textPrimary,
  },
  timeTextCanceled: {
    color: colors.danger,
    textDecorationLine: 'line-through',
  },
  stopDelayRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 3,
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
  scheduledSmallText: {
    ...typography.timeCaption,
    color: colors.textMuted,
  },
  stopInfo: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  stopName: {
    ...typography.body,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  stopNameBold: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  dayBadge: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
  },
  dayBadgeText: {
    ...typography.label,
    color: colors.warning,
  },
  intermediateSection: {
    marginLeft: 64 + spacing.md,
    gap: spacing.xs,
  },
  toggleStopsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    alignSelf: 'flex-start',
  },
  toggleStopsBtnPressed: {
    opacity: 0.65,
  },
  toggleStopsText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  intermediateList: {
    borderLeftWidth: 2,
    borderLeftColor: colors.borderSubtle,
    paddingLeft: spacing.md,
    gap: spacing.xs,
  },
  intermediateRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  intermediateTime: {
    ...typography.timeCaption,
    color: colors.textMuted,
    minWidth: 44,
    flexShrink: 0,
  },
  intermediateName: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  directDurationText: {
    ...typography.caption,
    color: colors.textMuted,
    marginLeft: 64 + spacing.md,
  },
  missedTransferInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    backgroundColor: colors.dangerSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.dangerBorder,
  },
  missedTransferInlineText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.danger,
    flex: 1,
    minWidth: 0,
  },
});
