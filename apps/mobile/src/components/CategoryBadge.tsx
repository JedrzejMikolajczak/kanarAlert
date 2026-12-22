import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES_BY_ID, type CategoryId } from '@kanaralert/shared';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '../theme';

const CATEGORY_ICON_MAP: Readonly<Record<string, keyof typeof Ionicons.glyphMap>> = {
  ticket: 'ticket-outline',
  'alert-triangle': 'warning-outline',
  clock: 'time-outline',
  users: 'people-outline',
  wrench: 'build-outline',
  'shield-alert': 'shield-outline',
};

type CategoryBadgeProps = {
  categoryId: CategoryId;
};

/**
 * Zgodnie z sekcją 5 backlogu kategoria zawsze wyświetla zarówno ikonę, jak i etykietę.
 */
export function CategoryBadge({ categoryId }: CategoryBadgeProps) {
  const category = CATEGORIES_BY_ID[categoryId];
  const iconName = CATEGORY_ICON_MAP[category.icon] ?? 'information-circle-outline';

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={category.label}
      style={[styles.badge, { borderColor: category.color }]}
    >
      <View style={[styles.dot, { backgroundColor: category.color }]}>
        <Ionicons name={iconName} size={14} color={colors.textOnDark} accessibilityElementsHidden />
      </View>
      <Text style={styles.label}>{category.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.full,
    borderWidth: 1,
    backgroundColor: colors.background,
  },
  dot: {
    width: 22,
    height: 22,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
});
