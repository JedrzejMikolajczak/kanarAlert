import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigResponseSchema } from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { signUserToken } from '../auth/jwt';
import { verifyPassword } from '../auth/password';
import { createManualClock } from '../clock';
import { DEFAULT_TERMS_VERSION, type AppConfig } from '../config';
import { importGtfsFromZip } from '../gtfs/import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../gtfs/importTestHelpers';
import {
  DEMO_USERS,
  DEMO_USER_IDS,
  ensureLiveAccounts,
  getGtfsMeta,
  openDatabase,
  resetDemoData,
  runMigrations,
} from './index';

const TEST_SEED_PASSWORD = 'live-test-password-123';
const LIVE_NOW_MS = Date.parse('2026-12-29T12:00:00+01:00');
const TEST_JWT_SECRET = 'test-shared-jwt-secret-for-live-accounts';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createPatchedMiniGtfsZip(
  targetZipPath: string,
  dates: { startYmd: string; endYmd: string },
): Promise<string> {
  const workDir = createTempDir('kanaralert-mini-gtfs-');
  for (const file of fs.readdirSync(FICTIONAL_MINI_GTFS_DIR)) {
    let content = fs.readFileSync(path.join(FICTIONAL_MINI_GTFS_DIR, file), 'utf8');
    if (file === 'calendar.txt') {
      content = content.replaceAll('20261214', dates.startYmd).replaceAll('20261220', dates.endYmd);
    } else if (file === 'feed_info.txt') {
      content = content.replaceAll('20261214', dates.startYmd).replaceAll('20261220', dates.endYmd);
    }
    fs.writeFileSync(path.join(workDir, file), content, 'utf8');
  }
  return buildZipFromDir(workDir, targetZipPath);
}

function makeLiveConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: TEST_JWT_SECRET,
    demoMode: false,
    demoNow: '2026-12-16T15:30:00+01:00',
    gtfsZip: '/tmp/live.zip',
    rtMode: 'off',
    seedPassword: TEST_SEED_PASSWORD,
    termsVersion: DEFAULT_TERMS_VERSION,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('ensureLiveAccounts (tryb live)', () => {
  it('zakłada konta z DEMO_USERS raz, bez zmyślonych zgłoszeń i głosów', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);

    try {
      const first = await ensureLiveAccounts(db, {
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
        nowMs: LIVE_NOW_MS,
      });

      expect(first).toEqual({
        createdCount: DEMO_USERS.length,
        existingCount: 0,
        totalSeedAccounts: DEMO_USERS.length,
      });

      const users = db
        .prepare('SELECT id, email, password_hash, role, blocked FROM users ORDER BY id')
        .all() as Array<{
        id: string;
        email: string;
        password_hash: string;
        role: string;
        blocked: number;
      }>;
      expect(users).toHaveLength(DEMO_USERS.length);

      const ania = users.find((u) => u.id === DEMO_USER_IDS.ania);
      expect(ania).toBeDefined();
      expect(ania?.role).toBe('user');
      expect(ania?.blocked).toBe(0);
      expect(await verifyPassword(TEST_SEED_PASSWORD, ania!.password_hash)).toBe(true);

      const mod = users.find((u) => u.id === DEMO_USER_IDS.moderator);
      expect(mod?.role).toBe('admin');

      const incidentsCount = (
        db.prepare('SELECT COUNT(*) AS cnt FROM incidents').get() as { cnt: number }
      ).cnt;
      const votesCount = (db.prepare('SELECT COUNT(*) AS cnt FROM votes').get() as { cnt: number })
        .cnt;
      expect(incidentsCount).toBe(0);
      expect(votesCount).toBe(0);

      // Modyfikujemy konto Ani (np. blokada przez moderatora) i dodajemy nowego użytkownika
      db.prepare('UPDATE users SET blocked = 1 WHERE id = ?').run(DEMO_USER_IDS.ania);
      const originalHash = ania!.password_hash;

      const second = await ensureLiveAccounts(db, {
        seedPassword: 'other-valid-password-999',
        termsVersion: DEFAULT_TERMS_VERSION,
        nowMs: LIVE_NOW_MS + 60_000,
      });

      expect(second).toEqual({
        createdCount: 0,
        existingCount: DEMO_USERS.length,
        totalSeedAccounts: DEMO_USERS.length,
      });

      const aniaAfter = db
        .prepare('SELECT password_hash, blocked FROM users WHERE id = ?')
        .get(DEMO_USER_IDS.ania) as { password_hash: string; blocked: number };
      expect(aniaAfter.blocked).toBe(1);
      expect(aniaAfter.password_hash).toBe(originalHash);
    } finally {
      db.close();
    }
  });

  it('odrzuca brakujące lub zbyt krótkie SEED_PASSWORD i nadal blokuje resetDemoData przy DEMO_MODE=0', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);

    try {
      await expect(
        ensureLiveAccounts(db, {
          seedPassword: '',
          termsVersion: DEFAULT_TERMS_VERSION,
          nowMs: LIVE_NOW_MS,
        }),
      ).rejects.toThrow(/SEED_PASSWORD/);

      await expect(
        ensureLiveAccounts(db, {
          seedPassword: 'short',
          termsVersion: DEFAULT_TERMS_VERSION,
          nowMs: LIVE_NOW_MS,
        }),
      ).rejects.toThrow(/SEED_PASSWORD/);

      await expect(
        resetDemoData(db, {
          demoMode: false,
          demoNow: '2026-12-16T15:30:00+01:00',
          seedPassword: TEST_SEED_PASSWORD,
          termsVersion: DEFAULT_TERMS_VERSION,
        }),
      ).rejects.toThrow(/DEMO_MODE=0/);
    } finally {
      db.close();
    }
  });

  it('zachowuje konta, zgłoszenia i głosy ludzi po ponownym starcie i wymianie rozkładu GTFS', async () => {
    const tmpDir = createTempDir('kanaralert-live-persist-');
    const zip1 = await createPatchedMiniGtfsZip(path.join(tmpDir, '20261227_20261229.zip'), {
      startYmd: '20261227',
      endYmd: '20261229',
    });
    const zip2 = await createPatchedMiniGtfsZip(path.join(tmpDir, '20261230_20261231.zip'), {
      startYmd: '20261230',
      endYmd: '20261231',
    });

    const dbPath = path.join(tmpDir, 'live.sqlite');
    const db = openDatabase(dbPath);
    runMigrations(db);

    try {
      await importGtfsFromZip(db, zip1);
      await ensureLiveAccounts(db, {
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
        nowMs: LIVE_NOW_MS,
      });

      const clock = createManualClock(LIVE_NOW_MS);
      const app = buildApp({ config: makeLiveConfig({ dbPath }), clock, db, logger: false });

      // Sprawdź /v1/config w trybie live
      const configRes = await app.inject({ method: 'GET', url: '/v1/config' });
      expect(configRes.statusCode).toBe(200);
      const configJson = ConfigResponseSchema.parse(configRes.json());
      expect(configJson.demoMode).toBe(false);
      expect(configJson.demoLocation).toBeNull();
      expect(configJson.gtfs.validFrom).toBe('2026-12-27');
      expect(configJson.gtfs.validTo).toBe('2026-12-29');

      // Rejestracja człowieka, dodanie zgłoszenia i głosu z innego konta
      const regRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: {
          email: 'jan@example.test',
          password: 'super-secret-password',
          acceptTerms: true,
          termsVersion: DEFAULT_TERMS_VERSION,
        },
      });
      expect(regRes.statusCode).toBe(201);
      const janToken = (regRes.json() as { token: string }).token;

      const loginAnia = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: 'ania@kanaralert.test', password: TEST_SEED_PASSWORD },
      });
      expect(loginAnia.statusCode).toBe(200);
      const aniaToken = (loginAnia.json() as { token: string }).token;

      const stopGroup = db.prepare('SELECT id FROM gtfs_stop_groups LIMIT 1').get() as {
        id: string;
      };
      const incRes = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${janToken}` },
        payload: { category: 'breakdown', stopGroupId: stopGroup.id, line: null },
      });
      expect(incRes.statusCode).toBe(201);
      const incidentId = (incRes.json() as { id: string }).id;

      const voteRes = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${incidentId}/votes`,
        headers: { authorization: `Bearer ${aniaToken}` },
        payload: { value: 'confirm' },
      });
      expect(voteRes.statusCode).toBe(200);

      await app.close();

      // Wymiana rozkładu na nowsze archiwum + ponowne ensureLiveAccounts
      await importGtfsFromZip(db, zip2);
      const rerun = await ensureLiveAccounts(db, {
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
        nowMs: LIVE_NOW_MS + 86_400_000,
      });
      expect(rerun.createdCount).toBe(0);

      const metaAfter = getGtfsMeta(db);
      expect(metaAfter.validFrom).toBe('2026-12-30');
      expect(metaAfter.validTo).toBe('2026-12-31');

      const usersCount = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number })
        .cnt;
      expect(usersCount).toBe(DEMO_USERS.length + 1);

      const savedInc = db
        .prepare('SELECT id, category, status FROM incidents WHERE id = ?')
        .get(incidentId) as { id: string; category: string; status: string } | undefined;
      expect(savedInc).toEqual({ id: incidentId, category: 'breakdown', status: 'active' });

      const savedVote = db
        .prepare('SELECT value FROM votes WHERE incident_id = ? AND user_id = ?')
        .get(incidentId, DEMO_USER_IDS.ania) as { value: string } | undefined;
      expect(savedVote).toEqual({ value: 'confirm' });
    } finally {
      db.close();
    }
  });

  it('zwraca 401 UNAUTHENTICATED (nie 500) dla tokenu z trybu demo należącego do konta nieistniejącego w bazie live', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);

    try {
      await ensureLiveAccounts(db, {
        seedPassword: TEST_SEED_PASSWORD,
        termsVersion: DEFAULT_TERMS_VERSION,
        nowMs: LIVE_NOW_MS,
      });

      const app = buildApp({
        config: makeLiveConfig(),
        clock: createManualClock(LIVE_NOW_MS),
        db,
        logger: false,
      });

      // Token podpisany tym samym JWT_SECRET, ale dla użytkownika zarejestrowanego wyłącznie w bazie demo
      const demoOnlyToken = await signUserToken('demo-only-user-uuid-1234', TEST_JWT_SECRET);

      const meRes = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: `Bearer ${demoOnlyToken}` },
      });
      expect(meRes.statusCode).toBe(401);
      expect(meRes.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

      const listRes = await app.inject({
        method: 'GET',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${demoOnlyToken}` },
      });
      expect(listRes.statusCode).toBe(401);
      expect(listRes.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

      await app.close();
    } finally {
      db.close();
    }
  });
});
