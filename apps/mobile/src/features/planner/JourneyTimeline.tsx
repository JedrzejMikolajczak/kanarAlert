import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey, type RideLeg, type WalkLeg } from '@kanaralert/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { formatDistance, formatDuration, formatStopsCount } from './plannerFormatting';
import {
  formatWarsawDateShort,
  formatWarsawTimeHHMM,
  getWarsawDayDiff,
  parseIsoToMs,
} from './plannerTime';

type JourneyTimelineProps = {
  journey: Journey;
};

function DayBadge({ baseIso, targetIso }: { baseIso: string; targetIso: string }) {
  const diff = getWarsawDayDiff(baseIso, targetIso);
  if (diff <= 0) {
    return null;
  }
  const dateShort = formatWarsawDateShort(targetIso);
  return (
    <View style={styles.dayBadge}>
      <Text style={styles.dayBadgeText}>
        {MOBILE_TEXTS.planner.card.nextDayBadge}
        {dateShort ? ` (${dateShort})` : ''}
      </Text>
    </View>
  );
}

function legDurationSeconds(departAt: string, arriveAt: string): number {
  const start = parseIsoToMs(departAt);
  const end = parseIsoToMs(arriveAt);
  if (start === null || end === null || end <= start) {
    return 0;
  }
  return Math.round((end - start) / 1000);
}

function WalkLegCard({ leg, journeyDepartAt }: { leg: WalkLeg; journeyDepartAt: string }) {
  const durationS = legDurationSeconds(leg.departAt, leg.arriveAt);

  return (
    <View style={styles.walkCard}>
      <View style={styles.legHeader}>
        <View style={styles.walkBadge}>
          <Ionicons
            name="walk-outline"
            size={18}
            color={colors.textPrimary}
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
        <Text style={styles.timeText}>{formatWarsawTimeHHMM(leg.departAt)}</Text>
        <View style={styles.stopInfo}>
          <Text style={styles.stopName}>{leg.from}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.departAt} />
        </View>
      </View>

      <View style={styles.stopRow}>
        <Text style={styles.timeText}>{formatWarsawTimeHHMM(leg.arriveAt)}</Text>
        <View style={styles.stopInfo}>
          <Text style={styles.stopName}>{leg.to}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.arriveAt} />
        </View>
      </View>
    </View>
  );
}

function RideLegCard({ leg, journeyDepartAt }: { leg: RideLeg; journeyDepartAt: string }) {
  const [expanded, setExpanded] = useState(false);
  const durationS = legDurationSeconds(leg.departAt, leg.arriveAt);
  const intermediateStops = leg.stops.length > 2 ? leg.stops.slice(1, -1) : [];

  return (
    <View style={styles.rideCard}>
      <View style={styles.legHeader}>
        <LineBadge line={leg.line} mode={leg.mode} color={leg.color} size="md" />
        <Text style={styles.headsignText}>
          {MOBILE_TEXTS.planner.details.directionPrefix} {leg.headsign}
        </Text>
      </View>

      <View style={styles.stopRow}>
        <Text style={styles.timeText}>{formatWarsawTimeHHMM(leg.departAt)}</Text>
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
              color={colors.primary}
              accessibilityElementsHidden
            />
            <Text style={styles.toggleStopsText}>
              {formatStopsCount(intermediateStops.length)}
              {durationS > 0 ? ` · ${formatDuration(durationS)}` : ''}
            </Text>
          </Pressable>

          {expanded ? (
            <View style={styles.intermediateList}>
              {intermediateStops.map((stop, idx) => (
                <View key={`${stop.name}-${stop.at}-${idx}`} style={styles.intermediateRow}>
                  <Text style={styles.intermediateTime}>{formatWarsawTimeHHMM(stop.at)}</Text>
                  <Text style={styles.intermediateName}>{stop.name}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : durationS > 0 ? (
        <Text style={styles.directDurationText}>{formatDuration(durationS)}</Text>
      ) : null}

      <View style={styles.stopRow}>
        <Text style={styles.timeText}>{formatWarsawTimeHHMM(leg.arriveAt)}</Text>
        <View style={styles.stopInfo}>
          <Text style={styles.stopNameBold}>{leg.to}</Text>
          <DayBadge baseIso={journeyDepartAt} targetIso={leg.arriveAt} />
        </View>
      </View>
    </View>
  );
}

export function JourneyTimeline({ journey }: JourneyTimelineProps) {
  return (
    <View style={styles.container}>
      {journey.legs.map((leg, index) =>
        leg.kind === 'walk' ? (
          <WalkLegCard key={`walk-${index}`} leg={leg} journeyDepartAt={journey.departAt} />
        ) : (
          <RideLegCard
            key={`ride-${leg.line}-${leg.departAt}-${index}`}
            leg={leg}
            journeyDepartAt={journey.departAt}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.md,
  },
  walkCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderStyle: 'dashed',
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  rideCard: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  legHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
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
    flexShrink: 1,
  },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  timeText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    minWidth: 52,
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
    marginLeft: 52 + spacing.md,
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
    opacity: 0.7,
  },
  toggleStopsText: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '600',
  },
  intermediateList: {
    borderLeftWidth: 2,
    borderLeftColor: colors.border,
    paddingLeft: spacing.md,
    gap: spacing.xs,
  },
  intermediateRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  intermediateTime: {
    ...typography.caption,
    color: colors.textMuted,
    minWidth: 42,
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
    marginLeft: 52 + spacing.md,
  },
});
