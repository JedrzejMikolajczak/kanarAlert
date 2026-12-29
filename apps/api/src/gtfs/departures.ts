import {
  StopDeparturesParamsSchema,
  StopDeparturesQuerySchema,
  type Departure,
  type StopDeparturesResponse,
  type TransportMode,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AppError, parseOrThrow } from '../appErrors';
import { formatWarsawIso } from '../clock';
import {
  computeTripRtSchedule,
  createRtSnapshotFromGetDelay,
  defaultGetTripStopDelay,
  EMPTY_RT_SNAPSHOT,
  type ComputedTripRtSchedule,
  type GetTripStopDelay,
  type RtDelayProvider,
  type RtSnapshot,
} from '../rt';
import { getActiveServiceIds, serviceDayOriginUtcMs, toWarsawGtfsDate } from './importHelpers';
import { routeTypeToMode } from './lines';
import { getStopGroupById } from './stops';

export { defaultGetTripStopDelay, type GetTripStopDelay };

/**
 * Maksymalne przesunięcie wstecz (w sekundach) przy pobieraniu kandydatów,
 * gdy podłączony jest provider opóźnień (może opóźnić kurs, który rozkładowo już odjechał).
 */
const REALTIME_LOOKBACK_SECONDS = 3600;

/**
 * Górna granica sekund od początku dnia rozkładowego, powyżej której
 * kursy z poprzedniego dnia nie mogą już występować (archiwum ZTM sięga 30:32:00 = 109 920 s).
 */
const MAX_PREV_DAY_DEPARTURE_S = 36 * 3600;

const SQLITE_IN_CHUNK_SIZE = 500;

export interface InternalDepartureCandidate {
  tripId: string;
  stopSequence: number;
  line: string;
  mode: TransportMode;
  headsign: string;
  scheduledAtMs: number;
  expectedAtMs: number;
  delayS: number | null;
  realtime: boolean;
}

interface RawDepartureRow {
  trip_id: string;
  stop_sequence: number;
  departure_time_s: number;
  stop_headsign: string | null;
  trip_headsign: string;
  route_short_name: string;
  route_type: number;
}

interface RawTripStopTimeRow {
  trip_id: string;
  stop_sequence: number;
  arrival_time_s: number;
  departure_time_s: number;
}

interface TripScheduleEntry {
  stopSequences: number[];
  schedArrS: number[];
  schedDepS: number[];
  seqToIndex: Map<number, number>;
  rt: ComputedTripRtSchedule;
}

function shiftGtfsDate(yyyymmdd: string, deltaDays: number): string {
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function queryServiceDayPastWindow(
  db: Database.Database,
  groupId: string,
  serviceIds: readonly string[],
  minDepartureS: number,
  maxDepartureExclusiveS: number,
): RawDepartureRow[] {
  if (serviceIds.length === 0 || minDepartureS >= maxDepartureExclusiveS) {
    return [];
  }

  const servicePlaceholders = serviceIds.map(() => '?').join(', ');

  return db
    .prepare(
      `SELECT
         st.trip_id,
         st.stop_sequence,
         st.departure_time_s,
         st.stop_headsign,
         t.trip_headsign,
         r.route_short_name,
         r.route_type
       FROM gtfs_stops s
       JOIN gtfs_stop_times st
         ON st.stop_id = s.stop_id
       JOIN gtfs_trips t
         ON t.trip_id = st.trip_id
       JOIN gtfs_routes r
         ON r.route_id = t.route_id
       WHERE s.group_id = ?
         AND st.departure_time_s >= ?
         AND st.departure_time_s < ?
         AND st.pickup_type != 1
         AND t.service_id IN (${servicePlaceholders})
         AND EXISTS (
           SELECT 1
           FROM gtfs_stop_times st_next
           WHERE st_next.trip_id = st.trip_id
             AND st_next.stop_sequence > st.stop_sequence
         )`,
    )
    .all(groupId, minDepartureS, maxDepartureExclusiveS, ...serviceIds) as RawDepartureRow[];
}

function queryServiceDayDepartures(
  db: Database.Database,
  groupId: string,
  serviceIds: readonly string[],
  minDepartureS: number,
  rowLimit: number,
): RawDepartureRow[] {
  if (serviceIds.length === 0 || rowLimit <= 0) {
    return [];
  }

  const servicePlaceholders = serviceIds.map(() => '?').join(', ');

  return db
    .prepare(
      `SELECT
         st.trip_id,
         st.stop_sequence,
         st.departure_time_s,
         st.stop_headsign,
         t.trip_headsign,
         r.route_short_name,
         r.route_type
       FROM gtfs_stops s
       JOIN gtfs_stop_times st
         ON st.stop_id = s.stop_id
       JOIN gtfs_trips t
         ON t.trip_id = st.trip_id
       JOIN gtfs_routes r
         ON r.route_id = t.route_id
       WHERE s.group_id = ?
         AND st.departure_time_s >= ?
         AND st.pickup_type != 1
         AND t.service_id IN (${servicePlaceholders})
         AND EXISTS (
           SELECT 1
           FROM gtfs_stop_times st_next
           WHERE st_next.trip_id = st.trip_id
             AND st_next.stop_sequence > st.stop_sequence
         )
       ORDER BY st.departure_time_s ASC, st.trip_id ASC, st.stop_sequence ASC
       LIMIT ?`,
    )
    .all(groupId, minDepartureS, ...serviceIds, rowLimit) as RawDepartureRow[];
}

/**
 * Ładuje pełne `stop_times` wskazanych kursów i wyznacza ich monotoniczne godziny RT
 * wspólną regułą `computeTripRtSchedule` (tą samą, której używa planer i `/v1/plan/refresh`).
 */
function loadTripRtSchedules(
  db: Database.Database,
  tripIds: readonly string[],
  originMs: number,
  nowMs: number,
  rtSnapshot: RtSnapshot,
): Map<string, TripScheduleEntry> {
  const result = new Map<string, TripScheduleEntry>();
  if (tripIds.length === 0 || !rtSnapshot.hasData) {
    return result;
  }

  const byTrip = new Map<
    string,
    { stopSequences: number[]; schedArrS: number[]; schedDepS: number[] }
  >();

  for (let start = 0; start < tripIds.length; start += SQLITE_IN_CHUNK_SIZE) {
    const chunk = tripIds.slice(start, start + SQLITE_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT trip_id, stop_sequence, arrival_time_s, departure_time_s
         FROM gtfs_stop_times
         WHERE trip_id IN (${placeholders})
         ORDER BY trip_id ASC, stop_sequence ASC`,
      )
      .all(...chunk) as RawTripStopTimeRow[];

    for (const row of rows) {
      let bucket = byTrip.get(row.trip_id);
      if (!bucket) {
        bucket = { stopSequences: [], schedArrS: [], schedDepS: [] };
        byTrip.set(row.trip_id, bucket);
      }
      bucket.stopSequences.push(row.stop_sequence);
      bucket.schedArrS.push(row.arrival_time_s);
      bucket.schedDepS.push(row.departure_time_s);
    }
  }

  for (const [tripId, data] of byTrip) {
    const rt = computeTripRtSchedule({
      tripId,
      originMs,
      stopSequences: data.stopSequences,
      schedArrS: data.schedArrS,
      schedDepS: data.schedDepS,
      nowMs,
      rtSnapshot,
    });
    const seqToIndex = new Map<number, number>();
    for (let i = 0; i < data.stopSequences.length; i += 1) {
      seqToIndex.set(data.stopSequences[i]!, i);
    }
    result.set(tripId, {
      stopSequences: data.stopSequences,
      schedArrS: data.schedArrS,
      schedDepS: data.schedDepS,
      seqToIndex,
      rt,
    });
  }

  return result;
}

function mapCandidateRow(
  row: RawDepartureRow,
  originMs: number,
  tripSchedules: Map<string, TripScheduleEntry>,
): InternalDepartureCandidate | null {
  const scheduledAtMs = originMs + row.departure_time_s * 1000;
  let expectedAtMs = scheduledAtMs;
  let delayS: number | null = null;
  let realtime = false;

  const schedule = tripSchedules.get(row.trip_id);
  if (schedule && schedule.rt.applicable) {
    if (schedule.rt.canceled) {
      return null;
    }
    const idx = schedule.seqToIndex.get(row.stop_sequence);
    if (idx !== undefined) {
      if (schedule.rt.passed[idx] === 1 || schedule.rt.skipped[idx] === 1) {
        return null;
      }
      const expDepS = schedule.rt.expDepS[idx]!;
      expectedAtMs = originMs + expDepS * 1000;
      realtime = schedule.rt.realtime[idx] === 1;
      delayS = realtime ? expDepS - row.departure_time_s : null;
    }
  }

  const stopHeadsign = row.stop_headsign?.trim() ?? '';
  const tripHeadsign = row.trip_headsign.trim();
  const line = row.route_short_name.trim();
  const headsign =
    stopHeadsign.length > 0 ? stopHeadsign : tripHeadsign.length > 0 ? tripHeadsign : line;

  return {
    tripId: row.trip_id,
    stopSequence: row.stop_sequence,
    line,
    mode: routeTypeToMode(row.route_type),
    headsign,
    scheduledAtMs,
    expectedAtMs,
    delayS,
    realtime,
  };
}

function compareCandidates(a: InternalDepartureCandidate, b: InternalDepartureCandidate): number {
  if (a.expectedAtMs !== b.expectedAtMs) {
    return a.expectedAtMs - b.expectedAtMs;
  }
  if (a.scheduledAtMs !== b.scheduledAtMs) {
    return a.scheduledAtMs - b.scheduledAtMs;
  }
  if (a.tripId !== b.tripId) {
    return a.tripId < b.tripId ? -1 : 1;
  }
  return a.stopSequence - b.stopSequence;
}

export interface GetStopDeparturesOptions {
  groupId: string;
  nowMs: number;
  limit: number;
  getDelay?: GetTripStopDelay;
  rtProvider?: RtDelayProvider;
  rtSnapshot?: RtSnapshot;
  /**
   * Pozwala pobrać kandydatów sprzed `nowMs` (np. dla opóźnionych kursów).
   * Domyślnie 0, gdy brak aktywnych danych RT, oraz 3600 s przy włączonym RT.
   */
  lookbackSeconds?: number;
}

function resolveDeparturesRtSnapshot(options: GetStopDeparturesOptions): RtSnapshot {
  if (options.rtSnapshot) {
    return options.rtSnapshot;
  }
  if (options.rtProvider) {
    return options.rtProvider.getSnapshot();
  }
  if (options.getDelay) {
    return createRtSnapshotFromGetDelay(options.getDelay);
  }
  return EMPTY_RT_SNAPSHOT;
}

/**
 * Wyznacza najbliższe odjazdy dla grupy przystanków od `nowMs`.
 * Uwzględnia kursy z poprzedniego dnia rozkładowego (po 24:00) oraz następnego dnia,
 * gdy w bieżącym dniu brakuje pozycji do `limit` lub czasy nachodzą na północ.
 */
export function getStopDepartures(
  db: Database.Database,
  options: GetStopDeparturesOptions,
): StopDeparturesResponse {
  const stop = getStopGroupById(db, options.groupId);
  if (!stop) {
    throw new AppError('NOT_FOUND');
  }

  const rtSnapshot = resolveDeparturesRtSnapshot(options);
  const lookbackSeconds =
    options.lookbackSeconds ?? (rtSnapshot.hasData ? REALTIME_LOOKBACK_SECONDS : 0);

  const todayDate = toWarsawGtfsDate(options.nowMs);
  const yesterdayDate = shiftGtfsDate(todayDate, -1);
  const tomorrowDate = shiftGtfsDate(todayDate, 1);

  const candidates: InternalDepartureCandidate[] = [];
  // Okno przeszłe [now - lookback, now) pobieramy osobno bez LIMIT, żeby gęsty przystanek nie uciął przyszłych odjazdów.
  // Dla okna przyszłego [now, +∞) z hookiem opóźnień dodajemy zapas na przestawienie kolejności lub odwołania.
  const futureFetchLimit =
    lookbackSeconds > 0 ? Math.max(options.limit * 2, options.limit + 50) : options.limit;

  const collectForServiceDay = (serviceDate: string, skipIfMinExceeds?: number): void => {
    const originMs = serviceDayOriginUtcMs(serviceDate);
    const futureMinS = Math.max(0, Math.ceil((options.nowMs - originMs) / 1000));
    const pastMinS =
      lookbackSeconds > 0
        ? Math.max(0, Math.ceil((options.nowMs - lookbackSeconds * 1000 - originMs) / 1000))
        : futureMinS;

    if (skipIfMinExceeds !== undefined && pastMinS > skipIfMinExceeds) {
      return;
    }

    const serviceIds = getActiveServiceIds(db, serviceDate);
    if (serviceIds.length === 0) {
      return;
    }

    const dayRows: RawDepartureRow[] = [];

    if (lookbackSeconds > 0 && pastMinS < futureMinS) {
      const pastRows = queryServiceDayPastWindow(db, stop.id, serviceIds, pastMinS, futureMinS);
      for (const row of pastRows) {
        dayRows.push(row);
      }
    }

    if (skipIfMinExceeds === undefined || futureMinS <= skipIfMinExceeds) {
      const futureRows = queryServiceDayDepartures(
        db,
        stop.id,
        serviceIds,
        futureMinS,
        futureFetchLimit,
      );
      for (const row of futureRows) {
        dayRows.push(row);
      }
    }

    if (dayRows.length === 0) {
      return;
    }

    const rtTripIds: string[] = [];
    if (rtSnapshot.hasData) {
      const seen = new Set<string>();
      for (const row of dayRows) {
        if (!seen.has(row.trip_id) && rtSnapshot.hasTripUpdate(row.trip_id)) {
          seen.add(row.trip_id);
          rtTripIds.push(row.trip_id);
        }
      }
    }

    const tripSchedules = loadTripRtSchedules(db, rtTripIds, originMs, options.nowMs, rtSnapshot);

    for (const row of dayRows) {
      const candidate = mapCandidateRow(row, originMs, tripSchedules);
      if (candidate && candidate.expectedAtMs >= options.nowMs) {
        candidates.push(candidate);
      }
    }
  };

  // 1. Poprzedni dzień rozkładowy (istotny m.in. po północy dla kursów 24:00–30:32).
  collectForServiceDay(yesterdayDate, MAX_PREV_DAY_DEPARTURE_S);

  // 2. Bieżący dzień rozkładowy.
  collectForServiceDay(todayDate);

  // 3. Następny dzień rozkładowy — gdy brakuje do `limit` lub najpóźniejszy odjazd przekracza północ kolejnego dnia.
  candidates.sort(compareCandidates);
  const tomorrowOriginMs = serviceDayOriginUtcMs(tomorrowDate);
  const needsTomorrow =
    candidates.length < options.limit ||
    (candidates.length > 0 && candidates[options.limit - 1]!.expectedAtMs >= tomorrowOriginMs);

  if (needsTomorrow) {
    collectForServiceDay(tomorrowDate);
    candidates.sort(compareCandidates);
  }

  const departures: Departure[] = candidates.slice(0, options.limit).map((item) => {
    const scheduledAt = formatWarsawIso(item.scheduledAtMs);
    const expectedAt = item.realtime ? formatWarsawIso(item.expectedAtMs) : scheduledAt;
    return {
      line: item.line,
      mode: item.mode,
      headsign: item.headsign,
      scheduledAt,
      expectedAt,
      delayS: item.delayS,
      realtime: item.realtime,
    };
  });

  return {
    stop,
    departures,
  };
}

export interface DeparturesRouteOptions {
  getDelay?: GetTripStopDelay;
  rtProvider?: RtDelayProvider;
}

export function registerDeparturesRoutes(
  app: FastifyInstance,
  options: DeparturesRouteOptions = {},
): void {
  app.get('/v1/stops/:groupId/departures', async (request): Promise<StopDeparturesResponse> => {
    const params = parseOrThrow(StopDeparturesParamsSchema, request.params);
    const query = parseOrThrow(StopDeparturesQuerySchema, request.query);

    return getStopDepartures(app.db, {
      groupId: params.groupId,
      nowMs: app.clock.now(),
      limit: query.limit,
      getDelay: options.getDelay,
      rtProvider: options.rtProvider,
    });
  });
}
