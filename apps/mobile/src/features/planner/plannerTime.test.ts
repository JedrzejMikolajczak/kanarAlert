import type { Journey } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  buildWarsawIso,
  formatWarsawDateShort,
  formatWarsawTimeHHMM,
  getFirstRideDepartAt,
  getWarsawDayDiff,
  getWarsawParts,
  isDepartureTimePassed,
  isJourneyDeparted,
  resolveCustomDeparture,
  warsawTimeToPickerDate,
} from './plannerTime';

describe('plannerTime (Europe/Warsaw)', () => {
  const demoNowMs = Date.parse('2026-12-16T15:30:00+01:00');

  it('wyciąga składniki daty i godziny w strefie Europe/Warsaw', () => {
    const parts = getWarsawParts(demoNowMs);
    expect(parts).toEqual({
      year: 2026,
      month: 12,
      day: 16,
      hour: 15,
      minute: 30,
      second: 0,
    });
    expect(formatWarsawTimeHHMM('2026-12-16T14:30:00Z')).toBe('15:30');
    expect(formatWarsawDateShort('2026-12-16T23:30:00Z')).toBe('17.12');
  });

  it('wybiera dzisiaj dla godziny późniejszej lub równej bieżącej z appClock', () => {
    const later = resolveCustomDeparture(demoNowMs, 16, 15);
    expect(later.day).toBe('today');
    expect(later.dayLabel).toBe('Dzisiaj');
    expect(later.dateLabel).toBe('16.12');
    expect(later.timeLabel).toBe('16:15');
    expect(later.iso).toBe('2026-12-16T16:15:00+01:00');

    const exact = resolveCustomDeparture(demoNowMs, 15, 30);
    expect(exact.day).toBe('today');
    expect(exact.iso).toBe('2026-12-16T15:30:00+01:00');
  });

  it('przesuwa na jutro, gdy wybrana godzina dzisiaj już minęła', () => {
    const morning = resolveCustomDeparture(demoNowMs, 8, 5);
    expect(morning.day).toBe('tomorrow');
    expect(morning.dayLabel).toBe('Jutro');
    expect(morning.dateLabel).toBe('17.12');
    expect(morning.timeLabel).toBe('08:05');
    expect(morning.iso).toBe('2026-12-17T08:05:00+01:00');

    const minuteAgo = resolveCustomDeparture(demoNowMs, 15, 29);
    expect(minuteAgo.day).toBe('tomorrow');
    expect(minuteAgo.iso).toBe('2026-12-17T15:29:00+01:00');
  });

  it('obsługuje zmianę czasu (czas letni +02:00 i zimowy +01:00)', () => {
    expect(buildWarsawIso(2026, 7, 15, 12, 0)).toBe('2026-07-15T12:00:00+02:00');
    expect(buildWarsawIso(2026, 12, 16, 12, 0)).toBe('2026-12-16T12:00:00+01:00');
  });

  it('wykrywa przyjazd po północy (różnica dni w Europe/Warsaw)', () => {
    expect(getWarsawDayDiff('2026-12-16T15:30:00+01:00', '2026-12-16T16:00:00+01:00')).toBe(0);
    expect(getWarsawDayDiff('2026-12-16T23:50:00+01:00', '2026-12-17T00:15:00+01:00')).toBe(1);
    // 22:50Z w grudniu to 23:50 CET, a 23:15Z to już 00:15 CET następnego dnia
    expect(getWarsawDayDiff('2026-12-16T22:50:00Z', '2026-12-16T23:15:00Z')).toBe(1);
  });

  it('tworzy obiekt Date dla pickera z lokalną godziną odpowiadającą Warsaw HH:MM', () => {
    const pickerDate = warsawTimeToPickerDate(demoNowMs, 17, 45);
    expect(pickerDate.getHours()).toBe(17);
    expect(pickerDate.getMinutes()).toBe(45);
  });

  it('wykrywa minięcie godziny odjazdu dokładnie na granicy minuty (także przy niezerowych sekundach)', () => {
    const departAt = '2026-12-16T15:39:00+01:00';
    expect(isDepartureTimePassed(departAt, Date.parse('2026-12-16T15:38:59+01:00'))).toBe(false);
    expect(isDepartureTimePassed(departAt, Date.parse('2026-12-16T15:39:00+01:00'))).toBe(false);
    expect(isDepartureTimePassed(departAt, Date.parse('2026-12-16T15:39:59+01:00'))).toBe(false);
    expect(isDepartureTimePassed(departAt, Date.parse('2026-12-16T15:40:00+01:00'))).toBe(true);

    const departWithSeconds = '2026-12-16T15:39:30+01:00';
    expect(isDepartureTimePassed(departWithSeconds, Date.parse('2026-12-16T15:39:59+01:00'))).toBe(
      false,
    );
    expect(isDepartureTimePassed(departWithSeconds, Date.parse('2026-12-16T15:40:00+01:00'))).toBe(
      true,
    );
  });

  it('poprawnie rozpoznaje „Odjechało” przy przejściu przez północ', () => {
    const beforeMidnight = '2026-12-16T23:59:00+01:00';
    expect(isDepartureTimePassed(beforeMidnight, Date.parse('2026-12-16T23:59:59+01:00'))).toBe(
      false,
    );
    expect(isDepartureTimePassed(beforeMidnight, Date.parse('2026-12-17T00:00:00+01:00'))).toBe(
      true,
    );

    const afterMidnight = '2026-12-17T00:02:00+01:00';
    expect(isDepartureTimePassed(afterMidnight, Date.parse('2026-12-16T23:58:00+01:00'))).toBe(
      false,
    );
    expect(isDepartureTimePassed(afterMidnight, Date.parse('2026-12-17T00:02:59+01:00'))).toBe(
      false,
    );
    expect(isDepartureTimePassed(afterMidnight, Date.parse('2026-12-17T00:03:00+01:00'))).toBe(
      true,
    );

    expect(isDepartureTimePassed('niepoprawna-data', demoNowMs)).toBe(false);
  });

  it('liczy „Odjechało” od pierwszego odcinka przejazdu, a nie od wcześniejszego wyjścia pieszo', () => {
    const walkThenRide: Pick<Journey, 'legs'> = {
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
            tripId: 'test-16',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 2,
          },
          stops: [],
          path: [],
        },
      ],
    };

    expect(getFirstRideDepartAt(walkThenRide)).toBe('2026-12-16T15:39:00+01:00');
    // Między wyjściem pieszo (15:33) a odjazdem tramwaju (15:39): tramwaj jeszcze nie odjechał
    expect(isJourneyDeparted(walkThenRide, Date.parse('2026-12-16T15:35:00+01:00'))).toBe(false);
    expect(isJourneyDeparted(walkThenRide, Date.parse('2026-12-16T15:38:00+01:00'))).toBe(false);
    expect(isJourneyDeparted(walkThenRide, Date.parse('2026-12-16T15:39:59+01:00'))).toBe(false);
    // Dopiero po minięciu minuty odjazdu pierwszego przejazdu (15:40): Odjechało
    expect(isJourneyDeparted(walkThenRide, Date.parse('2026-12-16T15:40:00+01:00'))).toBe(true);
  });

  it('nigdy nie oznacza trasy wyłącznie pieszej ani trasy bez przejazdu jako „Odjechało”', () => {
    const walkOnly: Pick<Journey, 'legs'> = {
      legs: [
        {
          kind: 'walk',
          from: 'Moja lokalizacja',
          to: 'Bałtyk',
          departAt: '2026-12-16T15:30:00+01:00',
          arriveAt: '2026-12-16T15:36:00+01:00',
          distanceM: 420,
          path: [],
        },
      ],
    };

    expect(getFirstRideDepartAt(walkOnly)).toBeNull();
    expect(isJourneyDeparted(walkOnly, Date.parse('2026-12-16T15:31:00+01:00'))).toBe(false);
    expect(isJourneyDeparted(walkOnly, Date.parse('2026-12-16T16:30:00+01:00'))).toBe(false);
    expect(isJourneyDeparted({ legs: [] }, Date.parse('2026-12-16T16:30:00+01:00'))).toBe(false);
  });
});
