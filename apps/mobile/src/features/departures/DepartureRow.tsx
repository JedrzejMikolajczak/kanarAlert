import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Departure } from '@kanaralert/shared';
import { StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import {
  buildDepartureAccessibilityLabel,
  formatDelayMinutes,
  formatTimeWarsaw,
  getDepartureDataSourceLabel,
  resolveDepartureDataSource,
  type DepartureCountdown,
  type DepartureDataSource,
} from './departuresLogic';

export type DepartureRowProps = {
  departure: Departure;
  countdown: Exclude<DepartureCountdown, { kind: 'departed' }>;
  demoMode: boolean;
  lineColor?: string | null;
};

type SourceBadgeTheme = {
  backgroundColor: string;
  borderColor: string;
  textColor: string;
  iconName: keyof typeof Ionicons.glyphMap;
};

/**
 * „demo” nigdy nie może wyglądać jak „na żywo”:
 * - na żywo: zielony akcent + ikona radio,
 * - demo: bursztynowy akcent + ikona flask,
 * - rozkład: neutralny szary + ikona kalendarza/zegara.
 */
const SOURCE_BADGE_THEMES: Readonly<Record<DepartureDataSource, SourceBadgeTheme>> = {
  live: {
    backgroundColor: colors.successSoft,
    borderColor: colors.successBorder,
    textColor: colors.success,
    iconName: 'radio-outline',
  },
  demo: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
    textColor: colors.warning,
    iconName: 'flask-outline',
  },
  schedule: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.borderSubtle,
    textColor: colors.textSecondary,
    iconName: 'calendar-outline',
  },
};

export function DepartureRow({ departure, countdown, demoMode, lineColor }: DepartureRowProps) {
  const source = resolveDepartureDataSource(departure.realtime, demoMode);
  const sourceLabel = getDepartureDataSourceLabel(source);
  const sourceTheme = SOURCE_BADGE_THEMES[source];

  const scheduledTimeHHMM = formatTimeWarsaw(departure.scheduledAt);
  const expectedTimeHHMM = formatTimeWarsaw(departure.expectedAt);
  const delayLabel = formatDelayMinutes(departure.delayS);
  const isDelayed = delayLabel !== null && !delayLabel.startsWith('-');

  const accessibilityLabel = buildDepartureAccessibilityLabel({
    departure,
    countdown,
    expectedTimeHHMM,
    scheduledTimeHHMM,
    delayLabel,
    source,
  });

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={accessibilityLabel}
      style={styles.row}
    >
      <View style={styles.badgeColumn}>
        <LineBadge line={departure.line} color={lineColor} mode={departure.mode} size="md" />
      </View>

      <View style={styles.mainColumn}>
        <Text style={styles.headsign} numberOfLines={2}>
          {departure.headsign}
        </Text>

        <View style={styles.metaRow}>
          <View
            style={[
              styles.sourceBadge,
              {
                backgroundColor: sourceTheme.backgroundColor,
                borderColor: sourceTheme.borderColor,
              },
            ]}
          >
            <Ionicons
              name={sourceTheme.iconName}
              size={12}
              color={sourceTheme.textColor}
              accessibilityElementsHidden
            />
            <Text style={[styles.sourceBadgeText, { color: sourceTheme.textColor }]}>
              {sourceLabel}
            </Text>
          </View>

          {delayLabel !== null ? (
            <View style={styles.delayWrap}>
              <Text style={styles.scheduledText}>
                {MOBILE_TEXTS.departures.scheduledPrefix} {scheduledTimeHHMM}
              </Text>
              <Text style={[styles.delayText, isDelayed ? styles.delayLate : styles.delayEarly]}>
                {delayLabel}
              </Text>
            </View>
          ) : countdown.isRelative ? (
            <Text style={styles.scheduledText}>{expectedTimeHHMM}</Text>
          ) : null}
        </View>
      </View>

      <View style={styles.timeColumn}>
        <Text
          style={[
            styles.countdownText,
            countdown.kind === 'now' && styles.countdownNow,
            isDelayed && styles.countdownDelayed,
          ]}
        >
          {countdown.label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_TARGET + 16,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  badgeColumn: {
    alignSelf: 'flex-start',
    paddingTop: 2,
  },
  mainColumn: {
    flex: 1,
    flexShrink: 1,
    gap: spacing.xs + 2,
  },
  headsign: {
    ...typography.subheading,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  sourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 2,
    borderRadius: radii.sm,
    borderWidth: 1,
  },
  sourceBadgeText: {
    ...typography.label,
  },
  delayWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  scheduledText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  delayText: {
    ...typography.label,
    fontWeight: '700',
  },
  delayLate: {
    color: colors.danger,
  },
  delayEarly: {
    color: colors.success,
  },
  timeColumn: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    flexShrink: 0,
    maxWidth: 112,
  },
  countdownText: {
    ...typography.subheading,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'right',
  },
  countdownNow: {
    color: colors.primary,
  },
  countdownDelayed: {
    color: colors.danger,
  },
});
