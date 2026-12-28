import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Incident } from '@kanaralert/shared';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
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

    return (
      <View style={styles.confirmedBar} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <View style={styles.topRow}>
          <View style={styles.messageWrap}>
            <Text style={styles.confirmedTitle}>
              {MOBILE_TEXTS.report.reportedPrefix} {title}
            </Text>
            {banner.undoError ? (
              <Text style={styles.undoErrorText} accessibilityRole="alert">
                {banner.undoError}
              </Text>
            ) : null}
          </View>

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
                banner.isUndoing && styles.buttonDisabled,
                pressed && !banner.isUndoing && styles.pressed,
              ]}
            >
              {banner.isUndoing ? (
                <ActivityIndicator size="small" color={colors.textPrimary} />
              ) : (
                <Text style={styles.undoButtonText}>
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
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.offlineBg,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 6,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  messageWrap: {
    flex: 1,
    flexShrink: 1,
    gap: 2,
  },
  confirmedTitle: {
    ...typography.caption,
    color: colors.textOnDark,
    fontWeight: '600',
  },
  undoErrorText: {
    ...typography.caption,
    color: colors.warningBorder,
    fontWeight: '600',
  },
  undoButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoButtonText: {
    ...typography.caption,
    color: colors.textPrimary,
    fontWeight: '700',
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
  },
  ticketReminderWrap: {
    paddingRight: spacing.sm,
    paddingBottom: spacing.xs,
  },
  withdrawnBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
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
    marginHorizontal: spacing.md,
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
    marginHorizontal: spacing.md,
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
