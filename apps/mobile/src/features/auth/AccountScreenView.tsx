import { Ionicons } from '@expo/vector-icons';
import { ERROR_MESSAGES, MOBILE_TEXTS } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppConfig } from '../../api';
import { LoadingState, ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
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
        <View style={styles.headerRow}>
          <Text accessibilityRole="header" style={styles.title}>
            {MOBILE_TEXTS.auth.accountTitle}
          </Text>
          {isMockMode ? (
            <View style={styles.modeBadge}>
              <Text style={styles.modeBadgeText}>{MOBILE_TEXTS.placeholders.modeMock}</Text>
            </View>
          ) : null}
        </View>

        {status === 'authenticated' && user ? (
          <View style={styles.accountBlock}>
            <View style={styles.userHeader}>
              <Ionicons
                name="person-circle-outline"
                size={36}
                color={colors.textPrimary}
                accessibilityElementsHidden
              />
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

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.auth.logoutButton}
              accessibilityState={{ disabled: isLoggingOut, busy: isLoggingOut }}
              disabled={isLoggingOut}
              onPress={() => {
                void handleLogout();
              }}
              style={({ pressed }) => [
                styles.logoutButton,
                (pressed || isLoggingOut) && styles.logoutButtonPressed,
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
              <Text maxFontSizeMultiplier={1.35} style={styles.logoutButtonText}>
                {isLoggingOut ? MOBILE_TEXTS.auth.loggingOut : MOBILE_TEXTS.auth.logoutButton}
              </Text>
            </Pressable>
          </View>
        ) : status === 'offline_unverified' ? (
          <View style={styles.accountBlock}>
            <View accessible accessibilityRole="alert" style={styles.alertSection}>
              <Text style={styles.sectionHeading}>{MOBILE_TEXTS.auth.offlineSessionTitle}</Text>
              <Text style={styles.description}>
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
                <Text maxFontSizeMultiplier={1.35} style={styles.primaryButtonText}>
                  {MOBILE_TEXTS.states.retry}
                </Text>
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
                  styles.logoutButton,
                  (pressed || isLoggingOut) && styles.logoutButtonPressed,
                ]}
              >
                <Text maxFontSizeMultiplier={1.35} style={styles.logoutButtonText}>
                  {MOBILE_TEXTS.auth.logoutButton}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.accountBlock}>
            <View style={styles.guestCopy}>
              <Text style={styles.sectionHeading}>{MOBILE_TEXTS.auth.guestHeading}</Text>
              <Text style={styles.description}>{MOBILE_TEXTS.auth.guestDescription}</Text>
            </View>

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
                <Text maxFontSizeMultiplier={1.35} style={styles.primaryButtonText}>
                  {MOBILE_TEXTS.auth.loginButton}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.auth.registerButton}
                onPress={() => {
                  router.push('/auth/register');
                }}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed && styles.secondaryButtonPressed,
                ]}
              >
                <Text maxFontSizeMultiplier={1.35} style={styles.secondaryButtonText}>
                  {MOBILE_TEXTS.auth.registerButton}
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        <View style={styles.sectionDivider} />

        <View style={styles.legalSection}>
          <Text accessibilityRole="header" style={styles.sectionLabel}>
            {MOBILE_TEXTS.auth.legalSectionTitle}
          </Text>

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
              size={18}
              color={colors.textMuted}
              accessibilityElementsHidden
            />
          </Pressable>

          <View style={styles.rowDivider} />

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
              size={18}
              color={colors.textMuted}
              accessibilityElementsHidden
            />
          </Pressable>
        </View>

        <View style={styles.sectionDivider} />

        <View style={styles.ztmSection}>
          <Text accessibilityRole="header" style={styles.sectionLabel}>
            {MOBILE_TEXTS.auth.ztmSectionTitle}
          </Text>
          {config?.gtfs.attribution ? (
            <Text style={styles.attributionText}>{config.gtfs.attribution}</Text>
          ) : isConfigLoading ? (
            <Text style={styles.attributionText}>{MOBILE_TEXTS.auth.ztmLoading}</Text>
          ) : (
            <View style={styles.ztmErrorWrap}>
              <Text style={styles.attributionText}>{MOBILE_TEXTS.auth.ztmUnavailable}</Text>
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
                    (pressed || isConfigRetrying) && styles.secondaryButtonPressed,
                  ]}
                >
                  <Text maxFontSizeMultiplier={1.35} style={styles.secondaryButtonText}>
                    {MOBILE_TEXTS.states.retry}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          )}
          <Text style={styles.disclaimerText}>{MOBILE_TEXTS.auth.ztmDisclaimer}</Text>
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  accountBlock: {
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  guestCopy: {
    gap: spacing.xs,
  },
  sectionHeading: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  description: {
    ...typography.body,
    color: colors.textSecondary,
  },
  userHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  userInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  label: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  email: {
    ...typography.heading,
    color: colors.textPrimary,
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
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm,
  },
  modeBadgeText: {
    ...typography.label,
    color: colors.textSecondary,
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
  secondaryButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  secondaryButtonText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  logoutButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  logoutButtonPressed: {
    backgroundColor: colors.dangerSoft,
  },
  logoutButtonText: {
    ...typography.bodyBold,
    color: colors.danger,
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  legalSection: {
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  sectionLabel: {
    ...typography.label,
    color: colors.textMuted,
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.xs,
  },
  listRow: {
    minHeight: MIN_TOUCH_TARGET + 4,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  listRowPressed: {
    backgroundColor: colors.surface,
  },
  listRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
  },
  listRowText: {
    ...typography.body,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: SCREEN_PADDING,
  },
  ztmSection: {
    paddingTop: spacing.lg,
    gap: spacing.xs,
  },
  attributionText: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingHorizontal: SCREEN_PADDING,
  },
  disclaimerText: {
    ...typography.caption,
    color: colors.textMuted,
    paddingHorizontal: SCREEN_PADDING,
  },
  ztmErrorWrap: {
    gap: spacing.sm,
  },
  inlineRetryButton: {
    alignSelf: 'flex-start',
    marginHorizontal: SCREEN_PADDING,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
