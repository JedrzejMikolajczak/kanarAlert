import { ADMIN_TEXTS } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { getFreshnessIndicator } from './freshness';

describe('getFreshnessIndicator', () => {
  it('shows neutral loading state (not fresh) while initial or filter data is loading', () => {
    expect(
      getFreshnessIndicator({
        loadError: null,
        viewMode: 'loading',
        isTabVisible: true,
      }),
    ).toEqual({
      state: 'loading',
      label: ADMIN_TEXTS.header.refreshingLabel,
    });
  });

  it('keeps fresh state once data for active filter is loaded and tab is visible', () => {
    expect(
      getFreshnessIndicator({
        loadError: null,
        viewMode: 'table',
        isTabVisible: true,
      }),
    ).toEqual({
      state: 'fresh',
      label: ADMIN_TEXTS.header.autoRefreshLabel,
    });

    expect(
      getFreshnessIndicator({
        loadError: null,
        viewMode: 'empty_filtered',
        isTabVisible: true,
      }),
    ).toEqual({
      state: 'fresh',
      label: ADMIN_TEXTS.header.autoRefreshLabel,
    });
  });

  it('shows paused state when tab is hidden and there is no error', () => {
    expect(
      getFreshnessIndicator({
        loadError: null,
        viewMode: 'table',
        isTabVisible: false,
      }),
    ).toEqual({
      state: 'paused',
      label: ADMIN_TEXTS.header.pausedRefreshLabel,
    });
  });

  it('prioritizes offline and refresh errors over loading and fresh states', () => {
    expect(
      getFreshnessIndicator({
        loadError: { message: 'Brak sieci', isOffline: true },
        viewMode: 'table',
        isTabVisible: true,
      }),
    ).toEqual({
      state: 'offline',
      label: ADMIN_TEXTS.header.offlineStatusLabel,
    });

    expect(
      getFreshnessIndicator({
        loadError: { message: '500', isOffline: false },
        viewMode: 'error',
        isTabVisible: true,
      }),
    ).toEqual({
      state: 'error',
      label: ADMIN_TEXTS.header.errorStatusLabel,
    });
  });
});
