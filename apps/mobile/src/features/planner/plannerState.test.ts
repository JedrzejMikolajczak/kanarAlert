import { MOBILE_TEXTS, PlanBodySchema, type Journey, type StopGroup } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../api/errors';
import {
  buildPlanRequest,
  classifyPlannerResult,
  getAutocompleteListState,
  getSamePlaceValidationError,
  shouldShowSearchFromNowPrompt,
  swapPlannerPlaces,
  validatePlanPlacesBeforeLocation,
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
      field: 'to',
      message: MOBILE_TEXTS.planner.validation.sameStop,
    });

    const bothMyLocation = buildPlanRequest({
      from: { kind: 'my_location' },
      fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
      to: { kind: 'my_location' },
      toQuery: MOBILE_TEXTS.planner.myLocationLabel,
      locationCoords: null,
    });
    expect(bothMyLocation).toEqual({
      ok: false,
      field: 'to',
      message: MOBILE_TEXTS.planner.validation.sameLocation,
    });
  });

  it('od razu wykrywa to samo miejsce w obu polach (ten sam przystanek albo 2× Moja lokalizacja)', () => {
    expect(
      getSamePlaceValidationError(
        { kind: 'stop', stop: STOP_POLITECHNIKA },
        { kind: 'stop', stop: STOP_POLITECHNIKA },
      ),
    ).toBe(MOBILE_TEXTS.planner.validation.sameStop);

    expect(getSamePlaceValidationError({ kind: 'my_location' }, { kind: 'my_location' })).toBe(
      MOBILE_TEXTS.planner.validation.sameLocation,
    );

    expect(
      getSamePlaceValidationError(
        { kind: 'my_location' },
        { kind: 'stop', stop: STOP_SOBIESKIEGO },
      ),
    ).toBeNull();

    expect(
      validatePlanPlacesBeforeLocation({
        from: { kind: 'my_location' },
        fromQuery: MOBILE_TEXTS.planner.myLocationLabel,
        to: { kind: 'my_location' },
        toQuery: MOBILE_TEXTS.planner.myLocationLabel,
      }),
    ).toEqual({
      ok: false,
      field: 'to',
      message: MOBILE_TEXTS.planner.validation.sameLocation,
    });
  });

  it('pokazuje „Szukaj od teraz”, gdy odjechało pierwsze połączenie z przejazdem (niezależnie od trybu i z pominięciem tras pieszych)', () => {
    const walkOnlyJourney: Journey = {
      id: 'j-walk',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:36:00+01:00',
      durationS: 6 * 60,
      transfers: 0,
      walkM: 420,
      legs: [
        {
          kind: 'walk',
          from: 'Moja lokalizacja',
          to: 'Politechnika',
          departAt: '2026-12-16T15:30:00+01:00',
          arriveAt: '2026-12-16T15:36:00+01:00',
          distanceM: 420,
          path: [],
        },
      ],
      alerts: [],
    };

    const walkThenRideJourney: Journey = {
      id: 'j-1',
      departAt: '2026-12-16T15:33:07+01:00',
      arriveAt: '2026-12-16T16:00:00+01:00',
      durationS: 27 * 60,
      transfers: 0,
      walkM: 423,
      legs: [
        {
          kind: 'walk',
          from: 'Moja lokalizacja',
          to: 'Politechnika',
          departAt: '2026-12-16T15:33:07+01:00',
          arriveAt: '2026-12-16T15:39:00+01:00',
          distanceM: 423,
          path: [],
        },
        {
          kind: 'ride',
          line: '16',
          mode: 'tram',
          headsign: 'Os. Sobieskiego',
          color: '#7C3AED',
          from: 'Politechnika',
          to: 'Os. Sobieskiego',
          departAt: '2026-12-16T15:39:00+01:00',
          arriveAt: '2026-12-16T16:00:00+01:00',
          scheduledDepartAt: '2026-12-16T15:39:00+01:00',
          scheduledArriveAt: '2026-12-16T16:00:00+01:00',
          delayS: null,
          realtime: false,
          ref: {
            tripId: 'test-16-1539',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 2,
          },
          stops: [],
          path: [],
        },
      ],
      alerts: [],
    };

    const futureCustomJourney: Journey = {
      id: 'j-future',
      departAt: '2026-12-16T16:05:00+01:00',
      arriveAt: '2026-12-16T16:26:00+01:00',
      durationS: 21 * 60,
      transfers: 0,
      walkM: 0,
      legs: [
        {
          kind: 'ride',
          line: '16',
          mode: 'tram',
          headsign: 'Os. Sobieskiego',
          color: '#7C3AED',
          from: 'Politechnika',
          to: 'Os. Sobieskiego',
          departAt: '2026-12-16T16:05:00+01:00',
          arriveAt: '2026-12-16T16:26:00+01:00',
          scheduledDepartAt: '2026-12-16T16:05:00+01:00',
          scheduledArriveAt: '2026-12-16T16:26:00+01:00',
          delayS: null,
          realtime: false,
          ref: {
            tripId: 'test-16-1605',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 2,
          },
          stops: [],
          path: [],
        },
      ],
      alerts: [],
    };

    // Sama trasa piesza (lub bez odcinków przejazdu) nigdy nie uruchamia paska
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [walkOnlyJourney],
        nowMs: Date.parse('2026-12-16T15:45:00+01:00'),
      }),
    ).toBe(false);
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [{ ...walkOnlyJourney, id: 'j-empty-legs', legs: [] }],
        nowMs: Date.parse('2026-12-16T15:31:00+01:00'),
      }),
    ).toBe(false);

    // Trasa piesza jest pierwsza, a potem przejazd: liczy się dopiero odjazd przejazdu (15:39),
    // więc o 15:38 (między wyjściem pieszo 15:33 a odjazdem 15:39) paska jeszcze nie ma
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [walkOnlyJourney, walkThenRideJourney],
        nowMs: Date.parse('2026-12-16T15:38:00+01:00'),
      }),
    ).toBe(false);
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [walkOnlyJourney, walkThenRideJourney],
        nowMs: Date.parse('2026-12-16T15:39:59+01:00'),
      }),
    ).toBe(false);
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [walkOnlyJourney, walkThenRideJourney],
        nowMs: Date.parse('2026-12-16T15:40:00+01:00'),
      }),
    ).toBe(true);

    // Wybrana godzina w przyszłości (16:05 o 15:30): brak paska; gdy minie (16:20): pasek jest widoczny
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [futureCustomJourney],
        nowMs: Date.parse('2026-12-16T15:30:00+01:00'),
      }),
    ).toBe(false);
    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [futureCustomJourney],
        nowMs: Date.parse('2026-12-16T16:20:00+01:00'),
      }),
    ).toBe(true);

    expect(
      shouldShowSearchFromNowPrompt({
        journeys: [],
        nowMs: Date.parse('2026-12-16T15:45:00+01:00'),
      }),
    ).toBe(false);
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
