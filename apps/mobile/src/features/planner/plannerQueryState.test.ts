import type { Journey } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../api/errors';
import {
  clearPlannedJourneys,
  getPlannedJourneyById,
  resolveRetainedJourney,
  setPlannedJourneys,
} from './journeyStore';
import {
  INITIAL_SCOPED_STICKY_MEMORY,
  PLAN_QUERY_OPTIONS,
  reduceScopedStickyQueryState,
} from './plannerQueryState';
import { classifyPlannerResult } from './plannerState';

const JOURNEY_A: Journey = {
  id: 'journey-a',
  departAt: '2026-12-16T15:39:00+01:00',
  arriveAt: '2026-12-16T16:00:00+01:00',
  durationS: 21 * 60,
  transfers: 0,
  walkM: 0,
  legs: [
    {
      kind: 'ride',
      line: '16',
      mode: 'tram',
      headsign: 'Os. Sobieskiego',
      color: '#1D4ED8',
      from: 'Politechnika',
      to: 'Os. Sobieskiego',
      departAt: '2026-12-16T15:39:00+01:00',
      arriveAt: '2026-12-16T16:00:00+01:00',
      stops: [],
      path: [],
    },
  ],
};

const JOURNEY_B: Journey = {
  ...JOURNEY_A,
  id: 'journey-b',
  departAt: '2026-12-16T15:54:00+01:00',
  arriveAt: '2026-12-16T16:15:00+01:00',
};

describe('plannerQueryState & journey persistence', () => {
  it('wyłącza automatyczne odświeżanie wyników planera przy powrocie z tła i sieci', () => {
    expect(PLAN_QUERY_OPTIONS).toEqual({
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
    });
  });

  it('otwarte połączenie nie znika, gdy pamięć planera zostanie nadpisana nowymi wynikami', () => {
    clearPlannedJourneys();
    setPlannedJourneys([JOURNEY_A]);

    const opened = resolveRetainedJourney({ id: undefined, journey: null }, JOURNEY_A.id);
    expect(opened.journey?.id).toBe(JOURNEY_A.id);

    // Symulacja nowszego wyszukiwania z innymi ID (np. po upływie czasu)
    setPlannedJourneys([JOURNEY_B]);
    expect(getPlannedJourneyById(JOURNEY_A.id)).toBeNull();

    // Kolejny render ekranu szczegółów (np. klik „Rozpocznij podróż”) zachowuje otwarty obiekt
    const afterRerender = resolveRetainedJourney(opened, JOURNEY_A.id);
    expect(afterRerender.journey).toEqual(JOURNEY_A);

    // Przejście na inne ID ładuje nowe połączenie
    const switched = resolveRetainedJourney(afterRerender, JOURNEY_B.id);
    expect(switched.journey).toEqual(JOURNEY_B);
  });

  it('utrzymuje błąd przy ponowieniu tego samego wyszukiwania, ale czyści go dla nowego wyszukiwania', () => {
    const netErr = new ApiClientError({ kind: 'network', message: 'Brak sieci' });

    // Wyszukiwanie #1 kończy się błędem sieci
    const step1 = reduceScopedStickyQueryState(INITIAL_SCOPED_STICKY_MEMORY, 1, {
      data: undefined,
      isPending: false,
      isFetching: false,
      error: netErr,
    });
    expect(step1.snapshot.error).toBe(netErr);

    // Ponowienie tego samego wyszukiwania #1 („Spróbuj ponownie”) utrzymuje błąd + isRetrying
    const retry1 = reduceScopedStickyQueryState(step1.memory, 1, {
      data: undefined,
      isPending: true,
      isFetching: true,
      error: null,
    });
    expect(retry1.snapshot.error).toBe(netErr);
    expect(retry1.snapshot.isRetrying).toBe(true);

    // Nowe wyszukiwanie #2 (nowa trasa) musi pokazać ładowanie, a nie stary błąd
    const step2 = reduceScopedStickyQueryState(retry1.memory, 2, {
      data: undefined,
      isPending: true,
      isFetching: true,
      error: null,
    });
    expect(step2.snapshot.error).toBeNull();
    expect(step2.snapshot.isInitialLoading).toBe(true);
    expect(
      classifyPlannerResult({
        hasSearched: true,
        isLoading: step2.snapshot.isInitialLoading,
        isError: step2.snapshot.error != null,
        error: step2.snapshot.error,
        journeys: step2.snapshot.data,
      }),
    ).toBe('loading');
  });
});
