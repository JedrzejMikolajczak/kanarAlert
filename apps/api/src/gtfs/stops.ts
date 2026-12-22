import {
  NearbyStopsBodySchema,
  StopsQuerySchema,
  haversine,
  type NearbyStopGroup,
  type NearbyStopsBody,
  type NearbyStopsResponse,
  type StopGroup,
  type StopsQuery,
  type StopsResponse,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { parseOrThrow } from '../appErrors';
import { normalizeStopName } from './importHelpers';
import { compareLineNamesNatural } from './lines';

export const DEFAULT_NEARBY_RADIUS_M = 800;

interface StopGroupRow {
  id: string;
  name: string;
  name_normalized: string;
  lat: number;
  lon: number;
}

interface StopGroupLineRow {
  stop_group_id: string;
  line: string;
}

/**
 * Escapuje znaki specjalne SQL `LIKE` (`\`, `%`, `_`), tak aby były traktowane dosłownie.
 */
export function escapeLikePattern(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function loadLinesByGroupIds(
  db: Database.Database,
  groupIds: readonly string[],
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (groupIds.length === 0) {
    return result;
  }

  const placeholders = groupIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT stop_group_id, line
       FROM gtfs_stop_group_lines
       WHERE stop_group_id IN (${placeholders})`,
    )
    .all(...groupIds) as StopGroupLineRow[];

  for (const row of rows) {
    const list = result.get(row.stop_group_id);
    if (list) {
      list.push(row.line);
    } else {
      result.set(row.stop_group_id, [row.line]);
    }
  }

  for (const list of result.values()) {
    list.sort(compareLineNamesNatural);
  }

  return result;
}

/**
 * Pobiera pojedynczą grupę przystanków wraz z posortowaną listą jej linii.
 */
export function getStopGroupById(db: Database.Database, groupId: string): StopGroup | null {
  const row = db
    .prepare(
      `SELECT id, name, name_normalized, lat, lon
       FROM gtfs_stop_groups
       WHERE id = ?`,
    )
    .get(groupId) as StopGroupRow | undefined;

  if (!row) {
    return null;
  }

  const linesMap = loadLinesByGroupIds(db, [row.id]);
  return {
    id: row.id,
    name: row.name,
    lat: row.lat,
    lon: row.lon,
    lines: linesMap.get(row.id) ?? [],
  };
}

/**
 * Wyszukuje grupy przystanków po nazwie bez polskich znaków i wielkości liter.
 * Najpierw zwraca nazwy zaczynające się od szukanej frazy.
 * Dla pustego `q` (lub samych białych znaków) zwraca pierwsze `limit` grup alfabetycznie.
 */
export function searchStops(db: Database.Database, query: StopsQuery): StopGroup[] {
  const normalized = normalizeStopName(query.q);

  let rows: StopGroupRow[];
  if (normalized.length === 0) {
    rows = db
      .prepare(
        `SELECT id, name, name_normalized, lat, lon
         FROM gtfs_stop_groups
         ORDER BY name_normalized ASC, name ASC, id ASC
         LIMIT ?`,
      )
      .all(query.limit) as StopGroupRow[];
  } else {
    const escaped = escapeLikePattern(normalized);
    const prefixPattern = `${escaped}%`;
    const containsPattern = `%${escaped}%`;

    rows = db
      .prepare(
        `SELECT id, name, name_normalized, lat, lon
         FROM gtfs_stop_groups
         WHERE name_normalized LIKE ? ESCAPE '\\'
         ORDER BY
           CASE WHEN name_normalized LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END,
           name_normalized ASC,
           name ASC,
           id ASC
         LIMIT ?`,
      )
      .all(containsPattern, prefixPattern, query.limit) as StopGroupRow[];
  }

  const linesMap = loadLinesByGroupIds(
    db,
    rows.map((row) => row.id),
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    lat: row.lat,
    lon: row.lon,
    lines: linesMap.get(row.id) ?? [],
  }));
}

/**
 * Zwraca grupy przystanków w promieniu `radiusM` (domyślnie 800 m) posortowane po odległości.
 */
export function findNearbyStops(db: Database.Database, input: NearbyStopsBody): NearbyStopGroup[] {
  const radiusM = input.radiusM ?? DEFAULT_NEARBY_RADIUS_M;

  // Wstępne zawężenie prostokątem z bezpiecznym zapasem.
  const latDelta = radiusM / 111_000 + 0.002;
  const cosLat = Math.max(0.1, Math.cos((input.lat * Math.PI) / 180));
  const lonDelta = radiusM / (111_000 * cosLat) + 0.002;

  const candidates = db
    .prepare(
      `SELECT id, name, name_normalized, lat, lon
       FROM gtfs_stop_groups
       WHERE lat BETWEEN ? AND ?
         AND lon BETWEEN ? AND ?`,
    )
    .all(
      input.lat - latDelta,
      input.lat + latDelta,
      input.lon - lonDelta,
      input.lon + lonDelta,
    ) as StopGroupRow[];

  const origin = { lat: input.lat, lon: input.lon };
  const matched: Array<{ row: StopGroupRow; distanceM: number }> = [];

  for (const row of candidates) {
    const exactDistance = haversine(origin, { lat: row.lat, lon: row.lon });
    if (exactDistance <= radiusM) {
      matched.push({ row, distanceM: Math.round(exactDistance) });
    }
  }

  matched.sort((a, b) => {
    if (a.distanceM !== b.distanceM) {
      return a.distanceM - b.distanceM;
    }
    if (a.row.name_normalized !== b.row.name_normalized) {
      return a.row.name_normalized < b.row.name_normalized ? -1 : 1;
    }
    return a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0;
  });

  const linesMap = loadLinesByGroupIds(
    db,
    matched.map((item) => item.row.id),
  );

  return matched.map(({ row, distanceM }) => ({
    id: row.id,
    name: row.name,
    lat: row.lat,
    lon: row.lon,
    lines: linesMap.get(row.id) ?? [],
    distanceM,
  }));
}

export function registerStopsRoutes(app: FastifyInstance): void {
  app.get('/v1/stops', async (request): Promise<StopsResponse> => {
    const query = parseOrThrow(StopsQuerySchema, request.query);
    return { stops: searchStops(app.db, query) };
  });

  app.post('/v1/stops/nearby', async (request): Promise<NearbyStopsResponse> => {
    const body = parseOrThrow(NearbyStopsBodySchema, request.body);
    return { stops: findNearbyStops(app.db, body) };
  });
}
