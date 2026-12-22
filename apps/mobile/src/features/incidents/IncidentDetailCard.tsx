import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES_BY_ID, MOBILE_TEXTS, type Incident, type VoteValue } from '@kanaralert/shared';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getUserErrorMessage, isApiClientError } from '../../api';
import { CategoryBadge } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { formatIncidentTitle } from './categoryMeta';
import { formatExpirationLabel, getIncidentStatusNotice, isIncidentExpiredAt } from './expiration';

type IncidentDetailCardProps = {
  incident: Incident | null;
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

  const title = formatIncidentTitle(incident);
  const expirationLabel = formatExpirationLabel(incident.expiresAt, clockTickMs);
  const statusNotice = getIncidentStatusNotice(incident, clockTickMs);
  const isClosed = isIncidentExpiredAt(incident, clockTickMs);
  const isBusy = submittingVote !== null;
  const otherSameStop = sameStopIncidents.filter((item) => item.id !== incident.id);

  return (
    <View style={styles.sheet}>
      <View style={styles.headerRow}>
        <CategoryBadge categoryId={incident.category} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.map.detailClose}
          onPress={onClose}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={22} color={colors.textPrimary} />
        </Pressable>
      </View>

      <Text style={styles.title}>{title}</Text>

      <View style={styles.infoRow}>
        <View style={styles.infoChip}>
          <Ionicons
            name="time-outline"
            size={15}
            color={isClosed ? colors.danger : colors.textSecondary}
            accessibilityElementsHidden
          />
          <Text style={[styles.infoText, isClosed && styles.infoTextExpired]}>
            {expirationLabel}
          </Text>
        </View>

        <View style={styles.infoChip}>
          <Ionicons
            name="thumbs-up-outline"
            size={15}
            color={colors.success}
            accessibilityElementsHidden
          />
          <Text style={styles.infoText}>
            {`${MOBILE_TEXTS.map.confirmsCountLabel}: ${incident.confirms}`}
          </Text>
        </View>

        <View style={styles.infoChip}>
          <Ionicons
            name="thumbs-down-outline"
            size={15}
            color={colors.textSecondary}
            accessibilityElementsHidden
          />
          <Text style={styles.infoText}>
            {`${MOBILE_TEXTS.map.rejectsCountLabel}: ${incident.rejects}`}
          </Text>
        </View>
      </View>

      {/* Miejsce na komponent przypomnienia o bilecie z T20 */}
      {ticketReminderSlot ? <View style={styles.slotWrap}>{ticketReminderSlot}</View> : null}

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
          <View style={styles.voteButtonsRow}>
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
                styles.confirmButton,
                incident.myVote === 'confirm' && styles.confirmButtonSelected,
                isBusy && styles.buttonDisabled,
                pressed && !isBusy && styles.pressed,
              ]}
            >
              {submittingVote === 'confirm' ? (
                <ActivityIndicator
                  size="small"
                  color={incident.myVote === 'confirm' ? colors.textOnDark : colors.success}
                />
              ) : (
                <Ionicons
                  name={incident.myVote === 'confirm' ? 'thumbs-up' : 'thumbs-up-outline'}
                  size={18}
                  color={incident.myVote === 'confirm' ? colors.textOnDark : colors.success}
                  accessibilityElementsHidden
                />
              )}
              <Text
                style={[
                  styles.voteButtonText,
                  styles.confirmButtonText,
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
                styles.rejectButton,
                incident.myVote === 'reject' && styles.rejectButtonSelected,
                isBusy && styles.buttonDisabled,
                pressed && !isBusy && styles.pressed,
              ]}
            >
              {submittingVote === 'reject' ? (
                <ActivityIndicator
                  size="small"
                  color={incident.myVote === 'reject' ? colors.textOnDark : colors.danger}
                />
              ) : (
                <Ionicons
                  name={incident.myVote === 'reject' ? 'thumbs-down' : 'thumbs-down-outline'}
                  size={18}
                  color={incident.myVote === 'reject' ? colors.textOnDark : colors.danger}
                  accessibilityElementsHidden
                />
              )}
              <Text
                style={[
                  styles.voteButtonText,
                  styles.rejectButtonText,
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
              const chipLabel = other.line ? `${cat.label} (${other.line})` : cat.label;
              return (
                <Pressable
                  key={other.id}
                  accessibilityRole="button"
                  accessibilityLabel={formatIncidentTitle(other)}
                  onPress={() => onSelectIncident(other.id)}
                  style={({ pressed }) => [
                    styles.sameStopChip,
                    { borderColor: cat.color },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[styles.sameStopDot, { backgroundColor: cat.color }]} />
                  <Text style={styles.sameStopChipText}>{chipLabel}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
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
  title: {
    ...typography.subheading,
    color: colors.textPrimary,
  },
  infoRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  infoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  infoText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  infoTextExpired: {
    color: colors.danger,
  },
  slotWrap: {
    marginTop: spacing.xs,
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
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  ownNoticeText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
    flex: 1,
  },
  voteSection: {
    gap: spacing.xs,
  },
  voteButtonsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  voteButton: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1.5,
    paddingHorizontal: spacing.sm,
  },
  confirmButton: {
    borderColor: colors.success,
    backgroundColor: colors.successSoft,
  },
  confirmButtonSelected: {
    backgroundColor: colors.success,
    borderColor: colors.success,
  },
  rejectButton: {
    borderColor: colors.danger,
    backgroundColor: colors.dangerSoft,
  },
  rejectButtonSelected: {
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  voteButtonText: {
    ...typography.bodyBold,
    fontSize: 14,
  },
  confirmButtonText: {
    color: colors.success,
  },
  rejectButtonText: {
    color: colors.danger,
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
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: spacing.xs,
  },
  sameStopTitle: {
    ...typography.label,
    color: colors.textSecondary,
  },
  sameStopList: {
    gap: spacing.sm,
  },
  sameStopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radii.full,
    borderWidth: 1,
    backgroundColor: colors.surface,
  },
  sameStopDot: {
    width: 8,
    height: 8,
    borderRadius: radii.full,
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
