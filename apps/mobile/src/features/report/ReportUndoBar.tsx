import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Incident } from '@kanaralert/shared';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  colors,
  elevation,
  MIN_TOUCH_TARGET,
  radii,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';
import { formatIncidentTitle } from '../incidents/categoryMeta';
import type { ReportBannerState } from './reportSubmitController';

export type ReportUndoBarProps = {
  banner: ReportBannerState;
  onUndo: () => void;
  onDismiss: () => void;
  onRetryReport: () => void;
  /**
   * Nazwane miejsce dla T20 (przypomnienie o bilecie po zgłoszeniu kontroli biletów).
   * Renderowane w pasku potwierdzenia wyłącznie dla kategorii `ticket_control`.
   */
  ticketReminderSlot?: ReactNode | ((incident: Incident) => ReactNode);
};

export function ReportUndoBar({
  banner,
  onUndo,
  onDismiss,
  onRetryReport,
  ticketReminderSlot,
}: ReportUndoBarProps) {
  const { fontScale } = useWindowDimensions();
  const stackActionsBelow = fontScale >= 1.3;

  if (banner.kind === 'idle') {
    return null;
  }

  if (banner.kind === 'confirmed') {
    const title = formatIncidentTitle(banner.incident);
    const remainingSec = Math.max(1, Math.ceil(banner.remainingMs / 1000));
    const isTicketControl = banner.incident.category === 'ticket_control';
    const resolvedTicketReminder =
      isTicketControl && ticketReminderSlot !== undefined
        ? typeof ticketReminderSlot === 'function'
          ? ticketReminderSlot(banner.incident)
          : ticketReminderSlot
        : null;

    const actions = (
      <View style={[styles.actionsRow, stackActionsBelow && styles.actionsRowStacked]}>
        {banner.canRetryUndo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              banner.isUndoing
                ? MOBILE_TEXTS.report.undoingLabel
                : `${MOBILE_TEXTS.report.undoButton} (${remainingSec} s)`
            }
            accessibilityState={{ busy: banner.isUndoing, disabled: banner.isUndoing }}
            disabled={banner.isUndoing}
            onPress={onUndo}
            style={({ pressed }) => [
              styles.undoButton,
              stackActionsBelow && styles.undoButtonStacked,
              banner.isUndoing && styles.buttonDisabled,
              pressed && !banner.isUndoing && styles.pressed,
            ]}
          >
            {banner.isUndoing ? (
              <ActivityIndicator size="small" color={colors.textPrimary} />
            ) : (
              <Text maxFontSizeMultiplier={1.35} style={styles.undoButtonText}>
                {MOBILE_TEXTS.report.undoButton} ({remainingSec} s)
              </Text>
            )}
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.report.dismissBarLabel}
          onPress={onDismiss}
          style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={20} color={colors.textOnDark} />
        </Pressable>
      </View>
    );

    return (
      <View style={styles.confirmedBar} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <View style={[styles.topRow, stackActionsBelow && styles.topRowStacked]}>
          <View style={[styles.messageWrap, !stackActionsBelow && styles.messageWrapFlex]}>
            <Text style={styles.confirmedTitle}>
              {MOBILE_TEXTS.report.reportedPrefix} {title}
            </Text>
            {banner.undoError ? (
              <Text style={styles.undoErrorText} accessibilityRole="alert">
                {banner.undoError}
              </Text>
            ) : null}
          </View>

          {actions}
        </View>

        {/* T20: miejsce na przypomnienie o ważnym bilecie po zgłoszeniu kontroli */}
        {resolvedTicketReminder ? (
          <View style={styles.ticketReminderWrap}>{resolvedTicketReminder}</View>
        ) : null}
      </View>
    );
  }

  if (banner.kind === 'withdrawn') {
    return (
      <View style={styles.withdrawnBar} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <Ionicons
          name="checkmark-circle-outline"
          size={20}
          color={colors.success}
          accessibilityElementsHidden
        />
        <Text style={styles.withdrawnText}>{banner.message}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.report.dismissBarLabel}
          onPress={onDismiss}
          style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={20} color={colors.success} />
        </Pressable>
      </View>
    );
  }

  if (banner.kind === 'stale_after_login') {
    return (
      <View style={styles.warningBar} accessibilityRole="alert" accessibilityLiveRegion="assertive">
        <View style={styles.topRow}>
          <Text style={styles.warningText}>{banner.message}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.report.dismissBarLabel}
            onPress={onDismiss}
            style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={20} color={colors.warning} />
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.report.retryReportButton}
          onPress={() => {
            onDismiss();
            onRetryReport();
          }}
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
        >
          <Text style={styles.retryButtonText}>{MOBILE_TEXTS.report.retryReportButton}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.errorBar} accessibilityRole="alert" accessibilityLiveRegion="assertive">
      <Ionicons
        name="alert-circle-outline"
        size={20}
        color={colors.danger}
        accessibilityElementsHidden
      />
      <Text style={styles.errorText}>{banner.message}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={MOBILE_TEXTS.report.dismissBarLabel}
        onPress={onDismiss}
        style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
      >
        <Ionicons name="close" size={20} color={colors.danger} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  confirmedBar: {
    marginHorizontal: SCREEN_PADDING,
    marginBottom: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.offlineBg,
    ...elevation.fab,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  topRowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  messageWrap: {
    minWidth: 0,
    gap: 2,
  },
  messageWrapFlex: {
    flex: 1,
  },
  confirmedTitle: {
    ...typography.bodyBold,
    color: colors.textOnDark,
  },
  undoErrorText: {
    ...typography.caption,
    color: colors.warningBorder,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  actionsRowStacked: {
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  undoButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoButtonStacked: {
    flex: 1,
  },
  undoButtonText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  dismissButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.sm,
    marginRight: -spacing.xs,
  },
  ticketReminderWrap: {
    marginTop: 2,
  },
  withdrawnBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: SCREEN_PADDING,
    marginBottom: spacing.sm,
    paddingVertical: spacing.xs,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: colors.successBorder,
  },
  withdrawnText: {
    ...typography.caption,
    color: colors.success,
    fontWeight: '600',
    flex: 1,
  },
  warningBar: {
    marginHorizontal: SCREEN_PADDING,
    marginBottom: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    gap: spacing.xs,
  },
  warningText: {
    ...typography.caption,
    color: colors.warning,
    fontWeight: '600',
    flex: 1,
  },
  retryButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    ...typography.caption,
    color: colors.textOnPrimary,
    fontWeight: '700',
  },
  errorBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: SCREEN_PADDING,
    marginBottom: spacing.sm,
    paddingVertical: spacing.xs,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
    fontWeight: '600',
    flex: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
