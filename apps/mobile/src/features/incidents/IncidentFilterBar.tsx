import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES, CATEGORIES_BY_ID, MOBILE_TEXTS, type CategoryId } from '@kanaralert/shared';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { getCategoryIconName } from './categoryMeta';
import { hasActiveIncidentFilters, type IncidentFilterState } from './incidentFilters';

export type IncidentsViewMode = 'map' | 'list';

type IncidentFilterBarProps = {
  viewMode: IncidentsViewMode;
  onChangeViewMode: (mode: IncidentsViewMode) => void;
  filters: IncidentFilterState;
  hideLineFilter?: boolean;
  onToggleCategory: (categoryId: CategoryId) => void;
  onOpenLinePicker: () => void;
  onClearLine: () => void;
  onClearFilters: () => void;
  incidentCount: number | null;
};

export function IncidentFilterBar({
  viewMode,
  onChangeViewMode,
  filters,
  hideLineFilter = false,
  onToggleCategory,
  onOpenLinePicker,
  onClearLine,
  onClearFilters,
  incidentCount,
}: IncidentFilterBarProps) {
  const [isCategoriesOpen, setIsCategoriesOpen] = useState(false);
  const { fontScale, height: windowHeight } = useWindowDimensions();
  const useSingleColumnCategories = fontScale >= 1.25;
  const categoriesPanelMaxHeight = Math.max(220, Math.round(windowHeight * 0.42));
  const selectedCategoryCount = filters.categories.length;
  const filtersActive = hideLineFilter
    ? selectedCategoryCount > 0
    : hasActiveIncidentFilters(filters);

  const categoriesButtonLabel =
    selectedCategoryCount > 0
      ? `${MOBILE_TEXTS.map.filterCategoriesButton} (${selectedCategoryCount})`
      : MOBILE_TEXTS.map.filterCategoriesButton;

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
            <Text
              maxFontSizeMultiplier={1.15}
              numberOfLines={1}
              style={[styles.segmentLabel, viewMode === 'map' && styles.segmentLabelActive]}
            >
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
            <Text
              maxFontSizeMultiplier={1.15}
              numberOfLines={1}
              style={[styles.segmentLabel, viewMode === 'list' && styles.segmentLabelActive]}
            >
              {incidentCount !== null
                ? `${MOBILE_TEXTS.map.viewList} (${incidentCount})`
                : MOBILE_TEXTS.map.viewList}
            </Text>
          </Pressable>
        </View>

        <View style={styles.filtersGroup}>
          {hideLineFilter ? null : filters.line !== null ? (
            <View style={styles.activeLineGroup}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${MOBILE_TEXTS.map.filterLinePrefix} ${filters.line}. ${MOBILE_TEXTS.map.filterLinePickerTitle}`}
                accessibilityState={{ selected: true }}
                onPress={onOpenLinePicker}
                style={({ pressed }) => [styles.activeLineValueButton, pressed && styles.pressed]}
              >
                <Text
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  style={[styles.filterButtonText, styles.filterButtonTextActive]}
                >
                  {filters.line}
                </Text>
              </Pressable>
              <View style={styles.activeLineDivider} accessibilityElementsHidden />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${MOBILE_TEXTS.map.filterClearLinePrefix} ${filters.line}`}
                onPress={onClearLine}
                style={({ pressed }) => [styles.activeLineClearButton, pressed && styles.pressed]}
              >
                <Ionicons
                  name="close"
                  size={16}
                  color={colors.textOnPrimary}
                  accessibilityElementsHidden
                />
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.map.filterAllLines}
              accessibilityState={{ selected: false }}
              onPress={onOpenLinePicker}
              style={({ pressed }) => [styles.filterButton, pressed && styles.pressed]}
            >
              <Text maxFontSizeMultiplier={1.15} numberOfLines={1} style={styles.filterButtonText}>
                {MOBILE_TEXTS.map.filterLinePrefix}
              </Text>
              <Ionicons
                name="chevron-down"
                size={13}
                color={colors.textSecondary}
                accessibilityElementsHidden
              />
            </Pressable>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.filterCategoriesLabel}
            accessibilityState={{
              expanded: isCategoriesOpen,
              selected: selectedCategoryCount > 0,
            }}
            onPress={() => setIsCategoriesOpen((prev) => !prev)}
            style={({ pressed }) => [
              styles.filterButton,
              (selectedCategoryCount > 0 || isCategoriesOpen) && styles.filterButtonActive,
              pressed && styles.pressed,
            ]}
          >
            <Text
              maxFontSizeMultiplier={1.15}
              numberOfLines={1}
              style={[
                styles.filterButtonText,
                (selectedCategoryCount > 0 || isCategoriesOpen) && styles.filterButtonTextActive,
              ]}
            >
              {categoriesButtonLabel}
            </Text>
            <Ionicons
              name={isCategoriesOpen ? 'chevron-up' : 'chevron-down'}
              size={13}
              color={
                selectedCategoryCount > 0 || isCategoriesOpen
                  ? colors.textOnPrimary
                  : colors.textSecondary
              }
              accessibilityElementsHidden
            />
          </Pressable>
        </View>
      </View>

      {isCategoriesOpen ? (
        <View
          style={[styles.categoriesPanel, { maxHeight: categoriesPanelMaxHeight }]}
          accessibilityLabel={MOBILE_TEXTS.map.filterCategoriesLabel}
        >
          <ScrollView
            showsVerticalScrollIndicator
            persistentScrollbar
            indicatorStyle="black"
            contentContainerStyle={styles.categoriesScrollContent}
          >
            <View style={styles.categoriesGrid}>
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
                      styles.categoryOption,
                      useSingleColumnCategories && styles.categoryOptionSingleColumn,
                      isSelected && styles.categoryOptionSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      name={iconName}
                      size={18}
                      color={category.color}
                      accessibilityElementsHidden
                    />
                    <Text
                      style={[
                        styles.categoryOptionLabel,
                        isSelected && styles.categoryOptionLabelSelected,
                      ]}
                    >
                      {category.label}
                    </Text>
                    {isSelected ? (
                      <Ionicons
                        name="checkmark"
                        size={16}
                        color={colors.textPrimary}
                        accessibilityElementsHidden
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>

            {filtersActive ? (
              <View style={styles.panelFooter}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={MOBILE_TEXTS.map.filterClear}
                  onPress={onClearFilters}
                  style={({ pressed }) => [styles.clearPanelButton, pressed && styles.pressed]}
                >
                  <Text maxFontSizeMultiplier={1.3} style={styles.clearPanelButtonText}>
                    {MOBILE_TEXTS.map.filterClear}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
        </View>
      ) : selectedCategoryCount > 0 ? (
        <View style={styles.activeStripRow}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.activeChipsScroll}
            contentContainerStyle={styles.activeStrip}
          >
            {filters.categories.map((categoryId) => {
              const category = CATEGORIES_BY_ID[categoryId];
              const iconName = getCategoryIconName(categoryId);
              return (
                <Pressable
                  key={categoryId}
                  accessibilityRole="button"
                  accessibilityLabel={category.label}
                  onPress={() => onToggleCategory(categoryId)}
                  style={({ pressed }) => [styles.activeChip, pressed && styles.pressed]}
                >
                  <Ionicons
                    name={iconName}
                    size={15}
                    color={category.color}
                    accessibilityElementsHidden
                  />
                  <Text maxFontSizeMultiplier={1.25} style={styles.activeChipText}>
                    {category.label}
                  </Text>
                  <Ionicons
                    name="close"
                    size={15}
                    color={colors.textSecondary}
                    accessibilityElementsHidden
                  />
                </Pressable>
              );
            })}
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.filterClear}
            onPress={onClearFilters}
            style={({ pressed }) => [styles.clearInlineButton, pressed && styles.pressed]}
          >
            <Text maxFontSizeMultiplier={1.25} numberOfLines={1} style={styles.clearInlineText}>
              {MOBILE_TEXTS.map.filterClearShort}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: 2,
    flexShrink: 0,
  },
  segmentButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.sm + 1,
  },
  segmentButtonActive: {
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  segmentLabel: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  segmentLabelActive: {
    color: colors.textPrimary,
    fontWeight: '700',
  },
  filtersGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.xs + 2,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  filterButtonActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  activeLineGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primary,
    overflow: 'hidden',
  },
  activeLineValueButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.xs + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeLineDivider: {
    width: StyleSheet.hairlineWidth,
    alignSelf: 'stretch',
    marginVertical: spacing.sm,
    backgroundColor: colors.borderStrong,
  },
  activeLineClearButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterButtonText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  filterButtonTextActive: {
    color: colors.textOnPrimary,
  },
  categoriesPanel: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.background,
  },
  categoriesScrollContent: {
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  categoriesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  categoryOption: {
    flexBasis: '48%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  categoryOptionSingleColumn: {
    flexBasis: '100%',
  },
  categoryOptionSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  categoryOptionLabel: {
    ...typography.caption,
    fontWeight: '500',
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
  },
  categoryOptionLabelSelected: {
    fontWeight: '700',
  },
  panelFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  clearPanelButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  clearPanelButtonText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  activeStripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: spacing.xs,
  },
  activeChipsScroll: {
    flex: 1,
  },
  activeStrip: {
    paddingLeft: SCREEN_PADDING,
    paddingRight: spacing.sm,
    gap: spacing.xs,
    alignItems: 'center',
  },
  activeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  activeChipText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  clearInlineButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: SCREEN_PADDING,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  clearInlineText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.78,
  },
});
