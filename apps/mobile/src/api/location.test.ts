import { DEMO_LOCATION } from '@kanaralert/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyGpsFetchOutcome,
  fetchGpsPosition,
  GPS_RECENT_FALLBACK_MAX_AGE_MS,
  isGpsReadingWithinAge,
  raceGpsFetchWithTimeout,
  reduceGpsRefreshFailure,
  resolveLocationSource,
  type GpsFetchOutcome,
} from './location';

const COORDS_A = { lat: 52.4036, lon: 16.9494 };
const COORDS_B = { lat: 52.4079, lon: 16.9125 };

describe('resolveLocationSource', () => {
  it('zwraca demoLocation bez korzystania z GPS, nawet gdy GPS jest odrzucony', () => {
    const result = resolveLocationSource(DEMO_LOCATION, {
      status: 'denied',
      coords: null,
    });

    expect(result).toEqual({
      status: 'granted',
      coords: DEMO_LOCATION,
      source: 'demo',
    });
  });

  it('zwraca współrzędne GPS i opcjonalny czas odczytu, gdy użytkownik wyraził zgodę', () => {
    const withoutTimestamp = resolveLocationSource(null, {
      status: 'granted',
      coords: COORDS_A,
    });
    expect(withoutTimestamp).toEqual({
      status: 'granted',
      coords: COORDS_A,
      source: 'gps',
    });

    const withTimestamp = resolveLocationSource(null, {
      status: 'granted',
      coords: COORDS_A,
      updatedAtMs: 1_000_000,
    });
    expect(withTimestamp).toEqual({
      status: 'granted',
      coords: COORDS_A,
      source: 'gps',
      updatedAtMs: 1_000_000,
    });
  });

  it('zachowuje poprzednie współrzędne podczas odświeżania i po chwilowym błędzie, a czyści po odmowie', () => {
    expect(
      resolveLocationSource(null, {
        status: 'loading',
        coords: COORDS_A,
        updatedAtMs: 1_000_000,
      }),
    ).toEqual({
      status: 'loading',
      coords: COORDS_A,
      source: 'gps',
      updatedAtMs: 1_000_000,
    });

    expect(
      resolveLocationSource(null, {
        status: 'error',
        coords: COORDS_A,
        updatedAtMs: 1_000_000,
      }),
    ).toEqual({
      status: 'error',
      coords: COORDS_A,
      source: 'gps',
      updatedAtMs: 1_000_000,
    });

    expect(
      resolveLocationSource(null, {
        status: 'denied',
        coords: COORDS_A,
        updatedAtMs: 1_000_000,
      }),
    ).toEqual({
      status: 'denied',
      coords: null,
      source: 'none',
      updatedAtMs: null,
    });

    expect(
      resolveLocationSource(null, {
        status: 'unavailable',
        coords: COORDS_A,
        updatedAtMs: 1_000_000,
      }),
    ).toEqual({
      status: 'unavailable',
      coords: null,
      source: 'none',
      updatedAtMs: null,
    });
  });

  it('obsługuje wyłączony GPS, błąd i ładowanie bez współrzędnych', () => {
    expect(resolveLocationSource(null, { status: 'unavailable', coords: null })).toEqual({
      status: 'unavailable',
      coords: null,
      source: 'none',
    });

    expect(resolveLocationSource(null, { status: 'error', coords: null })).toEqual({
      status: 'error',
      coords: null,
      source: 'none',
    });

    expect(resolveLocationSource(null, { status: 'loading', coords: null })).toEqual({
      status: 'loading',
      coords: null,
      source: 'none',
    });
  });
});

describe('GPS reading age & refresh failure reducer', () => {
  const t0 = Date.parse('2026-12-16T15:30:00+01:00');

  it('sprawdza wiek odczytu względem podanego zegara oraz cofnięcie zegara demo', () => {
    expect(isGpsReadingWithinAge(t0, t0 + 60_000, 60_000)).toBe(true);
    expect(isGpsReadingWithinAge(t0, t0 + 60_001, 60_000)).toBe(false);
    // Drobne cofnięcie w granicy tolerancji 5 s nadal przechodzi
    expect(isGpsReadingWithinAge(t0, t0 - 5_000, 60_000)).toBe(true);
    // Cofnięcie zegara demo po restarcie serwera unieważnia odczyt
    expect(isGpsReadingWithinAge(t0, t0 - 5_001, 60_000)).toBe(false);
    expect(isGpsReadingWithinAge(null, t0, 60_000)).toBe(false);
  });

  it('po błędzie lub limicie czasu zachowuje niedawną pozycję (≤ 5 min), a starszą kasuje', () => {
    const previous = { status: 'loading' as const, coords: COORDS_A, updatedAtMs: t0 };

    expect(reduceGpsRefreshFailure(previous, t0 + GPS_RECENT_FALLBACK_MAX_AGE_MS)).toEqual({
      status: 'error',
      coords: COORDS_A,
      updatedAtMs: t0,
    });

    expect(reduceGpsRefreshFailure(previous, t0 + GPS_RECENT_FALLBACK_MAX_AGE_MS + 1)).toEqual({
      status: 'error',
      coords: null,
      updatedAtMs: null,
    });
  });

  it('po odmowie zgody lub wyłączeniu GPS zawsze usuwa stare współrzędne', () => {
    const previous = { status: 'granted' as const, coords: COORDS_A, updatedAtMs: t0 };

    expect(applyGpsFetchOutcome(previous, { kind: 'denied' }, t0 + 1_000)).toEqual({
      status: 'denied',
      coords: null,
      updatedAtMs: null,
    });

    expect(applyGpsFetchOutcome(previous, { kind: 'unavailable' }, t0 + 1_000)).toEqual({
      status: 'unavailable',
      coords: null,
      updatedAtMs: null,
    });

    expect(
      applyGpsFetchOutcome(
        previous,
        { kind: 'granted', coords: COORDS_B, updatedAtMs: t0 + 10_000 },
        t0 + 10_000,
      ),
    ).toEqual({
      status: 'granted',
      coords: COORDS_B,
      updatedAtMs: t0 + 10_000,
    });
  });
});

describe('fetchGpsPosition & raceGpsFetchWithTimeout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('zwraca świeże współrzędne ze znacznikiem czasu z podanego zegara', async () => {
    const now = Date.parse('2026-12-16T15:35:00+01:00');
    const outcome = await fetchGpsPosition({
      hasServicesEnabled: async () => true,
      requestPermission: async () => true,
      getCurrentPosition: async () => COORDS_B,
      nowMs: () => now,
    });

    expect(outcome).toEqual({
      kind: 'granted',
      coords: COORDS_B,
      updatedAtMs: now,
    });
  });

  it('zwraca timeout, gdy GPS nie odpowiada w wyznaczonym limicie', async () => {
    vi.useFakeTimers();
    let resolveSlow!: (value: GpsFetchOutcome) => void;
    const slowPromise = new Promise<GpsFetchOutcome>((resolve) => {
      resolveSlow = resolve;
    });

    const racePromise = raceGpsFetchWithTimeout(slowPromise, 3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    const outcome = await racePromise;

    expect(outcome).toEqual({ kind: 'timeout' });
    resolveSlow({ kind: 'granted', coords: COORDS_B, updatedAtMs: 0 });
  });
});
