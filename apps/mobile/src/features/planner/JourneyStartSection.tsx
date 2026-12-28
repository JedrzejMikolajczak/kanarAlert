import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { shouldShowTicketReminderForJourney, TicketReminderBanner } from '../ticket';

type JourneyStartSectionProps = {
  journey: Journey;
  started: boolean;
  onStart: () => void;
};

/**
 * Sekcja rozpoczęcia podróży z przypomnieniem o bilecie (T20).
 * Po kliknięciu „Rozpocznij podróż” wyświetla neutralny baner potwierdzający oraz
 * przypomnienie o ważnym bilecie (bez nawigacji krok po kroku i bez linków do zakupu biletów).
 */
export function JourneyStartSection({ started, onStart }: JourneyStartSectionProps) {
  return (
    <View style={styles.container}>
      {started ? (
        <View accessible accessibilityRole="alert" style={styles.startedBanner}>
          <Ionicons
            name="checkmark-circle-outline"
            size={22}
            color={colors.success}
            accessibilityElementsHidden
          />
          <Text style={styles.startedText}>
            {MOBILE_TEXTS.planner.details.journeyStartedBanner}
          </Text>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.planner.details.startJourneyButton}
          onPress={onStart}
          style={({ pressed }) => [styles.startButton, pressed && styles.startButtonPressed]}
        >
          <Ionicons
            name="navigate-outline"
            size={20}
            color={colors.textOnPrimary}
            accessibilityElementsHidden
          />
          <Text maxFontSizeMultiplier={1.35} style={styles.startButtonLabel}>
            {MOBILE_TEXTS.planner.details.startJourneyButton}
          </Text>
        </Pressable>
      )}
      {shouldShowTicketReminderForJourney(started) ? (
        <TicketReminderBanner variant="light" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  startButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  startButtonPressed: {
    backgroundColor: colors.primaryPressed,
  },
  startButtonLabel: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
  startedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  startedText: {
    ...typography.bodyBold,
    color: colors.success,
    flex: 1,
    minWidth: 0,
  },
});
