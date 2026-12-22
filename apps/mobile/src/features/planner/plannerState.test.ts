import { MOBILE_TEXTS, PlanBodySchema, type StopGroup } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../api/errors';
import {
  buildPlanRequest,
  classifyPlannerResult,
  getAutocompleteListState,
  swapPlannerPlaces,
} from './plannerState';

const STOP_POLITECHNIKA: StopGroup = {
  id: 'stop-politechnika',
  name: 'Politechnika',
  lat: 52.4036,
  lon: 16.9494,
  lines: ['13', '16'],
};

const STOP_SOBIESKIEGO: StopGroup = {
  id: 'stop-os-sobieskiego',
  name: 'Os. Sobieskiego',
  lat: 52.4638,
  lon: 16.9142,
  lines: ['16'],
};

describe('plannerState', () => {
  it('buduje poprawne zapytanie dla lokalizacji i przystanku', () => {
    const result = buildPlanRequest({
      from: { kind: 'my_location' },
      fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
      locationCoords: { lat: 52.4079, lon: 16.9125 },
      departAtIso: '2026-12-16T16:15:00+01:00',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(() => PlanBodySchema.parse(result.body)).not.toThrow();
      expect(result.body).toEqual({
        from: {
          type: 'point',
          lat: 52.4079,
          lon: 16.9125,
          label: MOBILE_TEXTS.planner.myLocationLabel,
        },
        to: {
          type: 'stop',
          stopGroupId: STOP_SOBIESKIEGO.id,
        },
        departAt: '2026-12-16T16:15:00+01:00',
      });
    }
  });

  it('buduje zapytanie przystanek → przystanek bez departAt dla trybu Teraz', () => {
    const result = buildPlanRequest({
      from: { kind: 'stop', stop: STOP_POLITECHNIKA },
      fromQuery: STOP_POLITECHNIKA.name,
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
      locationCoords: null,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body).toEqual({
        from: { type: 'stop', stopGroupId: STOP_POLITECHNIKA.id },
        to: { type: 'stop', stopGroupId: STOP_SOBIESKIEGO.id },
      });
      expect('departAt' in result.body).toBe(false);
    }
  });

  it('odrzuca wpisany tekst bez wybranego przystanku z listy podpowiedzi', () => {
    const typedFrom = buildPlanRequest({
      from: null,
      fromQuery: 'Politech',
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
      locationCoords: null,
    });
    expect(typedFrom).toEqual({
      ok: false,
      field: 'from',
      message: MOBILE_TEXTS.planner.validation.selectFromSuggestion,
    });

    const emptyTo = buildPlanRequest({
      from: { kind: 'stop', stop: STOP_POLITECHNIKA },
      fromQuery: STOP_POLITECHNIKA.name,
      to: null,
      toQuery: '   ',
      locationCoords: null,
    });
    expect(emptyTo).toEqual({
      ok: false,
      field: 'to',
      message: MOBILE_TEXTS.planner.validation.missingTo,
    });
  });

  it('odrzuca „Moją lokalizację”, gdy brak współrzędnych, oraz ten sam przystanek', () => {
    const noCoords = buildPlanRequest({
      from: { kind: 'my_location' },
      fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
      locationCoords: null,
    });
    expect(noCoords).toEqual({
      ok: false,
      field: 'from',
      message: MOBILE_TEXTS.planner.validation.locationUnavailable,
    });

    const sameStop = buildPlanRequest({
      from: { kind: 'stop', stop: STOP_POLITECHNIKA },
      fromQuery: STOP_POLITECHNIKA.name,
      to: { kind: 'stop', stop: STOP_POLITECHNIKA },
      toQuery: STOP_POLITECHNIKA.name,
      locationCoords: null,
    });
    expect(sameStop).toEqual({
      ok: false,
      field: 'general',
      message: MOBILE_TEXTS.planner.validation.sameStop,
    });
  });

  it('rozróżnia ustalanie lokalizacji (loading) od braku dostępu do lokalizacji', () => {
    const loadingFrom = buildPlanRequest({
      from: { kind: 'my_location' },
      fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
      locationCoords: null,
      locationStatus: 'loading',
    });
    expect(loadingFrom).toEqual({
      ok: false,
      field: 'from',
      message: MOBILE_TEXTS.planner.validation.locationLoading,
    });

    const deniedFrom = buildPlanRequest({
      from: { kind: 'my_location' },
      fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
      locationCoords: null,
      locationStatus: 'denied',
    });
    expect(deniedFrom).toEqual({
      ok: false,
      field: 'from',
      message: MOBILE_TEXTS.planner.validation.locationUnavailable,
    });
  });

  it('po zamianie pól nie pokazuje fałszywych wyników ani „brak przystanków” dla innej frazy', () => {
    // Tekst „Poli” trafił do pola po „Zamień”, a kontroler miał jeszcze starą frazę „Sob” (0 wyników)
    expect(
      getAutocompleteListState({
        selection: null,
        query: 'Poli',
        debouncedQuery: 'Sob',
        isLoading: false,
        error: null,
        hasSearched: true,
        stopsCount: 0,
      }),
    ).toBe('loading');

    // Dopiero po zsynchronizowaniu frazy i zakończeniu zapytania pokazuje pusty stan lub wyniki
    expect(
      getAutocompleteListState({
        selection: null,
        query: 'Poli',
        debouncedQuery: 'Poli',
        isLoading: false,
        error: null,
        hasSearched: true,
        stopsCount: 2,
      }),
    ).toBe('results');

    expect(
      getAutocompleteListState({
        selection: null,
        query: 'Xyz',
        debouncedQuery: 'Xyz',
        isLoading: false,
        error: null,
        hasSearched: true,
        stopsCount: 0,
      }),
    ).toBe('empty');
  });

  it('zamienia miejsca miejscami także z „Moją lokalizacją”', () => {
    const swapped = swapPlannerPlaces({
      from: { kind: 'my_location' },
      fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
      to: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      toQuery: STOP_SOBIESKIEGO.name,
    });

    expect(swapped).toEqual({
      from: { kind: 'stop', stop: STOP_SOBIESKIEGO },
      fromQuery: STOP_SOBIESKIEGO.name,
      to: { kind: 'my_location' },
      toQuery: MOBILE_TEXTS.planner.myLocationLabel,
    });
  });

  it('odróżnia brak połączeń (pusta lista) od błędu serwera i braku sieci', () => {
    expect(
      classifyPlannerResult({
        hasSearched: true,
        isLoading: false,
        isError: false,
        error: null,
        journeys: [],
      }),
    ).toBe('empty');

    expect(
      classifyPlannerResult({
        hasSearched: true,
        isLoading: false,
        isError: true,
        error: new ApiClientError({ kind: 'network', message: MOBILE_TEXTS.errors.network }),
        journeys: undefined,
      }),
    ).toBe('offline');

    expect(
      classifyPlannerResult({
        hasSearched: true,
        isLoading: false,
        isError: true,
        error: new ApiClientError({ kind: 'api', status: 500, message: 'Błąd serwera' }),
        journeys: undefined,
      }),
    ).toBe('error');
  });
});
