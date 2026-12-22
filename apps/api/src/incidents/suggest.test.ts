import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { ApiErrorResponseSchema, ReportSuggestionsResponseSchema } from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import type { GetTripStopDelay } from '../gtfs/departures';
import { importGtfsFromZip } from '../gtfs/import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../gtfs/importTestHelpers';

function makeTestConfig(demoNow = '2026-12-16T08:11:00+01:00'): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-suggest-secret-32-chars-min',
    demoMode: true,
    demoNow,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'off',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
  };
}

describe('POST /v1/report-suggestions', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupMiniGtfsApp(
    options: {
      demoNow?: string;
      getDelay?: GetTripStopDelay;
      logger?: Parameters<typeof buildApp>[0]['logger'];
    } = {},
  ) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-sug-'));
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
      logger: options.logger ?? false,
      getDelay: options.getDelay,
    });

    cleanups.push(async () => {
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const stopGroupByStopId = (stopId: string) =>
      db
        .prepare(
          `SELECT g.id, g.name, g.lat, g.lon
           FROM gtfs_stops s
           JOIN gtfs_stop_groups g ON g.id = s.group_id
           WHERE s.stop_id = ?`,
        )
        .get(stopId) as { id: string; name: string; lat: number; lon: number };

    return { app, db, clock, stopGroupByStopId };
  }

  it('returns stop: null when no stop group is within 300 m', async () => {
    const { app } = await setupMiniGtfsApp();

    // Daleko od przystanków z mini-GTFS (wszystkie w okolicach 52.40–52.42, 16.91–16.95)
    const res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: 52.5, lon: 17.1 },
    });

    expect(res.statusCode).toBe(200);
    const body = ReportSuggestionsResponseSchema.parse(res.json());
    expect(body).toEqual({
      stop: null,
      lines: [],
      suggestedLine: null,
    });
  });

  it('includes past departures (-3 min) and upcoming departures (+10 min) and resolves ties deterministically', async () => {
    // Na Rynku (S3): T1_0800 (linia 1) odjeżdża o 08:10:00, T2_0812 (linia 2) odjeżdża o 08:12:00.
    // O 08:11:00: |08:10 - 08:11| = 60 s (przeszłość), |08:12 - 08:11| = 60 s (przyszłość).
    // Remis wartości bezwzględnej: wygrywa nadchodzący (linia 2)!
    const { app, clock, stopGroupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T08:11:00+01:00',
    });
    const rynek = stopGroupByStopId('S3');

    const resTie = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: rynek.lat, lon: rynek.lon },
    });
    expect(resTie.statusCode).toBe(200);
    const tieBody = ReportSuggestionsResponseSchema.parse(resTie.json());
    expect(tieBody.stop?.id).toBe(rynek.id);
    expect(tieBody.suggestedLine).toBe('2');
    expect(tieBody.lines.map((item) => item.line)).toEqual(['2', '1']);
    // Stop nie może zawierać distanceM
    expect('distanceM' in (tieBody.stop as Record<string, unknown>)).toBe(false);

    // O 08:10:30: |08:10 - 08:10:30| = 30 s (przeszłość) < |08:12 - 08:10:30| = 90 s (przyszłość)
    // Najbliższy co do wartości bezwzględnej to linia 1 (odjazd z przeszłości!)
    clock.set(Date.parse('2026-12-16T08:10:30+01:00'));
    const resPastCloser = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: rynek.lat, lon: rynek.lon },
    });
    expect(resPastCloser.statusCode).toBe(200);
    const pastCloserBody = ReportSuggestionsResponseSchema.parse(resPastCloser.json());
    expect(pastCloserBody.suggestedLine).toBe('1');
    expect(pastCloserBody.lines.map((item) => item.line)).toEqual(['1', '2']);

    // O 08:15:01: 08:12 jest 3 min 1 s w przeszłości (poza oknem -3 min), a następny odjazd o 08:30 (+14m59s > +10m)
    // Przystanek w zasięgu, ale brak odjazdów w oknie -> stop wypełniony, lines: [], suggestedLine: null
    clock.set(Date.parse('2026-12-16T08:15:01+01:00'));
    const resEmptyWindow = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: rynek.lat, lon: rynek.lon },
    });
    expect(resEmptyWindow.statusCode).toBe(200);
    const emptyBody = ReportSuggestionsResponseSchema.parse(resEmptyWindow.json());
    expect(emptyBody.stop?.id).toBe(rynek.id);
    expect(emptyBody.lines).toEqual([]);
    expect(emptyBody.suggestedLine).toBeNull();
  });

  it('deduplicates (line, headsign) pairs in lines list', async () => {
    const { app, db, stopGroupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T08:10:00+01:00',
    });
    const rynek = stopGroupByStopId('S3');

    // Dodajemy drugi kurs tej samej linii 1 z tym samym kierunkiem w oknie (+5 min),
    // oraz trzeci kurs linii 1 z innym kierunkiem (+7 min),
    // żeby zweryfikować deduplikację pary (line, headsign) przy zachowaniu różnych kierunków.
    db.prepare(
      `INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign, direction_id)
       VALUES
         ('T1_DUP', 'R1', 'SVC_WEEKDAY', 'Politechnika Demo, przez Rynek', 0),
         ('T1_REV', 'R1', 'SVC_WEEKDAY', 'Dworzec Główny Demo', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO gtfs_stop_times (trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s, pickup_type, drop_off_type)
       VALUES
         ('T1_DUP', 1, 'S3', 29700, 29700, 0, 0),
         ('T1_DUP', 2, 'S5', 30000, 30000, 0, 0),
         ('T1_REV', 1, 'S3', 29820, 29820, 0, 0),
         ('T1_REV', 2, 'S1', 30120, 30120, 0, 0)`,
    ).run();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: rynek.lat, lon: rynek.lon },
    });
    expect(res.statusCode).toBe(200);
    const body = ReportSuggestionsResponseSchema.parse(res.json());
    const line1SameHeadsign = body.lines.filter(
      (item) => item.line === '1' && item.headsign === 'Politechnika Demo, przez Rynek',
    );
    const line1OtherHeadsign = body.lines.filter(
      (item) => item.line === '1' && item.headsign === 'Dworzec Główny Demo',
    );
    expect(line1SameHeadsign).toHaveLength(1);
    expect(line1OtherHeadsign).toHaveLength(1);
    expect(body.suggestedLine).toBe('1');
  });

  it('handles after-midnight departures from previous service day (25:10:00)', async () => {
    // T4_NIGHT z 2026-12-16 (WEEKDAY) ma odjazd z Rynku (S3) o 25:10:00, czyli 2026-12-17 01:10:00+01:00
    const { app, stopGroupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-17T01:12:00+01:00',
    });
    const rynek = stopGroupByStopId('S3');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: rynek.lat, lon: rynek.lon },
    });
    expect(res.statusCode).toBe(200);
    const body = ReportSuggestionsResponseSchema.parse(res.json());
    expect(body.stop?.id).toBe(rynek.id);
    expect(body.suggestedLine).toBe('201');
    expect(body.lines).toEqual([{ line: '201', headsign: 'Pętla Północ (nocny)' }]);
  });

  it('uses getDelay hook when provided and never logs user coordinates', async () => {
    const logLines: string[] = [];
    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(chunk.toString('utf8'));
        callback();
      },
    });

    // O 08:16:00 bez opóźnień Rynek nie ma żadnych odjazdów w oknie [-3, +10].
    // Opóźniamy kurs T1_0800 (rozkładowo 08:10) o +360 s (6 min) -> expectedAt = 08:16:00.
    const { app, stopGroupByStopId } = await setupMiniGtfsApp({
      demoNow: '2026-12-16T08:16:00+01:00',
      getDelay: (tripId) => (tripId === 'T1_0800' ? 360 : null),
      logger: { stream: logStream },
    });
    const rynek = stopGroupByStopId('S3');
    const userLat = rynek.lat + 0.000123;
    const userLon = rynek.lon - 0.000456;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: userLat, lon: userLon },
    });
    expect(res.statusCode).toBe(200);
    const body = ReportSuggestionsResponseSchema.parse(res.json());
    expect(body.stop?.id).toBe(rynek.id);
    expect(body.suggestedLine).toBe('1');

    const joinedLogs = logLines.join('\n');
    expect(joinedLogs).not.toContain(String(userLat));
    expect(joinedLogs).not.toContain(String(userLon));
  });

  it('returns 400 VALIDATION for out-of-range coordinates', async () => {
    const { app } = await setupMiniGtfsApp();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: 95, lon: 16.9 },
    });
    expect(res.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe('VALIDATION');
  });
});
