import { Ionicons } from '@expo/vector-icons';
import {
  MOBILE_TEXTS,
  type LineSummary,
  type StopGroup,
  type TransportMode,
} from '@kanaralert/shared';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, ErrorState, LineBadge, LoadingState } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';

export type StopListItem = StopGroup & {
  distanceM?: number;
};

export type LineStyleLookup = ReadonlyMap<
  string,
  Pick<LineSummary, 'color' | 'mode'> | { color: string; mode?: TransportMode }
>;

export type StopSearchResultsListProps = {
  stops: readonly StopListItem[];
  onSelectStop: (stop: StopGroup) => void;
  isLoading?: boolean;
  error?: unknown;
  isRetrying?: boolean;
  onRetry?: () => void;
  lineStyles?: LineStyleLookup;
  emptyTitle?: string;
  emptyDescription?: string;
  errorTitle?: string;
  loadingMessage?: string;
  maxVisibleLines?: number;
};

const DEFAULT_MAX_VISIBLE_LINES = 8;

export function formatDistanceLabel(distanceM: number): string {
  const rounded = Math.round(distanceM);
  if (rounded < 1000) {
    return `${rounded} m`;
  }
  const km = (rounded / 1000).toFixed(1).replace('.', ',');
  return `${km} km`;
}

function buildStopRowAccessibilityLabel(stop: StopListItem): string {
  const parts: string[] = [stop.name];
  if (stop.distanceM !== undefined) {
    parts.push(formatDistanceLabel(stop.distanceM));
  }
  if (stop.lines.length > 0) {
    parts.push(`${MOBILE_TEXTS.stops.linesPrefix}: ${stop.lines.join(', ')}`);
  }
  return parts.join(', ');
}

export function StopSearchResultsList({
  stops,
  onSelectStop,
  isLoading = false,
  error,
  isRetrying = false,
  onRetry,
  lineStyles,
  emptyTitle = MOBILE_TEXTS.stops.noResultsTitle,
  emptyDescription = MOBILE_TEXTS.stops.noResultsDescription,
  errorTitle = MOBILE_TEXTS.stops.searchErrorTitle,
  loadingMessage = MOBILE_TEXTS.stops.searching,
  maxVisibleLines = DEFAULT_MAX_VISIBLE_LINES,
}: StopSearchResultsListProps) {
  if (isLoading && stops.length === 0) {
    return <LoadingState message={loadingMessage} />;
  }

  if (error != null && stops.length === 0) {
    return (
      <ErrorState title={errorTitle} error={error} onRetry={onRetry} isRetrying={isRetrying} />
    );
  }

  if (stops.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <FlatList
      data={stops}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.listContent}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      renderItem={({ item }) => {
        const visibleLines = item.lines.slice(0, maxVisibleLines);
        const hiddenCount = Math.max(0, item.lines.length - visibleLines.length);

        return (
          <Pressable
            accessible
            accessibilityRole="button"
            accessibilityLabel={buildStopRowAccessibilityLabel(item)}
            onPress={() => onSelectStop(item)}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <View style={styles.rowMain}>
              <View style={styles.headerRow}>
                <Text style={styles.stopName}>{item.name}</Text>
                {item.distanceM !== undefined ? (
                  <Text style={styles.distance}>{formatDistanceLabel(item.distanceM)}</Text>
                ) : null}
              </View>
              {visibleLines.length > 0 ? (
                <View style={styles.linesWrap}>
                  {visibleLines.map((line) => {
                    const lineInfo = lineStyles?.get(line);
                    return (
                      <LineBadge
                        key={line}
                        line={line}
                        color={lineInfo?.color}
                        mode={lineInfo?.mode}
                        size="sm"
                      />
                    );
                  })}
                  {hiddenCount > 0 ? (
                    <View style={styles.moreBadge}>
                      <Text style={styles.moreBadgeText}>+{hiddenCount}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <Ionicons
              name="chevron-forward"
              size={20}
              color={colors.textMuted}
              accessibilityElementsHidden
            />
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: spacing.xl,
  },
  separator: {
    height: 1,
    backgroundColor: colors.borderSubtle,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TOUCH_TARGET + 12,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
    backgroundColor: colors.background,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowMain: {
    flex: 1,
    flexShrink: 1,
    gap: spacing.xs + 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  stopName: {
    ...typography.subheading,
    color: colors.textPrimary,
    flex: 1,
    flexShrink: 1,
  },
  distance: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  linesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  moreBadge: {
    minHeight: 24,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBadgeText: {
    ...typography.label,
    color: colors.textSecondary,
  },
});
