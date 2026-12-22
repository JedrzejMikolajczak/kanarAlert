import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import {
  AdminIncidentsResponseSchema,
  AdminUserActionResponseSchema,
  ApiErrorResponseSchema,
  CATEGORIES_BY_ID,
  IncidentResponseSchema,
  IncidentsResponseSchema,
  MeResponseSchema,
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
const TEST_JWT_SECRET = 'test-admin-secret-32-chars-minimum';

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

describe('admin API', () => {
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
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-admin-'));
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

    const stopRow = db
      .prepare('SELECT id, name FROM gtfs_stop_groups ORDER BY id ASC LIMIT 1')
      .get() as { id: string; name: string };
    const lineRow = db
      .prepare('SELECT TRIM(route_short_name) AS line FROM gtfs_routes ORDER BY line ASC LIMIT 1')
      .get() as { line: string };

    async function registerAccount(email: string, role: 'user' | 'admin' = 'user') {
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
      const body = res.json<{ token: string; user: { id: string; email: string } }>();
      if (role === 'admin') {
        db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(body.user.id);
      }
      return { token: body.token, id: body.user.id, email: body.user.email };
    }

    async function createIncidentViaHttp(
      token: string,
      category:
        | 'ticket_control'
        | 'breakdown'
        | 'delay_detour'
        | 'crowding'
        | 'vehicle_fault'
        | 'danger' = 'ticket_control',
    ) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          category,
          stopGroupId: stopRow.id,
          line: lineRow.line,
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json<{ id: string; status: string; createdAt: string; expiresAt: string }>();
    }

    return {
      app,
      clock,
      db,
      stopGroupId: stopRow.id,
      line: lineRow.line,
      registerAccount,
      createIncidentViaHttp,
    };
  }

  describe('authorization matrix for all 4 admin endpoints', () => {
    it('enforces 401/403/200-204 across missing token, bad token, user, blocked admin, and active admin', async () => {
      const { app, db, registerAccount, createIncidentViaHttp } = await setupTestApp();

      const admin = await registerAccount('moderator@kanaralert.test', 'admin');
      const blockedAdmin = await registerAccount('blocked-mod@kanaralert.test', 'admin');
      db.prepare('UPDATE users SET blocked = 1 WHERE id = ?').run(blockedAdmin.id);
      const regularUser = await registerAccount('ania@kanaralert.test', 'user');
      const targetUser = await registerAccount('cel@kanaralert.test', 'user');
      const incident = await createIncidentViaHttp(regularUser.token);

      type EndpointCase = {
        name: string;
        method: 'GET' | 'DELETE' | 'POST';
        url: string;
        adminSuccessStatus: number;
      };

      const endpoints: EndpointCase[] = [
        {
          name: 'GET /v1/admin/incidents',
          method: 'GET',
          url: '/v1/admin/incidents',
          adminSuccessStatus: 200,
        },
        {
          name: 'DELETE /v1/admin/incidents/:id',
          method: 'DELETE',
          url: `/v1/admin/incidents/${incident.id}`,
          adminSuccessStatus: 204,
        },
        {
          name: 'POST /v1/admin/users/:id/block',
          method: 'POST',
          url: `/v1/admin/users/${targetUser.id}/block`,
          adminSuccessStatus: 200,
        },
        {
          name: 'POST /v1/admin/users/:id/unblock',
          method: 'POST',
          url: `/v1/admin/users/${targetUser.id}/unblock`,
          adminSuccessStatus: 200,
        },
      ];

      const actorCases = [
        { label: 'no token', headers: {}, expectedStatus: 401, expectedCode: 'UNAUTHENTICATED' },
        {
          label: 'bad token',
          headers: { authorization: 'Bearer not-a-valid-jwt' },
          expectedStatus: 401,
          expectedCode: 'UNAUTHENTICATED',
        },
        {
          label: 'regular user',
          headers: { authorization: `Bearer ${regularUser.token}` },
          expectedStatus: 403,
          expectedCode: 'FORBIDDEN',
        },
        {
          label: 'blocked admin',
          headers: { authorization: `Bearer ${blockedAdmin.token}` },
          expectedStatus: 403,
          expectedCode: 'BLOCKED',
        },
      ] as const;

      for (const endpoint of endpoints) {
        for (const actor of actorCases) {
          const res = await app.inject({
            method: endpoint.method,
            url: endpoint.url,
            headers: actor.headers,
          });
          expect(res.statusCode, `${endpoint.name} as ${actor.label}`).toBe(actor.expectedStatus);
          const parsedError = ApiErrorResponseSchema.parse(res.json());
          expect(parsedError.error.code, `${endpoint.name} as ${actor.label}`).toBe(
            actor.expectedCode,
          );
        }

        const adminRes = await app.inject({
          method: endpoint.method,
          url: endpoint.url,
          headers: { authorization: `Bearer ${admin.token}` },
        });
        expect(adminRes.statusCode, `${endpoint.name} as active admin`).toBe(
          endpoint.adminSuccessStatus,
        );
      }
    });
  });

  describe('GET /v1/admin/incidents', () => {
    it('filters all 5 effective statuses with manual clock, sorts newest-first, and exposes author/myVote/isMine', async () => {
      const { app, clock, registerAccount, createIncidentViaHttp } = await setupTestApp();

      const admin = await registerAccount('mod@kanaralert.test', 'admin');
      const author = await registerAccount('ania@kanaralert.test', 'user');
      const voter1 = await registerAccount('v1@kanaralert.test', 'user');
      const voter2 = await registerAccount('v2@kanaralert.test', 'user');
      const voter3 = await registerAccount('v3@kanaralert.test', 'user');

      // 1. Expired incident: crowding TTL = 15 min (900_000 ms)
      const expiredIncident = await createIncidentViaHttp(author.token, 'crowding');

      // 2. Withdrawn incident
      clock.advance(10_000);
      const withdrawnIncident = await createIncidentViaHttp(author.token, 'ticket_control');
      const withdrawRes = await app.inject({
        method: 'DELETE',
        url: `/v1/incidents/${withdrawnIncident.id}`,
        headers: { authorization: `Bearer ${author.token}` },
      });
      expect(withdrawRes.statusCode).toBe(204);

      // 3. Rejected incident (3 net rejects)
      clock.advance(10_000);
      const rejectedIncident = await createIncidentViaHttp(author.token, 'delay_detour');
      for (const voter of [voter1, voter2, voter3]) {
        const voteRes = await app.inject({
          method: 'POST',
          url: `/v1/incidents/${rejectedIncident.id}/votes`,
          headers: { authorization: `Bearer ${voter.token}` },
          payload: { value: 'reject' },
        });
        expect(voteRes.statusCode).toBe(200);
      }

      // 4. Removed incident (admin removes it)
      clock.advance(10_000);
      const removedIncident = await createIncidentViaHttp(author.token, 'danger');
      const removeRes = await app.inject({
        method: 'DELETE',
        url: `/v1/admin/incidents/${removedIncident.id}`,
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(removeRes.statusCode).toBe(204);

      // 5. Active incident created by admin (to verify isMine: true) and one by author voted by admin (myVote: 'confirm')
      clock.advance(10_000);
      const activeByAuthor = await createIncidentViaHttp(author.token, 'breakdown'); // TTL 60 min
      const adminVoteRes = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${activeByAuthor.id}/votes`,
        headers: { authorization: `Bearer ${admin.token}` },
        payload: { value: 'confirm' },
      });
      expect(adminVoteRes.statusCode).toBe(200);

      clock.advance(10_000);
      const activeByAdmin = await createIncidentViaHttp(admin.token, 'vehicle_fault'); // TTL 60 min

      // Advance clock to exact expiry of `expiredIncident` (crowding = 15 min from t0; 50s already elapsed)
      const crowdingTtlMs = CATEGORIES_BY_ID.crowding.ttlS * 1000;
      clock.advance(crowdingTtlMs - 50_000);

      // Without filter: all 6 incidents, newest first
      const allRes = await app.inject({
        method: 'GET',
        url: '/v1/admin/incidents',
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(allRes.statusCode).toBe(200);
      const allParsed = AdminIncidentsResponseSchema.parse(allRes.json());
      expect(allParsed.incidents.map((item) => item.id)).toEqual([
        activeByAdmin.id,
        activeByAuthor.id,
        removedIncident.id,
        rejectedIncident.id,
        withdrawnIncident.id,
        expiredIncident.id,
      ]);

      // Empty ?status= also returns all statuses
      const emptyFilterRes = await app.inject({
        method: 'GET',
        url: '/v1/admin/incidents?status=',
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(emptyFilterRes.statusCode).toBe(200);
      expect(AdminIncidentsResponseSchema.parse(emptyFilterRes.json()).incidents).toHaveLength(6);

      // Check author, myVote, isMine fields
      const byId = new Map(allParsed.incidents.map((item) => [item.id, item]));
      expect(byId.get(activeByAuthor.id)).toMatchObject({
        status: 'active',
        confirms: 1,
        rejects: 0,
        myVote: 'confirm',
        isMine: false,
        author: { id: author.id, email: author.email, blocked: false },
      });
      expect(byId.get(activeByAdmin.id)).toMatchObject({
        status: 'active',
        myVote: null,
        isMine: true,
        author: { id: admin.id, email: admin.email, blocked: false },
      });
      expect(byId.get(expiredIncident.id)?.status).toBe('expired');

      // Filter each of the 5 statuses
      const expectedByStatus: Record<string, string[]> = {
        active: [activeByAdmin.id, activeByAuthor.id],
        expired: [expiredIncident.id],
        rejected: [rejectedIncident.id],
        removed: [removedIncident.id],
        withdrawn: [withdrawnIncident.id],
      };

      for (const [status, expectedIds] of Object.entries(expectedByStatus)) {
        const res = await app.inject({
          method: 'GET',
          url: `/v1/admin/incidents?status=${status}`,
          headers: { authorization: `Bearer ${admin.token}` },
        });
        expect(res.statusCode, `status=${status}`).toBe(200);
        const parsed = AdminIncidentsResponseSchema.parse(res.json());
        expect(
          parsed.incidents.map((item) => item.id),
          `status=${status}`,
        ).toEqual(expectedIds);
        for (const item of parsed.incidents) {
          expect(item.status).toBe(status);
        }
      }

      // Invalid status query -> 400 VALIDATION
      const invalidRes = await app.inject({
        method: 'GET',
        url: '/v1/admin/incidents?status=unknown_status',
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(invalidRes.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(invalidRes.json()).error.code).toBe('VALIDATION');

      // Public endpoints still never expose author or email
      const publicListRes = await app.inject({ method: 'GET', url: '/v1/incidents' });
      expect(publicListRes.statusCode).toBe(200);
      IncidentsResponseSchema.parse(publicListRes.json());
      expect(publicListRes.body).not.toContain(author.email);
      expect(publicListRes.body).not.toContain('"author"');
    });
  });

  describe('DELETE /v1/admin/incidents/:id', () => {
    it('marks incident removed without deleting row/votes, removes it from public list, blocks voting, and keeps report limit', async () => {
      const { app, db, registerAccount, createIncidentViaHttp } = await setupTestApp();

      const admin = await registerAccount('mod@kanaralert.test', 'admin');
      const author = await registerAccount('ania@kanaralert.test', 'user');
      const voter = await registerAccount('bartek@kanaralert.test', 'user');

      const incident = await createIncidentViaHttp(author.token, 'ticket_control');

      // Cast a vote before removal so we can verify votes stay in DB
      const voteBefore = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${incident.id}/votes`,
        headers: { authorization: `Bearer ${voter.token}` },
        payload: { value: 'confirm' },
      });
      expect(voteBefore.statusCode).toBe(200);

      // Admin removes the incident
      const removeRes = await app.inject({
        method: 'DELETE',
        url: `/v1/admin/incidents/${incident.id}`,
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(removeRes.statusCode).toBe(204);
      expect(removeRes.body).toBe('');

      // Disappears from public list
      const publicList = await app.inject({ method: 'GET', url: '/v1/incidents' });
      expect(publicList.statusCode).toBe(200);
      expect(IncidentsResponseSchema.parse(publicList.json()).incidents).toEqual([]);

      // Public details show status: removed (and no author)
      const publicDetail = await app.inject({
        method: 'GET',
        url: `/v1/incidents/${incident.id}`,
      });
      expect(publicDetail.statusCode).toBe(200);
      const detailParsed = IncidentResponseSchema.parse(publicDetail.json());
      expect(detailParsed.status).toBe('removed');
      expect(detailParsed.confirms).toBe(1);

      // Row and votes still exist in SQLite
      const dbRow = db.prepare('SELECT id, status FROM incidents WHERE id = ?').get(incident.id) as
        { id: string; status: string } | undefined;
      expect(dbRow).toEqual({ id: incident.id, status: 'removed' });
      const votesCount = db
        .prepare('SELECT COUNT(*) AS count FROM votes WHERE incident_id = ?')
        .get(incident.id) as { count: number };
      expect(votesCount.count).toBe(1);

      // Voting on removed incident returns 409 INCIDENT_CLOSED
      const voteAfter = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${incident.id}/votes`,
        headers: { authorization: `Bearer ${voter.token}` },
        payload: { value: 'reject' },
      });
      expect(voteAfter.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(voteAfter.json()).error.code).toBe('INCIDENT_CLOSED');

      // Removed incident still counts toward the 5-report limit (4 more allowed, 5th more = 6th total -> 429)
      for (let i = 0; i < 4; i += 1) {
        await createIncidentViaHttp(author.token, 'crowding');
      }
      const sixthRes = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${author.token}` },
        payload: {
          category: 'crowding',
          stopGroupId: detailParsed.stopGroupId,
          line: detailParsed.line,
        },
      });
      expect(sixthRes.statusCode).toBe(429);
      expect(ApiErrorResponseSchema.parse(sixthRes.json()).error.code).toBe('REPORT_LIMIT');
    });

    it('succeeds idempotently for already removed, expired, rejected, and withdrawn incidents; returns 404 for unknown id', async () => {
      const { app, clock, registerAccount, createIncidentViaHttp } = await setupTestApp();

      const admin = await registerAccount('mod@kanaralert.test', 'admin');
      const author = await registerAccount('ania@kanaralert.test', 'user');
      const v1 = await registerAccount('v1@kanaralert.test', 'user');
      const v2 = await registerAccount('v2@kanaralert.test', 'user');
      const v3 = await registerAccount('v3@kanaralert.test', 'user');

      const expired = await createIncidentViaHttp(author.token, 'crowding');
      const withdrawn = await createIncidentViaHttp(author.token, 'ticket_control');
      const rejected = await createIncidentViaHttp(author.token, 'delay_detour');
      const alreadyRemoved = await createIncidentViaHttp(author.token, 'danger');

      await app.inject({
        method: 'DELETE',
        url: `/v1/incidents/${withdrawn.id}`,
        headers: { authorization: `Bearer ${author.token}` },
      });

      for (const voter of [v1, v2, v3]) {
        await app.inject({
          method: 'POST',
          url: `/v1/incidents/${rejected.id}/votes`,
          headers: { authorization: `Bearer ${voter.token}` },
          payload: { value: 'reject' },
        });
      }

      await app.inject({
        method: 'DELETE',
        url: `/v1/admin/incidents/${alreadyRemoved.id}`,
        headers: { authorization: `Bearer ${admin.token}` },
      });

      clock.advance(CATEGORIES_BY_ID.crowding.ttlS * 1000 + 1000);

      for (const target of [expired, withdrawn, rejected, alreadyRemoved]) {
        const res = await app.inject({
          method: 'DELETE',
          url: `/v1/admin/incidents/${target.id}`,
          headers: {
            authorization: `Bearer ${admin.token}`,
            'content-type': 'application/json',
          },
          payload: '',
        });
        expect(res.statusCode).toBe(204);

        const detail = await app.inject({ method: 'GET', url: `/v1/incidents/${target.id}` });
        expect(detail.statusCode).toBe(200);
        expect(IncidentResponseSchema.parse(detail.json()).status).toBe('removed');
      }

      const missingRes = await app.inject({
        method: 'DELETE',
        url: '/v1/admin/incidents/does-not-exist',
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(missingRes.statusCode).toBe(404);
      expect(ApiErrorResponseSchema.parse(missingRes.json()).error.code).toBe('NOT_FOUND');
    });
  });

  describe('POST /v1/admin/users/:id/block and /unblock', () => {
    it('immediately revokes write access for valid token on block while keeping reads/me, keeps incidents, and restores writes on unblock', async () => {
      const { app, stopGroupId, line, registerAccount, createIncidentViaHttp } =
        await setupTestApp();

      const admin = await registerAccount('mod@kanaralert.test', 'admin');
      const author = await registerAccount('ania@kanaralert.test', 'user');
      const other = await registerAccount('bartek@kanaralert.test', 'user');

      const authorIncident = await createIncidentViaHttp(author.token, 'ticket_control');
      const otherIncident = await createIncidentViaHttp(other.token, 'breakdown');

      // Block author (empty body with Content-Type: application/json as sent by admin panel)
      const blockRes = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${author.id}/block`,
        headers: {
          authorization: `Bearer ${admin.token}`,
          'content-type': 'application/json',
        },
        payload: '',
      });
      expect(blockRes.statusCode).toBe(200);
      const blockedBody = AdminUserActionResponseSchema.parse(blockRes.json());
      expect(blockedBody.user).toEqual({
        id: author.id,
        email: author.email,
        role: 'user',
        blocked: true,
      });

      // Author's existing incident is NOT removed
      const publicList = await app.inject({ method: 'GET', url: '/v1/incidents' });
      expect(
        IncidentsResponseSchema.parse(publicList.json()).incidents.some(
          (item) => item.id === authorIncident.id,
        ),
      ).toBe(true);

      // Immediately: author's existing valid token gets 403 BLOCKED on create, vote, and withdraw
      const createWhileBlocked = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${author.token}` },
        payload: { category: 'crowding', stopGroupId, line },
      });
      expect(createWhileBlocked.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(createWhileBlocked.json()).error.code).toBe('BLOCKED');

      const voteWhileBlocked = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${otherIncident.id}/votes`,
        headers: { authorization: `Bearer ${author.token}` },
        payload: { value: 'confirm' },
      });
      expect(voteWhileBlocked.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(voteWhileBlocked.json()).error.code).toBe('BLOCKED');

      const withdrawWhileBlocked = await app.inject({
        method: 'DELETE',
        url: `/v1/incidents/${authorIncident.id}`,
        headers: { authorization: `Bearer ${author.token}` },
      });
      expect(withdrawWhileBlocked.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(withdrawWhileBlocked.json()).error.code).toBe('BLOCKED');

      // Reading and /v1/auth/me still work for blocked user
      const readListWhileBlocked = await app.inject({
        method: 'GET',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${author.token}` },
      });
      expect(readListWhileBlocked.statusCode).toBe(200);

      const readDetailWhileBlocked = await app.inject({
        method: 'GET',
        url: `/v1/incidents/${authorIncident.id}`,
        headers: { authorization: `Bearer ${author.token}` },
      });
      expect(readDetailWhileBlocked.statusCode).toBe(200);

      const meWhileBlocked = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: `Bearer ${author.token}` },
      });
      expect(meWhileBlocked.statusCode).toBe(200);
      expect(MeResponseSchema.parse(meWhileBlocked.json()).user.blocked).toBe(true);

      // Repeating block is idempotent
      const repeatBlockRes = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${author.id}/block`,
        headers: { authorization: `Bearer ${admin.token}` },
      });
      expect(repeatBlockRes.statusCode).toBe(200);
      expect(AdminUserActionResponseSchema.parse(repeatBlockRes.json()).user.blocked).toBe(true);

      // Unblock author (empty body with Content-Type: application/json)
      const unblockRes = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${author.id}/unblock`,
        headers: {
          authorization: `Bearer ${admin.token}`,
          'content-type': 'application/json',
        },
        payload: '',
      });
      expect(unblockRes.statusCode).toBe(200);
      expect(AdminUserActionResponseSchema.parse(unblockRes.json()).user.blocked).toBe(false);

      // Repeating unblock is idempotent
      const repeatUnblockRes = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${author.id}/unblock`,
        headers: {
          authorization: `Bearer ${admin.token}`,
          'content-type': 'application/json',
        },
        payload: '{}',
      });
      expect(repeatUnblockRes.statusCode).toBe(200);
      expect(AdminUserActionResponseSchema.parse(repeatUnblockRes.json()).user.blocked).toBe(false);

      // Immediately: author can write again with the same token
      const voteAfterUnblock = await app.inject({
        method: 'POST',
        url: `/v1/incidents/${otherIncident.id}/votes`,
        headers: { authorization: `Bearer ${author.token}` },
        payload: { value: 'confirm' },
      });
      expect(voteAfterUnblock.statusCode).toBe(200);

      const createAfterUnblock = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { authorization: `Bearer ${author.token}` },
        payload: { category: 'crowding', stopGroupId, line },
      });
      expect(createAfterUnblock.statusCode).toBe(201);

      const withdrawAfterUnblock = await app.inject({
        method: 'DELETE',
        url: `/v1/incidents/${authorIncident.id}`,
        headers: { authorization: `Bearer ${author.token}` },
      });
      expect(withdrawAfterUnblock.statusCode).toBe(204);
    });

    it('prevents self-blocking, allows blocking another admin, handles unknown users and invalid JSON', async () => {
      const { app, registerAccount } = await setupTestApp();

      const admin1 = await registerAccount('mod1@kanaralert.test', 'admin');
      const admin2 = await registerAccount('mod2@kanaralert.test', 'admin');

      // Self-block -> 403 FORBIDDEN with clear Polish message
      const selfBlockRes = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${admin1.id}/block`,
        headers: { authorization: `Bearer ${admin1.token}` },
      });
      expect(selfBlockRes.statusCode).toBe(403);
      const selfBlockErr = ApiErrorResponseSchema.parse(selfBlockRes.json());
      expect(selfBlockErr.error.code).toBe('FORBIDDEN');
      expect(selfBlockErr.error.message).toBe('Nie możesz zablokować własnego konta.');

      // Blocking another admin succeeds and immediately blocks their admin access
      const blockAdmin2 = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${admin2.id}/block`,
        headers: { authorization: `Bearer ${admin1.token}` },
      });
      expect(blockAdmin2.statusCode).toBe(200);
      expect(AdminUserActionResponseSchema.parse(blockAdmin2.json()).user).toMatchObject({
        id: admin2.id,
        role: 'admin',
        blocked: true,
      });

      const admin2Call = await app.inject({
        method: 'GET',
        url: '/v1/admin/incidents',
        headers: { authorization: `Bearer ${admin2.token}` },
      });
      expect(admin2Call.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(admin2Call.json()).error.code).toBe('BLOCKED');

      // Unblocking another admin restores access
      const unblockAdmin2 = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${admin2.id}/unblock`,
        headers: { authorization: `Bearer ${admin1.token}` },
      });
      expect(unblockAdmin2.statusCode).toBe(200);
      expect(AdminUserActionResponseSchema.parse(unblockAdmin2.json()).user.blocked).toBe(false);

      // Unknown user id -> 404 NOT_FOUND
      const missingBlock = await app.inject({
        method: 'POST',
        url: '/v1/admin/users/non-existent-id/block',
        headers: { authorization: `Bearer ${admin1.token}` },
      });
      expect(missingBlock.statusCode).toBe(404);
      expect(ApiErrorResponseSchema.parse(missingBlock.json()).error.code).toBe('NOT_FOUND');

      const missingUnblock = await app.inject({
        method: 'POST',
        url: '/v1/admin/users/non-existent-id/unblock',
        headers: { authorization: `Bearer ${admin1.token}` },
      });
      expect(missingUnblock.statusCode).toBe(404);
      expect(ApiErrorResponseSchema.parse(missingUnblock.json()).error.code).toBe('NOT_FOUND');

      // Invalid JSON body -> 400 VALIDATION
      const invalidJsonRes = await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${admin2.id}/block`,
        headers: {
          authorization: `Bearer ${admin1.token}`,
          'content-type': 'application/json',
        },
        payload: '{not-json',
      });
      expect(invalidJsonRes.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(invalidJsonRes.json()).error.code).toBe('VALIDATION');
    });
  });

  describe('privacy and logging', () => {
    it('never writes author emails or bearer tokens into server logs during admin operations', async () => {
      const logChunks: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, callback) {
          logChunks.push(chunk.toString());
          callback();
        },
      });

      const { app, registerAccount, createIncidentViaHttp } = await setupTestApp({
        logger: { level: 'info', stream },
      });

      const adminEmail = 'tajny-moderator@kanaralert.test';
      const authorEmail = 'prywatny-autor@kanaralert.test';

      const admin = await registerAccount(adminEmail, 'admin');
      const author = await registerAccount(authorEmail, 'user');
      const incident = await createIncidentViaHttp(author.token, 'ticket_control');

      await app.inject({
        method: 'GET',
        url: '/v1/admin/incidents?status=active',
        headers: { authorization: `Bearer ${admin.token}` },
      });
      await app.inject({
        method: 'DELETE',
        url: `/v1/admin/incidents/${incident.id}`,
        headers: { authorization: `Bearer ${admin.token}` },
      });
      await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${author.id}/block`,
        headers: {
          authorization: `Bearer ${admin.token}`,
          'content-type': 'application/json',
        },
        payload: '',
      });
      await app.inject({
        method: 'POST',
        url: `/v1/admin/users/${author.id}/unblock`,
        headers: {
          authorization: `Bearer ${admin.token}`,
          'content-type': 'application/json',
        },
        payload: '',
      });

      const fullLogs = logChunks.join('\n');
      expect(fullLogs.length).toBeGreaterThan(0);
      expect(fullLogs).not.toContain(adminEmail);
      expect(fullLogs).not.toContain(authorEmail);
      expect(fullLogs).not.toContain(admin.token);
      expect(fullLogs).not.toContain(author.token);
    });
  });
});
