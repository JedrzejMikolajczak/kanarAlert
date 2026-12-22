import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useServerConnection } from '../api';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../theme';

export function OfflineBanner() {
  const { isOffline, retry } = useServerConnection();
  const insets = useSafeAreaInsets();

  if (!isOffline) {
    return null;
  }

  return (
    <View style={[styles.wrapper, { paddingTop: Math.max(insets.top, spacing.sm) }]}>
      <View style={styles.content}>
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.messageRow}
        >
          <Ionicons
            name="cloud-offline-outline"
            size={20}
            color={colors.offlineText}
            accessibilityElementsHidden
          />
          <Text style={styles.text}>{MOBILE_TEXTS.states.offlineBanner}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.states.retry}
          onPress={() => {
            void retry();
          }}
          style={({ pressed }) => [styles.retryButton, pressed && styles.retryButtonPressed]}
        >
          <Text style={styles.retryLabel}>{MOBILE_TEXTS.states.retry}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: colors.offlineBg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
  },
  messageRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  text: {
    ...typography.bodyBold,
    color: colors.offlineText,
    flexShrink: 1,
  },
  retryButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.offlineText,
  },
  retryButtonPressed: {
    opacity: 0.75,
  },
  retryLabel: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.offlineText,
  },
});
