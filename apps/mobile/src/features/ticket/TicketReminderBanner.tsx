import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '../../theme';
import { TICKET_REMINDER_TEXT, type TicketReminderVariant } from './ticketReminder';

export type TicketReminderBannerProps = {
  variant?: TicketReminderVariant;
};

/**
 * Neutralne przypomnienie o ważnym bilecie (sekcje 3 i 6 backlogu).
 * Wyłącznie do odczytu: bez przycisków, bez linków do zakupu i bez dodatkowych dotknięć.
 * Celowo używa `accessibilityRole="text"` (nie `alert`), aby nie zagnieżdżać drugiego alertu
 * w pasku po zgłoszeniu i nie powodować podwójnego odczytu w VoiceOver.
 */
export function TicketReminderBanner({ variant = 'light' }: TicketReminderBannerProps) {
  const isDark = variant === 'dark';

  return (
    <View
      accessible
      accessibilityRole="text"
      style={[styles.container, isDark ? styles.containerDark : styles.containerLight]}
    >
      <Ionicons
        name="ticket-outline"
        size={18}
        color={isDark ? colors.textOnDark : colors.textSecondary}
        style={styles.icon}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={[styles.text, isDark ? styles.textDark : styles.textLight]}>
        {TICKET_REMINDER_TEXT}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  containerLight: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
  },
  containerDark: {
    backgroundColor: colors.primaryPressed,
    borderColor: colors.textSecondary,
  },
  icon: {
    marginTop: 1,
    flexShrink: 0,
  },
  text: {
    ...typography.caption,
    flex: 1,
    minWidth: 0,
  },
  textLight: {
    color: colors.textPrimary,
  },
  textDark: {
    color: colors.textOnDark,
  },
});
