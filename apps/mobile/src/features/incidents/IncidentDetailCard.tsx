import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  CATEGORIES_BY_ID,
  MOBILE_TEXTS,
  type Incident,
  type LineSummary,
  type VoteValue,
} from '@kanaralert/shared';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { getUserErrorMessage, isApiClientError } from '../../api';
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
import { formatExpirationLabel, getIncidentStatusNotice, isIncidentExpiredAt } from './expiration';

type IncidentDetailCardProps = {
  incident: Incident | null;
  linesMap?: ReadonlyMap<string, LineSummary>;
  isLoading: boolean;
  loadError: unknown;
  onRetryLoad: () => void;
  clockTickMs: number;
  isAuthenticated: boolean;
  submittingVote: VoteValue | null;
  voteError: string | null;
  onVote: (incident: Incident, value: VoteValue) => void;
  onClose: () => void;
  sameStopIncidents: Incident[];
  onSelectIncident: (incidentId: string) => void;
  /**
   * Miejsce dla przypomnienia o bilecie (T20) przy zgłoszeniu kontroli biletów.
   */
  ticketReminderSlot?: ReactNode;
};

export function IncidentDetailCard({
  incident,
  linesMap,
  isLoading,
  loadError,
  onRetryLoad,
  clockTickMs,
  isAuthenticated,
  submittingVote,
  voteError,
  onVote,
  onClose,
  sameStopIncidents,
  onSelectIncident,
  ticketReminderSlot,
}: IncidentDetailCardProps) {
  const { fontScale } = useWindowDimensions();
  const stackVoteButtons = fontScale >= 1.35;
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const incidentId = incident?.id ?? null;

  useEffect(() => {
    if (!incidentId) {
      return;
    }
    const timer = setTimeout(() => {
      scrollRef.current?.flashScrollIndicators();
    }, 200);
    return () => {
      clearTimeout(timer);
    };
  }, [incidentId]);

  if (isLoading && !incident) {
    return (
      <View style={styles.sheet} accessibilityRole="summary">
        <View style={styles.headerRow}>
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>{MOBILE_TEXTS.map.detailLoading}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.detailClose}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={22} color={colors.textPrimary} />
          </Pressable>
        </View>
      </View>
    );
  }

  if (!incident) {
    const isNotFound = isApiClientError(loadError) && loadError.code === 'NOT_FOUND';
    const message = isNotFound ? MOBILE_TEXTS.map.detailNotFound : getUserErrorMessage(loadError);

    return (
      <View style={styles.sheet} accessibilityRole="alert">
        <View style={styles.headerRow}>
          <Text style={styles.statusNoticeText}>{message}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.detailClose}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={22} color={colors.textPrimary} />
          </Pressable>
        </View>
        {!isNotFound && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.states.retry}
            onPress={onRetryLoad}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Text style={styles.retryButtonText}>{MOBILE_TEXTS.states.retry}</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const category = CATEGORIES_BY_ID[incident.category];
  const categoryIcon = getCategoryIconName(incident.category);
  const lineInfo = incident.line ? linesMap?.get(incident.line) : undefined;
  const expirationLabel = formatExpirationLabel(incident.expiresAt, clockTickMs);
  const statusNotice = getIncidentStatusNotice(incident, clockTickMs);
  const isClosed = isIncidentExpiredAt(incident, clockTickMs);
  const isBusy = submittingVote !== null;
  const otherSameStop = sameStopIncidents.filter((item) => item.id !== incident.id);

  return (
    <View style={styles.sheet}>
      <ScrollView
        ref={scrollRef}
        style={styles.sheetScroll}
        contentContainerStyle={styles.sheetContent}
        showsVerticalScrollIndicator
        persistentScrollbar
        indicatorStyle="black"
      >
        {/* 1. Kategoria i miejsce */}
        <View style={styles.headerRow}>
          <View
            accessible
            accessibilityRole="text"
            accessibilityLabel={category.label}
            style={styles.categoryRow}
          >
            <Ionicons
              name={categoryIcon}
              size={18}
              color={category.color}
              accessibilityElementsHidden
            />
            <Text style={styles.categoryLabel}>{category.label}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MOBILE_TEXTS.map.detailClose}
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={22} color={colors.textPrimary} />
          </Pressable>
        </View>

        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={formatIncidentTitle(incident)}
          style={styles.placeRow}
        >
          {incident.line ? (
            <LineBadge
              line={incident.line}
              color={lineInfo?.color}
              mode={lineInfo?.mode}
              size="sm"
            />
          ) : null}
          <Text style={styles.stopName}>{incident.stopName}</Text>
        </View>

        {/* 2. Do kiedy ważne i głosy */}
        <View style={styles.metaRow}>
          <View style={styles.metaItem}>
            <Ionicons
              name="time-outline"
              size={15}
              color={isClosed ? colors.danger : colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text style={[styles.metaTimeText, isClosed && styles.metaTextExpired]}>
              {expirationLabel}
            </Text>
          </View>

          <View style={styles.metaVotes}>
            <View style={styles.metaItem}>
              <Ionicons
                name="thumbs-up-outline"
                size={14}
                color={colors.textSecondary}
                accessibilityElementsHidden
              />
              <Text style={styles.metaCountText}>
                {`${MOBILE_TEXTS.map.confirmsCountLabel}: ${incident.confirms}`}
              </Text>
            </View>
            <View style={styles.metaItem}>
              <Ionicons
                name="thumbs-down-outline"
                size={14}
                color={colors.textSecondary}
                accessibilityElementsHidden
              />
              <Text style={styles.metaCountText}>
                {`${MOBILE_TEXTS.map.rejectsCountLabel}: ${incident.rejects}`}
              </Text>
            </View>
          </View>
        </View>

        {/* 3. Przypomnienie o bilecie (tylko kontrola) */}
        {ticketReminderSlot ? <View style={styles.slotWrap}>{ticketReminderSlot}</View> : null}

        {/* 4. Dwa równorzędne przyciski głosu */}
        {statusNotice ? (
          <View style={styles.statusNoticeBox} accessible accessibilityRole="alert">
            <Ionicons
              name="information-circle-outline"
              size={18}
              color={colors.warning}
              accessibilityElementsHidden
            />
            <Text style={styles.statusNoticeText}>{statusNotice}</Text>
          </View>
        ) : incident.isMine ? (
          <View style={styles.ownNoticeBox} accessible accessibilityRole="text">
            <Ionicons
              name="person-circle-outline"
              size={18}
              color={colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text style={styles.ownNoticeText}>{MOBILE_TEXTS.map.ownIncidentNote}</Text>
          </View>
        ) : (
          <View style={styles.voteSection}>
            <View style={[styles.voteButtonsRow, stackVoteButtons && styles.voteButtonsStacked]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${MOBILE_TEXTS.map.confirmButton} (${incident.confirms})`}
                accessibilityState={{
                  selected: incident.myVote === 'confirm',
                  disabled: isBusy,
                }}
                disabled={isBusy}
                onPress={() => onVote(incident, 'confirm')}
                style={({ pressed }) => [
                  styles.voteButton,
                  !stackVoteButtons && styles.voteButtonFlex,
                  incident.myVote === 'confirm' && styles.confirmButtonSelected,
                  isBusy && styles.buttonDisabled,
                  pressed && !isBusy && styles.pressed,
                ]}
              >
                {submittingVote === 'confirm' ? (
                  <ActivityIndicator
                    size="small"
                    color={incident.myVote === 'confirm' ? colors.textOnDark : colors.textPrimary}
                  />
                ) : (
                  <Ionicons
                    name={incident.myVote === 'confirm' ? 'thumbs-up' : 'thumbs-up-outline'}
                    size={18}
                    color={incident.myVote === 'confirm' ? colors.textOnDark : colors.textPrimary}
                    accessibilityElementsHidden
                  />
                )}
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[
                    styles.voteButtonText,
                    incident.myVote === 'confirm' && styles.voteButtonTextSelected,
                  ]}
                >
                  {MOBILE_TEXTS.map.confirmButton}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${MOBILE_TEXTS.map.rejectButton} (${incident.rejects})`}
                accessibilityState={{
                  selected: incident.myVote === 'reject',
                  disabled: isBusy,
                }}
                disabled={isBusy}
                onPress={() => onVote(incident, 'reject')}
                style={({ pressed }) => [
                  styles.voteButton,
                  !stackVoteButtons && styles.voteButtonFlex,
                  incident.myVote === 'reject' && styles.rejectButtonSelected,
                  isBusy && styles.buttonDisabled,
                  pressed && !isBusy && styles.pressed,
                ]}
              >
                {submittingVote === 'reject' ? (
                  <ActivityIndicator
                    size="small"
                    color={incident.myVote === 'reject' ? colors.textOnDark : colors.textPrimary}
                  />
                ) : (
                  <Ionicons
                    name={incident.myVote === 'reject' ? 'thumbs-down' : 'thumbs-down-outline'}
                    size={18}
                    color={incident.myVote === 'reject' ? colors.textOnDark : colors.textPrimary}
                    accessibilityElementsHidden
                  />
                )}
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[
                    styles.voteButtonText,
                    incident.myVote === 'reject' && styles.voteButtonTextSelected,
                  ]}
                >
                  {MOBILE_TEXTS.map.rejectButton}
                </Text>
              </Pressable>
            </View>

            {incident.myVote === 'confirm' && (
              <Text style={styles.voteHintText}>{MOBILE_TEXTS.map.myVoteConfirmHint}</Text>
            )}
            {incident.myVote === 'reject' && (
              <Text style={styles.voteHintText}>{MOBILE_TEXTS.map.myVoteRejectHint}</Text>
            )}
            {!isAuthenticated && (
              <Text style={styles.voteHintText}>{MOBILE_TEXTS.map.guestVoteHint}</Text>
            )}
          </View>
        )}

        {voteError && (
          <View style={styles.errorBox} accessible accessibilityRole="alert">
            <Ionicons
              name="alert-circle-outline"
              size={18}
              color={colors.danger}
              accessibilityElementsHidden
            />
            <Text style={styles.errorText}>{voteError}</Text>
          </View>
        )}

        {otherSameStop.length > 0 && (
          <View style={styles.sameStopSection}>
            <Text style={styles.sameStopTitle}>
              {`${MOBILE_TEXTS.map.sameStopOthersTitle} (${otherSameStop.length})`}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sameStopList}
            >
              {otherSameStop.map((other) => {
                const cat = CATEGORIES_BY_ID[other.category];
                const otherIcon = getCategoryIconName(other.category);
                const chipLabel = other.line ? `${cat.label} (${other.line})` : cat.label;
                return (
                  <Pressable
                    key={other.id}
                    accessibilityRole="button"
                    accessibilityLabel={formatIncidentTitle(other)}
                    onPress={() => onSelectIncident(other.id)}
                    style={({ pressed }) => [styles.sameStopChip, pressed && styles.pressed]}
                  >
                    <Ionicons
                      name={otherIcon}
                      size={15}
                      color={cat.color}
                      accessibilityElementsHidden
                    />
                    <Text style={styles.sameStopChipText}>{chipLabel}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: colors.background,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    maxHeight: '64%',
    ...elevation.fab,
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetContent: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  categoryLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  closeButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    marginRight: -spacing.sm,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  loadingText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: -spacing.xs,
  },
  stopName: {
    ...typography.heading,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
  },
  metaVotes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaTimeText: {
    ...typography.timeCaption,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  metaCountText: {
    ...typography.timeCaption,
    color: colors.textSecondary,
  },
  metaTextExpired: {
    color: colors.danger,
  },
  slotWrap: {
    marginTop: 2,
  },
  statusNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  statusNoticeText: {
    ...typography.caption,
    color: colors.warning,
    fontWeight: '600',
    flex: 1,
  },
  ownNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  ownNoticeText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '500',
    flex: 1,
  },
  voteSection: {
    gap: spacing.xs,
    marginTop: 2,
  },
  voteButtonsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  voteButtonsStacked: {
    flexDirection: 'column',
  },
  voteButton: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  voteButtonFlex: {
    flex: 1,
  },
  confirmButtonSelected: {
    backgroundColor: colors.success,
    borderColor: colors.success,
  },
  rejectButtonSelected: {
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  voteButtonText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  voteButtonTextSelected: {
    color: colors.textOnDark,
  },
  buttonDisabled: {
    opacity: 0.65,
  },
  voteHintText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
    fontWeight: '600',
    flex: 1,
  },
  retryButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
  sameStopSection: {
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    gap: spacing.xs,
  },
  sameStopTitle: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  sameStopList: {
    gap: spacing.sm,
  },
  sameStopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  sameStopChipText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.78,
  },
});
