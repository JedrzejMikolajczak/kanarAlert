import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { appClock, useAppConfig, useLocation } from '../api';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../theme';
import { ErrorState } from './ErrorState';
import { LoadingState } from './LoadingState';
import { ScreenContainer } from './ScreenContainer';

type PlaceholderTabScreenProps = {
  title: string;
  description: string;
};

function getLocationStatusText(status: ReturnType<typeof useLocation>['status'], source: string) {
  if (source === 'demo') {
    return MOBILE_TEXTS.location.statusDemo;
  }
  switch (status) {
    case 'loading':
      return MOBILE_TEXTS.location.statusLoading;
    case 'granted':
      return MOBILE_TEXTS.location.statusGranted;
    case 'denied':
      return MOBILE_TEXTS.location.statusDenied;
    case 'unavailable':
      return MOBILE_TEXTS.location.statusUnavailable;
    case 'error':
      return MOBILE_TEXTS.location.statusError;
  }
}

export function PlaceholderTabScreen({ title, description }: PlaceholderTabScreenProps) {
  const { config, isLoading, isRetrying, error, retry, isMockMode } = useAppConfig();
  const location = useLocation();

  if (isLoading && !config) {
    return (
      <ScreenContainer>
        <LoadingState />
      </ScreenContainer>
    );
  }

  if (error && !config) {
    return (
      <ScreenContainer>
        <ErrorState
          error={error}
          isRetrying={isRetrying}
          onRetry={() => {
            void retry();
          }}
        />
      </ScreenContainer>
    );
  }

  const serverTimeFormatted = config ? appClock.formatTimeHHMM(config.serverTime) : null;
  const locationText = getLocationStatusText(location.status, location.source);

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.description}>{description}</Text>

        <View style={styles.card}>
          <View style={styles.row}>
            <Ionicons
              name={isMockMode ? 'flask-outline' : 'cloud-done-outline'}
              size={20}
              color={colors.primary}
              accessibilityElementsHidden
            />
            <Text style={styles.cardLabel}>
              {isMockMode ? MOBILE_TEXTS.placeholders.modeMock : MOBILE_TEXTS.placeholders.modeLive}
            </Text>
          </View>
          {serverTimeFormatted ? (
            <Text style={styles.meta}>
              {MOBILE_TEXTS.placeholders.serverTimeLabel}: {serverTimeFormatted}
            </Text>
          ) : null}
          {config ? <Text style={styles.meta}>{config.gtfs.attribution}</Text> : null}
        </View>

        <View style={styles.card}>
          <View style={styles.row}>
            <Ionicons
              name={location.status === 'granted' ? 'location-outline' : 'location-sharp'}
              size={20}
              color={location.status === 'granted' ? colors.success : colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text style={styles.cardLabel}>{locationText}</Text>
          </View>
          {location.source !== 'demo' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.location.refreshAction}
              onPress={() => {
                void location.refresh();
              }}
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.buttonPressed]}
            >
              <Text style={styles.secondaryButtonLabel}>{MOBILE_TEXTS.location.refreshAction}</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  description: {
    ...typography.body,
    color: colors.textSecondary,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cardLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flex: 1,
  },
  meta: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  secondaryButton: {
    marginTop: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  secondaryButtonLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
});
