const REPORT_ENABLED_TABS = new Set(['', 'index', 'map', 'departures']);

/**
 * Przycisk „Zgłoś” pojawia się wyłącznie na zakładkach Planuj, Mapa i Odjazdy.
 * Nie pojawia się na Koncie, ekranach logowania ani w szczegółach połączenia.
 */
export function isReportTabActive(segments: readonly string[], isTabsFocused: boolean): boolean {
  if (!isTabsFocused) {
    return false;
  }
  if (segments.length === 0 || segments[0] !== '(tabs)') {
    return false;
  }
  const tabSegment = segments[1] ?? '';
  return REPORT_ENABLED_TABS.has(tabSegment);
}

export type BackgroundRefreshCondition = {
  isReportTabVisible: boolean;
  isAppActive: boolean;
  isSheetOpen: boolean;
};

export function shouldRefreshSuggestionsInBackground(input: BackgroundRefreshCondition): boolean {
  return input.isReportTabVisible && input.isAppActive && !input.isSheetOpen;
}
