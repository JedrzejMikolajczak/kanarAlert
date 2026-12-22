import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LinesResponseSchema } from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from './import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from './importTestHelpers';
import { compareLineNamesNatural, normalizeRouteColor, routeTypeToMode } from './lines';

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

describe('gtfs lines', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupMiniGtfsApp() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-lines-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const config = makeTestConfig();
    const clock = createManualClock(Date.parse(config.demoNow));
    const app = buildApp({ config, clock, db, logger: false });

    cleanups.push(async () => {
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    return { app, db };
  }

  it('maps route_type, normalizes #RRGGBB colors (including white), and sorts line names naturally', () => {
    expect(routeTypeToMode(0)).toBe('tram');
    expect(routeTypeToMode(3)).toBe('bus');

    expect(normalizeRouteColor('d0006f')).toBe('#D0006F');
    expect(normalizeRouteColor('#003594')).toBe('#003594');
    expect(normalizeRouteColor('FFFFFF')).toBe('#FFFFFF');
    expect(normalizeRouteColor('abc')).toBe('#AABBCC');
    expect(normalizeRouteColor('')).toBe('#525252');

    const sorted = ['10', '2', '103', '1', 'PKS', 'T7', '201', '20'].sort(compareLineNamesNatural);
    expect(sorted).toEqual(['1', '2', '10', '20', '103', '201', 'PKS', 'T7']);
  });

  it('GET /v1/lines returns lines with #RRGGBB colors sorted naturally (2 before 10)', async () => {
    const { app, db } = await setupMiniGtfsApp();

    // Dodajemy linię 10 oraz linię z białym kolorem i prefiksem # w bazie
    db.prepare(
      `INSERT INTO gtfs_routes (
         route_id, agency_id, route_short_name, route_long_name, route_desc,
         route_type, route_color, route_text_color
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('R10', 'AG1', '10', 'Linia 10', null, 0, 'FFFFFF', '000000');
    db.prepare(
      `INSERT INTO gtfs_routes (
         route_id, agency_id, route_short_name, route_long_name, route_desc,
         route_type, route_color, route_text_color
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('RT7', 'AG1', 'T7', 'Zastępcza T7', null, 3, '#12ab34', 'FFFFFF');

    const res = await app.inject({ method: 'GET', url: '/v1/lines' });
    expect(res.statusCode).toBe(200);
    const body = LinesResponseSchema.parse(res.json());

    expect(body.lines).toEqual([
      { line: '1', mode: 'tram', color: '#D0006F' },
      { line: '2', mode: 'tram', color: '#003594' },
      { line: '10', mode: 'tram', color: '#FFFFFF' },
      { line: '103', mode: 'bus', color: '#525252' },
      { line: '201', mode: 'bus', color: '#000000' },
      { line: 'T7', mode: 'bus', color: '#12AB34' },
    ]);
  });
});
