import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LineSummary, type StopGroup } from '@kanaralert/shared';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppConfig, useServerConnection } from '../../api';
import { EmptyState, ErrorState, LoadingState } from '../../components';
import {
  colors,
  MIN_TOUCH_TARGET,
  radii,
  REPORT_FAB_CLEARANCE,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';
import { DepartureRow } from './DepartureRow';
import { useDeparturesBoard } from './useDeparturesBoard';

export type DepartureBoardProps = {
  stop: StopGroup;
  lineMap: ReadonlyMap<string, LineSummary>;
  onChangeStop: () => void;
};

export function DepartureBoard({ stop, lineMap, onChangeStop }: DepartureBoardProps) {
  const { config } = useAppConfig();
  const { isOffline } = useServerConnection();
  const demoMode = config?.demoMode ?? false;

  const {
    stop: loadedStop,
    departures,
    isInitialLoading,
    isRetrying,
    error,
    hasRefreshError,
    retry,
  } = useDeparturesBoard(stop.id);

  const effectiveStop = loadedStop ?? stop;

  const showStaleBanner = !isInitialLoading && error === null && (isOffline || hasRefreshError);
  const staleMessage = isOffline
    ? MOBILE_TEXTS.departures.staleNotice
    : MOBILE_TEXTS.departures.refreshErrorNotice;

  return (
    <View style={styles.container}>
      <View style={styles.stopHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.departures.backToStopsLabel}
          onPress={onChangeStop}
          style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
        >
          <Ionicons
            name="arrow-back"
            size={20}
            color={colors.textPrimary}
            accessibilityElementsHidden
          />
        </Pressable>

        <View style={styles.stopHeaderText}>
          <Text accessibilityRole="header" style={styles.stopName} numberOfLines={2}>
            {effectiveStop.name}
          </Text>
          <Text style={styles.refreshHint}>{MOBILE_TEXTS.departures.autoRefreshHint}</Text>
        </View>
      </View>

      {showStaleBanner ? (
        <View style={styles.staleBanner}>
          <View accessible accessibilityRole="alert" style={styles.staleContent}>
            <Ionicons
              name="cloud-offline-outline"
              size={18}
              color={colors.warning}
              accessibilityElementsHidden
            />
            <Text style={styles.staleText}>{staleMessage}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.states.retry}
            onPress={retry}
            style={({ pressed }) => [styles.staleRetryButton, pressed && styles.staleRetryPressed]}
          >
            <Text maxFontSizeMultiplier={1.3} style={styles.staleRetryText}>
              {MOBILE_TEXTS.states.retry}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {isInitialLoading ? (
        <LoadingState message={MOBILE_TEXTS.departures.boardLoading} />
      ) : error !== null ? (
        <ErrorState
          title={MOBILE_TEXTS.departures.boardErrorTitle}
          error={error}
          onRetry={retry}
          isRetrying={isRetrying}
        />
      ) : departures.length === 0 ? (
        <EmptyState
          title={MOBILE_TEXTS.departures.boardEmptyTitle}
          description={MOBILE_TEXTS.departures.boardEmptyDescription}
          actionLabel={MOBILE_TEXTS.states.retry}
          onAction={retry}
        />
      ) : (
        <FlatList
          data={departures}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.listContent}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => (
            <DepartureRow
              departure={item.departure}
              countdown={item.countdown}
              demoMode={demoMode}
              lineColor={lineMap.get(item.departure.line)?.color}
            />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  stopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.xs,
    paddingRight: SCREEN_PADDING,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.background,
    gap: spacing.xs,
  },
  backButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  backButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  stopHeaderText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  stopName: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  refreshHint: {
    ...typography.caption,
    color: colors.textMuted,
  },
  staleBanner: {
    backgroundColor: colors.warningSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.warningBorder,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  staleContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  staleText: {
    ...typography.caption,
    color: colors.warning,
    flex: 1,
    minWidth: 0,
  },
  staleRetryButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.warning,
    justifyContent: 'center',
  },
  staleRetryPressed: {
    backgroundColor: colors.warningBorder,
  },
  staleRetryText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.warning,
  },
  listContent: {
    paddingBottom: REPORT_FAB_CLEARANCE,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
});
