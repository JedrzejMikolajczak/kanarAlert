import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES, MOBILE_TEXTS, type CategoryId } from '@kanaralert/shared';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { getCategoryIconName } from './categoryMeta';
import { hasActiveIncidentFilters, type IncidentFilterState } from './incidentFilters';

export type IncidentsViewMode = 'map' | 'list';

type IncidentFilterBarProps = {
  viewMode: IncidentsViewMode;
  onChangeViewMode: (mode: IncidentsViewMode) => void;
  filters: IncidentFilterState;
  onToggleCategory: (categoryId: CategoryId) => void;
  onOpenLinePicker: () => void;
  onClearFilters: () => void;
  incidentCount: number | null;
};

export function IncidentFilterBar({
  viewMode,
  onChangeViewMode,
  filters,
  onToggleCategory,
  onOpenLinePicker,
  onClearFilters,
  incidentCount,
}: IncidentFilterBarProps) {
  const filtersActive = hasActiveIncidentFilters(filters);

  return (
    <View style={styles.container}>
      <View style={styles.topRow}>
        <View
          accessibilityRole="tablist"
          accessibilityLabel={MOBILE_TEXTS.map.viewModeLabel}
          style={styles.segmented}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: viewMode === 'map' }}
            accessibilityLabel={MOBILE_TEXTS.map.viewMap}
            onPress={() => onChangeViewMode('map')}
            style={({ pressed }) => [
              styles.segmentButton,
              viewMode === 'map' && styles.segmentButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={viewMode === 'map' ? 'map' : 'map-outline'}
              size={18}
              color={viewMode === 'map' ? colors.textOnPrimary : colors.textPrimary}
              accessibilityElementsHidden
            />
            <Text style={[styles.segmentLabel, viewMode === 'map' && styles.segmentLabelActive]}>
              {MOBILE_TEXTS.map.viewMap}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: viewMode === 'list' }}
            accessibilityLabel={
              incidentCount !== null
                ? `${MOBILE_TEXTS.map.viewList} (${incidentCount})`
                : MOBILE_TEXTS.map.viewList
            }
            onPress={() => onChangeViewMode('list')}
            style={({ pressed }) => [
              styles.segmentButton,
              viewMode === 'list' && styles.segmentButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={viewMode === 'list' ? 'list' : 'list-outline'}
              size={18}
              color={viewMode === 'list' ? colors.textOnPrimary : colors.textPrimary}
              accessibilityElementsHidden
            />
            <Text style={[styles.segmentLabel, viewMode === 'list' && styles.segmentLabelActive]}>
              {incidentCount !== null
                ? `${MOBILE_TEXTS.map.viewList} (${incidentCount})`
                : MOBILE_TEXTS.map.viewList}
            </Text>
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            filters.line
              ? `${MOBILE_TEXTS.map.filterLinePrefix} ${filters.line}`
              : MOBILE_TEXTS.map.filterAllLines
          }
          accessibilityState={{ selected: filters.line !== null }}
          onPress={onOpenLinePicker}
          style={({ pressed }) => [
            styles.lineButton,
            filters.line !== null && styles.lineButtonActive,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name="bus-outline"
            size={16}
            color={filters.line !== null ? colors.primary : colors.textSecondary}
            accessibilityElementsHidden
          />
          <Text
            numberOfLines={1}
            style={[styles.lineButtonText, filters.line !== null && styles.lineButtonTextActive]}
          >
            {filters.line
              ? `${MOBILE_TEXTS.map.filterLinePrefix} ${filters.line}`
              : MOBILE_TEXTS.map.filterAllLines}
          </Text>
          <Ionicons
            name="chevron-down"
            size={16}
            color={filters.line !== null ? colors.primary : colors.textSecondary}
            accessibilityElementsHidden
          />
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.categoriesScroll}
        accessibilityLabel={MOBILE_TEXTS.map.filterCategoriesLabel}
      >
        {CATEGORIES.map((category) => {
          const isSelected = filters.categories.includes(category.id);
          const iconName = getCategoryIconName(category.id);
          return (
            <Pressable
              key={category.id}
              accessibilityRole="button"
              accessibilityLabel={category.label}
              accessibilityState={{ selected: isSelected }}
              onPress={() => onToggleCategory(category.id)}
              style={({ pressed }) => [
                styles.categoryChip,
                { borderColor: isSelected ? category.color : colors.border },
                isSelected && { backgroundColor: category.color },
                pressed && styles.pressed,
              ]}
            >
              <View
                style={[
                  styles.categoryIconDot,
                  { backgroundColor: isSelected ? colors.background : category.color },
                ]}
              >
                <Ionicons
                  name={iconName}
                  size={14}
                  color={isSelected ? category.color : colors.textOnDark}
                  accessibilityElementsHidden
                />
              </View>
              <Text style={[styles.categoryLabel, isSelected && styles.categoryLabelSelected]}>
                {category.label}
              </Text>
            </Pressable>
          );
        })}

        {filtersActive && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.filterClear}
            onPress={onClearFilters}
            style={({ pressed }) => [styles.clearChip, pressed && styles.pressed]}
          >
            <Ionicons
              name="close-circle-outline"
              size={16}
              color={colors.textPrimary}
              accessibilityElementsHidden
            />
            <Text style={styles.clearChipText}>{MOBILE_TEXTS.map.filterClear}</Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: 2,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  segmentButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET - 4,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
  },
  segmentButtonActive: {
    backgroundColor: colors.primary,
  },
  segmentLabel: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  segmentLabelActive: {
    color: colors.textOnPrimary,
  },
  lineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    maxWidth: 170,
  },
  lineButtonActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  lineButtonText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
    flexShrink: 1,
  },
  lineButtonTextActive: {
    color: colors.primary,
  },
  categoriesScroll: {
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
    alignItems: 'center',
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.full,
    borderWidth: 1.5,
    backgroundColor: colors.background,
  },
  categoryIconDot: {
    width: 24,
    height: 24,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryLabel: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  categoryLabelSelected: {
    color: colors.textOnDark,
  },
  clearChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  clearChipText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.78,
  },
});
