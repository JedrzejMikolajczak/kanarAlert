import type { Departure } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  assignDepartureKeys,
  buildDepartureAccessibilityLabel,
  formatDelayMinutes,
  formatDepartureCountdown,
  formatTimeWarsaw,
  getDepartureDataSourceLabel,
  resolveDepartureDataSource,
  shouldPollDepartures,
  shouldUpdateNearbyCoords,
} from './departuresLogic';

function makeDeparture(overrides: Partial<Departure> = {}): Departure {
  return {
    line: '5',
    mode: 'tram',
    headsign: 'Górczyn PKM',
    scheduledAt: '2026-12-16T15:30:00+01:00',
    expectedAt: '2026-12-16T15:30:00+01:00',
    delayS: null,
    realtime: false,
    ...overrides,
  };
}

describe('formatDepartureCountdown', () => {
  it('zwraca „teraz” dla 0 min (w tym lekko po czasie) i nigdy „za -1 min”', () => {
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');

    expect(formatDepartureCountdown('2026-12-16T15:30:00+01:00', nowMs)).toEqual({
      kind: 'now',
      label: 'teraz',
      isRelative: true,
    });
    expect(formatDepartureCountdown('2026-12-16T15:30:45+01:00', nowMs)).toEqual({
      kind: 'now',
      label: 'teraz',
      isRelative: true,
    });
    expect(formatDepartureCountdown('2026-12-16T15:29:15+01:00', nowMs)).toEqual({
      kind: 'now',
      label: 'teraz',
      isRelative: true,
    });
    // Kurs sprzed ponad minuty znika z tablicy.
    expect(formatDepartureCountdown('2026-12-16T15:28:59+01:00', nowMs)).toEqual({
      kind: 'departed',
    });
  });

  it('zwraca „za 1 min” oraz „za 59 min” dla odjazdów poniżej godziny', () => {
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');

    expect(formatDepartureCountdown('2026-12-16T15:31:00+01:00', nowMs)).toEqual({
      kind: 'minutes',
      minutes: 1,
      label: 'za 1 min',
      isRelative: true,
    });

    expect(formatDepartureCountdown('2026-12-16T16:29:59+01:00', nowMs)).toEqual({
      kind: 'minutes',
      minutes: 59,
      label: 'za 59 min',
      isRelative: true,
    });
  });

  it('pokazuje godzinę w Europe/Warsaw dla >= 60 min oraz „jutro HH:MM” po północy', () => {
    const afternoonMs = Date.parse('2026-12-16T15:30:00+01:00');
    expect(formatDepartureCountdown('2026-12-16T16:30:00+01:00', afternoonMs)).toEqual({
      kind: 'time',
      label: '16:30',
      isRelative: false,
      isTomorrow: false,
    });

    // Po północy, ale za < 60 min: względny czas.
    const lateEveningMs = Date.parse('2026-12-16T23:50:00+01:00');
    expect(formatDepartureCountdown('2026-12-17T00:15:00+01:00', lateEveningMs)).toEqual({
      kind: 'minutes',
      minutes: 25,
      label: 'za 25 min',
      isRelative: true,
    });

    // Po północy i >= 60 min: oznaczenie jutrzejszego dnia.
    const eveningMs = Date.parse('2026-12-16T23:00:00+01:00');
    expect(formatDepartureCountdown('2026-12-17T00:15:00+01:00', eveningMs)).toEqual({
      kind: 'time',
      label: 'jutro 00:15',
      isRelative: false,
      isTomorrow: true,
    });

    // Rano następnego dnia.
    expect(formatDepartureCountdown('2026-12-17T05:20:00+01:00', eveningMs)).toEqual({
      kind: 'time',
      label: 'jutro 05:20',
      isRelative: false,
      isTomorrow: true,
    });
  });

  it('formatuje czas zawsze w strefie Europe/Warsaw (CET i CEST, w tym północ 00:xx)', () => {
    // Zima (CET = UTC+1)
    expect(formatTimeWarsaw('2026-12-16T14:30:00Z')).toBe('15:30');
    // Północ w Warszawie (23:05 UTC w zimie = 00:05 CET)
    expect(formatTimeWarsaw('2026-12-16T23:05:00Z')).toBe('00:05');
    // Lato (CEST = UTC+2)
    expect(formatTimeWarsaw('2026-07-16T14:30:00Z')).toBe('16:30');
  });
});

describe('resolveDepartureDataSource', () => {
  it('poprawnie wyznacza etykietę danych dla wszystkich 4 kombinacji (realtime, demoMode)', () => {
    expect(resolveDepartureDataSource(false, false)).toBe('schedule');
    expect(getDepartureDataSourceLabel(resolveDepartureDataSource(false, false))).toBe('rozkład');

    expect(resolveDepartureDataSource(false, true)).toBe('schedule');
    expect(getDepartureDataSourceLabel(resolveDepartureDataSource(false, true))).toBe('rozkład');

    expect(resolveDepartureDataSource(true, true)).toBe('demo');
    expect(getDepartureDataSourceLabel(resolveDepartureDataSource(true, true))).toBe('demo');

    expect(resolveDepartureDataSource(true, false)).toBe('live');
    expect(getDepartureDataSourceLabel(resolveDepartureDataSource(true, false))).toBe('na żywo');
  });
});

describe('formatDelayMinutes', () => {
  it('formatuje opóźnienie w minutach i pomija 0 oraz null', () => {
    expect(formatDelayMinutes(null)).toBeNull();
    expect(formatDelayMinutes(0)).toBeNull();
    expect(formatDelayMinutes(25)).toBeNull();
    expect(formatDelayMinutes(60)).toBe('+1 min');
    expect(formatDelayMinutes(240)).toBe('+4 min');
    expect(formatDelayMinutes(-120)).toBe('-2 min');
  });
});

describe('assignDepartureKeys', () => {
  it('tworzy unikalne klucze dla identycznej linii, kierunku i godziny', () => {
    const dupA = makeDeparture();
    const dupB = makeDeparture();
    const other = makeDeparture({ line: '12', headsign: 'Os. Sobieskiego' });

    const keyed = assignDepartureKeys([dupA, dupB, other]);
    const uniqueKeys = new Set(keyed.map((item) => item.key));
    expect(uniqueKeys.size).toBe(3);
  });
});

describe('shouldPollDepartures', () => {
  it('włącza polling wyłącznie gdy wybrano przystanek, zakładka jest widoczna i aplikacja aktywna', () => {
    expect(
      shouldPollDepartures({ hasSelectedStop: true, isScreenFocused: true, isAppActive: true }),
    ).toBe(true);

    expect(
      shouldPollDepartures({ hasSelectedStop: false, isScreenFocused: true, isAppActive: true }),
    ).toBe(false);
    expect(
      shouldPollDepartures({ hasSelectedStop: true, isScreenFocused: false, isAppActive: true }),
    ).toBe(false);
    expect(
      shouldPollDepartures({ hasSelectedStop: true, isScreenFocused: true, isAppActive: false }),
    ).toBe(false);
    expect(
      shouldPollDepartures({ hasSelectedStop: false, isScreenFocused: false, isAppActive: false }),
    ).toBe(false);
  });
});

describe('shouldUpdateNearbyCoords', () => {
  it('ignoruje drobny szum GPS (< 50 m) i reaguje na realne przemieszczenie (>= 50 m)', () => {
    const kaponiera = { lat: 52.4079, lon: 16.9122 };
    const tinyJitter = { lat: 52.40795, lon: 16.91225 }; // ok. 6 m
    const furtherAway = { lat: 52.4088, lon: 16.9122 }; // ok. 100 m

    expect(shouldUpdateNearbyCoords(null, kaponiera)).toBe(true);
    expect(shouldUpdateNearbyCoords(kaponiera, tinyJitter)).toBe(false);
    expect(shouldUpdateNearbyCoords(kaponiera, furtherAway)).toBe(true);
    expect(shouldUpdateNearbyCoords(kaponiera, null)).toBe(true);
    expect(shouldUpdateNearbyCoords(null, null)).toBe(false);
  });
});

describe('buildDepartureAccessibilityLabel', () => {
  it('buduje jedno czytelne zdanie po polsku dla VoiceOver', () => {
    const dep = makeDeparture({
      scheduledAt: '2026-12-16T15:29:00+01:00',
      expectedAt: '2026-12-16T15:33:00+01:00',
      delayS: 240,
      realtime: true,
    });

    const label = buildDepartureAccessibilityLabel({
      departure: dep,
      countdown: { kind: 'minutes', minutes: 3, label: 'za 3 min', isRelative: true },
      expectedTimeHHMM: '15:33',
      scheduledTimeHHMM: '15:29',
      delayLabel: '+4 min',
      source: 'demo',
    });

    expect(label).toBe(
      'Tramwaj linia 5, kierunek Górczyn PKM, odjazd za 3 min, godzina 15:33, rozkład 15:29, opóźnienie +4 min, dane demo.',
    );
  });
});
