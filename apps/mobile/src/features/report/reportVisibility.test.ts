import { describe, expect, it } from 'vitest';
import { isReportTabActive, shouldRefreshSuggestionsInBackground } from './reportVisibility';

describe('reportVisibility', () => {
  it('pokazuje przycisk „Zgłoś” tylko na Planuj, Mapa i Odjazdy', () => {
    expect(isReportTabActive(['(tabs)'], true)).toBe(true);
    expect(isReportTabActive(['(tabs)', 'index'], true)).toBe(true);
    expect(isReportTabActive(['(tabs)', 'map'], true)).toBe(true);
    expect(isReportTabActive(['(tabs)', 'departures'], true)).toBe(true);
  });

  it('ukrywa przycisk „Zgłoś” na Koncie, logowaniu i szczegółach połączenia', () => {
    expect(isReportTabActive(['(tabs)', 'account'], true)).toBe(false);
    expect(isReportTabActive(['auth', 'login'], true)).toBe(false);
    expect(isReportTabActive(['journey', '[id]'], true)).toBe(false);
    expect(isReportTabActive(['(tabs)', 'map'], false)).toBe(false);
  });

  it('odświeża podpowiedzi w tle tylko na widocznym ekranie przy aktywnej aplikacji i zamkniętym arkuszu', () => {
    expect(
      shouldRefreshSuggestionsInBackground({
        isReportTabVisible: true,
        isAppActive: true,
        isSheetOpen: false,
      }),
    ).toBe(true);

    expect(
      shouldRefreshSuggestionsInBackground({
        isReportTabVisible: false,
        isAppActive: true,
        isSheetOpen: false,
      }),
    ).toBe(false);

    expect(
      shouldRefreshSuggestionsInBackground({
        isReportTabVisible: true,
        isAppActive: false,
        isSheetOpen: false,
      }),
    ).toBe(false);

    expect(
      shouldRefreshSuggestionsInBackground({
        isReportTabVisible: true,
        isAppActive: true,
        isSheetOpen: true,
      }),
    ).toBe(false);
  });
});
