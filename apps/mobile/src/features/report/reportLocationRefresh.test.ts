import { describe, expect, it } from 'vitest';
import { decideGpsRefresh, type GpsRefreshTrigger } from './reportLocationRefresh';

const ALL_TRIGGERS: readonly GpsRefreshTrigger[] = [
  'resume_from_background',
  'tab_focus',
  'interval',
  'open_sheet',
];

describe('decideGpsRefresh', () => {
  it('nie odświeża GPS w trybie demo ani podczas trwającego ładowania', () => {
    for (const trigger of ALL_TRIGGERS) {
      expect(
        decideGpsRefresh({
          source: 'demo',
          status: 'granted',
          trigger,
          hasDemoLocation: true,
        }),
      ).toBe('none');

      expect(
        decideGpsRefresh({
          source: 'none',
          status: 'loading',
          trigger,
          hasDemoLocation: false,
        }),
      ).toBe('none');
    }
  });

  it('ponawia odczyt GPS przy granted, error oraz unavailable dla wszystkich wyzwalaczy', () => {
    for (const trigger of ALL_TRIGGERS) {
      expect(
        decideGpsRefresh({
          source: 'gps',
          status: 'granted',
          trigger,
          hasDemoLocation: false,
        }),
      ).toBe('refresh');

      expect(
        decideGpsRefresh({
          source: 'none',
          status: 'error',
          trigger,
          hasDemoLocation: false,
        }),
      ).toBe('refresh');

      expect(
        decideGpsRefresh({
          source: 'none',
          status: 'unavailable',
          trigger,
          hasDemoLocation: false,
        }),
      ).toBe('refresh');
    }
  });

  it('przy denied sprawdza uprawnienie bez promptu po powrocie z tła i otwarciu arkusza, a w interwale nie pętli', () => {
    expect(
      decideGpsRefresh({
        source: 'none',
        status: 'denied',
        trigger: 'resume_from_background',
        hasDemoLocation: false,
      }),
    ).toBe('check_permission_then_refresh');

    expect(
      decideGpsRefresh({
        source: 'none',
        status: 'denied',
        trigger: 'open_sheet',
        hasDemoLocation: false,
      }),
    ).toBe('check_permission_then_refresh');

    expect(
      decideGpsRefresh({
        source: 'none',
        status: 'denied',
        trigger: 'interval',
        hasDemoLocation: false,
      }),
    ).toBe('none');

    expect(
      decideGpsRefresh({
        source: 'none',
        status: 'denied',
        trigger: 'tab_focus',
        hasDemoLocation: false,
      }),
    ).toBe('none');
  });
});
