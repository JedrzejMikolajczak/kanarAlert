import { CATEGORIES, IncidentsResponseSchema, type Incident } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { verifyPassword } from '../auth/password';
import { createManualClock } from '../clock';
import { DEFAULT_TERMS_VERSION, loadDemoResetConfig, type AppConfig } from '../config';
import { normalizeStopName } from '../gtfs/importHelpers';
import { openDatabase, runMigrations } from './index';
import {
  CONFIRMED_BREAKDOWN_INCIDENT_ID,
  DEMO_INCIDENT_SPECS,
  DEMO_USERS,
  DEMO_USER_IDS,
  MissingGtfsDataError,
  STEP7_EXTEND_INCIDENT_ID,
  STEP8_INCIDENT_ID,
  hasGtfsData,
  resetDemoData,
} from './seed';

const DEMO_NOW = '2026-12-16T15:30:00+01:00';
const DEMO_NOW_MS = Date.parse(DEMO_NOW);
const TEST_SEED_PASSWORD = 'demo-test-password-123';

function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-jwt-secret-for-seed-tests-only',
    demoMode: true,
    demoNow: DEMO_NOW,
    gtfsZip: './data/gtfs/20261215_20261223.zip',
    rtMode: 'off',
    seedPassword: TEST_SEED_PASSWORD,
    termsVersion: DEFAULT_TERMS_VERSION,
    ...overrides,
  };
}

/**
 * Tworzy bazę w pamięci z migracjami oraz minimalnymi, spójnymi danymi GTFS
 * pokrywającymi wszystkie przystanki i linie z `DEMO_INCIDENT_SPECS` w dniu `2026-12-16`.
 */
function createDbWithDemoGtfs(): Database.Database {
  const db = openDatabase(':memory:');
  runMigrations(db);

  db.prepare(
    `INSERT INTO gtfs_meta (id, valid_from, valid_to, updated_at, attribution, feed_publisher_name, source_file)
     VALUES (1, '2026-12-15', '2026-12-23', '2026-12-14T09:19:12+01:00', 'Dane: ZTM Poznań', 'ZTM Poznań', 'test.zip')`,
  ).run();

  db.prepare(
    `INSERT INTO gtfs_calendar (
       service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date
     ) VALUES ('1', 1, 1, 1, 1, 1, 0, 0, '20261215', '20261223')`,
  ).run();

  const insertGroup = db.prepare(
    `INSERT INTO gtfs_stop_groups (id, name, name_normalized, lat, lon)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const insertStop = db.prepare(
    `INSERT INTO gtfs_stops (stop_id, stop_code, stop_name, stop_lat, stop_lon, zone_id, group_id)
     VALUES (?, ?, ?, ?, ?, 'A', ?)`,
  );
  const insertGroupLine = db.prepare(
    `INSERT OR IGNORE INTO gtfs_stop_group_lines (stop_group_id, line)
     VALUES (?, ?)`,
  );
  const insertRoute = db.prepare(
    `INSERT OR IGNORE INTO gtfs_routes (
       route_id, agency_id, route_short_name, route_long_name, route_desc, route_type, route_color, route_text_color
     ) VALUES (?, '1', ?, ?, NULL, ?, '1D4ED8', 'FFFFFF')`,
  );
  const insertTrip = db.prepare(
    `INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign, direction_id, shape_id)
     VALUES (?, ?, '1', ?, 0, NULL)`,
  );
  const insertStopTime = db.prepare(
    `INSERT INTO gtfs_stop_times (
       trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s, pickup_type, drop_off_type
     ) VALUES (?, ?, ?, ?, ?, 0, 0)`,
  );

  // Dodajemy też Rondo Kaponiera (dla testów kroku 5/9)
  const kaponieraGroupId = 'sg_test_kaponiera';
  insertGroup.run(
    kaponieraGroupId,
    'Rondo Kaponiera',
    normalizeStopName('Rondo Kaponiera'),
    52.4077,
    16.9127,
  );
  insertStop.run('stop_kaponiera_1', 'RK01', 'Rondo Kaponiera', 52.4077, 16.9127, kaponieraGroupId);

  const insertedGroups = new Map<string, string>();
  const insertedRoutes = new Set<string>();

  DEMO_INCIDENT_SPECS.forEach((spec, idx) => {
    let groupId = insertedGroups.get(spec.stopName);
    const stopId = `stop_${idx + 1}`;
    const lat = 52.4 + idx * 0.005;
    const lon = 16.9 + idx * 0.005;

    if (!groupId) {
      groupId = `sg_test_${idx + 1}`;
      insertedGroups.set(spec.stopName, groupId);
      insertGroup.run(groupId, spec.stopName, normalizeStopName(spec.stopName), lat, lon);
      insertStop.run(stopId, `S${idx + 1}`, spec.stopName, lat, lon, groupId);
    }

    const routeId = `route_${spec.line}`;
    if (!insertedRoutes.has(routeId)) {
      insertedRoutes.add(routeId);
      const routeType = Number(spec.line) >= 100 ? 3 : 0;
      insertRoute.run(routeId, spec.line, `Linia ${spec.line}`, routeType);
    }

    insertGroupLine.run(groupId, spec.line);

    const tripId = `trip_${idx + 1}`;
    insertTrip.run(tripId, routeId, `Kierunek ${spec.stopName}`);
    insertStopTime.run(tripId, 1, stopId, 15 * 3600 + idx * 60, 15 * 3600 + idx * 60);
    insertStopTime.run(
      tripId,
      2,
      'stop_kaponiera_1',
      15 * 3600 + idx * 60 + 600,
      15 * 3600 + idx * 60 + 600,
    );
  });

  // Dodajemy linię istniejącą w GTFS, ale nieobsługującą Fredry (do testu niezgodności)
  insertRoute.run('route_999', '999', 'Linia 999', 3);

  return db;
}

function snapshotAppTables(db: Database.Database) {
  const users = db
    .prepare(
      `SELECT id, email, role, blocked, terms_version, terms_accepted_at, created_at
       FROM users
       ORDER BY id ASC`,
    )
    .all();
  const incidents = db
    .prepare(
      `SELECT id, user_id, category, line, stop_group_id, stop_name, lat, lon, status, created_at, expires_at
       FROM incidents
       ORDER BY id ASC`,
    )
    .all();
  const votes = db
    .prepare(
      `SELECT incident_id, user_id, value, created_at
       FROM votes
       ORDER BY incident_id ASC, user_id ASC`,
    )
    .all();
  const gtfsStopGroupsCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM gtfs_stop_groups').get() as { cnt: number }
  ).cnt;
  const gtfsStopTimesCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM gtfs_stop_times').get() as { cnt: number }
  ).cnt;

  return { users, incidents, votes, gtfsStopGroupsCount, gtfsStopTimesCount };
}

describe('resetDemoData (T22)', () => {
  it('produces identical state across two consecutive resets and keeps GTFS intact', async () => {
    const db = createDbWithDemoGtfs();
    try {
      const firstResult = await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });
      const firstSnapshot = snapshotAppTables(db);

      expect(firstResult.usersCount).toBe(4);
      expect(firstResult.incidentsCount).toBe(DEMO_INCIDENT_SPECS.length);
      expect(firstSnapshot.users).toHaveLength(4);
      expect(firstSnapshot.incidents).toHaveLength(10);

      // Dodaj tymczasowe śmieci, aby potwierdzić pełne czyszczenie
      db.prepare(
        `INSERT INTO users (id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at)
         VALUES ('extra-u', 'extra@test.pl', 'hash', 'user', 0, 'v1', 1, 1)`,
      ).run();

      const secondResult = await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });
      const secondSnapshot = snapshotAppTables(db);

      expect(secondResult).toEqual(firstResult);
      expect(secondSnapshot).toEqual(firstSnapshot);

      // Hasło działa dla wszystkich 4 kont i każde ma własny hash scrypt
      const userHashes = db
        .prepare('SELECT id, email, password_hash FROM users ORDER BY id ASC')
        .all() as Array<{ id: string; email: string; password_hash: string }>;

      expect(new Set(userHashes.map((u) => u.password_hash)).size).toBe(4);
      for (const row of userHashes) {
        await expect(verifyPassword(TEST_SEED_PASSWORD, row.password_hash)).resolves.toBe(true);
      }
    } finally {
      db.close();
    }
  });

  it('rolls back entire transaction when an error occurs midway and preserves previous state', async () => {
    const db = createDbWithDemoGtfs();
    try {
      await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });

      // Zmień stan przed drugim resetem (np. dodaj użytkownika), żeby móc sprawdzić jego zachowanie
      db.prepare(
        `INSERT INTO users (id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at)
         VALUES ('sentinel-user', 'sentinel@test.pl', 'hash', 'user', 0, 'v1', 1, 1)`,
      ).run();
      const beforeSnapshot = snapshotAppTables(db);

      // Trigger symuluje błąd w trakcie wstawiania głosów (po wykonaniu DELETE)
      db.exec(`
        CREATE TRIGGER fail_on_vote_insert
        BEFORE INSERT ON votes
        BEGIN
          SELECT RAISE(ABORT, 'simulated failure midway');
        END;
      `);

      await expect(
        resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
        }),
      ).rejects.toThrow('simulated failure midway');

      const afterSnapshot = snapshotAppTables(db);
      expect(afterSnapshot).toEqual(beforeSnapshot);
    } finally {
      db.close();
    }
  });

  it('refuses to run when DEMO_MODE=0 and does not delete existing data', async () => {
    const db = createDbWithDemoGtfs();
    try {
      await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });
      const before = snapshotAppTables(db);

      await expect(
        resetDemoData(db, {
          demoMode: false,
          demoNow: DEMO_NOW,
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
        }),
      ).rejects.toThrow(/DEMO_MODE=0/);

      expect(snapshotAppTables(db)).toEqual(before);
    } finally {
      db.close();
    }
  });

  it('throws clear error when SEED_PASSWORD is missing or too short without leaking password', async () => {
    const db = createDbWithDemoGtfs();
    try {
      await expect(
        resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: undefined,
          termsVersion: DEFAULT_TERMS_VERSION,
        }),
      ).rejects.toThrow(/SEED_PASSWORD/);

      const shortSecret = 'abc1234';
      let caughtError: unknown;
      try {
        await resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: shortSecret,
          termsVersion: DEFAULT_TERMS_VERSION,
        });
      } catch (err) {
        caughtError = err;
      }

      expect(caughtError).toBeInstanceOf(Error);
      const message = (caughtError as Error).message;
      expect(message).toMatch(/SEED_PASSWORD/);
      expect(message).not.toContain(shortSecret);
    } finally {
      db.close();
    }
  });

  it('throws MissingGtfsDataError with npm run gtfs:import hint on empty DB without GTFS', async () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      expect(hasGtfsData(db)).toBe(false);

      await expect(
        resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
        }),
      ).rejects.toThrow(MissingGtfsDataError);

      await expect(
        resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
        }),
      ).rejects.toThrow(/npm run gtfs:import/);
    } finally {
      db.close();
    }
  });

  it('fails loudly with stop name and line when a line does not serve the stop in gtfs_stop_times', async () => {
    const db = createDbWithDemoGtfs();
    try {
      await expect(
        resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
          incidents: [
            {
              id: 'bad-inc',
              author: 'bartek',
              category: 'breakdown',
              stopName: 'Fredry',
              line: '999',
              ageMin: 5,
              votes: [],
            },
          ],
        }),
      ).rejects.toThrow(/999.*Fredry|Fredry.*999/);
    } finally {
      db.close();
    }
  });

  it('covers all 6 categories, avoids ticket_control on Rondo Kaponiera, and gives Ania clean limit (0 incidents)', async () => {
    const db = createDbWithDemoGtfs();
    try {
      await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });

      const aniaCount = (
        db
          .prepare('SELECT COUNT(*) AS cnt FROM incidents WHERE user_id = ?')
          .get(DEMO_USER_IDS.ania) as { cnt: number }
      ).cnt;
      expect(aniaCount).toBe(0);

      const categories = new Set(
        (
          db.prepare('SELECT DISTINCT category FROM incidents').all() as Array<{ category: string }>
        ).map((r) => r.category),
      );
      for (const cat of CATEGORIES) {
        expect(categories.has(cat.id)).toBe(true);
      }

      const kaponieraTicketControls = db
        .prepare(
          `SELECT id FROM incidents WHERE stop_name = 'Rondo Kaponiera' AND category = 'ticket_control'`,
        )
        .all();
      expect(kaponieraTicketControls).toHaveLength(0);
    } finally {
      db.close();
    }
  });

  it('supports demo scenario steps 8 and 9 via HTTP and preserves Ania session across reset', async () => {
    const db = createDbWithDemoGtfs();
    const config = createTestConfig();
    const clock = createManualClock(DEMO_NOW_MS);
    const app = buildApp({ config, clock, db, logger: false });

    try {
      await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });

      // Logowanie na wszystkie 4 konta
      const tokens: Record<string, string> = {};
      for (const user of DEMO_USERS) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          payload: { email: user.email, password: TEST_SEED_PASSWORD },
        });
        expect(res.statusCode).toBe(200);
        const body = res.json<{ token: string; user: { id: string; role: string } }>();
        expect(body.user.id).toBe(user.id);
        expect(body.user.role).toBe(user.role);
        tokens[user.key] = body.token;
      }

      // Lista aktywnych zgłoszeń zawiera zgłoszenie do kroku 8 (0 confirms, 2 rejects, żyje >= 25 min)
      const listBefore = await app.inject({ method: 'GET', url: '/v1/incidents' });
      expect(listBefore.statusCode).toBe(200);
      const parsedBefore = IncidentsResponseSchema.parse(listBefore.json());
      expect(parsedBefore.incidents).toHaveLength(10);

      const step8 = parsedBefore.incidents.find((inc: Incident) => inc.id === STEP8_INCIDENT_ID);
      expect(step8).toBeDefined();
      expect(step8!.confirms).toBe(0);
      expect(step8!.rejects).toBe(2);
      expect(Date.parse(step8!.expiresAt) - DEMO_NOW_MS).toBeGreaterThanOrEqual(25 * 60 * 1000);

      // Krok 8: jeden kolejny głos odrzucający (np. od Ani) odrzuca zgłoszenie i usuwa je z aktywnej listy
      const rejectRes = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${STEP8_INCIDENT_ID}/votes`,
        headers: { authorization: `Bearer ${tokens.ania}` },
        payload: { value: 'reject' },
      });
      expect(rejectRes.statusCode).toBe(200);
      expect(rejectRes.json<Incident>().status).toBe('rejected');

      const listAfterReject = await app.inject({ method: 'GET', url: '/v1/incidents' });
      const parsedAfterReject = IncidentsResponseSchema.parse(listAfterReject.json());
      expect(parsedAfterReject.incidents.some((inc) => inc.id === STEP8_INCIDENT_ID)).toBe(false);

      // Krok 9: Ania tworzy 5 zgłoszeń (201), a 6. zwraca 429 REPORT_LIMIT
      for (let i = 0; i < 5; i += 1) {
        const createRes = await app.inject({
          method: 'POST',
          url: '/v1/incidents',
          headers: { authorization: `Bearer ${tokens.ania}` },
          payload: {
            category: 'ticket_control',
            stopGroupId: 'sg_test_kaponiera',
            line: '12',
          },
        });
        expect(createRes.statusCode).toBe(201);
      }

      const sixthRes = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${tokens.ania}` },
        payload: {
          category: 'ticket_control',
          stopGroupId: 'sg_test_kaponiera',
          line: '12',
        },
      });
      expect(sixthRes.statusCode).toBe(429);
      expect(sixthRes.json<{ error: { code: string; retryAt?: string } }>().error.code).toBe(
        'REPORT_LIMIT',
      );

      // Po ponownym resecie token Ani dalej działa dzięki stałemu ID konta
      await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });

      const meAfterReset = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: `Bearer ${tokens.ania}` },
      });
      expect(meAfterReset.statusCode).toBe(200);
      expect(meAfterReset.json<{ user: { id: string; email: string } }>().user).toMatchObject({
        id: DEMO_USER_IDS.ania,
        email: 'ania@kanaralert.test',
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it('extends expiresAt when confirming the step 7 incident 5-20 min after DEMO_NOW without expiring', async () => {
    const db = createDbWithDemoGtfs();
    const config = createTestConfig();
    const clock = createManualClock(DEMO_NOW_MS);
    const app = buildApp({ config, clock, db, logger: false });

    try {
      for (const elapsedMin of [5, 20]) {
        await resetDemoData(db, {
          demoMode: true,
          demoNow: DEMO_NOW,
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
        });

        clock.set(DEMO_NOW_MS + elapsedMin * 60_000);

        const loginRes = await app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          payload: { email: 'ania@kanaralert.test', password: TEST_SEED_PASSWORD },
        });
        expect(loginRes.statusCode).toBe(200);
        const { token } = loginRes.json<{ token: string }>();

        const listRes = await app.inject({ method: 'GET', url: '/v1/incidents' });
        expect(listRes.statusCode).toBe(200);
        const before = IncidentsResponseSchema.parse(listRes.json()).incidents.find(
          (inc) => inc.id === STEP7_EXTEND_INCIDENT_ID,
        );
        expect(before).toBeDefined();
        expect(before!.status).toBe('active');

        const confirmRes = await app.inject({
          method: 'POST',
          url: `/v1/incidents/${STEP7_EXTEND_INCIDENT_ID}/votes`,
          headers: { authorization: `Bearer ${token}` },
          payload: { value: 'confirm' },
        });
        expect(confirmRes.statusCode).toBe(200);
        const after = confirmRes.json<Incident>();

        expect(after.confirms).toBe(before!.confirms + 1);
        expect(Date.parse(after.expiresAt)).toBeGreaterThan(Date.parse(before!.expiresAt));
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it('includes a confirmed breakdown incident active for at least 20 min after DEMO_NOW without affecting step 8 or Ania limit', async () => {
    const db = createDbWithDemoGtfs();
    const config = createTestConfig();
    const clock = createManualClock(DEMO_NOW_MS);
    const app = buildApp({ config, clock, db, logger: false });

    try {
      await resetDemoData(db, {
        demoMode: true,
        demoNow: DEMO_NOW,
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
      });

      // Sprawdź zarówno w DEMO_NOW, jak i po 20 minutach
      for (const elapsedMin of [0, 20]) {
        clock.set(DEMO_NOW_MS + elapsedMin * 60_000);

        const listRes = await app.inject({ method: 'GET', url: '/v1/incidents' });
        expect(listRes.statusCode).toBe(200);
        const incidents = IncidentsResponseSchema.parse(listRes.json()).incidents;

        const breakdown = incidents.find((inc) => inc.id === CONFIRMED_BREAKDOWN_INCIDENT_ID);
        expect(breakdown).toBeDefined();
        expect(breakdown!.category).toBe('breakdown');
        expect(breakdown!.status).toBe('active');
        expect(breakdown!.line).toBe('5');
        expect(breakdown!.stopName).toBe('Głogowska/Hetmańska');
        expect(breakdown!.confirms).toBeGreaterThan(breakdown!.rejects);
        expect(Date.parse(breakdown!.expiresAt)).toBeGreaterThan(
          DEMO_NOW_MS + (elapsedMin + 20) * 60_000,
        );

        const step8 = incidents.find((inc) => inc.id === STEP8_INCIDENT_ID);
        expect(step8).toBeDefined();
        expect(step8!.status).toBe('active');
        expect(step8!.rejects).toBe(2);
        expect(step8!.confirms).toBe(0);
      }

      // Limit zgłoszeń Ani pozostaje czysty (0 zgłoszeń)
      const aniaCount = (
        db
          .prepare('SELECT COUNT(*) AS cnt FROM incidents WHERE user_id = ?')
          .get(DEMO_USER_IDS.ania) as { cnt: number }
      ).cnt;
      expect(aniaCount).toBe(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('loadDemoResetConfig works without JWT_SECRET', () => {
    const cfg = loadDemoResetConfig({
      DB_PATH: './data/test.sqlite',
      DEMO_MODE: '1',
      DEMO_NOW,
      SEED_PASSWORD: TEST_SEED_PASSWORD,
    });
    expect(cfg.demoMode).toBe(true);
    expect(cfg.demoNow).toBe(DEMO_NOW);
    expect(cfg.seedPassword).toBe(TEST_SEED_PASSWORD);
  });
});
