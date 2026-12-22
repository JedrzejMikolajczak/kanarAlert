import { Writable } from 'node:stream';
import path from 'node:path';
import {
  APP_NAME,
  ApiErrorResponseSchema,
  ConfigResponseSchema,
  ERROR_MESSAGES,
  IsoDateTimeSchema,
} from '@kanaralert/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError, buildApp, parseOrThrow } from './app';
import {
  createClock,
  createDemoClock,
  createManualClock,
  createSystemClock,
  formatWarsawIso,
} from './clock';
import { loadConfig, type AppConfig } from './config';
import { DEMO_LOCATION, openDatabase, runMigrations } from './db';

const DEMO_NOW = '2026-12-16T15:30:00+01:00';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-secret-do-not-use-in-prod',
    demoMode: true,
    demoNow: DEMO_NOW,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'simulated',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
    ...overrides,
  };
}

describe('clock', () => {
  it('starts demo clock at DEMO_NOW and advances with monotonic clock', () => {
    let mono = 10_000;
    const clock = createDemoClock(DEMO_NOW, () => mono);

    expect(clock.now()).toBe(Date.parse(DEMO_NOW));
    expect(clock.nowIso()).toBe(DEMO_NOW);

    mono += 65_000;
    expect(clock.now()).toBe(Date.parse(DEMO_NOW) + 65_000);
    expect(clock.nowIso()).toBe('2026-12-16T15:31:05+01:00');
  });

  it('advances demo clock in real time using default monotonic timer', async () => {
    const clock = createDemoClock(DEMO_NOW);
    const t0 = clock.now();
    await new Promise((resolve) => setTimeout(resolve, 25));
    const t1 = clock.now();

    expect(t0).toBeGreaterThanOrEqual(Date.parse(DEMO_NOW));
    expect(t1).toBeGreaterThan(t0);
  });

  it('uses system clock when demoMode is false', () => {
    const sysClock = createSystemClock();
    const viaFactory = createClock({ demoMode: false, demoNow: DEMO_NOW });

    const before = sysClock.now();
    const current = viaFactory.now();
    const after = sysClock.now();

    expect(current).toBeGreaterThanOrEqual(before);
    expect(current).toBeLessThanOrEqual(after);
    expect(IsoDateTimeSchema.safeParse(viaFactory.nowIso()).success).toBe(true);
  });

  it('formats winter (+01:00) and summer (+02:00) Europe/Warsaw ISO timestamps', () => {
    // Zima (CET, UTC+1)
    const winterEpoch = Date.UTC(2026, 11, 16, 14, 30, 0);
    expect(formatWarsawIso(winterEpoch)).toBe('2026-12-16T15:30:00+01:00');

    // Lato (CEST, UTC+2)
    const summerEpoch = Date.UTC(2026, 6, 15, 13, 30, 0);
    expect(formatWarsawIso(summerEpoch)).toBe('2026-07-15T15:30:00+02:00');
  });
});

describe('config', () => {
  it('throws a helpful error when JWT_SECRET is missing or empty', () => {
    expect(() => loadConfig({}, { loadEnvFile: false })).toThrow(/JWT_SECRET.*randomBytes/i);
    expect(() => loadConfig({ JWT_SECRET: '   ' }, { loadEnvFile: false })).toThrow(/JWT_SECRET/i);
  });

  it('loads defaults, resolves relative paths against rootDir, and allows missing SEED_PASSWORD', () => {
    const rootDir = '/workspace/kanaralert';
    const config = loadConfig(
      {
        JWT_SECRET: 'secret-value',
      },
      { loadEnvFile: false, rootDir },
    );

    expect(config.port).toBe(3000);
    expect(config.demoMode).toBe(true);
    expect(config.demoNow).toBe('2026-12-16T15:30:00+01:00');
    expect(config.rtMode).toBe('simulated');
    expect(config.seedPassword).toBeUndefined();
    expect(config.dbPath).toBe(path.resolve(rootDir, './data/kanaralert.sqlite'));
    expect(config.gtfsZip).toBe(path.resolve(rootDir, './data/gtfs/20261215_20261223.zip'));
  });

  it('preserves :memory: DB_PATH and rejects invalid values', () => {
    const mem = loadConfig(
      { JWT_SECRET: 'secret', DB_PATH: ':memory:', DEMO_MODE: '0' },
      { loadEnvFile: false },
    );
    expect(mem.dbPath).toBe(':memory:');
    expect(mem.demoMode).toBe(false);

    expect(() =>
      loadConfig({ JWT_SECRET: 'secret', DEMO_NOW: 'not-a-date' }, { loadEnvFile: false }),
    ).toThrow(/DEMO_NOW/);
  });
});

describe('API core (health, /v1/config, errors, CORS, logging)', () => {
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

    closers.push(async () => {
      await app.close();
      db.close();
    });

    return { app, clock, db, config };
  }

  it('GET /health returns 200 with ok status', async () => {
    const { app } = createTestApp();
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', app: APP_NAME });
  });

  it('GET /v1/config validates against ConfigResponseSchema and reflects demo clock and demoMode', async () => {
    const { app, clock } = createTestApp({ config: { demoMode: true } });

    const first = await app.inject({ method: 'GET', url: '/v1/config' });
    expect(first.statusCode).toBe(200);
    const body1 = ConfigResponseSchema.parse(first.json());
    expect(body1.serverTime).toBe(DEMO_NOW);
    expect(body1.demoMode).toBe(true);
    expect(body1.demoLocation).toEqual(DEMO_LOCATION);
    expect(body1.gtfs.validFrom).toBe('2026-12-15');
    expect(body1.gtfs.validTo).toBe('2026-12-23');

    clock.advance(120_000);
    const second = await app.inject({ method: 'GET', url: '/v1/config' });
    const body2 = ConfigResponseSchema.parse(second.json());
    expect(body2.serverTime).toBe('2026-12-16T15:32:00+01:00');
  });

  it('GET /v1/config returns demoLocation: null when demoMode is false', async () => {
    const { app } = createTestApp({ config: { demoMode: false } });

    const response = await app.inject({ method: 'GET', url: '/v1/config' });
    expect(response.statusCode).toBe(200);
    const body = ConfigResponseSchema.parse(response.json());
    expect(body.demoMode).toBe(false);
    expect(body.demoLocation).toBeNull();
  });

  it('handles Zod validation errors, invalid JSON, 404, AppError, and 500 without leaking details', async () => {
    const { app } = createTestApp();

    const TestBodySchema = z.object({ name: z.string().min(3) });
    app.post('/test/zod-parse', async (req) => {
      return TestBodySchema.parse(req.body);
    });
    app.post('/test/parse-or-throw', async (req) => {
      return parseOrThrow(TestBodySchema, req.body);
    });
    app.get('/test/boom', async () => {
      throw new Error('SECRET_DB_INTERNAL_DETAIL_12345');
    });
    app.get('/test/limit', async () => {
      throw new AppError('REPORT_LIMIT', undefined, { retryAt: '2026-12-16T16:15:00+01:00' });
    });

    // 1. ZodError -> 400 VALIDATION
    const zodRes = await app.inject({
      method: 'POST',
      url: '/test/zod-parse',
      payload: { name: 'a' },
    });
    expect(zodRes.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(zodRes.json())).toEqual({
      error: { code: 'VALIDATION', message: ERROR_MESSAGES.VALIDATION },
    });

    // 2. parseOrThrow -> 400 VALIDATION
    const helperRes = await app.inject({
      method: 'POST',
      url: '/test/parse-or-throw',
      payload: { name: '' },
    });
    expect(helperRes.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(helperRes.json())).toEqual({
      error: { code: 'VALIDATION', message: ERROR_MESSAGES.VALIDATION },
    });

    // 3. Invalid JSON -> 400 VALIDATION
    const badJsonRes = await app.inject({
      method: 'POST',
      url: '/test/zod-parse',
      headers: { 'content-type': 'application/json' },
      payload: '{bad-json',
    });
    expect(badJsonRes.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(badJsonRes.json())).toEqual({
      error: { code: 'VALIDATION', message: ERROR_MESSAGES.VALIDATION },
    });

    // 4. Unknown route -> 404 NOT_FOUND
    const notFoundRes = await app.inject({
      method: 'GET',
      url: '/v1/does-not-exist',
    });
    expect(notFoundRes.statusCode).toBe(404);
    expect(ApiErrorResponseSchema.parse(notFoundRes.json())).toEqual({
      error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND },
    });

    // 5. Unexpected exception -> 500 INTERNAL without leaking details
    const boomRes = await app.inject({
      method: 'GET',
      url: '/test/boom',
    });
    expect(boomRes.statusCode).toBe(500);
    expect(boomRes.body).not.toContain('SECRET_DB_INTERNAL_DETAIL_12345');
    expect(ApiErrorResponseSchema.parse(boomRes.json())).toEqual({
      error: { code: 'INTERNAL', message: ERROR_MESSAGES.INTERNAL },
    });

    // 6. REPORT_LIMIT with retryAt -> 429
    const limitRes = await app.inject({
      method: 'GET',
      url: '/test/limit',
    });
    expect(limitRes.statusCode).toBe(429);
    expect(ApiErrorResponseSchema.parse(limitRes.json())).toEqual({
      error: {
        code: 'REPORT_LIMIT',
        message: ERROR_MESSAGES.REPORT_LIMIT,
        retryAt: '2026-12-16T16:15:00+01:00',
      },
    });
  });

  it('allows CORS for local Vite origins on any port and rejects external origins', async () => {
    const { app } = createTestApp();

    const viteLocalhost = await app.inject({
      method: 'GET',
      url: '/v1/config',
      headers: { origin: 'http://localhost:5173' },
    });
    expect(viteLocalhost.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const viteLoopback = await app.inject({
      method: 'GET',
      url: '/v1/config',
      headers: { origin: 'http://127.0.0.1:4174' },
    });
    expect(viteLoopback.headers['access-control-allow-origin']).toBe('http://127.0.0.1:4174');

    const external = await app.inject({
      method: 'GET',
      url: '/v1/config',
      headers: { origin: 'https://evil.example.com' },
    });
    expect(external.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not log Authorization header, request body, or query string', async () => {
    const logChunks: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(String(chunk));
        callback();
      },
    });

    const { app } = createTestApp({ logger: { level: 'info', stream } });
    app.post('/test/echo', async () => ({ ok: true }));

    const response = await app.inject({
      method: 'POST',
      url: '/test/echo?lat=52.4077&secretQuery=top-secret-param',
      headers: {
        authorization: 'Bearer super-secret-jwt-token-999',
        'content-type': 'application/json',
      },
      payload: {
        password: 'ultra-secret-password',
        lat: 52.407734,
        lon: 16.91267,
      },
    });
    expect(response.statusCode).toBe(200);

    const allLogs = logChunks.join('');
    expect(allLogs.length).toBeGreaterThan(0);
    expect(allLogs).toContain('/test/echo');
    expect(allLogs).not.toContain('super-secret-jwt-token-999');
    expect(allLogs).not.toContain('ultra-secret-password');
    expect(allLogs).not.toContain('52.4077');
    expect(allLogs).not.toContain('top-secret-param');
    expect(allLogs).not.toContain('secretQuery');
  });
});
