import type { CategoryId, UserRole, VoteValue } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { hashPassword } from '../auth/password';
import { getActiveServiceIds, toWarsawGtfsDate } from '../gtfs/importHelpers';
import {
  REPORT_LIMIT_MAX,
  REPORT_LIMIT_WINDOW_MS,
  applyVoteRule,
  computeInitialExpiresAt,
  evaluateReportLimit,
  isIncidentActive,
} from '../incidents';

export const SEED_PASSWORD_MIN_LENGTH = 8;
export const SEED_PASSWORD_MAX_LENGTH = 128;

export const DEMO_USER_IDS = {
  ania: 'demo-user-ania',
  bartek: 'demo-user-bartek',
  celina: 'demo-user-celina',
  moderator: 'demo-user-moderator',
} as const;

export type DemoUserKey = keyof typeof DEMO_USER_IDS;

export interface DemoUserSpec {
  readonly key: DemoUserKey;
  readonly id: string;
  readonly email: string;
  readonly role: UserRole;
  readonly createdBeforeBaseMs: number;
}

export const DEMO_USERS: readonly DemoUserSpec[] = [
  {
    key: 'ania',
    id: DEMO_USER_IDS.ania,
    email: 'ania@kanaralert.test',
    role: 'user',
    createdBeforeBaseMs: 7 * 24 * 60 * 60 * 1000,
  },
  {
    key: 'bartek',
    id: DEMO_USER_IDS.bartek,
    email: 'bartek@kanaralert.test',
    role: 'user',
    createdBeforeBaseMs: 6 * 24 * 60 * 60 * 1000,
  },
  {
    key: 'celina',
    id: DEMO_USER_IDS.celina,
    email: 'celina@kanaralert.test',
    role: 'user',
    createdBeforeBaseMs: 5 * 24 * 60 * 60 * 1000,
  },
  {
    key: 'moderator',
    id: DEMO_USER_IDS.moderator,
    email: 'moderator@kanaralert.test',
    role: 'admin',
    createdBeforeBaseMs: 14 * 24 * 60 * 60 * 1000,
  },
] as const;

export interface DemoVoteSpec {
  readonly voter: DemoUserKey;
  readonly value: VoteValue;
  readonly afterCreateMin: number;
}

export interface DemoIncidentSpec {
  readonly id: string;
  readonly author: DemoUserKey;
  readonly category: CategoryId;
  readonly stopName: string;
  readonly line: string;
  readonly ageMin: number;
  readonly votes: readonly DemoVoteSpec[];
}

/**
 * Stałe ID zgłoszenia przygotowanego dla kroku 7 (wydłużenie czasu po potwierdzeniu):
 * `breakdown` (TTL 60 min) z wiekiem 32 min w chwili `DEMO_NOW` — pozostaje aktywne
 * przez 28 min od startu, a przez cały przedział 0–20 min od startu jego wiek przekracza
 * połowę TTL (30 min), więc każde potwierdzenie wyraźnie wydłuża `expiresAt`.
 */
export const STEP7_EXTEND_INCIDENT_ID = 'demo-inc-05';

/**
 * Stałe ID zgłoszenia przygotowanego dla kroku 8 scenariusza demo:
 * 0 potwierdzeń, 2 odrzucenia od dwóch różnych kont innych niż autor;
 * jeden kolejny głos odrzucający zmienia status na `rejected`.
 */
export const STEP8_INCIDENT_ID = 'demo-inc-03';

/**
 * Stałe ID potwierdzonej awarii (`breakdown`) przygotowanej do demonstracji objazdu w planerze:
 * linia 5 na „Głogowska/Hetmańska” z 1 potwierdzeniem i 0 odrzuceniami (wiek 7 min w `DEMO_NOW`,
 * TTL 60 min → aktywna przez 53 min od startu). Nie psuje kroków 1–2 (Politechnika → Os. Sobieskiego
 * ani Politechnika → Port Lotniczy Ławica), a np. na trasie Górczyn PKM → Politechnika spycha
 * bezpośrednią linię 5 na koniec listy i proponuje czyste objazdy na górze.
 */
export const CONFIRMED_BREAKDOWN_INCIDENT_ID = 'demo-inc-10';

/**
 * 10 aktywnych zgłoszeń demo obejmujących wszystkie 6 kategorii, na prawdziwych liniach
 * i przystankach ZTM Poznań (aktywnych w dniu `DEMO_NOW`).
 * - Ania nie jest autorką żadnego zgłoszenia (czysty limit do kroków 5 i 9).
 * - Brak kontroli biletów na „Rondo Kaponiera” (krok 5–7).
 * - Kilka pinezek blisko centrum (Most Teatralny, Bałtyk, Fredry, Dworzec Zachodni)
 *   oraz pozostałe rozrzucone po mieście.
 */
export const DEMO_INCIDENT_SPECS: readonly DemoIncidentSpec[] = [
  {
    id: 'demo-inc-01',
    author: 'bartek',
    category: 'ticket_control',
    stopName: 'Most Teatralny',
    line: '12',
    ageMin: 4,
    votes: [{ voter: 'celina', value: 'confirm', afterCreateMin: 2 }],
  },
  {
    id: 'demo-inc-02',
    author: 'celina',
    category: 'delay_detour',
    stopName: 'Bałtyk',
    line: '159',
    ageMin: 8,
    votes: [{ voter: 'bartek', value: 'confirm', afterCreateMin: 3 }],
  },
  {
    id: STEP8_INCIDENT_ID,
    author: 'bartek',
    category: 'vehicle_fault',
    stopName: 'Fredry',
    line: '16',
    ageMin: 5,
    votes: [
      { voter: 'celina', value: 'reject', afterCreateMin: 2 },
      { voter: 'moderator', value: 'reject', afterCreateMin: 4 },
    ],
  },
  {
    id: 'demo-inc-04',
    author: 'celina',
    category: 'crowding',
    stopName: 'Dworzec Zachodni',
    line: '14',
    ageMin: 2,
    votes: [],
  },
  {
    id: STEP7_EXTEND_INCIDENT_ID,
    author: 'moderator',
    category: 'breakdown',
    stopName: 'Politechnika',
    line: '13',
    ageMin: 32,
    votes: [],
  },
  {
    id: 'demo-inc-06',
    author: 'bartek',
    category: 'delay_detour',
    stopName: 'Rondo Rataje',
    line: '174',
    ageMin: 6,
    votes: [{ voter: 'celina', value: 'confirm', afterCreateMin: 3 }],
  },
  {
    id: 'demo-inc-07',
    author: 'celina',
    category: 'ticket_control',
    stopName: 'Rondo Śródka',
    line: '6',
    ageMin: 3,
    votes: [],
  },
  {
    id: 'demo-inc-08',
    author: 'moderator',
    category: 'danger',
    stopName: 'Ogrody',
    line: '182',
    ageMin: 4,
    votes: [{ voter: 'bartek', value: 'confirm', afterCreateMin: 2 }],
  },
  {
    id: 'demo-inc-09',
    author: 'bartek',
    category: 'crowding',
    stopName: 'Os. Sobieskiego',
    line: '15',
    ageMin: 2,
    votes: [],
  },
  {
    id: CONFIRMED_BREAKDOWN_INCIDENT_ID,
    author: 'celina',
    category: 'breakdown',
    stopName: 'Głogowska/Hetmańska',
    line: '5',
    ageMin: 7,
    votes: [{ voter: 'moderator', value: 'confirm', afterCreateMin: 3 }],
  },
] as const;

export class MissingGtfsDataError extends Error {
  constructor() {
    super('Brak zaimportowanych danych GTFS w bazie. Najpierw uruchom: npm run gtfs:import');
    this.name = 'MissingGtfsDataError';
  }
}

export interface ResetDemoDataOptions {
  demoMode: boolean;
  demoNow: string;
  seedPassword: string | undefined;
  termsVersion: string;
  nowMs?: number;
  incidents?: readonly DemoIncidentSpec[];
}

export interface ResetDemoDataResult {
  usersCount: number;
  incidentsCount: number;
  votesCount: number;
  baseNowMs: number;
}

interface StopGroupRow {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

interface PreparedIncident {
  id: string;
  userId: string;
  category: CategoryId;
  line: string;
  stopGroupId: string;
  stopName: string;
  lat: number;
  lon: number;
  status: 'active';
  createdAtMs: number;
  expiresAtMs: number;
  votes: Array<{
    incidentId: string;
    userId: string;
    value: VoteValue;
    createdAtMs: number;
  }>;
}

/**
 * Sprawdza, czy w bazie istnieją zaimportowane dane GTFS (`gtfs_stop_groups` i `gtfs_stop_times`).
 */
export function hasGtfsData(db: Database.Database): boolean {
  const tables = db
    .prepare(
      `SELECT name
       FROM sqlite_master
       WHERE type = 'table' AND name IN ('gtfs_stop_groups', 'gtfs_stop_times')`,
    )
    .all() as Array<{ name: string }>;

  if (tables.length < 2) {
    return false;
  }

  const hasGroup = db.prepare('SELECT 1 FROM gtfs_stop_groups LIMIT 1').get();
  const hasStopTime = db.prepare('SELECT 1 FROM gtfs_stop_times LIMIT 1').get();
  return hasGroup !== undefined && hasStopTime !== undefined;
}

function assertValidSeedPassword(seedPassword: string | undefined): string {
  if (!seedPassword || seedPassword.length === 0) {
    throw new Error(
      'Brak zmiennej środowiskowej SEED_PASSWORD wymaganej w trybie demo. ' +
        `Ustaw SEED_PASSWORD (min. ${SEED_PASSWORD_MIN_LENGTH} znaków) w pliku .env.`,
    );
  }

  if (
    seedPassword.length < SEED_PASSWORD_MIN_LENGTH ||
    seedPassword.length > SEED_PASSWORD_MAX_LENGTH
  ) {
    throw new Error(
      `Zmienna SEED_PASSWORD musi mieć od ${SEED_PASSWORD_MIN_LENGTH} do ${SEED_PASSWORD_MAX_LENGTH} znaków (zgodnie z kontraktem rejestracji).`,
    );
  }

  return seedPassword;
}

function resolveStopGroupAndVerifyLine(
  db: Database.Database,
  stopName: string,
  line: string,
  activeServiceIds: readonly string[],
  gtfsDate: string,
): StopGroupRow {
  const groups = db
    .prepare(
      `SELECT id, name, lat, lon
       FROM gtfs_stop_groups
       WHERE name = ?
       ORDER BY id ASC`,
    )
    .all(stopName) as StopGroupRow[];

  if (groups.length === 0) {
    throw new Error(
      `Nie znaleziono przystanku "${stopName}" w danych GTFS (linia ${line}). ` +
        'Sprawdź archiwum GTFS lub uruchom ponownie: npm run gtfs:import.',
    );
  }

  const placeholders = activeServiceIds.map(() => '?').join(', ');
  const checkStmt = db.prepare(
    `SELECT 1 AS found
     FROM gtfs_stops s
     JOIN gtfs_stop_times st ON st.stop_id = s.stop_id
     JOIN gtfs_trips t ON t.trip_id = st.trip_id
     JOIN gtfs_routes r ON r.route_id = t.route_id
     WHERE s.group_id = ?
       AND TRIM(r.route_short_name) = ?
       AND t.service_id IN (${placeholders})
     LIMIT 1`,
  );

  for (const group of groups) {
    const match = checkStmt.get(group.id, line, ...activeServiceIds) as
      { found: number } | undefined;
    if (match) {
      return group;
    }
  }

  throw new Error(
    `Linia "${line}" nie obsługuje przystanku "${stopName}" w dniu ${gtfsDate} według gtfs_stop_times.`,
  );
}

function prepareIncidents(
  db: Database.Database,
  specs: readonly DemoIncidentSpec[],
  baseNowMs: number,
): PreparedIncident[] {
  const gtfsDate = toWarsawGtfsDate(baseNowMs);
  const activeServiceIds = getActiveServiceIds(db, baseNowMs);
  if (activeServiceIds.length === 0) {
    throw new Error(
      `Brak aktywnych kursów GTFS w dniu ${gtfsDate}. Sprawdź wartość DEMO_NOW oraz archiwum GTFS.`,
    );
  }

  const authorCreatedTimestamps = new Map<string, number[]>();
  const prepared: PreparedIncident[] = [];

  for (const spec of specs) {
    const stop = resolveStopGroupAndVerifyLine(
      db,
      spec.stopName,
      spec.line,
      activeServiceIds,
      gtfsDate,
    );

    const authorId = DEMO_USER_IDS[spec.author];
    const createdAtMs = baseNowMs - spec.ageMin * 60_000;
    if (createdAtMs > baseNowMs) {
      throw new Error(`Zgłoszenie "${spec.id}" ma datę utworzenia w przyszłości.`);
    }

    const authorTimestamps = authorCreatedTimestamps.get(authorId) ?? [];
    const limitCheck = evaluateReportLimit(authorTimestamps, createdAtMs);
    if (!limitCheck.allowed) {
      throw new Error(
        `Autor "${spec.author}" przekracza limit ${REPORT_LIMIT_MAX} zgłoszeń w oknie ${REPORT_LIMIT_WINDOW_MS / 60_000} min (zgłoszenie "${spec.id}").`,
      );
    }
    authorTimestamps.push(createdAtMs);
    authorCreatedTimestamps.set(authorId, authorTimestamps);

    let expiresAtMs = computeInitialExpiresAt(spec.category, createdAtMs);
    let confirms = 0;
    let rejects = 0;
    let status: 'active' | 'rejected' = 'active';
    const seenVoters = new Set<string>();
    const preparedVotes: PreparedIncident['votes'] = [];

    for (const vote of spec.votes) {
      const voterId = DEMO_USER_IDS[vote.voter];
      if (voterId === authorId) {
        throw new Error(
          `Autor "${spec.author}" nie może głosować na własne zgłoszenie "${spec.id}".`,
        );
      }
      if (seenVoters.has(voterId)) {
        throw new Error(
          `Zduplikowany głos użytkownika "${vote.voter}" na zgłoszenie "${spec.id}".`,
        );
      }
      seenVoters.add(voterId);

      const voteCreatedAtMs = createdAtMs + vote.afterCreateMin * 60_000;
      if (voteCreatedAtMs < createdAtMs || voteCreatedAtMs > baseNowMs) {
        throw new Error(
          `Nieprawidłowy czas głosu użytkownika "${vote.voter}" na zgłoszenie "${spec.id}".`,
        );
      }

      const outcome = applyVoteRule({
        category: spec.category,
        createdAtMs,
        expiresAtMs,
        confirms,
        rejects,
        previousVote: null,
        nextVote: vote.value,
        nowMs: voteCreatedAtMs,
      });

      confirms = outcome.confirms;
      rejects = outcome.rejects;
      expiresAtMs = outcome.expiresAtMs;
      status = outcome.status;

      preparedVotes.push({
        incidentId: spec.id,
        userId: voterId,
        value: vote.value,
        createdAtMs: voteCreatedAtMs,
      });
    }

    if (status !== 'active' || !isIncidentActive(status, expiresAtMs, baseNowMs)) {
      throw new Error(
        `Zgłoszenie "${spec.id}" (${spec.category}, ${spec.stopName}) nie jest aktywne w chwili DEMO_NOW.`,
      );
    }

    prepared.push({
      id: spec.id,
      userId: authorId,
      category: spec.category,
      line: spec.line,
      stopGroupId: stop.id,
      stopName: stop.name,
      lat: stop.lat,
      lon: stop.lon,
      status,
      createdAtMs,
      expiresAtMs,
      votes: preparedVotes,
    });
  }

  return prepared;
}

/**
 * Czyści wyłącznie tabele aplikacji (`votes`, `incidents`, `users`) i ładuje deterministyczny
 * zestaw danych demo w jednej transakcji SQLite. Nigdy nie modyfikuje tabel `gtfs_*`.
 *
 * Czas zgłoszeń liczony jest względem `DEMO_NOW` (lub opcjonalnego `nowMs`), dzięki czemu:
 * - dwa kolejne resety (oraz restart serwera) dają identyczny stan (poza losową solą hasha hasła),
 * - ręczny `demo:reset` przy działającym serwerze nigdy nie tworzy zgłoszeń z datą z przyszłości.
 */
export async function resetDemoData(
  db: Database.Database,
  options: ResetDemoDataOptions,
): Promise<ResetDemoDataResult> {
  if (!options.demoMode) {
    throw new Error('Reset danych demo jest zablokowany przy DEMO_MODE=0.');
  }

  const seedPassword = assertValidSeedPassword(options.seedPassword);

  const baseNowMs = options.nowMs ?? Date.parse(options.demoNow);
  if (!Number.isFinite(baseNowMs)) {
    throw new Error(`Nieprawidłowa data DEMO_NOW: "${options.demoNow}".`);
  }

  if (!hasGtfsData(db)) {
    throw new MissingGtfsDataError();
  }

  const incidentSpecs = options.incidents ?? DEMO_INCIDENT_SPECS;
  const preparedIncidents = prepareIncidents(db, incidentSpecs, baseNowMs);

  const passwordHashes = await Promise.all(DEMO_USERS.map(() => hashPassword(seedPassword)));

  let votesCount = 0;

  const runInTx = db.transaction(() => {
    db.prepare('DELETE FROM votes').run();
    db.prepare('DELETE FROM incidents').run();
    db.prepare('DELETE FROM users').run();

    const insertUser = db.prepare(
      `INSERT INTO users (
         id, email, password_hash, role, blocked, terms_version, terms_accepted_at, created_at
       ) VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
    );

    DEMO_USERS.forEach((user, index) => {
      const createdAtMs = baseNowMs - user.createdBeforeBaseMs;
      insertUser.run(
        user.id,
        user.email,
        passwordHashes[index]!,
        user.role,
        options.termsVersion,
        createdAtMs,
        createdAtMs,
      );
    });

    const insertIncident = db.prepare(
      `INSERT INTO incidents (
         id, user_id, category, line, stop_group_id, stop_name, lat, lon, status, created_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertVote = db.prepare(
      `INSERT INTO votes (incident_id, user_id, value, created_at)
       VALUES (?, ?, ?, ?)`,
    );

    for (const incident of preparedIncidents) {
      insertIncident.run(
        incident.id,
        incident.userId,
        incident.category,
        incident.line,
        incident.stopGroupId,
        incident.stopName,
        incident.lat,
        incident.lon,
        incident.status,
        incident.createdAtMs,
        incident.expiresAtMs,
      );

      for (const vote of incident.votes) {
        insertVote.run(vote.incidentId, vote.userId, vote.value, vote.createdAtMs);
        votesCount += 1;
      }
    }
  });

  runInTx.immediate();

  return {
    usersCount: DEMO_USERS.length,
    incidentsCount: preparedIncidents.length,
    votesCount,
    baseNowMs,
  };
}
