import { DEMO_LOCATION } from '@kanaralert/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocationState, RefreshLocationOptions } from '../../api/location';
import {
  createPlannerSearchCoordinator,
  hasFreshPlannerLocation,
  PLANNER_GPS_FALLBACK_MAX_AGE_MS,
  PLANNER_GPS_FRESH_MAX_AGE_MS,
  PLANNER_GPS_REFRESH_TIMEOUT_MS,
  resolvePlannerLocation,
} from './plannerLocation';

const COORDS_KAPONIERA = { lat: 52.4079, lon: 16.9125 };
const COORDS_POLITECHNIKA = { lat: 52.4036, lon: 16.9494 };
const COORDS_SOBIESKIEGO = { lat: 52.4638, lon: 16.9142 };

function createManualClock(initialIso: string) {
  let currentMs = Date.parse(initialIso);
  return {
    nowMs: () => currentMs,
    advanceMs: (deltaMs: number) => {
      currentMs += deltaMs;
    },
    setMs: (nextMs: number) => {
      currentMs = nextMs;
    },
  };
}

describe('plannerLocation (świeży GPS, limit czasu, fallback, demo, wyścigi)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('przy demoLocation natychmiast zwraca pozycję demo i nigdy nie pyta o GPS', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const refreshLocation = vi.fn<() => Promise<LocationState>>();

    const result = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: DEMO_LOCATION,
        source: 'demo',
      },
      refreshLocation,
      nowMs: clock.nowMs,
    });

    expect(result).toEqual({
      ok: true,
      coords: DEMO_LOCATION,
      source: 'demo',
      usedFallback: false,
      refreshed: false,
    });
    expect(refreshLocation).not.toHaveBeenCalled();
  });

  it('dla świeżego odczytu GPS (≤ 1 min) używa go od razu bez ponownego odczytu', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const readAtMs = clock.nowMs();
    clock.advanceMs(PLANNER_GPS_FRESH_MAX_AGE_MS); // dokładnie 60 s

    const refreshLocation = vi.fn<() => Promise<LocationState>>();

    const result = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: readAtMs,
      },
      refreshLocation,
      nowMs: clock.nowMs,
    });

    expect(result).toEqual({
      ok: true,
      coords: COORDS_KAPONIERA,
      source: 'gps',
      usedFallback: false,
      refreshed: false,
    });
    expect(refreshLocation).not.toHaveBeenCalled();
  });

  it('dla starszego odczytu GPS (> 1 min) pobiera świeży GPS z limitem 3 s i używa nowego położenia', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const oldReadAtMs = clock.nowMs();
    clock.advanceMs(PLANNER_GPS_FRESH_MAX_AGE_MS + 1); // 60 s + 1 ms

    const refreshLocation = vi.fn(
      async (options?: RefreshLocationOptions): Promise<LocationState> => {
        expect(options?.timeoutMs).toBe(PLANNER_GPS_REFRESH_TIMEOUT_MS);
        clock.advanceMs(400);
        return {
          status: 'granted',
          coords: COORDS_POLITECHNIKA,
          source: 'gps',
          updatedAtMs: clock.nowMs(),
        };
      },
    );

    const result = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      },
      refreshLocation,
      nowMs: clock.nowMs,
    });

    expect(refreshLocation).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ok: true,
      coords: COORDS_POLITECHNIKA,
      source: 'gps',
      usedFallback: false,
      refreshed: true,
    });
  });

  it('po limicie czasu (za wolny GPS) używa ostatniej znanej pozycji, jeśli ma ≤ 5 min', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const oldReadAtMs = clock.nowMs();
    clock.advanceMs(2 * 60_000); // 2 min później

    const refreshLocation = vi.fn(async (): Promise<LocationState> => {
      clock.advanceMs(PLANNER_GPS_REFRESH_TIMEOUT_MS); // symulacja upływu 3 s limitu
      return {
        status: 'error',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      };
    });

    const result = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      },
      refreshLocation,
      nowMs: clock.nowMs,
    });

    expect(refreshLocation).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ok: true,
      coords: COORDS_KAPONIERA,
      source: 'gps',
      usedFallback: true,
      refreshed: false,
    });
  });

  it('po błędzie GPS zwraca błąd, gdy ostatnia pozycja przekroczyła 5 min', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const oldReadAtMs = clock.nowMs();
    clock.advanceMs(PLANNER_GPS_FALLBACK_MAX_AGE_MS + 1_000); // 5 min 1 s później

    const refreshLocation = vi.fn(async (): Promise<LocationState> => {
      return {
        status: 'error',
        coords: null,
        source: 'none',
        updatedAtMs: null,
      };
    });

    const result = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      },
      refreshLocation,
      nowMs: clock.nowMs,
    });

    expect(result).toEqual({
      ok: false,
      status: 'error',
    });
  });

  it('po błędzie rzuconym wyjątkiem wraca do ostatniej znanej pozycji ≤ 5 min', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const oldReadAtMs = clock.nowMs();
    clock.advanceMs(3 * 60_000);

    const refreshLocation = vi.fn(async (): Promise<LocationState> => {
      throw new Error('GPS hardware error');
    });

    const result = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      },
      refreshLocation,
      nowMs: clock.nowMs,
    });

    expect(result).toEqual({
      ok: true,
      coords: COORDS_KAPONIERA,
      source: 'gps',
      usedFallback: true,
      refreshed: false,
    });
  });

  it('po odmowie zgody lub wyłączonym GPS nie korzysta ze starej pozycji', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const oldReadAtMs = clock.nowMs();
    clock.advanceMs(2 * 60_000);

    const deniedResult = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      },
      refreshLocation: async () => ({
        status: 'denied',
        coords: null,
        source: 'none',
        updatedAtMs: null,
      }),
      nowMs: clock.nowMs,
    });
    expect(deniedResult).toEqual({ ok: false, status: 'denied' });

    const unavailableResult = await resolvePlannerLocation({
      location: {
        status: 'granted',
        coords: COORDS_KAPONIERA,
        source: 'gps',
        updatedAtMs: oldReadAtMs,
      },
      refreshLocation: async () => ({
        status: 'unavailable',
        coords: null,
        source: 'none',
        updatedAtMs: null,
      }),
      nowMs: clock.nowMs,
    });
    expect(unavailableResult).toEqual({ ok: false, status: 'unavailable' });
  });

  it('po cofnięciu zegara demo (np. restart serwera) unieważnia stary odczyt i nie używa go jako fallback', async () => {
    const clock = createManualClock('2026-12-16T15:40:00+01:00');
    const beforeRestartMs = clock.nowMs();
    // Restart serwera demo cofnął zegar o 10 minut
    clock.setMs(Date.parse('2026-12-16T15:30:00+01:00'));

    const staleLocation: LocationState = {
      status: 'granted',
      coords: COORDS_KAPONIERA,
      source: 'gps',
      updatedAtMs: beforeRestartMs,
    };

    expect(hasFreshPlannerLocation(staleLocation, clock.nowMs())).toBe(false);

    const result = await resolvePlannerLocation({
      location: staleLocation,
      refreshLocation: async () => ({
        status: 'error',
        coords: null,
        source: 'none',
        updatedAtMs: null,
      }),
      nowMs: clock.nowMs,
    });

    expect(result).toEqual({ ok: false, status: 'error' });
  });

  it('blokuje podwójne wyszukiwanie podczas czekania na GPS i unieważnia stare żądanie po zmianie/wyjściu', async () => {
    const clock = createManualClock('2026-12-16T15:30:00+01:00');
    const oldReadAtMs = clock.nowMs();
    clock.advanceMs(2 * 60_000);

    const resolvingEvents: boolean[] = [];
    const coordinator = createPlannerSearchCoordinator((next) => resolvingEvents.push(next));

    let resolveFirstGps!: (value: LocationState) => void;
    const firstGpsPromise = new Promise<LocationState>((resolve) => {
      resolveFirstGps = resolve;
    });

    const staleLocation: LocationState = {
      status: 'granted',
      coords: COORDS_KAPONIERA,
      source: 'gps',
      updatedAtMs: oldReadAtMs,
    };

    // 1. Start pierwszego wyszukiwania — stan ładowania włącza się natychmiast
    const firstAttempt = coordinator.resolveLocationForSearch({
      location: staleLocation,
      refreshLocation: () => firstGpsPromise,
      nowMs: clock.nowMs,
    });
    expect(coordinator.isResolving()).toBe(true);

    // 2. Drugie dotknięcie w trakcie czekania na GPS zostaje zignorowane synchronicznie
    const duplicateTap = await coordinator.resolveLocationForSearch({
      location: staleLocation,
      refreshLocation: () => firstGpsPromise,
      nowMs: clock.nowMs,
    });
    expect(duplicateTap).toEqual({ outcome: 'ignored_busy' });

    // 3. Użytkownik zmienia pola (np. zamiana pól / wybór przystanku / wyjście z ekranu)
    coordinator.cancel();
    expect(coordinator.isResolving()).toBe(false);

    // 4. Użytkownik od razu uruchamia drugie wyszukiwanie z szybszym GPS
    let resolveSecondGps!: (value: LocationState) => void;
    const secondGpsPromise = new Promise<LocationState>((resolve) => {
      resolveSecondGps = resolve;
    });
    const secondAttempt = coordinator.resolveLocationForSearch({
      location: staleLocation,
      refreshLocation: () => secondGpsPromise,
      nowMs: clock.nowMs,
    });
    expect(coordinator.isResolving()).toBe(true);

    // Najpierw kończy się drugie wyszukiwanie, potem spóźnione pierwsze
    resolveSecondGps({
      status: 'granted',
      coords: COORDS_SOBIESKIEGO,
      source: 'gps',
      updatedAtMs: clock.nowMs(),
    });
    const secondOutcome = await secondAttempt;

    resolveFirstGps({
      status: 'granted',
      coords: COORDS_POLITECHNIKA,
      source: 'gps',
      updatedAtMs: clock.nowMs(),
    });
    const firstOutcome = await firstAttempt;

    expect(firstOutcome).toEqual({ outcome: 'cancelled' });
    expect(secondOutcome).toEqual({
      outcome: 'resolved',
      result: {
        ok: true,
        coords: COORDS_SOBIESKIEGO,
        source: 'gps',
        usedFallback: false,
        refreshed: true,
      },
    });
    expect(coordinator.isResolving()).toBe(false);
    expect(resolvingEvents).toEqual([true, false, true, false]);
  });
});
