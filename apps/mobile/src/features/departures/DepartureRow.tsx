import { Ionicons } from '@expo/vector-icons';
import type { Departure } from '@kanaralert/shared';
import { StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, SCREEN_PADDING, spacing, typography } from '../../theme';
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

type SourceMetaStyle = {
  textColor: string;
  iconName: keyof typeof Ionicons.glyphMap | null;
};

/**
 * Rozróżnienie źródła danych odjazdu rozpoznawalne także bez koloru (ikona + etykieta):
 * - na żywo: zielony akcent + ikona radio,
 * - demo: bursztynowy akcent + ikona flask,
 * - rozkład: spokojny tekst bez zbędnej plakietki.
 */
const SOURCE_META_STYLES: Readonly<Record<DepartureDataSource, SourceMetaStyle>> = {
  live: {
    textColor: colors.success,
    iconName: 'radio-outline',
  },
  demo: {
    textColor: colors.warning,
    iconName: 'flask-outline',
  },
  schedule: {
    textColor: colors.textMuted,
    iconName: null,
  },
};

export function DepartureRow({ departure, countdown, demoMode, lineColor }: DepartureRowProps) {
  const source = resolveDepartureDataSource(departure.realtime, demoMode);
  const sourceLabel = getDepartureDataSourceLabel(source);
  const sourceStyle = SOURCE_META_STYLES[source];

  const scheduledTimeHHMM = formatTimeWarsaw(departure.scheduledAt);
  const expectedTimeHHMM = formatTimeWarsaw(departure.expectedAt);
  const delayLabel = formatDelayMinutes(departure.delayS);
  const isDelayed = delayLabel !== null && !delayLabel.startsWith('-');
  const isEarly = delayLabel !== null && delayLabel.startsWith('-');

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
        <LineBadge
          line={departure.line}
          color={lineColor}
          mode={departure.mode}
          size="md"
          fixedWidth={52}
        />
      </View>

      <View style={styles.mainColumn}>
        <Text style={styles.headsign} numberOfLines={2}>
          {departure.headsign}
        </Text>

        <View style={styles.metaRow}>
          <View style={styles.sourceWrap}>
            {sourceStyle.iconName ? (
              <Ionicons
                name={sourceStyle.iconName}
                size={13}
                color={sourceStyle.textColor}
                accessibilityElementsHidden
              />
            ) : null}
            <Text style={[styles.sourceText, { color: sourceStyle.textColor }]}>{sourceLabel}</Text>
          </View>

          {delayLabel !== null ? (
            <>
              <Text style={styles.metaDot}>·</Text>
              <Text style={styles.scheduledText}>{scheduledTimeHHMM}</Text>
              <Text
                style={[
                  styles.delayText,
                  isDelayed && styles.delayLate,
                  isEarly && styles.delayEarly,
                ]}
              >
                {delayLabel}
              </Text>
            </>
          ) : countdown.isRelative ? (
            <>
              <Text style={styles.metaDot}>·</Text>
              <Text style={styles.scheduledText}>{expectedTimeHHMM}</Text>
            </>
          ) : null}
        </View>
      </View>

      <View style={styles.timeColumn}>
        <Text
          maxFontSizeMultiplier={1.4}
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
    minHeight: MIN_TOUCH_TARGET + 12,
    paddingVertical: spacing.md,
    paddingHorizontal: SCREEN_PADDING,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  badgeColumn: {
    flexShrink: 0,
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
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
    gap: spacing.xs,
  },
  sourceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  sourceText: {
    ...typography.caption,
    fontWeight: '600',
  },
  metaDot: {
    ...typography.caption,
    color: colors.textMuted,
  },
  scheduledText: {
    ...typography.timeCaption,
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
  timeColumn: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countdownText: {
    ...typography.timeDisplay,
    color: colors.textPrimary,
    textAlign: 'right',
  },
  countdownNow: {
    color: colors.textPrimary,
  },
  countdownDelayed: {
    color: colors.danger,
  },
});
