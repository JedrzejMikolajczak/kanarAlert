import { randomUUID } from 'node:crypto';
import {
  PLANNER_ALERT_CATEGORIES,
  type CreateIncidentBody,
  type Incident,
  type IncidentStatus,
  type IncidentsQuery,
  type PlannerAlertCategory,
  type VoteValue,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { AppError } from '../appErrors';
import { formatWarsawIso } from '../clock';
import { getStopGroupById } from '../gtfs/stops';
import {
  REPORT_LIMIT_WINDOW_MS,
  UNDO_WINDOW_MS,
  computeInitialExpiresAt,
  evaluateReportLimit,
  isIncidentActive,
  isWithinUndoWindow,
  resolveIncidentStatus,
  roundUpToWholeSecondMs,
} from './rules';

export { UNDO_WINDOW_MS, isWithinUndoWindow };

export interface IncidentRow {
  id: string;
  user_id: string;
  category: Incident['category'];
  line: string | null;
  stop_group_id: string;
  stop_name: string;
  lat: number;
  lon: number;
  status: IncidentStatus;
  created_at: number;
  expires_at: number;
}

export interface IncidentWithVotesRow extends IncidentRow {
  confirms: number;
  rejects: number;
  my_vote: VoteValue | null;
}

/**
 * Jedno źródło prawdy dla efektywnego statusu zgłoszenia w chwili `nowMs`.
 * Wygasanie jest liczone przy odczycie: granica aktywności to `expires_at > nowMs`.
 */
export function getEffectiveIncidentStatus(
  row: Pick<IncidentRow, 'status' | 'expires_at'>,
  nowMs: number,
): IncidentStatus {
  return resolveIncidentStatus(row.status, row.expires_at, nowMs);
}

/**
 * Jedno miejsce mapowania wiersza z bazy na publiczny obiekt `Incident`.
 * Buduje obiekt z jawnej listy pól, bez danych autora (`user_id`, e-maila).
 */
export function toPublicIncident(
  row: IncidentWithVotesRow,
  nowMs: number,
  viewerUserId: string | null,
): Incident {
  return {
    id: row.id,
    lat: row.lat,
    lon: row.lon,
    category: row.category,
    line: row.line,
    stopGroupId: row.stop_group_id,
    stopName: row.stop_name,
    createdAt: formatWarsawIso(row.created_at),
    expiresAt: formatWarsawIso(row.expires_at),
    status: getEffectiveIncidentStatus(row, nowMs),
    confirms: row.confirms,
    rejects: row.rejects,
    myVote: row.my_vote,
    isMine: viewerUserId !== null && row.user_id === viewerUserId,
  };
}

/**
 * Sprawdza, czy linia o podanej nazwie istnieje w zaimportowanym GTFS (`gtfs_routes`).
 * Nie wymaga, aby linia zatrzymywała się na wybranym przystanku (obsługa objazdów).
 */
export function lineExists(db: Database.Database, line: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS found
       FROM gtfs_routes
       WHERE TRIM(route_short_name) = ?
       LIMIT 1`,
    )
    .get(line) as { found: number } | undefined;

  return row !== undefined;
}

/**
 * Wstawia wiersz zgłoszenia do bazy w transakcji `immediate` wraz ze sprawdzeniem limitu
 * (5 zgłoszeń w oknie 60 min na konto, niezależnie od statusu).
 */
export function insertIncidentRecord(
  db: Database.Database,
  params: {
    userId: string;
    category: Incident['category'];
    line: string | null;
    stopGroupId: string;
    stopName: string;
    lat: number;
    lon: number;
    nowMs: number;
  },
): Incident {
  const runInTx = db.transaction((): Incident => {
    const windowStartMs = params.nowMs - REPORT_LIMIT_WINDOW_MS;
    const recentRows = db
      .prepare(
        `SELECT created_at
         FROM incidents
         WHERE user_id = ? AND created_at > ?
         ORDER BY created_at ASC`,
      )
      .all(params.userId, windowStartMs) as Array<{ created_at: number }>;

    const limit = evaluateReportLimit(
      recentRows.map((row) => row.created_at),
      params.nowMs,
    );
    if (!limit.allowed) {
      throw new AppError('REPORT_LIMIT', undefined, {
        retryAt: formatWarsawIso(roundUpToWholeSecondMs(limit.retryAtMs)),
      });
    }

    const id = randomUUID();
    const createdAt = params.nowMs;
    const expiresAt = computeInitialExpiresAt(params.category, createdAt);

    db.prepare(
      `INSERT INTO incidents (
         id, user_id, category, line, stop_group_id, stop_name, lat, lon, status, created_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run(
      id,
      params.userId,
      params.category,
      params.line,
      params.stopGroupId,
      params.stopName,
      params.lat,
      params.lon,
      createdAt,
      expiresAt,
    );

    return toPublicIncident(
      {
        id,
        user_id: params.userId,
        category: params.category,
        line: params.line,
        stop_group_id: params.stopGroupId,
        stop_name: params.stopName,
        lat: params.lat,
        lon: params.lon,
        status: 'active',
        created_at: createdAt,
        expires_at: expiresAt,
        confirms: 0,
        rejects: 0,
        my_vote: null,
      },
      params.nowMs,
      params.userId,
    );
  });

  return runInTx.immediate();
}

/**
 * Tworzy nowe zgłoszenie po sprawdzeniu istnienia grupy przystanków i (opcjonalnie) linii w GTFS.
 * Współrzędne i nazwa przystanku są zawsze pobierane z `gtfs_stop_groups`.
 */
export function createIncident(
  db: Database.Database,
  input: CreateIncidentBody,
  userId: string,
  nowMs: number,
): Incident {
  const stop = getStopGroupById(db, input.stopGroupId);
  if (!stop) {
    throw new AppError('VALIDATION', 'Wybrany przystanek nie istnieje.');
  }

  if (input.line !== null && !lineExists(db, input.line)) {
    throw new AppError('VALIDATION', 'Wybrana linia nie istnieje.');
  }

  return insertIncidentRecord(db, {
    userId,
    category: input.category,
    line: input.line,
    stopGroupId: stop.id,
    stopName: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    nowMs,
  });
}

function queryActiveIncidentRows(
  db: Database.Database,
  query: IncidentsQuery,
  nowMs: number,
  viewerUserId: string | null,
): IncidentWithVotesRow[] {
  const conditions: string[] = [`i.status = 'active'`, `i.expires_at > ?`];
  const params: unknown[] = [viewerUserId, nowMs];

  if (query.category && query.category.length > 0) {
    const placeholders = query.category.map(() => '?').join(', ');
    conditions.push(`i.category IN (${placeholders})`);
    params.push(...query.category);
  }

  if (query.line !== undefined) {
    conditions.push(`i.line = ?`);
    params.push(query.line);
  }

  return db
    .prepare(
      `SELECT
         i.id,
         i.user_id,
         i.category,
         i.line,
         i.stop_group_id,
         i.stop_name,
         i.lat,
         i.lon,
         i.status,
         i.created_at,
         i.expires_at,
         COALESCE(SUM(CASE WHEN v.value = 'confirm' THEN 1 ELSE 0 END), 0) AS confirms,
         COALESCE(SUM(CASE WHEN v.value = 'reject' THEN 1 ELSE 0 END), 0) AS rejects,
         MAX(CASE WHEN v.user_id = ? THEN v.value ELSE NULL END) AS my_vote
       FROM incidents i
       LEFT JOIN votes v ON v.incident_id = i.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY i.id
       ORDER BY i.created_at DESC, i.id ASC`,
    )
    .all(...params) as IncidentWithVotesRow[];
}

/**
 * Zwraca listę wyłącznie aktywnych zgłoszeń (`status = 'active'` i `expires_at > nowMs`)
 * w jednym zapytaniu SQL wraz z agregacją głosów i `myVote`.
 */
export function listActiveIncidents(
  db: Database.Database,
  query: IncidentsQuery,
  nowMs: number,
  viewerUserId: string | null,
): Incident[] {
  const rows = queryActiveIncidentRows(db, query, nowMs, viewerUserId);
  return rows.map((row) => toPublicIncident(row, nowMs, viewerUserId));
}

export interface PlannerDisruption {
  readonly incidentId: string;
  readonly category: PlannerAlertCategory;
  readonly line: string | null;
  readonly stopGroupId: string;
  readonly stopName: string;
  readonly confirmed: boolean;
  readonly expiresAt: string;
  readonly expiresAtMs: number;
}

/**
 * Reguła potwierdzenia utrudnienia dla planera: `confirms − rejects ≥ 1`.
 */
export function isDisruptionConfirmed(confirms: number, rejects: number): boolean {
  return confirms - rejects >= 1;
}

/**
 * Jedyne wejście zgłoszeń do planera (`/v1/plan` i `/v1/plan/refresh`).
 * Odfiltrowuje `ticket_control` (sekcja 3, punkt 4) i pozostałe kategorie spoza
 * `breakdown` / `delay_detour`, korzystając z tej samej reguły aktywności co `listActiveIncidents`.
 * Nigdy nie zwraca autora ani indywidualnych głosów.
 */
export function listActivePlannerDisruptions(
  db: Database.Database,
  nowMs: number,
): PlannerDisruption[] {
  const rows = queryActiveIncidentRows(
    db,
    { category: [...PLANNER_ALERT_CATEGORIES] },
    nowMs,
    null,
  );
  const disruptions: PlannerDisruption[] = [];

  for (const row of rows) {
    if (row.category !== 'breakdown' && row.category !== 'delay_detour') {
      continue;
    }
    if (!isIncidentActive(row.status, row.expires_at, nowMs)) {
      continue;
    }
    disruptions.push({
      incidentId: row.id,
      category: row.category,
      line: row.line,
      stopGroupId: row.stop_group_id,
      stopName: row.stop_name,
      confirmed: isDisruptionConfirmed(row.confirms, row.rejects),
      expiresAt: formatWarsawIso(row.expires_at),
      expiresAtMs: row.expires_at,
    });
  }

  return disruptions;
}

/**
 * Pobiera szczegóły pojedynczego zgłoszenia (w tym zamkniętego lub wygasłego).
 */
export function getIncidentById(
  db: Database.Database,
  incidentId: string,
  nowMs: number,
  viewerUserId: string | null,
): Incident {
  const row = db
    .prepare(
      `SELECT
         i.id,
         i.user_id,
         i.category,
         i.line,
         i.stop_group_id,
         i.stop_name,
         i.lat,
         i.lon,
         i.status,
         i.created_at,
         i.expires_at,
         COALESCE(SUM(CASE WHEN v.value = 'confirm' THEN 1 ELSE 0 END), 0) AS confirms,
         COALESCE(SUM(CASE WHEN v.value = 'reject' THEN 1 ELSE 0 END), 0) AS rejects,
         MAX(CASE WHEN v.user_id = ? THEN v.value ELSE NULL END) AS my_vote
       FROM incidents i
       LEFT JOIN votes v ON v.incident_id = i.id
       WHERE i.id = ?
       GROUP BY i.id`,
    )
    .get(viewerUserId, incidentId) as IncidentWithVotesRow | undefined;

  if (!row) {
    throw new AppError('NOT_FOUND');
  }

  return toPublicIncident(row, nowMs, viewerUserId);
}

/**
 * Wycofuje aktywne zgłoszenie autora w oknie do 60 s włącznie.
 * Zmienia status na `withdrawn` bez usuwania wiersza z bazy (wymagane przez limit w T11).
 */
export function withdrawIncident(
  db: Database.Database,
  incidentId: string,
  userId: string,
  nowMs: number,
): void {
  const runInTx = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT id, user_id, status, created_at, expires_at
         FROM incidents
         WHERE id = ?`,
      )
      .get(incidentId) as
      Pick<IncidentRow, 'id' | 'user_id' | 'status' | 'created_at' | 'expires_at'> | undefined;

    if (!row) {
      throw new AppError('NOT_FOUND');
    }

    if (row.user_id !== userId) {
      throw new AppError('FORBIDDEN');
    }

    if (getEffectiveIncidentStatus(row, nowMs) !== 'active') {
      throw new AppError('INCIDENT_CLOSED');
    }

    if (!isWithinUndoWindow(row.created_at, nowMs)) {
      throw new AppError('UNDO_EXPIRED');
    }

    db.prepare(`UPDATE incidents SET status = 'withdrawn' WHERE id = ?`).run(incidentId);
  });

  runInTx();
}
