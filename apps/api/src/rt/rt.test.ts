import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  PlanRefreshResponseSchema,
  PlanResponseSchema,
  ReportSuggestionsResponseSchema,
  StopDeparturesResponseSchema,
} from '@kanaralert/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app';
import { createManualClock } from '../clock';
import { DEFAULT_GTFS_RT_URL, loadConfig, type AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../gtfs/importTestHelpers';
import {
  buildLiveDelaySnapshot,
  computeTripRtSchedule,
  createLiveDelayService,
  createRtDelayService,
  createRtSnapshotFromLiveSnapshot,
  createSimulatedDelayProvider,
  decodeTripUpdatesFeed,
  DEFAULT_MAX_AGE_MS,
  encodeTripUpdatesFeed,
  isRtApplicableToTripInstance,
  lookupDelayInSnapshot,
  lookupTripStopStateInSnapshot,
  MAX_SIMULATED_DELAY_S,
  normalizeLiveDelay,
  RT_START_HORIZON_MS,
} from './index';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-secret-do-not-use-in-prod',
    demoMode: true,
    demoNow: '2026-12-16T08:03:00+01:00',
    gtfsZip: '/tmp/test.zip',
    rtMode: 'live',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
    ...overrides,
  };
}

describe('RT config validation (uczciwość danych)', () => {
  it('defaults RT_MODE to simulated in demo mode and off in non-demo mode', () => {
    const demo = loadConfig({ JWT_SECRET: 'secret', DEMO_MODE: '1' }, { loadEnvFile: false });
    expect(demo.rtMode).toBe('simulated');
    expect(demo.gtfsRtUrl).toBe(DEFAULT_GTFS_RT_URL);

    const prod = loadConfig({ JWT_SECRET: 'secret', DEMO_MODE: '0' }, { loadEnvFile: false });
    expect(prod.rtMode).toBe('off');
  });

  it('forbids RT_MODE=simulated when DEMO_MODE=0 so demo delays are never shown as live', () => {
    expect(() =>
      loadConfig(
        { JWT_SECRET: 'secret', DEMO_MODE: '0', RT_MODE: 'simulated' },
        { loadEnvFile: false },
      ),
    ).toThrow(/simulated.*DEMO_MODE=0/i);
  });

  it('allows RT_MODE=live in both DEMO_MODE=0 and DEMO_MODE=1 and validates GTFS_RT_URL', () => {
    const liveProd = loadConfig(
      {
        JWT_SECRET: 'secret',
        DEMO_MODE: '0',
        RT_MODE: 'live',
        GTFS_RT_URL: 'http://127.0.0.1:4123/trip_updates.pb',
      },
      { loadEnvFile: false },
    );
    expect(liveProd.rtMode).toBe('live');
    expect(liveProd.gtfsRtUrl).toBe('http://127.0.0.1:4123/trip_updates.pb');

    const liveDemo = loadConfig(
      { JWT_SECRET: 'secret', DEMO_MODE: '1', RT_MODE: 'live' },
      { loadEnvFile: false },
    );
    expect(liveDemo.rtMode).toBe('live');

    expect(() =>
      loadConfig(
        { JWT_SECRET: 'secret', GTFS_RT_URL: 'ftp://example.com/trip_updates.pb' },
        { loadEnvFile: false },
      ),
    ).toThrow(/GTFS_RT_URL/);
  });
});

describe('RT mode: off', () => {
  it('always returns null', () => {
    const service = createRtDelayService({ mode: 'off' });
    service.start();
    expect(service.getDelay('1_5756094^Y+', 0)).toBeNull();
    expect(service.getDelay('1_5756094^Y+', 10)).toBeNull();
    service.stop();
  });
});

describe('RT mode: simulated', () => {
  it('is deterministic across restarts, constant along a trip, and delays ~40% of trips by 0..8 min', () => {
    const providerA = createSimulatedDelayProvider();
    const providerB = createSimulatedDelayProvider();

    let delayedCount = 0;
    const total = 5000;

    for (let i = 0; i < total; i += 1) {
      const tripId = `1_${5756000 + i}^Y+`;
      const d0 = providerA(tripId, 0);
      const d5 = providerA(tripId, 5);
      const d20 = providerA(tripId, 20);
      const dRestart = providerB(tripId, 0);

      // Identyczne po restarcie
      expect(d0).toBe(dRestart);
      // Stałe na wszystkich przystankach kursu (nie odwraca kolejności przystanków)
      expect(d5).toBe(d0);
      expect(d20).toBe(d0);

      if (d0 !== null) {
        delayedCount += 1;
        expect(Number.isInteger(d0)).toBe(true);
        expect(d0).toBeGreaterThanOrEqual(0);
        expect(d0).toBeLessThanOrEqual(MAX_SIMULATED_DELAY_S);
      }
    }

    const ratio = delayedCount / total;
    expect(ratio).toBeGreaterThan(0.37);
    expect(ratio).toBeLessThan(0.43);
  });
});

describe('GTFS-RT protobuf decoding and delay lookup rules', () => {
  it('handles negative delay at terminus (stop_sequence=0 -> 0), keeps negative delay mid-route, and propagates forward only', () => {
    const feedTs = 1_797_957_600;
    const pb = encodeTripUpdatesFeed({
      timestampS: feedTs,
      tripUpdates: [
        // Pułapka 4: pojazd na pętli z dużym ujemnym opóźnieniem
        {
          tripId: 'TRIP_TERMINUS',
          stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: -2399 }],
        },
        // Zwykłe małe ujemne opóźnienie w trasie (przed czasem) zostaje
        {
          tripId: 'TRIP_EARLY_ROUTE',
          stopTimeUpdates: [{ stopSequence: 12, arrivalDelayS: -72 }],
        },
        // Pułapka 3: jeden wpis na kurs przenosi się na dalsze, nie na wcześniejsze
        {
          tripId: 'TRIP_DELAYED',
          stopTimeUpdates: [{ stopSequence: 5, arrivalDelayS: 180 }],
        },
        // Wiele wpisów na kurs + fallback departure.delay
        {
          tripId: 'TRIP_MULTI',
          stopTimeUpdates: [
            { stopSequence: 7, departureDelayS: 240 },
            { stopSequence: 2, arrivalDelayS: 60 },
          ],
        },
        // Ignorowane wpisy: deleted, canceled, skipped
        {
          tripId: 'TRIP_DELETED',
          isDeleted: true,
          stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 300 }],
        },
        {
          tripId: 'TRIP_CANCELED',
          scheduleRelationship: 3,
          stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 300 }],
        },
        {
          tripId: 'TRIP_SKIPPED',
          stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 300, scheduleRelationship: 1 }],
        },
      ],
    });

    const decoded = decodeTripUpdatesFeed(pb);
    expect(decoded.gtfsRealtimeVersion).toBe('1.0');
    expect(decoded.timestampS).toBe(feedTs);

    const snapshot = buildLiveDelaySnapshot(decoded);
    expect(snapshot).not.toBeNull();

    const nowMs = feedTs * 1000 + 10_000;

    // Pętla (stop_sequence=0, delay=-2399) -> 0 na pętli i dalszych przystankach
    expect(normalizeLiveDelay(0, -2399)).toBe(0);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_TERMINUS', 0, nowMs)).toBe(0);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_TERMINUS', 3, nowMs)).toBe(0);

    // W trasie przed czasem (stop_sequence=12, delay=-72) -> null przed 12, -72 od 12
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_EARLY_ROUTE', 11, nowMs)).toBeNull();
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_EARLY_ROUTE', 12, nowMs)).toBe(-72);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_EARLY_ROUTE', 20, nowMs)).toBe(-72);

    // Przeniesienie tylko na dalsze przystanki
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_DELAYED', 0, nowMs)).toBeNull();
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_DELAYED', 4, nowMs)).toBeNull();
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_DELAYED', 5, nowMs)).toBe(180);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_DELAYED', 6, nowMs)).toBe(180);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_DELAYED', 30, nowMs)).toBe(180);

    // Wiele wpisów na kurs
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_MULTI', 1, nowMs)).toBeNull();
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_MULTI', 2, nowMs)).toBe(60);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_MULTI', 6, nowMs)).toBe(60);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_MULTI', 7, nowMs)).toBe(240);
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_MULTI', 9, nowMs)).toBe(240);

    // Ignorowane przez lookupDelayInSnapshot (zwraca null), ale widoczne w pełnym stanie RT
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_DELETED', 0, nowMs)).toBeNull();
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_CANCELED', 0, nowMs)).toBeNull();
    expect(lookupDelayInSnapshot(snapshot, 'TRIP_SKIPPED', 1, nowMs)).toBeNull();

    expect(lookupTripStopStateInSnapshot(snapshot, 'TRIP_DELETED', 0, nowMs)).toEqual({
      status: 'scheduled',
    });
    expect(lookupTripStopStateInSnapshot(snapshot, 'TRIP_CANCELED', 0, nowMs)).toEqual({
      status: 'canceled',
    });
    expect(lookupTripStopStateInSnapshot(snapshot, 'TRIP_SKIPPED', 1, nowMs)).toEqual({
      status: 'skipped',
    });
    // Pojedynczy wpis SKIPPED na przystanku 1 nie oznacza, że pojazd minął przystanek 0
    expect(lookupTripStopStateInSnapshot(snapshot, 'TRIP_SKIPPED', 0, nowMs)).toEqual({
      status: 'scheduled',
    });
    // Przystanki przed zgłoszonym stop_sequence opóźnienia są oznaczone jako minięte (passed)
    expect(lookupTripStopStateInSnapshot(snapshot, 'TRIP_DELAYED', 4, nowMs)).toEqual({
      status: 'passed',
    });
    expect(lookupTripStopStateInSnapshot(snapshot, 'TRIP_DELAYED', 5, nowMs)).toEqual({
      status: 'realtime',
      delayS: 180,
      sourceStopSequence: 5,
    });
  });

  it('enforces shared 120-min applicability rule and monotonic trip times across multi-entry updates', () => {
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const min = 60_000;

    // Granica 120 min przed startem
    expect(
      isRtApplicableToTripInstance({
        scheduledStartMs: nowMs + RT_START_HORIZON_MS,
        scheduledEndMs: nowMs + RT_START_HORIZON_MS + 30 * min,
        nowMs,
      }),
    ).toBe(true);
    expect(
      isRtApplicableToTripInstance({
        scheduledStartMs: nowMs + RT_START_HORIZON_MS + 1,
        scheduledEndMs: nowMs + RT_START_HORIZON_MS + 30 * min,
        nowMs,
      }),
    ).toBe(false);

    // Kurs rozkładowo zakończony 10 min temu, ale z opóźnieniem +15 min nadal jedzie
    expect(
      isRtApplicableToTripInstance({
        scheduledStartMs: nowMs - 40 * min,
        scheduledEndMs: nowMs - 10 * min,
        maxPositiveDelayS: 15 * 60,
        nowMs,
      }),
    ).toBe(true);

    // Kurs z poprzedniego dnia (zakończony 23 h temu) nigdy nie dostaje dzisiejszego opóźnienia
    expect(
      isRtApplicableToTripInstance({
        scheduledStartMs: nowMs - 24 * 60 * min,
        scheduledEndMs: nowMs - 23 * 60 * min,
        maxPositiveDelayS: 24 * 3600,
        nowMs,
      }),
    ).toBe(false);

    // Kurs przyspieszony (ujemne opóźnienie) nadal podlega RT, żeby został odrzucony jako odjechały
    expect(
      isRtApplicableToTripInstance({
        scheduledStartMs: nowMs - 15 * min,
        scheduledEndMs: nowMs + 5 * min,
        maxPositiveDelayS: 0,
        nowMs,
      }),
    ).toBe(true);

    // Monotoniczność przy wielu wpisach: stop 1 ma +600 s (15:45), stop 2 ma +120 s (15:40 -> podciągnięty do 15:45)
    // oraz przystanek 0 jako passed nie blokuje wcześniejszego przyspieszenia na przystanku 1
    const feedTs = 1_797_957_600;
    const pb = encodeTripUpdatesFeed({
      timestampS: feedTs,
      tripUpdates: [
        {
          tripId: 'T_MONO',
          stopTimeUpdates: [
            { stopSequence: 1, arrivalDelayS: 600 },
            { stopSequence: 2, arrivalDelayS: 120 },
          ],
        },
        {
          tripId: 'T_EARLY',
          stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: -180 }],
        },
      ],
    });
    const liveSnap = buildLiveDelaySnapshot(decodeTripUpdatesFeed(pb))!;
    const rtSnap = createRtSnapshotFromLiveSnapshot(liveSnap, 'live:test');
    const originMs = Date.parse('2026-12-16T00:00:00+01:00');
    const h = 3600;

    const mono = computeTripRtSchedule({
      tripId: 'T_MONO',
      originMs,
      stopSequences: [0, 1, 2, 3],
      schedArrS: [15 * h + 30 * 60, 15 * h + 35 * 60, 15 * h + 38 * 60, 15 * h + 42 * 60],
      schedDepS: [15 * h + 30 * 60, 15 * h + 35 * 60, 15 * h + 38 * 60, 15 * h + 42 * 60],
      nowMs,
      rtSnapshot: rtSnap,
    });
    expect(mono.applicable).toBe(true);
    expect(Array.from(mono.passed)).toEqual([1, 0, 0, 0]);
    // Stop 1: 15:35 + 10m = 15:45; Stop 2: 15:38 + 2m = 15:40 -> clamped to 15:45; Stop 3: 15:42 + 2m = 15:44 -> clamped to 15:45
    expect(mono.expArrS[1]).toBe(15 * h + 45 * 60);
    expect(mono.expArrS[2]).toBe(15 * h + 45 * 60);
    expect(mono.expArrS[3]).toBe(15 * h + 45 * 60);
    expect(mono.expDepS[2]!).toBeGreaterThanOrEqual(mono.expDepS[1]!);
    expect(mono.expDepS[3]!).toBeGreaterThanOrEqual(mono.expDepS[2]!);

    // Przystanek 0 (15:30, passed) nie może podciągnąć przyspieszonego przystanku 1 (15:32 - 3m = 15:29) do 15:30,
    // a sam dostaje spójną przewidywaną godzinę (15:30 - 3m = 15:27 <= 15:29), zachowując monotoniczność.
    const early = computeTripRtSchedule({
      tripId: 'T_EARLY',
      originMs,
      stopSequences: [0, 1, 2],
      schedArrS: [15 * h + 30 * 60, 15 * h + 32 * 60, 15 * h + 36 * 60],
      schedDepS: [15 * h + 30 * 60, 15 * h + 32 * 60, 15 * h + 36 * 60],
      nowMs,
      rtSnapshot: rtSnap,
    });
    expect(Array.from(early.passed)).toEqual([1, 0, 0]);
    expect(Array.from(early.realtime)).toEqual([1, 1, 1]);
    expect(early.expDepS[0]).toBe(15 * h + 27 * 60);
    expect(early.expDepS[1]).toBe(15 * h + 29 * 60);
    expect(early.expArrS[2]).toBe(15 * h + 33 * 60);
    expect(early.expDepS[0]!).toBeLessThanOrEqual(early.expArrS[1]!);
  });

  it('zeroes negative terminus delay even when first stop_sequence > 0 (e.g. stop_sequence=1, -741 s) while keeping mid-route negative delay', () => {
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const feedTs = Math.floor(nowMs / 1000);
    const pb = encodeTripUpdatesFeed({
      timestampS: feedTs,
      tripUpdates: [
        // Kurs czekający na pętli z pierwszym przystankiem stop_sequence=1 (jak 1_6318834^N z 2026-12-29)
        {
          tripId: 'T_LOOP_SEQ1',
          stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: -741 }],
        },
        // Kurs z pierwszym przystankiem stop_sequence=1, który jest już w trasie na stop_sequence=2 (-72 s)
        {
          tripId: 'T_ROUTE_SEQ2',
          stopTimeUpdates: [{ stopSequence: 2, arrivalDelayS: -72 }],
        },
        // Wielowpisowy kurs: pętla stop_sequence=1 (-741 s -> 0), ale w trasie stop_sequence=3 (-60 s zostaje!)
        {
          tripId: 'T_MULTI_SEQ1',
          stopTimeUpdates: [
            { stopSequence: 1, arrivalDelayS: -741 },
            { stopSequence: 3, arrivalDelayS: -60 },
          ],
        },
      ],
    });
    const liveSnap = buildLiveDelaySnapshot(decodeTripUpdatesFeed(pb))!;
    const rtSnap = createRtSnapshotFromLiveSnapshot(liveSnap, 'live:loop-seq1');
    const originMs = Date.parse('2026-12-16T00:00:00+01:00');
    const h = 3600;
    const sched = [15 * h + 45 * 60, 15 * h + 50 * 60, 15 * h + 55 * 60];

    const loopRes = computeTripRtSchedule({
      tripId: 'T_LOOP_SEQ1',
      originMs,
      stopSequences: [1, 2, 3],
      schedArrS: sched,
      schedDepS: sched,
      nowMs,
      rtSnapshot: rtSnap,
    });
    expect(loopRes.applicable).toBe(true);
    expect(Array.from(loopRes.expDepS)).toEqual(sched);
    expect(Array.from(loopRes.expArrS)).toEqual(sched);
    expect(Array.from(loopRes.realtime)).toEqual([1, 1, 1]);

    const midRouteRes = computeTripRtSchedule({
      tripId: 'T_ROUTE_SEQ2',
      originMs,
      stopSequences: [1, 2, 3],
      schedArrS: sched,
      schedDepS: sched,
      nowMs,
      rtSnapshot: rtSnap,
    });
    expect(Array.from(midRouteRes.passed)).toEqual([1, 0, 0]);
    expect(midRouteRes.expDepS[1]).toBe(sched[1]! - 72);
    expect(midRouteRes.expArrS[2]).toBe(sched[2]! - 72);

    const multiRes = computeTripRtSchedule({
      tripId: 'T_MULTI_SEQ1',
      originMs,
      stopSequences: [1, 2, 3],
      schedArrS: sched,
      schedDepS: sched,
      nowMs,
      rtSnapshot: rtSnap,
    });
    expect(multiRes.expDepS[0]).toBe(sched[0]);
    expect(multiRes.expDepS[1]).toBe(sched[1]);
    expect(multiRes.expArrS[2]).toBe(sched[2]! - 60);
  });

  it('expires data strictly after 3 minutes from header.timestamp', () => {
    const feedTs = 1_797_957_600;
    const pb = encodeTripUpdatesFeed({
      timestampS: feedTs,
      tripUpdates: [{ tripId: 'T1', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 120 }] }],
    });
    const snapshot = buildLiveDelaySnapshot(decodeTripUpdatesFeed(pb));

    const feedMs = feedTs * 1000;
    expect(lookupDelayInSnapshot(snapshot, 'T1', 0, feedMs + DEFAULT_MAX_AGE_MS - 1)).toBe(120);
    expect(lookupDelayInSnapshot(snapshot, 'T1', 0, feedMs + DEFAULT_MAX_AGE_MS)).toBe(120);
    expect(lookupDelayInSnapshot(snapshot, 'T1', 0, feedMs + DEFAULT_MAX_AGE_MS + 1)).toBeNull();
  });

  it('treats missing header.timestamp as no data and rejects HTML, empty, or corrupted payloads', () => {
    const noTsPb = encodeTripUpdatesFeed({
      tripUpdates: [{ tripId: 'T1', stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 60 }] }],
    });
    const decodedNoTs = decodeTripUpdatesFeed(noTsPb);
    expect(decodedNoTs.timestampS).toBeNull();
    expect(buildLiveDelaySnapshot(decodedNoTs)).toBeNull();

    expect(() => decodeTripUpdatesFeed(new Uint8Array(0))).toThrow();
    expect(() =>
      decodeTripUpdatesFeed(new TextEncoder().encode('<!DOCTYPE html><html>502</html>')),
    ).toThrow();
    expect(() => decodeTripUpdatesFeed(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toThrow();
  });
});

describe('RT mode: live HTTP service and departures integration', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function startMockRtServer(
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  ) {
    const server = http.createServer(handler);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind mock HTTP server');
    }
    const url = `http://127.0.0.1:${address.port}/trip_updates.pb`;
    let closed = false;
    const close = async () => {
      if (closed) {
        return;
      }
      closed = true;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    };
    cleanups.push(close);
    return { url, close };
  }

  it('serves live delays on departures endpoint and falls back to schedule when source is cut off and data ages past 3 min', async () => {
    const realClock = createManualClock(Date.UTC(2026, 11, 22, 16, 0, 0));
    let mode: 'ok' | 'http500' | 'html' | 'corrupt' = 'ok';

    const server = await startMockRtServer((_req, res) => {
      if (mode === 'http500') {
        res.statusCode = 500;
        res.end('Internal Server Error');
        return;
      }
      if (mode === 'html') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html');
        res.end('<html><body>Maintenance</body></html>');
        return;
      }
      if (mode === 'corrupt') {
        res.statusCode = 200;
        res.end(Buffer.from([0x08, 0xff, 0xff, 0xff, 0x7f, 0xff]));
        return;
      }

      const feedTs = Math.floor(realClock.now() / 1000);
      const pb = encodeTripUpdatesFeed({
        timestampS: feedTs,
        tripUpdates: [
          // T1_0800 (rozkładowo 08:00 na S1) opóźniony o +300 s -> 08:05 (pokazuje się po 08:03!)
          {
            tripId: 'T1_0800',
            stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: 300 }],
          },
          // T1_0820 (rozkładowo 08:20 na S1) na pętli z ujemnym opóźnieniem -900 s -> 0
          {
            tripId: 'T1_0820',
            stopTimeUpdates: [{ stopSequence: 0, arrivalDelayS: -900 }],
          },
        ],
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(Buffer.from(pb));
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-rt-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    const warnSpy = vi.fn();
    const infoSpy = vi.fn();
    const liveService = createLiveDelayService({
      url: server.url,
      realClock,
      refreshIntervalMs: 60_000,
      logger: { warn: warnSpy, info: infoSpy },
    });

    // Zegar demo (16.12 08:03) różni się od zegara rzeczywistego (22.12 16:00) — live używa realClock!
    const appClock = createManualClock(Date.parse('2026-12-16T08:03:00+01:00'));
    const app = buildApp({
      config: makeTestConfig({ rtMode: 'live', demoNow: '2026-12-16T08:03:00+01:00' }),
      clock: appClock,
      db,
      logger: false,
      getDelay: liveService.getDelay,
    });

    cleanups.push(async () => {
      liveService.stop();
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const centrumId = (
      db.prepare('SELECT group_id FROM gtfs_stops WHERE stop_id = ?').get('S1') as {
        group_id: string;
      }
    ).group_id;

    // 1. Poprawne pobranie -> widać opóźniony kurs T1_0800 (08:00 -> 08:05) oraz T1_0820 z delayS=0 (zamiast -900)
    expect(await liveService.refreshOnce()).toBe(true);
    const resLive = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=2`,
    });
    expect(resLive.statusCode).toBe(200);
    const liveBody = StopDeparturesResponseSchema.parse(resLive.json());
    expect(liveBody.departures[0]).toMatchObject({
      line: '1',
      scheduledAt: '2026-12-16T08:00:00+01:00',
      expectedAt: '2026-12-16T08:05:00+01:00',
      delayS: 300,
      realtime: true,
    });
    expect(liveBody.departures[1]).toMatchObject({
      line: '1',
      scheduledAt: '2026-12-16T08:20:00+01:00',
      expectedAt: '2026-12-16T08:20:00+01:00',
      delayS: 0,
      realtime: true,
    });

    // 2. Błędy źródła (500, HTML, uszkodzony .pb) nie psują tablicy i nie zalewają logów przy powtórzeniach
    mode = 'http500';
    expect(await liveService.refreshOnce()).toBe(false);
    expect(await liveService.refreshOnce()).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1); // tłumienie identycznych błędów

    mode = 'html';
    expect(await liveService.refreshOnce()).toBe(false);
    mode = 'corrupt';
    expect(await liveService.refreshOnce()).toBe(false);

    // 3. Odcinamy źródło całkowicie i przesuwamy zegar rzeczywisty o > 3 min -> powrót do rozkładu
    await server.close();
    expect(await liveService.refreshOnce()).toBe(false);

    realClock.advance(DEFAULT_MAX_AGE_MS + 1000);

    const resFallback = await app.inject({
      method: 'GET',
      url: `/v1/stops/${centrumId}/departures?limit=2`,
    });
    expect(resFallback.statusCode).toBe(200);
    const fallbackBody = StopDeparturesResponseSchema.parse(resFallback.json());
    // T1_0800 już nie jest opóźniony, więc po 08:03 pierwszy kurs to T1_0820 rozkładowo
    expect(fallbackBody.departures[0]).toMatchObject({
      line: '1',
      scheduledAt: '2026-12-16T08:20:00+01:00',
      expectedAt: '2026-12-16T08:20:00+01:00',
      delayS: null,
      realtime: false,
    });
  });

  it('prevents overlapping fetches, enforces max body size, and aborts on timeout or stop()', async () => {
    const realClock = createManualClock(Date.UTC(2026, 11, 22, 16, 0, 0));

    // 1. Brak nakładających się pobrań
    let resolveFirstFetch!: () => void;
    let fetchCalls = 0;
    const slowFetch: typeof fetch = () => {
      fetchCalls += 1;
      return new Promise<Response>((resolve) => {
        resolveFirstFetch = () => {
          const pb = encodeTripUpdatesFeed({
            timestampS: Math.floor(realClock.now() / 1000),
            tripUpdates: [],
          });
          resolve(new Response(Buffer.from(pb), { status: 200 }));
        };
      });
    };

    const serviceNoOverlap = createLiveDelayService({
      url: 'http://127.0.0.1:1/test.pb',
      realClock,
      fetchImpl: slowFetch,
    });
    const p1 = serviceNoOverlap.refreshOnce();
    const p2 = serviceNoOverlap.refreshOnce();
    expect(await p2).toBe(false);
    expect(fetchCalls).toBe(1);
    resolveFirstFetch();
    expect(await p1).toBe(true);
    serviceNoOverlap.stop();

    // 2. Limit rozmiaru
    const bigBodyFetch: typeof fetch = async () =>
      new Response(new Uint8Array(2048), { status: 200 });
    const serviceMaxSize = createLiveDelayService({
      url: 'http://127.0.0.1:1/big.pb',
      realClock,
      maxBodyBytes: 1024,
      fetchImpl: bigBodyFetch,
    });
    expect(await serviceMaxSize.refreshOnce()).toBe(false);
    serviceMaxSize.stop();

    // 3. Timeout przerywa wiszące żądanie
    let aborted = false;
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    const serviceTimeout = createLiveDelayService({
      url: 'http://127.0.0.1:1/hang.pb',
      realClock,
      fetchTimeoutMs: 30,
      fetchImpl: hangingFetch,
    });
    expect(await serviceTimeout.refreshOnce()).toBe(false);
    expect(aborted).toBe(true);
    serviceTimeout.stop();
  });

  it('normalizes negative delay (-741 s) at first stop with stop_sequence=1 identically in planner, refresh, departures, and suggestions while keeping mid-route negative delay', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-loop-seq1-'));
    const zipPath = path.join(tmpDir, 'mini.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    const db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    // Dodajemy kurs T_LOOP_SEQ1 zaczynający się od stop_sequence = 1 (nie 0!) o 08:15:00 z S1 -> S5,
    // oraz kurs T_MID_EARLY (też od stop_sequence = 1) o 08:10 z S1 -> 08:16 S3 -> 08:22 S5.
    db.prepare(
      `INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign, direction_id)
       VALUES
         ('T_LOOP_SEQ1', 'R2', 'SVC_WEEKDAY', 'Politechnika Pętla Seq1', 0),
         ('T_MID_EARLY', 'R3', 'SVC_WEEKDAY', 'Politechnika W Trasie', 0)`,
    ).run();
    const h = 3600;
    db.prepare(
      `INSERT INTO gtfs_stop_times (trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s, pickup_type, drop_off_type)
       VALUES
         ('T_LOOP_SEQ1', 1, 'S1', ?, ?, 0, 0),
         ('T_LOOP_SEQ1', 2, 'S3', ?, ?, 0, 0),
         ('T_LOOP_SEQ1', 3, 'S5', ?, ?, 0, 0),
         ('T_MID_EARLY', 1, 'S1', ?, ?, 0, 0),
         ('T_MID_EARLY', 2, 'S3', ?, ?, 0, 0),
         ('T_MID_EARLY', 3, 'S5', ?, ?, 0, 0)`,
    ).run(
      8 * h + 15 * 60,
      8 * h + 15 * 60,
      8 * h + 21 * 60,
      8 * h + 21 * 60,
      8 * h + 27 * 60,
      8 * h + 27 * 60,
      8 * h + 1 * 60,
      8 * h + 1 * 60,
      8 * h + 14 * 60,
      8 * h + 14 * 60,
      8 * h + 20 * 60,
      8 * h + 20 * 60,
    );

    const realClock = createManualClock(Date.UTC(2026, 11, 29, 12, 0, 0));
    const server = await startMockRtServer((_req, res) => {
      const feedTs = Math.floor(realClock.now() / 1000);
      const pb = encodeTripUpdatesFeed({
        timestampS: feedTs,
        tripUpdates: [
          // Pojazd czeka na pętli (stop_sequence=1, pierwszy przystanek) z -741 s -> ma być 0!
          {
            tripId: 'T_LOOP_SEQ1',
            stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: -741 }],
          },
          // Pojazd już w trasie (stop_sequence=2, drugi przystanek) z -120 s -> ma zostać -120 s!
          {
            tripId: 'T_MID_EARLY',
            stopTimeUpdates: [{ stopSequence: 2, arrivalDelayS: -120 }],
          },
        ],
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(Buffer.from(pb));
    });

    const liveService = createLiveDelayService({
      url: server.url,
      realClock,
      refreshIntervalMs: 60_000,
    });
    expect(await liveService.refreshOnce()).toBe(true);

    // Zegar na 08:03:00:
    // - T_LOOP_SEQ1 jest rozkładowo o 08:15:00 (+12 min). Bez zerowania -741 s "odjechałby" o 08:02:39!
    // - T_MID_EARLY ma na S3 (seq 2) rozkładowo 08:14:00, z -120 s -> 08:12:00 (w oknie +10 min!).
    const appClock = createManualClock(Date.parse('2026-12-16T08:03:00+01:00'));
    const app = buildApp({
      config: makeTestConfig({ rtMode: 'live', demoNow: '2026-12-16T08:03:00+01:00' }),
      clock: appClock,
      db,
      logger: false,
      rtProvider: liveService,
    });

    cleanups.push(async () => {
      liveService.stop();
      await app.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const getGroup = (stopId: string) =>
      db
        .prepare(
          `SELECT g.id, g.lat, g.lon FROM gtfs_stops s JOIN gtfs_stop_groups g ON g.id = s.group_id WHERE s.stop_id = ?`,
        )
        .get(stopId) as { id: string; lat: number; lon: number };

    const grpS1 = getGroup('S1');
    const grpS3 = getGroup('S3');
    const grpS5 = getGroup('S5');

    // 1. Odjazdy z S1: T_LOOP_SEQ1 ma expectedAt = 08:15:00, delayS = 0, realtime = true (NIE 08:02:39!)
    const depRes = await app.inject({
      method: 'GET',
      url: `/v1/stops/${grpS1.id}/departures?limit=10`,
    });
    expect(depRes.statusCode).toBe(200);
    const depBody = StopDeparturesResponseSchema.parse(depRes.json());
    const loopDep = depBody.departures.find((d) => d.headsign === 'Politechnika Pętla Seq1');
    expect(loopDep).toMatchObject({
      scheduledAt: '2026-12-16T08:15:00+01:00',
      expectedAt: '2026-12-16T08:15:00+01:00',
      delayS: 0,
      realtime: true,
    });

    // Odjazdy z S3: T_MID_EARLY w trasie zachowuje -120 s (08:14 -> 08:12)
    const depS3Res = await app.inject({
      method: 'GET',
      url: `/v1/stops/${grpS3.id}/departures?limit=10`,
    });
    const depS3Body = StopDeparturesResponseSchema.parse(depS3Res.json());
    const midDep = depS3Body.departures.find((d) => d.headsign === 'Politechnika W Trasie');
    expect(midDep).toMatchObject({
      scheduledAt: '2026-12-16T08:14:00+01:00',
      expectedAt: '2026-12-16T08:12:00+01:00',
      delayS: -120,
      realtime: true,
    });

    // 2. Planer S1 -> S5 o 08:03: T_LOOP_SEQ1 startuje o 08:15:00 (delayS = 0), NIE znika jako „odjechały o 08:02:39”!
    const planRes = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: grpS1.id },
        to: { type: 'stop', stopGroupId: grpS5.id },
      },
    });
    expect(planRes.statusCode).toBe(200);
    const planBody = PlanResponseSchema.parse(planRes.json());
    const loopJourney = planBody.journeys.find((j) =>
      j.legs.some((l) => l.kind === 'ride' && l.ref.tripId === 'T_LOOP_SEQ1'),
    );
    expect(loopJourney).toBeDefined();
    const loopLeg = loopJourney!.legs.find((l) => l.kind === 'ride')!;
    expect(loopLeg.departAt).toBe('2026-12-16T08:15:00+01:00');
    expect(loopLeg.arriveAt).toBe('2026-12-16T08:27:00+01:00');
    expect(loopLeg.delayS).toBe(0);
    expect(loopLeg.realtime).toBe(true);

    // 3. Plan refresh: T_LOOP_SEQ1 = 08:15 (delayS=0), T_MID_EARLY (S3->S5) = 08:12 (delayS=-120)
    const refRes = await app.inject({
      method: 'POST',
      url: '/v1/plan/refresh',
      payload: {
        journeys: [
          {
            id: 'j-loop',
            rides: [
              {
                tripId: 'T_LOOP_SEQ1',
                serviceDate: '2026-12-16',
                fromStopSequence: 1,
                toStopSequence: 3,
              },
            ],
          },
          {
            id: 'j-mid',
            rides: [
              {
                tripId: 'T_MID_EARLY',
                serviceDate: '2026-12-16',
                fromStopSequence: 2,
                toStopSequence: 3,
              },
            ],
          },
        ],
      },
    });
    expect(refRes.statusCode).toBe(200);
    const refBody = PlanRefreshResponseSchema.parse(refRes.json());
    expect(refBody.journeys[0]!.rides[0]).toMatchObject({
      departAt: '2026-12-16T08:15:00+01:00',
      arriveAt: '2026-12-16T08:27:00+01:00',
      delayS: 0,
      realtime: true,
    });
    expect(refBody.journeys[1]!.rides[0]).toMatchObject({
      departAt: '2026-12-16T08:12:00+01:00',
      arriveAt: '2026-12-16T08:18:00+01:00',
      delayS: -120,
      realtime: true,
    });

    // 4. Podpowiedzi (/v1/report-suggestions) na S1 o 08:03:
    // T_LOOP_SEQ1 (08:15 = +12 min > +10 min) NIE może wskoczyć w okno [-3, +10] przez -741 s!
    const sugS1Res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: grpS1.lat, lon: grpS1.lon },
    });
    expect(sugS1Res.statusCode).toBe(200);
    const sugS1Body = ReportSuggestionsResponseSchema.parse(sugS1Res.json());
    expect(sugS1Body.lines.some((l) => l.headsign === 'Politechnika Pętla Seq1')).toBe(false);

    // Natomiast na S3 o 08:03: T_MID_EARLY w trasie (08:14 - 2 min = 08:12 = +9 min <= +10 min) JEST podpowiadany!
    const sugS3Res = await app.inject({
      method: 'POST',
      url: '/v1/report-suggestions',
      payload: { lat: grpS3.lat, lon: grpS3.lon },
    });
    expect(sugS3Res.statusCode).toBe(200);
    const sugS3Body = ReportSuggestionsResponseSchema.parse(sugS3Res.json());
    expect(sugS3Body.lines.some((l) => l.headsign === 'Politechnika W Trasie')).toBe(true);
  });
});
