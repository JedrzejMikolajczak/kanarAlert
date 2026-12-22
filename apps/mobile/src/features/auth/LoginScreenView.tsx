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
import { getUserErrorMessage } from '../../api';
import { ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { useAuth } from './AuthProvider';
import { validateLoginInput, type LoginFieldErrors } from './validation';

export function LoginScreenView() {
  const router = useRouter();
  const { login, hasPendingAction, pendingActionLabel, cancelPendingAction, completeAuthFlow } =
    useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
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

    const validation = validateLoginInput({ email, password });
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
      await login(validation.data);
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
            style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
              accessibilityElementsHidden
            />
            <Text style={styles.backButtonText}>{MOBILE_TEXTS.auth.cancelButton}</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.headerBlock}>
            <Text accessibilityRole="header" style={styles.title}>
              {MOBILE_TEXTS.auth.loginTitle}
            </Text>
            <Text style={styles.subtitle}>{MOBILE_TEXTS.auth.loginSubtitle}</Text>
          </View>

          {hasPendingAction ? (
            <View accessible accessibilityRole="summary" style={styles.infoBanner}>
              <Ionicons
                name="information-circle-outline"
                size={20}
                color={colors.primary}
                accessibilityElementsHidden
              />
              <Text style={styles.infoBannerText}>
                {pendingActionLabel
                  ? `${MOBILE_TEXTS.auth.pendingActionWithLabelPrefix} ${pendingActionLabel}`
                  : MOBILE_TEXTS.auth.pendingLoginHint}
              </Text>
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
                placeholder={MOBILE_TEXTS.auth.passwordPlaceholder}
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="current-password"
                returnKeyType="done"
                editable={!isSubmitting}
                onSubmitEditing={() => {
                  void handleSubmit();
                }}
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

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.auth.loginButton}
            accessibilityState={{ disabled: isSubmitting, busy: isSubmitting }}
            disabled={isSubmitting}
            onPress={() => {
              void handleSubmit();
            }}
            style={({ pressed }) => [
              styles.submitButton,
              (pressed || isSubmitting) && styles.submitButtonPressed,
            ]}
          >
            {isSubmitting ? <ActivityIndicator size="small" color={colors.textOnPrimary} /> : null}
            <Text style={styles.submitButtonText}>
              {isSubmitting ? MOBILE_TEXTS.auth.submittingLogin : MOBILE_TEXTS.auth.loginButton}
            </Text>
          </Pressable>

          <View style={styles.switchRow}>
            <Text style={styles.switchPrompt}>{MOBILE_TEXTS.auth.switchToRegisterPrompt}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.auth.switchToRegisterAction}
              disabled={isSubmitting}
              onPress={() => {
                router.replace('/auth/register');
              }}
              style={({ pressed }) => [styles.switchButton, pressed && styles.switchButtonPressed]}
            >
              <Text style={styles.switchActionText}>
                {MOBILE_TEXTS.auth.switchToRegisterAction}
              </Text>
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
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  backButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  backButtonText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  headerBlock: {
    gap: spacing.xs,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  infoBannerText: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '600',
    flex: 1,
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
    backgroundColor: colors.background,
    ...typography.body,
    color: colors.textPrimary,
  },
  passwordWrap: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.background,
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
  fieldErrorText: {
    ...typography.caption,
    color: colors.danger,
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
    backgroundColor: colors.primarySoft,
  },
  switchActionText: {
    ...typography.bodyBold,
    color: colors.primary,
  },
});
