import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { ConfigResponseSchema } from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock, formatWarsawIso } from '../clock';
import { loadGtfsImportConfig, type AppConfig } from '../config';
import { FALLBACK_GTFS_META, getGtfsMeta, openDatabase, runMigrations } from '../db';
import {
  getActiveServiceIds,
  groupStops,
  gtfsTimeToEpochMs,
  importGtfsFromZip,
  normalizeStopName,
  parseGtfsTimeToSeconds,
  serviceDayOriginUtcMs,
} from './import';
import { parseCsvStream } from './importCsv';
import { buildZipFromDir, buildZipFromEntries, FICTIONAL_MINI_GTFS_DIR } from './importTestHelpers';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-gtfs-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('GTFS CSV parser (BOM, quotes, CRLF/LF)', () => {
  it('strips UTF-8 BOM and parses quoted fields with commas, escaped quotes, and newlines', async () => {
    const csv =
      '\uFEFFa,b,c\r\n' +
      '"Centrum, Peron A","Linia ""1""",plain\r\n' +
      '"Linia 1\r\nz nową linią",ok,"koniec"\n';

    const rows: string[][] = [];
    // Przekazujemy małymi kawałkami po 3 bajty, żeby sprawdzić poprawność strumieniowania
    const buf = Buffer.from(csv, 'utf8');
    const chunks: Buffer[] = [];
    for (let i = 0; i < buf.length; i += 3) {
      chunks.push(buf.subarray(i, i + 3));
    }
    const stream = Readable.from(chunks);

    await parseCsvStream(stream, (fields) => {
      rows.push(fields);
    });

    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['Centrum, Peron A', 'Linia "1"', 'plain'],
      ['Linia 1\r\nz nową linią', 'ok', 'koniec'],
    ]);
  });

  it('rejects unclosed quoted field', async () => {
    const stream = Readable.from(['a,b\n"unclosed,value\n']);
    await expect(parseCsvStream(stream, () => {})).rejects.toThrow(/Niezamknięty cudzysłów/);
  });
});

describe('GTFS time and date helpers', () => {
  it('parses times including >= 24:00:00 (25:10:00, 30:32:00)', () => {
    expect(parseGtfsTimeToSeconds('00:00:00')).toBe(0);
    expect(parseGtfsTimeToSeconds('8:05:09')).toBe(8 * 3600 + 5 * 60 + 9);
    expect(parseGtfsTimeToSeconds('25:10:00')).toBe(25 * 3600 + 10 * 60);
    expect(parseGtfsTimeToSeconds('30:32:00')).toBe(30 * 3600 + 32 * 60);

    expect(() => parseGtfsTimeToSeconds('25:60:00')).toThrow(/Nieprawidłowy format czasu/);
    expect(() => parseGtfsTimeToSeconds('abc')).toThrow(/Nieprawidłowy format czasu/);
  });

  it('computes noon minus 12h origin in Europe/Warsaw (normal day and DST switch)', () => {
    // Zwykły zimowy dzień (CET +01:00): 2026-12-16 00:00:00+01:00
    const winterOrigin = serviceDayOriginUtcMs('2026-12-16');
    expect(formatWarsawIso(winterOrigin)).toBe('2026-12-16T00:00:00+01:00');
    // 25:10:00 dnia 2026-12-16 to 2026-12-17 01:10:00+01:00
    expect(
      formatWarsawIso(gtfsTimeToEpochMs('2026-12-16', parseGtfsTimeToSeconds('25:10:00'))),
    ).toBe('2026-12-17T01:10:00+01:00');

    // Dzień zmiany czasu na letni w Polsce: 2026-03-29 (12:00+02:00 minus 12h = 2026-03-28 23:00+01:00)
    const springForwardOrigin = serviceDayOriginUtcMs('2026-03-29');
    expect(formatWarsawIso(springForwardOrigin)).toBe('2026-03-28T23:00:00+01:00');
    // 12:00:00 tego dnia trafia dokładnie w 12:00:00+02:00
    expect(
      formatWarsawIso(gtfsTimeToEpochMs('2026-03-29', parseGtfsTimeToSeconds('12:00:00'))),
    ).toBe('2026-03-29T12:00:00+02:00');
  });

  it('normalizes Polish diacritics for stop name search', () => {
    expect(normalizeStopName('Śródka / Łazarz Żółkiewskiego')).toBe(
      'srodka / lazarz zolkiewskiego',
    );
  });
});

describe('Stop grouping (<= 500 m, deterministic, order-independent)', () => {
  it('splits two distant stops with the same name (> 500 m) into two separate groups', () => {
    const result = groupStops([
      {
        stopId: 'S7',
        stopCode: 'MO01',
        stopName: 'Mostowa',
        stopLat: 52.405,
        stopLon: 16.935,
        zoneId: 'A',
      },
      {
        stopId: 'S8',
        stopCode: 'MO02',
        stopName: 'Mostowa',
        stopLat: 52.415,
        stopLon: 16.935,
        zoneId: 'A',
      },
    ]);

    expect(result.groups).toHaveLength(2);
    expect(result.stopToGroupId.get('S7')).not.toBe(result.stopToGroupId.get('S8'));
  });

  it('merges close stops (<= 500 m) and handles transitive chain A-B-C deterministically regardless of row order', () => {
    // A (52.4000) --~333m--> B (52.4030) --~333m--> C (52.4060); A-C ~667m > 500m
    // Składowe spójne (single-linkage): A, B, C trafiają do jednej grupy niezależnie od kolejności.
    const stops = [
      {
        stopId: 'A',
        stopCode: null,
        stopName: 'Łańcuch',
        stopLat: 52.4,
        stopLon: 16.9,
        zoneId: null,
      },
      {
        stopId: 'B',
        stopCode: null,
        stopName: 'Łańcuch',
        stopLat: 52.403,
        stopLon: 16.9,
        zoneId: null,
      },
      {
        stopId: 'C',
        stopCode: null,
        stopName: 'Łańcuch',
        stopLat: 52.406,
        stopLon: 16.9,
        zoneId: null,
      },
      {
        stopId: 'D',
        stopCode: null,
        stopName: 'Łańcuch',
        stopLat: 52.42,
        stopLon: 16.9,
        zoneId: null,
      },
    ];

    const forward = groupStops(stops);
    const reversed = groupStops(stops.slice().reverse());
    const shuffled = groupStops([stops[2]!, stops[0]!, stops[3]!, stops[1]!]);

    expect(forward.groups).toHaveLength(2);
    expect(forward.stopToGroupId.get('A')).toBe(forward.stopToGroupId.get('B'));
    expect(forward.stopToGroupId.get('B')).toBe(forward.stopToGroupId.get('C'));
    expect(forward.stopToGroupId.get('D')).not.toBe(forward.stopToGroupId.get('A'));

    expect(reversed.groups).toEqual(forward.groups);
    expect(shuffled.groups).toEqual(forward.groups);
  });
});

describe('GTFS import on fictional mini-GTFS', () => {
  it('imports mini-GTFS with BOM, quoted commas, 25:10:00, pickup_type=3, calendar exceptions, and stop groups', async () => {
    const dir = createTempDir();
    const zipPath = path.join(dir, 'mini-gtfs.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const summary = await importGtfsFromZip(db, zipPath);

      expect(summary.counts).toEqual({
        agency: 1,
        calendar: 3,
        calendarDates: 2,
        feedInfo: 1,
        routes: 4,
        shapes: 12,
        stops: 8,
        stopGroups: 7, // S1+S2 razem, S7 i S8 osobno
        stopGroupLines: 12,
        stopTimes: 22,
        trips: 8,
        transfers: 0,
      });
      expect(summary.validFrom).toBe('2026-12-14');
      expect(summary.validTo).toBe('2026-12-20');

      // Sprawdzenie BOM + cudzysłowów z przecinkiem
      const centrumGroup = db
        .prepare("SELECT id, name FROM gtfs_stop_groups WHERE name = 'Centrum, Peron A'")
        .all() as Array<{ id: string; name: string }>;
      expect(centrumGroup).toHaveLength(1);

      // Sprawdzenie dwóch odległych przystanków o tej samej nazwie "Mostowa" -> 2 grupy
      const mostowaGroups = db
        .prepare("SELECT id, name FROM gtfs_stop_groups WHERE name = 'Mostowa'")
        .all() as Array<{ id: string; name: string }>;
      expect(mostowaGroups).toHaveLength(2);

      // Sprawdzenie czasu po północy 25:10:00 (= 90600 s) i pickup_type = 3 (zachowane, nie zakaz)
      const nightStop = db
        .prepare(
          "SELECT arrival_time_s, departure_time_s, pickup_type, drop_off_type FROM gtfs_stop_times WHERE trip_id = 'T4_NIGHT' AND stop_sequence = 1",
        )
        .get() as {
        arrival_time_s: number;
        departure_time_s: number;
        pickup_type: number;
        drop_off_type: number;
      };
      expect(nightStop).toEqual({
        arrival_time_s: 90600,
        departure_time_s: 90600,
        pickup_type: 3,
        drop_off_type: 3,
      });

      // Sprawdzenie pustych pickup_type / drop_off_type -> 0
      const emptyPickupStop = db
        .prepare(
          "SELECT pickup_type, drop_off_type FROM gtfs_stop_times WHERE trip_id = 'T1_0820' AND stop_sequence = 0",
        )
        .get() as { pickup_type: number; drop_off_type: number };
      expect(emptyPickupStop).toEqual({ pickup_type: 0, drop_off_type: 0 });

      // Sprawdzenie zakazu wsiadania pickup_type = 1
      const noPickupStop = db
        .prepare(
          "SELECT pickup_type FROM gtfs_stop_times WHERE trip_id = 'T2_0812' AND stop_sequence = 1",
        )
        .get() as { pickup_type: number };
      expect(noPickupStop.pickup_type).toBe(1);

      // Sprawdzenie aktywnych service_id: calendar + wyjątki 1 i 2
      // Wtorek 2026-12-15: tylko SVC_WEEKDAY
      expect(getActiveServiceIds(db, '2026-12-15')).toEqual(['SVC_WEEKDAY']);
      // Środa 2026-12-16: SVC_WEEKDAY + wyjątek 1 (SVC_SPECIAL)
      expect(getActiveServiceIds(db, '2026-12-16')).toEqual(['SVC_SPECIAL', 'SVC_WEEKDAY']);
      // Piątek 2026-12-18: wyjątek 2 usuwa SVC_WEEKDAY -> pusto
      expect(getActiveServiceIds(db, '2026-12-18')).toEqual([]);
      // Sobota 2026-12-19: SVC_WEEKEND
      expect(getActiveServiceIds(db, '2026-12-19')).toEqual(['SVC_WEEKEND']);
      // Epoch ms o 23:30 UTC we wtorek 2026-12-15 = środa 2026-12-16 00:30 w Europe/Warsaw!
      const utcLateTuesday = Date.UTC(2026, 11, 15, 23, 30, 0);
      expect(getActiveServiceIds(db, utcLateTuesday)).toEqual(['SVC_SPECIAL', 'SVC_WEEKDAY']);
    } finally {
      db.close();
    }
  });

  it('is idempotent on a second run and preserves users, incidents, and votes', async () => {
    const dir = createTempDir();
    const zipPath = path.join(dir, 'mini-gtfs.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    try {
      runMigrations(db);

      // Wstawiamy dane aplikacji do users, incidents i votes
      db.prepare(
        `INSERT INTO users (id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at)
         VALUES ('u1', 'ania@kanaralert.test', 'hash', 'user', 0, 'v1', 1000, 1000)`,
      ).run();
      db.prepare(
        `INSERT INTO incidents (id, user_id, category, line, stop_group_id, stop_name, lat, lon, status, created_at, expires_at)
         VALUES ('inc1', 'u1', 'ticket_control', '1', 'sg_test', 'Rynek', 52.41, 16.92, 'active', 1000, 2000)`,
      ).run();
      db.prepare(
        `INSERT INTO votes (incident_id, user_id, value, created_at)
         VALUES ('inc1', 'u1', 'confirm', 1500)`,
      ).run();

      const first = await importGtfsFromZip(db, zipPath);
      const snapshot1 = db
        .prepare('SELECT id, name, lat, lon FROM gtfs_stop_groups ORDER BY id')
        .all();

      const second = await importGtfsFromZip(db, zipPath);
      const snapshot2 = db
        .prepare('SELECT id, name, lat, lon FROM gtfs_stop_groups ORDER BY id')
        .all();

      expect(second).toEqual(first);
      expect(snapshot2).toEqual(snapshot1);

      // Tabele aplikacji pozostają nietknięte
      expect((db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c).toBe(1);
      expect((db.prepare('SELECT COUNT(*) AS c FROM incidents').get() as { c: number }).c).toBe(1);
      expect((db.prepare('SELECT COUNT(*) AS c FROM votes').get() as { c: number }).c).toBe(1);
    } finally {
      db.close();
    }
  });

  it('rolls back an interrupted/broken import and leaves previous GTFS data intact', async () => {
    const dir = createTempDir();
    const goodZip = path.join(dir, 'good.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, goodZip);

    const badZip = path.join(dir, 'bad.zip');
    await buildZipFromEntries(
      {
        'calendar.txt':
          'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
          'S1,1,1,1,1,1,1,1,20261214,20261220\n',
        'routes.txt': 'route_id,route_short_name,route_type\nR1,1,0\n',
        'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nST1,Test,52.4,16.9\n',
        'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nR1,S1,T1,Test\n',
        'stop_times.txt':
          'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          'T1,08:00:00,08:00:00,ST1,0\n' +
          'T1,BROKEN_TIME,08:10:00,ST1,1\n',
      },
      badZip,
    );

    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const first = await importGtfsFromZip(db, goodZip);
      expect(first.counts.stopTimes).toBe(22);

      await expect(importGtfsFromZip(db, badZip)).rejects.toThrow(/Nieprawidłowy format czasu/);
      expect(db.inTransaction).toBe(false);

      // Poprzednie dane zostały zachowane w całości
      expect(
        (db.prepare('SELECT COUNT(*) AS c FROM gtfs_stop_times').get() as { c: number }).c,
      ).toBe(22);
      expect((db.prepare('SELECT COUNT(*) AS c FROM gtfs_stops').get() as { c: number }).c).toBe(8);
    } finally {
      db.close();
    }
  });

  it('handles missing optional files/columns and reports clear errors for missing required files/columns', async () => {
    const dir = createTempDir();

    // Minimalne archiwum bez agency.txt, feed_info.txt, shapes.txt, transfers.txt, calendar.txt (tylko calendar_dates.txt)
    const minimalZip = path.join(dir, 'minimal.zip');
    await buildZipFromEntries(
      {
        'calendar_dates.txt': 'service_id,date,exception_type\nS1,20261216,1\n',
        'routes.txt': 'route_id,route_short_name,route_type\nR1,1,0\n',
        'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nST1,Przystanek,52.4,16.9\n',
        'trips.txt': 'route_id,service_id,trip_id\nR1,S1,T1\n',
        'stop_times.txt':
          'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
          'T1,08:00:00,08:00:00,ST1,0\n',
      },
      minimalZip,
    );

    const missingFileZip = path.join(dir, 'missing-file.zip');
    await buildZipFromEntries(
      {
        'calendar.txt':
          'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n',
        'routes.txt': 'route_id,route_short_name,route_type\n',
        'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\n',
      },
      missingFileZip,
    );

    const missingColZip = path.join(dir, 'missing-col.zip');
    await buildZipFromEntries(
      {
        'calendar_dates.txt': 'service_id,date,exception_type\nS1,20261216,1\n',
        'routes.txt': 'route_id,route_short_name,route_type\nR1,1,0\n',
        'stops.txt': 'stop_id,stop_name,stop_lat\nST1,BrakLon,52.4\n',
        'trips.txt': 'route_id,service_id,trip_id\nR1,S1,T1\n',
        'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n',
      },
      missingColZip,
    );

    const db = openDatabase(':memory:');
    try {
      runMigrations(db);

      const minimal = await importGtfsFromZip(db, minimalZip);
      expect(minimal.counts.stops).toBe(1);
      expect(minimal.counts.shapes).toBe(0);
      expect(minimal.counts.transfers).toBe(0);
      expect(minimal.validFrom).toBe('2026-12-16');
      expect(minimal.validTo).toBe('2026-12-16');

      await expect(importGtfsFromZip(db, missingFileZip)).rejects.toThrow(
        /nie zawiera wymaganych plików: trips\.txt, stop_times\.txt/,
      );
      await expect(importGtfsFromZip(db, missingColZip)).rejects.toThrow(
        /Plik GTFS "stops\.txt" nie zawiera wymaganych kolumn: stop_lon/,
      );
    } finally {
      db.close();
    }
  });

  it('reads GTFS metadata from DB after import and falls back safely before first import', async () => {
    const dir = createTempDir();
    const zipPath = path.join(dir, 'mini-gtfs.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    const config: AppConfig = {
      port: 0,
      dbPath: ':memory:',
      jwtSecret: 'test-secret',
      demoMode: true,
      demoNow: '2026-12-16T15:30:00+01:00',
      gtfsZip: zipPath,
      rtMode: 'simulated',
      seedPassword: undefined,
      termsVersion: '2026-12-demo-1',
    };
    const app = buildApp({
      config,
      clock: createManualClock(Date.parse(config.demoNow)),
      db,
      logger: false,
    });

    try {
      runMigrations(db);

      // Przed pierwszym importem: fallback, /v1/config zwraca 200 i przechodzi schemat
      expect(getGtfsMeta(db)).toEqual(FALLBACK_GTFS_META);
      const beforeRes = await app.inject({ method: 'GET', url: '/v1/config' });
      expect(beforeRes.statusCode).toBe(200);
      expect(ConfigResponseSchema.parse(beforeRes.json()).gtfs).toEqual(FALLBACK_GTFS_META);

      // Po imporcie: odczyt z gtfs_meta z datą danych z archiwum (2026-12-14), nie z zegara
      await importGtfsFromZip(db, zipPath);
      const afterRes = await app.inject({ method: 'GET', url: '/v1/config' });
      expect(afterRes.statusCode).toBe(200);
      const afterBody = ConfigResponseSchema.parse(afterRes.json());
      expect(afterBody.gtfs.validFrom).toBe('2026-12-14');
      expect(afterBody.gtfs.validTo).toBe('2026-12-20');
      expect(afterBody.gtfs.updatedAt).toMatch(/^2026-12-14T/);
      expect(afterBody.gtfs.attribution).toContain('14.12.2026');
    } finally {
      await app.close();
      db.close();
    }
  });

  it('loads GTFS import config without requiring JWT_SECRET', () => {
    const cfg = loadGtfsImportConfig({}, { loadEnvFile: false, rootDir: '/workspace/demo' });
    expect(cfg.dbPath).toBe('/workspace/demo/data/kanaralert.sqlite');
    expect(cfg.gtfsZip).toBe('/workspace/demo/data/gtfs/20261215_20261223.zip');
  });
});
