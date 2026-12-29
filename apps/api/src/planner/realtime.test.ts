import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ApiErrorResponseSchema,
  PlanRefreshResponseSchema,
  PlanResponseSchema,
  StopDeparturesResponseSchema,
  type RideLeg,
} from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import { gtfsTimeToEpochMs } from '../gtfs/importHelpers';
import { buildZipFromEntries } from '../gtfs/importTestHelpers';
import {
  buildLiveDelaySnapshot,
  createLiveDelayService,
  createRtSnapshotFromLiveSnapshot,
  decodeTripUpdatesFeed,
  encodeTripUpdatesFeed,
  type EncodeTripUpdateInput,
  type RtDelayProvider,
  type RtSnapshot,
} from '../rt';
import { buildPlannerGraph } from './graph';
import { loadPlannerNetworkFromDb } from './loader';
import { buildPlannerOverlay } from './overlay';
import { planRoutes } from './raptor';

function makeTestConfig(demoNow = '2026-12-16T08:00:00+01:00'): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-secret-do-not-use-in-prod',
    demoMode: true,
    demoNow,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'live',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
  };
}

function makeLiveSnapshot(tripUpdates: EncodeTripUpdateInput[], version = 'live:1'): RtSnapshot {
  const pb = encodeTripUpdatesFeed({
    timestampS: 1_797_957_600,
    tripUpdates,
  });
  const live = buildLiveDelaySnapshot(decodeTripUpdatesFeed(pb))!;
  return createRtSnapshotFromLiveSnapshot(live, version);
}

/**
 * Mała sieć do testów RT (w pełni syntetyczna, nie udaje rozkładu ZTM):
 * - Przystanki:
 *   - SA (Start A), SB1 (Węzeł B słupek 1), SB2 (Węzeł B słupek 2, ~120 m od SB1 -> dojście ~130 s), SC (Cel C), SD (Cel D)
 * - Linie:
 *   - L1 (SA -> SB1 -> SC)
 *   - L2 (SB1 -> SC)
 *   - L3 (SB2 -> SD)
 *   - LN (nocny kurs z D-1: 23:45 -> 23:58 SA -> SC, przekracza północ po opóźnieniu!)
 */
function buildSyntheticRtGtfsEntries(): Record<string, string> {
  return {
    'agency.txt':
      'agency_id,agency_name,agency_url,agency_timezone\n1,Test,https://example.test,Europe/Warsaw\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSVC1,1,1,1,1,1,1,1,20261215,20261223\n',
    'stops.txt': [
      'stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id',
      'SA,A1,Start A,52.4000,16.9000,A',
      'SB1,B1,Węzeł B,52.4100,16.9000,A',
      'SB2,B2,Węzeł B,52.4111,16.9000,A', // ~122 m na północ od SB1 (ta sama grupa <= 500 m, inny słupek!)
      'SC,C1,Cel C,52.4200,16.9000,A',
      'SD,D1,Cel D,52.4300,16.9000,A',
    ].join('\n'),
    'routes.txt': [
      'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color,route_text_color',
      'R1,1,11,Linia 11,,0,0066CC,FFFFFF',
      'R2,1,22,Linia 22,,3,CC0000,FFFFFF',
      'R3,1,33,Linia 33,,3,008844,FFFFFF',
      'RN,1,201,Nocna 201,,3,111111,FFFFFF',
    ].join('\n'),
    'trips.txt': [
      'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,wheelchair_accessible,brigade',
      'R1,SVC1,T1_0758,Cel C,0,,1,1',
      'R1,SVC1,T1_0802,Cel C,0,,1,1',
      'R1,SVC1,T1_0806,Cel C,0,,1,1',
      'R1,SVC1,T1_0815,Cel C,0,,1,1',
      'R2,SVC1,T2_0812,Cel C,0,,1,1',
      'R2,SVC1,T2_0820,Cel C,0,,1,1',
      'R3,SVC1,T3_0815,Cel D,0,,1,1',
      'R3,SVC1,T3_0830,Cel D,0,,1,1',
      'RN,SVC1,TN_2345,Cel C,0,,1,1',
    ].join('\n'),
    'stop_times.txt': [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type',
      // T1_0758: 07:58 -> 08:08 -> 08:20 (rozkładowo przed 08:00!)
      'T1_0758,07:58:00,07:58:00,SA,0,,0,0',
      'T1_0758,08:08:00,08:08:00,SB1,1,,0,0',
      'T1_0758,08:20:00,08:20:00,SC,2,,1,0',
      // T1_0802: 08:02 -> 08:11 -> 08:25
      'T1_0802,08:02:00,08:02:00,SA,0,,0,0',
      'T1_0802,08:11:00,08:11:00,SB1,1,,0,0',
      'T1_0802,08:25:00,08:25:00,SC,2,,1,0',
      // T1_0806: 08:06 -> 08:14 -> 08:28
      'T1_0806,08:06:00,08:06:00,SA,0,,0,0',
      'T1_0806,08:14:00,08:14:00,SB1,1,,0,0',
      'T1_0806,08:28:00,08:28:00,SC,2,,1,0',
      // T1_0815: 08:15 -> 08:23 -> 08:35
      'T1_0815,08:15:00,08:15:00,SA,0,,0,0',
      'T1_0815,08:23:00,08:23:00,SB1,1,,0,0',
      'T1_0815,08:35:00,08:35:00,SC,2,,1,0',
      // T2_0812: SB1 08:12 -> SC 08:18 (szybki łącznik)
      'T2_0812,08:12:00,08:12:00,SB1,0,,0,0',
      'T2_0812,08:18:00,08:18:00,SC,1,,1,0',
      // T2_0820: SB1 08:20 -> SC 08:26
      'T2_0820,08:20:00,08:20:00,SB1,0,,0,0',
      'T2_0820,08:26:00,08:26:00,SC,1,,1,0',
      // T3_0815: SB2 08:15 -> SD 08:25 (wymaga przejścia SB1 -> SB2 ~133 s + 60 s = ~193 s)
      'T3_0815,08:15:00,08:15:00,SB2,0,,0,0',
      'T3_0815,08:25:00,08:25:00,SD,1,,1,0',
      // T3_0830: SB2 08:30 -> SD 08:40
      'T3_0830,08:30:00,08:30:00,SB2,0,,0,0',
      'T3_0830,08:40:00,08:40:00,SD,1,,1,0',
      // TN_2345: 23:45 -> 23:55 -> 23:58 (z opóźnieniem +600 s staje się 23:55 -> 00:05 -> 00:08!)
      'TN_2345,23:45:00,23:45:00,SA,0,,0,0',
      'TN_2345,23:55:00,23:55:00,SB1,1,,0,0',
      'TN_2345,23:58:00,23:58:00,SC,2,,1,0',
    ].join('\n'),
  };
}

describe('T32: planner realtime expected times, overtaking, consistency, and /v1/plan/refresh', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupSyntheticApp(options: {
    demoNow?: string;
    initialSnapshot?: RtSnapshot;
    rtProvider?: RtDelayProvider;
  }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-t32-'));
    const zipPath = path.join(tmpDir, 'rt.zip');
    await buildZipFromEntries(buildSyntheticRtGtfsEntries(), zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    let currentSnap = options.initialSnapshot ?? makeLiveSnapshot([], 'live:init');
    const rtProvider: RtDelayProvider = options.rtProvider ?? {
      getSnapshot: () => currentSnap,
    };

    const demoNow = options.demoNow ?? '2026-12-16T08:00:00+01:00';
    const clock = createManualClock(Date.parse(demoNow));
    const app = buildApp({
      config: makeTestConfig(demoNow),
      clock,
      db,
      logger: false,
      rtProvider,
    });

    cleanups.push(async () => {
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const groupByStopId = (stopId: string): string => {
      const row = db.prepare('SELECT group_id FROM gtfs_stops WHERE stop_id = ?').get(stopId) as {
        group_id: string;
      };
      return row.group_id;
    };

    const setSnapshot = (next: RtSnapshot) => {
      currentSnap = next;
    };

    return { app, db, clock, groupByStopId, setSnapshot };
  }

  it('proposes delayed trip whose scheduled departure already passed and skips early, passed, and canceled trips', async () => {
    const snapshot = makeLiveSnapshot([
      // T1_0758 (rozkładowo 07:58 < 08:00): opóźniony +300 s -> 08:03 -> MUSI zostać zaproponowany!
      { tripId: 'T1_0758', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 300 }] },
      // T1_0802 (rozkładowo 08:02): już minął SA (zgłoszony na stop_sequence=1) -> NIE może być zaproponowany z SA!
      { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 60 }] },
      // T1_0806 (rozkładowo 08:06): odwołany -> NIE może być zaproponowany!
      { tripId: 'T1_0806', scheduleRelationship: 3, stopTimeUpdates: [] },
    ]);

    const { app, groupByStopId } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:00:00+01:00',
      initialSnapshot: snapshot,
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('SA') },
        to: { type: 'stop', stopGroupId: groupByStopId('SC') },
      },
    });
    expect(res.statusCode).toBe(200);
    const body = PlanResponseSchema.parse(res.json());
    expect(body.journeys.length).toBeGreaterThanOrEqual(2);

    // Pierwsze połączenie to opóźnione T1_0758 (08:03 -> 08:25, rozkładowo 07:58 -> 08:20)
    const first = body.journeys[0]!;
    const firstRide = first.legs[0] as RideLeg;
    expect(firstRide.kind).toBe('ride');
    expect(firstRide.ref).toEqual({
      tripId: 'T1_0758',
      serviceDate: '2026-12-16',
      fromStopSequence: 0,
      toStopSequence: 2,
    });
    expect(firstRide.departAt).toBe('2026-12-16T08:03:00+01:00');
    expect(firstRide.scheduledDepartAt).toBe('2026-12-16T07:58:00+01:00');
    expect(firstRide.arriveAt).toBe('2026-12-16T08:25:00+01:00');
    expect(firstRide.scheduledArriveAt).toBe('2026-12-16T08:20:00+01:00');
    expect(firstRide.delayS).toBe(300);
    expect(firstRide.realtime).toBe(true);
    expect(firstRide.stops[0]).toEqual({
      name: 'Start A',
      at: '2026-12-16T08:03:00+01:00',
      scheduledAt: '2026-12-16T07:58:00+01:00',
    });

    // T1_0802 (minął) i T1_0806 (odwołany) NIE mogą się pojawić; kolejny bezpośredni to T1_0815 z rozkładu
    const tripIds = body.journeys.flatMap((j) =>
      j.legs.filter((l) => l.kind === 'ride').map((l) => l.ref.tripId),
    );
    expect(tripIds).not.toContain('T1_0802');
    expect(tripIds).not.toContain('T1_0806');
    expect(tripIds).toContain('T1_0815');

    // Wczesny kurs (ujemne opóźnienie na trasie): zapytanie z SB1 o 08:10, gdy T1_0802 ma -180 s na SB1 (08:11 -> 08:08 < 08:10)
    const earlySnap = makeLiveSnapshot([
      { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: -180 }] },
    ]);
    const earlySetup = await setupSyntheticApp({
      demoNow: '2026-12-16T08:10:00+01:00',
      initialSnapshot: earlySnap,
    });
    const resEarly = await earlySetup.app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: earlySetup.groupByStopId('SB1') },
        to: { type: 'stop', stopGroupId: earlySetup.groupByStopId('SC') },
      },
    });
    const earlyTripIds = PlanResponseSchema.parse(resEarly.json()).journeys.flatMap((j) =>
      j.legs.filter((l) => l.kind === 'ride').map((l) => l.ref.tripId),
    );
    expect(earlyTripIds).not.toContain('T1_0802');
  });

  it('drops transfers broken by delay and proposes transfers rescued by delay', async () => {
    // Rozkładowo:
    // - T1_0802 (SA 08:02 -> SB1 08:11 -> SC 08:25)
    // - T2_0812 (SB1 08:12 -> SC 08:18): przesiadka 08:11 + 60s = 08:12 OK -> daje szybszy przyjazd 08:18!
    // Scenariusz 1: T1_0802 spóźnia się o +60 s (SB1 08:12), więc 08:12 + 60s = 08:13 > 08:12 -> przesiadka na T2_0812 ZERWANA!
    const brokenSnap = makeLiveSnapshot(
      [{ tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 60 }] }],
      'live:broken',
    );
    const { app, groupByStopId, setSnapshot } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:01:00+01:00',
      initialSnapshot: brokenSnap,
    });

    const resBroken = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('SA') },
        to: { type: 'stop', stopGroupId: groupByStopId('SC') },
      },
    });
    const brokenBody = PlanResponseSchema.parse(resBroken.json());
    const hasT1ToT2Broken = brokenBody.journeys.some((j) => {
      const rides = j.legs.filter((l) => l.kind === 'ride').map((l) => l.ref.tripId);
      return rides[0] === 'T1_0802' && rides[1] === 'T2_0812';
    });
    expect(hasT1ToT2Broken).toBe(false);

    // Scenariusz 2: T1_0802 spóźnia się o +60 s (SB1 08:12), ALE T2_0812 spóźnia się o +120 s (SB1 08:14 -> SC 08:20)!
    // Teraz 08:12 + 60s = 08:13 <= 08:14 -> przesiadka URATOWANA i daje przyjazd 08:20 (szybciej niż bezpośredni T1_0802 o 08:26)!
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 60 }] },
          { tripId: 'T2_0812', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 120 }] },
        ],
        'live:rescued',
      ),
    );

    const resRescued = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('SA') },
        to: { type: 'stop', stopGroupId: groupByStopId('SC') },
      },
    });
    const rescuedBody = PlanResponseSchema.parse(resRescued.json());
    const rescuedJourney = rescuedBody.journeys.find((j) => {
      const rides = j.legs.filter((l) => l.kind === 'ride').map((l) => l.ref.tripId);
      return rides[0] === 'T1_0802' && rides[1] === 'T2_0812';
    });
    expect(rescuedJourney).toBeDefined();
    expect(rescuedJourney!.arriveAt).toBe('2026-12-16T08:20:00+01:00');
  });

  it('handles overtaking trips on the same pattern (non-FIFO under delays) in both forward and backward RAPTOR', async () => {
    // T1_0802: SA 08:02 -> SB1 08:11 -> SC 08:25, dostaje +900 s na SC (stop_sequence=2) -> jedzie SA 08:02 -> SB1 08:11 -> SC 08:40
    // T1_0806: SA 08:06 -> SB1 08:14 -> SC 08:28 (punktualny, wyprzedza T1_0802 przed SC!)
    // T1_0758: SA 07:58 -> SB1 08:08 -> SC 08:20, dostaje +600 s na całej trasie -> SA 08:08 -> SB1 08:18 -> SC 08:30 (odwrócona kolejność z T1_0806!)
    const overtakingSnap = makeLiveSnapshot(
      [
        { tripId: 'T1_0758', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 600 }] },
        {
          tripId: 'T1_0802',
          stopTimeUpdates: [
            { stopSequence: 0, arrivalDelayS: 0 },
            { stopSequence: 2, arrivalDelayS: 900 },
          ],
        },
      ],
      'live:overtake',
    );

    const { db } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:00:00+01:00',
      initialSnapshot: overtakingSnap,
    });

    const network = loadPlannerNetworkFromDb(db, '20261216');
    const graph = buildPlannerGraph(network);
    const nowMs = Date.parse('2026-12-16T08:00:00+01:00');
    const overlay = buildPlannerOverlay(graph, overtakingSnap, nowMs);

    // Bezpośredni SA -> SC od 08:00:
    // - T1_0802 odjeżdża najwcześniej (08:02), ale przyjeżdża dopiero 08:40!
    // - T1_0806 odjeżdża 08:06 i przyjeżdża 08:28 (WYPRZEDZA T1_0802!)
    // - T1_0758 odjeżdża 08:08 i przyjeżdża 08:30.
    // Najlepszy wynik 0-przesiadkowy (maxTransfers=0) musi wybrać T1_0806 (08:06 -> 08:28), a NIE T1_0802!
    const directOnly = planRoutes(
      graph,
      {
        from: { type: 'stop', stopId: 'SA' },
        to: { type: 'stop', stopId: 'SC' },
        departAtMs: gtfsTimeToEpochMs('2026-12-16', 8 * 3600),
        maxTransfers: 0,
      },
      overlay,
    );
    expect(directOnly).toHaveLength(1);
    const ride = directOnly[0]!.legs[0]!;
    expect(ride.kind).toBe('ride');
    if (ride.kind === 'ride') {
      expect(ride.tripId).toBe('T1_0806');
      expect(ride.departAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 6 * 60));
      expect(ride.arriveAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 28 * 60));
    }
  });

  it('handles delayed trip crossing midnight from previous service day and does not leak delays to tomorrow', async () => {
    // O 00:02 dnia 2026-12-17 kurs TN_2345 z dnia rozkładowego 2026-12-16 (SB1 23:55 -> SC 23:58)
    // z opóźnieniem +600 s jedzie SB1 00:05 -> SC 00:08!
    const midnightSnap = makeLiveSnapshot(
      [{ tripId: 'TN_2345', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 600 }] }],
      'live:midnight',
    );
    const { app, groupByStopId } = await setupSyntheticApp({
      demoNow: '2026-12-17T00:02:00+01:00',
      initialSnapshot: midnightSnap,
    });

    const resMidnight = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('SB1') },
        to: { type: 'stop', stopGroupId: groupByStopId('SC') },
      },
    });
    expect(resMidnight.statusCode).toBe(200);
    const midnightBody = PlanResponseSchema.parse(resMidnight.json());
    const nightJourney = midnightBody.journeys[0]!;
    const nightRide = nightJourney.legs[0] as RideLeg;
    expect(nightRide.ref).toEqual({
      tripId: 'TN_2345',
      serviceDate: '2026-12-16',
      fromStopSequence: 1,
      toStopSequence: 2,
    });
    expect(nightRide.departAt).toBe('2026-12-17T00:05:00+01:00');
    expect(nightRide.scheduledDepartAt).toBe('2026-12-16T23:55:00+01:00');
    expect(nightRide.arriveAt).toBe('2026-12-17T00:08:00+01:00');
    expect(nightRide.delayS).toBe(600);
    expect(nightRide.realtime).toBe(true);

    // Zapytanie na jutro (2026-12-18 23:40) NIE używa dzisiejszego opóźnienia TN_2345
    const resTomorrow = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('SB1') },
        to: { type: 'stop', stopGroupId: groupByStopId('SC') },
        departAt: '2026-12-18T23:50:00+01:00',
      },
    });
    expect(resTomorrow.statusCode).toBe(200);
    const tomorrowBody = PlanResponseSchema.parse(resTomorrow.json());
    expect(tomorrowBody.journeys.length).toBeGreaterThanOrEqual(1);
    const tomorrowRide = tomorrowBody.journeys[0]!.legs[0] as RideLeg;
    expect(tomorrowRide.realtime).toBe(false);
    expect(tomorrowRide.delayS).toBeNull();
    expect(tomorrowRide.departAt).toBe('2026-12-18T23:55:00+01:00');
    expect(tomorrowRide.scheduledDepartAt).toBe('2026-12-18T23:55:00+01:00');
  });

  it('keeps journey.id stable when delays change and matches Departures hours for the same trip', async () => {
    const snap1 = makeLiveSnapshot(
      [{ tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 60 }] }],
      'live:v1',
    );
    const { app, groupByStopId, setSnapshot } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:00:00+01:00',
      initialSnapshot: snap1,
    });

    const saGroup = groupByStopId('SA');
    const scGroup = groupByStopId('SC');

    const resPlan1 = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: saGroup },
        to: { type: 'stop', stopGroupId: scGroup },
      },
    });
    const plan1 = PlanResponseSchema.parse(resPlan1.json());
    const j1 = plan1.journeys.find(
      (j) => j.transfers === 0 && j.legs[0]!.kind === 'ride' && j.legs[0]!.ref.tripId === 'T1_0802',
    )!;
    expect(j1).toBeDefined();
    const ride1 = j1.legs[0] as RideLeg;

    // Porównanie z Odjazdami dla tego samego przystanku i kursu
    const resDep = await app.inject({
      method: 'GET',
      url: `/v1/stops/${saGroup}/departures?limit=10`,
    });
    const depBody = StopDeparturesResponseSchema.parse(resDep.json());
    const matchingDep = depBody.departures.find(
      (d) => d.line === ride1.line && d.scheduledAt === ride1.scheduledDepartAt,
    );
    expect(matchingDep).toBeDefined();
    expect(matchingDep!.expectedAt).toBe(ride1.departAt);
    expect(matchingDep!.delayS).toBe(ride1.delayS);
    expect(matchingDep!.realtime).toBe(ride1.realtime);

    // Zmiana opóźnienia T1_0802 z +60 s (08:03->08:26) na +120 s (08:04->08:27, niezdominowane przez 08:06->08:28) -> id bez zmian!
    setSnapshot(
      makeLiveSnapshot(
        [{ tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 120 }] }],
        'live:v2',
      ),
    );
    const resPlan2 = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: saGroup },
        to: { type: 'stop', stopGroupId: scGroup },
      },
    });
    const plan2 = PlanResponseSchema.parse(resPlan2.json());
    const j2 = plan2.journeys.find(
      (j) => j.transfers === 0 && j.legs[0]!.kind === 'ride' && j.legs[0]!.ref.tripId === 'T1_0802',
    )!;
    expect(j2).toBeDefined();
    expect(j2.id).toBe(j1.id);
    expect(j2.departAt).toBe('2026-12-16T08:04:00+01:00');
    expect((j2.legs[0] as RideLeg).delayS).toBe(120);
  });

  it('POST /v1/plan/refresh returns updated times, detects missed transfer with exact walk+buffer, handles canceled and unknown trips', async () => {
    const snapInitial = makeLiveSnapshot(
      [
        // T1_0802 (SB1 08:11) -> przesiadka piesza SB1 -> SB2 (~122 m * 1.3 / 1.2 = 133 s) + 60 s = 193 s -> najwcześniej 08:14:13 <= T3_0815 (08:15:00) OK!
        { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 0 }] },
        { tripId: 'T3_0815', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 0 }] },
      ],
      'live:r1',
    );
    const { app, setSnapshot } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:00:00+01:00',
      initialSnapshot: snapInitial,
    });

    const refreshPayload = {
      journeys: [
        {
          id: 'j-transfer-walk',
          rides: [
            {
              tripId: 'T1_0802',
              serviceDate: '2026-12-16',
              fromStopSequence: 0,
              toStopSequence: 1,
            },
            {
              tripId: 'T3_0815',
              serviceDate: '2026-12-16',
              fromStopSequence: 0,
              toStopSequence: 1,
            },
          ],
        },
        {
          id: 'j-unknown',
          rides: [
            {
              tripId: 'DOES_NOT_EXIST',
              serviceDate: '2026-12-16',
              fromStopSequence: 0,
              toStopSequence: 1,
            },
          ],
        },
      ],
    };

    // 1. Przesiadka jeszcze możliwa (08:11 + 193 s = 08:14:13 <= 08:15:00), a nieznany kurs nie wywraca odpowiedzi
    const res1 = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: refreshPayload,
    });
    expect(res1.statusCode).toBe(200);
    const body1 = PlanRefreshResponseSchema.parse(res1.json());
    expect(body1.journeys).toHaveLength(2);
    expect(body1.journeys[0]!.id).toBe('j-transfer-walk');
    expect(body1.journeys[0]!.found).toBe(true);
    expect(body1.journeys[0]!.missedTransferIndex).toBeNull();
    expect(body1.journeys[0]!.rides[0]!.canceled).toBe(false);
    expect(body1.journeys[1]).toEqual({
      id: 'j-unknown',
      found: false,
      rides: [null],
      missedTransferIndex: null,
      alerts: [],
    });

    // 2. T1_0802 łapie +60 s (przyjazd na SB1 08:12:00 + 193 s = 08:15:13 > 08:15:00) -> missedTransferIndex = 0!
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 60 }] },
          { tripId: 'T3_0815', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 0 }] },
        ],
        'live:r2',
      ),
    );
    const res2 = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: refreshPayload,
    });
    expect(res2.statusCode).toBe(200);
    const body2 = PlanRefreshResponseSchema.parse(res2.json());
    expect(body2.journeys[0]!.found).toBe(true);
    expect(body2.journeys[0]!.missedTransferIndex).toBe(0);
    expect(body2.journeys[0]!.rides[0]!.arriveAt).toBe('2026-12-16T08:12:00+01:00');
    expect(body2.journeys[0]!.rides[0]!.scheduledArriveAt).toBe('2026-12-16T08:11:00+01:00');

    // 3. T3_0815 odwołany -> canceled=true i missedTransferIndex=0
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 0 }] },
          { tripId: 'T3_0815', scheduleRelationship: 3, stopTimeUpdates: [] },
        ],
        'live:r3',
      ),
    );
    const res3 = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: refreshPayload,
    });
    const body3 = PlanRefreshResponseSchema.parse(res3.json());
    expect(body3.journeys[0]!.rides[1]!.canceled).toBe(true);
    expect(body3.journeys[0]!.missedTransferIndex).toBe(0);

    // 4. Pasażer już jedzie pierwszym kursem (fromStopSequence=0 minięty, opóźnienie zgłoszone na stop_sequence=1):
    //    aktualne przybycie nadal się liczy, godzina odjazdu nie cofa się do rozkładu i wykrywa zerwaną przesiadkę!
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 120 }] },
          { tripId: 'T3_0815', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 0 }] },
        ],
        'live:r4',
      ),
    );
    const res4 = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: { journeys: [refreshPayload.journeys[0]!] },
    });
    expect(res4.statusCode).toBe(200);
    const body4 = PlanRefreshResponseSchema.parse(res4.json());
    expect(body4.journeys[0]!.missedTransferIndex).toBe(0);
    expect(body4.journeys[0]!.rides[0]!.departAt).toBe('2026-12-16T08:04:00+01:00');
    expect(body4.journeys[0]!.rides[0]!.scheduledDepartAt).toBe('2026-12-16T08:02:00+01:00');
    expect(body4.journeys[0]!.rides[0]!.arriveAt).toBe('2026-12-16T08:13:00+01:00');
    expect(body4.journeys[0]!.rides[0]!.delayS).toBe(120);
    expect(body4.journeys[0]!.rides[0]!.realtime).toBe(true);

    // 5. Kolejny kurs uciekł wcześniej (nextRide.fromStopPassed=true), gdy pasażer jeszcze nie dotarł -> missedTransferIndex = 0
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 0 }] },
          { tripId: 'T3_0815', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: -180 }] },
        ],
        'live:r5',
      ),
    );
    const res5 = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: { journeys: [refreshPayload.journeys[0]!] },
    });
    expect(res5.statusCode).toBe(200);
    expect(PlanRefreshResponseSchema.parse(res5.json()).journeys[0]!.missedTransferIndex).toBe(0);

    // 6. Walidacja wejścia (0 połączeń, >5 połączeń, toStopSequence <= fromStopSequence) -> 400 VALIDATION
    const resEmpty = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: { journeys: [] },
    });
    expect(resEmpty.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(resEmpty.json()).error.code).toBe('VALIDATION');

    const resTooMany = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: {
        journeys: Array.from({ length: 6 }, (_, i) => ({
          id: `j-${i}`,
          rides: [
            {
              tripId: 'T1_0802',
              serviceDate: '2026-12-16',
              fromStopSequence: 0,
              toStopSequence: 1,
            },
          ],
        })),
      },
    });
    expect(resTooMany.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(resTooMany.json()).error.code).toBe('VALIDATION');
  });

  it('swaps planner overlay cleanly when live GTFS-RT service refreshes in background', async () => {
    const realClock = createManualClock(Date.UTC(2026, 11, 22, 16, 0, 0));
    let currentDelayS = 120;

    const liveService = createLiveDelayService({
      url: 'http://127.0.0.1:1/trip_updates.pb',
      realClock,
      fetchImpl: async () => {
        const pb = encodeTripUpdatesFeed({
          timestampS: Math.floor(realClock.now() / 1000),
          tripUpdates: [
            {
              tripId: 'T1_0802',
              stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: currentDelayS }],
            },
          ],
        });
        return new Response(Buffer.from(pb), { status: 200 });
      },
    });
    cleanups.push(() => liveService.stop());

    const { app, groupByStopId } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:00:00+01:00',
      rtProvider: liveService,
    });

    const queryBody = {
      from: { type: 'stop', stopGroupId: groupByStopId('SA') },
      to: { type: 'stop', stopGroupId: groupByStopId('SC') },
    };

    // Pierwsze pobranie: +120 s
    expect(await liveService.refreshOnce()).toBe(true);
    const resA = await app.inject({ method: 'POST', url: '/v1/plan', payload: queryBody });
    const rideA = PlanResponseSchema.parse(resA.json()).journeys.find(
      (j) => j.transfers === 0 && j.legs[0]!.kind === 'ride' && j.legs[0]!.ref.tripId === 'T1_0802',
    )!.legs[0] as RideLeg;
    expect(rideA.delayS).toBe(120);

    // Kolejne pobranie po 30 s: +300 s -> nakładka podmieniona automatycznie
    realClock.advance(30_000);
    currentDelayS = 300;
    expect(await liveService.refreshOnce()).toBe(true);
    const resB = await app.inject({ method: 'POST', url: '/v1/plan', payload: queryBody });
    const rideB = PlanResponseSchema.parse(resB.json()).journeys.find(
      (j) => j.transfers === 0 && j.legs[0]!.kind === 'ride' && j.legs[0]!.ref.tripId === 'T1_0802',
    )!.legs[0] as RideLeg;
    expect(rideB.delayS).toBe(300);
    expect(rideB.departAt).toBe('2026-12-16T08:07:00+01:00');
  });

  it('POST /v1/plan/refresh keeps expected times after passing boarding/alighting stops without false missed transfer and keeps early stops monotonic', async () => {
    // Scenariusz z review: T1_0802 seq 0->1 (SA 08:02 -> SB1 08:11), T2_0812 seq 0->1 (SB1 08:12 -> SC 08:18)
    const snapBefore = makeLiveSnapshot(
      [
        { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 600 }] },
        { tripId: 'T2_0812', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 720 }] },
      ],
      'live:pass-1',
    );
    const { app, clock, setSnapshot, groupByStopId } = await setupSyntheticApp({
      demoNow: '2026-12-16T08:00:00+01:00',
      initialSnapshot: snapBefore,
    });

    const payload = {
      journeys: [
        {
          id: 'j-in-progress',
          rides: [
            {
              tripId: 'T1_0802',
              serviceDate: '2026-12-16',
              fromStopSequence: 0,
              toStopSequence: 1,
            },
            {
              tripId: 'T2_0812',
              serviceDate: '2026-12-16',
              fromStopSequence: 0,
              toStopSequence: 1,
            },
          ],
        },
      ],
    };

    // 1. O 08:00 przed ruszeniem: 08:12->08:21 i 08:24->08:30, przesiadka OK
    const res0 = await app.inject({ method: 'POST', url: '/v1/plan/refresh', payload });
    expect(res0.statusCode).toBe(200);
    const j0 = PlanRefreshResponseSchema.parse(res0.json()).journeys[0]!;
    expect(j0.missedTransferIndex).toBeNull();
    expect(j0.rides[0]!.departAt).toBe('2026-12-16T08:12:00+01:00');
    expect(j0.rides[0]!.arriveAt).toBe('2026-12-16T08:21:00+01:00');
    expect(j0.rides[1]!.departAt).toBe('2026-12-16T08:24:00+01:00');
    expect(j0.rides[1]!.arriveAt).toBe('2026-12-16T08:30:00+01:00');

    // 2. O 08:25 pasażer jedzie już drugim pojazdem (oba pojazdy minęły seq 0 -> zgłaszają seq 1):
    //    godziny nie mogą cofnąć się do rozkładu, a przesiadka (już odbyta!) ma missedTransferIndex: null
    clock.set(Date.parse('2026-12-16T08:25:00+01:00'));
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 600 }] },
          { tripId: 'T2_0812', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 720 }] },
        ],
        'live:pass-2',
      ),
    );
    const res1 = await app.inject({ method: 'POST', url: '/v1/plan/refresh', payload });
    expect(res1.statusCode).toBe(200);
    const j1 = PlanRefreshResponseSchema.parse(res1.json()).journeys[0]!;
    expect(j1.missedTransferIndex).toBeNull();
    expect(j1.rides[0]).toMatchObject({
      departAt: '2026-12-16T08:12:00+01:00',
      arriveAt: '2026-12-16T08:21:00+01:00',
      scheduledDepartAt: '2026-12-16T08:02:00+01:00',
      scheduledArriveAt: '2026-12-16T08:11:00+01:00',
      delayS: 600,
      realtime: true,
    });
    expect(j1.rides[1]).toMatchObject({
      departAt: '2026-12-16T08:24:00+01:00',
      arriveAt: '2026-12-16T08:30:00+01:00',
      scheduledDepartAt: '2026-12-16T08:12:00+01:00',
      scheduledArriveAt: '2026-12-16T08:18:00+01:00',
      delayS: 720,
      realtime: true,
    });

    // 3. Oba przystanki pierwszego odcinka już minięte (T1_0802 zgłasza już seq 2 +600):
    //    odcinek 1 nadal pokazuje 08:12->08:21, delayS: 600, realtime: true, a przesiadka nadal null
    setSnapshot(
      makeLiveSnapshot(
        [
          { tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 2, arrivalDelayS: 600 }] },
          { tripId: 'T2_0812', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 720 }] },
        ],
        'live:pass-3',
      ),
    );
    const res2 = await app.inject({ method: 'POST', url: '/v1/plan/refresh', payload });
    expect(res2.statusCode).toBe(200);
    const j2 = PlanRefreshResponseSchema.parse(res2.json()).journeys[0]!;
    expect(j2.missedTransferIndex).toBeNull();
    expect(j2.rides[0]).toMatchObject({
      departAt: '2026-12-16T08:12:00+01:00',
      arriveAt: '2026-12-16T08:21:00+01:00',
      delayS: 600,
      realtime: true,
    });
    expect(j2.rides[0]!.stops.map((s) => s.at)).toEqual([
      '2026-12-16T08:12:00+01:00',
      '2026-12-16T08:21:00+01:00',
    ]);

    // 4. Kurs przyspieszony z miniętym przystankiem wsiadania:
    //    T1_0802 (SA 08:02 -> SB1 08:11 -> SC 08:25) ma -720 s na seq 1 (SB1 07:59 < rozkładowe SA 08:02!):
    //    departAt <= arriveAt, stops niemalejące, a seq 1 NIE jest wypychany w górę do 08:02!
    clock.set(Date.parse('2026-12-16T07:58:00+01:00'));
    setSnapshot(
      makeLiveSnapshot(
        [{ tripId: 'T1_0802', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: -720 }] }],
        'live:pass-early',
      ),
    );
    const resEarly = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: {
        journeys: [
          {
            id: 'j-early',
            rides: [
              {
                tripId: 'T1_0802',
                serviceDate: '2026-12-16',
                fromStopSequence: 0,
                toStopSequence: 2,
              },
            ],
          },
        ],
      },
    });
    expect(resEarly.statusCode).toBe(200);
    const earlyRide = PlanRefreshResponseSchema.parse(resEarly.json()).journeys[0]!.rides[0]!;
    expect(earlyRide.departAt).toBe('2026-12-16T07:50:00+01:00');
    expect(earlyRide.arriveAt).toBe('2026-12-16T08:13:00+01:00');
    expect(earlyRide.delayS).toBe(-720);
    expect(earlyRide.realtime).toBe(true);
    expect(earlyRide.stops.map((s) => s.at)).toEqual([
      '2026-12-16T07:50:00+01:00',
      '2026-12-16T07:59:00+01:00',
      '2026-12-16T08:13:00+01:00',
    ]);
    for (let i = 1; i < earlyRide.stops.length; i += 1) {
      expect(Date.parse(earlyRide.stops[i]!.at)).toBeGreaterThanOrEqual(
        Date.parse(earlyRide.stops[i - 1]!.at),
      );
    }

    // 5. Mimo przewidywanej godziny na miniętym seq 0, planer i Odjazdy nadal traktują seq 0 jako passed
    //    (nie proponują T1_0802 z SA o 07:49, bo pojazd już minął SA!)
    clock.set(Date.parse('2026-12-16T07:49:00+01:00'));
    const planFromSA = PlanResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/plan',
          payload: {
            from: { type: 'stop', stopGroupId: groupByStopId('SA') },
            to: { type: 'stop', stopGroupId: groupByStopId('SC') },
          },
        })
      ).json(),
    );
    const plannedTrips = planFromSA.journeys.flatMap((j) =>
      j.legs.filter((l) => l.kind === 'ride').map((l) => l.ref.tripId),
    );
    expect(plannedTrips).not.toContain('T1_0802');

    const depFromSA = StopDeparturesResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/stops/${groupByStopId('SA')}/departures?limit=10`,
        })
      ).json(),
    );
    expect(depFromSA.departures.some((d) => d.scheduledAt === '2026-12-16T08:02:00+01:00')).toBe(
      false,
    );
  });
});
