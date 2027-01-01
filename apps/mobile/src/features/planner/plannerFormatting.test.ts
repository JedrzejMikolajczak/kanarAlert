import type { Journey } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { getLineMapColors } from './lineStyle';
import {
  formatDistance,
  formatDuration,
  formatJourneyAccessibilityLabel,
  formatStopsCount,
  formatTransfers,
  isWalkOnlyJourney,
} from './plannerFormatting';

const DIRECT_JOURNEY: Journey = {
  id: 'j-direct',
  departAt: '2026-12-16T15:39:00+01:00',
  arriveAt: '2026-12-16T16:00:00+01:00',
  durationS: 21 * 60,
  transfers: 0,
  walkM: 120,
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
      scheduledDepartAt: '2026-12-16T15:39:00+01:00',
      scheduledArriveAt: '2026-12-16T16:00:00+01:00',
      delayS: null,
      realtime: false,
      ref: {
        tripId: 'test-16',
        serviceDate: '2026-12-16',
        fromStopSequence: 1,
        toStopSequence: 2,
      },
      stops: [
        {
          name: 'Politechnika',
          at: '2026-12-16T15:39:00+01:00',
          scheduledAt: '2026-12-16T15:39:00+01:00',
        },
        {
          name: 'Os. Sobieskiego',
          at: '2026-12-16T16:00:00+01:00',
          scheduledAt: '2026-12-16T16:00:00+01:00',
        },
      ],
      path: [
        { lat: 52.4036, lon: 16.9494 },
        { lat: 52.4638, lon: 16.9142 },
      ],
    },
  ],
  alerts: [],
};

const TRANSFER_JOURNEY: Journey = {
  id: 'j-transfer',
  departAt: '2026-12-16T23:50:00+01:00',
  arriveAt: '2026-12-17T00:30:00+01:00',
  durationS: 40 * 60,
  transfers: 1,
  walkM: 180,
  legs: [
    {
      kind: 'ride',
      line: '13',
      mode: 'tram',
      headsign: 'Junikowo',
      color: '#FFFFFF',
      from: 'Politechnika',
      to: 'Bałtyk',
      departAt: '2026-12-16T23:50:00+01:00',
      arriveAt: '2026-12-17T00:03:00+01:00',
      scheduledDepartAt: '2026-12-16T23:50:00+01:00',
      scheduledArriveAt: '2026-12-17T00:03:00+01:00',
      delayS: null,
      realtime: false,
      ref: {
        tripId: 'test-13',
        serviceDate: '2026-12-16',
        fromStopSequence: 1,
        toStopSequence: 5,
      },
      stops: [],
      path: [],
    },
    {
      kind: 'ride',
      line: '159',
      mode: 'bus',
      headsign: 'Port Lotniczy Ławica',
      color: '#0F766E',
      from: 'Bałtyk',
      to: 'Port Lotniczy Ławica',
      departAt: '2026-12-17T00:09:00+01:00',
      arriveAt: '2026-12-17T00:30:00+01:00',
      scheduledDepartAt: '2026-12-17T00:09:00+01:00',
      scheduledArriveAt: '2026-12-17T00:30:00+01:00',
      delayS: null,
      realtime: false,
      ref: {
        tripId: 'test-159',
        serviceDate: '2026-12-16',
        fromStopSequence: 1,
        toStopSequence: 8,
      },
      stops: [],
      path: [],
    },
  ],
  alerts: [],
};

const WALK_ONLY_JOURNEY: Journey = {
  id: 'j-walk',
  departAt: '2026-12-16T15:30:00+01:00',
  arriveAt: '2026-12-16T15:36:00+01:00',
  durationS: 6 * 60,
  transfers: 0,
  walkM: 420,
  legs: [
    {
      kind: 'walk',
      from: 'Politechnika',
      to: 'Rondo Śródka',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:36:00+01:00',
      distanceM: 420,
      path: [
        { lat: 52.4036, lon: 16.9494 },
        { lat: 52.4092, lon: 16.9571 },
      ],
    },
  ],
  alerts: [],
};

describe('plannerFormatting', () => {
  it('poprawnie odmienia liczbę przesiadek po polsku', () => {
    expect(formatTransfers(0)).toBe('Bezpośrednio');
    expect(formatTransfers(0, true)).toBe('Pieszo');
    expect(formatTransfers(1)).toBe('1 przesiadka');
    expect(formatTransfers(2)).toBe('2 przesiadki');
    expect(formatTransfers(3)).toBe('3 przesiadki');
    expect(formatTransfers(4)).toBe('4 przesiadki');
    expect(formatTransfers(5)).toBe('5 przesiadek');
    expect(formatTransfers(12)).toBe('12 przesiadek');
    expect(formatTransfers(22)).toBe('22 przesiadki');
  });

  it('formatuje czas, dystans i liczbę przystanków', () => {
    expect(formatDuration(20)).toBe('< 1 min');
    expect(formatDuration(21 * 60)).toBe('21 min');
    expect(formatDuration(65 * 60)).toBe('1 godz. 5 min');
    expect(formatDuration(120 * 60)).toBe('2 godz.');

    expect(formatDistance(120)).toBe('120 m');
    expect(formatDistance(1250)).toBe('1,3 km');

    expect(formatStopsCount(1)).toBe('1 przystanek');
    expect(formatStopsCount(3)).toBe('3 przystanki');
    expect(formatStopsCount(5)).toBe('5 przystanków');
  });

  it('rozpoznaje trasę wyłącznie pieszą', () => {
    expect(isWalkOnlyJourney(WALK_ONLY_JOURNEY)).toBe(true);
    expect(isWalkOnlyJourney(DIRECT_JOURNEY)).toBe(false);
  });

  it('buduje jedno zdanie dla czytnika ekranu (VoiceOver)', () => {
    expect(formatJourneyAccessibilityLabel(DIRECT_JOURNEY)).toBe(
      'Połączenie: odjazd 15:39, przyjazd 16:00, czas przejazdu 21 minut, bezpośrednio, linia 16, dojście 120 metrów.',
    );

    expect(formatJourneyAccessibilityLabel(TRANSFER_JOURNEY)).toBe(
      'Połączenie: odjazd 23:50, przyjazd 00:30 następnego dnia, czas przejazdu 40 minut, 1 przesiadka, linie 13, 159, dojście 180 metrów.',
    );

    expect(formatJourneyAccessibilityLabel(WALK_ONLY_JOURNEY)).toBe(
      'Trasa piesza: wyjście 15:30, przyjście 15:36, czas 6 minut, dystans 420 metrów.',
    );

    expect(formatJourneyAccessibilityLabel(DIRECT_JOURNEY, { departed: true })).toBe(
      'Odjechało. Połączenie: odjazd 15:39, przyjazd 16:00, czas przejazdu 21 minut, bezpośrednio, linia 16, dojście 120 metrów.',
    );

    // Trasa wyłącznie piesza nigdy nie dostaje przedrostka „Odjechało.”
    expect(formatJourneyAccessibilityLabel(WALK_ONLY_JOURNEY, { departed: true })).toBe(
      'Trasa piesza: wyjście 15:30, przyjście 15:36, czas 6 minut, dystans 420 metrów.',
    );
    // Z trybem na żywo, opóźnieniem i utrudnieniem etykieta zawiera pełny kontekst głosowy
    const delayedJourney: Journey = {
      ...DIRECT_JOURNEY,
      departAt: '2026-12-16T15:42:00+01:00',
      arriveAt: '2026-12-16T16:03:00+01:00',
      legs: [
        {
          ...(DIRECT_JOURNEY.legs[0] as Extract<Journey['legs'][number], { kind: 'ride' }>),
          departAt: '2026-12-16T15:42:00+01:00',
          arriveAt: '2026-12-16T16:03:00+01:00',
          delayS: 180,
          realtime: true,
        },
      ],
      alerts: [
        {
          incidentId: 'inc-1',
          category: 'breakdown',
          line: '16',
          stopName: 'Politechnika',
          legIndex: 0,
          confirmed: true,
          expiresAt: '2026-12-16T16:20:00+01:00',
        },
      ],
    };
    const spokenLive = formatJourneyAccessibilityLabel(delayedJourney, { demoMode: true });
    expect(spokenLive).toContain('+3 min');
    expect(spokenLive).toContain('dane demo');
    expect(spokenLive).toContain('Awaria na 16, Politechnika');
  });

  it('zapewnia kontrast dla białych linii (#FFFFFF) na mapie', () => {
    const whiteMap = getLineMapColors('#FFFFFF');
    expect(whiteMap.strokeColor).toBe('#FFFFFF');
    expect(whiteMap.casingColor).not.toBeNull();

    expect(getLineMapColors('#1D4ED8').casingColor).toBeNull();
  });
});
