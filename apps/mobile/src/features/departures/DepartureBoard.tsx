import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LineSummary, type StopGroup } from '@kanaralert/shared';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppConfig, useServerConnection } from '../../api';
import { EmptyState, ErrorState, LineBadge, LoadingState } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { DepartureRow } from './DepartureRow';
import { useDeparturesBoard } from './useDeparturesBoard';

export type DepartureBoardProps = {
  stop: StopGroup;
  lineMap: ReadonlyMap<string, LineSummary>;
  onChangeStop: () => void;
};

const MAX_HEADER_LINES = 8;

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
  const visibleLines = effectiveStop.lines.slice(0, MAX_HEADER_LINES);
  const hiddenLinesCount = Math.max(0, effectiveStop.lines.length - visibleLines.length);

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
            color={colors.primary}
            accessibilityElementsHidden
          />
          <Text style={styles.backButtonText}>{MOBILE_TEXTS.departures.changeStopButton}</Text>
        </Pressable>

        <Text accessibilityRole="header" style={styles.stopName}>
          {effectiveStop.name}
        </Text>

        {visibleLines.length > 0 ? (
          <View style={styles.headerLinesWrap}>
            {visibleLines.map((line) => {
              const info = lineMap.get(line);
              return (
                <LineBadge key={line} line={line} color={info?.color} mode={info?.mode} size="sm" />
              );
            })}
            {hiddenLinesCount > 0 ? (
              <View style={styles.moreLinesBadge}>
                <Text style={styles.moreLinesText}>+{hiddenLinesCount}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <Text style={styles.refreshHint}>{MOBILE_TEXTS.departures.autoRefreshHint}</Text>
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
            <Text style={styles.staleRetryText}>{MOBILE_TEXTS.states.retry}</Text>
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
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    gap: spacing.xs + 2,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingRight: spacing.md,
    gap: spacing.xs,
    borderRadius: radii.sm,
  },
  backButtonPressed: {
    backgroundColor: colors.primarySoft,
  },
  backButtonText: {
    ...typography.bodyBold,
    color: colors.primary,
  },
  stopName: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  headerLinesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  moreLinesBadge: {
    minHeight: 24,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreLinesText: {
    ...typography.label,
    color: colors.textSecondary,
  },
  refreshHint: {
    ...typography.caption,
    color: colors.textMuted,
  },
  staleBanner: {
    backgroundColor: colors.warningSoft,
    borderBottomWidth: 1,
    borderBottomColor: colors.warningBorder,
    paddingHorizontal: spacing.lg,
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
    flexShrink: 1,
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
    paddingBottom: spacing.xl,
  },
  separator: {
    height: 1,
    backgroundColor: colors.borderSubtle,
  },
});
