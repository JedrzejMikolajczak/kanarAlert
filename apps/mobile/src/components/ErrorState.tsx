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
};

export function ErrorState({
  title = MOBILE_TEXTS.states.errorTitle,
  error,
  message,
  onRetry,
  retryLabel = MOBILE_TEXTS.states.retry,
  isRetrying = false,
}: ErrorStateProps) {
  const resolvedMessage = message ?? (error !== undefined ? getUserErrorMessage(error) : undefined);

  return (
    <View style={styles.container}>
      <View accessible accessibilityRole="alert" style={styles.alertContent}>
        <View style={styles.iconWrap}>
          <Ionicons
            name="alert-circle-outline"
            size={36}
            color={colors.danger}
            accessibilityElementsHidden
          />
        </View>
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
            (pressed || isRetrying) && styles.retryButtonPressed,
          ]}
        >
          {isRetrying ? <ActivityIndicator size="small" color={colors.textOnPrimary} /> : null}
          <Text style={styles.retryLabel}>{retryLabel}</Text>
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
    padding: spacing.xl,
    gap: spacing.sm,
  },
  alertContent: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: radii.full,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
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
    marginTop: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 180,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonPressed: {
    backgroundColor: colors.primaryPressed,
  },
  retryLabel: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
});
