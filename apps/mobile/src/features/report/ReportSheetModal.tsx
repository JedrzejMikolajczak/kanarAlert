import { useEffect, useRef, type ComponentRef } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  CATEGORIES,
  MOBILE_TEXTS,
  type CategoryId,
  type LineSummary,
  type StopGroup,
} from '@kanaralert/shared';
import {
  AccessibilityInfo,
  ActivityIndicator,
  findNodeHandle,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LocationStatus } from '../../api/location';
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
import { getCategoryIconName } from '../incidents/categoryMeta';
import { StopSearchInput, StopSearchResultsList, useStopSearch } from '../stops';
import type { ReportDraftState } from './reportDraft';
import { ReportLinePickerView } from './ReportLinePickerView';

export type ReportSheetModalProps = {
  visible: boolean;
  draft: ReportDraftState;
  isLinePickerOpen: boolean;
  linesMap: ReadonlyMap<string, LineSummary>;
  locationStatus: LocationStatus;
  isLoadingSuggestion: boolean;
  isRefreshingDraft?: boolean;
  isDraftStale?: boolean;
  draftRefreshError?: unknown;
  suggestionError: unknown;
  isSubmitting: boolean;
  submittingCategory: CategoryId | null;
  sheetError: string | null;
  onClose: () => void;
  onOpenStopPicker: () => void;
  onCloseStopPicker: () => void;
  onStopSearchInteract: () => void;
  onSelectStop: (stop: StopGroup) => void;
  onOpenLinePicker: () => void;
  onCloseLinePicker: () => void;
  onSelectLine: (line: string | null) => void;
  onClearLine: () => void;
  onSelectCategory: (category: CategoryId) => void;
};

function getMissingStopHint(
  locationStatus: LocationStatus,
  suggestionError: unknown,
  suggestionNotice: string | null,
): string {
  if (suggestionNotice) {
    return suggestionNotice;
  }
  if (
    locationStatus === 'denied' ||
    locationStatus === 'unavailable' ||
    locationStatus === 'error'
  ) {
    return MOBILE_TEXTS.report.noLocationHint;
  }
  if (suggestionError != null) {
    return MOBILE_TEXTS.report.suggestionErrorHint;
  }
  return MOBILE_TEXTS.report.noNearbyStopHint;
}

function getStaleStopHint(locationStatus: LocationStatus, draftRefreshError: unknown): string {
  if (
    locationStatus === 'denied' ||
    locationStatus === 'unavailable' ||
    locationStatus === 'error'
  ) {
    return MOBILE_TEXTS.report.staleStopNoLocationHint;
  }
  if (draftRefreshError != null) {
    return MOBILE_TEXTS.report.staleStopRefreshErrorHint;
  }
  return MOBILE_TEXTS.report.staleStopHint;
}

export function ReportSheetModal({
  visible,
  draft,
  isLinePickerOpen,
  linesMap,
  locationStatus,
  isLoadingSuggestion,
  isRefreshingDraft = false,
  isDraftStale = false,
  draftRefreshError = null,
  suggestionError,
  isSubmitting,
  submittingCategory,
  sheetError,
  onClose,
  onOpenStopPicker,
  onCloseStopPicker,
  onStopSearchInteract,
  onSelectStop,
  onOpenLinePicker,
  onCloseLinePicker,
  onSelectLine,
  onClearLine,
  onSelectCategory,
}: ReportSheetModalProps) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const useSingleColumnTiles = fontScale >= 1.35;
  const titleRef = useRef<ComponentRef<typeof Text> | null>(null);
  const stopSearch = useStopSearch({ limit: 8 });
  const clearStopSearch = stopSearch.clear;
  const hasStopQuery = stopSearch.query.trim().length > 0;

  // VoiceOver: po otwarciu arkusza przenosimy fokus na nagłówek arkusza
  useEffect(() => {
    if (!visible) {
      clearStopSearch();
      return;
    }
    const timer = setTimeout(() => {
      const node = findNodeHandle(titleRef.current);
      if (typeof node === 'number') {
        AccessibilityInfo.setAccessibilityFocus(node);
      }
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [visible, clearStopSearch]);

  const handleSelectStopFromSearch = (stop: StopGroup) => {
    clearStopSearch();
    onSelectStop(stop);
  };

  const handleSelectLineFromPicker = (line: string | null) => {
    onSelectLine(line);
    onCloseLinePicker();
  };

  const selectedLineInfo = draft.selectedLine ? linesMap.get(draft.selectedLine) : undefined;
  const showStopSearchMode =
    !isLinePickerOpen && (draft.isStopPickerOpen || draft.selectedStop === null);
  const tilesDisabled = draft.selectedStop === null || isSubmitting || isRefreshingDraft;
  const staleStatusHint =
    isDraftStale && !isRefreshingDraft ? getStaleStopHint(locationStatus, draftRefreshError) : null;

  const headerTitle = isLinePickerOpen
    ? MOBILE_TEXTS.report.linePickerTitle
    : draft.isStopPickerOpen
      ? MOBILE_TEXTS.report.chooseStopTitle
      : MOBILE_TEXTS.report.sheetTitle;

  const showBackButton =
    isLinePickerOpen || (draft.isStopPickerOpen && draft.selectedStop !== null);

  const handleBackPress = () => {
    if (isLinePickerOpen) {
      onCloseLinePicker();
      return;
    }
    clearStopSearch();
    onCloseStopPicker();
  };

  const statusHint = isSubmitting
    ? MOBILE_TEXTS.report.submittingHint
    : draft.selectedStop === null
      ? MOBILE_TEXTS.report.tilesDisabledHint
      : null;

  const renderCategoryTilesSection = () => (
    <>
      {sheetError ? (
        <View
          style={styles.errorBox}
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          <Ionicons
            name="alert-circle-outline"
            size={20}
            color={colors.danger}
            accessibilityElementsHidden
          />
          <Text style={styles.errorText}>{sheetError}</Text>
        </View>
      ) : null}

      {statusHint ? <Text style={styles.tilesHint}>{statusHint}</Text> : null}

      <View style={styles.tilesGrid}>
        {CATEGORIES.map((category) => {
          const iconName = getCategoryIconName(category.id);
          const isThisSubmitting = submittingCategory === category.id;

          return (
            <Pressable
              key={category.id}
              accessibilityRole="button"
              accessibilityLabel={category.label}
              accessibilityState={{
                disabled: tilesDisabled,
                busy: isThisSubmitting,
              }}
              disabled={tilesDisabled}
              onPress={() => onSelectCategory(category.id)}
              style={({ pressed }) => [
                styles.tile,
                useSingleColumnTiles && styles.tileSingleColumn,
                tilesDisabled && styles.tileDisabled,
                pressed && !tilesDisabled && styles.tilePressed,
              ]}
            >
              <View style={styles.tileIconSlot} accessibilityElementsHidden>
                {isThisSubmitting ? (
                  <ActivityIndicator size="small" color={category.color} />
                ) : (
                  <Ionicons name={iconName} size={24} color={category.color} />
                )}
              </View>
              <Text style={styles.tileLabel}>{category.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      accessibilityViewIsModal
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdropRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable
          style={styles.backdrop}
          accessibilityRole="button"
          accessibilityLabel={MOBILE_TEXTS.report.sheetClose}
          disabled={isSubmitting}
          onPress={onClose}
        />

        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
          <View style={styles.handle} accessibilityElementsHidden />

          <View style={styles.header}>
            {showBackButton ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.report.backToCategories}
                onPress={handleBackPress}
                style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
              >
                <Ionicons
                  name="chevron-back"
                  size={20}
                  color={colors.textPrimary}
                  accessibilityElementsHidden
                />
                <Text maxFontSizeMultiplier={1.35} style={styles.backButtonText}>
                  {MOBILE_TEXTS.report.backToCategories}
                </Text>
              </Pressable>
            ) : null}

            <Text ref={titleRef} accessibilityRole="header" style={styles.title}>
              {headerTitle}
            </Text>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.report.sheetClose}
              disabled={isSubmitting}
              onPress={onClose}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
            >
              <Ionicons name="close" size={24} color={colors.textPrimary} />
            </Pressable>
          </View>

          {isLinePickerOpen ? (
            <ReportLinePickerView
              stop={draft.selectedStop}
              upcomingLines={draft.upcomingLines}
              selectedLine={draft.selectedLine}
              linesMap={linesMap}
              onSelect={handleSelectLineFromPicker}
            />
          ) : showStopSearchMode ? (
            /* Jedno stałe drzewo dla StopSearchInput: wpisanie pierwszej litery nigdy nie odmontowuje pola ani klawiatury */
            <View style={styles.stopSearchLayout}>
              {draft.selectedStop === null ? (
                isLoadingSuggestion ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.loadingText}>{MOBILE_TEXTS.report.loadingSuggestion}</Text>
                  </View>
                ) : (
                  <Text style={styles.missingStopHint}>
                    {getMissingStopHint(locationStatus, suggestionError, draft.suggestionNotice)}
                  </Text>
                )
              ) : null}

              <StopSearchInput
                value={stopSearch.query}
                onFocus={onStopSearchInteract}
                onChangeText={(text) => {
                  if (text.length > 0) {
                    onStopSearchInteract();
                  }
                  stopSearch.setQuery(text);
                }}
                onClear={stopSearch.clear}
                autoFocus={draft.isStopPickerOpen}
              />

              {hasStopQuery ? (
                <View style={styles.searchResultsWrap}>
                  <StopSearchResultsList
                    stops={stopSearch.stops}
                    onSelectStop={handleSelectStopFromSearch}
                    isLoading={stopSearch.isLoading}
                    error={stopSearch.error}
                    onRetry={stopSearch.retry}
                    lineStyles={linesMap}
                  />
                </View>
              ) : draft.isStopPickerOpen ? (
                <View style={styles.searchResultsWrap}>
                  <Text style={styles.searchHint}>{MOBILE_TEXTS.stops.searchPlaceholder}</Text>
                </View>
              ) : (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.disabledTilesScroll}
                  showsVerticalScrollIndicator={false}
                >
                  {renderCategoryTilesSection()}
                </ScrollView>
              )}
            </View>
          ) : (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.contextBlock}>
                <View style={styles.contextRow}>
                  <View style={styles.contextMain}>
                    <Text style={styles.contextLabel}>{MOBILE_TEXTS.report.stopLabel}</Text>
                    <Text style={styles.stopName}>{draft.selectedStop!.name}</Text>
                    {isRefreshingDraft ? (
                      <View
                        style={styles.stopStatusRow}
                        accessible
                        accessibilityLiveRegion="polite"
                      >
                        <ActivityIndicator size="small" color={colors.textSecondary} />
                        <Text style={styles.stopStatusText}>
                          {MOBILE_TEXTS.report.refreshingStopHint}
                        </Text>
                      </View>
                    ) : staleStatusHint ? (
                      <Text
                        style={styles.stopStaleText}
                        accessibilityRole="alert"
                        accessibilityLiveRegion="polite"
                      >
                        {staleStatusHint}
                      </Text>
                    ) : draft.suggestionNotice ? (
                      <Text
                        style={
                          draft.pendingStopConflict ? styles.stopStaleText : styles.stopStatusText
                        }
                        accessibilityRole={draft.pendingStopConflict ? 'alert' : undefined}
                        accessibilityLiveRegion="polite"
                      >
                        {draft.suggestionNotice}
                      </Text>
                    ) : null}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={MOBILE_TEXTS.report.changeStopAccessibilityLabel}
                    disabled={isSubmitting}
                    onPress={onOpenStopPicker}
                    style={({ pressed }) => [styles.changeButton, pressed && styles.pressed]}
                  >
                    <Text maxFontSizeMultiplier={1.35} style={styles.changeButtonText}>
                      {MOBILE_TEXTS.report.changeStopButton}
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.divider} />

                <View style={styles.contextRow}>
                  <View style={styles.contextMain}>
                    <Text style={styles.contextLabel}>{MOBILE_TEXTS.report.lineLabel}</Text>
                    <View style={styles.lineValueRow}>
                      {draft.selectedLine ? (
                        <LineBadge
                          line={draft.selectedLine}
                          color={selectedLineInfo?.color}
                          mode={selectedLineInfo?.mode}
                          size="sm"
                        />
                      ) : (
                        <Text style={styles.noLineText}>{MOBILE_TEXTS.report.noLineLabel}</Text>
                      )}
                    </View>
                  </View>

                  <View style={styles.lineActions}>
                    {draft.selectedLine ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={MOBILE_TEXTS.report.clearLineButton}
                        disabled={isSubmitting}
                        onPress={onClearLine}
                        style={({ pressed }) => [styles.clearLineButton, pressed && styles.pressed]}
                      >
                        <Ionicons
                          name="close-circle-outline"
                          size={20}
                          color={colors.textSecondary}
                          accessibilityElementsHidden
                        />
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        draft.selectedLine
                          ? `${MOBILE_TEXTS.report.changeLineButton} ${MOBILE_TEXTS.report.lineLabel.toLowerCase()}`
                          : MOBILE_TEXTS.report.chooseLineButton
                      }
                      disabled={isSubmitting}
                      onPress={onOpenLinePicker}
                      style={({ pressed }) => [styles.changeButton, pressed && styles.pressed]}
                    >
                      <Text maxFontSizeMultiplier={1.35} style={styles.changeButtonText}>
                        {draft.selectedLine
                          ? MOBILE_TEXTS.report.changeLineButton
                          : MOBILE_TEXTS.report.chooseLineButton}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>

              {renderCategoryTilesSection()}
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdropRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(23, 25, 28, 0.45)',
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    maxHeight: '90%',
    paddingTop: spacing.sm,
    ...elevation.fab,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: colors.border,
    marginBottom: spacing.xs,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    gap: spacing.sm,
  },
  title: {
    ...typography.heading,
    color: colors.textPrimary,
    flex: 1,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: MIN_TOUCH_TARGET,
    paddingRight: spacing.xs,
    marginLeft: -spacing.xs,
  },
  backButtonText: {
    ...typography.bodyBold,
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
  stopSearchLayout: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    gap: spacing.sm,
    flexShrink: 1,
  },
  searchResultsWrap: {
    minHeight: 220,
    maxHeight: 360,
  },
  disabledTilesScroll: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  searchHint: {
    ...typography.body,
    color: colors.textSecondary,
    paddingVertical: spacing.md,
  },
  scrollContent: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    gap: spacing.md,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  loadingText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  missingStopHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  contextBlock: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    paddingBottom: spacing.xs,
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingVertical: spacing.xs,
  },
  contextMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  contextLabel: {
    ...typography.caption,
    color: colors.textMuted,
  },
  stopName: {
    ...typography.subheading,
    color: colors.textPrimary,
  },
  stopStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 2,
  },
  stopStatusText: {
    ...typography.caption,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  stopStaleText: {
    ...typography.caption,
    color: colors.warning,
    fontWeight: '600',
    marginTop: 2,
  },
  lineValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  noLineText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  lineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  clearLineButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  changeButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  changeButtonText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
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
  tilesHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  tilesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 74,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  tileSingleColumn: {
    flexBasis: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    minHeight: MIN_TOUCH_TARGET + 8,
  },
  tileDisabled: {
    opacity: 0.45,
    backgroundColor: colors.surfaceMuted,
  },
  tilePressed: {
    backgroundColor: colors.surface,
    borderColor: colors.primary,
  },
  tileIconSlot: {
    height: 24,
    justifyContent: 'center',
  },
  tileLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.78,
  },
});
