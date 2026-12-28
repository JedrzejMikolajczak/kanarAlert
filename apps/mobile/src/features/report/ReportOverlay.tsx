import { useCallback, useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Incident } from '@kanaralert/shared';
import { useFocusEffect, useSegments } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  colors,
  elevation,
  radii,
  REPORT_FAB_BOTTOM_OFFSET,
  REPORT_FAB_HEIGHT,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';
import { useIsReportFabSuppressed } from './reportFabSuppression';
import { ReportSheetModal } from './ReportSheetModal';
import { ReportUndoBar } from './ReportUndoBar';
import { isReportTabActive } from './reportVisibility';
import { useReportFlow } from './useReportFlow';

export type ReportOverlayProps = {
  tabBarHeight: number;
  /**
   * Nazwane miejsce dla T20 (przypomnienie o bilecie po zgłoszeniu kontroli biletów).
   */
  ticketReminderSlot?: ReactNode | ((incident: Incident) => ReactNode);
};

/**
 * Wspólna warstwa zgłaszania w 2 dotknięciach osadzona w `app/(tabs)/_layout.tsx`:
 * - pływający przycisk „Zgłoś” widoczny tylko na Planuj, Mapa i Odjazdy (ukrywany, gdy na Mapie
 *   otwarty jest dolny panel szczegółów/listy przystanku),
 * - pasek „Cofnij” przez 10 s nad zakładkami (działa po zmianie zakładki i nie zasłania „Zgłoś”),
 * - arkusz „Zgłoś” z podpowiedziami pobieranymi w tle i wbudowanym wyborem przystanku oraz linii.
 */
export function ReportOverlay({ tabBarHeight, ticketReminderSlot }: ReportOverlayProps) {
  const segments: readonly string[] = useSegments();
  const [isTabsFocused, setIsTabsFocused] = useState(true);
  const activeTabSegment = segments[0] === '(tabs)' ? (segments[1] ?? 'index') : '';
  const isFabSuppressed = useIsReportFabSuppressed(activeTabSegment);

  useFocusEffect(
    useCallback(() => {
      setIsTabsFocused(true);
      return () => {
        setIsTabsFocused(false);
      };
    }, []),
  );

  const isReportTabVisible = isReportTabActive(segments, isTabsFocused);
  const isFabVisible = isReportTabVisible && !isFabSuppressed;

  const flow = useReportFlow(isReportTabVisible);

  return (
    <>
      <View pointerEvents="box-none" style={[styles.overlayContainer, { bottom: tabBarHeight }]}>
        {isFabVisible ? (
          <View pointerEvents="box-none" style={styles.fabRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.report.fabAccessibilityLabel}
              accessibilityState={{ disabled: flow.isSubmitting, busy: flow.isSubmitting }}
              disabled={flow.isSubmitting}
              onPress={flow.openSheet}
              style={({ pressed }) => [
                styles.fab,
                flow.isSubmitting && styles.fabDisabled,
                pressed && !flow.isSubmitting && styles.fabPressed,
              ]}
            >
              {flow.isSubmitting ? (
                <ActivityIndicator size="small" color={colors.textOnAccent} />
              ) : (
                <Ionicons
                  name="megaphone-outline"
                  size={20}
                  color={colors.textOnAccent}
                  accessibilityElementsHidden
                />
              )}
              <Text maxFontSizeMultiplier={1.35} style={styles.fabText}>
                {MOBILE_TEXTS.report.fabLabel}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <ReportUndoBar
          banner={flow.banner}
          onUndo={flow.handleUndo}
          onDismiss={flow.handleDismissBanner}
          onRetryReport={flow.openSheet}
          ticketReminderSlot={ticketReminderSlot}
        />
      </View>

      <ReportSheetModal
        visible={flow.isSheetOpen}
        draft={flow.draft}
        isLinePickerOpen={flow.isLinePickerOpen}
        linesMap={flow.linesMap}
        locationStatus={flow.locationStatus}
        isLoadingSuggestion={flow.isLoadingSuggestion}
        isRefreshingDraft={flow.isRefreshingDraft}
        isDraftStale={flow.isDraftStale}
        draftRefreshError={flow.draftRefreshError}
        suggestionError={flow.suggestionError}
        isSubmitting={flow.isSubmitting}
        submittingCategory={flow.submittingCategory}
        sheetError={flow.sheetError}
        onClose={flow.closeSheet}
        onOpenStopPicker={flow.handleOpenStopPicker}
        onCloseStopPicker={flow.handleCloseStopPicker}
        onStopSearchInteract={flow.handleStopSearchInteract}
        onSelectStop={flow.handleSelectStop}
        onOpenLinePicker={() => flow.setIsLinePickerOpen(true)}
        onCloseLinePicker={() => flow.setIsLinePickerOpen(false)}
        onSelectLine={flow.handleSelectLine}
        onClearLine={() => flow.handleSelectLine(null)}
        onSelectCategory={flow.handleSelectCategory}
      />
    </>
  );
}

const styles = StyleSheet.create({
  overlayContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 20,
  },
  fabRow: {
    alignItems: 'flex-end',
    paddingHorizontal: SCREEN_PADDING,
    paddingBottom: REPORT_FAB_BOTTOM_OFFSET,
  },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    minHeight: REPORT_FAB_HEIGHT,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
    ...elevation.fab,
  },
  fabDisabled: {
    opacity: 0.7,
  },
  fabPressed: {
    backgroundColor: colors.accentPressed,
  },
  fabText: {
    ...typography.bodyBold,
    color: colors.textOnAccent,
  },
});
