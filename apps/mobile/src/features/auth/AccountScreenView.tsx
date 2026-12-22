import { Ionicons } from '@expo/vector-icons';
import { ERROR_MESSAGES, MOBILE_TEXTS } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppConfig } from '../../api';
import { LoadingState, ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { useAuth } from './AuthProvider';

export function AccountScreenView() {
  const router = useRouter();
  const { status, user, isHydrated, isRefreshing, hydrateError, logout, refreshMe } = useAuth();
  const {
    config,
    isLoading: isConfigLoading,
    isRetrying: isConfigRetrying,
    error: configError,
    retry: retryConfig,
    isMockMode,
  } = useAppConfig();

  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const logoutGuardRef = useRef(false);

  const handleLogout = async () => {
    if (logoutGuardRef.current) {
      return;
    }
    logoutGuardRef.current = true;
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      logoutGuardRef.current = false;
      setIsLoggingOut(false);
    }
  };

  if (!isHydrated && status === 'hydrating') {
    return (
      <ScreenContainer>
        <LoadingState />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          {MOBILE_TEXTS.auth.accountTitle}
        </Text>

        {status === 'authenticated' && user ? (
          <View style={styles.card}>
            <View style={styles.userHeader}>
              <View style={styles.avatar}>
                <Ionicons
                  name="person"
                  size={24}
                  color={colors.primary}
                  accessibilityElementsHidden
                />
              </View>
              <View style={styles.userInfo}>
                <Text style={styles.label}>{MOBILE_TEXTS.auth.loggedInAs}</Text>
                <Text style={styles.email}>{user.email}</Text>
              </View>
            </View>

            {user.blocked ? (
              <View accessible accessibilityRole="alert" style={styles.blockedBox}>
                <Ionicons
                  name="ban-outline"
                  size={18}
                  color={colors.danger}
                  accessibilityElementsHidden
                />
                <View style={styles.blockedTextWrap}>
                  <Text style={styles.blockedTitle}>{MOBILE_TEXTS.auth.blockedBadge}</Text>
                  <Text style={styles.blockedDescription}>{ERROR_MESSAGES.BLOCKED}</Text>
                </View>
              </View>
            ) : null}

            {isMockMode ? (
              <View style={styles.modeBadge}>
                <Text style={styles.modeBadgeText}>{MOBILE_TEXTS.placeholders.modeMock}</Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.auth.logoutButton}
              accessibilityState={{ disabled: isLoggingOut, busy: isLoggingOut }}
              disabled={isLoggingOut}
              onPress={() => {
                void handleLogout();
              }}
              style={({ pressed }) => [
                styles.secondaryButton,
                (pressed || isLoggingOut) && styles.secondaryButtonPressed,
              ]}
            >
              {isLoggingOut ? (
                <ActivityIndicator size="small" color={colors.danger} />
              ) : (
                <Ionicons
                  name="log-out-outline"
                  size={20}
                  color={colors.danger}
                  accessibilityElementsHidden
                />
              )}
              <Text style={styles.logoutButtonText}>
                {isLoggingOut ? MOBILE_TEXTS.auth.loggingOut : MOBILE_TEXTS.auth.logoutButton}
              </Text>
            </Pressable>
          </View>
        ) : status === 'offline_unverified' ? (
          <View style={styles.card}>
            <View accessible accessibilityRole="alert" style={styles.alertSection}>
              <Text style={styles.cardHeading}>{MOBILE_TEXTS.auth.offlineSessionTitle}</Text>
              <Text style={styles.cardDescription}>
                {hydrateError ?? MOBILE_TEXTS.auth.offlineSessionDescription}
              </Text>
            </View>
            <View style={styles.buttonStack}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.states.retry}
                accessibilityState={{ disabled: isRefreshing, busy: isRefreshing }}
                disabled={isRefreshing}
                onPress={() => {
                  void refreshMe();
                }}
                style={({ pressed }) => [
                  styles.primaryButton,
                  (pressed || isRefreshing) && styles.primaryButtonPressed,
                ]}
              >
                {isRefreshing ? (
                  <ActivityIndicator size="small" color={colors.textOnPrimary} />
                ) : null}
                <Text style={styles.primaryButtonText}>{MOBILE_TEXTS.states.retry}</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.auth.logoutButton}
                accessibilityState={{ disabled: isLoggingOut, busy: isLoggingOut }}
                disabled={isLoggingOut}
                onPress={() => {
                  void handleLogout();
                }}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  (pressed || isLoggingOut) && styles.secondaryButtonPressed,
                ]}
              >
                <Text style={styles.logoutButtonText}>{MOBILE_TEXTS.auth.logoutButton}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardHeading}>{MOBILE_TEXTS.auth.guestHeading}</Text>
            <Text style={styles.cardDescription}>{MOBILE_TEXTS.auth.guestDescription}</Text>

            {isMockMode ? (
              <View style={styles.modeBadge}>
                <Text style={styles.modeBadgeText}>{MOBILE_TEXTS.placeholders.modeMock}</Text>
              </View>
            ) : null}

            <View style={styles.buttonStack}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.auth.loginButton}
                onPress={() => {
                  router.push('/auth/login');
                }}
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.primaryButtonPressed,
                ]}
              >
                <Text style={styles.primaryButtonText}>{MOBILE_TEXTS.auth.loginButton}</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.auth.registerButton}
                onPress={() => {
                  router.push('/auth/register');
                }}
                style={({ pressed }) => [
                  styles.outlineButton,
                  pressed && styles.outlineButtonPressed,
                ]}
              >
                <Text style={styles.outlineButtonText}>{MOBILE_TEXTS.auth.registerButton}</Text>
              </Pressable>
            </View>
          </View>
        )}

        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {MOBILE_TEXTS.auth.legalSectionTitle}
          </Text>
          <View style={styles.listCard}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.auth.termsLinkTitle}
              onPress={() => {
                router.push('/auth/terms');
              }}
              style={({ pressed }) => [styles.listRow, pressed && styles.listRowPressed]}
            >
              <View style={styles.listRowLeft}>
                <Ionicons
                  name="document-text-outline"
                  size={20}
                  color={colors.textSecondary}
                  accessibilityElementsHidden
                />
                <Text style={styles.listRowText}>{MOBILE_TEXTS.auth.termsLinkTitle}</Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={20}
                color={colors.textMuted}
                accessibilityElementsHidden
              />
            </Pressable>

            <View style={styles.divider} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.auth.privacyLinkTitle}
              onPress={() => {
                router.push('/auth/privacy');
              }}
              style={({ pressed }) => [styles.listRow, pressed && styles.listRowPressed]}
            >
              <View style={styles.listRowLeft}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={20}
                  color={colors.textSecondary}
                  accessibilityElementsHidden
                />
                <Text style={styles.listRowText}>{MOBILE_TEXTS.auth.privacyLinkTitle}</Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={20}
                color={colors.textMuted}
                accessibilityElementsHidden
              />
            </Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {MOBILE_TEXTS.auth.ztmSectionTitle}
          </Text>
          <View style={styles.card}>
            {config?.gtfs.attribution ? (
              <Text style={styles.attributionText}>{config.gtfs.attribution}</Text>
            ) : isConfigLoading ? (
              <Text style={styles.cardDescription}>{MOBILE_TEXTS.auth.ztmLoading}</Text>
            ) : (
              <View style={styles.ztmErrorWrap}>
                <Text style={styles.cardDescription}>{MOBILE_TEXTS.auth.ztmUnavailable}</Text>
                {configError ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={MOBILE_TEXTS.states.retry}
                    accessibilityState={{ disabled: isConfigRetrying, busy: isConfigRetrying }}
                    disabled={isConfigRetrying}
                    onPress={() => {
                      void retryConfig();
                    }}
                    style={({ pressed }) => [
                      styles.inlineRetryButton,
                      (pressed || isConfigRetrying) && styles.outlineButtonPressed,
                    ]}
                  >
                    <Text style={styles.outlineButtonText}>{MOBILE_TEXTS.states.retry}</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
            <Text style={styles.disclaimerText}>{MOBILE_TEXTS.auth.ztmDisclaimer}</Text>
          </View>
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  section: {
    gap: spacing.sm,
  },
  sectionTitle: {
    ...typography.subheading,
    color: colors.textPrimary,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  userHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userInfo: {
    flex: 1,
    gap: 2,
  },
  label: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  email: {
    ...typography.subheading,
    color: colors.textPrimary,
  },
  cardHeading: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  cardDescription: {
    ...typography.body,
    color: colors.textSecondary,
  },
  alertSection: {
    gap: spacing.xs,
  },
  blockedBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  blockedTextWrap: {
    flex: 1,
    gap: 2,
  },
  blockedTitle: {
    ...typography.bodyBold,
    color: colors.danger,
  },
  blockedDescription: {
    ...typography.caption,
    color: colors.danger,
  },
  modeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.full,
  },
  modeBadgeText: {
    ...typography.label,
    color: colors.primary,
  },
  buttonStack: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  primaryButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  primaryButtonPressed: {
    backgroundColor: colors.primaryPressed,
  },
  primaryButtonText: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
  outlineButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineButtonPressed: {
    backgroundColor: colors.primarySoft,
  },
  outlineButtonText: {
    ...typography.bodyBold,
    color: colors.primary,
  },
  secondaryButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  secondaryButtonPressed: {
    backgroundColor: colors.dangerBorder,
  },
  logoutButtonText: {
    ...typography.bodyBold,
    color: colors.danger,
  },
  listCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  listRow: {
    minHeight: MIN_TOUCH_TARGET + 4,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  listRowPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  listRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
  },
  listRowText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.borderSubtle,
    marginHorizontal: spacing.lg,
  },
  attributionText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  disclaimerText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  ztmErrorWrap: {
    gap: spacing.sm,
  },
  inlineRetryButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
