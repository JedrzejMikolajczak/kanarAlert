import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { getUserErrorMessage, useAppConfig } from '../../api';
import { ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { useAuth } from './AuthProvider';
import { validateRegisterInput, type RegisterFieldErrors } from './validation';

export function RegisterScreenView() {
  const router = useRouter();
  const { register, hasPendingAction, pendingActionLabel, cancelPendingAction, completeAuthFlow } =
    useAuth();
  const {
    config,
    isLoading: isConfigLoading,
    isRetrying: isConfigRetrying,
    retry: retryConfig,
  } = useAppConfig();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // Pole zgody domyślnie niezaznaczone.
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);
  const cancelledRef = useRef(false);
  const passwordInputRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const termsVersion = config?.termsVersion ?? null;
  const canSubmit = Boolean(termsVersion) && !isSubmitting;

  const handleCancel = () => {
    cancelledRef.current = true;
    cancelPendingAction();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/account');
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current) {
      return;
    }

    const validation = validateRegisterInput({
      email,
      password,
      acceptTerms,
      termsVersion,
    });
    if (!validation.success) {
      setFieldErrors(validation.errors);
      setFormError(null);
      return;
    }

    submittingRef.current = true;
    cancelledRef.current = false;
    setIsSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    try {
      await register(validation.data);
      if (isMountedRef.current && !cancelledRef.current) {
        completeAuthFlow();
      }
    } catch (error) {
      if (isMountedRef.current) {
        setFormError(getUserErrorMessage(error));
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <ScreenContainer edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.auth.cancelButton}
            onPress={handleCancel}
            style={({ pressed }) => [styles.cancelButton, pressed && styles.cancelButtonPressed]}
          >
            <Text maxFontSizeMultiplier={1.35} style={styles.cancelButtonText}>
              {MOBILE_TEXTS.auth.cancelButton}
            </Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <Text accessibilityRole="header" style={styles.title}>
            {MOBILE_TEXTS.auth.registerTitle}
          </Text>

          {hasPendingAction ? (
            <View accessible accessibilityRole="summary" style={styles.infoBanner}>
              <Ionicons
                name="information-circle-outline"
                size={20}
                color={colors.textPrimary}
                accessibilityElementsHidden
              />
              <Text style={styles.infoBannerText}>
                {pendingActionLabel
                  ? `${MOBILE_TEXTS.auth.pendingActionWithLabelPrefix} ${pendingActionLabel}`
                  : MOBILE_TEXTS.auth.pendingRegisterHint}
              </Text>
            </View>
          ) : null}

          {!termsVersion ? (
            <View
              accessible
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={styles.warningBox}
            >
              <Text style={styles.warningText}>
                {isConfigLoading
                  ? MOBILE_TEXTS.auth.termsUnavailableLoading
                  : MOBILE_TEXTS.auth.termsUnavailableError}
              </Text>
              {!isConfigLoading ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={MOBILE_TEXTS.states.retry}
                  accessibilityState={{ disabled: isConfigRetrying, busy: isConfigRetrying }}
                  disabled={isConfigRetrying}
                  onPress={() => {
                    void retryConfig();
                  }}
                  style={({ pressed }) => [
                    styles.retryConfigButton,
                    (pressed || isConfigRetrying) && styles.retryConfigButtonPressed,
                  ]}
                >
                  {isConfigRetrying ? (
                    <ActivityIndicator size="small" color={colors.warning} />
                  ) : null}
                  <Text style={styles.retryConfigText}>{MOBILE_TEXTS.states.retry}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {formError ? (
            <View
              accessible
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={styles.errorBox}
            >
              <Ionicons
                name="alert-circle-outline"
                size={20}
                color={colors.danger}
                accessibilityElementsHidden
              />
              <Text style={styles.errorBoxText}>{formError}</Text>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>{MOBILE_TEXTS.auth.emailLabel}</Text>
            <TextInput
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                if (fieldErrors.email) {
                  setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }
              }}
              placeholder={MOBILE_TEXTS.auth.emailPlaceholder}
              placeholderTextColor={colors.textMuted}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              autoComplete="email"
              returnKeyType="next"
              editable={!isSubmitting}
              onSubmitEditing={() => passwordInputRef.current?.focus()}
              accessibilityLabel={MOBILE_TEXTS.auth.emailLabel}
              style={[styles.input, fieldErrors.email && styles.inputError]}
            />
            {fieldErrors.email ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={styles.fieldErrorText}
              >
                {fieldErrors.email}
              </Text>
            ) : null}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>{MOBILE_TEXTS.auth.passwordLabel}</Text>
            <View style={[styles.passwordWrap, fieldErrors.password && styles.inputError]}>
              <TextInput
                ref={passwordInputRef}
                value={password}
                onChangeText={(text) => {
                  setPassword(text);
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                }}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                autoComplete="new-password"
                returnKeyType="done"
                editable={!isSubmitting}
                accessibilityLabel={MOBILE_TEXTS.auth.passwordLabel}
                style={styles.passwordInput}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  showPassword ? MOBILE_TEXTS.auth.hidePassword : MOBILE_TEXTS.auth.showPassword
                }
                onPress={() => setShowPassword((prev) => !prev)}
                style={styles.eyeButton}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.textSecondary}
                  accessibilityElementsHidden
                />
              </Pressable>
            </View>
            <Text style={styles.helperText}>{MOBILE_TEXTS.auth.passwordHelper}</Text>
            {fieldErrors.password ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={styles.fieldErrorText}
              >
                {fieldErrors.password}
              </Text>
            ) : null}
          </View>

          <View style={styles.consentBlock}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={MOBILE_TEXTS.auth.acceptTermsCheckboxLabel}
              accessibilityState={{ checked: acceptTerms, disabled: isSubmitting }}
              disabled={isSubmitting}
              onPress={() => {
                setAcceptTerms((prev) => !prev);
                if (fieldErrors.acceptTerms) {
                  setFieldErrors((prev) => ({ ...prev, acceptTerms: undefined }));
                }
              }}
              style={styles.checkboxRow}
            >
              <View style={[styles.checkbox, acceptTerms && styles.checkboxChecked]}>
                {acceptTerms ? (
                  <Ionicons
                    name="checkmark"
                    size={16}
                    color={colors.textOnPrimary}
                    accessibilityElementsHidden
                  />
                ) : null}
              </View>
              <Text style={styles.consentText}>{MOBILE_TEXTS.auth.acceptTermsConsentText}</Text>
            </Pressable>

            <View style={styles.legalLinksRow}>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={MOBILE_TEXTS.auth.termsLinkTitle}
                onPress={() => {
                  router.push('/auth/terms');
                }}
                style={({ pressed }) => [styles.legalLinkBtn, pressed && styles.legalLinkPressed]}
              >
                <Text style={styles.legalLinkText}>{MOBILE_TEXTS.auth.termsLinkTitle}</Text>
              </Pressable>

              <Pressable
                accessibilityRole="link"
                accessibilityLabel={MOBILE_TEXTS.auth.privacyLinkTitle}
                onPress={() => {
                  router.push('/auth/privacy');
                }}
                style={({ pressed }) => [styles.legalLinkBtn, pressed && styles.legalLinkPressed]}
              >
                <Text style={styles.legalLinkText}>{MOBILE_TEXTS.auth.privacyLinkTitle}</Text>
              </Pressable>
            </View>

            {fieldErrors.acceptTerms ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={styles.fieldErrorText}
              >
                {fieldErrors.acceptTerms}
              </Text>
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.auth.registerButton}
            accessibilityState={{ disabled: !canSubmit, busy: isSubmitting }}
            disabled={!canSubmit}
            onPress={() => {
              void handleSubmit();
            }}
            style={({ pressed }) => [
              styles.submitButton,
              !canSubmit && styles.submitButtonDisabled,
              pressed && canSubmit && styles.submitButtonPressed,
            ]}
          >
            {isSubmitting ? <ActivityIndicator size="small" color={colors.textOnPrimary} /> : null}
            <Text maxFontSizeMultiplier={1.35} style={styles.submitButtonText}>
              {isSubmitting
                ? MOBILE_TEXTS.auth.submittingRegister
                : MOBILE_TEXTS.auth.registerButton}
            </Text>
          </Pressable>

          <View style={styles.switchRow}>
            <Text style={styles.switchPrompt}>{MOBILE_TEXTS.auth.switchToLoginPrompt}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.auth.switchToLoginAction}
              disabled={isSubmitting}
              onPress={() => {
                router.replace('/auth/login');
              }}
              style={({ pressed }) => [styles.switchButton, pressed && styles.switchButtonPressed]}
            >
              <Text style={styles.switchActionText}>{MOBILE_TEXTS.auth.switchToLoginAction}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: SCREEN_PADDING - spacing.sm,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  cancelButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    justifyContent: 'center',
  },
  cancelButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  cancelButtonText: {
    ...typography.body,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  scrollContent: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  infoBannerText: {
    ...typography.caption,
    color: colors.textPrimary,
    fontWeight: '600',
    flex: 1,
  },
  warningBox: {
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  warningText: {
    ...typography.body,
    color: colors.warning,
  },
  retryConfigButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.warning,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  retryConfigButtonPressed: {
    backgroundColor: colors.warningBorder,
  },
  retryConfigText: {
    ...typography.bodyBold,
    color: colors.warning,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  errorBoxText: {
    ...typography.body,
    color: colors.danger,
    flex: 1,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  fieldLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  input: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surface,
    ...typography.body,
    color: colors.textPrimary,
  },
  passwordWrap: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
  },
  passwordInput: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    ...typography.body,
    color: colors.textPrimary,
  },
  eyeButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputError: {
    borderColor: colors.danger,
  },
  helperText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  fieldErrorText: {
    ...typography.caption,
    color: colors.danger,
  },
  consentBlock: {
    gap: spacing.xs,
  },
  checkboxRow: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  checkbox: {
    width: 24,
    height: 24,
    marginTop: 1,
    borderRadius: radii.sm,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  consentText: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
  },
  legalLinksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingLeft: 36,
  },
  legalLinkBtn: {
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radii.sm,
  },
  legalLinkPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  legalLinkText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    textDecorationLine: 'underline',
  },
  submitButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  submitButtonDisabled: {
    opacity: 0.55,
  },
  submitButtonPressed: {
    backgroundColor: colors.primaryPressed,
  },
  submitButtonText: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
  switchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  switchPrompt: {
    ...typography.body,
    color: colors.textSecondary,
  },
  switchButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  switchButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  switchActionText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    textDecorationLine: 'underline',
  },
});
