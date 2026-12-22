import { Writable } from 'node:stream';
import {
  ApiErrorResponseSchema,
  AuthResponseSchema,
  ERROR_MESSAGES,
  MeResponseSchema,
} from '@kanaralert/shared';
import { SignJWT, decodeJwt, decodeProtectedHeader } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { createManualClock, createSystemClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { optionalUser, requireActiveUser, requireAdmin, requireUser } from './guards';
import { hashPassword, verifyPassword } from './password';

const DEMO_NOW = '2026-12-16T15:30:00+01:00';
const TERMS_VERSION = '2026-12-demo-1';
const TEST_JWT_SECRET = 'test-auth-secret-32-chars-minimum-key';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: TEST_JWT_SECRET,
    demoMode: true,
    demoNow: DEMO_NOW,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'simulated',
    seedPassword: undefined,
    termsVersion: TERMS_VERSION,
    ...overrides,
  };
}

function toBase64Url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('password hashing (scrypt)', () => {
  it('generates unique random salts per hash, embeds parameters, and verifies correctly', async () => {
    const hash1 = await hashPassword('TajneHaslo123!');
    const hash2 = await hashPassword('TajneHaslo123!');

    expect(hash1).not.toBe(hash2);
    expect(hash1).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hash1).not.toContain('TajneHaslo123!');

    expect(await verifyPassword('TajneHaslo123!', hash1)).toBe(true);
    expect(await verifyPassword('TajneHaslo123!', hash2)).toBe(true);
    expect(await verifyPassword('InneHaslo123!', hash1)).toBe(false);
    expect(await verifyPassword('TajneHaslo123!', 'invalid-hash-format')).toBe(false);
  });
});

describe('auth endpoints and guards', () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop()!;
      await close();
    }
  });

  function createTestApp(
    options: {
      config?: Partial<AppConfig>;
      logger?: Parameters<typeof buildApp>[0]['logger'];
    } = {},
  ) {
    const config = makeTestConfig(options.config);
    const clock = createManualClock(Date.parse(config.demoNow));
    const db = openDatabase(':memory:');
    runMigrations(db);

    const app = buildApp({
      config,
      clock,
      db,
      logger: options.logger ?? false,
    });

    app.get('/test/optional', async (request) => {
      const user = await optionalUser(request);
      return { user };
    });
    app.get('/test/require-user', async (request) => {
      const user = await requireUser(request);
      return { user };
    });
    app.get('/test/require-active', async (request) => {
      const user = await requireActiveUser(request);
      return { user };
    });
    app.get('/test/require-admin', async (request) => {
      const user = await requireAdmin(request);
      return { user };
    });

    closers.push(async () => {
      await app.close();
      db.close();
    });

    return { app, clock, db, config };
  }

  async function registerAccount(
    app: ReturnType<typeof buildApp>,
    overrides: Record<string, unknown> = {},
  ) {
    return app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email: 'ania@kanaralert.test',
        password: 'bezpieczne-haslo-1',
        acceptTerms: true,
        termsVersion: TERMS_VERSION,
        ...overrides,
      },
    });
  }

  it('registers a user, normalizes email, stores clock timestamps and terms version, and issues a 7-day HS256 JWT with sub only', async () => {
    const { app, clock, db } = createTestApp();
    const sysClock = createSystemClock();
    const sysBeforeSec = Math.floor(sysClock.now() / 1000);

    const res = await registerAccount(app, {
      email: '  Ania.Kowalska@KanarAlert.TEST  ',
      password: '12345678',
    });

    const sysAfterSec = Math.ceil(sysClock.now() / 1000);
    expect(res.statusCode).toBe(201);

    const rawJson = res.json() as Record<string, unknown>;
    const body = AuthResponseSchema.parse(rawJson);
    expect(body.user).toEqual({
      id: expect.any(String),
      email: 'ania.kowalska@kanaralert.test',
      role: 'user',
      blocked: false,
    });

    // Odpowiedź nie zawiera hasła ani hasha
    const rawBodyText = res.body;
    expect(rawBodyText).not.toContain('12345678');
    expect(rawBodyText).not.toContain('password');
    expect(rawBodyText).not.toContain('scrypt');
    expect(Object.keys(rawJson.user as object).sort()).toEqual(['blocked', 'email', 'id', 'role']);

    // Weryfikacja zapisu w bazie (czas z app.clock w ms)
    const row = db
      .prepare(
        'SELECT id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at FROM users WHERE id = ?',
      )
      .get(body.user.id) as {
      id: string;
      email: string;
      password_hash: string;
      role: string;
      blocked: number;
      terms_version: string;
      terms_accepted_at: number;
      created_at: number;
    };

    expect(row.email).toBe('ania.kowalska@kanaralert.test');
    expect(row.password_hash).toMatch(/^scrypt\$/);
    expect(row.password_hash).not.toContain('12345678');
    expect(row.role).toBe('user');
    expect(row.blocked).toBe(0);
    expect(row.terms_version).toBe(TERMS_VERSION);
    expect(row.terms_accepted_at).toBe(clock.now());
    expect(row.created_at).toBe(clock.now());

    // Weryfikacja struktury JWT: HS256, tylko sub + iat + exp, 7 dni z zegara systemowego
    const header = decodeProtectedHeader(body.token);
    expect(header.alg).toBe('HS256');

    const payload = decodeJwt(body.token);
    expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'sub']);
    expect(payload.sub).toBe(body.user.id);
    expect(payload.iat).toBeGreaterThanOrEqual(sysBeforeSec);
    expect(payload.iat).toBeLessThanOrEqual(sysAfterSec);
    expect(payload.exp! - payload.iat!).toBe(7 * 24 * 60 * 60);
  });

  it('rejects registration without terms acceptance, wrong termsVersion, or password shorter than 8 chars with 400 VALIDATION', async () => {
    const { app } = createTestApp();

    const cases = [
      { acceptTerms: false },
      { acceptTerms: undefined },
      { acceptTerms: 'true' },
      { termsVersion: 'stara-wersja-0' },
      { password: '1234567' },
      { email: 'nie-email' },
    ];

    for (const overrides of cases) {
      const res = await registerAccount(app, overrides);
      expect(res.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(res.json())).toEqual({
        error: { code: 'VALIDATION', message: ERROR_MESSAGES.VALIDATION },
      });
    }
  });

  it('returns 409 EMAIL_TAKEN for duplicate email regardless of case/spaces and handles concurrent registrations without 500', async () => {
    const { app } = createTestApp();

    const first = await registerAccount(app, { email: 'Ania@KanarAlert.test' });
    expect(first.statusCode).toBe(201);

    const dup = await registerAccount(app, { email: '  ania@kanaralert.TEST ' });
    expect(dup.statusCode).toBe(409);
    expect(ApiErrorResponseSchema.parse(dup.json())).toEqual({
      error: { code: 'EMAIL_TAKEN', message: ERROR_MESSAGES.EMAIL_TAKEN },
    });

    // Wyścig dwóch równoległych rejestracji tego samego adresu
    const [r1, r2] = await Promise.all([
      registerAccount(app, { email: 'wyscig@kanaralert.test' }),
      registerAccount(app, { email: 'WYSCIG@kanaralert.test' }),
    ]);
    const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const conflictRes = r1.statusCode === 409 ? r1 : r2;
    expect(ApiErrorResponseSchema.parse(conflictRes.json())).toEqual({
      error: { code: 'EMAIL_TAKEN', message: ERROR_MESSAGES.EMAIL_TAKEN },
    });
  });

  it('returns identical response for unknown email and wrong password on login', async () => {
    const { app } = createTestApp();
    await registerAccount(app, {
      email: 'bartek@kanaralert.test',
      password: 'poprawne-haslo-99',
    });

    const wrongPasswordRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'bartek@kanaralert.test', password: 'zle-haslo-99' },
    });

    const unknownEmailRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'nieistnieje@kanaralert.test', password: 'zle-haslo-99' },
    });

    expect(wrongPasswordRes.statusCode).toBe(401);
    expect(unknownEmailRes.statusCode).toBe(401);
    expect(wrongPasswordRes.body).toBe(unknownEmailRes.body);
    expect(ApiErrorResponseSchema.parse(wrongPasswordRes.json())).toEqual({
      error: { code: 'BAD_CREDENTIALS', message: ERROR_MESSAGES.BAD_CREDENTIALS },
    });
  });

  it('logs in with trimmed/case-insensitive email and allows blocked user to log in and call /v1/auth/me', async () => {
    const { app, db } = createTestApp();
    const reg = await registerAccount(app, {
      email: 'celina@kanaralert.test',
      password: 'haslo-celiny-1',
    });
    const { user } = AuthResponseSchema.parse(reg.json());

    db.prepare('UPDATE users SET blocked = 1 WHERE id = ?').run(user.id);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: '  CELINA@KanarAlert.TEST ', password: 'haslo-celiny-1' },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = AuthResponseSchema.parse(loginRes.json());
    expect(loginBody.user).toEqual({
      id: user.id,
      email: 'celina@kanaralert.test',
      role: 'user',
      blocked: true,
    });
    expect(loginRes.body).not.toContain('haslo-celiny-1');
    expect(loginRes.body).not.toContain('scrypt');

    const meRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    const meBody = MeResponseSchema.parse(meRes.json());
    expect(meBody.user).toEqual(loginBody.user);
    expect(meRes.body).not.toContain('scrypt');
    expect(Object.keys((meRes.json() as { user: object }).user).sort()).toEqual([
      'blocked',
      'email',
      'id',
      'role',
    ]);
  });

  it('rejects expired, forged, alg:none, malformed, and deleted-user tokens with 401 UNAUTHENTICATED', async () => {
    const { app, db } = createTestApp();
    const reg = await registerAccount(app, { email: 'tokeny@kanaralert.test' });
    const { token: validToken, user } = AuthResponseSchema.parse(reg.json());

    // 1. Wygasły token
    const expiredToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime('-10s')
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));

    // 2. Podrobiony token (inny sekret)
    const forgedToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(new TextEncoder().encode('zupelnie-inny-sekret-podrobka'));

    // 3. Token z algorytmem "none"
    const algNoneToken = `${toBase64Url({ alg: 'none', typ: 'JWT' })}.${toBase64Url({
      sub: user.id,
    })}.`;

    const invalidAuthHeaders = [
      `Bearer ${expiredToken}`,
      `Bearer ${forgedToken}`,
      `Bearer ${algNoneToken}`,
      'Bearer not.a.jwt',
      'Basic dXNlcjpwYXNz',
      '',
    ];

    for (const authHeader of invalidAuthHeaders) {
      const meRes = await app.inject({
        method: 'GET',
        url: '/v1/auth/me',
        headers: { authorization: authHeader },
      });
      expect(meRes.statusCode).toBe(401);
      expect(ApiErrorResponseSchema.parse(meRes.json())).toEqual({
        error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
      });

      // optionalUser z błędnym tokenem też daje 401 (T17 wylogowuje po 401)
      const optRes = await app.inject({
        method: 'GET',
        url: '/test/optional',
        headers: { authorization: authHeader },
      });
      expect(optRes.statusCode).toBe(401);
      expect(ApiErrorResponseSchema.parse(optRes.json())).toEqual({
        error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
      });
    }

    // 4. Usunięty użytkownik z ważnym tokenem
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    const deletedRes = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${validToken}` },
    });
    expect(deletedRes.statusCode).toBe(401);
    expect(ApiErrorResponseSchema.parse(deletedRes.json())).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });
  });

  it('reads role and blocked status from DB on every request using the same token', async () => {
    const { app, db } = createTestApp();
    const reg = await registerAccount(app, { email: 'rola@kanaralert.test' });
    const { token, user } = AuthResponseSchema.parse(reg.json());
    const headers = { authorization: `Bearer ${token}` };

    // Początkowo zwykły, niezablokowany użytkownik
    expect(
      (await app.inject({ method: 'GET', url: '/test/require-active', headers })).statusCode,
    ).toBe(200);
    const nonAdminRes = await app.inject({
      method: 'GET',
      url: '/test/require-admin',
      headers,
    });
    expect(nonAdminRes.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(nonAdminRes.json())).toEqual({
      error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN },
    });

    // Awans na admina w bazie -> działa od razu na tym samym tokenie
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    const adminRes = await app.inject({
      method: 'GET',
      url: '/test/require-admin',
      headers,
    });
    expect(adminRes.statusCode).toBe(200);
    expect(MeResponseSchema.parse(adminRes.json()).user.role).toBe('admin');

    // Zablokowanie konta w bazie -> me i requireUser działają, requireActiveUser i requireAdmin dają 403 BLOCKED
    db.prepare('UPDATE users SET blocked = 1 WHERE id = ?').run(user.id);

    const meBlocked = await app.inject({ method: 'GET', url: '/v1/auth/me', headers });
    expect(meBlocked.statusCode).toBe(200);
    expect(MeResponseSchema.parse(meBlocked.json()).user.blocked).toBe(true);

    const reqUserBlocked = await app.inject({
      method: 'GET',
      url: '/test/require-user',
      headers,
    });
    expect(reqUserBlocked.statusCode).toBe(200);

    const activeBlocked = await app.inject({
      method: 'GET',
      url: '/test/require-active',
      headers,
    });
    expect(activeBlocked.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(activeBlocked.json())).toEqual({
      error: { code: 'BLOCKED', message: ERROR_MESSAGES.BLOCKED },
    });

    const adminBlocked = await app.inject({
      method: 'GET',
      url: '/test/require-admin',
      headers,
    });
    expect(adminBlocked.statusCode).toBe(403);
    expect(ApiErrorResponseSchema.parse(adminBlocked.json())).toEqual({
      error: { code: 'BLOCKED', message: ERROR_MESSAGES.BLOCKED },
    });
  });

  it('handles unauthenticated requests properly in optionalUser, requireUser, and requireAdmin', async () => {
    const { app } = createTestApp();

    const optGuest = await app.inject({ method: 'GET', url: '/test/optional' });
    expect(optGuest.statusCode).toBe(200);
    expect(optGuest.json()).toEqual({ user: null });

    const reqUserNoToken = await app.inject({ method: 'GET', url: '/test/require-user' });
    expect(reqUserNoToken.statusCode).toBe(401);
    expect(ApiErrorResponseSchema.parse(reqUserNoToken.json())).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });

    const reqAdminNoToken = await app.inject({ method: 'GET', url: '/test/require-admin' });
    expect(reqAdminNoToken.statusCode).toBe(401);
    expect(ApiErrorResponseSchema.parse(reqAdminNoToken.json())).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });
  });

  it('never writes password, password hash, or JWT token into logs during register, login, me, and errors', async () => {
    const logChunks: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(String(chunk));
        callback();
      },
    });

    const { app, db } = createTestApp({ logger: { level: 'info', stream } });
    const secretPassword = 'SuperTajneHasloLogi987!';

    // Rejestracja (201)
    const regRes = await registerAccount(app, {
      email: 'logi@kanaralert.test',
      password: secretPassword,
    });
    expect(regRes.statusCode).toBe(201);
    const { token, user } = AuthResponseSchema.parse(regRes.json());

    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as {
      password_hash: string;
    };
    const [, , , , saltHex, hashHex] = row.password_hash.split('$');

    // Duplikat rejestracji (409)
    await registerAccount(app, {
      email: 'logi@kanaralert.test',
      password: secretPassword,
    });

    // Błąd walidacji (400)
    await registerAccount(app, {
      email: 'logi2@kanaralert.test',
      password: secretPassword,
      acceptTerms: false,
    });

    // Logowanie udane (200) i błędne (401)
    const loginOk = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'logi@kanaralert.test', password: secretPassword },
    });
    expect(loginOk.statusCode).toBe(200);
    const loginToken = AuthResponseSchema.parse(loginOk.json()).token;

    await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'logi@kanaralert.test', password: 'ZleHasloDoLogow987!' },
    });

    // /v1/auth/me (200) i z błędnym tokenem (401)
    await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });
    await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: 'Bearer sekretny-podrobiony-token-xyz' },
    });

    const allLogs = logChunks.join('');
    expect(allLogs.length).toBeGreaterThan(0);
    expect(allLogs).toContain('/v1/auth/register');
    expect(allLogs).toContain('/v1/auth/login');
    expect(allLogs).toContain('/v1/auth/me');

    expect(allLogs).not.toContain(secretPassword);
    expect(allLogs).not.toContain('ZleHasloDoLogow987!');
    expect(allLogs).not.toContain(row.password_hash);
    expect(allLogs).not.toContain(saltHex!);
    expect(allLogs).not.toContain(hashHex!);
    expect(allLogs).not.toContain(token);
    expect(allLogs).not.toContain(loginToken);
    expect(allLogs).not.toContain('sekretny-podrobiony-token-xyz');
  });
});
