import type { LineSummary, LinesResponse, TransportMode } from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';

const HEX_6_RE = /^[0-9A-Fa-f]{6}$/;
const HEX_3_RE = /^[0-9A-Fa-f]{3}$/;
const FALLBACK_ROUTE_COLOR = '#525252';

const naturalLineCollator = new Intl.Collator('pl', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Naturalne porównanie nazw linii (np. 2 przed 10, liczby przed literami)
 * z deterministycznym rozstrzyganiem remisów.
 */
export function compareLineNamesNatural(a: string, b: string): number {
  const diff = naturalLineCollator.compare(a, b);
  if (diff !== 0) {
    return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Mapuje GTFS `route_type` na typ środka transportu w kontrakcie API.
 * W ZTM Poznań występują wyłącznie 0 (tramwaj) i 3 (autobus).
 */
export function routeTypeToMode(routeType: number): TransportMode {
  return routeType === 0 ? 'tram' : 'bus';
}

/**
 * Normalizuje kolor linii z bazy GTFS do formatu `#RRGGBB`.
 * Kolory takie jak `FFFFFF` zwracane są bez zmian jako `#FFFFFF`.
 */
export function normalizeRouteColor(rawColor: string | null | undefined): string {
  if (!rawColor) {
    return FALLBACK_ROUTE_COLOR;
  }
  const trimmed = rawColor.trim();
  const withoutHash = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (HEX_6_RE.test(withoutHash)) {
    return `#${withoutHash.toUpperCase()}`;
  }
  if (HEX_3_RE.test(withoutHash)) {
    const expanded = withoutHash
      .split('')
      .map((ch) => ch + ch)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }
  return FALLBACK_ROUTE_COLOR;
}

interface RouteRow {
  route_short_name: string;
  route_type: number;
  route_color: string;
}

/**
 * Zwraca listę wszystkich linii z tabeli `gtfs_routes`, posortowaną naturalnie.
 */
export function listLines(db: Database.Database): LineSummary[] {
  const rows = db
    .prepare(
      `SELECT route_short_name, route_type, route_color
       FROM gtfs_routes
       ORDER BY route_id ASC`,
    )
    .all() as RouteRow[];

  const byShortName = new Map<string, LineSummary>();
  for (const row of rows) {
    const line = row.route_short_name.trim();
    if (line.length === 0 || byShortName.has(line)) {
      continue;
    }
    byShortName.set(line, {
      line,
      mode: routeTypeToMode(row.route_type),
      color: normalizeRouteColor(row.route_color),
    });
  }

  return Array.from(byShortName.values()).sort((a, b) => compareLineNamesNatural(a.line, b.line));
}

export function registerLinesRoutes(app: FastifyInstance): void {
  app.get('/v1/lines', async (): Promise<LinesResponse> => {
    return { lines: listLines(app.db) };
  });
}
