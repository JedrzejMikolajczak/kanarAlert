import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Incident } from '@kanaralert/shared';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { CategoryBadge, EmptyState } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { formatIncidentTitle } from './categoryMeta';
import { formatExpirationLabel } from './expiration';

type IncidentsListViewProps = {
  incidents: Incident[];
  selectedIncidentId: string | null;
  onSelectIncident: (incidentId: string) => void;
  clockTickMs: number;
  filtersActive: boolean;
  onClearFilters: () => void;
  isRefreshing: boolean;
  onRefresh: () => void;
};

export function IncidentsListView({
  incidents,
  selectedIncidentId,
  onSelectIncident,
  clockTickMs,
  filtersActive,
  onClearFilters,
  isRefreshing,
  onRefresh,
}: IncidentsListViewProps) {
  if (incidents.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <EmptyState
          title={
            filtersActive ? MOBILE_TEXTS.map.emptyFilteredTitle : MOBILE_TEXTS.map.emptyAllTitle
          }
          description={
            filtersActive
              ? MOBILE_TEXTS.map.emptyFilteredDescription
              : MOBILE_TEXTS.map.emptyAllDescription
          }
        />
        {filtersActive && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.filterClear}
            onPress={onClearFilters}
            style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
          >
            <Text style={styles.clearButtonText}>{MOBILE_TEXTS.map.filterClear}</Text>
          </Pressable>
        )}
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
      renderItem={({ item }) => {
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
              styles.card,
              isSelected && styles.cardSelected,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.cardTopRow}>
              <CategoryBadge categoryId={item.category} />
              <Text style={styles.expirationText}>{expiration}</Text>
            </View>

            <Text style={styles.titleText}>{title}</Text>

            <View style={styles.metaRow}>
              <View style={styles.votePill}>
                <Ionicons
                  name="thumbs-up-outline"
                  size={14}
                  color={colors.success}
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
                <Text style={styles.mineBadge}>{MOBILE_TEXTS.map.ownIncidentNote}</Text>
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
    padding: spacing.md,
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  clearButton: {
    marginTop: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearButtonText: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
  card: {
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: colors.background,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.md,
    gap: spacing.xs,
  },
  cardSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  expirationText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  titleText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginTop: spacing.xs,
  },
  votePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  mineBadge: {
    ...typography.caption,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
