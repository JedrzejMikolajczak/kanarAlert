import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ApiErrorResponseSchema,
  CATEGORIES_BY_ID,
  CreateIncidentResponseSchema,
  IncidentResponseSchema,
  IncidentsResponseSchema,
  VoteIncidentResponseSchema,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../gtfs/importTestHelpers';
import { REPORT_LIMIT_WINDOW_MS } from './rules';

const DEMO_NOW = '2026-12-16T15:30:00+01:00';
const TERMS_VERSION = '2026-12-demo-1';
const TEST_JWT_SECRET = 'test-votes-secret-32-chars-minimum';

const EXPECTED_INCIDENT_KEYS = [
  'category',
  'confirms',
  'createdAt',
  'expiresAt',
  'id',
  'isMine',
  'lat',
  'line',
  'lon',
  'myVote',
  'rejects',
  'status',
  'stopGroupId',
  'stopName',
].sort();

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: TEST_JWT_SECRET,
    demoMode: true,
    demoNow: DEMO_NOW,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'off',
    seedPassword: undefined,
    termsVersion: TERMS_VERSION,
    ...overrides,
  };
}

function snapshotDb(db: Database.Database) {
  const incidents = db.prepare('SELECT * FROM incidents ORDER BY id ASC').all();
  const votes = db.prepare('SELECT * FROM votes ORDER BY incident_id ASC, user_id ASC').all();
  return { incidents, votes };
}

describe('incidents votes, expiration, and report limit API', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupTestApp(options: { demoNow?: string } = {}) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-votes-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const config = makeTestConfig({ demoNow: options.demoNow ?? DEMO_NOW });
    const clock = createManualClock(Date.parse(config.demoNow));
    const app = buildApp({
      config,
      clock,
      db,
      logger: false,
    });

    cleanups.push(async () => {
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const groupByStopId = (stopId: string): { id: string; name: string } =>
      db
        .prepare(
          `SELECT g.id, g.name
           FROM gtfs_stops s
           JOIN gtfs_stop_groups g ON g.id = s.group_id
           WHERE s.stop_id = ?`,
        )
        .get(stopId) as { id: string; name: string };

    const registerUser = async (email: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: {
          email,
          password: 'bezpieczne-haslo-123',
          acceptTerms: true,
          termsVersion: TERMS_VERSION,
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json() as {
        token: string;
        user: { id: string; email: string; role: string; blocked: boolean };
      };
    };

    const createIncident = async (
      token: string,
      stopGroupId: string,
      category: keyof typeof CATEGORIES_BY_ID = 'ticket_control',
      line: string | null = '1',
    ) => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${token}` },
        payload: { category, stopGroupId, line },
      });
      expect(res.statusCode).toBe(201);
      return CreateIncidentResponseSchema.parse(res.json());
    };

    return { app, db, clock, groupByStopId, registerUser, createIncident };
  }

  it('handles confirm extension, 3xTTL cap, no shortening on early confirm/reject, and idempotent repeat votes', async () => {
    const { app, db, clock, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const bartek = await registerUser('bartek@kanaralert.test');
    const celina = await registerUser('celina@kanaralert.test');
    const darek = await registerUser('darek@kanaralert.test');
    const ewa = await registerUser('ewa@kanaralert.test');
    const filip = await registerUser('filip@kanaralert.test');
    const rynek = groupByStopId('S3');

    // crowding: TTL = 15 min (900 000 ms), TTL/2 = 450 000 ms, 3xTTL = 2 700 000 ms
    const ttlMs = CATEGORIES_BY_ID.crowding.ttlS * 1000;
    const createdAtMs = clock.now();
    const incident = await createIncident(ania.token, rynek.id, 'crowding', '1');
    const initialExpiresAtMs = Date.parse(incident.expiresAt);
    expect(initialExpiresAtMs).toBe(createdAtMs + ttlMs);

    // 1. Wczesne potwierdzenie (po 2 min): nie skraca czasu
    clock.advance(2 * 60 * 1000);
    const earlyVoteRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${bartek.token}` },
      payload: { value: 'confirm' },
    });
    expect(earlyVoteRes.statusCode).toBe(200);
    const earlyObj = earlyVoteRes.json() as Record<string, unknown>;
    expect(Object.keys(earlyObj).sort()).toEqual(EXPECTED_INCIDENT_KEYS);
    const earlyVote = VoteIncidentResponseSchema.parse(earlyObj);
    expect(earlyVote.confirms).toBe(1);
    expect(earlyVote.rejects).toBe(0);
    expect(earlyVote.myVote).toBe('confirm');
    expect(earlyVote.isMine).toBe(false);
    expect(Date.parse(earlyVote.expiresAt)).toBe(initialExpiresAtMs);
    expect(earlyVoteRes.body).not.toContain(ania.user.email);
    expect(earlyVoteRes.body).not.toContain(ania.user.id);

    // 2. Powtórzenie tego samego głosu później (po 14 min): nie zmienia liczników ani expiresAt
    clock.set(createdAtMs + 14 * 60 * 1000);
    const beforeRepeat = snapshotDb(db);
    const repeatRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${bartek.token}` },
      payload: { value: 'confirm' },
    });
    expect(repeatRes.statusCode).toBe(200);
    const repeatVote = VoteIncidentResponseSchema.parse(repeatRes.json());
    expect(repeatVote.confirms).toBe(1);
    expect(Date.parse(repeatVote.expiresAt)).toBe(initialExpiresAtMs);
    expect(snapshotDb(db)).toEqual(beforeRepeat);

    // 3. Nowy głos confirm od Celiny (w 14 min): wydłuża do 14 + 7.5 = 21.5 min
    const celinaRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${celina.token}` },
      payload: { value: 'confirm' },
    });
    expect(celinaRes.statusCode).toBe(200);
    const celinaVote = VoteIncidentResponseSchema.parse(celinaRes.json());
    const afterCelinaExpires = createdAtMs + 14 * 60 * 1000 + ttlMs / 2;
    expect(celinaVote.confirms).toBe(2);
    expect(Date.parse(celinaVote.expiresAt)).toBe(afterCelinaExpires);

    // 4. Zmiana głosu Bartka z confirm -> reject: bez podwójnego liczenia i bez zmiany expiresAt
    const bartekRejectRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${bartek.token}` },
      payload: { value: 'reject' },
    });
    expect(bartekRejectRes.statusCode).toBe(200);
    const bartekReject = VoteIncidentResponseSchema.parse(bartekRejectRes.json());
    expect(bartekReject.confirms).toBe(1);
    expect(bartekReject.rejects).toBe(1);
    expect(bartekReject.myVote).toBe('reject');
    expect(Date.parse(bartekReject.expiresAt)).toBe(afterCelinaExpires);

    // 5. Kolejne potwierdzenia doprowadzają do górnej granicy 3xTTL (45 min) i nie przekraczają jej
    clock.set(afterCelinaExpires - 60_000); // 20.5 min -> +7.5 = 28 min
    const darekRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${darek.token}` },
      payload: { value: 'confirm' },
    });
    const afterDarekExpires = Date.parse(
      VoteIncidentResponseSchema.parse(darekRes.json()).expiresAt,
    );
    expect(afterDarekExpires).toBe(createdAtMs + 28 * 60 * 1000);

    clock.set(afterDarekExpires - 60_000); // 27 min -> +7.5 = 34.5 min
    const ewaRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${ewa.token}` },
      payload: { value: 'confirm' },
    });
    const afterEwaExpires = Date.parse(VoteIncidentResponseSchema.parse(ewaRes.json()).expiresAt);
    expect(afterEwaExpires).toBe(createdAtMs + 34.5 * 60 * 1000);

    // Zmiana reject -> confirm Bartka przedłuża jak zwykłe potwierdzenie: 33.5 + 7.5 = 41 min
    clock.set(afterEwaExpires - 60_000);
    const bartekBackRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${bartek.token}` },
      payload: { value: 'confirm' },
    });
    const bartekBack = VoteIncidentResponseSchema.parse(bartekBackRes.json());
    expect(bartekBack.confirms).toBe(4);
    expect(bartekBack.rejects).toBe(0);
    expect(bartekBack.myVote).toBe('confirm');
    const afterBartekBackExpires = Date.parse(bartekBack.expiresAt);
    expect(afterBartekBackExpires).toBe(createdAtMs + 41 * 60 * 1000);

    // Kolejne potwierdzenie (w 40 min -> 40 + 7.5 = 47.5 min) zostaje ucięte do 3xTTL = 45 min
    clock.set(afterBartekBackExpires - 60_000);
    const filipRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${filip.token}` },
      payload: { value: 'confirm' },
    });
    const filipVote = VoteIncidentResponseSchema.parse(filipRes.json());
    const maxExpiresAtMs = createdAtMs + ttlMs * 3;
    expect(Date.parse(filipVote.expiresAt)).toBe(maxExpiresAtMs);

    // 1 ms przed 3xTTL -> nadal aktywne na liście
    clock.set(maxExpiresAtMs - 1);
    const listBefore = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(IncidentsResponseSchema.parse(listBefore.json()).incidents).toHaveLength(1);

    // Dokładnie w 3xTTL -> wygasłe
    clock.set(maxExpiresAtMs);
    const listAt = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(IncidentsResponseSchema.parse(listAt.json()).incidents).toHaveLength(0);
    const detailAt = await app.inject({ method: 'GET', url: `/v1/incidents/${incident.id}` });
    expect(IncidentResponseSchema.parse(detailAt.json()).status).toBe('expired');
  });

  it('marks incident as rejected at 3 net rejects in the same transaction and treats rejected as final', async () => {
    const { app, db, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const u1 = await registerUser('u1@kanaralert.test');
    const u2 = await registerUser('u2@kanaralert.test');
    const u3 = await registerUser('u3@kanaralert.test');
    const u4 = await registerUser('u4@kanaralert.test');
    const u5 = await registerUser('u5@kanaralert.test');
    const rynek = groupByStopId('S3');

    const incident = await createIncident(ania.token, rynek.id, 'ticket_control', '1');

    // 1 confirm + 3 rejects => 3 - 1 = 2 < 3 -> nadal aktywne
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${u1.token}` },
      payload: { value: 'confirm' },
    });
    for (const voter of [u2, u3, u4]) {
      const res = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${incident.id}/votes`,
        headers: { authorization: `Bearer ${voter.token}` },
        payload: { value: 'reject' },
      });
      expect(res.statusCode).toBe(200);
      expect(VoteIncidentResponseSchema.parse(res.json()).status).toBe('active');
    }

    // 4. reject => 4 - 1 = 3 -> odpowiedź już zwraca status 'rejected'
    const rejectingRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${u5.token}` },
      payload: { value: 'reject' },
    });
    expect(rejectingRes.statusCode).toBe(200);
    const rejectedInc = VoteIncidentResponseSchema.parse(rejectingRes.json());
    expect(rejectedInc.status).toBe('rejected');
    expect(rejectedInc.confirms).toBe(1);
    expect(rejectedInc.rejects).toBe(4);
    expect(rejectedInc.myVote).toBe('reject');

    // Znika z listy aktywnych
    const listRes = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(IncidentsResponseSchema.parse(listRes.json()).incidents).toHaveLength(0);

    // Próba przywrócenia przez zmianę głosu u5 z reject -> confirm daje 409 INCIDENT_CLOSED i nie zmienia bazy
    const snapshotAfterReject = snapshotDb(db);
    const reviveRes = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incident.id}/votes`,
      headers: { authorization: `Bearer ${u5.token}` },
      payload: { value: 'confirm' },
    });
    expect(reviveRes.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(reviveRes.json()).error.code).toBe('INCIDENT_CLOSED');
    expect(snapshotDb(db)).toEqual(snapshotAfterReject);
  });

  it('enforces exact error ordering for votes (401 -> 403 BLOCKED -> 400 -> 404 -> 403 OWN -> 409 CLOSED) without mutating DB', async () => {
    const { app, db, clock, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const bartek = await registerUser('bartek@kanaralert.test');
    const blockedUser = await registerUser('blocked@kanaralert.test');
    db.prepare('UPDATE users SET blocked = 1 WHERE id = ?').run(blockedUser.user.id);
    const rynek = groupByStopId('S3');

    const activeInc = await createIncident(ania.token, rynek.id, 'ticket_control', '1');
    const withdrawnInc = await createIncident(ania.token, rynek.id, 'ticket_control', '1');
    const removedInc = await createIncident(ania.token, rynek.id, 'ticket_control', '1');
    const expiredInc = await createIncident(ania.token, rynek.id, 'crowding', '1');

    await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${withdrawnInc.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    db.prepare(`UPDATE incidents SET status = 'removed' WHERE id = ?`).run(removedInc.id);

    const expectNoChange = async (
      req: InjectOptions,
      expectedStatus: number,
      expectedCode: string,
    ) => {
      const before = snapshotDb(db);
      const res = await app.inject(req);
      expect(res.statusCode).toBe(expectedStatus);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe(expectedCode);
      expect(snapshotDb(db)).toEqual(before);
    };

    // 1. Brak tokenu -> 401 UNAUTHENTICATED (przed walidacją body i 404)
    await expectNoChange(
      {
        method: 'POST',
        url: '/v1/incidents/non-existent/votes',
        payload: { value: 'invalid' },
      },
      401,
      'UNAUTHENTICATED',
    );

    // 2. Zablokowane konto -> 403 BLOCKED (przed walidacją body i 404)
    await expectNoChange(
      {
        method: 'POST',
        url: '/v1/incidents/non-existent/votes',
        headers: { authorization: `Bearer ${blockedUser.token}` },
        payload: { value: 'invalid' },
      },
      403,
      'BLOCKED',
    );

    // 3. Złe dane -> 400 VALIDATION (przed 404)
    await expectNoChange(
      {
        method: 'POST',
        url: '/v1/incidents/non-existent/votes',
        headers: { authorization: `Bearer ${bartek.token}` },
        payload: { value: 'moze' },
      },
      400,
      'VALIDATION',
    );

    // 4. Nieznane zgłoszenie -> 404 NOT_FOUND
    await expectNoChange(
      {
        method: 'POST',
        url: '/v1/incidents/non-existent/votes',
        headers: { authorization: `Bearer ${bartek.token}` },
        payload: { value: 'confirm' },
      },
      404,
      'NOT_FOUND',
    );

    // 5. Własne zgłoszenie -> 403 OWN_INCIDENT (zarówno aktywne, jak i zamknięte)
    await expectNoChange(
      {
        method: 'POST',
        url: `/v1/incidents/${activeInc.id}/votes`,
        headers: { authorization: `Bearer ${ania.token}` },
        payload: { value: 'confirm' },
      },
      403,
      'OWN_INCIDENT',
    );
    await expectNoChange(
      {
        method: 'POST',
        url: `/v1/incidents/${withdrawnInc.id}/votes`,
        headers: { authorization: `Bearer ${ania.token}` },
        payload: { value: 'confirm' },
      },
      403,
      'OWN_INCIDENT',
    );

    // 6. Zamknięte zgłoszenie: withdrawn, removed, expired -> 409 INCIDENT_CLOSED
    await expectNoChange(
      {
        method: 'POST',
        url: `/v1/incidents/${withdrawnInc.id}/votes`,
        headers: { authorization: `Bearer ${bartek.token}` },
        payload: { value: 'confirm' },
      },
      409,
      'INCIDENT_CLOSED',
    );
    await expectNoChange(
      {
        method: 'POST',
        url: `/v1/incidents/${removedInc.id}/votes`,
        headers: { authorization: `Bearer ${bartek.token}` },
        payload: { value: 'confirm' },
      },
      409,
      'INCIDENT_CLOSED',
    );

    // Wygasłe (crowding TTL = 15 min) dokładnie w expiresAt
    clock.advance(CATEGORIES_BY_ID.crowding.ttlS * 1000);
    await expectNoChange(
      {
        method: 'POST',
        url: `/v1/incidents/${expiredInc.id}/votes`,
        headers: { authorization: `Bearer ${bartek.token}` },
        payload: { value: 'confirm' },
      },
      409,
      'INCIDENT_CLOSED',
    );
  });

  it('enforces 5 reports per 60 min regardless of status, returns retryAt, and keeps validation errors unmasked', async () => {
    const { app, db, clock, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const bartek = await registerUser('bartek@kanaralert.test');
    const rynek = groupByStopId('S3');

    const firstCreatedAtMs = clock.now();

    // 1. Aktywne (wycofane po chwili -> nadal liczy się do limitu)
    const inc1 = await createIncident(ania.token, rynek.id, 'ticket_control', '1');
    const del1 = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${inc1.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(del1.statusCode).toBe(204);

    // 2. Usunięte przez moderatora (też się liczy)
    clock.advance(60_000);
    const inc2 = await createIncident(ania.token, rynek.id, 'breakdown', '1');
    db.prepare(`UPDATE incidents SET status = 'removed' WHERE id = ?`).run(inc2.id);

    // 3. Odrzucone (też się liczy)
    clock.advance(60_000);
    const inc3 = await createIncident(ania.token, rynek.id, 'crowding', '1');
    db.prepare(`UPDATE incidents SET status = 'rejected' WHERE id = ?`).run(inc3.id);

    // 4. Wygasłe przed 6. zgłoszeniem (crowding = 15 min, też się liczy)
    clock.advance(60_000);
    await createIncident(ania.token, rynek.id, 'crowding', '1');

    // Złe dane (nieznany przystanek / linia) NIE zużywają limitu
    const badStopBefore = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: 'nie-istnieje', line: '1' },
    });
    expect(badStopBefore.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(badStopBefore.json()).error.code).toBe('VALIDATION');

    // 5. Piąte zgłoszenie (po 20 min, więc 4. zdążyło wygasnąć) -> nadal przechodzi
    clock.advance(20 * 60 * 1000);
    await createIncident(ania.token, rynek.id, 'danger', '1');

    // Złe dane przy pełnym limicie nadal dają 400 VALIDATION (nie są maskowane przez 429)
    const badStopAtLimit = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: 'nie-istnieje', line: '1' },
    });
    expect(badStopAtLimit.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(badStopAtLimit.json()).error.code).toBe('VALIDATION');

    // 6. Szóste zgłoszenie -> 429 REPORT_LIMIT z retryAt = firstCreatedAtMs + 60 min
    const snapshotBeforeLimit = snapshotDb(db);
    const sixthRes = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(sixthRes.statusCode).toBe(429);
    const limitErr = ApiErrorResponseSchema.parse(sixthRes.json()).error;
    expect(limitErr.code).toBe('REPORT_LIMIT');
    if (limitErr.code !== 'REPORT_LIMIT') {
      throw new Error('Oczekiwano REPORT_LIMIT');
    }
    const retryAtMs = Date.parse(limitErr.retryAt);
    expect(retryAtMs).toBe(firstCreatedAtMs + REPORT_LIMIT_WINDOW_MS);
    expect(snapshotDb(db)).toEqual(snapshotBeforeLimit);

    // Inne konto (Bartek) ma własny limit i może zgłaszać
    await createIncident(bartek.token, rynek.id, 'ticket_control', '1');

    // 1 ms przed retryAt -> nadal 429
    clock.set(retryAtMs - 1);
    const beforeRetry = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(beforeRetry.statusCode).toBe(429);
    expect(ApiErrorResponseSchema.parse(beforeRetry.json()).error.code).toBe('REPORT_LIMIT');

    // Dokładnie w retryAt -> przechodzi (201)
    clock.set(retryAtMs);
    const atRetry = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(atRetry.statusCode).toBe(201);
    expect(CreateIncidentResponseSchema.parse(atRetry.json()).status).toBe('active');
  });

  it('guarantees that 6th report succeeds at returned retryAt even when oldest incident has sub-second timestamp', async () => {
    const { app, clock, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const rynek = groupByStopId('S3');

    // Przesuwamy zegar o 350 ms (niecała sekunda)
    clock.advance(350);
    for (let i = 0; i < 5; i += 1) {
      await createIncident(ania.token, rynek.id, 'ticket_control', '1');
      clock.advance(10_000);
    }

    const blockedRes = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(blockedRes.statusCode).toBe(429);
    const err = ApiErrorResponseSchema.parse(blockedRes.json()).error;
    expect(err.code).toBe('REPORT_LIMIT');
    if (err.code !== 'REPORT_LIMIT') {
      throw new Error('Oczekiwano REPORT_LIMIT');
    }

    // O godzinie zwróconej w retryAt 6. zgłoszenie naprawdę przechodzi
    clock.set(Date.parse(err.retryAt));
    const okRes = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(okRes.statusCode).toBe(201);
  });

  it('allows only one concurrent POST /v1/incidents to succeed when user already has 4 incidents', async () => {
    const { app, db, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const rynek = groupByStopId('S3');

    for (let i = 0; i < 4; i += 1) {
      await createIncident(ania.token, rynek.id, 'ticket_control', '1');
    }

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({
          method: 'POST',
          url: '/v1/incidents',
          headers: { authorization: `Bearer ${ania.token}` },
          payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
        }),
      ),
    );

    const statusCodes = responses.map((r) => r.statusCode).sort((a, b) => a - b);
    expect(statusCodes).toEqual([201, 429, 429, 429, 429]);

    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM incidents WHERE user_id = ?')
      .get(ania.user.id) as { cnt: number };
    expect(countRow.cnt).toBe(5);
  });

  it('passes demo scenario steps 7-9 (confirm extends, 3rd reject hides incident, 6th report hits 429)', async () => {
    const { app, clock, groupByStopId, registerUser, createIncident } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const bartek = await registerUser('bartek@kanaralert.test');
    const celina = await registerUser('celina@kanaralert.test');
    const darek = await registerUser('darek@kanaralert.test');
    const rynek = groupByStopId('S3');

    // Zgłoszenie Ani (1/5)
    const aniaInc = await createIncident(ania.token, rynek.id, 'ticket_control', '1');
    // Przygotowane zgłoszenie z 2 odrzuceniami (Celiny, aby nie zużyć limitu Ani)
    const preparedInc = await createIncident(celina.token, rynek.id, 'breakdown', '1');
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${preparedInc.id}/votes`,
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { value: 'reject' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${preparedInc.id}/votes`,
      headers: { authorization: `Bearer ${darek.token}` },
      payload: { value: 'reject' },
    });

    // Krok 7: po 15 min Bartek potwierdza zgłoszenie Ani -> licznik rośnie i czas się wydłuża
    clock.advance(15 * 60 * 1000);
    const step7Res = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${aniaInc.id}/votes`,
      headers: { authorization: `Bearer ${bartek.token}` },
      payload: { value: 'confirm' },
    });
    expect(step7Res.statusCode).toBe(200);
    const step7Inc = VoteIncidentResponseSchema.parse(step7Res.json());
    expect(step7Inc.confirms).toBe(1);
    expect(Date.parse(step7Inc.expiresAt)).toBeGreaterThan(Date.parse(aniaInc.expiresAt));

    // Krok 8: Bartek odrzuca przygotowane zgłoszenie z 2 odrzuceniami -> znika z mapy
    const step8Res = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${preparedInc.id}/votes`,
      headers: { authorization: `Bearer ${bartek.token}` },
      payload: { value: 'reject' },
    });
    expect(step8Res.statusCode).toBe(200);
    expect(VoteIncidentResponseSchema.parse(step8Res.json()).status).toBe('rejected');

    const mapAfterStep8 = await app.inject({ method: 'GET', url: '/v1/incidents' });
    const visibleIds = IncidentsResponseSchema.parse(mapAfterStep8.json()).incidents.map(
      (i) => i.id,
    );
    expect(visibleIds).toEqual([aniaInc.id]);

    // Krok 9: Ania wysyła kolejne 4 zgłoszenia (razem 5) -> 6. daje 429 z retryAt
    for (let i = 0; i < 4; i += 1) {
      await createIncident(ania.token, rynek.id, 'crowding', '1');
    }
    const step9Res = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(step9Res.statusCode).toBe(429);
    const step9Err = ApiErrorResponseSchema.parse(step9Res.json()).error;
    expect(step9Err.code).toBe('REPORT_LIMIT');
    if (step9Err.code === 'REPORT_LIMIT') {
      expect(Date.parse(step9Err.retryAt)).toBe(
        Date.parse(aniaInc.createdAt) + REPORT_LIMIT_WINDOW_MS,
      );
    }
  });
});
