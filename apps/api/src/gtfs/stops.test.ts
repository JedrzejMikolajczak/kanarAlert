import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  ApiErrorResponseSchema,
  NearbyStopsResponseSchema,
  StopsResponseSchema,
} from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from './import';
import { normalizeStopName } from './importHelpers';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from './importTestHelpers';

function makeTestConfig(): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-secret-do-not-use-in-prod',
    demoMode: true,
    demoNow: '2026-12-16T07:55:00+01:00',
    gtfsZip: '/tmp/test.zip',
    rtMode: 'off',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
  };
}

describe('gtfs stops and nearby', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupMiniGtfsApp(logger: Parameters<typeof buildApp>[0]['logger'] = false) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-stops-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const config = makeTestConfig();
    const clock = createManualClock(Date.parse(config.demoNow));
    const app = buildApp({ config, clock, db, logger });

    cleanups.push(async () => {
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    return { app, db };
  }

  it('GET /v1/stops searches case-insensitively and without Polish diacritics (including ł/Ł)', async () => {
    const { app, db } = await setupMiniGtfsApp();

    // Dodatkowe przystanki z polskimi znakami (Ś, ł, Ł, ą, ę, ź, ż)
    const insertGroup = db.prepare(
      `INSERT INTO gtfs_stop_groups (id, name, name_normalized, lat, lon)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insertGroup.run(
      'sg_sroda',
      'Środa Wielkopolska',
      normalizeStopName('Środa Wielkopolska'),
      52.23,
      17.28,
    );
    insertGroup.run('sg_lazarz', 'Łazarz', normalizeStopName('Łazarz'), 52.395, 16.905);

    const resPetla = await app.inject({ method: 'GET', url: '/v1/stops?q=PETLA%20POLNOC' });
    expect(resPetla.statusCode).toBe(200);
    const petlaBody = StopsResponseSchema.parse(resPetla.json());
    expect(petlaBody.stops.map((s) => s.name)).toEqual(['Pętla Północ']);
    expect(petlaBody.stops[0]!.lines).toEqual(['2', '103', '201']);

    const resSroda = await app.inject({ method: 'GET', url: '/v1/stops?q=sroda' });
    expect(resSroda.statusCode).toBe(200);
    expect(StopsResponseSchema.parse(resSroda.json()).stops.map((s) => s.name)).toEqual([
      'Środa Wielkopolska',
    ]);

    const resLazarz = await app.inject({ method: 'GET', url: '/v1/stops?q=lazarz' });
    expect(resLazarz.statusCode).toBe(200);
    expect(StopsResponseSchema.parse(resLazarz.json()).stops.map((s) => s.name)).toEqual([
      'Łazarz',
    ]);
  });

  it('GET /v1/stops ranks prefix matches before infix matches', async () => {
    const { app, db } = await setupMiniGtfsApp();

    db.prepare(
      `INSERT INTO gtfs_stop_groups (id, name, name_normalized, lat, lon)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('sg_stary_rynek', 'Stary Rynek', normalizeStopName('Stary Rynek'), 52.4082, 16.9335);

    const res = await app.inject({ method: 'GET', url: '/v1/stops?q=rynek' });
    expect(res.statusCode).toBe(200);
    const names = StopsResponseSchema.parse(res.json()).stops.map((s) => s.name);
    expect(names).toEqual(['Rynek', 'Rynek Wschód', 'Stary Rynek']);
  });

  it('GET /v1/stops treats % and _ as literal characters, not SQL wildcards', async () => {
    const { app } = await setupMiniGtfsApp();

    const resPercent = await app.inject({ method: 'GET', url: '/v1/stops?q=%25' });
    expect(resPercent.statusCode).toBe(200);
    expect(StopsResponseSchema.parse(resPercent.json()).stops).toEqual([]);

    const resUnderscore = await app.inject({ method: 'GET', url: '/v1/stops?q=_' });
    expect(resUnderscore.statusCode).toBe(200);
    expect(StopsResponseSchema.parse(resUnderscore.json()).stops).toEqual([]);
  });

  it('GET /v1/stops handles empty q alphabetically, respects limit, and validates bad limit', async () => {
    const { app } = await setupMiniGtfsApp();

    const resEmpty = await app.inject({ method: 'GET', url: '/v1/stops?limit=3' });
    expect(resEmpty.statusCode).toBe(200);
    const body = StopsResponseSchema.parse(resEmpty.json());
    expect(body.stops).toHaveLength(3);
    expect(body.stops[0]!.name).toBe('Centrum, Peron A');

    const resBadLimit = await app.inject({ method: 'GET', url: '/v1/stops?limit=999' });
    expect(resBadLimit.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(resBadLimit.json()).error.code).toBe('VALIDATION');
  });

  it('POST /v1/stops/nearby sorts by distance, filters by radiusM, and does not log coordinates', async () => {
    const logChunks: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(String(chunk));
        callback();
      },
    });

    const { app } = await setupMiniGtfsApp({ level: 'info', stream });

    // Punkt dokładnie przy Rynek (52.410000, 16.920000); Rynek Wschód jest ok. 168 m dalej
    const res = await app.inject({
      method: 'POST',
      url: '/v1/stops/nearby',
      payload: { lat: 52.410012, lon: 16.920034, radiusM: 1000 },
    });
    expect(res.statusCode).toBe(200);
    const body = NearbyStopsResponseSchema.parse(res.json());
    expect(body.stops.length).toBeGreaterThanOrEqual(3);
    expect(body.stops[0]!.name).toBe('Rynek');
    expect(body.stops[1]!.name).toBe('Rynek Wschód');
    for (let i = 1; i < body.stops.length; i += 1) {
      expect(body.stops[i]!.distanceM).toBeGreaterThanOrEqual(body.stops[i - 1]!.distanceM);
      expect(body.stops[i]!.distanceM).toBeLessThanOrEqual(1000);
    }

    // Mały promień zwraca tylko najbliższy
    const resSmall = await app.inject({
      method: 'POST',
      url: '/v1/stops/nearby',
      payload: { lat: 52.41, lon: 16.92, radiusM: 50 },
    });
    expect(resSmall.statusCode).toBe(200);
    expect(NearbyStopsResponseSchema.parse(resSmall.json()).stops.map((s) => s.name)).toEqual([
      'Rynek',
    ]);

    // Nieprawidłowe dane -> 400 VALIDATION
    const resInvalid = await app.inject({
      method: 'POST',
      url: '/v1/stops/nearby',
      payload: { lat: 120, lon: 16.92, radiusM: 6000 },
    });
    expect(resInvalid.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(resInvalid.json()).error.code).toBe('VALIDATION');

    // W logach nie mogą pojawić się współrzędne użytkownika
    const logs = logChunks.join('');
    expect(logs).toContain('/v1/stops/nearby');
    expect(logs).not.toContain('52.410012');
    expect(logs).not.toContain('16.920034');
  });
});
