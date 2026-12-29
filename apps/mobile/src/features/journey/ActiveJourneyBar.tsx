import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { formatWarsawTimeHHMM, getWarsawDayDiff } from '../planner/plannerTime';
import { getJourneyDestination, type MapIncidentsScope } from './activeJourneyStore';

type ActiveJourneyBarProps = {
  journey: Journey;
  scope: MapIncidentsScope;
  offRouteCount: number;
  showOffRouteCount: boolean;
  onChangeScope: (scope: MapIncidentsScope) => void;
  onOpenDetails: () => void;
  onEndJourney: () => void;
};

/**
 * Niski, zwarty pasek aktywnej podróży nad mapą i listą zgłoszeń:
 * - cel podróży i godzina przyjazdu (dotknięcie otwiera szczegóły połączenia),
 * - przycisk „Zakończ”,
 * - przełącznik „Moja trasa” / „Wszystko” oraz licznik zgłoszeń poza trasą.
 */
export function ActiveJourneyBar({
  journey,
  scope,
  offRouteCount,
  showOffRouteCount,
  onChangeScope,
  onOpenDetails,
  onEndJourney,
}: ActiveJourneyBarProps) {
  const destination = getJourneyDestination(journey);
  const arrivalTime = formatWarsawTimeHHMM(journey.arriveAt);
  const nextDay = getWarsawDayDiff(journey.departAt, journey.arriveAt) > 0;
  const arrivalLabel = nextDay
    ? `${MOBILE_TEXTS.journey.arrivalPrefix} ${arrivalTime} (${MOBILE_TEXTS.planner.card.nextDayBadge})`
    : `${MOBILE_TEXTS.journey.arrivalPrefix} ${arrivalTime}`;

  const offRouteText = `${offRouteCount} ${MOBILE_TEXTS.journey.offRouteSuffix}`;

  return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${MOBILE_TEXTS.journey.activeBarDestinationLabel}: ${destination}. ${arrivalLabel}. ${MOBILE_TEXTS.journey.openDetailsHint}`}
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
            <Text style={styles.arrivalText} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {arrivalLabel}
            </Text>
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
    gap: 1,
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
  arrivalText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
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
