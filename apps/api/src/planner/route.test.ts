import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  ApiErrorResponseSchema,
  PlanResponseSchema,
  haversine,
  type LatLon,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import {
  FICTIONAL_MINI_GTFS_DIR,
  buildZipFromDir,
  buildZipFromEntries,
} from '../gtfs/importTestHelpers';
import { loadPlannerGraphFromDb } from './loader';
import {
  PlannerCache,
  filterAndSortTransitJourneys,
  sliceShapeForStops,
  warmupPlanner,
} from './route';
import type { PlannerJourney } from './types';

function makeTestConfig(demoNow = '2026-12-16T07:55:00+01:00'): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-secret-do-not-use-in-prod',
    demoMode: true,
    demoNow,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'off',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
  };
}

function makeFakeTransitJourney(opts: {
  tripId: string;
  fromStopId?: string;
  toStopId?: string;
  departAtMs: number;
  arriveAtMs: number;
  transfers: number;
  walkM?: number;
}): PlannerJourney {
  const fromStopId = opts.fromStopId ?? 'S1';
  const toStopId = opts.toStopId ?? 'S2';
  return {
    departAtMs: opts.departAtMs,
    arriveAtMs: opts.arriveAtMs,
    durationS: Math.round((opts.arriveAtMs - opts.departAtMs) / 1000),
    transfers: opts.transfers,
    walkM: opts.walkM ?? 0,
    legs: [
      {
        kind: 'ride',
        tripId: opts.tripId,
        serviceDate: '20261216',
        routeId: 'R1',
        line: '1',
        mode: 'tram',
        headsign: 'Cel',
        color: '#0066CC',
        shapeId: null,
        fromStopId,
        toStopId,
        fromStopSequence: 1,
        toStopSequence: 2,
        departAtMs: opts.departAtMs,
        arriveAtMs: opts.arriveAtMs,
        scheduledDepartAtMs: opts.departAtMs,
        scheduledArriveAtMs: opts.arriveAtMs,
        delayS: null,
        realtime: false,
        stops: [
          {
            stopId: fromStopId,
            stopGroupId: 'sg_1',
            stopName: 'Start',
            lat: 52.4,
            lon: 16.9,
            stopSequence: 1,
            arrivalAtMs: opts.departAtMs,
            departureAtMs: opts.departAtMs,
            scheduledArrivalAtMs: opts.departAtMs,
            scheduledDepartureAtMs: opts.departAtMs,
          },
          {
            stopId: toStopId,
            stopGroupId: 'sg_2',
            stopName: 'Cel',
            lat: 52.41,
            lon: 16.91,
            stopSequence: 2,
            arrivalAtMs: opts.arriveAtMs,
            departureAtMs: opts.arriveAtMs,
            scheduledArrivalAtMs: opts.arriveAtMs,
            scheduledDepartureAtMs: opts.arriveAtMs,
          },
        ],
      },
    ],
  };
}

describe('planner route (POST /v1/plan)', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupAppFromEntries(
    entries: Record<string, string>,
    options: { demoNow?: string; logLines?: string[] } = {},
  ) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-plan-'));
    const zipPath = path.join(tmpDir, 'test.zip');
    await buildZipFromEntries(entries, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const config = makeTestConfig(options.demoNow);
    const clock = createManualClock(Date.parse(config.demoNow));

    const logger = options.logLines
      ? {
          level: 'info' as const,
          stream: new Writable({
            write(chunk, _encoding, callback) {
              options.logLines!.push(chunk.toString('utf8'));
              callback();
            },
          }),
        }
      : false;

    const app = buildApp({ config, clock, db, logger });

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

    return { app, db, clock, tmpDir, groupByStopId };
  }

  async function setupMiniGtfsApp(options: { demoNow?: string; logLines?: string[] } = {}) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-plan-mini-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const config = makeTestConfig(options.demoNow);
    const clock = createManualClock(Date.parse(config.demoNow));

    const logger = options.logLines
      ? {
          level: 'info' as const,
          stream: new Writable({
            write(chunk, _encoding, callback) {
              options.logLines!.push(chunk.toString('utf8'));
              callback();
            },
          }),
        }
      : false;

    const app = buildApp({ config, clock, db, logger });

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

    return { app, db, clock, tmpDir, groupByStopId };
  }

  it('works without auth token (US 16), uses clock.now() when departAt omitted, returns valid PlanResponseSchema and repeatable IDs', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T07:55:00+01:00',
    });

    const fromId = groupByStopId('S1'); // Dworzec Demo
    const toId = groupByStopId('S5'); // Politechnika Demo

    const res1 = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: fromId },
        to: { type: 'stop', stopGroupId: toId },
      },
    });

    expect(res1.statusCode).toBe(200);
    const body1 = PlanResponseSchema.parse(res1.json());
    expect(body1.journeys.length).toBeGreaterThanOrEqual(2);
    expect(body1.journeys[0]!.departAt).toBe('2026-12-16T08:00:00+01:00');
    expect(body1.journeys[1]!.departAt).toBe('2026-12-16T08:20:00+01:00');

    // ID są różne między wynikami i powtarzalne dla identycznego zapytania
    const ids = new Set(body1.journeys.map((j) => j.id));
    expect(ids.size).toBe(body1.journeys.length);

    const res2 = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: fromId },
        to: { type: 'stop', stopGroupId: toId },
      },
    });
    const body2 = PlanResponseSchema.parse(res2.json());
    expect(body2.journeys.map((j) => j.id)).toEqual(body1.journeys.map((j) => j.id));
  });

  it('interprets non-Polish timezone offset in departAt accurately and formats response in Europe/Warsaw', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp();

    // 07:05:00Z = 08:05:00+01:00 -> omija kurs o 08:00, łapie kurs o 08:20
    const res = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('S1') },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
        departAt: '2026-12-16T07:05:00Z',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = PlanResponseSchema.parse(res.json());
    expect(body.journeys.length).toBeGreaterThanOrEqual(1);
    expect(body.journeys[0]!.departAt).toBe('2026-12-16T08:20:00+01:00');

    // To samo w strefie -05:00: 02:05:00-05:00 = 08:05:00+01:00
    const resEst = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('S1') },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
        departAt: '2026-12-16T02:05:00-05:00',
      },
    });
    expect(resEst.statusCode).toBe(200);
    const bodyEst = PlanResponseSchema.parse(resEst.json());
    expect(bodyEst.journeys[0]!.departAt).toBe('2026-12-16T08:20:00+01:00');
  });

  it('returns 404 NOT_FOUND for unknown stopGroupId and 400 VALIDATION for invalid body', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp();

    const res404From = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: 'sg_nieistniejacy' },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
      },
    });
    expect(res404From.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(res404From.json()).error.code).toBe('NOT_FOUND');

    const res404To = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('S1') },
        to: { type: 'stop', stopGroupId: 'sg_nieistniejacy' },
      },
    });
    expect(res404To.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(res404To.json()).error.code).toBe('NOT_FOUND');

    const res400 = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: '', lat: 999, lon: 16.9 },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
      },
    });
    expect(res400.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(res400.json()).error.code).toBe('VALIDATION');
  });

  it('returns 200 with empty journeys for date outside archive and for point far from Poznan', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp();

    const resOutOfRange = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('S1') },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
        departAt: '2027-06-01T12:00:00+02:00',
      },
    });
    expect(resOutOfRange.statusCode).toBe(200);
    expect(PlanResponseSchema.parse(resOutOfRange.json()).journeys).toEqual([]);

    const resFar = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: 'Warszawa', lat: 52.2297, lon: 21.0122 },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
        departAt: '2026-12-16T07:55:00+01:00',
      },
    });
    expect(resFar.statusCode).toBe(200);
    expect(PlanResponseSchema.parse(resFar.json()).journeys).toEqual([]);
  });

  it('handles midnight queries: after midnight (00:30) finds previous-day >24:00 trip, before midnight (23:50) finds night trip', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp();

    // W mini-GTFS T4_NIGHT z dnia 2026-12-16 jedzie S3 (25:10:00) -> S6 (25:25:00), czyli 01:10 -> 01:25 dnia 2026-12-17
    const resAfterMidnight = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('S3') },
        to: { type: 'stop', stopGroupId: groupByStopId('S6') },
        departAt: '2026-12-17T00:30:00+01:00',
      },
    });
    expect(resAfterMidnight.statusCode).toBe(200);
    const bodyAfter = PlanResponseSchema.parse(resAfterMidnight.json());
    expect(bodyAfter.journeys.length).toBeGreaterThanOrEqual(1);
    expect(bodyAfter.journeys[0]!.departAt).toBe('2026-12-17T01:10:00+01:00');
    expect(bodyAfter.journeys[0]!.arriveAt).toBe('2026-12-17T01:25:00+01:00');

    // Tuż przed północą 23:50 również łapie ten sam kurs nocny
    const resBeforeMidnight = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('S3') },
        to: { type: 'stop', stopGroupId: groupByStopId('S6') },
        departAt: '2026-12-16T23:50:00+01:00',
      },
    });
    expect(resBeforeMidnight.statusCode).toBe(200);
    const bodyBefore = PlanResponseSchema.parse(resBeforeMidnight.json());
    expect(bodyBefore.journeys.length).toBeGreaterThanOrEqual(1);
    expect(bodyBefore.journeys[0]!.departAt).toBe('2026-12-17T01:10:00+01:00');
  });

  it('provides walk-only variant for < 800 m (also without transit), uses label/stop names (never stopId), and handles same origin/destination', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp();

    // Dwa punkty oddalone o ~350 m w linii prostej, data poza archiwum (brak kursów) -> wariant pieszy nadal działa!
    const resWalkOnly = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: 'Dom', lat: 52.406, lon: 16.925 },
        to: { type: 'point', label: 'Uczelnia', lat: 52.409, lon: 16.925 },
        departAt: '2027-06-01T12:00:00+02:00',
      },
    });
    expect(resWalkOnly.statusCode).toBe(200);
    const bodyWalkOnly = PlanResponseSchema.parse(resWalkOnly.json());
    expect(bodyWalkOnly.journeys).toHaveLength(1);
    const walkJ = bodyWalkOnly.journeys[0]!;
    expect(walkJ.transfers).toBe(0);
    expect(walkJ.legs).toHaveLength(1);
    expect(walkJ.legs[0]!.kind).toBe('walk');
    expect(walkJ.legs[0]!.from).toBe('Dom');
    expect(walkJ.legs[0]!.to).toBe('Uczelnia');
    expect(walkJ.walkM).toBeGreaterThan(0);

    // Ten sam przystanek jako początek i koniec -> pojedynczy wariant pieszy 0 m, 0 s
    const s1Group = groupByStopId('S1');
    const resSameStop = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: s1Group },
        to: { type: 'stop', stopGroupId: s1Group },
        departAt: '2026-12-16T08:00:00+01:00',
      },
    });
    expect(resSameStop.statusCode).toBe(200);
    const bodySameStop = PlanResponseSchema.parse(resSameStop.json());
    expect(bodySameStop.journeys).toHaveLength(1);
    expect(bodySameStop.journeys[0]!.durationS).toBe(0);
    expect(bodySameStop.journeys[0]!.walkM).toBe(0);
    expect(bodySameStop.journeys[0]!.legs[0]!.from).toBe('Centrum, Peron A');
    expect(bodySameStop.journeys[0]!.legs[0]!.to).toBe('Centrum, Peron A');

    // Ten sam punkt (identyczne współrzędne) -> pojedynczy wariant pieszy 0 m, 0 s
    const resSamePoint = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: 'Start', lat: 52.406, lon: 16.925 },
        to: { type: 'point', label: 'Koniec', lat: 52.406, lon: 16.925 },
        departAt: '2026-12-16T08:00:00+01:00',
      },
    });
    expect(resSamePoint.statusCode).toBe(200);
    const bodySamePoint = PlanResponseSchema.parse(resSamePoint.json());
    expect(bodySamePoint.journeys).toHaveLength(1);
    expect(bodySamePoint.journeys[0]!.durationS).toBe(0);
    expect(bodySamePoint.journeys[0]!.walkM).toBe(0);

    // Punkt -> przystanek (dojście piesze w trasie z przejazdem) nie może zawierać stopId w nazwach
    const resPointToStop = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: 'Moja lokalizacja', lat: 52.4015, lon: 16.911 },
        to: { type: 'stop', stopGroupId: groupByStopId('S5') },
        departAt: '2026-12-16T07:55:00+01:00',
      },
    });
    expect(resPointToStop.statusCode).toBe(200);
    const bodyPointToStop = PlanResponseSchema.parse(resPointToStop.json());
    expect(bodyPointToStop.journeys.length).toBeGreaterThanOrEqual(1);
    const firstWalk = bodyPointToStop.journeys[0]!.legs[0]!;
    expect(firstWalk.kind).toBe('walk');
    expect(firstWalk.from).toBe('Moja lokalizacja');
    expect(firstWalk.to).toBe('Centrum, Peron A');
    expect(firstWalk.to).not.toBe('S1');
  });

  it('caps results to 5 journeys, eliminates duplicates and dominated journeys, and handles missing shapes', async () => {
    // Mała sieć: 7 kursów co 10 min (08:00..09:00), plus wolniejszy kurs o 08:00 z późniejszym przyjazdem (zdominowany!)
    // oraz brak shapes.txt dla części kursów.
    const entries: Record<string, string> = {
      'agency.txt':
        'agency_id,agency_name,agency_url,agency_timezone\n1,ZTM,https://ztm.poznan.pl,Europe/Warsaw\n',
      'calendar.txt':
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSVC1,1,1,1,1,1,1,1,20261215,20261223\n',
      'stops.txt': [
        'stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id',
        'A,A1,Przystanek A,52.4000,16.9000,A',
        'B,B1,Przystanek B,52.4150,16.9150,A',
        'C,C1,Przystanek C,52.4300,16.9300,A',
      ].join('\n'),
      'routes.txt': [
        'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color,route_text_color',
        'R1,1,10,A - C,,0,0066CC,FFFFFF',
        'R2,1,20,A - C wolna,,3,CC0000,FFFFFF',
      ].join('\n'),
      'trips.txt': [
        'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,wheelchair_accessible,brigade',
        'R1,SVC1,T1,C,0,SH1,1,1',
        'R2,SVC1,T_SLOW,C,0,,1,1', // brak shape_id, odjazd 08:00, przyjazd 08:25 -> zdominowany przez T1 (08:00 -> 08:15)
        'R1,SVC1,T2,C,0,,1,1', // brak shape_id -> fallback przez przystanki
        'R1,SVC1,T3,C,0,SH1,1,1',
        'R1,SVC1,T4,C,0,SH1,1,1',
        'R1,SVC1,T5,C,0,SH1,1,1',
        'R1,SVC1,T6,C,0,SH1,1,1',
        'R1,SVC1,T7,C,0,SH1,1,1',
      ].join('\n'),
      'stop_times.txt': [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type',
        'T1,08:00:00,08:00:00,A,1,,0,0',
        'T1,08:08:00,08:08:00,B,2,,0,0',
        'T1,08:15:00,08:15:00,C,3,,0,0',
        'T_SLOW,08:00:00,08:00:00,A,1,,0,0',
        'T_SLOW,08:12:00,08:12:00,B,2,,0,0',
        'T_SLOW,08:25:00,08:25:00,C,3,,0,0',
        'T2,08:10:00,08:10:00,A,1,,0,0',
        'T2,08:18:00,08:18:00,B,2,,0,0',
        'T2,08:25:00,08:25:00,C,3,,0,0',
        'T3,08:20:00,08:20:00,A,1,,0,0',
        'T3,08:28:00,08:28:00,B,2,,0,0',
        'T3,08:35:00,08:35:00,C,3,,0,0',
        'T4,08:30:00,08:30:00,A,1,,0,0',
        'T4,08:38:00,08:38:00,B,2,,0,0',
        'T4,08:45:00,08:45:00,C,3,,0,0',
        'T5,08:40:00,08:40:00,A,1,,0,0',
        'T5,08:48:00,08:48:00,B,2,,0,0',
        'T5,08:55:00,08:55:00,C,3,,0,0',
        'T6,08:50:00,08:50:00,A,1,,0,0',
        'T6,08:58:00,08:58:00,B,2,,0,0',
        'T6,09:05:00,09:05:00,C,3,,0,0',
        'T7,09:00:00,09:00:00,A,1,,0,0',
        'T7,09:08:00,09:08:00,B,2,,0,0',
        'T7,09:15:00,09:15:00,C,3,,0,0',
      ].join('\n'),
      'shapes.txt': [
        'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
        'SH1,52.4000,16.9000,1',
        'SH1,52.4075,16.9050,2',
        'SH1,52.4150,16.9150,3',
        'SH1,52.4225,16.9200,4',
        'SH1,52.4300,16.9300,5',
      ].join('\n'),
    };

    const { app, groupByStopId } = await setupAppFromEntries(entries);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('A') },
        to: { type: 'stop', stopGroupId: groupByStopId('C') },
        departAt: '2026-12-16T07:55:00+01:00',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = PlanResponseSchema.parse(res.json());
    expect(body.journeys).toHaveLength(5);
    expect(body.journeys.map((j) => j.departAt)).toEqual([
      '2026-12-16T08:00:00+01:00',
      '2026-12-16T08:10:00+01:00',
      '2026-12-16T08:20:00+01:00',
      '2026-12-16T08:30:00+01:00',
      '2026-12-16T08:40:00+01:00',
    ]);
    // Pierwszy kurs ma kształt z shapes.txt (5 punktów)
    const leg1 = body.journeys[0]!.legs[0]!;
    expect(leg1.kind).toBe('ride');
    if (leg1.kind === 'ride') {
      expect(leg1.line).toBe('10');
      expect(leg1.path.length).toBe(5);
    }
    // Drugi kurs (T2) nie ma shape_id -> fallback przez przystanki (3 punkty: A, B, C)
    const leg2 = body.journeys[1]!.legs[0]!;
    expect(leg2.kind).toBe('ride');
    if (leg2.kind === 'ride') {
      expect(leg2.path).toEqual([
        { lat: 52.4, lon: 16.9 },
        { lat: 52.415, lon: 16.915 },
        { lat: 52.43, lon: 16.93 },
      ]);
    }
  });

  it('filterAndSortTransitJourneys enforces exact duplicate and dominance rules', () => {
    const t = (mm: number) => Date.parse(`2026-12-16T08:${String(mm).padStart(2, '0')}:00+01:00`);

    const jFast = makeFakeTransitJourney({
      tripId: 'T_FAST',
      departAtMs: t(10),
      arriveAtMs: t(25),
      transfers: 0,
    });
    const jFastDup = makeFakeTransitJourney({
      tripId: 'T_FAST',
      departAtMs: t(10),
      arriveAtMs: t(25),
      transfers: 0,
    });
    // Zdominowane: wcześniejszy odjazd, późniejszy przyjazd, tyle samo przesiadek
    const jDom1 = makeFakeTransitJourney({
      tripId: 'T_DOM1',
      departAtMs: t(5),
      arriveAtMs: t(30),
      transfers: 0,
    });
    // Zdominowane: ten sam odjazd, ten sam przyjazd, więcej przesiadek
    const jDom2 = makeFakeTransitJourney({
      tripId: 'T_DOM2',
      departAtMs: t(10),
      arriveAtMs: t(25),
      transfers: 1,
    });
    // NIEzdominowane: odjeżdża wcześniej (08:05), ale przyjeżdża wcześniej (08:22)
    const jEarlierArr = makeFakeTransitJourney({
      tripId: 'T_EARLY',
      departAtMs: t(5),
      arriveAtMs: t(22),
      transfers: 1,
    });
    // NIEzdominowane: odjeżdża później (08:15), przyjeżdża później (08:30)
    const jLater = makeFakeTransitJourney({
      tripId: 'T_LATER',
      departAtMs: t(15),
      arriveAtMs: t(30),
      transfers: 0,
    });

    const result = filterAndSortTransitJourneys([
      jLater,
      jDom1,
      jFast,
      jFastDup,
      jDom2,
      jEarlierArr,
    ]);

    expect(result.map((j) => (j.legs[0]!.kind === 'ride' ? j.legs[0]!.tripId : ''))).toEqual([
      'T_EARLY',
      'T_FAST',
      'T_LATER',
    ]);
  });

  it('sliceShapeForStops handles loops/self-intersections monotonically and falls back when shape does not match', () => {
    // Kształt pętli: A -> B -> C -> B -> D (przechodzi dwukrotnie przez punkt B!)
    const loopShape: LatLon[] = [
      { lat: 52.4, lon: 16.9 }, // 0: A
      { lat: 52.402, lon: 16.9 }, // 1: B (pierwsze przejście)
      { lat: 52.404, lon: 16.902 }, // 2: C (pętla)
      { lat: 52.402, lon: 16.9 }, // 3: B (drugie przejście)
      { lat: 52.4, lon: 16.904 }, // 4: D
    ];

    // Przejazd z C -> B -> D musi wyciąć drugą część pętli (indeksy 2..4), a nie cofać się do indeksu 1
    const stops = [
      { lat: 52.404, lon: 16.902 },
      { lat: 52.402, lon: 16.9 },
      { lat: 52.4, lon: 16.904 },
    ];
    const sliced = sliceShapeForStops(loopShape, stops);
    expect(haversine(sliced[0]!, stops[0]!)).toBeLessThan(1);
    expect(haversine(sliced[sliced.length - 1]!, stops[stops.length - 1]!)).toBeLessThan(1);
    expect(sliced.length).toBeGreaterThanOrEqual(3);

    // Kształt daleko od przystanków -> fallback przez przystanki
    const farShape: LatLon[] = [
      { lat: 50.0, lon: 19.0 },
      { lat: 50.1, lon: 19.1 },
    ];
    const fallback = sliceShapeForStops(farShape, stops);
    expect(fallback).toEqual(stops);
  });

  it('caches graphs per date with LRU limit, deduplicates concurrent builds, and invalidates after GTFS re-import', async () => {
    const { db, tmpDir } = await setupMiniGtfsApp();

    const loadSpy = vi.fn((d: Database.Database, serviceDate: string) =>
      loadPlannerGraphFromDb(d, serviceDate),
    );
    const cache = new PlannerCache({ maxDays: 2, loadGraphFn: loadSpy });

    // Równoczesne żądania dla tej samej daty -> buduje graf tylko raz
    const [g1, g2, g3] = await Promise.all([
      cache.getGraph(db, '20261216'),
      cache.getGraph(db, '20261216'),
      cache.getGraph(db, '20261216'),
    ]);
    expect(g1).toBe(g2);
    expect(g2).toBe(g3);
    expect(loadSpy).toHaveBeenCalledTimes(1);

    // Limit dni LRU = 2
    await cache.getGraph(db, '20261217');
    await cache.getGraph(db, '20261218');
    expect(cache.getCachedDates()).toEqual(['20261217', '20261218']);

    // Ponowny import GTFS z innym znacznikiem w gtfs_meta unieważnia cache
    const zipPath2 = path.join(tmpDir, 'mini-reimport.zip');
    await buildZipFromDir(
      FICTIONAL_MINI_GTFS_DIR,
      zipPath2,
      new Date(Date.UTC(2026, 11, 15, 12, 0)),
    );
    await importGtfsFromZip(db, zipPath2);

    const gAfter = await cache.getGraph(db, '20261218');
    expect(gAfter).toBeDefined();
    expect(loadSpy).toHaveBeenCalledTimes(4);
  });

  it('never logs coordinates from POST /v1/plan request body', async () => {
    const logLines: string[] = [];
    const { app } = await setupMiniGtfsApp({ logLines });

    await warmupPlanner(app);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: 'Tajny punkt A', lat: 52.401234, lon: 16.912345 },
        to: { type: 'point', label: 'Tajny punkt B', lat: 52.405678, lon: 16.923456 },
        departAt: '2026-12-16T07:55:00+01:00',
      },
    });

    expect(res.statusCode).toBe(200);
    const allLogs = logLines.join('\n');
    expect(allLogs).not.toContain('52.401234');
    expect(allLogs).not.toContain('16.912345');
    expect(allLogs).not.toContain('52.405678');
    expect(allLogs).not.toContain('16.923456');
    expect(allLogs).not.toContain('Tajny punkt');
  });

  it('computes stopGroup-to-stopGroup walk-only distance from closest pair of platforms (< 800 m vs >= 800 m)', async () => {
    // Dwie grupy przystanków: G1 (słupki G1A i G1B) i G2 (słupek G2A).
    // Środki grup są > 800 m od siebie? Nie — G1A i G1B są 400 m od siebie (jedna grupa <= 500 m),
    // G1B jest 600 m od G2A (najbliższa para < 800 m), a G1A jest 1000 m od G2A.
    // Grupa G3 jest 900 m od G2A (>= 800 m -> brak wariantu pieszego).
    const entries: Record<string, string> = {
      'agency.txt':
        'agency_id,agency_name,agency_url,agency_timezone\n1,ZTM,https://ztm.poznan.pl,Europe/Warsaw\n',
      'calendar.txt':
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSVC1,1,1,1,1,1,1,1,20261215,20261223\n',
      'stops.txt': [
        'stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id',
        'G1A,1A,Węzeł Północ,52.4000,16.9000,A',
        'G1B,1B,Węzeł Północ,52.4036,16.9000,A', // ~400 m na północ od G1A -> ta sama grupa
        'G2A,2A,Węzeł Centrum,52.4090,16.9000,A', // ~600 m od G1B (< 800 m), ~1000 m od G1A
        'G3A,3A,Węzeł Daleko,52.4175,16.9000,A', // ~945 m od G2A (>= 800 m)
      ].join('\n'),
      'routes.txt':
        'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color,route_text_color\nR1,1,1,Linia 1,,0,0066CC,FFFFFF\n',
      'trips.txt':
        'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,wheelchair_accessible,brigade\n',
      'stop_times.txt':
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type\n',
    };

    const { app, groupByStopId } = await setupAppFromEntries(entries);
    const g1 = groupByStopId('G1A');
    expect(groupByStopId('G1B')).toBe(g1);
    const g2 = groupByStopId('G2A');
    const g3 = groupByStopId('G3A');

    // G1 -> G2: najbliższa para (G1B, G2A) ~600 m < 800 m -> jest wariant pieszy
    const resClose = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: g1 },
        to: { type: 'stop', stopGroupId: g2 },
        departAt: '2026-12-16T08:00:00+01:00',
      },
    });
    expect(resClose.statusCode).toBe(200);
    const closeBody = PlanResponseSchema.parse(resClose.json());
    expect(closeBody.journeys).toHaveLength(1);
    const walkLeg = closeBody.journeys[0]!.legs[0]!;
    expect(walkLeg.kind).toBe('walk');
    expect(walkLeg.from).toBe('Węzeł Północ');
    expect(walkLeg.to).toBe('Węzeł Centrum');
    // ~600 m * 1.3 = ~780 m (gdyby liczono od środka grupy, byłoby ~800 m w linii prostej)
    expect(closeBody.journeys[0]!.walkM).toBeLessThan(850);

    // G2 -> G3: ~945 m >= 800 m -> brak wariantu pieszego
    const resFar = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: g2 },
        to: { type: 'stop', stopGroupId: g3 },
        departAt: '2026-12-16T08:00:00+01:00',
      },
    });
    expect(resFar.statusCode).toBe(200);
    expect(PlanResponseSchema.parse(resFar.json()).journeys).toEqual([]);
  });

  it('T25: returns latest possible departure when dense feeder meets rare main line (>12 feeder trips)', async () => {
    // Gęsta linia dowozowa F1 z A do B: 20 kursów co 5 min od 11:00 do 12:35 (czas przejazdu 10 min)
    // oraz jeden późniejszy kurs o 14:40 -> 14:50.
    // Rzadka linia główna M1 z B do C: 13:00 -> 13:30 oraz 15:00 -> 15:30.
    // Zapytanie o 11:00 musi zwrócić wyjście 12:35 (nie 11:00 ani 11:55) dla przyjazdu 13:30
    // oraz drugie połączenie 14:40 -> 15:30 (bez utknięcia w 12 iteracjach).
    const tripsLines = [
      'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,wheelchair_accessible,brigade',
    ];
    const stopTimesLines = [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type',
    ];

    const fmtTime = (totalMin: number): string => {
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
    };

    // 20 kursów dowozowych 11:00, 11:05, ..., 12:35 (A -> B, 10 min)
    for (let i = 0; i < 20; i += 1) {
      const depMin = 11 * 60 + i * 5;
      const arrMin = depMin + 10;
      const tid = `F_${i}`;
      tripsLines.push(`RF,SVC1,${tid},Węzeł B,0,,1,1`);
      stopTimesLines.push(`${tid},${fmtTime(depMin)},${fmtTime(depMin)},SA,0,,0,0`);
      stopTimesLines.push(`${tid},${fmtTime(arrMin)},${fmtTime(arrMin)},SB,1,,1,0`);
    }
    // Dodatkowy kurs dowozowy na drugą falę: 14:40 -> 14:50
    tripsLines.push('RF,SVC1,F_LATE,Węzeł B,0,,1,1');
    stopTimesLines.push('F_LATE,14:40:00,14:40:00,SA,0,,0,0');
    stopTimesLines.push('F_LATE,14:50:00,14:50:00,SB,1,,1,0');

    // Dwa rzadkie kursy główne B -> C: 13:00 -> 13:30 i 15:00 -> 15:30
    tripsLines.push('RM,SVC1,M_1,Cel C,0,,1,1');
    stopTimesLines.push('M_1,13:00:00,13:00:00,SB,0,,0,0');
    stopTimesLines.push('M_1,13:30:00,13:30:00,SC,1,,1,0');

    tripsLines.push('RM,SVC1,M_2,Cel C,0,,1,1');
    stopTimesLines.push('M_2,15:00:00,15:00:00,SB,0,,0,0');
    stopTimesLines.push('M_2,15:30:00,15:30:00,SC,1,,1,0');

    const entries: Record<string, string> = {
      'agency.txt':
        'agency_id,agency_name,agency_url,agency_timezone\n1,ZTM,https://ztm.poznan.pl,Europe/Warsaw\n',
      'calendar.txt':
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSVC1,1,1,1,1,1,1,1,20261215,20261223\n',
      'stops.txt': [
        'stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id',
        'SA,A1,Start A,52.4000,16.9000,A',
        'SB,B1,Węzeł B,52.4200,16.9000,A',
        'SC,C1,Cel C,52.4400,16.9000,A',
      ].join('\n'),
      'routes.txt': [
        'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color,route_text_color',
        'RF,1,101,Dowozowa,,3,0066CC,FFFFFF',
        'RM,1,201,Główna,,3,CC0000,FFFFFF',
      ].join('\n'),
      'trips.txt': tripsLines.join('\n'),
      'stop_times.txt': stopTimesLines.join('\n'),
    };

    const { app, groupByStopId } = await setupAppFromEntries(entries);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: groupByStopId('SA') },
        to: { type: 'stop', stopGroupId: groupByStopId('SC') },
        departAt: '2026-12-16T11:00:00+01:00',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = PlanResponseSchema.parse(res.json());
    expect(body.journeys).toHaveLength(2);
    expect(body.journeys[0]!.departAt).toBe('2026-12-16T12:35:00+01:00');
    expect(body.journeys[0]!.arriveAt).toBe('2026-12-16T13:30:00+01:00');
    expect(body.journeys[0]!.transfers).toBe(1);

    expect(body.journeys[1]!.departAt).toBe('2026-12-16T14:40:00+01:00');
    expect(body.journeys[1]!.arriveAt).toBe('2026-12-16T15:30:00+01:00');
    expect(body.journeys[1]!.transfers).toBe(1);
  });

  it('T25: deduplicates and preserves up to 5 non-dominated journeys with unique repeatable IDs when multiple early feeders converge', async () => {
    // 15 kursów dowozowych co 5 min (08:00..09:10) i 5 kursów głównych co 20 min (08:30..09:50)
    // oraz 1 późniejszy kurs bezpośredni 09:05 -> 09:40.
    // Wynik musi mieć dokładnie 5 nie-zdominowanych połączeń o różnych, najpóźniejszych odjazdach
    // i unikalnych, powtarzalnych ID.
    const tripsLines = [
      'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,wheelchair_accessible,brigade',
    ];
    const stopTimesLines = [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type',
    ];
    const fmtTime = (totalMin: number): string => {
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
    };

    for (let i = 0; i < 15; i += 1) {
      const depMin = 8 * 60 + i * 5;
      const arrMin = depMin + 10;
      tripsLines.push(`RF,SVC1,FD_${i},B,0,,1,1`);
      stopTimesLines.push(`FD_${i},${fmtTime(depMin)},${fmtTime(depMin)},SA,0,,0,0`);
      stopTimesLines.push(`FD_${i},${fmtTime(arrMin)},${fmtTime(arrMin)},SB,1,,1,0`);
    }
    tripsLines.push('RF,SVC1,FD_LATE,B,0,,1,1');
    stopTimesLines.push('FD_LATE,09:35:00,09:35:00,SA,0,,0,0');
    stopTimesLines.push('FD_LATE,09:45:00,09:45:00,SB,1,,1,0');
    for (let i = 0; i < 5; i += 1) {
      const depMin = 8 * 60 + 30 + i * 20;
      const arrMin = depMin + 30;
      tripsLines.push(`RM,SVC1,MN_${i},C,0,,1,1`);
      stopTimesLines.push(`MN_${i},${fmtTime(depMin)},${fmtTime(depMin)},SB,0,,0,0`);
      stopTimesLines.push(`MN_${i},${fmtTime(arrMin)},${fmtTime(arrMin)},SC,1,,1,0`);
    }
    tripsLines.push('RD,SVC1,DIR_1,C,0,,1,1');
    stopTimesLines.push('DIR_1,09:05:00,09:05:00,SA,0,,0,0');
    stopTimesLines.push('DIR_1,09:40:00,09:40:00,SC,1,,1,0');

    const entries: Record<string, string> = {
      'agency.txt':
        'agency_id,agency_name,agency_url,agency_timezone\n1,ZTM,https://ztm.poznan.pl,Europe/Warsaw\n',
      'calendar.txt':
        'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSVC1,1,1,1,1,1,1,1,20261215,20261223\n',
      'stops.txt': [
        'stop_id,stop_code,stop_name,stop_lat,stop_lon,zone_id',
        'SA,A1,Start A,52.4000,16.9000,A',
        'SB,B1,Węzeł B,52.4200,16.9000,A',
        'SC,C1,Cel C,52.4400,16.9000,A',
      ].join('\n'),
      'routes.txt': [
        'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color,route_text_color',
        'RF,1,101,Dowozowa,,3,0066CC,FFFFFF',
        'RM,1,201,Główna,,3,CC0000,FFFFFF',
        'RD,1,301,Bezpośrednia,,0,009900,FFFFFF',
      ].join('\n'),
      'trips.txt': tripsLines.join('\n'),
      'stop_times.txt': stopTimesLines.join('\n'),
    };

    const { app, groupByStopId } = await setupAppFromEntries(entries);
    const payload = {
      from: { type: 'stop' as const, stopGroupId: groupByStopId('SA') },
      to: { type: 'stop' as const, stopGroupId: groupByStopId('SC') },
      departAt: '2026-12-16T08:00:00+01:00',
    };

    const res1 = await app.inject({ method: 'POST', url: '/v1/plan', payload });
    const res2 = await app.inject({ method: 'POST', url: '/v1/plan', payload });
    expect(res1.statusCode).toBe(200);
    const body1 = PlanResponseSchema.parse(res1.json());
    const body2 = PlanResponseSchema.parse(res2.json());

    expect(body1.journeys).toHaveLength(5);
    expect(body1.journeys.map((j) => j.id)).toEqual(body2.journeys.map((j) => j.id));
    expect(new Set(body1.journeys.map((j) => j.id)).size).toBe(5);

    // Oczekiwane najpóźniejsze wyjścia:
    // MN_0 (08:30 -> 09:00): najpóźniejszy FD to 08:15 (arr B 08:25, +5 min >= 60 s)
    // MN_1 (08:50 -> 09:20): najpóźniejszy FD to 08:35 (arr B 08:45)
    // MN_2 (09:10 -> 09:40): ZDOMINOWANY przez DIR_1 (09:05 -> 09:40, 0 przesiadek vs 08:55 -> 09:40, 1 przesiadka)!
    // DIR_1: 09:05 -> 09:40, 0 przesiadek
    // MN_3 (09:30 -> 10:00): najpóźniejszy FD to 09:10 (ostatni FD, arr B 09:20)
    // MN_4 (09:50 -> 10:20): najpóźniejszy FD to FD_LATE (09:35 -> 09:45)
    expect(
      body1.journeys.map((j) => [j.departAt.slice(11, 16), j.arriveAt.slice(11, 16), j.transfers]),
    ).toEqual([
      ['08:15', '09:00', 1],
      ['08:35', '09:20', 1],
      ['09:05', '09:40', 0],
      ['09:10', '10:00', 1],
      ['09:35', '10:20', 1],
    ]);
  });
});
