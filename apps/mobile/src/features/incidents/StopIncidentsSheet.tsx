import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  CATEGORIES_BY_ID,
  MOBILE_TEXTS,
  type Incident,
  type LineSummary,
} from '@kanaralert/shared';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LineBadge } from '../../components';
import {
  colors,
  elevation,
  MIN_TOUCH_TARGET,
  radii,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';
import { formatIncidentTitle, getCategoryIconName } from './categoryMeta';
import { formatExpirationLabel } from './expiration';
import { resolveStopSheetViewState } from './incidentViewState';

type StopIncidentsSheetProps = {
  stopName: string;
  incidents: Incident[];
  linesMap?: ReadonlyMap<string, LineSummary>;
  clockTickMs: number;
  isLoading?: boolean;
  hasError?: boolean;
  ticketReminderSlot?: ReactNode;
  onSelectIncident: (incidentId: string) => void;
  onClose: () => void;
};

export function StopIncidentsSheet({
  stopName,
  incidents,
  linesMap,
  clockTickMs,
  isLoading = false,
  hasError = false,
  ticketReminderSlot,
  onSelectIncident,
  onClose,
}: StopIncidentsSheetProps) {
  const sheetState = resolveStopSheetViewState({ incidents, isLoading, hasError });

  return (
    <View style={styles.sheet}>
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text style={styles.title} numberOfLines={1}>
            {sheetState.showCount ? `${stopName} (${incidents.length})` : stopName}
          </Text>
          <Text style={styles.subtitle}>{MOBILE_TEXTS.map.stopSheetTitlePrefix}</Text>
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

      {sheetState.kind === 'loading' ? (
        <View style={styles.loadingRow} accessible accessibilityRole="progressbar">
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.loadingText}>{MOBILE_TEXTS.states.loading}</Text>
        </View>
      ) : sheetState.kind === 'error' ? (
        <Text style={styles.emptyText} accessibilityRole="alert">
          {MOBILE_TEXTS.map.stopSheetError}
        </Text>
      ) : sheetState.kind === 'empty' ? (
        <Text style={styles.emptyText}>{MOBILE_TEXTS.map.stopSheetEmpty}</Text>
      ) : (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {ticketReminderSlot ? (
            <View style={styles.reminderWrap}>{ticketReminderSlot}</View>
          ) : null}
          {incidents.map((incident, index) => {
            const category = CATEGORIES_BY_ID[incident.category];
            const iconName = getCategoryIconName(incident.category);
            const lineInfo = incident.line ? linesMap?.get(incident.line) : undefined;
            const title = formatIncidentTitle(incident);
            const expiration = formatExpirationLabel(incident.expiresAt, clockTickMs);
            return (
              <View key={incident.id}>
                {index > 0 ? <View style={styles.separator} /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${title}. ${expiration}. ${MOBILE_TEXTS.map.confirmsCountLabel}: ${incident.confirms}, ${MOBILE_TEXTS.map.rejectsCountLabel}: ${incident.rejects}`}
                  onPress={() => onSelectIncident(incident.id)}
                  style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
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
                      {incident.line ? (
                        <LineBadge
                          line={incident.line}
                          color={lineInfo?.color}
                          mode={lineInfo?.mode}
                          size="sm"
                          style={styles.lineBadgeCentered}
                        />
                      ) : null}
                    </View>
                    <Text style={styles.expiration}>{expiration}</Text>
                  </View>

                  <View style={styles.rowMeta}>
                    <View style={styles.metaChip}>
                      <Ionicons
                        name="thumbs-up-outline"
                        size={14}
                        color={colors.textSecondary}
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
              </View>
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
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    maxHeight: '52%',
    ...elevation.fab,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  titleWrap: {
    flex: 1,
    gap: 2,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  title: {
    ...typography.heading,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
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
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
  },
  loadingText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  reminderWrap: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    paddingBottom: spacing.xs,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: SCREEN_PADDING,
  },
  row: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.md,
    backgroundColor: colors.background,
    gap: spacing.xs,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  categoryWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
    minWidth: 0,
  },
  categoryText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  lineBadgeCentered: {
    alignSelf: 'center',
  },
  expiration: {
    ...typography.timeCaption,
    color: colors.textSecondary,
    flexShrink: 0,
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
    ...typography.timeCaption,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.78,
  },
});
