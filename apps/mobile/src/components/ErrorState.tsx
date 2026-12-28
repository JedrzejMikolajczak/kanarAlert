import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { getUserErrorMessage } from '../api';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../theme';

type ErrorStateProps = {
  title?: string;
  error?: unknown;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  isRetrying?: boolean;
  buttonVariant?: 'primary' | 'secondary';
};

export function ErrorState({
  title = MOBILE_TEXTS.states.errorTitle,
  error,
  message,
  onRetry,
  retryLabel = MOBILE_TEXTS.states.retry,
  isRetrying = false,
  buttonVariant = 'primary',
}: ErrorStateProps) {
  const resolvedMessage = message ?? (error !== undefined ? getUserErrorMessage(error) : undefined);
  const isSecondary = buttonVariant === 'secondary';

  return (
    <View style={styles.container}>
      <View accessible accessibilityRole="alert" style={styles.alertContent}>
        <Ionicons
          name="alert-circle-outline"
          size={28}
          color={colors.danger}
          accessibilityElementsHidden
        />
        <Text style={styles.title}>{title}</Text>
        {resolvedMessage ? <Text style={styles.message}>{resolvedMessage}</Text> : null}
      </View>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
          accessibilityState={{ busy: isRetrying, disabled: isRetrying }}
          disabled={isRetrying}
          onPress={onRetry}
          style={({ pressed }) => [
            styles.retryButton,
            isSecondary ? styles.retryButtonSecondary : styles.retryButtonPrimary,
            (pressed || isRetrying) &&
              (isSecondary ? styles.retryButtonSecondaryPressed : styles.retryButtonPrimaryPressed),
          ]}
        >
          {isRetrying ? (
            <ActivityIndicator
              size="small"
              color={isSecondary ? colors.textPrimary : colors.textOnPrimary}
            />
          ) : null}
          <Text
            maxFontSizeMultiplier={1.35}
            style={[
              styles.retryLabel,
              isSecondary ? styles.retryLabelSecondary : styles.retryLabelPrimary,
            ]}
          >
            {retryLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    gap: spacing.sm,
  },
  alertContent: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  title: {
    ...typography.heading,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  message: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 168,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.md,
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonPrimary: {
    backgroundColor: colors.primary,
  },
  retryButtonPrimaryPressed: {
    backgroundColor: colors.primaryPressed,
  },
  retryButtonSecondary: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  retryButtonSecondaryPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  retryLabel: {
    ...typography.bodyBold,
  },
  retryLabelPrimary: {
    color: colors.textOnPrimary,
  },
  retryLabelSecondary: {
    color: colors.textPrimary,
  },
});
