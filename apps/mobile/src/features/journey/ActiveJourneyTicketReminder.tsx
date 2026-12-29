import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing } from '../../theme';
import { TicketReminderBanner } from '../ticket';

type ActiveJourneyTicketReminderProps = {
  onDismiss: () => void;
};

/**
 * Jednorazowe przypomnienie o bilecie na zakładce Mapa po rozpoczęciu podróży.
 * Pokazuje pełną treść `TicketReminderBanner` i osobny przycisk zamknięcia min. 48 px,
 * w układzie nad mapą (nigdy nie zasłania trasy).
 */
export function ActiveJourneyTicketReminder({ onDismiss }: ActiveJourneyTicketReminderProps) {
  return (
    <View style={styles.container}>
      <View style={styles.bannerWrap}>
        <TicketReminderBanner variant="light" />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={MOBILE_TEXTS.journey.dismissTicketReminderLabel}
        onPress={onDismiss}
        style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
      >
        <Ionicons name="close" size={20} color={colors.textPrimary} accessibilityElementsHidden />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingLeft: SCREEN_PADDING,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  bannerWrap: {
    flex: 1,
    minWidth: 0,
  },
  closeButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pressed: {
    backgroundColor: colors.surfaceMuted,
  },
});
