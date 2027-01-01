import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type JourneyAlert } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import {
  formatDisruptionMessage,
  formatJourneyAlertFull,
  formatJourneyAlertShort,
  getJourneyDataSourceLabel,
  type JourneyDataSource,
  type JourneyTransferDisruption,
} from './journeyRefresh';

type SourceStyle = {
  readonly textColor: string;
  readonly iconName: keyof typeof Ionicons.glyphMap | null;
};

/**
 * Zgodne z tablicą Odjazdów (DepartureRow.tsx):
 * - na żywo: zielony akcent + radio,
 * - demo: bursztynowy akcent + kolba,
 * - rozkład: neutralny tekst bez plakietki,
 * - częściowo rozkład: ikona zegara + neutralny tekst (nie udaje danych na żywo).
 */
const SOURCE_STYLES: Readonly<Record<JourneyDataSource, SourceStyle>> = {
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
  partial_schedule: {
    textColor: colors.textSecondary,
    iconName: 'time-outline',
  },
};

export function JourneyDataSourceBadge({
  source,
  dimmed = false,
}: {
  source: JourneyDataSource;
  dimmed?: boolean;
}) {
  const style = SOURCE_STYLES[source];
  const color = dimmed ? colors.textMuted : style.textColor;

  return (
    <View style={styles.sourceWrap}>
      {style.iconName ? (
        <Ionicons name={style.iconName} size={13} color={color} accessibilityElementsHidden />
      ) : null}
      <Text maxFontSizeMultiplier={1.35} style={[styles.sourceText, { color }]}>
        {getJourneyDataSourceLabel(source)}
      </Text>
    </View>
  );
}

export function JourneyCardAlertRow({
  alert,
  extraCount = 0,
}: {
  alert: JourneyAlert;
  extraCount?: number;
}) {
  const isConfirmed = alert.confirmed;
  const iconName = isConfirmed ? 'alert-circle' : 'warning-outline';
  const accentColor = isConfirmed ? colors.danger : colors.warning;

  return (
    <View
      style={[
        styles.cardAlertRow,
        isConfirmed ? styles.cardAlertConfirmed : styles.cardAlertUnconfirmed,
      ]}
    >
      <Ionicons name={iconName} size={15} color={accentColor} accessibilityElementsHidden />
      <Text
        maxFontSizeMultiplier={1.35}
        numberOfLines={2}
        style={[
          styles.cardAlertText,
          { color: accentColor },
          isConfirmed && styles.cardAlertTextConfirmed,
        ]}
      >
        {formatJourneyAlertShort(alert, extraCount)}
      </Text>
    </View>
  );
}

export function JourneyDetailAlertCard({ alert }: { alert: JourneyAlert }) {
  const isConfirmed = alert.confirmed;
  const iconName = isConfirmed ? 'alert-circle' : 'warning-outline';
  const accentColor = isConfirmed ? colors.danger : colors.warning;

  return (
    <View
      accessible
      accessibilityRole="text"
      style={[
        styles.detailAlertCard,
        isConfirmed ? styles.detailAlertConfirmed : styles.detailAlertUnconfirmed,
      ]}
    >
      <Ionicons
        name={iconName}
        size={18}
        color={accentColor}
        style={styles.detailAlertIcon}
        accessibilityElementsHidden
      />
      <Text maxFontSizeMultiplier={1.4} style={[styles.detailAlertText, { color: accentColor }]}>
        {formatJourneyAlertFull(alert)}
      </Text>
    </View>
  );
}

export function JourneyDisruptionBanner({
  disruption,
  onReplan,
  compact = false,
  replanDisabled = false,
}: {
  disruption: JourneyTransferDisruption;
  onReplan: () => void;
  compact?: boolean;
  replanDisabled?: boolean;
}) {
  const message = formatDisruptionMessage(disruption);

  return (
    <View
      accessibilityRole="alert"
      style={[styles.disruptionBox, compact && styles.disruptionBoxCompact]}
    >
      <View style={styles.disruptionMessageRow}>
        <Ionicons
          name="alert-circle"
          size={compact ? 17 : 20}
          color={colors.danger}
          style={styles.disruptionIcon}
          accessibilityElementsHidden
        />
        <Text
          maxFontSizeMultiplier={1.35}
          style={[styles.disruptionText, compact && styles.disruptionTextCompact]}
        >
          {message}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={MOBILE_TEXTS.planner.live.replanButton}
        accessibilityState={{ disabled: replanDisabled }}
        disabled={replanDisabled}
        onPress={onReplan}
        style={({ pressed }) => [
          styles.replanButton,
          (pressed || replanDisabled) && styles.replanButtonPressed,
        ]}
      >
        <Ionicons
          name="refresh-outline"
          size={16}
          color={colors.textPrimary}
          accessibilityElementsHidden
        />
        <Text maxFontSizeMultiplier={1.35} style={styles.replanButtonText}>
          {MOBILE_TEXTS.planner.live.replanButton}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  sourceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  sourceText: {
    ...typography.caption,
    fontWeight: '600',
  },
  cardAlertRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  cardAlertConfirmed: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
  },
  cardAlertUnconfirmed: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
  },
  cardAlertText: {
    ...typography.caption,
    flex: 1,
    minWidth: 0,
  },
  cardAlertTextConfirmed: {
    fontWeight: '600',
  },
  detailAlertCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  detailAlertConfirmed: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
  },
  detailAlertUnconfirmed: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
  },
  detailAlertIcon: {
    marginTop: 2,
  },
  detailAlertText: {
    ...typography.caption,
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  disruptionBox: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  disruptionBoxCompact: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  disruptionMessageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  disruptionIcon: {
    marginTop: 1,
  },
  disruptionText: {
    ...typography.bodyBold,
    color: colors.danger,
    flex: 1,
    minWidth: 0,
  },
  disruptionTextCompact: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.danger,
  },
  replanButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.background,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
  },
  replanButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  replanButtonText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
});
