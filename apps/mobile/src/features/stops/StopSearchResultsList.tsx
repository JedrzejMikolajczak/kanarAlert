import { Ionicons } from '@expo/vector-icons';
import {
  MOBILE_TEXTS,
  type LineSummary,
  type StopGroup,
  type TransportMode,
} from '@kanaralert/shared';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, ErrorState, LineBadge, LoadingState } from '../../components';
import {
  colors,
  MIN_TOUCH_TARGET,
  radii,
  REPORT_FAB_CLEARANCE,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';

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

const DEFAULT_MAX_VISIBLE_LINES = 6;

export function formatDistanceLabel(distanceM: number): string {
  const rounded = Math.round(distanceM);
  if (rounded < 20) {
    return '< 20 m';
  }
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

function partitionVisibleLines(
  lines: readonly string[],
  maxVisibleLines: number,
  lineStyles?: LineStyleLookup,
): {
  tramLines: string[];
  busLines: string[];
  otherLines: string[];
  hiddenCount: number;
} {
  const visible = lines.slice(0, maxVisibleLines);
  const hiddenCount = Math.max(0, lines.length - visible.length);

  const tramLines: string[] = [];
  const busLines: string[] = [];
  const otherLines: string[] = [];

  for (const line of visible) {
    const mode = lineStyles?.get(line)?.mode;
    if (mode === 'tram') {
      tramLines.push(line);
    } else if (mode === 'bus') {
      busLines.push(line);
    } else {
      otherLines.push(line);
    }
  }

  return { tramLines, busLines, otherLines, hiddenCount };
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
        const { tramLines, busLines, otherLines, hiddenCount } = partitionVisibleLines(
          item.lines,
          maxVisibleLines,
          lineStyles,
        );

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
                <Text style={styles.stopName} numberOfLines={2}>
                  {item.name}
                </Text>
                {item.distanceM !== undefined ? (
                  <Text style={styles.distance}>{formatDistanceLabel(item.distanceM)}</Text>
                ) : null}
              </View>

              {item.lines.length > 0 ? (
                <View style={styles.linesWrap}>
                  {tramLines.length > 0 ? (
                    <View style={styles.modeGroup}>
                      <Ionicons
                        name="train-outline"
                        size={14}
                        color={colors.textMuted}
                        accessibilityElementsHidden
                      />
                      {tramLines.map((line) => {
                        const info = lineStyles?.get(line);
                        return (
                          <LineBadge
                            key={line}
                            line={line}
                            color={info?.color}
                            mode="tram"
                            size="sm"
                          />
                        );
                      })}
                    </View>
                  ) : null}

                  {busLines.length > 0 ? (
                    <View style={styles.modeGroup}>
                      <Ionicons
                        name="bus-outline"
                        size={14}
                        color={colors.textMuted}
                        accessibilityElementsHidden
                      />
                      {busLines.map((line) => {
                        const info = lineStyles?.get(line);
                        return (
                          <LineBadge
                            key={line}
                            line={line}
                            color={info?.color}
                            mode="bus"
                            size="sm"
                          />
                        );
                      })}
                    </View>
                  ) : null}

                  {otherLines.map((line) => {
                    const info = lineStyles?.get(line);
                    return (
                      <LineBadge
                        key={line}
                        line={line}
                        color={info?.color}
                        mode={info?.mode}
                        size="sm"
                      />
                    );
                  })}

                  {hiddenCount > 0 ? (
                    <Text maxFontSizeMultiplier={1.3} style={styles.moreCount}>
                      +{hiddenCount}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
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
    paddingBottom: REPORT_FAB_CLEARANCE,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TOUCH_TARGET + 12,
    paddingVertical: spacing.md,
    paddingHorizontal: SCREEN_PADDING,
    gap: spacing.sm,
    backgroundColor: colors.background,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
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
    minWidth: 0,
  },
  distance: {
    ...typography.timeCaption,
    color: colors.textMuted,
    flexShrink: 0,
  },
  linesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.sm,
    rowGap: spacing.xs,
    alignItems: 'center',
  },
  modeGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  moreCount: {
    ...typography.label,
    fontVariant: ['tabular-nums'],
    color: colors.textSecondary,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
});
