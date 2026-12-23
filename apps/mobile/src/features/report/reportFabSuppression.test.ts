import { describe, expect, it } from 'vitest';
import { isReportFabSuppressed, setReportFabSuppressed } from './reportFabSuppression';

describe('reportFabSuppression', () => {
  it('ukrywa przycisk „Zgłoś” tylko na zakładce, której dotyczy otwarty panel', () => {
    setReportFabSuppressed('map-bottom-panel', false);
    setReportFabSuppressed('other', false);
    expect(isReportFabSuppressed('map')).toBe(false);
    expect(isReportFabSuppressed('index')).toBe(false);
    expect(isReportFabSuppressed('departures')).toBe(false);

    // Panel otwarty na Mapie ukrywa przycisk na Mapie, ale NIE na Planuj ani Odjazdach
    setReportFabSuppressed('map-bottom-panel', true, 'map');
    expect(isReportFabSuppressed('map')).toBe(true);
    expect(isReportFabSuppressed('index')).toBe(false);
    expect(isReportFabSuppressed('departures')).toBe(false);

    // Po zamknięciu panelu albo wyjściu z Mapy przycisk wraca
    setReportFabSuppressed('map-bottom-panel', false, 'map');
    expect(isReportFabSuppressed('map')).toBe(false);
  });

  it('obsługuje globalne powody bez przypisanej zakładki niezależnie od siebie', () => {
    setReportFabSuppressed('global-a', true);
    setReportFabSuppressed('global-b', true);
    expect(isReportFabSuppressed('index')).toBe(true);

    setReportFabSuppressed('global-a', false);
    expect(isReportFabSuppressed('index')).toBe(true);

    setReportFabSuppressed('global-b', false);
    expect(isReportFabSuppressed('index')).toBe(false);
  });
});
