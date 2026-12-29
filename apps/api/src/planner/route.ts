import { createHash } from 'node:crypto';
import {
  PlanBodySchema,
  PlanRefreshBodySchema,
  haversine,
  type Journey,
  type JourneyAlert,
  type LatLon,
  type Leg,
  type PlaceInput,
  type PlanBody,
  type PlanRefreshResponse,
  type PlanResponse,
  type RideLeg,
  type WalkLeg,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AppError, parseOrThrow } from '../appErrors';
import { formatWarsawIso } from '../clock';
import { toWarsawGtfsDate } from '../gtfs/importHelpers';
import { getStopGroupById } from '../gtfs/stops';
import { listActivePlannerDisruptions } from '../incidents/service';
import {
  createRtProviderFromGetDelay,
  EMPTY_RT_SNAPSHOT,
  OFF_RT_PROVIDER,
  type GetTripStopDelay,
  type RtDelayProvider,
  type RtSnapshot,
} from '../rt';
import {
  buildDisruptionAvoidanceOverlay,
  computeJourneyAlertsForPlannerJourney,
  hasConfirmedLineDisruption,
} from './disruptions';
import { loadPlannerGraphFromDb } from './loader';
import { buildPlannerOverlay, type PlannerOverlay } from './overlay';
import { planRoutes } from './raptor';
import { executePlanRefresh } from './refresh';
import {
  MAX_ACCESS_EGRESS_WALK_M,
  computeWalkMetrics,
  type PlannerEndpoint,
  type PlannerGraph,
  type PlannerJourney,
  type PlannerRideLeg,
  type PlannerStopVisit,
  type PlannerWalkLeg,
} from './types';

export const MAX_JOURNEYS = 5;
export const MAX_WALK_ONLY_STRAIGHT_M = MAX_ACCESS_EGRESS_WALK_M; // < 800 m w linii prostej (jak w T07)
const MAX_SEARCH_ITERATIONS = 12;
const DEFAULT_MAX_CACHED_DAYS = 3;
const DEFAULT_MAX_CACHED_SHAPES = 256;
const MAX_SHAPE_SNAP_DIST_M = 150;
const SHAPE_BACKWARD_TOLERANCE_M = 20;
const MAX_SHAPE_SEGMENT_JUMP_M = 2000;
const FALLBACK_LINE_COLOR = '#334155';

interface ResolvedPlace {
  input: PlaceInput;
  endpoint: PlannerEndpoint;
  name: string;
}

interface GtfsMetaStampRow {
  valid_from: string;
  valid_to: string;
  updated_at: string;
  source_file: string | null;
}

interface ShapeRow {
  shape_pt_lat: number;
  shape_pt_lon: number;
}

interface StopCoordRow {
  stop_lat: number;
  stop_lon: number;
}

interface ShapeProjection {
  segIdx: number;
  t: number;
  alongDistM: number;
  distToShapeM: number;
  lat: number;
  lon: number;
}

/**
 * Odczytuje znacznik wersji danych GTFS z `gtfs_meta` oraz `PRAGMA data_version`,
 * aby wykryć ponowny import GTFS (w tym samym lub innym procesie) i unieważnić cache.
 */
function readGtfsCacheStamp(db: Database.Database): string {
  const dataVersionRow = db.pragma('data_version', { simple: true });
  const dataVersion = typeof dataVersionRow === 'number' ? String(dataVersionRow) : '0';

  const tableExists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gtfs_meta'")
    .get();
  if (!tableExists) {
    return `none|${dataVersion}`;
  }

  const row = db
    .prepare('SELECT valid_from, valid_to, updated_at, source_file FROM gtfs_meta WHERE id = 1')
    .get() as GtfsMetaStampRow | undefined;

  if (!row) {
    return `empty|${dataVersion}`;
  }

  return `${row.valid_from}|${row.valid_to}|${row.updated_at}|${row.source_file ?? ''}|${dataVersion}`;
}

/**
 * Cache grafów RAPTOR (per dzień rozkładowy YYYYMMDD, LRU z małym limitem dni)
 * oraz załadowanych kształtów tras (`gtfs_shapes`).
 * Chroni przed równoczesnym wielokrotnym budowaniem tego samego grafu i automatycznie
 * unieważnia wpisy po ponownym imporcie GTFS.
 */
export class PlannerCache {
  private readonly graphs = new Map<string, PlannerGraph>();
  private readonly overlays = new Map<string, PlannerOverlay>();
  private readonly inFlight = new Map<string, Promise<PlannerGraph>>();
  private readonly shapes = new Map<string, LatLon[]>();
  private currentStamp: string | null = null;
  private readonly maxDays: number;
  private readonly maxShapes: number;
  private readonly loadGraphFn: (db: Database.Database, serviceDate: string) => PlannerGraph;

  constructor(options?: {
    maxDays?: number;
    maxShapes?: number;
    loadGraphFn?: (db: Database.Database, serviceDate: string) => PlannerGraph;
  }) {
    this.maxDays = options?.maxDays ?? DEFAULT_MAX_CACHED_DAYS;
    this.maxShapes = options?.maxShapes ?? DEFAULT_MAX_CACHED_SHAPES;
    this.loadGraphFn = options?.loadGraphFn ?? loadPlannerGraphFromDb;
  }

  private ensureFresh(db: Database.Database): void {
    const stamp = readGtfsCacheStamp(db);
    if (this.currentStamp !== stamp) {
      this.graphs.clear();
      this.overlays.clear();
      this.inFlight.clear();
      this.shapes.clear();
      this.currentStamp = stamp;
    }
  }

  async getGraph(db: Database.Database, serviceDate: string): Promise<PlannerGraph> {
    this.ensureFresh(db);

    const cached = this.graphs.get(serviceDate);
    if (cached) {
      // Odświeżenie pozycji w LRU
      this.graphs.delete(serviceDate);
      this.graphs.set(serviceDate, cached);
      return cached;
    }

    const pending = this.inFlight.get(serviceDate);
    if (pending) {
      return pending;
    }

    const stampAtStart = this.currentStamp;
    const promise = Promise.resolve().then(() => {
      const graph = this.loadGraphFn(db, serviceDate);
      if (this.currentStamp === stampAtStart) {
        this.graphs.set(serviceDate, graph);
        while (this.graphs.size > this.maxDays) {
          const oldestKey = this.graphs.keys().next().value;
          if (oldestKey !== undefined) {
            this.graphs.delete(oldestKey);
            this.overlays.delete(oldestKey);
          } else {
            break;
          }
        }
      }
      return graph;
    });

    this.inFlight.set(serviceDate, promise);
    try {
      return await promise;
    } finally {
      if (this.inFlight.get(serviceDate) === promise) {
        this.inFlight.delete(serviceDate);
      }
    }
  }

  /**
   * Zwraca spójną nakładkę RT dla grafu i snapshotu RT.
   * Nakładka jest budowana raz na zmianę wersji RT lub przekroczenie dokładnego przedziału
   * ważności reguły 120 min, a następnie podmieniana w całości.
   */
  getOverlay(
    graph: PlannerGraph,
    rtSnapshot: RtSnapshot,
    nowMs: number,
  ): PlannerOverlay | undefined {
    if (!rtSnapshot.hasData) {
      return undefined;
    }
    if (rtSnapshot.version !== null) {
      const cached = this.overlays.get(graph.serviceDate);
      if (
        cached &&
        cached.rtVersion === rtSnapshot.version &&
        nowMs >= cached.validFromMs &&
        nowMs < cached.validUntilMs
      ) {
        return cached;
      }
      const next = buildPlannerOverlay(graph, rtSnapshot, nowMs);
      this.overlays.set(graph.serviceDate, next);
      return next;
    }
    return buildPlannerOverlay(graph, rtSnapshot, nowMs);
  }

  /**
   * Proaktywnie przebudowuje i podmienia nakładki dla załadowanych dni (np. po odświeżeniu `trip_updates.pb` co 30 s).
   */
  refreshCachedOverlays(rtSnapshot: RtSnapshot, nowMs: number): void {
    if (!rtSnapshot.hasData) {
      this.overlays.clear();
      return;
    }
    if (rtSnapshot.version === null) {
      return;
    }
    for (const [serviceDate, graph] of this.graphs) {
      const next = buildPlannerOverlay(graph, rtSnapshot, nowMs);
      this.overlays.set(serviceDate, next);
    }
  }

  getShape(db: Database.Database, shapeId: string): LatLon[] {
    this.ensureFresh(db);

    const cached = this.shapes.get(shapeId);
    if (cached) {
      this.shapes.delete(shapeId);
      this.shapes.set(shapeId, cached);
      return cached;
    }

    const rows = db
      .prepare(
        `SELECT shape_pt_lat, shape_pt_lon
         FROM gtfs_shapes
         WHERE shape_id = ?
         ORDER BY shape_pt_sequence ASC`,
      )
      .all(shapeId) as ShapeRow[];

    const points: LatLon[] = rows.map((row) => ({
      lat: row.shape_pt_lat,
      lon: row.shape_pt_lon,
    }));

    this.shapes.set(shapeId, points);
    while (this.shapes.size > this.maxShapes) {
      const oldestKey = this.shapes.keys().next().value;
      if (oldestKey !== undefined) {
        this.shapes.delete(oldestKey);
      } else {
        break;
      }
    }

    return points;
  }

  getCachedDates(): string[] {
    return Array.from(this.graphs.keys());
  }
}

/**
 * Klucz duplikatu połączenia: te same kursy oraz te same przystanki wsiadania i wysiadania.
 */
export function buildJourneyDuplicateKey(journey: PlannerJourney): string {
  const parts: string[] = [];
  for (const leg of journey.legs) {
    if (leg.kind === 'ride') {
      parts.push(
        `${leg.tripId}@${leg.serviceDate}:${leg.fromStopSequence}:${leg.fromStopId}->${leg.toStopSequence}:${leg.toStopId}`,
      );
    }
  }
  return parts.join('|');
}

/**
 * Sprawdza, czy połączenie `candidate` jest zdominowane przez `other`:
 * `other` odjeżdża nie wcześniej (`other.departAtMs >= candidate.departAtMs`),
 * przyjeżdża nie później (`other.arriveAtMs <= candidate.arriveAtMs`),
 * ma nie więcej przesiadek (`other.transfers <= candidate.transfers`)
 * oraz w przynajmniej jednym z tych kryteriów jest ostro lepsze.
 */
export function isJourneyDominatedBy(candidate: PlannerJourney, other: PlannerJourney): boolean {
  if (
    other.departAtMs >= candidate.departAtMs &&
    other.arriveAtMs <= candidate.arriveAtMs &&
    other.transfers <= candidate.transfers
  ) {
    return (
      other.departAtMs > candidate.departAtMs ||
      other.arriveAtMs < candidate.arriveAtMs ||
      other.transfers < candidate.transfers
    );
  }
  return false;
}

/**
 * Usuwa duplikaty (te same kursy i te same przystanki wsiadania/wysiadania),
 * a następnie usuwa połączenia zdominowane i sortuje wynik rosnąco po odjeździe.
 */
export function filterAndSortTransitJourneys(
  journeys: readonly PlannerJourney[],
): PlannerJourney[] {
  const byKey = new Map<string, PlannerJourney>();
  for (const journey of journeys) {
    const key = buildJourneyDuplicateKey(journey);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, journey);
      continue;
    }
    // Dla tego samego zestawu kursów i przystanków zachowaj wariant z późniejszym wyjściem
    // lub wcześniejszym przyjazdem / krótszym marszem.
    if (
      journey.departAtMs > existing.departAtMs ||
      (journey.departAtMs === existing.departAtMs && journey.arriveAtMs < existing.arriveAtMs) ||
      (journey.departAtMs === existing.departAtMs &&
        journey.arriveAtMs === existing.arriveAtMs &&
        journey.walkM < existing.walkM)
    ) {
      byKey.set(key, journey);
    }
  }

  const unique = Array.from(byKey.values());
  const nonDominated: PlannerJourney[] = [];

  for (let i = 0; i < unique.length; i += 1) {
    const candidate = unique[i]!;
    let dominated = false;
    for (let j = 0; j < unique.length; j += 1) {
      if (i === j) {
        continue;
      }
      if (isJourneyDominatedBy(candidate, unique[j]!)) {
        dominated = true;
        break;
      }
    }
    if (!dominated) {
      nonDominated.push(candidate);
    }
  }

  nonDominated.sort((a, b) => {
    if (a.departAtMs !== b.departAtMs) {
      return a.departAtMs - b.departAtMs;
    }
    if (a.arriveAtMs !== b.arriveAtMs) {
      return a.arriveAtMs - b.arriveAtMs;
    }
    if (a.transfers !== b.transfers) {
      return a.transfers - b.transfers;
    }
    if (a.walkM !== b.walkM) {
      return a.walkM - b.walkM;
    }
    return buildJourneyDuplicateKey(a) < buildJourneyDuplicateKey(b) ? -1 : 1;
  });

  return nonDominated;
}

/**
 * Zbiera połączenia z kolejnych odjazdów przez wielokrotne wywołanie `planRoutes`
 * tuż po najwcześniejszym odjeździe z poprzedniej partii, z limitem iteracji.
 */
export function collectTransitJourneys(
  graph: PlannerGraph,
  from: PlannerEndpoint,
  to: PlannerEndpoint,
  requestedDepartAtMs: number,
  overlay?: PlannerOverlay,
): PlannerJourney[] {
  if (graph.stopCount === 0 || graph.patternCount === 0) {
    return [];
  }

  const collected: PlannerJourney[] = [];
  let cursorMs = requestedDepartAtMs;

  for (let iter = 0; iter < MAX_SEARCH_ITERATIONS; iter += 1) {
    const batch = planRoutes(graph, { from, to, departAtMs: cursorMs }, overlay);
    if (batch.length === 0) {
      break;
    }

    let minBatchDepartMs = Number.POSITIVE_INFINITY;
    for (const journey of batch) {
      collected.push(journey);
      if (journey.departAtMs < minBatchDepartMs) {
        minBatchDepartMs = journey.departAtMs;
      }
    }

    const filteredSoFar = filterAndSortTransitJourneys(collected);
    let settledCount = 0;
    for (const journey of filteredSoFar) {
      if (journey.departAtMs <= minBatchDepartMs) {
        settledCount += 1;
      } else {
        break;
      }
    }
    if (settledCount >= MAX_JOURNEYS) {
      break;
    }

    const nextCursorMs = Math.max(cursorMs, minBatchDepartMs) + 1000;
    if (nextCursorMs <= cursorMs) {
      break;
    }
    cursorMs = nextCursorMs;
  }

  return filterAndSortTransitJourneys(collected);
}

function pointsEqual(a: LatLon, b: LatLon): boolean {
  return Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lon - b.lon) < 1e-7;
}

function buildFallbackStopsPath(stops: readonly { lat: number; lon: number }[]): LatLon[] {
  const path: LatLon[] = [];
  for (const stop of stops) {
    const pt: LatLon = { lat: stop.lat, lon: stop.lon };
    const last = path[path.length - 1];
    if (!last || !pointsEqual(last, pt)) {
      path.push(pt);
    }
  }
  return path;
}

/**
 * Wycina odcinek kształtu (`shape`) odpowiadający przejazdowi przez sekwencję przystanków `stops`.
 * Rzutuje przystanki na segmenty polilinii w kolejności jazdy (DP z wymuszoną monotonicznością),
 * obsługując pętle oraz kursy przechodzące dwukrotnie przez to samo miejsce.
 * Przy braku dopasowania lub nienaturalnych skokach wraca do linii przez przystanki.
 */
export function sliceShapeForStops(
  shape: readonly LatLon[],
  stops: readonly { lat: number; lon: number }[],
): LatLon[] {
  if (stops.length === 0) {
    return [];
  }
  if (stops.length === 1) {
    return [{ lat: stops[0]!.lat, lon: stops[0]!.lon }];
  }
  if (shape.length < 2) {
    return buildFallbackStopsPath(stops);
  }

  const refLat = stops[0]!.lat;
  const refLon = stops[0]!.lon;
  const ky = 110_574;
  const kx = 111_320 * Math.cos((refLat * Math.PI) / 180);

  const m = shape.length;
  const sx = new Float64Array(m);
  const sy = new Float64Array(m);
  const cumDist = new Float64Array(m);

  for (let j = 0; j < m; j += 1) {
    const pt = shape[j]!;
    sx[j] = (pt.lon - refLon) * kx;
    sy[j] = (pt.lat - refLat) * ky;
    if (j > 0) {
      const dx = sx[j]! - sx[j - 1]!;
      const dy = sy[j]! - sy[j - 1]!;
      cumDist[j] = cumDist[j - 1]! + Math.hypot(dx, dy);
    }
  }

  const n = stops.length;
  const stopX = new Float64Array(n);
  const stopY = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    stopX[i] = (stops[i]!.lon - refLon) * kx;
    stopY[i] = (stops[i]!.lat - refLat) * ky;
  }

  // Dla każdego przystanku zbierz lokalne minima odległości do polilinii w zasięgu MAX_SHAPE_SNAP_DIST_M
  const allCandidates: ShapeProjection[][] = new Array(n);

  for (let i = 0; i < n; i += 1) {
    const px = stopX[i]!;
    const py = stopY[i]!;
    const candidates: ShapeProjection[] = [];
    let bestInRun: ShapeProjection | null = null;

    for (let j = 0; j < m - 1; j += 1) {
      const ax = sx[j]!;
      const ay = sy[j]!;
      const bx = sx[j + 1]!;
      const by = sy[j + 1]!;
      const abx = bx - ax;
      const aby = by - ay;
      const abLenSq = abx * abx + aby * aby;

      let t = 0;
      if (abLenSq > 1e-12) {
        t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }

      const projX = ax + t * abx;
      const projY = ay + t * aby;
      const dist = Math.hypot(px - projX, py - projY);

      if (dist <= MAX_SHAPE_SNAP_DIST_M) {
        const segLen = cumDist[j + 1]! - cumDist[j]!;
        const alongDistM = cumDist[j]! + t * segLen;
        const ptA = shape[j]!;
        const ptB = shape[j + 1]!;
        const proj: ShapeProjection = {
          segIdx: j,
          t,
          alongDistM,
          distToShapeM: dist,
          lat: ptA.lat + t * (ptB.lat - ptA.lat),
          lon: ptA.lon + t * (ptB.lon - ptA.lon),
        };
        if (!bestInRun || proj.distToShapeM < bestInRun.distToShapeM) {
          bestInRun = proj;
        }
      } else if (bestInRun) {
        candidates.push(bestInRun);
        bestInRun = null;
      }
    }

    if (bestInRun) {
      candidates.push(bestInRun);
    }

    if (candidates.length === 0) {
      return buildFallbackStopsPath(stops);
    }

    allCandidates[i] = candidates;
  }

  // Programowanie dynamiczne: wybierz monotoniczny ciąg rzutów przystanków na polilinię
  const dpCost: number[][] = new Array(n);
  const dpPrev: number[][] = new Array(n);

  dpCost[0] = allCandidates[0]!.map((c) => c.distToShapeM);
  dpPrev[0] = allCandidates[0]!.map(() => -1);

  for (let i = 1; i < n; i += 1) {
    const prevCands = allCandidates[i - 1]!;
    const curCands = allCandidates[i]!;
    const prevCosts = dpCost[i - 1]!;
    const curCosts = new Array<number>(curCands.length).fill(Number.POSITIVE_INFINITY);
    const curPrevs = new Array<number>(curCands.length).fill(-1);

    const straightBetweenStops = Math.hypot(stopX[i]! - stopX[i - 1]!, stopY[i]! - stopY[i - 1]!);
    const expectedMaxAlong = Math.max(straightBetweenStops * 2.5, 250);

    for (let ci = 0; ci < curCands.length; ci += 1) {
      const cur = curCands[ci]!;
      for (let pi = 0; pi < prevCands.length; pi += 1) {
        const baseCost = prevCosts[pi]!;
        if (!Number.isFinite(baseCost)) {
          continue;
        }
        const prev = prevCands[pi]!;
        const deltaAlong = cur.alongDistM - prev.alongDistM;
        if (deltaAlong < -SHAPE_BACKWARD_TOLERANCE_M) {
          continue;
        }
        const detourPenalty =
          deltaAlong > expectedMaxAlong ? (deltaAlong - expectedMaxAlong) * 0.1 : 0;
        const backwardPenalty = deltaAlong < 0 ? -deltaAlong * 2 : 0;
        const totalCost = baseCost + cur.distToShapeM + detourPenalty + backwardPenalty;
        if (totalCost < curCosts[ci]!) {
          curCosts[ci] = totalCost;
          curPrevs[ci] = pi;
        }
      }
    }

    dpCost[i] = curCosts;
    dpPrev[i] = curPrevs;
  }

  const lastCosts = dpCost[n - 1]!;
  let bestLastIdx = -1;
  let bestTotalCost = Number.POSITIVE_INFINITY;
  for (let ci = 0; ci < lastCosts.length; ci += 1) {
    if (lastCosts[ci]! < bestTotalCost) {
      bestTotalCost = lastCosts[ci]!;
      bestLastIdx = ci;
    }
  }

  if (bestLastIdx === -1 || !Number.isFinite(bestTotalCost)) {
    return buildFallbackStopsPath(stops);
  }

  const chosen: ShapeProjection[] = new Array(n);
  let idx = bestLastIdx;
  for (let i = n - 1; i >= 0; i -= 1) {
    chosen[i] = allCandidates[i]![idx]!;
    idx = dpPrev[i]![idx]!;
  }

  const startProj = chosen[0]!;
  const endProj = chosen[n - 1]!;
  if (endProj.alongDistM < startProj.alongDistM) {
    return buildFallbackStopsPath(stops);
  }

  // Zbuduj wyciętą ścieżkę zaczynającą i kończącą się dokładnie na przystankach wsiadania/wysiadania
  const rawPath: LatLon[] = [{ lat: stops[0]!.lat, lon: stops[0]!.lon }];

  if (startProj.distToShapeM > 1) {
    rawPath.push({ lat: startProj.lat, lon: startProj.lon });
  }

  for (let j = startProj.segIdx + 1; j <= endProj.segIdx; j += 1) {
    rawPath.push(shape[j]!);
  }

  if (endProj.distToShapeM > 1) {
    rawPath.push({ lat: endProj.lat, lon: endProj.lon });
  }

  rawPath.push({ lat: stops[n - 1]!.lat, lon: stops[n - 1]!.lon });

  // Usuń powtarzające się sąsiednie punkty i zweryfikuj brak długich skoków
  const cleaned: LatLon[] = [];
  for (const pt of rawPath) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || !pointsEqual(prev, pt)) {
      cleaned.push(pt);
    }
  }

  if (cleaned.length < 2) {
    return buildFallbackStopsPath(stops);
  }

  for (let i = 1; i < cleaned.length; i += 1) {
    if (haversine(cleaned[i - 1]!, cleaned[i]!) > MAX_SHAPE_SEGMENT_JUMP_M) {
      return buildFallbackStopsPath(stops);
    }
  }

  return cleaned;
}

function loadGroupStopCoords(db: Database.Database, groupId: string): LatLon[] {
  const rows = db
    .prepare('SELECT stop_lat, stop_lon FROM gtfs_stops WHERE group_id = ?')
    .all(groupId) as StopCoordRow[];
  return rows.map((row) => ({ lat: row.stop_lat, lon: row.stop_lon }));
}

function getPlaceCoords(db: Database.Database, place: ResolvedPlace): LatLon[] {
  if (place.input.type === 'point') {
    return [{ lat: place.input.lat, lon: place.input.lon }];
  }
  const coords = loadGroupStopCoords(db, place.input.stopGroupId);
  if (coords.length > 0) {
    return coords;
  }
  const group = getStopGroupById(db, place.input.stopGroupId);
  return group ? [{ lat: group.lat, lon: group.lon }] : [];
}

/**
 * Wyznacza najbliższą parę współrzędnych między początkiem a końcem
 * (dla grup przystanków: najbliższa para słupków).
 */
function findClosestEndpointPair(
  db: Database.Database,
  from: ResolvedPlace,
  to: ResolvedPlace,
): { fromCoord: LatLon; toCoord: LatLon; straightDistanceM: number } | null {
  const fromCoords = getPlaceCoords(db, from);
  const toCoords = getPlaceCoords(db, to);
  if (fromCoords.length === 0 || toCoords.length === 0) {
    return null;
  }

  let bestFrom = fromCoords[0]!;
  let bestTo = toCoords[0]!;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const fc of fromCoords) {
    for (const tc of toCoords) {
      const dist = haversine(fc, tc);
      if (dist < bestDist) {
        bestDist = dist;
        bestFrom = fc;
        bestTo = tc;
      }
    }
  }

  return {
    fromCoord: bestFrom,
    toCoord: bestTo,
    straightDistanceM: bestDist,
  };
}

function makeJourneyId(parts: readonly string[]): string {
  const digest = createHash('sha256').update(parts.join(';')).digest('hex').slice(0, 16);
  return `j_${digest}`;
}

function buildWalkOnlyJourney(
  fromName: string,
  toName: string,
  fromCoord: LatLon,
  toCoord: LatLon,
  straightDistanceM: number,
  departAtMs: number,
): Journey {
  const metrics = computeWalkMetrics(straightDistanceM);
  const arriveAtMs = departAtMs + metrics.durationS * 1000;
  const departAt = formatWarsawIso(departAtMs);
  const arriveAt = formatWarsawIso(arriveAtMs);

  const leg: WalkLeg = {
    kind: 'walk',
    from: fromName,
    to: toName,
    departAt,
    arriveAt,
    distanceM: metrics.distanceM,
    path: [
      { lat: fromCoord.lat, lon: fromCoord.lon },
      { lat: toCoord.lat, lon: toCoord.lon },
    ],
  };

  const id = makeJourneyId([
    `W|${fromName}|${toName}|${fromCoord.lat.toFixed(6)},${fromCoord.lon.toFixed(6)}|${toCoord.lat.toFixed(6)},${toCoord.lon.toFixed(6)}|${departAtMs}|${arriveAtMs}`,
  ]);

  return {
    id,
    departAt,
    arriveAt,
    durationS: metrics.durationS,
    transfers: 0,
    walkM: metrics.distanceM,
    legs: [leg],
    alerts: [],
  };
}

function resolveStopNameFromGraph(graph: PlannerGraph, stopId: string): string {
  const idx = graph.stopIdToIdx.get(stopId);
  if (idx !== undefined) {
    return graph.stopNames[idx]!;
  }
  return stopId;
}

function mapWalkLeg(
  leg: PlannerWalkLeg,
  graph: PlannerGraph,
  fromPlace: ResolvedPlace,
  toPlace: ResolvedPlace,
): WalkLeg {
  const fromName =
    leg.fromStopId !== null ? resolveStopNameFromGraph(graph, leg.fromStopId) : fromPlace.name;
  const toName =
    leg.toStopId !== null ? resolveStopNameFromGraph(graph, leg.toStopId) : toPlace.name;

  return {
    kind: 'walk',
    from: fromName,
    to: toName,
    departAt: formatWarsawIso(leg.departAtMs),
    arriveAt: formatWarsawIso(leg.arriveAtMs),
    distanceM: leg.distanceM,
    path: [
      { lat: leg.fromLat, lon: leg.fromLon },
      { lat: leg.toLat, lon: leg.toLon },
    ],
  };
}

function formatGtfsDateAsIso(yyyymmdd: string): string {
  if (yyyymmdd.length === 8 && /^\d{8}$/.test(yyyymmdd)) {
    return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  }
  return yyyymmdd;
}

function mapRideLeg(leg: PlannerRideLeg, db: Database.Database, cache: PlannerCache): RideLeg {
  const visits: readonly PlannerStopVisit[] = leg.stops;
  const fromName = visits[0]!.stopName;
  const toName = visits[visits.length - 1]!.stopName;

  const shape = leg.shapeId ? cache.getShape(db, leg.shapeId) : [];
  const path = sliceShapeForStops(shape, visits);

  const stops = visits.map((visit, index) => ({
    name: visit.stopName,
    at: formatWarsawIso(index === 0 ? visit.departureAtMs : visit.arrivalAtMs),
    scheduledAt: formatWarsawIso(
      index === 0 ? visit.scheduledDepartureAtMs : visit.scheduledArrivalAtMs,
    ),
  }));

  return {
    kind: 'ride',
    line: leg.line,
    mode: leg.mode,
    headsign: leg.headsign.trim() || toName,
    color: leg.color.trim() || FALLBACK_LINE_COLOR,
    from: fromName,
    to: toName,
    departAt: formatWarsawIso(leg.departAtMs),
    arriveAt: formatWarsawIso(leg.arriveAtMs),
    scheduledDepartAt: formatWarsawIso(leg.scheduledDepartAtMs),
    scheduledArriveAt: formatWarsawIso(leg.scheduledArriveAtMs),
    delayS: leg.delayS,
    realtime: leg.realtime,
    ref: {
      tripId: leg.tripId,
      serviceDate: formatGtfsDateAsIso(leg.serviceDate),
      fromStopSequence: leg.fromStopSequence,
      toStopSequence: leg.toStopSequence,
    },
    stops,
    path,
  };
}

function mapPlannerJourneyToApi(
  journey: PlannerJourney,
  alerts: JourneyAlert[],
  graph: PlannerGraph,
  db: Database.Database,
  cache: PlannerCache,
  fromPlace: ResolvedPlace,
  toPlace: ResolvedPlace,
): Journey {
  // ID połączenia budujemy wyłącznie z kursów i przystanków (bez godzin i opóźnień),
  // dzięki czemu zmiana opóźnienia nie zmienia id połączenia.
  const idParts: string[] = [];
  const legs: Leg[] = journey.legs.map((leg) => {
    if (leg.kind === 'walk') {
      idParts.push(
        `W|${leg.fromStopId ?? ''}|${leg.toStopId ?? ''}|${leg.fromLat.toFixed(6)},${leg.fromLon.toFixed(6)}|${leg.toLat.toFixed(6)},${leg.toLon.toFixed(6)}`,
      );
      return mapWalkLeg(leg, graph, fromPlace, toPlace);
    }
    idParts.push(
      `R|${leg.tripId}|${leg.serviceDate}|${leg.fromStopSequence}|${leg.toStopSequence}|${leg.fromStopId}|${leg.toStopId}`,
    );
    return mapRideLeg(leg, db, cache);
  });

  return {
    id: makeJourneyId(idParts),
    departAt: formatWarsawIso(journey.departAtMs),
    arriveAt: formatWarsawIso(journey.arriveAtMs),
    durationS: journey.durationS,
    transfers: journey.transfers,
    walkM: journey.walkM,
    legs,
    alerts,
  };
}

function resolvePlace(
  db: Database.Database,
  input: PlaceInput,
  roleLabel: 'początkowego' | 'docelowego',
): ResolvedPlace {
  if (input.type === 'point') {
    return {
      input,
      endpoint: { type: 'point', lat: input.lat, lon: input.lon },
      name: input.label,
    };
  }

  const group = getStopGroupById(db, input.stopGroupId);
  if (!group) {
    throw new AppError('NOT_FOUND', `Nie znaleziono przystanku ${roleLabel}.`);
  }

  return {
    input,
    endpoint: { type: 'stopGroup', stopGroupId: group.id },
    name: group.name,
  };
}

function isSamePlace(from: ResolvedPlace, to: ResolvedPlace): boolean {
  if (from.input.type === 'stop' && to.input.type === 'stop') {
    return from.input.stopGroupId === to.input.stopGroupId;
  }
  if (from.input.type === 'point' && to.input.type === 'point') {
    return pointsEqual(from.input, to.input);
  }
  return false;
}

/**
 * Wykonuje planowanie połączeń dla zwalidowanego żądania `POST /v1/plan`.
 */
export async function executePlan(
  db: Database.Database,
  cache: PlannerCache,
  body: PlanBody,
  nowMs: number,
  rtSnapshot: RtSnapshot = EMPTY_RT_SNAPSHOT,
): Promise<PlanResponse> {
  const fromPlace = resolvePlace(db, body.from, 'początkowego');
  const toPlace = resolvePlace(db, body.to, 'docelowego');

  const departAtMs = body.departAt !== undefined ? Date.parse(body.departAt) : nowMs;
  if (!Number.isFinite(departAtMs)) {
    throw new AppError('VALIDATION', 'Nieprawidłowa data odjazdu.');
  }

  const closestPair = findClosestEndpointPair(db, fromPlace, toPlace);

  // Ten sam początek i koniec (ta sama grupa przystanków lub ten sam punkt):
  // zwracamy pojedynczy wariant pieszy o dystansie 0 m i czasie 0 s.
  if (isSamePlace(fromPlace, toPlace) && closestPair) {
    return {
      journeys: [
        buildWalkOnlyJourney(
          fromPlace.name,
          toPlace.name,
          closestPair.fromCoord,
          closestPair.toCoord,
          0,
          departAtMs,
        ),
      ],
    };
  }

  const walkOnlyJourney =
    closestPair && closestPair.straightDistanceM < MAX_WALK_ONLY_STRAIGHT_M
      ? buildWalkOnlyJourney(
          fromPlace.name,
          toPlace.name,
          closestPair.fromCoord,
          closestPair.toCoord,
          closestPair.straightDistanceM,
          departAtMs,
        )
      : null;

  const serviceDate = toWarsawGtfsDate(departAtMs);
  const graph = await cache.getGraph(db, serviceDate);
  const overlay = cache.getOverlay(graph, rtSnapshot, nowMs);

  // Jedna lista aktywnych utrudnień (`breakdown` / `delay_detour`, nigdy `ticket_control`) i jedno `nowMs` na żądanie.
  const disruptions = listActivePlannerDisruptions(db, nowMs);
  const maxTransit = walkOnlyJourney ? MAX_JOURNEYS - 1 : MAX_JOURNEYS;

  const { overlay: avoidanceOverlay, hasBlockedTrips } = buildDisruptionAvoidanceOverlay(
    graph,
    overlay,
    disruptions,
    nowMs,
  );

  let cleanSelected: Array<{ journey: PlannerJourney; alerts: JourneyAlert[] }>;
  let affectedSelected: Array<{ journey: PlannerJourney; alerts: JourneyAlert[] }> = [];

  if (!hasBlockedTrips) {
    const transitRaw = collectTransitJourneys(
      graph,
      fromPlace.endpoint,
      toPlace.endpoint,
      departAtMs,
      overlay,
    );
    cleanSelected = transitRaw.slice(0, maxTransit).map((journey) => ({
      journey,
      alerts: computeJourneyAlertsForPlannerJourney(journey, graph, overlay, disruptions, nowMs),
    }));
  } else {
    // Wyznaczamy równolegle czyste objazdy (bez potwierdzonych utrudnień) oraz pełne wyniki bazowe,
    // aby potwierdzona awaria przesuwała dotknięte połączenie za czyste, ale go nie ukrywała (sekcja 5).
    const cleanTransit = collectTransitJourneys(
      graph,
      fromPlace.endpoint,
      toPlace.endpoint,
      departAtMs,
      avoidanceOverlay,
    );
    const normalTransit = collectTransitJourneys(
      graph,
      fromPlace.endpoint,
      toPlace.endpoint,
      departAtMs,
      overlay,
    );

    const cleanPool: PlannerJourney[] = [...cleanTransit];
    const affectedPool: PlannerJourney[] = [];

    for (let i = 0; i < normalTransit.length; i += 1) {
      const j = normalTransit[i]!;
      const jAlerts = computeJourneyAlertsForPlannerJourney(j, graph, overlay, disruptions, nowMs);
      if (hasConfirmedLineDisruption(jAlerts)) {
        // Bierzemy dotknięte połączenia z bazowej czołówki (`maxTransit`), żeby nie wypychać czystej piątki
        // odległym dotkniętym kursem, który bez awarii i tak nie mieściłby się w wynikach.
        if (i < maxTransit) {
          affectedPool.push(j);
        }
      } else {
        cleanPool.push(j);
      }
    }

    const finalClean = filterAndSortTransitJourneys(cleanPool);
    const finalAffected = filterAndSortTransitJourneys(affectedPool).filter(
      (candidate) => !finalClean.some((clean) => isJourneyDominatedBy(candidate, clean)),
    );

    // Gdy istnieje co najmniej jedno niezdominowane dotknięte połączenie, rezerwujemy dla niego
    // co najmniej 1 miejsce na końcu limitu `maxTransit` (np. 4 czyste + 1 dotknięte; przy wariancie
    // pieszym `maxTransit = 4`: 3 czyste + 1 piesze + 1 dotknięte = 5).
    const reservedForAffected = finalAffected.length > 0 && maxTransit > 0 ? 1 : 0;
    const cleanLimit = Math.min(finalClean.length, maxTransit - reservedForAffected);
    cleanSelected = finalClean.slice(0, cleanLimit).map((journey) => ({
      journey,
      alerts: computeJourneyAlertsForPlannerJourney(journey, graph, overlay, disruptions, nowMs),
    }));

    const remaining = maxTransit - cleanSelected.length;
    if (remaining > 0) {
      affectedSelected = finalAffected.slice(0, remaining).map((journey) => ({
        journey,
        alerts: computeJourneyAlertsForPlannerJourney(journey, graph, overlay, disruptions, nowMs),
      }));
    }
  }

  const compareApiJourneys = (a: Journey, b: Journey): number => {
    const aDep = Date.parse(a.departAt);
    const bDep = Date.parse(b.departAt);
    if (aDep !== bDep) return aDep - bDep;
    const aArr = Date.parse(a.arriveAt);
    const bArr = Date.parse(b.arriveAt);
    if (aArr !== bArr) return aArr - bArr;
    if (a.transfers !== b.transfers) return a.transfers - b.transfers;
    if (a.walkM !== b.walkM) return a.walkM - b.walkM;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };

  const cleanApiJourneys: Journey[] = cleanSelected.map(({ journey, alerts }) =>
    mapPlannerJourneyToApi(journey, alerts, graph, db, cache, fromPlace, toPlace),
  );
  const affectedApiJourneys: Journey[] = affectedSelected.map(({ journey, alerts }) =>
    mapPlannerJourneyToApi(journey, alerts, graph, db, cache, fromPlace, toPlace),
  );

  if (walkOnlyJourney) {
    cleanApiJourneys.push(walkOnlyJourney);
    cleanApiJourneys.sort(compareApiJourneys);
  }

  return { journeys: [...cleanApiJourneys, ...affectedApiJourneys] };
}

interface AppPlannerRuntime {
  cache: PlannerCache;
  rtProvider: RtDelayProvider;
}

const appPlannerRuntimes = new WeakMap<FastifyInstance, AppPlannerRuntime>();

export interface RegisterPlannerRoutesOptions {
  cache?: PlannerCache;
  getDelay?: GetTripStopDelay;
  rtProvider?: RtDelayProvider;
}

/**
 * Rejestruje trasy `POST /v1/plan` oraz `POST /v1/plan/refresh` (publiczne, bez wymagania tokenu).
 */
export function registerPlannerRoutes(
  app: FastifyInstance,
  options?: RegisterPlannerRoutesOptions,
): void {
  const cache = options?.cache ?? new PlannerCache();
  const rtProvider: RtDelayProvider =
    options?.rtProvider ??
    (options?.getDelay ? createRtProviderFromGetDelay(options.getDelay) : OFF_RT_PROVIDER);

  appPlannerRuntimes.set(app, { cache, rtProvider });

  if (rtProvider.subscribe) {
    const unsubscribe = rtProvider.subscribe(() => {
      cache.refreshCachedOverlays(rtProvider.getSnapshot(), app.clock.now());
    });
    app.addHook('onClose', async () => {
      unsubscribe();
    });
  }

  app.post('/v1/plan', async (request): Promise<PlanResponse> => {
    const body = parseOrThrow(PlanBodySchema, request.body);
    const nowMs = app.clock.now();
    const rtSnapshot = rtProvider.getSnapshot();
    return executePlan(app.db, cache, body, nowMs, rtSnapshot);
  });

  app.post('/v1/plan/refresh', async (request): Promise<PlanRefreshResponse> => {
    const body = parseOrThrow(PlanRefreshBodySchema, request.body);
    const nowMs = app.clock.now();
    const rtSnapshot = rtProvider.getSnapshot();
    return executePlanRefresh(app.db, body, nowMs, rtSnapshot);
  });
}

/**
 * Rozgrzewa cache grafu planera i nakładki RT dla bieżącego dnia rozkładowego z `app.clock.now()`,
 * aby już pierwsze żądanie HTTP po starcie serwera było natychmiastowe.
 */
export async function warmupPlanner(app: FastifyInstance): Promise<void> {
  const runtime = appPlannerRuntimes.get(app);
  if (!runtime) {
    return;
  }
  const nowMs = app.clock.now();
  const serviceDate = toWarsawGtfsDate(nowMs);
  const graph = await runtime.cache.getGraph(app.db, serviceDate);
  runtime.cache.getOverlay(graph, runtime.rtProvider.getSnapshot(), nowMs);
}
