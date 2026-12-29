import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  CATEGORIES_BY_ID,
  MOBILE_TEXTS,
  type Incident,
  type LineSummary,
} from '@kanaralert/shared';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, LineBadge } from '../../components';
import {
  colors,
  MIN_TOUCH_TARGET,
  REPORT_FAB_CLEARANCE,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';
import { formatIncidentTitle, getCategoryIconName } from './categoryMeta';
import { formatExpirationLabel } from './expiration';

type IncidentsListViewProps = {
  incidents: Incident[];
  linesMap?: ReadonlyMap<string, LineSummary>;
  selectedIncidentId: string | null;
  onSelectIncident: (incidentId: string) => void;
  clockTickMs: number;
  filtersActive: boolean;
  onClearFilters: () => void;
  isRefreshing: boolean;
  onRefresh: () => void;
  showEmptyState?: boolean;
  isRouteScopeActive?: boolean;
  offRouteCount?: number;
  onShowAllScope?: () => void;
  ticketReminderSlot?: ReactNode;
};

export function IncidentsListView({
  incidents,
  linesMap,
  selectedIncidentId,
  onSelectIncident,
  clockTickMs,
  filtersActive,
  onClearFilters,
  isRefreshing,
  onRefresh,
  showEmptyState,
  isRouteScopeActive = false,
  offRouteCount = 0,
  onShowAllScope,
  ticketReminderSlot,
}: IncidentsListViewProps) {
  const shouldShowEmpty = showEmptyState ?? incidents.length === 0;
  if (shouldShowEmpty) {
    const emptyTitle = isRouteScopeActive
      ? filtersActive
        ? MOBILE_TEXTS.journey.emptyRouteFilteredTitle
        : MOBILE_TEXTS.journey.emptyRouteTitle
      : filtersActive
        ? MOBILE_TEXTS.map.emptyFilteredTitle
        : MOBILE_TEXTS.map.emptyAllTitle;

    const emptyDescription = isRouteScopeActive
      ? filtersActive
        ? MOBILE_TEXTS.journey.emptyRouteFilteredDescription
        : offRouteCount > 0
          ? MOBILE_TEXTS.journey.emptyRouteOffRouteDescription
          : MOBILE_TEXTS.journey.emptyRouteDescription
      : filtersActive
        ? MOBILE_TEXTS.map.emptyFilteredDescription
        : MOBILE_TEXTS.map.emptyAllDescription;

    const canShowAll = isRouteScopeActive && !filtersActive && offRouteCount > 0 && onShowAllScope;
    const actionLabel = filtersActive
      ? MOBILE_TEXTS.map.filterClear
      : canShowAll
        ? MOBILE_TEXTS.journey.showAllButton
        : undefined;
    const onAction = filtersActive ? onClearFilters : canShowAll ? onShowAllScope : undefined;

    return (
      <View style={styles.emptyContainer}>
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          actionLabel={actionLabel}
          onAction={onAction}
        />
      </View>
    );
  }

  return (
    <FlatList
      data={incidents}
      keyExtractor={(item) => item.id}
      refreshing={isRefreshing}
      onRefresh={onRefresh}
      contentContainerStyle={styles.listContent}
      ListHeaderComponent={
        ticketReminderSlot ? (
          <View style={styles.reminderHeader}>{ticketReminderSlot}</View>
        ) : undefined
      }
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      renderItem={({ item }) => {
        const category = CATEGORIES_BY_ID[item.category];
        const iconName = getCategoryIconName(item.category);
        const lineInfo = item.line ? linesMap?.get(item.line) : undefined;
        const title = formatIncidentTitle(item);
        const expiration = formatExpirationLabel(item.expiresAt, clockTickMs);
        const isSelected = item.id === selectedIncidentId;

        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            accessibilityLabel={`${title}. ${expiration}. ${MOBILE_TEXTS.map.confirmsCountLabel}: ${item.confirms}, ${MOBILE_TEXTS.map.rejectsCountLabel}: ${item.rejects}`}
            onPress={() => onSelectIncident(item.id)}
            style={({ pressed }) => [
              styles.row,
              isSelected && styles.rowSelected,
              pressed && styles.rowPressed,
            ]}
          >
            <View style={styles.rowTop}>
              <View style={styles.categoryWrap}>
                <Ionicons
                  name={iconName}
                  size={17}
                  color={category.color}
                  accessibilityElementsHidden
                />
                <Text style={styles.categoryText}>{category.label}</Text>
              </View>
              <Text style={styles.expirationText}>{expiration}</Text>
            </View>

            <View style={styles.placeRow}>
              {item.line ? (
                <LineBadge
                  line={item.line}
                  color={lineInfo?.color}
                  mode={lineInfo?.mode}
                  size="sm"
                  style={styles.lineBadgeCentered}
                />
              ) : null}
              <Text style={styles.stopText} numberOfLines={2}>
                {item.stopName}
              </Text>
            </View>

            <View style={styles.metaRow}>
              <View style={styles.votePill}>
                <Ionicons
                  name="thumbs-up-outline"
                  size={14}
                  color={colors.textSecondary}
                  accessibilityElementsHidden
                />
                <Text style={styles.metaText}>{item.confirms}</Text>
              </View>
              <View style={styles.votePill}>
                <Ionicons
                  name="thumbs-down-outline"
                  size={14}
                  color={colors.textSecondary}
                  accessibilityElementsHidden
                />
                <Text style={styles.metaText}>{item.rejects}</Text>
              </View>
              {item.isMine && (
                <Text style={styles.mineBadge} numberOfLines={1}>
                  {MOBILE_TEXTS.map.ownIncidentNote}
                </Text>
              )}
            </View>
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
  reminderHeader: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: SCREEN_PADDING,
  },
  emptyContainer: {
    flex: 1,
    paddingBottom: REPORT_FAB_CLEARANCE,
  },
  row: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.background,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    gap: spacing.xs + 2,
  },
  rowSelected: {
    backgroundColor: colors.primarySoft,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: spacing.xs,
    columnGap: spacing.sm,
  },
  categoryWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flexShrink: 1,
    minWidth: 0,
  },
  categoryText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textPrimary,
    flexShrink: 1,
  },
  expirationText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  lineBadgeCentered: {
    alignSelf: 'center',
  },
  stopText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  votePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
  },
  mineBadge: {
    ...typography.caption,
    color: colors.textMuted,
    flexShrink: 1,
  },
});
