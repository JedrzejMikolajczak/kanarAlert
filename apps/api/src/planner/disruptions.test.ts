import {
  PlanRefreshResponseSchema,
  PlanResponseSchema,
  type Journey,
  type JourneyAlert,
  type PlanRefreshResponse,
  type PlanResponse,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { hashPassword } from '../auth/password';
import { createManualClock } from '../clock';
import type { AppConfig } from '../config';
import { openDatabase, runMigrations } from '../db';
import {
  createRtSnapshotFromLiveSnapshot,
  encodeTripUpdatesFeed,
  buildLiveDelaySnapshot,
  decodeTripUpdatesFeed,
  type RtDelayProvider,
} from '../rt';
import { PlannerCache } from './route';

function makeTestConfig(demoNow = '2026-12-16T08:00:00+01:00'): AppConfig {
  return {
    port: 0,
    dbPath: ':memory:',
    jwtSecret: 'test-disruptions-secret-32-chars-min',
    demoMode: true,
    demoNow,
    gtfsZip: '/tmp/test.zip',
    rtMode: 'off',
    seedPassword: undefined,
    termsVersion: '2026-12-demo-1',
  };
}

/**
 * Tworzy czystą małą sieć w SQLite z dwiema trasami A -> D:
 * - Linia 1 (szybka, bezpośrednia): A (S_A) -> B (S_B) -> C (S_C) -> D (S_D)
 *   - T1_EARLY: 07:50 A -> 07:55 B -> 08:05 C -> 08:15 D (o 08:00 pojazd już minął A i B!)
 *   - T1_MAIN:  08:10 A -> 08:15 B -> 08:20 C -> 08:25 D (szybsza niż objazd, zdominowałaby objazd!)
 *   - T1_LATE:  09:10 A -> 09:15 B -> 09:20 C -> 09:25 D (po wygaśnięciu zgłoszeń z 08:00)
 * - Linia 2 (objazd przez X): A (S_A) -> X (S_X) -> D (S_D)
 *   - T2_DETOUR: 08:10 A -> 08:18 X -> 08:30 D (wolniejsza od T1_MAIN o 5 min -> bez ochrony byłaby zdominowana!)
 * - Linia 3 (przesiadka B -> D bez C, i jedyna trasa do E):
 *   - T3_FROM_B: 08:17 B -> 08:28 D
 *   - T3_TO_E:   08:10 A -> 08:15 B -> 08:25 E (jedyna linia do S_E, brak objazdu)
 * - Linia 4 (inna linia na tym samym przystanku B):
 *   - T4_OTHER:  08:12 A -> 08:16 B -> 08:26 D
 * - Dzień jutrzejszy (2026-12-17) również ma aktywne kursy (SVC_ALL obejmuje 15-23.12).
 */
function seedSmallDisruptionNetwork(db: Database.Database): void {
  db.prepare(
    `INSERT INTO gtfs_meta (id, valid_from, valid_to, updated_at, attribution, source_file)
     VALUES (1, '2026-12-15', '2026-12-23', '2026-12-15T06:00:00+01:00', 'Dane testowe', 'small-test.zip')`,
  ).run();

  db.prepare(
    `INSERT INTO gtfs_calendar (service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date)
     VALUES ('SVC_ALL', 1, 1, 1, 1, 1, 1, 1, '20261215', '20261223')`,
  ).run();

  const stopGroups = [
    { id: 'grp_A', name: 'Start A', lat: 52.4, lon: 16.9 },
    { id: 'grp_B', name: 'Węzeł B', lat: 52.41, lon: 16.9 },
    { id: 'grp_C', name: 'Most C', lat: 52.42, lon: 16.9 },
    { id: 'grp_D', name: 'Cel D', lat: 52.43, lon: 16.9 },
    { id: 'grp_X', name: 'Objazd X', lat: 52.415, lon: 16.92 },
    { id: 'grp_E', name: 'Koniec E', lat: 52.44, lon: 16.9 },
  ];
  const insertGroup = db.prepare(
    'INSERT INTO gtfs_stop_groups (id, name, name_normalized, lat, lon) VALUES (?, ?, ?, ?, ?)',
  );
  const insertStop = db.prepare(
    'INSERT INTO gtfs_stops (stop_id, stop_code, stop_name, stop_lat, stop_lon, group_id) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const g of stopGroups) {
    insertGroup.run(g.id, g.name, g.name.toLowerCase(), g.lat, g.lon);
    const sid = g.id.replace('grp_', 'S_');
    insertStop.run(sid, sid, g.name, g.lat, g.lon, g.id);
  }
  // Drugi słupek w tej samej grupie grp_B (test grupowania po stopGroupId!)
  insertStop.run('S_B2', 'S_B2', 'Węzeł B', 52.4102, 16.9002, 'grp_B');

  const routes = [
    { id: 'R1', name: '1', type: 0, color: 'D0006F' },
    { id: 'R2', name: '2', type: 0, color: '003594' },
    { id: 'R3', name: '3', type: 3, color: '525252' },
    { id: 'R4', name: '4', type: 3, color: '008C45' },
  ];
  const insertRoute = db.prepare(
    'INSERT INTO gtfs_routes (route_id, route_short_name, route_long_name, route_type, route_color, route_text_color) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const r of routes) {
    insertRoute.run(r.id, r.name, `Linia ${r.name}`, r.type, r.color, 'FFFFFF');
  }

  const insertTrip = db.prepare(
    'INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign, direction_id, shape_id) VALUES (?, ?, ?, ?, 0, NULL)',
  );
  const insertSt = db.prepare(
    'INSERT INTO gtfs_stop_times (trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s, pickup_type, drop_off_type) VALUES (?, ?, ?, ?, ?, 0, 0)',
  );

  const addTrip = (
    tripId: string,
    routeId: string,
    headsign: string,
    stops: Array<{ seq: number; stopId: string; t: string }>,
  ) => {
    insertTrip.run(tripId, routeId, 'SVC_ALL', headsign);
    for (const st of stops) {
      const [hh, mm, ss] = st.t.split(':').map(Number);
      const sec = hh! * 3600 + mm! * 60 + ss!;
      insertSt.run(tripId, st.seq, st.stopId, sec, sec);
    }
  };

  // Linia 1: A -> B -> C -> D
  addTrip('T1_EARLY', 'R1', 'Cel D', [
    { seq: 0, stopId: 'S_A', t: '07:50:00' },
    { seq: 1, stopId: 'S_B', t: '07:55:00' },
    { seq: 2, stopId: 'S_C', t: '08:05:00' },
    { seq: 3, stopId: 'S_D', t: '08:15:00' },
  ]);
  addTrip('T1_MAIN', 'R1', 'Cel D', [
    { seq: 0, stopId: 'S_A', t: '08:10:00' },
    { seq: 1, stopId: 'S_B', t: '08:15:00' },
    { seq: 2, stopId: 'S_C', t: '08:20:00' },
    { seq: 3, stopId: 'S_D', t: '08:25:00' },
  ]);
  addTrip('T1_LATE', 'R1', 'Cel D', [
    { seq: 0, stopId: 'S_A', t: '09:10:00' },
    { seq: 1, stopId: 'S_B', t: '09:15:00' },
    { seq: 2, stopId: 'S_C', t: '09:20:00' },
    { seq: 3, stopId: 'S_D', t: '09:25:00' },
  ]);

  // Linia 2 (objazd A -> X -> D): dokładnie ten sam odjazd 08:10, przyjazd 08:30 (+5 min wolniej niż T1_MAIN)
  addTrip('T2_DETOUR', 'R2', 'Cel D przez X', [
    { seq: 0, stopId: 'S_A', t: '08:10:00' },
    { seq: 1, stopId: 'S_X', t: '08:18:00' },
    { seq: 2, stopId: 'S_D', t: '08:30:00' },
  ]);

  // Linia 3: przesiadka z S_B2 -> S_D oraz jedyna trasa do S_E (brak objazdu)
  addTrip('T3_FROM_B', 'R3', 'Cel D', [
    { seq: 0, stopId: 'S_B2', t: '08:18:00' },
    { seq: 1, stopId: 'S_D', t: '08:28:00' },
  ]);
  addTrip('T3_TO_E', 'R3', 'Koniec E', [
    { seq: 0, stopId: 'S_A', t: '08:10:00' },
    { seq: 1, stopId: 'S_B', t: '08:15:00' },
    { seq: 2, stopId: 'S_E', t: '08:25:00' },
  ]);

  // Linia 4: inna linia przez B (odjazd 08:08, przyjazd 08:35 - wolniejsza, ale bez utrudnień na linii 1)
  addTrip('T4_OTHER', 'R4', 'Cel D', [
    { seq: 0, stopId: 'S_A', t: '08:08:00' },
    { seq: 1, stopId: 'S_B', t: '08:16:00' },
    { seq: 2, stopId: 'S_D', t: '08:35:00' },
  ]);

  // Zasil gtfs_stop_group_lines (dla stops/lines)
  db.prepare(
    `INSERT OR IGNORE INTO gtfs_stop_group_lines (stop_group_id, line)
     SELECT DISTINCT s.group_id, r.route_short_name
     FROM gtfs_stops s
     JOIN gtfs_stop_times st ON st.stop_id = s.stop_id
     JOIN gtfs_trips t ON t.trip_id = st.trip_id
     JOIN gtfs_routes r ON r.route_id = t.route_id`,
  ).run();
}

async function seedUsers(db: Database.Database, nowMs: number): Promise<void> {
  const hash = await hashPassword('password123');
  const insert = db.prepare(
    `INSERT INTO users (id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at)
     VALUES (?, ?, ?, ?, 0, '2026-12-demo-1', ?, ?)`,
  );
  insert.run('u_ania', 'ania@test.pl', hash, 'user', nowMs - 10_000, nowMs - 10_000);
  insert.run('u_bartek', 'bartek@test.pl', hash, 'user', nowMs - 10_000, nowMs - 10_000);
  insert.run('u_celina', 'celina@test.pl', hash, 'user', nowMs - 10_000, nowMs - 10_000);
  insert.run('u_darek', 'darek@test.pl', hash, 'user', nowMs - 10_000, nowMs - 10_000);
  insert.run('u_mod', 'mod@test.pl', hash, 'admin', nowMs - 10_000, nowMs - 10_000);
}

const FORBIDDEN_PRIVACY_KEYS = new Set([
  'author',
  'userId',
  'user_id',
  'email',
  'confirms',
  'rejects',
  'myVote',
  'isMine',
]);

function assertNoPrivateFieldsDeep(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoPrivateFieldsDeep(item, `${path}[${i}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      expect(FORBIDDEN_PRIVACY_KEYS.has(k), `Znaleziono zakazane pole "${k}" w ${path}`).toBe(
        false,
      );
      assertNoPrivateFieldsDeep(v, `${path}.${k}`);
    }
  }
}

function rideLines(journey: Journey): string[] {
  return journey.legs.filter((l) => l.kind === 'ride').map((l) => l.line);
}

describe('T33: Planer – awarie i objazdy ze zgłoszeń (API)', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupApp(options: { demoNow?: string; rtProvider?: RtDelayProvider } = {}) {
    const db = openDatabase(':memory:');
    runMigrations(db);
    seedSmallDisruptionNetwork(db);

    const demoNow = options.demoNow ?? '2026-12-16T08:00:00+01:00';
    const nowMs = Date.parse(demoNow);
    await seedUsers(db, nowMs);

    const clock = createManualClock(nowMs);
    const app = buildApp({
      config: makeTestConfig(demoNow),
      clock,
      db,
      logger: false,
      rtProvider: options.rtProvider,
    });

    cleanups.push(async () => {
      await app.close();
      db.close();
    });

    const login = async (email: string): Promise<string> => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email, password: 'password123' },
      });
      expect(res.statusCode).toBe(200);
      return (res.json() as { token: string }).token;
    };

    const plan = async (
      fromStopGroupId: string,
      toStopGroupId: string,
      departAt?: string,
    ): Promise<PlanResponse> => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/plan',
        payload: {
          from: { type: 'stop', stopGroupId: fromStopGroupId },
          to: { type: 'stop', stopGroupId: toStopGroupId },
          ...(departAt ? { departAt } : {}),
        },
      });
      expect(res.statusCode).toBe(200);
      const raw = res.json();
      assertNoPrivateFieldsDeep(raw);
      return PlanResponseSchema.parse(raw);
    };

    const refresh = async (
      journeys: Array<{
        id: string;
        rides: Array<{
          tripId: string;
          serviceDate: string;
          fromStopSequence: number;
          toStopSequence: number;
        }>;
      }>,
    ): Promise<PlanRefreshResponse> => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/plan/refresh',
        payload: { journeys },
      });
      expect(res.statusCode).toBe(200);
      const raw = res.json();
      assertNoPrivateFieldsDeep(raw);
      return PlanRefreshResponseSchema.parse(raw);
    };

    return { app, db, clock, login, plan, refresh };
  }

  it('proves ticket_control (including confirmed) and non-disruption categories change NOTHING in /v1/plan and /v1/plan/refresh', async () => {
    const { app, login, plan, refresh } = await setupApp();
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');
    const celina = await login('celina@test.pl');

    // Baseline bez żadnych zgłoszeń
    const baselinePlan = await plan('grp_A', 'grp_D');
    const firstRide = baselinePlan.journeys[0]!.legs.find((l) => l.kind === 'ride')!;
    const baselineRefresh = await refresh([
      { id: baselinePlan.journeys[0]!.id, rides: [firstRide.ref] },
    ]);

    // Dodajemy aktywne, potwierdzone kontrole biletów (z linią i bez linii) oraz crowding/vehicle_fault/danger
    const createAndConfirm = async (category: string, stopGroupId: string, line: string | null) => {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { Authorization: `Bearer ${ania}` },
        payload: { category, stopGroupId, line },
      });
      expect(created.statusCode).toBe(201);
      const id = (created.json() as { id: string }).id;
      for (const voter of [bartek, celina]) {
        const v = await app.inject({
          method: 'POST',
          url: `/v1/incidents/${id}/votes`,
          headers: { Authorization: `Bearer ${voter}` },
          payload: { value: 'confirm' },
        });
        expect(v.statusCode).toBe(200);
      }
    };

    await createAndConfirm('ticket_control', 'grp_B', '1');
    await createAndConfirm('ticket_control', 'grp_A', null);
    await createAndConfirm('crowding', 'grp_B', '1');
    await createAndConfirm('vehicle_fault', 'grp_C', '1');
    await createAndConfirm('danger', 'grp_B', '1');

    const withControlsPlan = await plan('grp_A', 'grp_D');
    const withControlsRefresh = await refresh([
      { id: baselinePlan.journeys[0]!.id, rides: [firstRide.ref] },
    ]);

    // Cała odpowiedź identyczna co do pola, kolejności i alertów!
    expect(withControlsPlan).toEqual(baselinePlan);
    expect(withControlsRefresh).toEqual(baselineRefresh);
    for (const j of withControlsPlan.journeys) {
      expect(j.alerts).toEqual([]);
    }
    expect(withControlsRefresh.journeys[0]!.alerts).toEqual([]);
  });

  it('unconfirmed breakdown adds warning only without changing order; confirming demotes it, adds dominated detour, and works immediately without restart', async () => {
    const { app, login, plan } = await setupApp();
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');
    const mod = await login('mod@test.pl');

    // Bez utrudnień: T1_MAIN (08:10->08:25) dominuje T2_DETOUR (08:10->08:30), więc T2_DETOUR nie ma w wynikach!
    const baseline = await plan('grp_A', 'grp_D');
    expect(baseline.journeys.map((j) => rideLines(j))).toEqual([['1'], ['1']]);
    expect(baseline.journeys[0]!.departAt).toBe('2026-12-16T08:10:00+01:00');
    expect(baseline.journeys[0]!.arriveAt).toBe('2026-12-16T08:25:00+01:00');
    expect(baseline.journeys[0]!.alerts).toEqual([]);

    // 1. Nowe niepotwierdzone zgłoszenie awarii linii 1 na Most C (TTL 60 min -> wygasa 09:00)
    const created = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_C', line: '1' },
    });
    expect(created.statusCode).toBe(201);
    const incId = (created.json() as { id: string }).id;

    // Od następnego zapytania bez restartu: kolejność i połączenia IDENTYCZNE, jedynie dochodzi alert (confirmed: false) na T1_MAIN
    // (T1_LATE jedzie o 09:10 > 09:00, więc nie ma alertu!)
    const unconfirmed = await plan('grp_A', 'grp_D');
    expect(unconfirmed.journeys.map((j) => j.id)).toEqual(baseline.journeys.map((j) => j.id));
    expect(unconfirmed.journeys[0]!.alerts).toEqual<JourneyAlert[]>([
      {
        incidentId: incId,
        category: 'breakdown',
        line: '1',
        stopName: 'Most C',
        legIndex: 0,
        confirmed: false,
        expiresAt: '2026-12-16T09:00:00+01:00',
      },
    ]);
    expect(unconfirmed.journeys[1]!.alerts).toEqual([]);

    // 2. Bartek potwierdza awarię (confirms=1, rejects=0 -> confirmed: true)
    const vote = await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incId}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });
    expect(vote.statusCode).toBe(200);

    // Natychmiast od następnego zapytania:
    // - objazd linią 2 (08:10->08:30) i przesiadka 1->3 na B (08:10->08:28, wysiadanie przed Most C!)
    //   oraz późniejsza czysta 1 (09:10->09:25) są PRZED dotkniętym T1_MAIN!
    // - T1_MAIN (08:10->08:25) nie wyrzuca objazdu jako zdominowanego i spada ZA czyste połączenia!
    const confirmed = await plan('grp_A', 'grp_D');
    const cleanCount = confirmed.journeys.filter(
      (j) => !j.alerts.some((a) => a.confirmed && a.line !== null),
    ).length;
    expect(cleanCount).toBeGreaterThanOrEqual(2);

    // Wszystkie czyste połączenia stoją przed dotkniętymi
    let seenConfirmed = false;
    for (const j of confirmed.journeys) {
      const hasConf = j.alerts.some((a) => a.confirmed && a.line !== null);
      if (hasConf) {
        seenConfirmed = true;
      } else {
        expect(seenConfirmed).toBe(false);
      }
    }

    // W pierwszej piątce jest objazd (linia 2: 08:10->08:30 oraz/lub 1->3 z wysiadką przed C)
    const hasLine2Detour = confirmed.journeys.some(
      (j) => rideLines(j).join('->') === '2' && j.alerts.length === 0,
    );
    const hasEarlyAlightTransfer = confirmed.journeys.some(
      (j) => rideLines(j).join('->') === '1->3' && j.alerts.length === 0,
    );
    expect(hasLine2Detour).toBe(true);
    expect(hasEarlyAlightTransfer).toBe(true);

    // Dotknięte T1_MAIN nadal jest obecne na końcu z potwierdzonym alertem
    const affectedT1 = confirmed.journeys.find(
      (j) => rideLines(j).join('->') === '1' && j.departAt === '2026-12-16T08:10:00+01:00',
    );
    expect(affectedT1).toBeDefined();
    expect(affectedT1!.alerts[0]!.confirmed).toBe(true);

    // 3. Moderator usuwa zgłoszenie -> natychmiastowy powrót do baseline
    const del = await app.inject({
      method: 'DELETE',
      url: `/v1/admin/incidents/${incId}`,
      headers: { Authorization: `Bearer ${mod}` },
    });
    expect(del.statusCode).toBe(204);

    const afterRemove = await plan('grp_A', 'grp_D');
    expect(afterRemove).toEqual(baseline);
  });

  it('keeps affected journey with warning when NO detour exists', async () => {
    const { app, login, plan } = await setupApp();
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');

    // Do Koniec E jedzie wyłącznie T3_TO_E (linia 3) o 08:10
    const created = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_B', line: '3' },
    });
    const incId = (created.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${incId}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });

    const res = await plan('grp_A', 'grp_E');
    expect(res.journeys).toHaveLength(1);
    expect(rideLines(res.journeys[0]!)).toEqual(['3']);
    expect(res.journeys[0]!.alerts).toHaveLength(1);
    expect(res.journeys[0]!.alerts[0]!.confirmed).toBe(true);
  });

  it('allows alighting BEFORE incident stop, ignores already-passed stop, expiry before pass, tomorrow query, and other line', async () => {
    const { app, login, plan } = await setupApp({ demoNow: '2026-12-16T08:00:00+01:00' });
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');

    const createConfirmed = async (
      category: 'breakdown' | 'delay_detour',
      stopGroupId: string,
      line: string | null,
    ) => {
      const c = await app.inject({
        method: 'POST',
        url: '/v1/incidents',
        headers: { Authorization: `Bearer ${ania}` },
        payload: { category, stopGroupId, line },
      });
      const id = (c.json() as { id: string }).id;
      await app.inject({
        method: 'POST',
        url: `/v1/incidents/${id}/votes`,
        headers: { Authorization: `Bearer ${bartek}` },
        payload: { value: 'confirm' },
      });
      return id;
    };

    // 1. Awaria linii 1 na Most C (pos=2): wysiadanie na Węzeł B (pos=1 < 2) jest całkowicie czyste!
    await createConfirmed('breakdown', 'grp_C', '1');
    const alightBefore = await plan('grp_A', 'grp_B');
    const line1ToB = alightBefore.journeys.find(
      (j) => rideLines(j).join('->') === '1' && j.departAt === '2026-12-16T08:10:00+01:00',
    );
    expect(line1ToB).toBeDefined();
    expect(line1ToB!.alerts).toEqual([]);

    // 2. Kurs, który już przejechał miejsce zgłoszenia:
    // T1_EARLY był na Węzeł B o 07:55 (< now 08:00), a na Most C jedzie o 08:05 -> D 08:15.
    // Zgłoszenie na linii 1 na Węzeł B (07:55 < 08:00) NIE dotyczy T1_EARLY na odcinku C -> D,
    // ale DOTYCZY T1_MAIN (na B o 08:15 >= 08:00) na odcinku C -> D!
    const incB = await createConfirmed('delay_detour', 'grp_B', '1');
    const fromCToD = await plan('grp_C', 'grp_D');
    const earlyCtoD = fromCToD.journeys.find((j) => j.departAt === '2026-12-16T08:05:00+01:00');
    expect(earlyCtoD).toBeDefined();
    // T1_EARLY ma alert z Most C (08:05), ale NIE z Węzeł B (bo już go przejechał o 07:55!)
    expect(earlyCtoD!.alerts.some((a) => a.incidentId === incB)).toBe(false);

    // Natomiast T1_MAIN (na B o 08:15, przed wsiadaniem na C o 08:20) DOSTAJE alert z Węzeł B!
    const mainCtoD = fromCToD.journeys.find((j) => j.departAt === '2026-12-16T08:20:00+01:00');
    expect(mainCtoD).toBeDefined();
    expect(mainCtoD!.alerts.some((a) => a.incidentId === incB)).toBe(true);

    // 3. Wygaśnięcie przed przejazdem:
    // `delay_detour` wygasa 08:45, `breakdown` wygasa 09:00. T1_LATE jedzie o 09:10 -> oba wygasły przed 09:10!
    const lateCtoD = fromCToD.journeys.find((j) => j.departAt === '2026-12-16T09:20:00+01:00');
    expect(lateCtoD).toBeDefined();
    expect(lateCtoD!.alerts).toEqual([]);

    // 4. Zapytanie na jutro (2026-12-17): ZERO alertów i normalna kolejność!
    const tomorrow = await plan('grp_A', 'grp_D', '2026-12-17T08:00:00+01:00');
    expect(tomorrow.journeys.length).toBeGreaterThanOrEqual(1);
    for (const j of tomorrow.journeys) {
      expect(j.alerts).toEqual([]);
    }
    expect(rideLines(tomorrow.journeys[0]!)).toEqual(['1']);

    // 5. Inna linia: linia 4 jedzie przez grp_B (08:16), ale awarie są tylko na linii 1 -> linia 4 czysta!
    const toE = await plan('grp_A', 'grp_E');
    expect(toE.journeys[0]!.alerts).toEqual([]);
  });

  it('ignores expired, rejected, removed, and withdrawn incidents, and handles vote ties (1:1 -> unconfirmed)', async () => {
    const { app, clock, login, plan } = await setupApp({ demoNow: '2026-12-16T08:00:00+01:00' });
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');
    const celina = await login('celina@test.pl');
    const darek = await login('darek@test.pl');

    const baseline = await plan('grp_A', 'grp_D');

    // A. Remis głosów: 1 confirm + 1 reject -> 0 netto -> confirmed: false (nie zmienia kolejności!)
    const cTie = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_C', line: '1' },
    });
    const tieId = (cTie.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${tieId}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${tieId}/votes`,
      headers: { Authorization: `Bearer ${celina}` },
      payload: { value: 'reject' },
    });

    const tiePlan = await plan('grp_A', 'grp_D');
    expect(tiePlan.journeys.map((j) => j.id)).toEqual(baseline.journeys.map((j) => j.id));
    expect(tiePlan.journeys[0]!.alerts[0]!.confirmed).toBe(false);

    // B. Wycofane (withdrawn) -> znika natychmiast
    const wRes = await app.inject({
      method: 'DELETE',
      url: `/v1/incidents/${tieId}`,
      headers: { Authorization: `Bearer ${ania}` },
    });
    expect(wRes.statusCode).toBe(204);
    expect(await plan('grp_A', 'grp_D')).toEqual(baseline);

    // C. Odrzucone (rejected: 3 rejects netto) -> znika natychmiast
    const cRej = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'delay_detour', stopGroupId: 'grp_C', line: '1' },
    });
    const rejId = (cRej.json() as { id: string }).id;
    for (const token of [bartek, celina, darek]) {
      await app.inject({
        method: 'POST',
        url: `/v1/incidents/${rejId}/votes`,
        headers: { Authorization: `Bearer ${token}` },
        payload: { value: 'reject' },
      });
    }
    expect(await plan('grp_A', 'grp_D')).toEqual(baseline);

    // D. Wygasłe (expired: przesuwamy zegar dokładnie na expiresAt) -> znika natychmiast
    const cExp = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'delay_detour', stopGroupId: 'grp_C', line: '1' }, // TTL 45 min -> 08:45
    });
    expect(cExp.statusCode).toBe(201);
    const expAtMs = Date.parse((cExp.json() as { expiresAt: string }).expiresAt);
    clock.set(expAtMs); // dokładnie w chwili wygaśnięcia (08:45)
    const afterExp = await plan('grp_A', 'grp_D', '2026-12-16T08:00:00+01:00');
    for (const j of afterExp.journeys) {
      expect(j.alerts).toEqual([]);
    }
  });

  it('handles line=null incidents: warns only on board/transfer/alight stops, ignores mid-ride stops, and NEVER changes order', async () => {
    const { app, login, plan } = await setupApp();
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');

    const baseline = await plan('grp_A', 'grp_D');

    // 1. Potwierdzona awaria BEZ linii na przystanku pośrednim grp_B (T1_MAIN przejeżdża przez B, ale tam NIE wsiada ani nie wysiada)
    const cMid = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_B', line: null },
    });
    const midId = (cMid.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${midId}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });

    // T1_MAIN (A -> D) nie wsiada ani nie wysiada na B -> ZERO alertów i bez zmiany kolejności!
    const withMidNull = await plan('grp_A', 'grp_D');
    expect(withMidNull).toEqual(baseline);

    // 2. Potwierdzona awaria BEZ linii na przystanku wsiadania grp_A -> daje alert, ale NIGDY nie zmienia kolejności!
    const cBoard = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_A', line: null },
    });
    const boardId = (cBoard.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${boardId}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });

    const withBoardNull = await plan('grp_A', 'grp_D');
    // Kolejność i zbiór połączeń IDENTYCZNE jak baseline (T1_MAIN nadal pierwsze, brak objazdu!)
    expect(withBoardNull.journeys.map((j) => j.id)).toEqual(baseline.journeys.map((j) => j.id));
    expect(withBoardNull.journeys[0]!.alerts).toEqual([
      {
        incidentId: boardId,
        category: 'breakdown',
        line: null,
        stopName: 'Start A',
        legIndex: 0,
        confirmed: true,
        expiresAt: '2026-12-16T09:00:00+01:00',
      },
    ]);
  });

  it('handles multiple simultaneous alerts and /v1/plan/refresh with RT delays', async () => {
    // RT opóźnia T1_EARLY o +10 min (z 07:55 na B robi się 08:05 >= now 08:00!)
    const feedTs = Math.floor(Date.parse('2026-12-16T08:00:00+01:00') / 1000);
    const pb = encodeTripUpdatesFeed({
      timestampS: feedTs,
      tripUpdates: [
        { tripId: 'T1_EARLY', stopTimeUpdates: [{ stopSequence: 1, arrivalDelayS: 600 }] },
      ],
    });
    const liveSnap = buildLiveDelaySnapshot(decodeTripUpdatesFeed(pb))!;
    const rtSnap = createRtSnapshotFromLiveSnapshot(liveSnap, 'live:test');
    const rtProvider: RtDelayProvider = { getSnapshot: () => rtSnap };

    const { app, login, plan, refresh } = await setupApp({ rtProvider });
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');

    // Tworzymy 2 zgłoszenia naraz na linii 1: niepotwierdzone delay_detour na B + potwierdzone breakdown na C
    const c1 = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'delay_detour', stopGroupId: 'grp_B', line: '1' },
    });
    const id1 = (c1.json() as { id: string }).id;

    const c2 = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_C', line: '1' },
    });
    const id2 = (c2.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${id2}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });

    // Odświeżenie dla T1_EARLY (C -> D):
    // Rozkładowo był na B o 07:55 (przeszłość), ale przez opóźnienie RT +10 min jest na B o 08:05 (>= now)!
    // Więc /v1/plan/refresh zwraca OBA alerty (potwierdzony z C pierwszy, niepotwierdzony z B drugi)!
    const refRes = await refresh([
      {
        id: 'j-early-cd',
        rides: [
          {
            tripId: 'T1_EARLY',
            serviceDate: '2026-12-16',
            fromStopSequence: 2,
            toStopSequence: 3,
          },
        ],
      },
    ]);
    expect(refRes.journeys[0]!.found).toBe(true);
    expect(refRes.journeys[0]!.alerts.map((a) => [a.incidentId, a.confirmed, a.legIndex])).toEqual([
      [id2, true, 0],
      [id1, false, 0],
    ]);

    // Sprawdzenie spójności: /v1/plan z punktu (generuje odcinek pieszy na indeksie 0, przejazd na indeksie 1!)
    const pointRes = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'point', label: 'Start', lat: 52.4005, lon: 16.9005 },
        to: { type: 'stop', stopGroupId: 'grp_D' },
      },
    });
    expect(pointRes.statusCode).toBe(200);
    const pointPlan = PlanResponseSchema.parse(pointRes.json());
    const affectedWithWalk = pointPlan.journeys.find((j) => j.alerts.length > 0);
    if (affectedWithWalk) {
      for (const alert of affectedWithWalk.alerts) {
        expect(affectedWithWalk.legs[alert.legIndex]?.kind).toBe('ride');
      }
    }

    // Potwierdzenie, że zwykły plan A -> D ma oba alerty na dotkniętym T1_MAIN (jeśli mieści się w top 5)
    const normalPlan = await plan('grp_A', 'grp_D');
    const t1Main = normalPlan.journeys.find(
      (j) => rideLines(j).join('->') === '1' && j.departAt === '2026-12-16T08:10:00+01:00',
    );
    expect(t1Main).toBeDefined();
    expect(t1Main!.alerts.map((a) => a.incidentId)).toEqual([id2, id1]);
  });

  it('keeps PlannerCache independent of incidents (no incident cache)', async () => {
    const { app, db, clock, login } = await setupApp();
    const ania = await login('ania@test.pl');
    const cache = new PlannerCache();

    // Wymuszamy rozgrzanie cache grafu
    await cache.getGraph(db, '20261216');

    const before = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: 'grp_A' },
        to: { type: 'stop', stopGroupId: 'grp_E' },
      },
    });
    expect(PlanResponseSchema.parse(before.json()).journeys[0]!.alerts).toEqual([]);

    await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_B', line: '3' },
    });

    clock.advance(1000);
    const after = await app.inject({
      method: 'POST',
      url: '/v1/plan',
      payload: {
        from: { type: 'stop', stopGroupId: 'grp_A' },
        to: { type: 'stop', stopGroupId: 'grp_E' },
      },
    });
    expect(PlanResponseSchema.parse(after.json()).journeys[0]!.alerts).toHaveLength(1);
  });

  it('never hides an affected non-dominated journey even when >= 5 clean journeys exist (both normal and walk-only < 800 m)', async () => {
    const { app, db, login, plan } = await setupApp();
    const ania = await login('ania@test.pl');
    const bartek = await login('bartek@test.pl');

    // Dokładamy 5 czystych kursów linii 2 (A -> X -> D) po 08:10, żeby istniało >= 5 czystych połączeń
    const insertTrip = db.prepare(
      'INSERT INTO gtfs_trips (trip_id, route_id, service_id, trip_headsign, direction_id, shape_id) VALUES (?, ?, ?, ?, 0, NULL)',
    );
    const insertSt = db.prepare(
      'INSERT INTO gtfs_stop_times (trip_id, stop_sequence, stop_id, arrival_time_s, departure_time_s, pickup_type, drop_off_type) VALUES (?, ?, ?, ?, ?, 0, 0)',
    );
    const addCleanDetour = (id: string, depMin: number) => {
      insertTrip.run(id, 'R2', 'SVC_ALL', 'Cel D przez X');
      const h = 8 * 3600;
      insertSt.run(id, 0, 'S_A', h + depMin * 60, h + depMin * 60);
      insertSt.run(id, 1, 'S_X', h + (depMin + 8) * 60, h + (depMin + 8) * 60);
      insertSt.run(id, 2, 'S_D', h + (depMin + 20) * 60, h + (depMin + 20) * 60);
    };
    addCleanDetour('T2_D1', 12);
    addCleanDetour('T2_D2', 16);
    addCleanDetour('T2_D3', 20);
    addCleanDetour('T2_D4', 24);
    addCleanDetour('T2_D5', 28);

    // Potwierdzona awaria linii 1 na Most C (dotyka T1_MAIN 08:10 -> 08:25)
    const c1 = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_C', line: '1' },
    });
    const inc1 = (c1.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${inc1}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });

    // 1. Standardowe zapytanie (maxTransit = 5): 4 czyste objazdy + 1 najwcześniejsze dotknięte na końcu = 5
    const resNormal = await plan('grp_A', 'grp_D');
    expect(resNormal.journeys).toHaveLength(5);
    for (let i = 0; i < 4; i += 1) {
      expect(resNormal.journeys[i]!.alerts.some((a) => a.confirmed && a.line !== null)).toBe(false);
    }
    const lastNormal = resNormal.journeys[4]!;
    expect(rideLines(lastNormal)).toEqual(['1']);
    expect(lastNormal.departAt).toBe('2026-12-16T08:10:00+01:00');
    expect(lastNormal.alerts).toHaveLength(1);
    expect(lastNormal.alerts[0]!.incidentId).toBe(inc1);
    expect(lastNormal.alerts[0]!.confirmed).toBe(true);

    // 2. Wariant z trasą pieszą (< 800 m, maxTransit = 4):
    // Dwa bliskie przystanki grp_W1 -> grp_W2 (~330 m w linii prostej), 4 czyste kursy linii 2 + 1 szybszy dotknięty kurs linii 1
    db.prepare(
      `INSERT INTO gtfs_stop_groups (id, name, name_normalized, lat, lon)
       VALUES
         ('grp_W1', 'Bliski 1', 'bliski 1', 52.4500, 16.9500),
         ('grp_W2', 'Bliski 2', 'bliski 2', 52.4530, 16.9500)`,
    ).run();
    db.prepare(
      `INSERT INTO gtfs_stops (stop_id, stop_code, stop_name, stop_lat, stop_lon, group_id)
       VALUES
         ('S_W1', 'S_W1', 'Bliski 1', 52.4500, 16.9500, 'grp_W1'),
         ('S_W2', 'S_W2', 'Bliski 2', 52.4530, 16.9500, 'grp_W2')`,
    ).run();
    const h = 8 * 3600;
    // Dotknięty kurs linii 1: 08:05 -> 08:07
    insertTrip.run('T1_WALK_AFF', 'R1', 'SVC_ALL', 'Bliski 2');
    insertSt.run('T1_WALK_AFF', 0, 'S_W1', h + 5 * 60, h + 5 * 60);
    insertSt.run('T1_WALK_AFF', 1, 'S_W2', h + 7 * 60, h + 7 * 60);
    // 4 czyste kursy linii 2: 08:06 -> 08:09, 08:10 -> 08:13, 08:14 -> 08:17, 08:18 -> 08:21
    for (const [idx, min] of [6, 10, 14, 18].entries()) {
      const tid = `T2_WALK_CLEAN_${idx}`;
      insertTrip.run(tid, 'R2', 'SVC_ALL', 'Bliski 2');
      insertSt.run(tid, 0, 'S_W1', h + min * 60, h + min * 60);
      insertSt.run(tid, 1, 'S_W2', h + (min + 3) * 60, h + (min + 3) * 60);
    }

    // Potwierdzona awaria linii 1 na grp_W2
    const c2 = await app.inject({
      method: 'POST',
      url: '/v1/incidents',
      headers: { Authorization: `Bearer ${ania}` },
      payload: { category: 'breakdown', stopGroupId: 'grp_W2', line: '1' },
    });
    const inc2 = (c2.json() as { id: string }).id;
    await app.inject({
      method: 'POST',
      url: `/v1/incidents/${inc2}/votes`,
      headers: { Authorization: `Bearer ${bartek}` },
      payload: { value: 'confirm' },
    });

    // Odświeżamy wersję gtfs_meta, żeby PlannerCache przeładował dodane przystanki S_W1/S_W2
    db.prepare(`UPDATE gtfs_meta SET updated_at = '2026-12-15T06:01:00+01:00' WHERE id = 1`).run();

    const resWalk = await plan('grp_W1', 'grp_W2');
    expect(resWalk.journeys).toHaveLength(5);
    // Pierwsze 4 to czyste połączenia (1 piesze + 3 czyste przejazdy)
    const firstFour = resWalk.journeys.slice(0, 4);
    expect(firstFour.some((j) => j.legs.every((l) => l.kind === 'walk'))).toBe(true);
    for (const j of firstFour) {
      expect(j.alerts.some((a) => a.confirmed && a.line !== null)).toBe(false);
    }
    // 5. połączenie to dotknięty kurs linii 1 z confirmed: true
    const lastWalk = resWalk.journeys[4]!;
    expect(rideLines(lastWalk)).toEqual(['1']);
    expect(lastWalk.alerts).toHaveLength(1);
    expect(lastWalk.alerts[0]!.incidentId).toBe(inc2);
    expect(lastWalk.alerts[0]!.confirmed).toBe(true);
  });
});
