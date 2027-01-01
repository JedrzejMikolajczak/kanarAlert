import type { Journey, Leg, RideLeg } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  buildTimeChangeReminder,
  computeJourneyCountdown,
  computeJourneyDepartureTiming,
  hasSignificantTimingChange,
  isOwnReminderIdentifier,
  planJourneyReminders,
} from './planner';
import { REMINDER_ID_PREFIX } from './types';

function makeRideLeg(overrides: Partial<RideLeg> = {}): RideLeg {
  const departAt = overrides.departAt ?? '2026-12-16T15:42:00+01:00';
  const scheduledDepartAt = overrides.scheduledDepartAt ?? departAt;
  const arriveAt = overrides.arriveAt ?? '2026-12-16T16:02:00+01:00';
  const scheduledArriveAt = overrides.scheduledArriveAt ?? arriveAt;

  return {
    kind: 'ride',
    line: '13',
    mode: 'tram',
    headsign: 'Junikowo',
    color: '#0284C7',
    from: 'Politechnika',
    to: 'Bałtyk',
    departAt,
    arriveAt,
    scheduledDepartAt,
    scheduledArriveAt,
    delayS: 0,
    realtime: true,
    ref: {
      tripId: 'trip-13-1542',
      serviceDate: '2026-12-16',
      fromStopSequence: 1,
      toStopSequence: 6,
    },
    stops: [
      { name: 'Politechnika', at: departAt, scheduledAt: scheduledDepartAt },
      { name: 'Bałtyk', at: arriveAt, scheduledAt: scheduledArriveAt },
    ],
    path: [
      { lat: 52.4036, lon: 16.9494 },
      { lat: 52.4079, lon: 16.9125 },
    ],
    ...overrides,
  };
}

function makeWalkLeg(departAt: string, arriveAt: string, distanceM = 200): Leg {
  return {
    kind: 'walk',
    from: 'Moja lokalizacja',
    to: 'Politechnika',
    departAt,
    arriveAt,
    distanceM,
    path: [
      { lat: 52.403, lon: 16.951 },
      { lat: 52.4036, lon: 16.9494 },
    ],
  };
}

function makeJourney(legs: Leg[], overrides: Partial<Journey> = {}): Journey {
  const first = legs[0]!;
  const last = legs[legs.length - 1]!;
  return {
    id: 'journey-test',
    departAt: first.departAt,
    arriveAt: last.arriveAt,
    durationS: Math.max(
      0,
      Math.round((Date.parse(last.arriveAt) - Date.parse(first.departAt)) / 1000),
    ),
    transfers: Math.max(0, legs.filter((leg) => leg.kind === 'ride').length - 1),
    walkM: legs.filter((leg) => leg.kind === 'walk').reduce((sum, leg) => sum + leg.distanceM, 0),
    legs,
    alerts: [],
    ...overrides,
  };
}

describe('reminders/planner — czysta logika przypomnień i odliczania', () => {
  it('zwraca pełny zestaw 4 przypomnień z dojściem z połączenia i zapasem 2 min', () => {
    // 3 min dojścia + 2 min zapasu = wyjście 15:37, odjazd 13 o 15:42 z Politechnika
    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00', 220),
      makeRideLeg({
        departAt: '2026-12-16T15:42:00+01:00',
        scheduledDepartAt: '2026-12-16T15:38:00+01:00',
        delayS: 240,
        realtime: true,
      }),
    ]);

    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const reminders = planJourneyReminders({
      journey,
      nowMs,
      externalWalkDurationS: 600, // dojście z połączenia ma pierwszeństwo nad zewnętrznym
      dataUpdatedAtMs: nowMs,
      demoMode: false,
    });

    expect(reminders.map((r) => r.kind)).toEqual([
      'start',
      'before_leave',
      'leave_now',
      'before_departure',
    ]);

    const [start, beforeLeave, leaveNow, beforeDeparture] = reminders;
    expect(start?.title).toBe('Wyjdź o 15:37 · 13 o 15:42, Politechnika');
    expect(start?.body).toContain('+4 min');
    expect(start?.body).toContain('dane na żywo z 15:30');
    expect(start?.immediate).toBe(true);
    expect(start?.silent).toBe(true);
    expect(start?.delaySeconds).toBe(0);

    expect(beforeLeave?.triggerAtMs).toBe(Date.parse('2026-12-16T15:32:00+01:00'));
    expect(beforeLeave?.delaySeconds).toBe(120);
    expect(beforeLeave?.title).toBe('Wyjdź za 5 min (15:37)');
    expect(beforeLeave?.body).toContain('15:42');
    expect(beforeLeave?.body).toContain('+4 min');
    expect(beforeLeave?.body).toContain('15:30');

    expect(leaveNow?.triggerAtMs).toBe(Date.parse('2026-12-16T15:37:00+01:00'));
    expect(leaveNow?.delaySeconds).toBe(420);
    expect(leaveNow?.title).toBe('Wyjdź teraz (15:37)');

    expect(beforeDeparture?.triggerAtMs).toBe(Date.parse('2026-12-16T15:40:00+01:00'));
    expect(beforeDeparture?.delaySeconds).toBe(600);
    expect(beforeDeparture?.title).toBe('Linia 13 za 2 min (15:42)');

    for (const r of reminders) {
      expect(isOwnReminderIdentifier(r.identifier)).toBe(true);
      expect(r.identifier.startsWith(REMINDER_ID_PREFIX)).toBe(true);
    }
  });

  it('uwzględnia podany z zewnątrz czas dojścia, gdy połączenie zaczyna się na przystanku (ignoruje pieszą przesiadkę w środku)', () => {
    const journey = makeJourney([
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00', arriveAt: '2026-12-16T15:50:00+01:00' }),
      makeWalkLeg('2026-12-16T15:50:00+01:00', '2026-12-16T15:54:00+01:00', 250),
      makeRideLeg({
        line: '159',
        from: 'Bałtyk',
        to: 'Port Lotniczy Ławica',
        departAt: '2026-12-16T15:56:00+01:00',
        arriveAt: '2026-12-16T16:17:00+01:00',
      }),
    ]);

    const nowMs = Date.parse('2026-12-16T15:25:00+01:00');
    const timing = computeJourneyDepartureTiming({
      journey,
      nowMs,
      externalWalkDurationS: 300, // 5 min dojścia na pierwszy przystanek
    });

    expect(timing).not.toBeNull();
    expect(timing?.walkSource).toBe('external');
    expect(timing?.walkDurationS).toBe(300);
    // 15:42 - 5 min dojścia - 2 min zapasu = 15:35
    expect(timing?.leaveAtHHMM).toBe('15:35');
  });

  it('przy braku dojścia łączy chwilę wyjścia i 2 min przed odjazdem w jedno przypomnienie', () => {
    const journey = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');

    const reminders = planJourneyReminders({ journey, nowMs });

    // leaveAt = 15:40, before_leave = 15:35, leave_now = 15:40, before_departure = 15:40 -> scalone!
    expect(reminders.map((r) => r.kind)).toEqual(['start', 'before_leave', 'leave_now']);
    expect(reminders[0]?.title).toBe('Wyjdź o 15:40 · 13 o 15:42, Politechnika');
    expect(reminders[1]?.triggerAtMs).toBe(Date.parse('2026-12-16T15:35:00+01:00'));
    expect(reminders[2]?.triggerAtMs).toBe(Date.parse('2026-12-16T15:40:00+01:00'));
    expect(reminders[2]?.mergedKinds).toEqual(['leave_now', 'before_departure']);
    expect(reminders[2]?.title).toContain('Wyjdź teraz');
    expect(reminders[2]?.title).toContain('za 2 min');
    expect(reminders[2]?.title).toContain('15:42');
  });

  it('przy starcie po czasie wyjścia pomija minione przypomnienia i od razu podaje „Wyjdź teraz”', () => {
    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    // leaveAt = 15:37, start = 15:38 -> before_leave (15:32) i leave_now (15:37) minęły, zostaje before_departure (15:40)
    const nowMs = Date.parse('2026-12-16T15:38:00+01:00');
    const reminders = planJourneyReminders({ journey, nowMs });

    expect(reminders.map((r) => r.kind)).toEqual(['start', 'before_departure']);
    expect(reminders[0]?.title).toBe('Wyjdź teraz · 13 o 15:42, Politechnika');
    expect(reminders[1]?.triggerAtMs).toBe(Date.parse('2026-12-16T15:40:00+01:00'));
    expect(reminders[1]?.delaySeconds).toBe(120);
  });

  it('dla odjazdu za 1 min zwraca wyłącznie natychmiastowe przypomnienie i żadnego w przeszłości', () => {
    const journey = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);
    const nowMs = Date.parse('2026-12-16T15:41:00+01:00');

    const reminders = planJourneyReminders({ journey, nowMs });
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.kind).toBe('start');
    expect(reminders[0]?.immediate).toBe(true);
    expect(reminders[0]?.title).toBe('Wyjdź teraz · 13 o 15:42, Politechnika');

    const countdown = computeJourneyCountdown({ journey, nowMs });
    expect(countdown.phase).toBe('before_departure');
    expect(countdown.primaryLabel).toBe('13 za 1 min');
  });

  it('scala przypomnienie przypadające <= 90 s po starcie, aby nie dublować powiadomień', () => {
    // leaveAt = 15:37, before_leave = 15:32; start o 15:31:00 -> before_leave za 60 s -> scalone ze start
    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    const nowMs = Date.parse('2026-12-16T15:31:00+01:00');
    const reminders = planJourneyReminders({ journey, nowMs });

    expect(reminders.map((r) => r.kind)).toEqual(['start', 'leave_now', 'before_departure']);
    expect(reminders[0]?.mergedKinds).toEqual(['start', 'before_leave']);
  });

  it('uczciwie rozróżnia dane z samego rozkładu, dane demo i dane na żywo (rozkład nie udaje na żywo)', () => {
    const scheduledJourney = makeJourney([
      makeRideLeg({
        departAt: '2026-12-16T15:50:00+01:00',
        scheduledDepartAt: '2026-12-16T15:50:00+01:00',
        delayS: null,
        realtime: false,
      }),
    ]);

    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const scheduledReminders = planJourneyReminders({
      journey: scheduledJourney,
      nowMs,
      demoMode: false,
    });
    expect(scheduledReminders[0]?.body).toContain('wg rozkładu (brak danych na żywo)');
    expect(scheduledReminders[0]?.body).toContain('15:30');
    expect(scheduledReminders[0]?.body).not.toContain('dane na żywo');
    expect(scheduledReminders[0]?.body).not.toContain('O czasie');

    const demoJourney = makeJourney([
      makeRideLeg({
        departAt: '2026-12-16T15:54:00+01:00',
        scheduledDepartAt: '2026-12-16T15:50:00+01:00',
        delayS: 240,
        realtime: true,
      }),
    ]);
    const demoReminders = planJourneyReminders({
      journey: demoJourney,
      nowMs,
      demoMode: true,
    });
    expect(demoReminders[0]?.body).toContain('Opóźnienie +4 min');
    expect(demoReminders[0]?.body).toContain('dane demo z 15:30');
    expect(demoReminders[0]?.body).not.toContain('dane na żywo');
  });

  it('poprawnie obsługuje przejście przez północ (23:50 -> 00:05) dla przypomnień i odliczania', () => {
    const journey = makeJourney([
      makeWalkLeg('2026-12-17T00:02:00+01:00', '2026-12-17T00:05:00+01:00'),
      makeRideLeg({
        line: '201',
        departAt: '2026-12-17T00:05:00+01:00',
        arriveAt: '2026-12-17T00:22:00+01:00',
        scheduledDepartAt: '2026-12-17T00:05:00+01:00',
        scheduledArriveAt: '2026-12-17T00:22:00+01:00',
      }),
    ]);

    const nowMs = Date.parse('2026-12-16T23:50:00+01:00');
    const reminders = planJourneyReminders({ journey, nowMs });

    // leaveAt = 00:00, before_leave = 23:55, before_departure = 00:03
    expect(reminders.map((r) => r.kind)).toEqual([
      'start',
      'before_leave',
      'leave_now',
      'before_departure',
    ]);
    expect(reminders[0]?.title).toBe('Wyjdź o 00:00 · 201 o 00:05, Politechnika');
    expect(reminders[1]?.title).toBe('Wyjdź za 5 min (00:00)');
    expect(reminders[1]?.delaySeconds).toBe(300);
    expect(reminders[2]?.title).toBe('Wyjdź teraz (00:00)');
    expect(reminders[2]?.delaySeconds).toBe(600);
    expect(reminders[3]?.title).toBe('Linia 201 za 2 min (00:05)');
    expect(reminders[3]?.delaySeconds).toBe(780);

    const countdown = computeJourneyCountdown({ journey, nowMs });
    expect(countdown.phase).toBe('before_leave');
    expect(countdown.primaryLabel).toBe('Wyjdź za 10 min');
    expect(countdown.leaveIsNextDay).toBe(true);
    expect(countdown.departIsNextDay).toBe(true);
  });

  it('liczy minuty z wyświetlanych godzin HH:MM jak w plannerTime.ts (15:35:45 -> 15:37 to 2 min)', () => {
    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    const at153545 = computeJourneyCountdown({
      journey,
      nowMs: Date.parse('2026-12-16T15:35:45+01:00'),
    });
    expect(at153545.phase).toBe('before_leave');
    expect(at153545.minutesToLeave).toBe(2);
    expect(at153545.primaryLabel).toBe('Wyjdź za 2 min');

    const at153700 = computeJourneyCountdown({
      journey,
      nowMs: Date.parse('2026-12-16T15:37:00+01:00'),
    });
    expect(at153700.phase).toBe('leave_now');
    expect(at153700.primaryLabel).toBe('Wyjdź teraz');

    const at153800 = computeJourneyCountdown({
      journey,
      nowMs: Date.parse('2026-12-16T15:38:00+01:00'),
    });
    expect(at153800.phase).toBe('before_departure');
    expect(at153800.primaryLabel).toBe('13 za 4 min');

    // W minucie odjazdu 15:42:59 pojazd jeszcze nie odjechał (spójnie z plannerTime.ts)
    const at154259 = computeJourneyCountdown({
      journey,
      nowMs: Date.parse('2026-12-16T15:42:59+01:00'),
    });
    expect(at154259.phase).toBe('before_departure');
    expect(at154259.primaryLabel).toBe('13 teraz');

    // O 15:43:00 pojazd już odjechał -> brak przypomnień
    const at154300 = Date.parse('2026-12-16T15:43:00+01:00');
    expect(computeJourneyCountdown({ journey, nowMs: at154300 }).phase).toBe('departed');
    expect(planJourneyReminders({ journey, nowMs: at154300 })).toEqual([]);
  });

  it('dla kursu odwołanego zwraca pojedyncze natychmiastowe przypomnienie bez fałszywego „O czasie”', () => {
    const journey = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');

    const reminders = planJourneyReminders({
      journey,
      nowMs,
      firstRideCanceled: true,
    });

    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.kind).toBe('canceled');
    expect(reminders[0]?.immediate).toBe(true);
    expect(reminders[0]?.title).toBe('Kurs 13 odwołany (15:42)');
    expect(reminders[0]?.body).toContain('Politechnika');
    expect(reminders[0]?.body).toContain('dane na żywo z 15:30');
    expect(reminders[0]?.body).not.toContain('O czasie');

    const countdown = computeJourneyCountdown({ journey, nowMs, firstRideCanceled: true });
    expect(countdown.phase).toBe('canceled');
    expect(countdown.primaryLabel).toBe('Kurs 13 odwołany');
  });

  it('dla trasy wyłącznie pieszej nie tworzy przypomnień i zwraca fazę walk_only', () => {
    const walkOnly = makeJourney([
      makeWalkLeg('2026-12-16T15:30:00+01:00', '2026-12-16T15:38:00+01:00', 550),
    ]);
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');

    expect(planJourneyReminders({ journey: walkOnly, nowMs })).toEqual([]);
    expect(computeJourneyCountdown({ journey: walkOnly, nowMs }).phase).toBe('walk_only');
  });

  it('buduje powiadomienie o zmianie godziny: opóźnienie, nadrobienie oraz natychmiastowe „Wyjdź teraz”', () => {
    const nowMs = Date.parse('2026-12-16T15:37:00+01:00');
    const prevJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:43:00+01:00', '2026-12-16T15:46:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:46:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 240,
      }),
    ]);
    const earlierJourney = makeJourney([
      makeWalkLeg('2026-12-16T15:38:00+01:00', '2026-12-16T15:41:00+01:00'),
      makeRideLeg({
        departAt: '2026-12-16T15:41:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: -60,
      }),
    ]);

    const prevTiming = computeJourneyDepartureTiming({ journey: prevJourney, nowMs })!;
    const nextTiming = computeJourneyDepartureTiming({ journey: earlierJourney, nowMs })!;

    expect(hasSignificantTimingChange(prevTiming, nextTiming)).toBe(true);

    // Nowa chwila wyjścia to 15:36, a teraz jest 15:37 -> natychmiastowe „Wyjdź teraz”
    const change = buildTimeChangeReminder({
      previousTiming: prevTiming,
      nextTiming,
      nowMs,
    });
    expect(change.kind).toBe('time_change');
    expect(change.title).toBe('Wyjdź teraz · 13 o 15:41, Politechnika');
    expect(change.body).toContain('Wcześniejszy odjazd');
    expect(change.body).toContain('-1 min');
  });

  it('pokazuje przekazaną z zewnątrz godzinę aktualności danych niezależnie od nowMs', () => {
    const journey = makeJourney([
      makeRideLeg({
        departAt: '2026-12-16T15:46:00+01:00',
        scheduledDepartAt: '2026-12-16T15:42:00+01:00',
        delayS: 240,
        realtime: true,
      }),
    ]);

    const reminders = planJourneyReminders({
      journey,
      nowMs: Date.parse('2026-12-16T15:35:00+01:00'),
      dataUpdatedAtMs: Date.parse('2026-12-16T15:31:00+01:00'),
      demoMode: false,
    });

    expect(reminders[0]?.body).toContain('dane na żywo z 15:31');
    expect(reminders[0]?.body).not.toContain('15:35');
  });

  it('łączy leave_now i before_departure dla 1 min dojścia (60 s odstępu), ale rozdziela dla 2 min dojścia (120 s)', () => {
    const journey = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);
    const nowMs = Date.parse('2026-12-16T15:25:00+01:00');

    const oneMinWalk = planJourneyReminders({ journey, nowMs, externalWalkDurationS: 60 });
    expect(oneMinWalk.map((r) => r.kind)).toEqual(['start', 'before_leave', 'leave_now']);
    expect(oneMinWalk[2]?.mergedKinds).toEqual(['leave_now', 'before_departure']);

    const twoMinWalk = planJourneyReminders({ journey, nowMs, externalWalkDurationS: 120 });
    expect(twoMinWalk.map((r) => r.kind)).toEqual([
      'start',
      'before_leave',
      'leave_now',
      'before_departure',
    ]);
  });

  it('dla wyjścia za >= 60 min formatuje godzinę wyjścia (także „jutro” po północy)', () => {
    const journeyTomorrow = makeJourney([
      makeRideLeg({
        departAt: '2026-12-17T00:10:00+01:00',
        arriveAt: '2026-12-17T00:30:00+01:00',
      }),
    ]);

    const countdown = computeJourneyCountdown({
      journey: journeyTomorrow,
      nowMs: Date.parse('2026-12-16T22:50:00+01:00'),
    });
    expect(countdown.phase).toBe('before_leave');
    expect(countdown.primaryLabel).toBe('Wyjdź jutro o 00:08');
  });

  it('z opcją mergeWithNow: false zachowuje zbliżające się przypomnienia <= 90 s (dla odświeżania), ale nadal scala bliskie sloty między sobą', () => {
    const journey = makeJourney([
      makeWalkLeg('2026-12-16T15:39:00+01:00', '2026-12-16T15:42:00+01:00'),
      makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' }),
    ]);

    // leaveAt = 15:37, now = 15:36:00 (60 s przed leave_now)
    const nowMs = Date.parse('2026-12-16T15:36:00+01:00');
    const atStart = planJourneyReminders({ journey, nowMs }, { mergeWithNow: true });
    expect(atStart.map((r) => r.kind)).toEqual(['start', 'before_departure']);

    const onRefresh = planJourneyReminders({ journey, nowMs }, { mergeWithNow: false });
    expect(onRefresh.map((r) => r.kind)).toEqual(['start', 'leave_now', 'before_departure']);
    expect(onRefresh[1]?.delaySeconds).toBe(60);

    // Brak dojścia: leave_now i before_departure (oba o 15:40) nadal łączą się ze sobą nawet przy mergeWithNow: false
    const noWalk = makeJourney([makeRideLeg({ departAt: '2026-12-16T15:42:00+01:00' })]);
    const noWalkRefresh = planJourneyReminders(
      { journey: noWalk, nowMs: Date.parse('2026-12-16T15:39:00+01:00') },
      { mergeWithNow: false },
    );
    expect(noWalkRefresh.map((r) => r.kind)).toEqual(['start', 'leave_now']);
    expect(noWalkRefresh[1]?.mergedKinds).toEqual(['leave_now', 'before_departure']);
    expect(noWalkRefresh[1]?.delaySeconds).toBe(60);
  });
});
