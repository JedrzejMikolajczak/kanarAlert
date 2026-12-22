import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Incident } from '@kanaralert/shared';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CategoryBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { formatIncidentTitle } from './categoryMeta';
import { formatExpirationLabel } from './expiration';

type StopIncidentsSheetProps = {
  stopName: string;
  incidents: Incident[];
  clockTickMs: number;
  onSelectIncident: (incidentId: string) => void;
  onClose: () => void;
};

export function StopIncidentsSheet({
  stopName,
  incidents,
  clockTickMs,
  onSelectIncident,
  onClose,
}: StopIncidentsSheetProps) {
  return (
    <View style={styles.sheet}>
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text style={styles.subtitle}>{MOBILE_TEXTS.map.stopSheetTitlePrefix}</Text>
          <Text style={styles.title} numberOfLines={1}>
            {`${stopName} (${incidents.length})`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.map.stopSheetClose}
          onPress={onClose}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={22} color={colors.textPrimary} />
        </Pressable>
      </View>

      {incidents.length === 0 ? (
        <Text style={styles.emptyText}>{MOBILE_TEXTS.map.stopSheetEmpty}</Text>
      ) : (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {incidents.map((incident) => {
            const title = formatIncidentTitle(incident);
            const expiration = formatExpirationLabel(incident.expiresAt, clockTickMs);
            return (
              <Pressable
                key={incident.id}
                accessibilityRole="button"
                accessibilityLabel={`${title}. ${expiration}. ${MOBILE_TEXTS.map.confirmsCountLabel}: ${incident.confirms}, ${MOBILE_TEXTS.map.rejectsCountLabel}: ${incident.rejects}`}
                onPress={() => onSelectIncident(incident.id)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.rowTop}>
                  <CategoryBadge categoryId={incident.category} />
                  <Text style={styles.expiration}>{expiration}</Text>
                </View>
                <Text style={styles.rowTitle}>{title}</Text>
                <View style={styles.rowMeta}>
                  <View style={styles.metaChip}>
                    <Ionicons
                      name="thumbs-up-outline"
                      size={14}
                      color={colors.success}
                      accessibilityElementsHidden
                    />
                    <Text style={styles.metaText}>{incident.confirms}</Text>
                  </View>
                  <View style={styles.metaChip}>
                    <Ionicons
                      name="thumbs-down-outline"
                      size={14}
                      color={colors.textSecondary}
                      accessibilityElementsHidden
                    />
                    <Text style={styles.metaText}>{incident.rejects}</Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    maxHeight: '52%',
    gap: spacing.sm,
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: -2 },
    elevation: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  titleWrap: {
    flex: 1,
  },
  subtitle: {
    ...typography.label,
    color: colors.textSecondary,
  },
  title: {
    ...typography.subheading,
    color: colors.textPrimary,
  },
  closeButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    marginRight: -spacing.sm,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    paddingVertical: spacing.md,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  row: {
    minHeight: MIN_TOUCH_TARGET,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    gap: spacing.xs,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  expiration: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  rowTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  rowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.78,
  },
});
