import { describe, expect, it, vi } from 'vitest';
import type { LatLon, ReportSuggestionsResponse } from '@kanaralert/shared';
import {
  GPS_READING_MAX_AGE_MS,
  SUGGESTION_INVALIDATE_DISTANCE_M,
  SUGGESTION_MAX_AGE_MS,
  SUGGESTION_REFRESH_INTERVAL_MS,
} from './constants';
import {
  createSuggestionsController,
  isSuggestionFresh,
  type ReportLocationInput,
} from './reportSuggestionsController';

const KAPONIERA: LatLon = { lat: 52.4083, lon: 16.9125 };
// ~10 m na północ (drgnięcie GPS < 50 m)
const KAPONIERA_JITTER: LatLon = { lat: 52.40839, lon: 16.9125 };
// ~80 m na północ (przemieszczenie ≥ 50 m, ale < 150 m)
const KAPONIERA_MOVED_80M: LatLon = { lat: 52.40902, lon: 16.9125 };
// ~250 m na północ (odjechanie ≥ 150 m -> natychmiastowe unieważnienie)
const FAR_AWAY: LatLon = { lat: 52.4106, lon: 16.9125 };

function demoLoc(coords: LatLon): ReportLocationInput {
  return { coords, status: 'granted', source: 'demo', gpsReadingAtMs: null };
}

function gpsLoc(coords: LatLon, gpsReadingAtMs: number): ReportLocationInput {
  return { coords, status: 'granted', source: 'gps', gpsReadingAtMs };
}

const LOADING_LOC: ReportLocationInput = {
  coords: null,
  status: 'loading',
  source: 'none',
  gpsReadingAtMs: null,
};

const DENIED_LOC: ReportLocationInput = {
  coords: null,
  status: 'denied',
  source: 'none',
  gpsReadingAtMs: null,
};

const SUGGESTION_A: ReportSuggestionsResponse = {
  stop: {
    id: 'sg-kaponiera',
    name: 'Rondo Kaponiera',
    lat: KAPONIERA.lat,
    lon: KAPONIERA.lon,
    lines: ['5', '13', '16'],
  },
  lines: [{ line: '5', headsign: 'Górczyn PKM' }],
  suggestedLine: '5',
};

const SUGGESTION_B: ReportSuggestionsResponse = {
  stop: {
    id: 'sg-most-teatralny',
    name: 'Most Teatralny',
    lat: FAR_AWAY.lat,
    lon: FAR_AWAY.lon,
    lines: ['8', '10'],
  },
  lines: [{ line: '8', headsign: 'Miłostowo' }],
  suggestedLine: '8',
};

describe('reportSuggestionsController', () => {
  it('pobiera podpowiedź w tle i ignoruje drobne drgnięcia GPS (< 50 m)', async () => {
    let now = 1_000_000;
    const fetchSuggestions = vi.fn(async () => SUGGESTION_A);
    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => now,
    });

    await controller.syncLocation(gpsLoc(KAPONIERA, now));
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(controller.getFreshSuggestion(gpsLoc(KAPONIERA, now))?.stop?.id).toBe('sg-kaponiera');

    // Drgnięcie o ~10 m po 5 sekundach -> nie odpytuje ponownie
    now += 5_000;
    await controller.syncLocation(gpsLoc(KAPONIERA_JITTER, now));
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);

    // Przemieszczenie o ~80 m -> pobiera nową podpowiedź
    now += 5_000;
    await controller.syncLocation(gpsLoc(KAPONIERA_MOVED_80M, now));
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
  });

  it('odświeża podpowiedź po upływie odstępu odświeżania i unieważnia starą po przekroczeniu maks. wieku', async () => {
    let now = 1_000_000;
    const fetchSuggestions = vi.fn(async () => SUGGESTION_A);
    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => now,
    });

    await controller.syncLocation(demoLoc(KAPONIERA));
    expect(controller.getFreshSuggestion(demoLoc(KAPONIERA))).not.toBeNull();

    // Po 60 s odświeżenie jest potrzebne
    now += SUGGESTION_REFRESH_INTERVAL_MS;
    await controller.syncLocation(demoLoc(KAPONIERA));
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);

    // Po > 3 min od ostatniego pobrania stara podpowiedź jest nieaktualna (null)
    now += SUGGESTION_MAX_AGE_MS + 1;
    expect(controller.getFreshSuggestion(demoLoc(KAPONIERA))).toBeNull();
    expect(
      isSuggestionFresh(1_000_000, KAPONIERA, KAPONIERA, 1_000_000 + SUGGESTION_MAX_AGE_MS + 1),
    ).toBe(false);
  });

  it('odświeżanie GPS w toku (status loading, coords null) nie kasuje ważnej podpowiedzi', async () => {
    let now = 1_000_000;
    const fetchSuggestions = vi.fn(async () => SUGGESTION_A);
    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => now,
    });

    const initialFixAt = now;
    await controller.syncLocation(gpsLoc(KAPONIERA, initialFixAt));
    expect(controller.getFreshSuggestion(gpsLoc(KAPONIERA, initialFixAt))?.stop?.id).toBe(
      'sg-kaponiera',
    );

    // Po 60 s rusza location.refresh() -> status='loading', coords=null
    now += SUGGESTION_REFRESH_INTERVAL_MS;
    await controller.syncLocation(LOADING_LOC);

    // Podpowiedź pozostaje ważna w trakcie ustalania nowej pozycji (2 dotknięcia nadal działają)
    expect(controller.getState().suggestion?.stop?.id).toBe('sg-kaponiera');
    expect(controller.getFreshSuggestion(LOADING_LOC)?.stop?.id).toBe('sg-kaponiera');

    // Jeśli jednak w trakcie loading minie maks. wiek odczytu GPS, stara podpowiedź wygasa
    now = initialFixAt + GPS_READING_MAX_AGE_MS + 1;
    await controller.syncLocation(LOADING_LOC);
    expect(controller.getState().suggestion).toBeNull();
    expect(controller.getFreshSuggestion(LOADING_LOC)).toBeNull();
  });

  it('nie używa i nie odpytuje serwera dla zbyt starego odczytu GPS (np. po powrocie z tła)', async () => {
    let now = 1_000_000;
    const fetchSuggestions = vi.fn(async () => SUGGESTION_A);
    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => now,
    });

    const oldGpsFixAt = now;
    await controller.syncLocation(gpsLoc(KAPONIERA, oldGpsFixAt));
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);

    // Użytkownik wraca z tła po 5 minutach — useLocation ma wciąż stare współrzędne z oldGpsFixAt
    now += 5 * 60_000;
    await controller.syncLocation(gpsLoc(KAPONIERA, oldGpsFixAt));

    // Stara podpowiedź została unieważniona, a serwer NIE został odpytany o stare współrzędne
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(controller.getState().suggestion).toBeNull();
    expect(controller.getFreshSuggestion(gpsLoc(KAPONIERA, oldGpsFixAt))).toBeNull();

    // Dopiero świeży odczyt GPS pobiera aktualną podpowiedź
    fetchSuggestions.mockResolvedValueOnce(SUGGESTION_B);
    await controller.syncLocation(gpsLoc(FAR_AWAY, now));
    expect(fetchSuggestions).toHaveBeenCalledTimes(2);
    expect(controller.getFreshSuggestion(gpsLoc(FAR_AWAY, now))?.stop?.id).toBe(
      'sg-most-teatralny',
    );
  });

  it('natychmiast unieważnia starą podpowiedź, gdy użytkownik oddalił się o ≥ 150 m', async () => {
    const now = 1_000_000;
    const fetchSuggestions = vi.fn(async () => SUGGESTION_A);
    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => now,
    });

    await controller.syncLocation(demoLoc(KAPONIERA));
    expect(controller.getFreshSuggestion(demoLoc(KAPONIERA))?.stop?.id).toBe('sg-kaponiera');

    // Użytkownik odjechał ~250 m (≥ SUGGESTION_INVALIDATE_DISTANCE_M)
    expect(SUGGESTION_INVALIDATE_DISTANCE_M).toBe(150);
    expect(controller.getFreshSuggestion(demoLoc(FAR_AWAY))).toBeNull();

    // syncLocation bez fetch (np. przed otwarciem) też czyści przestarzały stan
    await controller.syncLocation(demoLoc(FAR_AWAY), { allowFetch: false });
    expect(controller.getState().suggestion).toBeNull();
  });

  it('odrzuca spóźnioną odpowiedź ze starszego żądania', async () => {
    let resolveFirst!: (value: ReportSuggestionsResponse) => void;
    let resolveSecond!: (value: ReportSuggestionsResponse) => void;

    const fetchSuggestions = vi
      .fn<() => Promise<ReportSuggestionsResponse>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => 1_000_000,
    });

    const firstPromise = controller.syncLocation(demoLoc(KAPONIERA));
    const secondPromise = controller.syncLocation(demoLoc(FAR_AWAY));

    // Drugie żądanie wraca szybciej
    resolveSecond(SUGGESTION_B);
    await secondPromise;
    expect(controller.getState().suggestion?.stop?.id).toBe('sg-most-teatralny');

    // Spóźniona pierwsza odpowiedź NIE nadpisuje nowszej
    resolveFirst(SUGGESTION_A);
    await firstPromise;
    expect(controller.getState().suggestion?.stop?.id).toBe('sg-most-teatralny');
  });

  it('czyści podpowiedź po utracie lokalizacji (status denied)', async () => {
    const fetchSuggestions = vi.fn(async () => SUGGESTION_A);
    const controller = createSuggestionsController({
      fetchSuggestions,
      nowMs: () => 1_000_000,
    });

    await controller.syncLocation(demoLoc(KAPONIERA));
    expect(controller.getState().suggestion).not.toBeNull();

    await controller.syncLocation(DENIED_LOC);
    expect(controller.getState().suggestion).toBeNull();
    expect(controller.getFreshSuggestion(DENIED_LOC)).toBeNull();
  });
});
