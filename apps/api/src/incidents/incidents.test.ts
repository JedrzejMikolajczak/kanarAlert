import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  ApiErrorResponseSchema,
  CATEGORIES_BY_ID,
  CreateIncidentResponseSchema,
  IncidentResponseSchema,
  IncidentSchema,
  IncidentsResponseSchema,
} from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../gtfs/importTestHelpers';

const DEMO_NOW = '2026-12-16T08:10:00+01:00';
const TERMS_VERSION = '2026-12-demo-1';
const TEST_JWT_SECRET = 'test-incidents-secret-32-chars-min';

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

describe('incidents API', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupTestApp(
    options: {
      demoNow?: string;
      logger?: Parameters<typeof buildApp>[0]['logger'];
    } = {},
  ) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-inc-'));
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
      logger: options.logger ?? false,
    });

    cleanups.push(async () => {
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const groupByStopId = (
      stopId: string,
    ): { id: string; name: string; lat: number; lon: number } =>
      db
        .prepare(
          `SELECT g.id, g.name, g.lat, g.lon
           FROM gtfs_stops s
           JOIN gtfs_stop_groups g ON g.id = s.group_id
           WHERE s.stop_id = ?`,
        )
        .get(stopId) as { id: string; name: string; lat: number; lon: number };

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

    return { app, db, clock, groupByStopId, registerUser };
  }

  it('allows reading without token, rejects writes with 401 UNAUTHENTICATED, and rejects invalid token on reads', async () => {
    const { app, groupByStopId, registerUser } = await setupTestApp();
    const rynek = groupByStopId('S3');

    const unauthCreate = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      payload: {
        category: 'ticket_control',
        stopGroupId: rynek.id,
        line: '1',
      },
    });
    expect(unauthCreate.statusCode).toBe(401);
    expect(ApiErrorResponseSchema.parse(unauthCreate.json()).error.code).toBe('UNAUTHENTICATED');

    const unauthDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/incidents/non-existent-id',
    });
    expect(unauthDelete.statusCode).toBe(401);
    expect(ApiErrorResponseSchema.parse(unauthDelete.json()).error.code).toBe('UNAUTHENTICATED');

    const ania = await registerUser('ania@kanaralert.test');
    const createdRes = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'ticket_control',
        stopGroupId: rynek.id,
        line: '1',
      },
    });
    expect(createdRes.statusCode).toBe(201);
    const created = CreateIncidentResponseSchema.parse(createdRes.json());

    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/incidents',
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = IncidentsResponseSchema.parse(listRes.json());
    expect(listBody.incidents).toHaveLength(1);
    expect(listBody.incidents[0]!.isMine).toBe(false);
    expect(listBody.incidents[0]!.myVote).toBeNull();

    const detailRes = await app.inject({
      method: 'GET',
      url: `/v1/incidents/${created.id}`,
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = IncidentResponseSchema.parse(detailRes.json());
    expect(detail.id).toBe(created.id);
    expect(detail.isMine).toBe(false);

    const badTokenList = await app.inject({
      method: 'GET',
      url: '/v1/incidents',
      headers: { authorization: 'Bearer invalid.jwt.token' },
    });
    expect(badTokenList.statusCode).toBe(401);
    expect(ApiErrorResponseSchema.parse(badTokenList.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('creates incidents with GTFS stop coordinates, allows detour lines, and ignores extra body fields', async () => {
    const { app, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const politechnika = groupByStopId('S5');

    // Linia 201 istnieje w mini-GTFS, ale nie zatrzymuje się na Politechnice Demo (objazd)
    const createDetour = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'delay_detour',
        stopGroupId: politechnika.id,
        line: '201',
        lat: 12.3456,
        lon: 65.4321,
        userId: 'spoofed-user',
        author: { email: 'spoof@example.com' },
      },
    });

    expect(createDetour.statusCode).toBe(201);
    const incident = CreateIncidentResponseSchema.parse(createDetour.json());
    expect(incident.stopGroupId).toBe(politechnika.id);
    expect(incident.stopName).toBe(politechnika.name);
    expect(incident.lat).toBe(politechnika.lat);
    expect(incident.lon).toBe(politechnika.lon);
    expect(incident.line).toBe('201');
    expect(incident.status).toBe('active');
    expect(incident.isMine).toBe(true);
    expect(incident.confirms).toBe(0);
    expect(incident.rejects).toBe(0);
    expect(incident.myVote).toBeNull();
    expect(Date.parse(incident.expiresAt) - Date.parse(incident.createdAt)).toBe(
      CATEGORIES_BY_ID.delay_detour.ttlS * 1000,
    );

    // Zgłoszenie bez konkretnej linii (line: null)
    const createNullLine = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'crowding',
        stopGroupId: politechnika.id,
        line: null,
      },
    });
    expect(createNullLine.statusCode).toBe(201);
    const nullLineIncident = CreateIncidentResponseSchema.parse(createNullLine.json());
    expect(nullLineIncident.line).toBeNull();
  });

  it('rejects unknown stopGroupId, unknown line, and invalid payloads with 400 VALIDATION', async () => {
    const { app, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const rynek = groupByStopId('S3');

    const badStop = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'ticket_control',
        stopGroupId: 'sg-nie-istnieje',
        line: '1',
      },
    });
    expect(badStop.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(badStop.json()).error.code).toBe('VALIDATION');

    const badLine = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'ticket_control',
        stopGroupId: rynek.id,
        line: '999',
      },
    });
    expect(badLine.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(badLine.json()).error.code).toBe('VALIDATION');

    const badCategory = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'nieznana_kategoria',
        stopGroupId: rynek.id,
        line: '1',
      },
    });
    expect(badCategory.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(badCategory.json()).error.code).toBe('VALIDATION');
  });

  it('never leaks author id or email in public responses or logs, and matches exact Incident keys', async () => {
    const logLines: string[] = [];
    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(chunk.toString('utf8'));
        callback();
      },
    });

    const { app, groupByStopId, registerUser } = await setupTestApp({
      logger: { stream: logStream },
    });
    const secretEmail = 'sekretny.autor.t10@kanaralert.test';
    const ania = await registerUser(secretEmail);
    const rynek = groupByStopId('S3');

    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: {
        category: 'ticket_control',
        stopGroupId: rynek.id,
        line: '1',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdObj = createRes.json() as Record<string, unknown>;
    expect(Object.keys(createdObj).sort()).toEqual(EXPECTED_INCIDENT_KEYS);
    expect(IncidentSchema.parse(createdObj)).toBeTruthy();

    const listRes = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(listRes.statusCode).toBe(200);
    const listRaw = listRes.body;
    const listObj = listRes.json() as { incidents: Array<Record<string, unknown>> };
    expect(listObj.incidents).toHaveLength(1);
    expect(Object.keys(listObj.incidents[0]!).sort()).toEqual(EXPECTED_INCIDENT_KEYS);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/v1/incidents/${String(createdObj.id)}`,
    });
    expect(detailRes.statusCode).toBe(200);
    const detailObj = detailRes.json() as Record<string, unknown>;
    expect(Object.keys(detailObj).sort()).toEqual(EXPECTED_INCIDENT_KEYS);

    for (const raw of [createRes.body, listRaw, detailRes.body]) {
      expect(raw).not.toContain(secretEmail);
      expect(raw).not.toContain(ania.user.id);
      expect(raw).not.toContain('"author"');
      expect(raw).not.toContain('"userId"');
      expect(raw).not.toContain('"user_id"');
    }

    const joinedLogs = logLines.join('\n');
    expect(joinedLogs).not.toContain(secretEmail);
    expect(joinedLogs).not.toContain(ania.user.id);
    expect(joinedLogs).not.toContain(ania.token);
  });

  it('filters by single category, multiple categories, line, and combined category + line, and rejects unknown category', async () => {
    const { app, clock, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const rynek = groupByStopId('S3');

    const post = async (category: string, line: string | null) => {
      clock.advance(1000);
      const res = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${ania.token}` },
        payload: { category, stopGroupId: rynek.id, line },
      });
      expect(res.statusCode).toBe(201);
      return CreateIncidentResponseSchema.parse(res.json());
    };

    const inc1 = await post('ticket_control', '1');
    const inc2 = await post('breakdown', '1');
    const inc3 = await post('ticket_control', '2');
    const inc4 = await post('crowding', null);

    // Bez filtrów: wszystkie 4 aktywne
    const allRes = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(IncidentsResponseSchema.parse(allRes.json()).incidents.map((i) => i.id)).toEqual([
      inc4.id,
      inc3.id,
      inc2.id,
      inc1.id,
    ]);

    // Pojedyncza kategoria
    const singleCat = await app.inject({
      method: 'GET',
      url: '/v1/incidents?category=ticket_control',
    });
    expect(IncidentsResponseSchema.parse(singleCat.json()).incidents.map((i) => i.id)).toEqual([
      inc3.id,
      inc1.id,
    ]);

    // Wielokrotna kategoria
    const multiCat = await app.inject({
      method: 'GET',
      url: '/v1/incidents?category=ticket_control&category=breakdown',
    });
    expect(IncidentsResponseSchema.parse(multiCat.json()).incidents.map((i) => i.id)).toEqual([
      inc3.id,
      inc2.id,
      inc1.id,
    ]);

    // Kategoria + linia (AND)
    const combinedSingle = await app.inject({
      method: 'GET',
      url: '/v1/incidents?category=ticket_control&line=1',
    });
    expect(IncidentsResponseSchema.parse(combinedSingle.json()).incidents.map((i) => i.id)).toEqual(
      [inc1.id],
    );

    // Wielokrotna kategoria + linia (AND)
    const combinedMulti = await app.inject({
      method: 'GET',
      url: '/v1/incidents?category=ticket_control&category=breakdown&line=1',
    });
    expect(IncidentsResponseSchema.parse(combinedMulti.json()).incidents.map((i) => i.id)).toEqual([
      inc2.id,
      inc1.id,
    ]);

    // Nieznana kategoria -> 400 VALIDATION
    const invalidCat = await app.inject({
      method: 'GET',
      url: '/v1/incidents?category=ticket_control&category=nie_ma_takiej',
    });
    expect(invalidCat.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(invalidCat.json()).error.code).toBe('VALIDATION');
  });

  it('computes expiration lazily at boundary expires_at > now and still reads incidents after GTFS tables are cleared', async () => {
    const { app, db, clock, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const rynek = groupByStopId('S3');

    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'crowding', stopGroupId: rynek.id, line: '1' },
    });
    const created = CreateIncidentResponseSchema.parse(createRes.json());
    const ttlMs = CATEGORIES_BY_ID.crowding.ttlS * 1000;

    // Symulujemy przebudowę GTFS (usunięcie gtfs_stop_groups): odczyt zgłoszeń nadal działa z tabeli incidents
    db.prepare('DELETE FROM gtfs_stop_groups').run();

    // 1 ms przed wygaśnięciem -> nadal aktywne
    clock.advance(ttlMs - 1);
    const listBefore = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(IncidentsResponseSchema.parse(listBefore.json()).incidents).toHaveLength(1);
    expect(IncidentsResponseSchema.parse(listBefore.json()).incidents[0]!.stopName).toBe(
      rynek.name,
    );

    // Dokładnie w expires_at -> wygasłe (nie ma na liście, w szczegółach status = 'expired', w bazie nadal 'active')
    clock.advance(1);
    const listAt = await app.inject({ method: 'GET', url: '/v1/incidents' });
    expect(IncidentsResponseSchema.parse(listAt.json()).incidents).toHaveLength(0);

    const detailAt = await app.inject({ method: 'GET', url: `/v1/incidents/${created.id}` });
    expect(detailAt.statusCode).toBe(200);
    expect(IncidentResponseSchema.parse(detailAt.json()).status).toBe('expired');

    const dbRow = db.prepare('SELECT status FROM incidents WHERE id = ?').get(created.id) as {
      status: string;
    };
    expect(dbRow.status).toBe('active');
  });

  it('aggregates confirms, rejects, myVote, and isMine from votes table for guests and signed-in users', async () => {
    const { app, db, clock, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const bartek = await registerUser('bartek@kanaralert.test');
    const celina = await registerUser('celina@kanaralert.test');
    const rynek = groupByStopId('S3');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    const inc = CreateIncidentResponseSchema.parse(res.json());

    db.prepare(
      `INSERT INTO votes (incident_id, user_id, value, created_at) VALUES (?, ?, ?, ?)`,
    ).run(inc.id, bartek.user.id, 'confirm', clock.now());
    db.prepare(
      `INSERT INTO votes (incident_id, user_id, value, created_at) VALUES (?, ?, ?, ?)`,
    ).run(inc.id, celina.user.id, 'reject', clock.now());

    // Gość
    const guestList = await app.inject({ method: 'GET', url: '/v1/incidents' });
    const guestInc = IncidentsResponseSchema.parse(guestList.json()).incidents[0]!;
    expect(guestInc.confirms).toBe(1);
    expect(guestInc.rejects).toBe(1);
    expect(guestInc.myVote).toBeNull();
    expect(guestInc.isMine).toBe(false);

    // Bartek (głosował confirm)
    const bartekDetail = await app.inject({
      method: 'GET',
      url: `/v1/incidents/${inc.id}`,
      headers: { authorization: `Bearer ${bartek.token}` },
    });
    const bartekInc = IncidentResponseSchema.parse(bartekDetail.json());
    expect(bartekInc.myVote).toBe('confirm');
    expect(bartekInc.isMine).toBe(false);

    // Ania (autorka)
    const aniaDetail = await app.inject({
      method: 'GET',
      url: `/v1/incidents/${inc.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    const aniaInc = IncidentResponseSchema.parse(aniaDetail.json());
    expect(aniaInc.myVote).toBeNull();
    expect(aniaInc.isMine).toBe(true);
  });

  it('handles withdraw boundaries (59.999s ok, 60.000s ok, 60.001s UNDO_EXPIRED) and error codes (404, 403, 409)', async () => {
    const { app, db, clock, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const bartek = await registerUser('bartek@kanaralert.test');
    const rynek = groupByStopId('S3');

    const createOne = async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${ania.token}` },
        payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
      });
      expect(res.statusCode).toBe(201);
      return CreateIncidentResponseSchema.parse(res.json());
    };

    // Nieistniejące -> 404 NOT_FOUND
    const notFound = await app.inject({
      method: 'DELETE',
      url: '/v1/incidents/brak-takiego-id',
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(notFound.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(notFound.json()).error.code).toBe('NOT_FOUND');

    // Wycofanie w 59 999 ms -> 204, wiersz zostaje w bazie ze statusem 'withdrawn'
    const incBefore60 = await createOne();
    // Cudze zgłoszenie -> 403 FORBIDDEN
    const foreignDelete = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incBefore60.id}`,
      headers: { authorization: `Bearer ${bartek.token}` },
    });
    expect(foreignDelete.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(foreignDelete.json()).error.code).toBe('FORBIDDEN');

    clock.advance(59_999);
    const del59 = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incBefore60.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(del59.statusCode).toBe(204);
    expect(del59.body).toBe('');

    // Wiersz nie został usunięty z bazy
    const withdrawnRow = db
      .prepare('SELECT status FROM incidents WHERE id = ?')
      .get(incBefore60.id) as { status: string } | undefined;
    expect(withdrawnRow?.status).toBe('withdrawn');

    // Szczegóły zwracają status 'withdrawn', a ponowne wycofanie -> 409 INCIDENT_CLOSED
    const withdrawnDetail = await app.inject({
      method: 'GET',
      url: `/v1/incidents/${incBefore60.id}`,
    });
    expect(IncidentResponseSchema.parse(withdrawnDetail.json()).status).toBe('withdrawn');

    const delAgain = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incBefore60.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(delAgain.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(delAgain.json()).error.code).toBe('INCIDENT_CLOSED');

    // Dokładnie w 60. sekundzie (60 000 ms) -> 204
    const incAt60 = await createOne();
    clock.advance(60_000);
    const delAt60 = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incAt60.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(delAt60.statusCode).toBe(204);

    // Po 60 s (60 001 ms) -> 409 UNDO_EXPIRED
    const incAfter60 = await createOne();
    clock.advance(60_001);
    const delAfter60 = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incAfter60.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(delAfter60.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(delAfter60.json()).error.code).toBe('UNDO_EXPIRED');

    // Wygasłe lub zamknięte przez moderatora -> 409 INCIDENT_CLOSED
    const incRemoved = await createOne();
    db.prepare(`UPDATE incidents SET status = 'removed' WHERE id = ?`).run(incRemoved.id);
    const delRemoved = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incRemoved.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(delRemoved.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(delRemoved.json()).error.code).toBe('INCIDENT_CLOSED');

    const detailRemoved = await app.inject({
      method: 'GET',
      url: `/v1/incidents/${incRemoved.id}`,
    });
    expect(IncidentResponseSchema.parse(detailRemoved.json()).status).toBe('removed');

    // Wygasłe zgłoszenie -> 409 INCIDENT_CLOSED (choć w bazie status = 'active')
    const incExpired = await createOne();
    clock.advance(CATEGORIES_BY_ID.ticket_control.ttlS * 1000);
    const delExpired = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${incExpired.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(delExpired.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(delExpired.json()).error.code).toBe('INCIDENT_CLOSED');
  });

  it('blocks create and withdraw for a blocked user with 403 BLOCKED while keeping read access', async () => {
    const { app, db, groupByStopId, registerUser } = await setupTestApp();
    const ania = await registerUser('ania@kanaralert.test');
    const rynek = groupByStopId('S3');

    const createBeforeBlock = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'ticket_control', stopGroupId: rynek.id, line: '1' },
    });
    expect(createBeforeBlock.statusCode).toBe(201);
    const created = CreateIncidentResponseSchema.parse(createBeforeBlock.json());

    db.prepare('UPDATE users SET blocked = 1 WHERE id = ?').run(ania.user.id);

    // Czytanie nadal działa
    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(listRes.statusCode).toBe(200);

    // Tworzenie -> 403 BLOCKED
    const createBlocked = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { authorization: `Bearer ${ania.token}` },
      payload: { category: 'breakdown', stopGroupId: rynek.id, line: '1' },
    });
    expect(createBlocked.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(createBlocked.json()).error.code).toBe('BLOCKED');

    // Wycofanie -> 403 BLOCKED
    const deleteBlocked = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${created.id}`,
      headers: { authorization: `Bearer ${ania.token}` },
    });
    expect(deleteBlocked.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(deleteBlocked.json()).error.code).toBe('BLOCKED');
  });
});
