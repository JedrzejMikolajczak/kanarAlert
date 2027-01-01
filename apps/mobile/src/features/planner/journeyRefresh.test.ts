import type {
  Journey,
  JourneyAlert,
  PlanRefreshBody,
  PlanRefreshResponse,
  RefreshedJourney,
  RefreshedRide,
  RideLeg,
  StopGroup,
} from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPlanRefreshBody,
  computeNextRefreshDelayMs,
  createInitialJourneyLiveMeta,
  createJourneyRefreshCoordinator,
  formatDisruptionMessage,
  formatJourneyAlertFull,
  formatJourneyAlertShort,
  formatStaleTimestampLabel,
  getJourneyDataSourceLabel,
  getJourneyTimingSummary,
  JOURNEY_REFRESH_INTERVAL_MS,
  mergeJourneysListWithRefresh,
  mergeJourneyWithRefresh,
  pickBestStopMatch,
  remapRefreshAlertsToLegIndices,
  resolveJourneyDataSource,
  resolveJourneyReplanForCard,
  resolveJourneyReplanRequest,
  resolveRepeatSearchTime,
  shouldPollJourneys,
} from './journeyRefresh';
import {
  computeDisplayedDurationS,
  computeDisplayedMinuteDiff,
  formatWarsawIsoFromMs,
} from './plannerTime';

function makeRideLeg(overrides: Partial<RideLeg> = {}): RideLeg {
  return {
    kind: 'ride',
    line: '16',
    mode: 'tram',
    headsign: 'Os. Sobieskiego',
    color: '#1D4ED8',
    from: 'Politechnika',
    to: 'Os. Sobieskiego',
    departAt: '2026-12-16T15:35:00+01:00',
    arriveAt: '2026-12-16T15:54:00+01:00',
    scheduledDepartAt: '2026-12-16T15:35:00+01:00',
    scheduledArriveAt: '2026-12-16T15:54:00+01:00',
    delayS: 0,
    realtime: true,
    ref: {
      tripId: 'trip-16',
      serviceDate: '2026-12-16',
      fromStopSequence: 1,
      toStopSequence: 5,
    },
    stops: [
      {
        name: 'Politechnika',
        at: '2026-12-16T15:35:00+01:00',
        scheduledAt: '2026-12-16T15:35:00+01:00',
      },
      {
        name: 'Most Teatralny',
        at: '2026-12-16T15:44:00+01:00',
        scheduledAt: '2026-12-16T15:44:00+01:00',
      },
      {
        name: 'Os. Sobieskiego',
        at: '2026-12-16T15:54:00+01:00',
        scheduledAt: '2026-12-16T15:54:00+01:00',
      },
    ],
    path: [
      { lat: 52.4036, lon: 16.9494 },
      { lat: 52.4638, lon: 16.9142 },
    ],
    ...overrides,
  };
}

function makeRefreshedRide(ride: RideLeg, overrides: Partial<RefreshedRide> = {}): RefreshedRide {
  return {
    ref: ride.ref,
    departAt: ride.departAt,
    arriveAt: ride.arriveAt,
    scheduledDepartAt: ride.scheduledDepartAt,
    scheduledArriveAt: ride.scheduledArriveAt,
    delayS: ride.delayS,
    realtime: ride.realtime,
    canceled: false,
    stops: ride.stops,
    ...overrides,
  };
}

function makeWalkAndTransferJourney(): Journey {
  const ride1 = makeRideLeg({
    line: '13',
    headsign: 'Junikowo',
    from: 'Politechnika',
    to: 'Bałtyk',
    departAt: '2026-12-16T15:35:00+01:00',
    arriveAt: '2026-12-16T15:45:00+01:00',
    scheduledDepartAt: '2026-12-16T15:35:00+01:00',
    scheduledArriveAt: '2026-12-16T15:45:00+01:00',
    delayS: 0,
    realtime: true,
    ref: {
      tripId: 'trip-13',
      serviceDate: '2026-12-16',
      fromStopSequence: 1,
      toStopSequence: 5,
    },
    stops: [
      {
        name: 'Politechnika',
        at: '2026-12-16T15:35:00+01:00',
        scheduledAt: '2026-12-16T15:35:00+01:00',
      },
      {
        name: 'Bałtyk',
        at: '2026-12-16T15:45:00+01:00',
        scheduledAt: '2026-12-16T15:45:00+01:00',
      },
    ],
    path: [
      { lat: 52.4036, lon: 16.9494 },
      { lat: 52.4068, lon: 16.9125 },
    ],
  });

  const ride2 = makeRideLeg({
    line: '159',
    mode: 'bus',
    headsign: 'Port Lotniczy Ławica',
    from: 'Bałtyk',
    to: 'Port Lotniczy Ławica',
    departAt: '2026-12-16T15:50:00+01:00',
    arriveAt: '2026-12-16T16:10:00+01:00',
    scheduledDepartAt: '2026-12-16T15:50:00+01:00',
    scheduledArriveAt: '2026-12-16T16:10:00+01:00',
    delayS: 0,
    realtime: true,
    ref: {
      tripId: 'trip-159',
      serviceDate: '2026-12-16',
      fromStopSequence: 1,
      toStopSequence: 10,
    },
    stops: [
      {
        name: 'Bałtyk',
        at: '2026-12-16T15:50:00+01:00',
        scheduledAt: '2026-12-16T15:50:00+01:00',
      },
      {
        name: 'Port Lotniczy Ławica',
        at: '2026-12-16T16:10:00+01:00',
        scheduledAt: '2026-12-16T16:10:00+01:00',
      },
    ],
    path: [
      { lat: 52.4069, lon: 16.9126 },
      { lat: 52.421, lon: 16.8263 },
    ],
  });

  return {
    id: 'journey-13-159',
    departAt: '2026-12-16T15:33:00+01:00',
    arriveAt: '2026-12-16T16:13:00+01:00',
    durationS: 40 * 60,
    transfers: 1,
    walkM: 450,
    legs: [
      {
        kind: 'walk',
        from: 'Moja lokalizacja',
        to: 'Politechnika',
        departAt: '2026-12-16T15:33:00+01:00',
        arriveAt: '2026-12-16T15:35:00+01:00',
        distanceM: 120,
        path: [
          { lat: 52.403, lon: 16.95 },
          { lat: 52.4036, lon: 16.9494 },
        ],
      },
      ride1,
      {
        kind: 'walk',
        from: 'Bałtyk (tramwaj)',
        to: 'Bałtyk (autobus)',
        departAt: '2026-12-16T15:45:00+01:00',
        arriveAt: '2026-12-16T15:47:00+01:00',
        distanceM: 150,
        path: [
          { lat: 52.4068, lon: 16.9125 },
          { lat: 52.4069, lon: 16.9126 },
        ],
      },
      ride2,
      {
        kind: 'walk',
        from: 'Port Lotniczy Ławica',
        to: 'Terminal',
        departAt: '2026-12-16T16:10:00+01:00',
        arriveAt: '2026-12-16T16:13:00+01:00',
        distanceM: 180,
        path: [
          { lat: 52.421, lon: 16.8263 },
          { lat: 52.4215, lon: 16.827 },
        ],
      },
    ],
    alerts: [],
  };
}

describe('journeyRefresh', () => {
  it('formatuje czas UTC jako ISO Europe/Warsaw w czasie zimowym (+01:00) i letnim (+02:00)', () => {
    const winterMs = Date.parse('2026-12-16T15:36:15+01:00');
    expect(formatWarsawIsoFromMs(winterMs)).toBe('2026-12-16T15:36:15+01:00');

    const summerMs = Date.parse('2026-07-16T15:36:15+02:00');
    expect(formatWarsawIsoFromMs(summerMs)).toBe('2026-07-16T15:36:15+02:00');
  });

  it('przesuwa dojścia piesze (początkowe, przesiadkowe i końcowe) razem z opóźnionymi przejazdami i przelicza czas całości', () => {
    const base = makeWalkAndTransferJourney();
    const ride1 = base.legs[1] as RideLeg;
    const ride2 = base.legs[3] as RideLeg;

    const refreshed: RefreshedJourney = {
      id: base.id,
      found: true,
      rides: [
        makeRefreshedRide(ride1, {
          departAt: '2026-12-16T15:37:00+01:00',
          arriveAt: '2026-12-16T15:47:00+01:00',
          delayS: 120,
        }),
        makeRefreshedRide(ride2, {
          departAt: '2026-12-16T15:54:00+01:00',
          arriveAt: '2026-12-16T16:14:00+01:00',
          delayS: 240,
        }),
      ],
      missedTransferIndex: null,
      alerts: [],
    };

    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const merged = mergeJourneyWithRefresh(base, refreshed, nowMs);

    expect(merged.journey.id).toBe(base.id);
    // Dojście początkowe (2 min) przesuwa się z 15:33–15:35 na 15:35–15:37
    expect(merged.journey.legs[0]?.departAt).toBe('2026-12-16T15:35:00+01:00');
    expect(merged.journey.legs[0]?.arriveAt).toBe('2026-12-16T15:37:00+01:00');
    // Dojście przesiadkowe (2 min) przesuwa się na 15:47–15:49
    expect(merged.journey.legs[2]?.departAt).toBe('2026-12-16T15:47:00+01:00');
    expect(merged.journey.legs[2]?.arriveAt).toBe('2026-12-16T15:49:00+01:00');
    // Dojście końcowe (3 min) przesuwa się na 16:14–16:17
    expect(merged.journey.legs[4]?.departAt).toBe('2026-12-16T16:14:00+01:00');
    expect(merged.journey.legs[4]?.arriveAt).toBe('2026-12-16T16:17:00+01:00');

    expect(merged.journey.departAt).toBe('2026-12-16T15:35:00+01:00');
    expect(merged.journey.arriveAt).toBe('2026-12-16T16:17:00+01:00');
    expect(merged.journey.durationS).toBe(42 * 60);
    expect(merged.meta.disruption).toBeNull();
    expect(merged.meta.refreshUnavailable).toBe(false);
  });

  it('odświeża listę połączeń w miejscu bez zmiany kolejności ani identyfikatorów', () => {
    const first: Journey = {
      id: 'j-1',
      departAt: '2026-12-16T15:35:00+01:00',
      arriveAt: '2026-12-16T15:54:00+01:00',
      durationS: 19 * 60,
      transfers: 0,
      walkM: 0,
      legs: [makeRideLeg()],
      alerts: [],
    };
    const second: Journey = {
      id: 'j-2',
      departAt: '2026-12-16T15:40:00+01:00',
      arriveAt: '2026-12-16T15:59:00+01:00',
      durationS: 19 * 60,
      transfers: 0,
      walkM: 0,
      legs: [
        makeRideLeg({
          departAt: '2026-12-16T15:40:00+01:00',
          arriveAt: '2026-12-16T15:59:00+01:00',
          scheduledDepartAt: '2026-12-16T15:40:00+01:00',
          scheduledArriveAt: '2026-12-16T15:59:00+01:00',
          ref: {
            tripId: 'trip-16-2',
            serviceDate: '2026-12-16',
            fromStopSequence: 1,
            toStopSequence: 5,
          },
        }),
      ],
      alerts: [],
    };

    // Odpowiedź przychodzi w odwrotnej kolejności, a pierwszy kurs ma duże opóźnienie i przyjeżdża później niż drugi.
    const response: PlanRefreshResponse = {
      journeys: [
        {
          id: 'j-2',
          found: true,
          rides: [makeRefreshedRide(second.legs[0] as RideLeg)],
          missedTransferIndex: null,
          alerts: [],
        },
        {
          id: 'j-1',
          found: true,
          rides: [
            makeRefreshedRide(first.legs[0] as RideLeg, {
              departAt: '2026-12-16T15:48:00+01:00',
              arriveAt: '2026-12-16T16:07:00+01:00',
              delayS: 780,
            }),
          ],
          missedTransferIndex: null,
          alerts: [],
        },
      ],
    };

    const nowMs = Date.parse('2026-12-16T15:31:00+01:00');
    const result = mergeJourneysListWithRefresh([first, second], response, nowMs);

    expect(result.journeys.map((item) => item.id)).toEqual(['j-1', 'j-2']);
    expect(result.journeys[0]?.departAt).toBe('2026-12-16T15:48:00+01:00');
    expect(result.journeys[1]?.departAt).toBe('2026-12-16T15:40:00+01:00');
  });

  it('uczciwie rozpoznaje źródła danych: na żywo, demo, rozkład i połączenie mieszane (bez „o czasie” bez danych na żywo)', () => {
    const liveJourney: Journey = {
      id: 'j-live',
      departAt: '2026-12-16T15:35:00+01:00',
      arriveAt: '2026-12-16T15:54:00+01:00',
      durationS: 19 * 60,
      transfers: 0,
      walkM: 0,
      legs: [makeRideLeg({ realtime: true, delayS: 0 })],
      alerts: [],
    };
    expect(resolveJourneyDataSource(liveJourney, false)).toBe('live');
    expect(resolveJourneyDataSource(liveJourney, true)).toBe('demo');
    expect(getJourneyDataSourceLabel('live')).toBe('na żywo');
    expect(getJourneyDataSourceLabel('demo')).toBe('demo');
    expect(getJourneyTimingSummary(liveJourney, false).isOnTime).toBe(true);

    const scheduleJourney: Journey = {
      ...liveJourney,
      id: 'j-sched',
      legs: [makeRideLeg({ realtime: false, delayS: null })],
    };
    expect(resolveJourneyDataSource(scheduleJourney, false)).toBe('schedule');
    expect(getJourneyDataSourceLabel('schedule')).toBe('rozkład');
    const schedSummary = getJourneyTimingSummary(scheduleJourney, false);
    expect(schedSummary.isOnTime).toBe(false);
    expect(schedSummary.combinedDelayLabel).toBeNull();

    const mixedJourney = makeWalkAndTransferJourney();
    (mixedJourney.legs[3] as RideLeg).realtime = false;
    (mixedJourney.legs[3] as RideLeg).delayS = null;
    expect(resolveJourneyDataSource(mixedJourney, false)).toBe('partial_schedule');
    expect(resolveJourneyDataSource(mixedJourney, true)).toBe('partial_schedule');
    expect(getJourneyDataSourceLabel('partial_schedule')).toBe('częściowo rozkład');
    const mixedSummary = getJourneyTimingSummary(mixedJourney, false);
    expect(mixedSummary.isOnTime).toBe(false);
  });

  it('przelicza alerts[].legIndex z indeksu w rides na indeks w legs (z dojściami pieszymi) i sortuje potwierdzone pierwsze', () => {
    const base = makeWalkAndTransferJourney(); // legs: [0:walk, 1:ride0, 2:walk, 3:ride1, 4:walk]
    const refreshAlerts: JourneyAlert[] = [
      {
        incidentId: 'inc-unconfirmed',
        category: 'delay_detour',
        line: '13',
        stopName: 'Politechnika',
        legIndex: 0,
        confirmed: false,
        expiresAt: '2026-12-16T16:15:00+01:00',
      },
      {
        incidentId: 'inc-confirmed',
        category: 'breakdown',
        line: '159',
        stopName: 'Bałtyk',
        legIndex: 1,
        confirmed: true,
        expiresAt: '2026-12-16T16:20:00+01:00',
      },
    ];

    const remapped = remapRefreshAlertsToLegIndices(refreshAlerts, base.legs);
    expect(remapped).toHaveLength(2);
    // Potwierdzone ostrzeżenie dla rides[1] trafia na legs[3] i jest pierwsze
    expect(remapped[0]).toMatchObject({ incidentId: 'inc-confirmed', legIndex: 3 });
    // Niepotwierdzone dla rides[0] trafia na legs[1]
    expect(remapped[1]).toMatchObject({ incidentId: 'inc-unconfirmed', legIndex: 1 });

    // Sprawdzenie neutralnych tekstów ostrzeżeń
    expect(formatJourneyAlertShort(remapped[0]!)).toBe('Awaria na 159, Bałtyk · potwierdzone');
    expect(formatJourneyAlertFull(remapped[0]!)).toBe(
      'Awaria / wypadek na linii 159, Bałtyk (potwierdzone). Godziny mogą się zmienić.',
    );
    expect(formatJourneyAlertShort(remapped[1]!)).toBe(
      'Opóźnienie / objazd na 13, Politechnika · niepotwierdzone',
    );
  });

  it('wykrywa nadchodzącą straconą przesiadkę i ignoruje przesiadkę już odbytą (pułapka T32)', () => {
    const base = makeWalkAndTransferJourney();
    const ride1 = base.legs[1] as RideLeg; // 15:35 -> 15:45
    const ride2 = base.legs[3] as RideLeg; // 15:50 -> 16:10 (dojście 2 min + 1 min bufor = 15:48 <= 15:50)

    // 1. Nadchodząca stracona przesiadka o 15:40: ride1 opóźniony do 15:49 (+4 min) -> 15:49 + 3 min > 15:50
    const missedRefresh: RefreshedJourney = {
      id: base.id,
      found: true,
      rides: [
        makeRefreshedRide(ride1, {
          departAt: '2026-12-16T15:39:00+01:00',
          arriveAt: '2026-12-16T15:49:00+01:00',
          delayS: 240,
        }),
        makeRefreshedRide(ride2),
      ],
      missedTransferIndex: 0,
      alerts: [],
    };
    const at1540 = Date.parse('2026-12-16T15:40:00+01:00');
    const mergedMissed = mergeJourneyWithRefresh(base, missedRefresh, at1540);
    expect(mergedMissed.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 0,
      arrivingLegIndex: 1,
      nextLegIndex: 3,
      stopName: 'Bałtyk',
      nextLine: '159',
    });
    expect(formatDisruptionMessage(mergedMissed.meta.disruption!)).toContain('Bałtyk');
    expect(formatDisruptionMessage(mergedMissed.meta.disruption!)).toContain('159');

    // 2. Przesiadka JUŻ ODBYTA o 15:55: pasażer zdążył na 15:50, ale serwer (nie znając historii)
    // zwraca missedTransferIndex: 0, bo ride1 po wysiadce zebrał opóźnienie lub wrócił do rozkładu.
    const at1555 = Date.parse('2026-12-16T15:55:00+01:00');
    const pastTransferRefresh: RefreshedJourney = {
      id: base.id,
      found: true,
      rides: [
        makeRefreshedRide(ride1, {
          arriveAt: '2026-12-16T15:52:00+01:00',
          delayS: 420,
        }),
        makeRefreshedRide(ride2),
      ],
      missedTransferIndex: 0,
      alerts: [],
    };
    const mergedPast = mergeJourneyWithRefresh(base, pastTransferRefresh, at1555);
    expect(mergedPast.meta.disruption).toBeNull();
    // Zakończony ride1 nie został nadpisany!
    expect((mergedPast.journey.legs[1] as RideLeg).arriveAt).toBe('2026-12-16T15:45:00+01:00');
  });

  it('wykrywa odwołany nadchodzący kurs i nie cofa godzin już przejechanego kursu po powrocie do rozkładu', () => {
    const base = makeWalkAndTransferJourney();
    // Ride 1 był opóźniony o +4 min (15:39 -> 15:49, realtime: true)
    const delayedRide1 = makeRideLeg({
      ...(base.legs[1] as RideLeg),
      departAt: '2026-12-16T15:39:00+01:00',
      arriveAt: '2026-12-16T15:49:00+01:00',
      delayS: 240,
      realtime: true,
    });
    const ride2 = base.legs[3] as RideLeg;
    const journeyWithDelayedRide1: Journey = {
      ...base,
      legs: [base.legs[0]!, delayedRide1, base.legs[2]!, ride2, base.legs[4]!],
    };

    // O 15:50 ride1 jest już zakończony (arriveAt 15:49 <= 15:50); serwer zwraca dla niego rozkład (realtime: false, 15:35 -> 15:45),
    // a ride2 został odwołany!
    const refreshed: RefreshedJourney = {
      id: base.id,
      found: true,
      rides: [
        makeRefreshedRide(delayedRide1, {
          departAt: '2026-12-16T15:35:00+01:00',
          arriveAt: '2026-12-16T15:45:00+01:00',
          delayS: null,
          realtime: false,
          canceled: false,
        }),
        makeRefreshedRide(ride2, {
          canceled: true,
          realtime: true,
          delayS: null,
        }),
      ],
      missedTransferIndex: 0,
      alerts: [],
    };

    const at1550 = Date.parse('2026-12-16T15:50:00+01:00');
    const merged = mergeJourneyWithRefresh(journeyWithDelayedRide1, refreshed, at1550);

    // Godziny przejechanego ride1 NIE cofnęły się do rozkładu!
    expect((merged.journey.legs[1] as RideLeg).departAt).toBe('2026-12-16T15:39:00+01:00');
    expect((merged.journey.legs[1] as RideLeg).arriveAt).toBe('2026-12-16T15:49:00+01:00');
    expect((merged.journey.legs[1] as RideLeg).realtime).toBe(true);

    // Odwołany ride2 daje disruption typu canceled
    expect(merged.meta.canceledLegIndices).toEqual([3]);
    expect(merged.meta.disruption).toMatchObject({
      kind: 'canceled',
      rideIndex: 1,
      legIndex: 3,
      line: '159',
      stopName: 'Bałtyk',
    });
    expect(formatDisruptionMessage(merged.meta.disruption!)).toBe(
      'Odwołany kurs linii 159 z przystanku Bałtyk.',
    );
  });

  it('przy found: false oraz null w rides zostawia ostatnie znane godziny i sygnalizuje brak danych', () => {
    const base = makeWalkAndTransferJourney();
    const initialAt = Date.parse('2026-12-16T15:30:00+01:00');
    const prevMeta = createInitialJourneyLiveMeta(initialAt);
    const laterAt = Date.parse('2026-12-16T15:32:00+01:00');

    // Całe połączenie nieznalezione (found: false, rides: [null, null])
    const notFound = mergeJourneyWithRefresh(
      base,
      {
        id: base.id,
        found: false,
        rides: [null, null],
        missedTransferIndex: null,
        alerts: [],
      },
      laterAt,
      prevMeta,
    );
    expect(notFound.journey.departAt).toBe(base.departAt);
    expect(notFound.journey.arriveAt).toBe(base.arriveAt);
    expect(notFound.meta.refreshUnavailable).toBe(true);
    expect(notFound.meta.updatedAtMs).toBe(initialAt);
    expect(formatStaleTimestampLabel(notFound.meta.updatedAtMs)).toBe('Stan z 15:30');

    // Częściowy null (ride0 odświeżony, ride1 null)
    const ride1 = base.legs[1] as RideLeg;
    const partial = mergeJourneyWithRefresh(
      base,
      {
        id: base.id,
        found: false,
        rides: [
          makeRefreshedRide(ride1, {
            departAt: '2026-12-16T15:37:00+01:00',
            arriveAt: '2026-12-16T15:47:00+01:00',
            delayS: 120,
          }),
          null,
        ],
        missedTransferIndex: null,
        alerts: [],
      },
      laterAt,
      prevMeta,
    );
    expect((partial.journey.legs[1] as RideLeg).departAt).toBe('2026-12-16T15:37:00+01:00');
    expect((partial.journey.legs[3] as RideLeg).departAt).toBe('2026-12-16T15:50:00+01:00');
    expect(partial.meta.refreshUnavailable).toBe(true);
  });

  it('buduje żądanie refresh bez tras pieszych i pilnuje odstępów 30 s oraz deduplikacji zapytań (także po błędzie sieci)', async () => {
    const walkOnly: Journey = {
      id: 'walk-only',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:35:00+01:00',
      durationS: 300,
      transfers: 0,
      walkM: 350,
      legs: [
        {
          kind: 'walk',
          from: 'A',
          to: 'B',
          departAt: '2026-12-16T15:30:00+01:00',
          arriveAt: '2026-12-16T15:35:00+01:00',
          distanceM: 350,
          path: [],
        },
      ],
      alerts: [],
    };
    const transit = makeWalkAndTransferJourney();

    expect(buildPlanRefreshBody([walkOnly])).toBeNull();
    const body = buildPlanRefreshBody([walkOnly, transit]);
    expect(body?.journeys).toHaveLength(1);
    expect(body?.journeys[0]?.id).toBe(transit.id);
    expect(body?.journeys[0]?.rides).toHaveLength(2);

    // Warunki pollingu i odstępy z zegarem podawanym z zewnątrz
    expect(
      shouldPollJourneys({
        hasRefreshableJourneys: true,
        isScreenFocused: true,
        isAppActive: true,
      }),
    ).toBe(true);
    expect(
      shouldPollJourneys({
        hasRefreshableJourneys: true,
        isScreenFocused: false,
        isAppActive: true,
      }),
    ).toBe(false);
    expect(
      shouldPollJourneys({
        hasRefreshableJourneys: true,
        isScreenFocused: true,
        isAppActive: false,
      }),
    ).toBe(false);

    const t0 = Date.parse('2026-12-16T15:30:00+01:00');
    expect(computeNextRefreshDelayMs({ lastUpdatedAtMs: null, nowMs: t0 })).toBe(0);
    expect(computeNextRefreshDelayMs({ lastUpdatedAtMs: t0, nowMs: t0 })).toBe(
      JOURNEY_REFRESH_INTERVAL_MS,
    );
    expect(computeNextRefreshDelayMs({ lastUpdatedAtMs: t0, nowMs: t0 + 12_000 })).toBe(18_000);
    expect(computeNextRefreshDelayMs({ lastUpdatedAtMs: t0, nowMs: t0 + 35_000 })).toBe(0);
    // Cofnięty zegar demo → pełny interwał 30 s
    expect(computeNextRefreshDelayMs({ lastUpdatedAtMs: t0, nowMs: t0 - 5_000 })).toBe(
      JOURNEY_REFRESH_INTERVAL_MS,
    );

    // Koordynator zapobiega podwójnym równoległym żądaniom o to samo połączenie
    let resolveFetch: ((value: PlanRefreshResponse) => void) | null = null;
    const refreshMock = vi.fn(
      (req: PlanRefreshBody) =>
        new Promise<PlanRefreshResponse>((resolve) => {
          expect(req.journeys.length).toBeGreaterThan(0);
          resolveFetch = resolve;
        }),
    );
    const coordinator = createJourneyRefreshCoordinator(refreshMock);

    const firstPromise = coordinator.refresh([transit]);
    const duplicatePromise = coordinator.refresh([transit]);

    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(coordinator.isInFlight(transit.id)).toBe(true);
    expect(await duplicatePromise).toBeNull();

    resolveFetch!({ journeys: [] });
    await firstPromise;
    expect(coordinator.isInFlight(transit.id)).toBe(false);

    // Błąd sieci zwalnia blokadę in-flight i pozwala na kolejne ponowienie
    const failingCoordinator = createJourneyRefreshCoordinator(async () => {
      throw new Error('Network request failed');
    });
    await expect(failingCoordinator.refresh([transit])).rejects.toThrow('Network request failed');
    expect(failingCoordinator.isInFlight(transit.id)).toBe(false);
    expect(failingCoordinator.getInFlightCount()).toBe(0);
  });

  it('w podróży z 3 przejazdami ignoruje odbytą przesiadkę 0 i wykrywa nadchodzącą straconą przesiadkę 1', () => {
    const ride1 = makeRideLeg({
      line: '5',
      from: 'Politechnika',
      to: 'Rondo Kaponiera',
      departAt: '2026-12-16T15:20:00+01:00',
      arriveAt: '2026-12-16T15:30:00+01:00',
      scheduledDepartAt: '2026-12-16T15:20:00+01:00',
      scheduledArriveAt: '2026-12-16T15:30:00+01:00',
      ref: { tripId: 't1', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 4 },
    });
    const ride2 = makeRideLeg({
      line: '13',
      from: 'Rondo Kaponiera',
      to: 'Bałtyk',
      departAt: '2026-12-16T15:35:00+01:00',
      arriveAt: '2026-12-16T15:45:00+01:00',
      scheduledDepartAt: '2026-12-16T15:35:00+01:00',
      scheduledArriveAt: '2026-12-16T15:45:00+01:00',
      ref: { tripId: 't2', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 4 },
    });
    const ride3 = makeRideLeg({
      line: '159',
      mode: 'bus',
      from: 'Bałtyk',
      to: 'Port Lotniczy Ławica',
      departAt: '2026-12-16T15:50:00+01:00',
      arriveAt: '2026-12-16T16:10:00+01:00',
      scheduledDepartAt: '2026-12-16T15:50:00+01:00',
      scheduledArriveAt: '2026-12-16T16:10:00+01:00',
      ref: { tripId: 't3', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 8 },
    });

    const threeRideJourney: Journey = {
      id: 'j-3rides',
      departAt: ride1.departAt,
      arriveAt: ride3.arriveAt,
      durationS: 50 * 60,
      transfers: 2,
      walkM: 0,
      legs: [ride1, ride2, ride3],
      alerts: [],
    };

    // O 15:40 pasażer jedzie już ride2 (przesiadka 0 odbyła się o 15:30–15:35),
    // serwer zwraca błędnie missedTransferIndex: 0, a ride2 spóźnia się do 15:52 (zrywa przesiadkę 1 na 159 o 15:50).
    const refreshed: RefreshedJourney = {
      id: 'j-3rides',
      found: true,
      rides: [
        makeRefreshedRide(ride1, { arriveAt: '2026-12-16T15:38:00+01:00', delayS: 480 }),
        makeRefreshedRide(ride2, { arriveAt: '2026-12-16T15:52:00+01:00', delayS: 420 }),
        makeRefreshedRide(ride3),
      ],
      missedTransferIndex: 0,
      alerts: [],
    };

    const at1540 = Date.parse('2026-12-16T15:40:00+01:00');
    const merged = mergeJourneyWithRefresh(threeRideJourney, refreshed, at1540);
    expect(merged.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 1,
      arrivingLegIndex: 1,
      nextLegIndex: 2,
      stopName: 'Bałtyk',
      nextLine: '159',
    });
  });

  it('w trakcie jazdy odcinkiem nie cofa godzin w tył, gdy feed RT chwilowo wróci do rozkładu', () => {
    const delayedRide = makeRideLeg({
      departAt: '2026-12-16T15:38:00+01:00',
      arriveAt: '2026-12-16T15:57:00+01:00',
      scheduledDepartAt: '2026-12-16T15:35:00+01:00',
      scheduledArriveAt: '2026-12-16T15:54:00+01:00',
      delayS: 180,
      realtime: true,
    });
    const journey: Journey = {
      id: 'j-midride',
      departAt: delayedRide.departAt,
      arriveAt: delayedRide.arriveAt,
      durationS: 19 * 60,
      transfers: 0,
      walkM: 0,
      legs: [delayedRide],
      alerts: [],
    };

    // O 15:55 pasażer nadal jedzie opóźnionym tramwajem (arriveAt 15:57),
    // a refresh zwraca rozkład (15:35 -> 15:54, realtime: false).
    const at1555 = Date.parse('2026-12-16T15:55:00+01:00');
    const merged = mergeJourneyWithRefresh(
      journey,
      {
        id: 'j-midride',
        found: true,
        rides: [
          makeRefreshedRide(delayedRide, {
            departAt: '2026-12-16T15:35:00+01:00',
            arriveAt: '2026-12-16T15:54:00+01:00',
            delayS: null,
            realtime: false,
          }),
        ],
        missedTransferIndex: null,
        alerts: [],
      },
      at1555,
    );

    expect(merged.journey.departAt).toBe('2026-12-16T15:38:00+01:00');
    expect(merged.journey.arriveAt).toBe('2026-12-16T15:57:00+01:00');
  });

  it('liczy opóźnienie i czas trwania z wyświetlanych minut (sekundy :29, :30, :59 oraz przejście przez północ)', () => {
    // 15:37:00 -> 16:19:57 przy rozkładzie 15:37:00 -> 16:17:00: na ekranie widać 15:37 -> 16:19 i Rozkład 15:37 -> 16:17
    expect(
      computeDisplayedMinuteDiff('2026-12-16T16:19:57+01:00', '2026-12-16T16:17:00+01:00'),
    ).toBe(2);
    expect(
      computeDisplayedDurationS('2026-12-16T15:37:00+01:00', '2026-12-16T16:19:57+01:00'),
    ).toBe(42 * 60);

    // Sekundy :29, :30, :59 w tej samej minucie nie dają fałszywego +1 min
    expect(
      computeDisplayedMinuteDiff('2026-12-16T15:37:29+01:00', '2026-12-16T15:37:00+01:00'),
    ).toBe(0);
    expect(
      computeDisplayedMinuteDiff('2026-12-16T15:37:30+01:00', '2026-12-16T15:37:00+01:00'),
    ).toBe(0);
    expect(
      computeDisplayedMinuteDiff('2026-12-16T15:37:59+01:00', '2026-12-16T15:37:00+01:00'),
    ).toBe(0);

    // Sekundy przekraczające granicę minuty (:59 -> :00 następnej minuty) dają +1 min, jak widać na ekranie
    expect(
      computeDisplayedMinuteDiff('2026-12-16T15:38:00+01:00', '2026-12-16T15:37:59+01:00'),
    ).toBe(1);
    expect(
      computeDisplayedDurationS('2026-12-16T15:37:30+01:00', '2026-12-16T15:40:29+01:00'),
    ).toBe(3 * 60);

    // Przejście przez północ: 23:58:00 -> 00:02:59 (opóźnienie +4 min) oraz 23:55:29 -> 00:05:59 (czas 10 min)
    expect(
      computeDisplayedMinuteDiff('2026-12-17T00:02:59+01:00', '2026-12-16T23:58:00+01:00'),
    ).toBe(4);
    expect(
      computeDisplayedMinuteDiff('2026-12-16T23:59:30+01:00', '2026-12-17T00:01:00+01:00'),
    ).toBe(-2);
    expect(
      computeDisplayedDurationS('2026-12-16T23:55:29+01:00', '2026-12-17T00:05:59+01:00'),
    ).toBe(10 * 60);

    // Integracja z getJourneyTimingSummary dla realnego przypadku 15:37:00 -> 16:19:57 (delayS = 177)
    const journey: Journey = {
      id: 'j-seconds',
      departAt: '2026-12-16T15:37:00+01:00',
      arriveAt: '2026-12-16T16:19:57+01:00',
      durationS: 42 * 60 + 57,
      transfers: 0,
      walkM: 0,
      legs: [
        makeRideLeg({
          departAt: '2026-12-16T15:37:00+01:00',
          arriveAt: '2026-12-16T16:19:57+01:00',
          scheduledDepartAt: '2026-12-16T15:37:00+01:00',
          scheduledArriveAt: '2026-12-16T16:17:00+01:00',
          delayS: 177,
          realtime: true,
        }),
      ],
      alerts: [],
    };
    const summary = getJourneyTimingSummary(journey, true);
    expect(summary.expectedDepartHHMM).toBe('15:37');
    expect(summary.expectedArriveHHMM).toBe('16:19');
    expect(summary.scheduledArriveHHMM).toBe('16:17');
    expect(summary.arriveDelayLabel).toBe('+2 min');
    expect(summary.combinedDelayLabel).toBe('+2 min');
  });

  it('odtworzenie uwagi #2: odwołany kurs pozostaje odwołany po swojej godzinie przyjazdu i wraca tylko po cofnięciu odwołania przed odjazdem', () => {
    const rideA = makeRideLeg({
      line: '13',
      from: 'Politechnika',
      to: 'Bałtyk',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:40:00+01:00',
      scheduledDepartAt: '2026-12-16T15:30:00+01:00',
      scheduledArriveAt: '2026-12-16T15:40:00+01:00',
      ref: { tripId: 'trip-a', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 5 },
    });
    const rideB = makeRideLeg({
      line: '159',
      mode: 'bus',
      from: 'Bałtyk',
      to: 'Port Lotniczy Ławica',
      departAt: '2026-12-16T15:45:00+01:00',
      arriveAt: '2026-12-16T16:00:00+01:00',
      scheduledDepartAt: '2026-12-16T15:45:00+01:00',
      scheduledArriveAt: '2026-12-16T16:00:00+01:00',
      ref: { tripId: 'trip-b', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 8 },
    });
    const journey: Journey = {
      id: 'j-cancel-persist',
      departAt: rideA.departAt,
      arriveAt: rideB.arriveAt,
      durationS: 30 * 60,
      transfers: 1,
      walkM: 0,
      legs: [rideA, rideB],
      alerts: [],
    };
    const canceledResponse: RefreshedJourney = {
      id: journey.id,
      found: true,
      rides: [makeRefreshedRide(rideA), makeRefreshedRide(rideB, { canceled: true, delayS: null })],
      missedTransferIndex: 0,
      alerts: [],
    };

    // Merge 1 o 15:35 → b odwołane
    const at1535 = Date.parse('2026-12-16T15:35:00+01:00');
    const first = mergeJourneyWithRefresh(journey, canceledResponse, at1535);
    expect(first.meta.disruption).toMatchObject({ kind: 'canceled', legIndex: 1, line: '159' });
    expect(first.meta.canceledLegIndices).toEqual([1]);

    // Merge 2 o 16:01 (po planowym przyjeździe b o 16:00) → nadal odwołane, nie „przejechane”
    const at1601 = Date.parse('2026-12-16T16:01:00+01:00');
    const second = mergeJourneyWithRefresh(first.journey, canceledResponse, at1601, first.meta);
    expect(second.meta.disruption).toMatchObject({ kind: 'canceled', legIndex: 1, line: '159' });
    expect(second.meta.canceledLegIndices).toEqual([1]);

    // Merge 3 o 16:02 gdy kurs zniknął z RT (canceled: false, realtime: false po czasie odjazdu) → nadal odwołane
    const droppedResponse: RefreshedJourney = {
      id: journey.id,
      found: true,
      rides: [
        makeRefreshedRide(rideA, { realtime: false, delayS: null }),
        makeRefreshedRide(rideB, { canceled: false, realtime: false, delayS: null }),
      ],
      missedTransferIndex: null,
      alerts: [],
    };
    const third = mergeJourneyWithRefresh(
      second.journey,
      droppedResponse,
      Date.parse('2026-12-16T16:02:00+01:00'),
      second.meta,
    );
    expect(third.meta.disruption).toMatchObject({ kind: 'canceled', legIndex: 1, line: '159' });
    expect(third.meta.canceledLegIndices).toEqual([1]);

    // Cofnięcie odwołania PRZED godziną odjazdu b (15:40 < 15:45) zdejmuje stan odwołania
    const uncanceledBeforeDepart: RefreshedJourney = {
      id: journey.id,
      found: true,
      rides: [
        makeRefreshedRide(rideA),
        makeRefreshedRide(rideB, { canceled: false, realtime: true }),
      ],
      missedTransferIndex: null,
      alerts: [],
    };
    const restored = mergeJourneyWithRefresh(
      first.journey,
      uncanceledBeforeDepart,
      Date.parse('2026-12-16T15:40:00+01:00'),
      first.meta,
    );
    expect(restored.meta.disruption).toBeNull();
    expect(restored.meta.canceledLegIndices).toEqual([]);
  });

  it('odtworzenie uwagi #3: pomija serverMissedTransferIndex gdy pasażer już wysiadł z pierwszego kursu, ale zachowuje lokalne wykrycie przyspieszenia drugiego', () => {
    const rideA = makeRideLeg({
      line: '13',
      from: 'Politechnika',
      to: 'Bałtyk',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:40:00+01:00',
      scheduledDepartAt: '2026-12-16T15:30:00+01:00',
      scheduledArriveAt: '2026-12-16T15:40:00+01:00',
      ref: { tripId: 'trip-a', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 5 },
    });
    const rideB = makeRideLeg({
      line: '159',
      mode: 'bus',
      from: 'Bałtyk',
      to: 'Port Lotniczy Ławica',
      departAt: '2026-12-16T15:45:00+01:00',
      arriveAt: '2026-12-16T16:00:00+01:00',
      scheduledDepartAt: '2026-12-16T15:45:00+01:00',
      scheduledArriveAt: '2026-12-16T16:00:00+01:00',
      ref: { tripId: 'trip-b', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 8 },
    });
    const journey: Journey = {
      id: 'j-alighted',
      departAt: rideA.departAt,
      arriveAt: rideB.arriveAt,
      durationS: 30 * 60,
      transfers: 1,
      walkM: 0,
      legs: [rideA, rideB],
      alerts: [],
    };

    // O 15:42 ze świeżym poprzednim stanem (np. 15:39:30, <= 90 s przed przyjazdem o 15:40)
    // pasażer już wysiadł z A i czeka na B (15:45);
    // serwer (nie znając historii) raportuje a.arriveAt = 15:50 i missedTransferIndex = 0.
    const at153930 = Date.parse('2026-12-16T15:39:30+01:00');
    const freshMeta = createInitialJourneyLiveMeta(at153930);
    const at1542 = Date.parse('2026-12-16T15:42:00+01:00');
    const serverFalsePositive: RefreshedJourney = {
      id: journey.id,
      found: true,
      rides: [
        makeRefreshedRide(rideA, { arriveAt: '2026-12-16T15:50:00+01:00', delayS: 600 }),
        makeRefreshedRide(rideB),
      ],
      missedTransferIndex: 0,
      alerts: [],
    };
    const mergedOk = mergeJourneyWithRefresh(journey, serverFalsePositive, at1542, freshMeta);
    expect((mergedOk.journey.legs[0] as RideLeg).arriveAt).toBe('2026-12-16T15:40:00+01:00');
    expect(mergedOk.meta.disruption).toBeNull();

    // Gdy jednak kurs B przyspieszył tak, że nie da się zdążyć (np. przy dojściu 4 min i B o 15:43), lokalne wykrycie nadal działa
    const withWalk: Journey = {
      ...journey,
      legs: [
        rideA,
        {
          kind: 'walk',
          from: 'Bałtyk (tramwaj)',
          to: 'Bałtyk (autobus)',
          departAt: '2026-12-16T15:40:00+01:00',
          arriveAt: '2026-12-16T15:44:00+01:00',
          distanceM: 240,
          path: [],
        },
        rideB,
      ],
    };
    const acceleratedB: RefreshedJourney = {
      id: journey.id,
      found: true,
      rides: [
        makeRefreshedRide(rideA),
        makeRefreshedRide(rideB, { departAt: '2026-12-16T15:43:00+01:00', delayS: -120 }),
      ],
      missedTransferIndex: 0,
      alerts: [],
    };
    const mergedLocalMiss = mergeJourneyWithRefresh(withWalk, acceleratedB, at1542);
    expect(mergedLocalMiss.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 0,
      stopName: 'Bałtyk',
      nextLine: '159',
    });
  });

  it('odtworzenie uwagi #1: resolveJourneyReplanRequest powtarza pierwotne zapytanie przed odjazdem (także w rozpoczętej podróży), a po odjeździe ustawia departAt = max(teraz, przyjazd na przystanek)', () => {
    const base = makeWalkAndTransferJourney();
    // ride0: 15:35 -> 15:45 (Politechnika -> Bałtyk), walk: 2 min (15:45 -> 15:47), ride1: 15:50 -> 16:10 (Bałtyk -> Ławica)
    const ride0 = base.legs[1] as RideLeg;
    const delayedJourney: Journey = {
      ...base,
      legs: [
        base.legs[0]!,
        {
          ...ride0,
          departAt: '2026-12-16T15:37:00+01:00',
          arriveAt: '2026-12-16T15:53:00+01:00',
          delayS: 480,
        },
        {
          ...base.legs[2]!,
          departAt: '2026-12-16T15:53:00+01:00',
          arriveAt: '2026-12-16T15:55:00+01:00',
        },
        base.legs[3]!,
        base.legs[4]!,
      ],
    };

    const missedTransferDisruption = {
      kind: 'missed_transfer' as const,
      rideIndex: 0,
      arrivingLegIndex: 1,
      nextLegIndex: 3,
      stopName: 'Bałtyk',
      nextLine: '159',
      stopCoord: { lat: 52.4068, lon: 16.9125 },
    };

    // 1. Nie rozpoczęta podróż → zawsze powtarza pierwotne zapytanie
    expect(
      resolveJourneyReplanRequest({
        journey: delayedJourney,
        disruption: missedTransferDisruption,
        isActiveJourney: false,
        nowMs: Date.parse('2026-12-16T15:40:00+01:00'),
      }),
    ).toEqual({ kind: 'repeat_original' });

    // 2. Podróż rozpoczęta, ale pierwszy pojazd jeszcze NIE odjechał (15:32 < 15:37) → powtarza pierwotne zapytanie
    expect(
      resolveJourneyReplanRequest({
        journey: delayedJourney,
        disruption: missedTransferDisruption,
        isActiveJourney: true,
        nowMs: Date.parse('2026-12-16T15:32:00+01:00'),
      }),
    ).toEqual({ kind: 'repeat_original' });

    // 3. Po odjeździe pierwszego pojazdu (15:40 >= 15:37), przyjazd na Bałtyk dopiero o 15:53 → departAt = 15:53
    const enRouteMissed = resolveJourneyReplanRequest({
      journey: delayedJourney,
      disruption: missedTransferDisruption,
      isActiveJourney: true,
      nowMs: Date.parse('2026-12-16T15:40:00+01:00'),
    });
    expect(enRouteMissed).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      departAtIso: '2026-12-16T15:53:00+01:00',
    });

    // 4. Gdy pasażer już jest na przystanku przesiadkowym (15:56 > 15:53) → departAt pominięte (od „Teraz”)
    const alreadyAtTransfer = resolveJourneyReplanRequest({
      journey: delayedJourney,
      disruption: missedTransferDisruption,
      isActiveJourney: true,
      nowMs: Date.parse('2026-12-16T15:56:00+01:00'),
    });
    expect(alreadyAtTransfer).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
    });
    if (alreadyAtTransfer.kind === 'from_stop_to_destination') {
      expect(alreadyAtTransfer.departAtIso).toBeUndefined();
    }

    // 5. Odwołany dalszy kurs (ride1) po odjeździe ride0: przyjazd ride0 (15:53) + 2 min dojścia = 15:55
    const canceledNextDisruption = {
      kind: 'canceled' as const,
      rideIndex: 1,
      legIndex: 3,
      line: '159',
      stopName: 'Bałtyk',
      stopCoord: { lat: 52.4069, lon: 16.9126 },
    };
    const canceledEnRoute = resolveJourneyReplanRequest({
      journey: delayedJourney,
      disruption: canceledNextDisruption,
      isActiveJourney: true,
      nowMs: Date.parse('2026-12-16T15:40:00+01:00'),
    });
    expect(canceledEnRoute).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      departAtIso: '2026-12-16T15:55:00+01:00',
    });
  });

  it('odtworzenie uwagi #4: brak pozycji w odpowiedzi refresh zostawia połączenie i meta bez zmian (bez refreshUnavailable) oraz zwraca matchedCount = 0 dla spóźnionej odpowiedzi', () => {
    const j1 = makeWalkAndTransferJourney();
    const j2: Journey = {
      ...j1,
      id: 'journey-other',
    };
    const t0 = Date.parse('2026-12-16T15:30:00+01:00');
    const t1 = Date.parse('2026-12-16T15:31:00+01:00');
    const prevMeta = new Map([
      [j1.id, createInitialJourneyLiveMeta(t0)],
      [j2.id, createInitialJourneyLiveMeta(t0)],
    ]);

    // Odpowiedź zawiera tylko j1 (bo np. j2 było już w locie z innego ekranu)
    const ride1 = j1.legs[1] as RideLeg;
    const ride2 = j1.legs[3] as RideLeg;
    const response: PlanRefreshResponse = {
      journeys: [
        {
          id: j1.id,
          found: true,
          rides: [
            makeRefreshedRide(ride1, {
              departAt: '2026-12-16T15:36:00+01:00',
              arriveAt: '2026-12-16T15:46:00+01:00',
              delayS: 60,
            }),
            makeRefreshedRide(ride2),
          ],
          missedTransferIndex: null,
          alerts: [],
        },
      ],
    };

    const merged = mergeJourneysListWithRefresh([j1, j2], response, t1, prevMeta);
    expect(merged.matchedCount).toBe(1);
    expect(merged.journeys[0]?.departAt).toBe('2026-12-16T15:34:00+01:00');
    expect(merged.metaById.get(j1.id)?.updatedAtMs).toBe(t1);
    expect(merged.metaById.get(j1.id)?.refreshUnavailable).toBe(false);

    // j2 nie było w odpowiedzi → zostaje bez zmian, NIE dostaje refreshUnavailable: true!
    expect(merged.journeys[1]).toBe(j2);
    expect(merged.metaById.get(j2.id)).toBe(prevMeta.get(j2.id));
    expect(merged.metaById.get(j2.id)?.refreshUnavailable).toBe(false);

    // Spóźniona odpowiedź z poprzedniego wyszukiwania (inne ID) → matchedCount === 0, nowa lista i jej meta bez zmian
    const staleOtherSearchResponse: PlanRefreshResponse = {
      journeys: [
        {
          id: 'old-search-journey',
          found: true,
          rides: [makeRefreshedRide(ride1)],
          missedTransferIndex: null,
          alerts: [],
        },
      ],
    };
    const mergedStale = mergeJourneysListWithRefresh(
      [j1, j2],
      staleOtherSearchResponse,
      t1 + 30_000,
      prevMeta,
    );
    expect(mergedStale.matchedCount).toBe(0);
    expect(mergedStale.journeys[0]).toBe(j1);
    expect(mergedStale.journeys[1]).toBe(j2);
    expect(mergedStale.metaById.get(j1.id)).toBe(prevMeta.get(j1.id));
    expect(mergedStale.metaById.get(j2.id)).toBe(prevMeta.get(j2.id));
  });

  it('odtworzenie uwagi #3 (runda 2): po przerwie w odświeżaniu (telefon w kieszeni) świeże realtime: true aktualizuje przyjazd i wykrywa straconą przesiadkę, a realtime: false nie cofa godzin', () => {
    const rideA = makeRideLeg({
      line: '13',
      from: 'Politechnika',
      to: 'Bałtyk',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:40:00+01:00',
      scheduledDepartAt: '2026-12-16T15:30:00+01:00',
      scheduledArriveAt: '2026-12-16T15:40:00+01:00',
      delayS: 0,
      realtime: true,
      ref: { tripId: 'trip-a', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 5 },
    });
    const rideB = makeRideLeg({
      line: '159',
      mode: 'bus',
      from: 'Bałtyk',
      to: 'Port Lotniczy Ławica',
      departAt: '2026-12-16T15:45:00+01:00',
      arriveAt: '2026-12-16T16:00:00+01:00',
      scheduledDepartAt: '2026-12-16T15:45:00+01:00',
      scheduledArriveAt: '2026-12-16T16:00:00+01:00',
      delayS: 0,
      realtime: true,
      ref: { tripId: 'trip-b', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 8 },
    });
    const journey: Journey = {
      id: 'j-pocket',
      departAt: rideA.departAt,
      arriveAt: rideB.arriveAt,
      durationS: 30 * 60,
      transfers: 1,
      walkM: 0,
      legs: [rideA, rideB],
      alerts: [],
    };

    // Merge 1 o 15:31 — wszystko o czasie, potem przerwa (telefon w kieszeni)
    const at1531 = Date.parse('2026-12-16T15:31:00+01:00');
    const first = mergeJourneyWithRefresh(
      journey,
      {
        id: journey.id,
        found: true,
        rides: [makeRefreshedRide(rideA), makeRefreshedRide(rideB)],
        missedTransferIndex: null,
        alerts: [],
      },
      at1531,
    );
    expect(first.meta.updatedAtMs).toBe(at1531);

    // Merge 2 dopiero o 15:42 ze świeżym realtime: true (a opóźnione do 15:50, przesiadka zerwana)
    const at1542 = Date.parse('2026-12-16T15:42:00+01:00');
    const afterPocket = mergeJourneyWithRefresh(
      first.journey,
      {
        id: journey.id,
        found: true,
        rides: [
          makeRefreshedRide(rideA, {
            arriveAt: '2026-12-16T15:50:00+01:00',
            delayS: 600,
            realtime: true,
          }),
          makeRefreshedRide(rideB),
        ],
        missedTransferIndex: 0,
        alerts: [],
      },
      at1542,
      first.meta,
    );
    expect((afterPocket.journey.legs[0] as RideLeg).arriveAt).toBe('2026-12-16T15:50:00+01:00');
    expect(afterPocket.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 0,
      stopName: 'Bałtyk',
      nextLine: '159',
    });

    // Gdy jednak po przerwie serwer wraca do rozkładu (realtime: false), nie cofamy wcześniejszych godzin opóźnionego kursu
    const delayedJourney: Journey = {
      ...journey,
      legs: [
        makeRideLeg({
          ...rideA,
          departAt: '2026-12-16T15:33:00+01:00',
          arriveAt: '2026-12-16T15:43:00+01:00',
          delayS: 180,
          realtime: true,
        }),
        rideB,
      ],
    };
    const staleMeta = createInitialJourneyLiveMeta(at1531);
    const afterEndedSchedule = mergeJourneyWithRefresh(
      delayedJourney,
      {
        id: journey.id,
        found: true,
        rides: [
          makeRefreshedRide(rideA, {
            departAt: '2026-12-16T15:30:00+01:00',
            arriveAt: '2026-12-16T15:40:00+01:00',
            delayS: null,
            realtime: false,
          }),
          makeRefreshedRide(rideB),
        ],
        missedTransferIndex: null,
        alerts: [],
      },
      Date.parse('2026-12-16T15:45:00+01:00'),
      staleMeta,
    );
    expect((afterEndedSchedule.journey.legs[0] as RideLeg).arriveAt).toBe(
      '2026-12-16T15:43:00+01:00',
    );
  });

  it('odtworzenie uwagi #1 (runda 2): resolveRepeatSearchTime zamienia minioną godzinę „Wybierz godzinę” na „Teraz” (nie na jutro), a przyszłą zachowuje', () => {
    const at1533 = Date.parse('2026-12-16T15:33:00+01:00');

    // Zapisana godzina 15:30 już minęła o 15:33 → przechodzi na „Teraz” (zamiast jutra 15:30)
    expect(
      resolveRepeatSearchTime({
        timeMode: 'custom',
        customTime: { hour: 15, minute: 30 },
        departAtIso: '2026-12-16T15:30:00+01:00',
        nowMs: at1533,
      }),
    ).toEqual({
      timeMode: 'now',
      customTime: { hour: 15, minute: 30 },
    });

    // Również bez zapisanego departAtIso (fallback) godzina 15:30 o 15:33 przechodzi na „Teraz”
    expect(
      resolveRepeatSearchTime({
        timeMode: 'custom',
        customTime: { hour: 15, minute: 30 },
        nowMs: at1533,
      }),
    ).toEqual({
      timeMode: 'now',
      customTime: { hour: 15, minute: 30 },
    });

    // Przyszła godzina 16:00 o 15:33 zostaje w trybie 'custom'
    expect(
      resolveRepeatSearchTime({
        timeMode: 'custom',
        customTime: { hour: 16, minute: 0 },
        departAtIso: '2026-12-16T16:00:00+01:00',
        nowMs: at1533,
      }),
    ).toEqual({
      timeMode: 'custom',
      customTime: { hour: 16, minute: 0 },
    });

    // Przyszła godzina jutrzejsza (08:00 wybrane o 22:00) zostaje 'custom' o 22:05
    expect(
      resolveRepeatSearchTime({
        timeMode: 'custom',
        customTime: { hour: 8, minute: 0 },
        departAtIso: '2026-12-17T08:00:00+01:00',
        nowMs: Date.parse('2026-12-16T22:05:00+01:00'),
      }),
    ).toEqual({
      timeMode: 'custom',
      customTime: { hour: 8, minute: 0 },
    });
  });

  it('odtworzenie uwagi #2 (runda 2): karta na liście używa resolveJourneyReplanForCard tak samo jak szczegóły i Mapa', () => {
    const base = makeWalkAndTransferJourney();
    const ride0 = base.legs[1] as RideLeg;
    const delayedJourney: Journey = {
      ...base,
      legs: [
        base.legs[0]!,
        {
          ...ride0,
          departAt: '2026-12-16T15:37:00+01:00',
          arriveAt: '2026-12-16T15:53:00+01:00',
          delayS: 480,
        },
        base.legs[2]!,
        base.legs[3]!,
        base.legs[4]!,
      ],
    };
    const disruption = {
      kind: 'missed_transfer' as const,
      rideIndex: 0,
      arrivingLegIndex: 1,
      nextLegIndex: 3,
      stopName: 'Bałtyk',
      nextLine: '159',
      stopCoord: { lat: 52.4068, lon: 16.9125 },
    };
    const destStop: StopGroup = {
      id: 'sg-lawica',
      name: 'Port Lotniczy Ławica',
      lat: 52.4139,
      lon: 16.8271,
      lines: ['159'],
    };

    const at1540 = Date.parse('2026-12-16T15:40:00+01:00');

    // Gdy ta karta jest aktywną podróżą po odjeździe → szuka od Bałtyku z departAt 15:53 i celem z aktywnej podróży
    expect(
      resolveJourneyReplanForCard({
        journey: delayedJourney,
        disruption,
        activeJourney: {
          journey: { id: delayedJourney.id },
          destinationPlace: { kind: 'stop', stop: destStop },
        },
        nowMs: at1540,
      }),
    ).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      departAtIso: '2026-12-16T15:53:00+01:00',
      toPlace: { kind: 'stop', stop: destStop },
    });

    // Gdy aktywna jest inna podróż (lub brak aktywnej) → powtarza zapisane zapytanie tej listy
    expect(
      resolveJourneyReplanForCard({
        journey: delayedJourney,
        disruption,
        activeJourney: {
          journey: { id: 'inna-podroz' },
          destinationPlace: { kind: 'stop', stop: destStop },
        },
        nowMs: at1540,
      }),
    ).toEqual({ kind: 'repeat_original' });
  });

  it('dopasowuje przystanek przesiadkowy po nazwie bez znaków diakrytycznych i rozstrzyga remisy po współrzędnych', () => {
    const stops: StopGroup[] = [
      { id: 's-far', name: 'Bałtyk', lat: 52.45, lon: 16.95, lines: ['1'] },
      { id: 's-near', name: 'Bałtyk', lat: 52.4068, lon: 16.9125, lines: ['13', '159'] },
      { id: 's-other', name: 'Bałtycka', lat: 52.41, lon: 16.92, lines: ['7'] },
    ];
    const matched = pickBestStopMatch(stops, 'Baltyk', { lat: 52.4069, lon: 16.9126 });
    expect(matched?.id).toBe('s-near');
  });

  it('odtworzenie uwagi #1 (runda 3): „Szukaj od nowa” przed pierwszym odjazdem rozpoczętej podróży A→B niesie zapamiętane zapytanie A→B zamiast późniejszego wyszukania C→D', () => {
    const base = makeWalkAndTransferJourney();
    const ride0 = base.legs[1] as RideLeg;
    const delayedJourney: Journey = {
      ...base,
      legs: [
        base.legs[0]!,
        {
          ...ride0,
          departAt: '2026-12-16T15:37:00+01:00',
          arriveAt: '2026-12-16T15:53:00+01:00',
          delayS: 480,
        },
        base.legs[2]!,
        base.legs[3]!,
        base.legs[4]!,
      ],
    };

    const stopA: StopGroup = {
      id: 'sg-politechnika',
      name: 'Politechnika',
      lat: 52.4045,
      lon: 16.9502,
      lines: ['13'],
    };
    const stopB: StopGroup = {
      id: 'sg-lawica',
      name: 'Port Lotniczy Ławica',
      lat: 52.4139,
      lon: 16.8271,
      lines: ['159'],
    };
    const contextAB = {
      from: { kind: 'stop' as const, stop: stopA },
      fromQuery: 'Politechnika',
      to: { kind: 'stop' as const, stop: stopB },
      toQuery: 'Port Lotniczy Ławica',
      timeMode: 'custom' as const,
      customTime: { hour: 15, minute: 30 },
      departAtIso: '2026-12-16T15:30:00+01:00',
    };

    const disruption = {
      kind: 'missed_transfer' as const,
      rideIndex: 0,
      arrivingLegIndex: 1,
      nextLegIndex: 3,
      stopName: 'Bałtyk',
      nextLine: '159',
      stopCoord: { lat: 52.4068, lon: 16.9125 },
    };

    // O 15:32 (przed odjazdem pierwszego kursu 15:37) aktywna podróż A→B z Mapy / szczegółów / karty
    // zwraca repeat_original z własnym searchContext A→B (niezależnie od tego, że na Planuj wyszukano już C→D).
    const at1532 = Date.parse('2026-12-16T15:32:00+01:00');
    const replanActive = resolveJourneyReplanRequest({
      journey: delayedJourney,
      disruption,
      isActiveJourney: true,
      nowMs: at1532,
      destinationPlace: contextAB.to,
      searchContext: contextAB,
    });
    expect(replanActive).toEqual({
      kind: 'repeat_original',
      searchContext: contextAB,
    });

    // Reguła minionej godziny z rundy 2 nadal obowiązuje dla przywracanego zapytania A→B (15:30 < 15:32 → 'now')
    if (replanActive.kind === 'repeat_original' && replanActive.searchContext) {
      expect(
        resolveRepeatSearchTime({
          timeMode: replanActive.searchContext.timeMode,
          customTime: replanActive.searchContext.customTime,
          departAtIso: replanActive.searchContext.departAtIso,
          nowMs: at1532,
        }),
      ).toEqual({
        timeMode: 'now',
        customTime: { hour: 15, minute: 30 },
      });
    }

    // Karta aktywnej podróży również niesie jej searchContext przed odjazdem
    const replanActiveCard = resolveJourneyReplanForCard({
      journey: delayedJourney,
      disruption,
      activeJourney: {
        journey: { id: delayedJourney.id },
        destinationPlace: contextAB.to,
        searchContext: contextAB,
      },
      nowMs: at1532,
    });
    expect(replanActiveCard).toEqual({
      kind: 'repeat_original',
      searchContext: contextAB,
    });

    // Niezaczęta podróż / karta innej podróży nie nadpisuje searchContext (korzysta z bieżącej listy jak dotąd)
    expect(
      resolveJourneyReplanRequest({
        journey: delayedJourney,
        disruption,
        isActiveJourney: false,
        nowMs: at1532,
        searchContext: contextAB,
      }),
    ).toEqual({ kind: 'repeat_original' });
  });

  it('macierz 12 przypadków (runda 3): odświeżanie i „Szukaj od nowa” dla 4 wejść × 3 momentów z zegarem z zewnątrz', () => {
    const stopA: StopGroup = {
      id: 'sg-a',
      name: 'Politechnika',
      lat: 52.4045,
      lon: 16.9502,
      lines: ['13'],
    };
    const stopD: StopGroup = {
      id: 'sg-d',
      name: 'Os. Sobieskiego',
      lat: 52.4631,
      lon: 16.912,
      lines: ['15'],
    };
    const contextAD = {
      from: { kind: 'stop' as const, stop: stopA },
      fromQuery: 'Politechnika',
      to: { kind: 'stop' as const, stop: stopD },
      toQuery: 'Os. Sobieskiego',
      timeMode: 'custom' as const,
      customTime: { hour: 15, minute: 25 },
      departAtIso: '2026-12-16T15:25:00+01:00',
    };

    const ride0 = makeRideLeg({
      line: '13',
      from: 'Politechnika',
      to: 'Bałtyk',
      departAt: '2026-12-16T15:30:00+01:00',
      arriveAt: '2026-12-16T15:40:00+01:00',
      scheduledDepartAt: '2026-12-16T15:30:00+01:00',
      scheduledArriveAt: '2026-12-16T15:40:00+01:00',
      ref: { tripId: 'm-r0', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 5 },
      path: [
        { lat: 52.4045, lon: 16.9502 },
        { lat: 52.4068, lon: 16.9125 },
      ],
    });
    const ride1 = makeRideLeg({
      line: '159',
      mode: 'bus',
      from: 'Bałtyk',
      to: 'Rondo Kaponiera',
      departAt: '2026-12-16T15:45:00+01:00',
      arriveAt: '2026-12-16T15:55:00+01:00',
      scheduledDepartAt: '2026-12-16T15:45:00+01:00',
      scheduledArriveAt: '2026-12-16T15:55:00+01:00',
      ref: { tripId: 'm-r1', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 4 },
      path: [
        { lat: 52.4068, lon: 16.9125 },
        { lat: 52.4079, lon: 16.9117 },
      ],
    });
    const ride2 = makeRideLeg({
      line: '15',
      from: 'Rondo Kaponiera',
      to: 'Os. Sobieskiego',
      departAt: '2026-12-16T16:00:00+01:00',
      arriveAt: '2026-12-16T16:15:00+01:00',
      scheduledDepartAt: '2026-12-16T16:00:00+01:00',
      scheduledArriveAt: '2026-12-16T16:15:00+01:00',
      ref: { tripId: 'm-r2', serviceDate: '2026-12-16', fromStopSequence: 1, toStopSequence: 10 },
      path: [
        { lat: 52.4079, lon: 16.9117 },
        { lat: 52.4631, lon: 16.912 },
      ],
    });

    const baseThreeRideJourney: Journey = {
      id: 'j-matrix-ad',
      departAt: '2026-12-16T15:28:00+01:00',
      arriveAt: '2026-12-16T16:17:00+01:00',
      durationS: 49 * 60,
      transfers: 2,
      walkM: 420,
      legs: [
        {
          kind: 'walk',
          from: 'Start',
          to: 'Politechnika',
          departAt: '2026-12-16T15:28:00+01:00',
          arriveAt: '2026-12-16T15:30:00+01:00',
          distanceM: 120,
          path: [{ lat: 52.404, lon: 16.95 }],
        },
        ride0,
        {
          kind: 'walk',
          from: 'Bałtyk (tramwaj)',
          to: 'Bałtyk (autobus)',
          departAt: '2026-12-16T15:40:00+01:00',
          arriveAt: '2026-12-16T15:42:00+01:00',
          distanceM: 100,
          path: [{ lat: 52.4068, lon: 16.9125 }],
        },
        ride1,
        {
          kind: 'walk',
          from: 'Rondo Kaponiera (autobus)',
          to: 'Rondo Kaponiera (tramwaj)',
          departAt: '2026-12-16T15:55:00+01:00',
          arriveAt: '2026-12-16T15:57:00+01:00',
          distanceM: 100,
          path: [{ lat: 52.4079, lon: 16.9117 }],
        },
        ride2,
        {
          kind: 'walk',
          from: 'Os. Sobieskiego',
          to: 'Cel',
          departAt: '2026-12-16T16:15:00+01:00',
          arriveAt: '2026-12-16T16:17:00+01:00',
          distanceM: 100,
          path: [{ lat: 52.4631, lon: 16.912 }],
        },
      ],
      alerts: [],
    };

    const activeState = {
      journey: { id: baseThreeRideJourney.id },
      destinationPlace: contextAD.to,
      searchContext: contextAD,
    };

    // === MOMENT 1: PRZED ODJAZDEM (15:27 < 15:30) ===
    const tBefore = Date.parse('2026-12-16T15:27:00+01:00');
    const mergedBefore = mergeJourneyWithRefresh(
      baseThreeRideJourney,
      {
        id: baseThreeRideJourney.id,
        found: true,
        rides: [
          makeRefreshedRide(ride0, {
            departAt: '2026-12-16T15:33:00+01:00',
            arriveAt: '2026-12-16T15:46:00+01:00',
            delayS: 360,
          }),
          makeRefreshedRide(ride1),
          makeRefreshedRide(ride2),
        ],
        missedTransferIndex: 0,
        alerts: [],
      },
      tBefore,
      createInitialJourneyLiveMeta(Date.parse('2026-12-16T15:25:00+01:00')),
    );
    expect(mergedBefore.journey.departAt).toBe('2026-12-16T15:31:00+01:00');
    expect(mergedBefore.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 0,
      stopName: 'Bałtyk',
      nextLine: '159',
    });

    const d1 = mergedBefore.meta.disruption!;
    // 1. Lista (nieaktywna) przed odjazdem
    expect(
      resolveJourneyReplanForCard({
        journey: mergedBefore.journey,
        disruption: d1,
        activeJourney: null,
        nowMs: tBefore,
      }),
    ).toEqual({ kind: 'repeat_original' });
    // 2. Szczegóły (nieaktywne) przed odjazdem
    expect(
      resolveJourneyReplanRequest({
        journey: mergedBefore.journey,
        disruption: d1,
        isActiveJourney: false,
        nowMs: tBefore,
      }),
    ).toEqual({ kind: 'repeat_original' });
    // 3. Mapa (aktywna podróż) przed odjazdem
    expect(
      resolveJourneyReplanRequest({
        journey: mergedBefore.journey,
        disruption: d1,
        isActiveJourney: true,
        nowMs: tBefore,
        destinationPlace: activeState.destinationPlace,
        searchContext: activeState.searchContext,
      }),
    ).toEqual({ kind: 'repeat_original', searchContext: contextAD });
    // 4. Trwająca podróż (aktywna karta / aktywne szczegóły) przed odjazdem
    expect(
      resolveJourneyReplanForCard({
        journey: mergedBefore.journey,
        disruption: d1,
        activeJourney: activeState,
        nowMs: tBefore,
      }),
    ).toEqual({ kind: 'repeat_original', searchContext: contextAD });

    // === MOMENT 2: W TRAKCIE PIERWSZEGO PRZEJAZDU (15:35 >= 15:30) ===
    const tDuringFirst = Date.parse('2026-12-16T15:35:00+01:00');
    const mergedDuringFirst = mergeJourneyWithRefresh(
      baseThreeRideJourney,
      {
        id: baseThreeRideJourney.id,
        found: true,
        rides: [
          makeRefreshedRide(ride0, {
            departAt: '2026-12-16T15:30:00+01:00',
            arriveAt: '2026-12-16T15:46:00+01:00',
            delayS: 360,
          }),
          makeRefreshedRide(ride1),
          makeRefreshedRide(ride2),
        ],
        missedTransferIndex: 0,
        alerts: [],
      },
      tDuringFirst,
      createInitialJourneyLiveMeta(Date.parse('2026-12-16T15:34:30+01:00')),
    );
    expect(mergedDuringFirst.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 0,
      stopName: 'Bałtyk',
    });

    const d2 = mergedDuringFirst.meta.disruption!;
    // 5. Lista (nieaktywna) w trakcie 1. przejazdu
    expect(
      resolveJourneyReplanForCard({
        journey: mergedDuringFirst.journey,
        disruption: d2,
        activeJourney: null,
        nowMs: tDuringFirst,
      }),
    ).toEqual({ kind: 'repeat_original' });
    // 6. Szczegóły (nieaktywne) w trakcie 1. przejazdu
    expect(
      resolveJourneyReplanRequest({
        journey: mergedDuringFirst.journey,
        disruption: d2,
        isActiveJourney: false,
        nowMs: tDuringFirst,
      }),
    ).toEqual({ kind: 'repeat_original' });
    // 7. Mapa (aktywna podróż) w trakcie 1. przejazdu → od Bałtyku do celu od 15:46
    expect(
      resolveJourneyReplanRequest({
        journey: mergedDuringFirst.journey,
        disruption: d2,
        isActiveJourney: true,
        nowMs: tDuringFirst,
        destinationPlace: activeState.destinationPlace,
        searchContext: activeState.searchContext,
      }),
    ).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      toPlace: contextAD.to,
      departAtIso: '2026-12-16T15:46:00+01:00',
    });
    // 8. Trwająca podróż (aktywna karta / aktywne szczegóły) w trakcie 1. przejazdu
    expect(
      resolveJourneyReplanForCard({
        journey: mergedDuringFirst.journey,
        disruption: d2,
        activeJourney: activeState,
        nowMs: tDuringFirst,
      }),
    ).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      toPlace: contextAD.to,
      departAtIso: '2026-12-16T15:46:00+01:00',
    });

    // === MOMENT 3: PO PRZESIADCE (15:50 — przesiadka 0 na Bałtyku już odbyta ze świeżym stanem 15:39:30; opóźnienie ride1 zrywa przesiadkę 1 na Kaponierze) ===
    const tAfterTransfer = Date.parse('2026-12-16T15:50:00+01:00');
    const freshBeforeAlightMeta = createInitialJourneyLiveMeta(
      Date.parse('2026-12-16T15:39:30+01:00'),
    );
    const mergedAfterTransfer = mergeJourneyWithRefresh(
      baseThreeRideJourney,
      {
        id: baseThreeRideJourney.id,
        found: true,
        rides: [
          // Serwer raportuje po fakcie opóźniony ride0 i missedTransferIndex: 0 → przesiadka 0 musi zostać pominięta!
          makeRefreshedRide(ride0, {
            arriveAt: '2026-12-16T15:50:00+01:00',
            delayS: 600,
          }),
          // Ride1 (w trakcie jazdy) łapie opóźnienie do 16:02 → zrywa przesiadkę 1 na Rondzie Kaponiera (ride2 o 16:00)
          makeRefreshedRide(ride1, {
            arriveAt: '2026-12-16T16:02:00+01:00',
            delayS: 420,
          }),
          makeRefreshedRide(ride2),
        ],
        missedTransferIndex: 0,
        alerts: [],
      },
      tAfterTransfer,
      freshBeforeAlightMeta,
    );
    // Zakończony ride0 nie został cofnięty ani nadpisany, a wykryta przesiadka to Kaponiera (rideIndex 1), nie Bałtyk (0)
    expect((mergedAfterTransfer.journey.legs[1] as RideLeg).arriveAt).toBe(
      '2026-12-16T15:40:00+01:00',
    );
    expect(mergedAfterTransfer.meta.disruption).toMatchObject({
      kind: 'missed_transfer',
      rideIndex: 1,
      stopName: 'Rondo Kaponiera',
      nextLine: '15',
    });

    const d3 = mergedAfterTransfer.meta.disruption!;
    // 9. Lista (nieaktywna) po przesiadce
    expect(
      resolveJourneyReplanForCard({
        journey: mergedAfterTransfer.journey,
        disruption: d3,
        activeJourney: null,
        nowMs: tAfterTransfer,
      }),
    ).toEqual({ kind: 'repeat_original' });
    // 10. Szczegóły (nieaktywne) po przesiadce
    expect(
      resolveJourneyReplanRequest({
        journey: mergedAfterTransfer.journey,
        disruption: d3,
        isActiveJourney: false,
        nowMs: tAfterTransfer,
      }),
    ).toEqual({ kind: 'repeat_original' });
    // 11. Mapa (aktywna podróż) po przesiadce → od Ronda Kaponiera do Os. Sobieskiego od 16:02
    expect(
      resolveJourneyReplanRequest({
        journey: mergedAfterTransfer.journey,
        disruption: d3,
        isActiveJourney: true,
        nowMs: tAfterTransfer,
        destinationPlace: activeState.destinationPlace,
        searchContext: activeState.searchContext,
      }),
    ).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Rondo Kaponiera',
      toPlace: contextAD.to,
      departAtIso: '2026-12-16T16:02:00+01:00',
    });
    // 12. Trwająca podróż (aktywna karta / aktywne szczegóły) po przesiadce
    expect(
      resolveJourneyReplanForCard({
        journey: mergedAfterTransfer.journey,
        disruption: d3,
        activeJourney: activeState,
        nowMs: tAfterTransfer,
      }),
    ).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Rondo Kaponiera',
      toPlace: contextAD.to,
      departAtIso: '2026-12-16T16:02:00+01:00',
    });
  });
});
