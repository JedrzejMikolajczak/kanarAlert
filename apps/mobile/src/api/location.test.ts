import { DEMO_LOCATION } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { resolveLocationSource } from './location';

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

  it('zwraca współrzędne GPS, gdy demoLocation to null i użytkownik wyraził zgodę', () => {
    const gpsCoords = { lat: 52.4036, lon: 16.9494 };
    const result = resolveLocationSource(null, {
      status: 'granted',
      coords: gpsCoords,
    });

    expect(result).toEqual({
      status: 'granted',
      coords: gpsCoords,
      source: 'gps',
    });
  });

  it('zwraca stan odmowy bez współrzędnych, gdy użytkownik odmówił zgody', () => {
    const result = resolveLocationSource(null, {
      status: 'denied',
      coords: null,
    });

    expect(result).toEqual({
      status: 'denied',
      coords: null,
      source: 'none',
    });
  });

  it('obsługuje wyłączony GPS, błąd i ładowanie', () => {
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
