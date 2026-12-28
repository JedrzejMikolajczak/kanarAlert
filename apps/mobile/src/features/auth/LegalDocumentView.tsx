import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppConfig } from '../../api';
import { ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';

type LegalDocumentKind = 'terms' | 'privacy';

export function LegalDocumentView({ kind }: { kind: LegalDocumentKind }) {
  const router = useRouter();
  const { config } = useAppConfig();

  const title = kind === 'terms' ? MOBILE_TEXTS.legal.termsTitle : MOBILE_TEXTS.legal.privacyTitle;
  const sections =
    kind === 'terms' ? MOBILE_TEXTS.legal.termsSections : MOBILE_TEXTS.legal.privacySections;

  return (
    <ScreenContainer edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.auth.backButton}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(tabs)/account');
            }
          }}
          style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
        >
          <Ionicons
            name="chevron-back"
            size={22}
            color={colors.textPrimary}
            accessibilityElementsHidden
          />
          <Text maxFontSizeMultiplier={1.35} style={styles.backButtonText}>
            {MOBILE_TEXTS.auth.backButton}
          </Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View accessible accessibilityRole="summary" style={styles.draftBanner}>
          <Ionicons
            name="warning-outline"
            size={18}
            color={colors.warning}
            accessibilityElementsHidden
          />
          <Text style={styles.draftBannerText}>{MOBILE_TEXTS.legal.draftBanner}</Text>
        </View>

        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {kind === 'terms' && config?.termsVersion ? (
            <Text style={styles.versionText}>Wersja: {config.termsVersion}</Text>
          ) : null}
        </View>

        {sections.map((section, index) => (
          <View key={section.heading}>
            {index > 0 ? <View style={styles.divider} /> : null}
            <View style={styles.sectionBlock}>
              <Text accessibilityRole="header" style={styles.sectionHeading}>
                {section.heading}
              </Text>
              <Text style={styles.sectionBody}>{section.body}</Text>
            </View>
          </View>
        ))}

        {config?.gtfs.attribution ? (
          <>
            <View style={styles.divider} />
            <Text style={styles.attributionText}>{config.gtfs.attribution}</Text>
          </>
        ) : null}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    paddingHorizontal: SCREEN_PADDING - spacing.sm,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  backButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  backButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  backButtonText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  content: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.md,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  draftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  draftBannerText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.warning,
    flex: 1,
  },
  titleBlock: {
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  versionText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  sectionBlock: {
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  sectionHeading: {
    ...typography.subheading,
    color: colors.textPrimary,
  },
  sectionBody: {
    ...typography.body,
    color: colors.textSecondary,
  },
  attributionText: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingTop: spacing.xs,
  },
});
