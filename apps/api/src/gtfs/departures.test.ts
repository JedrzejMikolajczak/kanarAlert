import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiErrorResponseSchema, StopDeparturesResponseSchema } from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import {
  buildLiveDelaySnapshot,
  createRtSnapshotFromLiveSnapshot,
  decodeTripUpdatesFeed,
  encodeTripUpdatesFeed,
  type RtDelayProvider,
} from '../rt';
import type { GetTripStopDelay } from './departures';
import { importGtfsFromZip } from './import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from './importTestHelpers';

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

describe('gtfs departures', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupMiniGtfsApp(
    options: { demoNow?: string; getDelay?: GetTripStopDelay; rtProvider?: RtDelayProvider } = {},
  ) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-dep-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const config = makeTestConfig(options.demoNow);
    const clock = createManualClock(Date.parse(config.demoNow));
    const app = buildApp({
      config,
      clock,
      db,
      logger: false,
      getDelay: options.getDelay,
      rtProvider: options.rtProvider,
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

    return { app, db, clock, groupByStopId };
  }

  it('returns departures with delayS: null, realtime: false, keeps pickup_type=3, skips pickup_type=1 and last stop', async () => {
    const { app, db, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T08:05:00+01:00',
    });

    // Rynek (S3): T1_0800 o 08:10 (pickup_type=3 zostaje), T2_0812 o 08:12, T1_0820 o 08:30, T2_0830 o 08:30, T2_SPEC o 12:00 (exception_type=1), T4_NIGHT o 25:10
    const rynekId = groupByStopId('S3');
    const resRynek = await app.inject({
      method: 'GET',
      url: `/v1/stops/${rynekId}/departures?limit=5`,
    });
    expect(resRynek.statusCode).toBe(200);
    const rynekBody = StopDeparturesResponseSchema.parse(resRynek.json());
    expect(rynekBody.stop.name).toBe('Rynek');
    expect(rynekBody.departures).toHaveLength(5);
    expect(rynekBody.departures.map((d) => `${d.line}@${d.scheduledAt}`)).toEqual([
      '1@2026-12-16T08:10:00+01:00',
      '2@2026-12-16T08:12:00+01:00',
      '1@2026-12-16T08:30:00+01:00',
      '2@2026-12-16T08:30:00+01:00',
      '2@2026-12-16T12:00:00+01:00',
    ]);
    for (const dep of rynekBody.departures) {
      expect(dep.delayS).toBeNull();
      expect(dep.realtime).toBe(false);
      expect(dep.expectedAt).toBe(dep.scheduledAt);
    }

    // S7 (Mostowa): T2_0812 o 08:20 ma pickup_type=1 (pomijany!), T2_0830 o 08:38 ma pickup_type=0 (zostaje)
    const mostowaS7Id = groupByStopId('S7');
    const resMostowa = await app.inject({
      method: 'GET',
      url: `/v1/stops/${mostowaS7Id}/departures?limit=2`,
    });
    expect(resMostowa.statusCode).toBe(200);
    const mostowaBody = StopDeparturesResponseSchema.parse(resMostowa.json());
    expect(mostowaBody.departures[0]!.scheduledAt).toBe('2026-12-16T08:38:00+01:00');

    // Ostatni przystanek kursu pomijany nawet gdy pickup_type = 0 lub 3!
    // Politechnika Demo (S5) jest tylko ostatnim przystankiem w mini-GTFS. Zmieńmy pickup_type=0 na T1_0800 i pickup_type=3 na T1_0820.
    db.prepare(
      `UPDATE gtfs_stop_times SET pickup_type = 0 WHERE trip_id = 'T1_0800' AND stop_id = 'S5'`,
    ).run();
    db.prepare(
      `UPDATE gtfs_stop_times SET pickup_type = 3 WHERE trip_id = 'T1_0820' AND stop_id = 'S5'`,
    ).run();

    const politechnikaId = groupByStopId('S5');
    const resPol = await app.inject({
      method: 'GET',
      url: `/v1/stops/${politechnikaId}/departures`,
    });
    expect(resPol.statusCode).toBe(200);
    expect(StopDeparturesResponseSchema.parse(resPol.json()).departures).toEqual([]);
  });

  it('prefers stop_headsign over trip_headsign when non-empty', async () => {
    const { app, db, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T07:55:00+01:00',
    });

    db.prepare(
      `UPDATE gtfs_stop_times SET stop_headsign = 'Kierunek z przystanku'
       WHERE trip_id = 'T1_0800' AND stop_sequence = 0`,
    ).run();

    const centrumId = groupByStopId('S1');
    const res = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=2`,
    });
    expect(res.statusCode).toBe(200);
    const body = StopDeparturesResponseSchema.parse(res.json());
    // T1_0800 ma stop_headsign, T1_0820 ma pusty stop_headsign -> bierze trip_headsign
    expect(body.departures[0]!.headsign).toBe('Kierunek z przystanku');
    expect(body.departures[1]!.headsign).toBe('Politechnika Demo, przez Rynek');
  });

  it('shows previous service day trips (>24:00) after midnight', async () => {
    // Czwartek 2026-12-17 00:30 — kurs T4_NIGHT z dnia rozkładowego 2026-12-16 ma 24:50 na S1 i 25:10 na S3
    const { app, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-17T00:30:00+01:00',
    });

    const centrumId = groupByStopId('S1');
    const res = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=3`,
    });
    expect(res.statusCode).toBe(200);
    const body = StopDeparturesResponseSchema.parse(res.json());

    expect(body.departures.map((d) => `${d.line}@${d.scheduledAt}`)).toEqual([
      '201@2026-12-17T00:50:00+01:00',
      '1@2026-12-17T08:00:00+01:00',
      '1@2026-12-17T08:20:00+01:00',
    ]);
    expect(body.departures[0]!.mode).toBe('bus');
    expect(body.departures[0]!.headsign).toBe('Pętla Północ (nocny)');
  });

  it('reaches into the next service day before midnight when fewer than limit departures remain', async () => {
    // Środa 2026-12-16 23:55 — został tylko T4_NIGHT (24:50 -> 2026-12-17 00:50), więc limit=3 musi sięgnąć do czwartku 08:00 i 08:20
    const { app, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T23:55:00+01:00',
    });

    const centrumId = groupByStopId('S1');
    const res = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=3`,
    });
    expect(res.statusCode).toBe(200);
    const body = StopDeparturesResponseSchema.parse(res.json());
    expect(body.departures.map((d) => `${d.line}@${d.scheduledAt}`)).toEqual([
      '201@2026-12-17T00:50:00+01:00',
      '1@2026-12-17T08:00:00+01:00',
      '1@2026-12-17T08:20:00+01:00',
    ]);
  });

  it('returns empty list (not error) on last day of archive after last trip and outside archive range', async () => {
    const { app, clock, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-20T22:00:00+01:00',
    });

    const centrumId = groupByStopId('S1');

    // Ostatni dzień archiwum po ostatnim kursie (T1_WKND o 10:00)
    const resLastDay = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures`,
    });
    expect(resLastDay.statusCode).toBe(200);
    expect(StopDeparturesResponseSchema.parse(resLastDay.json()).departures).toEqual([]);

    // Data całkowicie spoza zakresu archiwum (archiwum 20261214..20261220)
    clock.set(Date.parse('2026-12-28T12:00:00+01:00'));
    const resOutOfRange = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures`,
    });
    expect(resOutOfRange.statusCode).toBe(200);
    expect(StopDeparturesResponseSchema.parse(resOutOfRange.json()).departures).toEqual([]);
  });

  it('returns 404 NOT_FOUND for unknown group, 400 VALIDATION for bad limit and malformed URL encoding', async () => {
    const { app, groupByStopId } = await setupMiniGtfsApp();

    const res404 = await app.inject({
      method: 'GET',
      url: '/v1/stops/sg_does_not_exist/departures',
    });
    expect(res404.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(res404.json()).error.code).toBe('NOT_FOUND');

    const centrumId = groupByStopId('S1');
    const resBadLimit = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=0`,
    });
    expect(resBadLimit.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(resBadLimit.json()).error.code).toBe('VALIDATION');

    // Luka z dziennika T04: błędnie zakodowana ścieżka ma zwracać format błędów z sekcji 5
    const resBadUrl = await app.inject({
      method: 'GET',
      url: '/v1/stops/%zz/departures',
    });
    expect(resBadUrl.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(resBadUrl.json()).error.code).toBe('VALIDATION');
  });

  it('supports T13 getDelay hook, including delayed trips whose scheduled time already passed', async () => {
    // 08:03 — kurs T1_0800 rozkładowo już odjechał o 08:00, ale z opóźnieniem +300 s odjeżdża o 08:05
    const { app, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T08:03:00+01:00',
      getDelay: (tripId, stopSequence) => {
        if (tripId === 'T1_0800' && stopSequence === 0) {
          return 300;
        }
        return null;
      },
    });

    const centrumId = groupByStopId('S1');
    const res = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=2`,
    });
    expect(res.statusCode).toBe(200);
    const body = StopDeparturesResponseSchema.parse(res.json());

    expect(body.departures[0]).toEqual({
      line: '1',
      mode: 'tram',
      headsign: 'Politechnika Demo, przez Rynek',
      scheduledAt: '2026-12-16T08:00:00+01:00',
      expectedAt: '2026-12-16T08:05:00+01:00',
      delayS: 300,
      realtime: true,
    });
    expect(body.departures[1]!.scheduledAt).toBe('2026-12-16T08:20:00+01:00');
    expect(body.departures[1]!.delayS).toBeNull();
    expect(body.departures[1]!.realtime).toBe(false);
  });

  it('does not lose future departures when >200 departures occurred in the past hour and getDelay returns null', async () => {
    const nowIso = '2026-12-16T07:00:00+01:00';
    const { app, db, groupByStopId } = await setupMiniGtfsApp({
      demoNow: nowIso,
      getDelay: () => null,
    });

    // Wstawiamy 220 kursów między 06:00:00 a 06:59:59 na S1 (Centrum, Peron A),
    // imitując gęsty węzeł typu Rondo Rataje (>200 odjazdów w ostatniej godzinie).
    const insertTrip = db.prepare(
      `INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign)
       VALUES (?, 'R1', 'SVC_WEEKDAY', 'Pętla Testowa')`,
    );
    const insertStopTime = db.prepare(
      `INSERT INTO gtfs_stop_times (
         trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s, pickup_type, drop_off_type
       ) VALUES (?, ?, ?, ?, ?, 0, 0)`,
    );

    const seedDenseHour = db.transaction(() => {
      for (let i = 0; i < 220; i += 1) {
        const tripId = `DENSE_PAST_${i}`;
        const depS = 6 * 3600 + i * 15; // 06:00:00 .. 06:54:45
        insertTrip.run(tripId);
        insertStopTime.run(tripId, 0, 'S1', depS, depS);
        insertStopTime.run(tripId, 1, 'S5', depS + 600, depS + 600);
      }
    });
    seedDenseHour();

    const centrumId = groupByStopId('S1');

    // Porównujemy wynik z getDelay: () => null z wynikiem aplikacji bez hooka na tej samej bazie.
    const appNoHook = buildApp({
      config: makeTestConfig(nowIso),
      clock: createManualClock(Date.parse(nowIso)),
      db,
      logger: false,
    });
    cleanups.push(() => appNoHook.close());

    const resWithHook = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=20`,
    });
    const resWithoutHook = await appNoHook.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=20`,
    });

    expect(resWithHook.statusCode).toBe(200);
    expect(resWithoutHook.statusCode).toBe(200);

    const bodyWithHook = StopDeparturesResponseSchema.parse(resWithHook.json());
    const bodyWithoutHook = StopDeparturesResponseSchema.parse(resWithoutHook.json());

    expect(bodyWithHook.departures[0]!.scheduledAt).toBe('2026-12-16T08:00:00+01:00');
    expect(bodyWithHook).toEqual(bodyWithoutHook);
  });

  it('T32: excludes canceled, passed, and skipped departures and does not leak today delays to next day', async () => {
    const feedTs = 1_797_957_600;
    const pb = encodeTripUpdatesFeed({
      timestampS: feedTs,
      tripUpdates: [
        // T1_0800 (08:00 na S1, 08:10 na S3): odwołany
        { tripId: 'T1_0800', scheduleRelationship: 3, stopTimeUpdates: [] },
        // T1_0820 (08:20 na S1, 08:30 na S3): pojazd jest już na stop_sequence=1 (minął S1!)
        { tripId: 'T1_0820', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 120 }] },
        // T4_NIGHT (24:50 na S1 -> 00:50 następnego dnia): opóźniony o +180 s
        { tripId: 'T4_NIGHT', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 180 }] },
      ],
    });
    const liveSnap = buildLiveDelaySnapshot(decodeTripUpdatesFeed(pb))!;
    const rtSnap = createRtSnapshotFromLiveSnapshot(liveSnap, 'live:dep-test');
    const rtProvider: RtDelayProvider = { getSnapshot: () => rtSnap };

    // 07:55: T1_0800 odwołany, T1_0820 już minął S1 -> na S1 pierwszym odjazdem zostaje nocny T4_NIGHT (z rozkładu, bo > 120 min!)
    const { app, clock, groupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T07:55:00+01:00',
      rtProvider,
    });

    const s1Group = groupByStopId('S1');
    const resMorning = await app.inject({
      method: 'GET',
      url: `/v1/stops/${s1Group}/departures?limit=2`,
    });
    expect(resMorning.statusCode).toBe(200);
    const bodyMorning = StopDeparturesResponseSchema.parse(resMorning.json());
    expect(bodyMorning.departures[0]).toMatchObject({
      line: '201',
      scheduledAt: '2026-12-17T00:50:00+01:00',
      expectedAt: '2026-12-17T00:50:00+01:00',
      delayS: null,
      realtime: false,
    });

    // O 23:55 T4_NIGHT (00:50) rusza za 55 min (<= 120 min -> dostaje +180 s),
    // a jutrzejsze T1_0800 i T1_0820 (08:00, 08:20) są > 120 min dalej -> NIE dostają odwołania/minięcia z dziś!
    clock.set(Date.parse('2026-12-16T23:55:00+01:00'));
    const resLate = await app.inject({
      method: 'GET',
      url: `/v1/stops/${s1Group}/departures?limit=3`,
    });
    expect(resLate.statusCode).toBe(200);
    const bodyLate = StopDeparturesResponseSchema.parse(resLate.json());
    expect(bodyLate.departures).toHaveLength(3);
    expect(bodyLate.departures[0]).toMatchObject({
      line: '201',
      scheduledAt: '2026-12-17T00:50:00+01:00',
      expectedAt: '2026-12-17T00:53:00+01:00',
      delayS: 180,
      realtime: true,
    });
    expect(bodyLate.departures[1]).toMatchObject({
      line: '1',
      scheduledAt: '2026-12-17T08:00:00+01:00',
      expectedAt: '2026-12-17T08:00:00+01:00',
      delayS: null,
      realtime: false,
    });
    expect(bodyLate.departures[2]).toMatchObject({
      line: '1',
      scheduledAt: '2026-12-17T08:20:00+01:00',
      expectedAt: '2026-12-17T08:20:00+01:00',
      delayS: null,
      realtime: false,
    });
  });
});
