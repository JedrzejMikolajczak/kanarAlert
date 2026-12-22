import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useServerConnection } from '../../api';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { useAuth } from './AuthProvider';

export function AuthNoticeBanner() {
  const { sessionNotice, dismissSessionNotice, pendingActionError, dismissPendingActionError } =
    useAuth();
  const { isOffline } = useServerConnection();
  const insets = useSafeAreaInsets();

  const notice = sessionNotice ?? pendingActionError;
  const onDismiss = sessionNotice ? dismissSessionNotice : dismissPendingActionError;

  if (!notice) {
    return null;
  }

  return (
    <View style={[styles.banner, !isOffline && { paddingTop: Math.max(insets.top, spacing.sm) }]}>
      <View accessible accessibilityRole="alert" style={styles.messageRow}>
        <Ionicons
          name="alert-circle-outline"
          size={20}
          color={colors.danger}
          accessibilityElementsHidden
        />
        <Text style={styles.messageText}>{notice}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={MOBILE_TEXTS.auth.dismissNotice}
        onPress={onDismiss}
        style={({ pressed }) => [styles.dismissButton, pressed && styles.dismissButtonPressed]}
      >
        <Ionicons name="close" size={20} color={colors.danger} accessibilityElementsHidden />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: colors.dangerSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.dangerBorder,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  messageRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  messageText: {
    ...typography.caption,
    color: colors.danger,
    fontWeight: '600',
    flex: 1,
  },
  dismissButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissButtonPressed: {
    backgroundColor: colors.dangerBorder,
  },
});
