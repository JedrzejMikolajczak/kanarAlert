import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import {
  JourneyCardAlertRow,
  JourneyDataSourceBadge,
  JourneyDisruptionBanner,
} from '../planner/JourneyLiveBadges';
import {
  getJourneyTimingSummary,
  sortJourneyAlertsForDisplay,
  type JourneyLiveMeta,
} from '../planner/journeyRefresh';
import { formatWarsawTimeHHMM, getWarsawDayDiff } from '../planner/plannerTime';
import { getJourneyDestination, type MapIncidentsScope } from './activeJourneyStore';

type ActiveJourneyBarProps = {
  journey: Journey;
  demoMode: boolean;
  liveMeta: JourneyLiveMeta;
  refreshError?: unknown | null;
  scope: MapIncidentsScope;
  offRouteCount: number;
  showOffRouteCount: boolean;
  onChangeScope: (scope: MapIncidentsScope) => void;
  onOpenDetails: () => void;
  onEndJourney: () => void;
  onReplan?: () => void;
};

/**
 * Zwarty pasek aktywnej podróży nad mapą i listą zgłoszeń:
 * - cel podróży, przewidywana godzina przyjazdu, opóźnienie i rozkładowa oraz źródło danych,
 * - przycisk „Zakończ”,
 * - ostrzeżenie o utrudnieniu / straconej przesiadce z „Szukaj od nowa” jednym dotknięciem,
 * - informacja „stan z HH:MM” przy braku sieci lub braku danych na żywo,
 * - przełącznik „Moja trasa” / „Wszystko” oraz licznik zgłoszeń poza trasą.
 */
export function ActiveJourneyBar({
  journey,
  demoMode,
  liveMeta,
  refreshError = null,
  scope,
  offRouteCount,
  showOffRouteCount,
  onChangeScope,
  onOpenDetails,
  onEndJourney,
  onReplan,
}: ActiveJourneyBarProps) {
  const destination = getJourneyDestination(journey);
  const timing = getJourneyTimingSummary(journey, demoMode);
  const nextDay = getWarsawDayDiff(journey.departAt, journey.arriveAt) > 0;
  const arrivalDelayLabel = timing.arriveDelayLabel;
  const isArriveLate = arrivalDelayLabel !== null && !arrivalDelayLabel.startsWith('-');
  const isArriveEarly = arrivalDelayLabel !== null && arrivalDelayLabel.startsWith('-');
  const showScheduledArrive =
    arrivalDelayLabel !== null && timing.scheduledArriveHHMM !== timing.expectedArriveHHMM;

  const arrivalTimeText = nextDay
    ? `${timing.expectedArriveHHMM} (${MOBILE_TEXTS.planner.card.nextDayBadge})`
    : timing.expectedArriveHHMM;

  const arrivalA11yParts = [
    `${MOBILE_TEXTS.journey.arrivalPrefix} ${arrivalTimeText}`,
    ...(arrivalDelayLabel ? [`${arrivalDelayLabel}`] : []),
    ...(showScheduledArrive
      ? [`${MOBILE_TEXTS.planner.live.scheduledTimePrefix} ${timing.scheduledArriveHHMM}`]
      : []),
    ...(timing.sourceLongLabel ? [timing.sourceLongLabel] : []),
  ];

  const sortedAlerts = sortJourneyAlertsForDisplay(journey.alerts);
  const primaryAlert = sortedAlerts[0] ?? null;
  const showStaleInfo = Boolean(refreshError || liveMeta.refreshUnavailable);
  const staleTimeHHMM = formatWarsawTimeHHMM(liveMeta.updatedAtMs);
  const offRouteText = `${offRouteCount} ${MOBILE_TEXTS.journey.offRouteSuffix}`;

  return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${MOBILE_TEXTS.journey.activeBarDestinationLabel}: ${destination}. ${arrivalA11yParts.join(', ')}. ${MOBILE_TEXTS.journey.openDetailsHint}`}
          onPress={onOpenDetails}
          style={({ pressed }) => [styles.destinationButton, pressed && styles.pressed]}
        >
          <View style={styles.destinationTextWrap}>
            <View style={styles.destinationTitleRow}>
              <Text style={styles.destinationTitle} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                {destination}
              </Text>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={colors.textSecondary}
                accessibilityElementsHidden
              />
            </View>

            <View style={styles.arrivalRow}>
              <Text maxFontSizeMultiplier={1.35} style={styles.arrivalMainText}>
                {MOBILE_TEXTS.journey.arrivalPrefix} {arrivalTimeText}
              </Text>
              {arrivalDelayLabel ? (
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={[
                    styles.delayText,
                    isArriveLate && styles.delayLate,
                    isArriveEarly && styles.delayEarly,
                  ]}
                >
                  {arrivalDelayLabel}
                </Text>
              ) : null}
              {showScheduledArrive ? (
                <Text maxFontSizeMultiplier={1.3} style={styles.scheduledText}>
                  ({MOBILE_TEXTS.planner.live.scheduledTimePrefix.toLowerCase()}{' '}
                  {timing.scheduledArriveHHMM})
                </Text>
              ) : null}
            </View>

            {timing.source || showStaleInfo ? (
              <View style={styles.sourceMetaRow}>
                {timing.source ? <JourneyDataSourceBadge source={timing.source} /> : null}
                {showStaleInfo ? (
                  <Text maxFontSizeMultiplier={1.3} style={styles.staleText}>
                    {MOBILE_TEXTS.journey.refreshStalePrefix} {staleTimeHHMM}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.journey.endButtonLabel}
          onPress={onEndJourney}
          style={({ pressed }) => [styles.endButton, pressed && styles.pressed]}
        >
          <Text maxFontSizeMultiplier={1.25} numberOfLines={1} style={styles.endButtonText}>
            {MOBILE_TEXTS.journey.endButton}
          </Text>
        </Pressable>
      </View>

      {liveMeta.disruption && onReplan ? (
        <JourneyDisruptionBanner disruption={liveMeta.disruption} onReplan={onReplan} compact />
      ) : null}

      {primaryAlert ? (
        <JourneyCardAlertRow alert={primaryAlert} extraCount={sortedAlerts.length - 1} />
      ) : null}

      <View style={styles.scopeRow}>
        <View
          accessibilityRole="tablist"
          accessibilityLabel={MOBILE_TEXTS.journey.scopeLabel}
          style={styles.segmented}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: scope === 'route' }}
            accessibilityLabel={MOBILE_TEXTS.journey.scopeMyRoute}
            onPress={() => onChangeScope('route')}
            style={({ pressed }) => [
              styles.segmentButton,
              scope === 'route' && styles.segmentButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Text
              maxFontSizeMultiplier={1.2}
              numberOfLines={1}
              style={[styles.segmentLabel, scope === 'route' && styles.segmentLabelActive]}
            >
              {MOBILE_TEXTS.journey.scopeMyRoute}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: scope === 'all' }}
            accessibilityLabel={MOBILE_TEXTS.journey.scopeAll}
            onPress={() => onChangeScope('all')}
            style={({ pressed }) => [
              styles.segmentButton,
              scope === 'all' && styles.segmentButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Text
              maxFontSizeMultiplier={1.2}
              numberOfLines={1}
              style={[styles.segmentLabel, scope === 'all' && styles.segmentLabelActive]}
            >
              {MOBILE_TEXTS.journey.scopeAll}
            </Text>
          </Pressable>
        </View>

        {scope === 'route' && showOffRouteCount && offRouteCount > 0 ? (
          <Text
            accessible
            accessibilityRole="text"
            accessibilityLabel={`${offRouteCount} ${MOBILE_TEXTS.journey.offRouteAccessibilitySuffix}`}
            maxFontSizeMultiplier={1.25}
            style={styles.offRouteText}
          >
            {offRouteText}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.xs,
    gap: spacing.xs,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  destinationButton: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingVertical: spacing.xs,
  },
  destinationTextWrap: {
    gap: 2,
  },
  destinationTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  destinationTitle: {
    ...typography.subheading,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  arrivalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  arrivalMainText: {
    ...typography.timeRegular,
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
  scheduledText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
  },
  sourceMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
    rowGap: 2,
  },
  staleText: {
    ...typography.timeCaption,
    color: colors.warning,
    fontWeight: '600',
  },
  endButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  endButtonText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  scopeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: spacing.xs,
    columnGap: spacing.sm,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: 2,
    flexShrink: 0,
  },
  segmentButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm + 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentButtonActive: {
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  segmentLabel: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  segmentLabelActive: {
    color: colors.textPrimary,
    fontWeight: '700',
  },
  offRouteText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
