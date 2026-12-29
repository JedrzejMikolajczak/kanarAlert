import type Database from 'better-sqlite3';
import {
  getActiveServiceIds,
  serviceDayOriginUtcMs,
  toWarsawGtfsDate,
} from '../gtfs/importHelpers';
import { buildPlannerGraph } from './graph';
import {
  DEFAULT_NEXT_DAY_WINDOW_S,
  type PlannerGraph,
  type RawPlannerNetwork,
  type RawPlannerRoute,
  type RawPlannerStop,
  type RawPlannerStopTime,
  type RawPlannerTrip,
} from './types';

export interface LoadPlannerNetworkOptions {
  /**
   * Okno (w sekundach od północy dnia D+1), dla którego doładowujemy wczesne kursy
   * z następnego dnia rozkładowego (domyślnie 6 h = 21 600 s), aby zapytania np. o 23:50
   * mogły złapać kursy startujące po północy kolejnego dnia.
   */
  nextDayWindowS?: number;
}

function shiftGtfsDate(yyyymmdd: string, deltaDays: number): string {
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

interface DbStopRow {
  stop_id: string;
  stop_name: string;
  group_id: string;
  stop_lat: number;
  stop_lon: number;
}

interface DbRouteRow {
  route_id: string;
  route_short_name: string;
  route_type: number;
  route_color: string;
}

interface DbTripStopTimeRow {
  trip_id: string;
  route_id: string;
  trip_headsign: string;
  shape_id: string | null;
  stop_sequence: number;
  stop_id: string;
  arrival_time_s: number;
  departure_time_s: number;
  pickup_type: number;
  drop_off_type: number;
}

function loadTripsForServiceDay(
  db: Database.Database,
  serviceDate: string,
  timeOffsetS: number,
  mode: 'all' | 'after_midnight' | 'early_morning',
  windowS: number,
  outTrips: RawPlannerTrip[],
): void {
  const serviceIds = getActiveServiceIds(db, serviceDate);
  if (serviceIds.length === 0) {
    return;
  }

  const placeholders = serviceIds.map(() => '?').join(', ');
  let sql: string;
  let params: Array<string | number>;

  if (mode === 'all') {
    sql = `
      SELECT
        t.trip_id,
        t.route_id,
        t.trip_headsign,
        t.shape_id,
        st.stop_sequence,
        st.stop_id,
        st.arrival_time_s,
        st.departure_time_s,
        st.pickup_type,
        st.drop_off_type
      FROM gtfs_trips t
      JOIN gtfs_stop_times st ON st.trip_id = t.trip_id
      WHERE t.service_id IN (${placeholders})
      ORDER BY t.trip_id, st.stop_sequence
    `;
    params = [...serviceIds];
  } else if (mode === 'after_midnight') {
    // Kursy z dnia poprzedniego, które mają choć jeden przystanek po północy dnia bieżącego
    // lub w ostatniej godzinie dnia poprzedniego (mogą przekroczyć północ przez opóźnienie RT).
    const PREV_DAY_DELAY_LOOKBACK_S = 3600;
    const minRawTimeS = Math.max(0, -timeOffsetS - PREV_DAY_DELAY_LOOKBACK_S);
    sql = `
      SELECT
        t.trip_id,
        t.route_id,
        t.trip_headsign,
        t.shape_id,
        st.stop_sequence,
        st.stop_id,
        st.arrival_time_s,
        st.departure_time_s,
        st.pickup_type,
        st.drop_off_type
      FROM gtfs_trips t
      JOIN gtfs_stop_times st ON st.trip_id = t.trip_id
      WHERE t.service_id IN (${placeholders})
        AND EXISTS (
          SELECT 1
          FROM gtfs_stop_times st2
          WHERE st2.trip_id = t.trip_id
            AND (st2.arrival_time_s >= ? OR st2.departure_time_s >= ?)
        )
      ORDER BY t.trip_id, st.stop_sequence
    `;
    params = [...serviceIds, minRawTimeS, minRawTimeS];
  } else {
    // Wczesne kursy z dnia następnego, które zaczynają się przed `windowS` (np. przed 06:00).
    sql = `
      SELECT
        t.trip_id,
        t.route_id,
        t.trip_headsign,
        t.shape_id,
        st.stop_sequence,
        st.stop_id,
        st.arrival_time_s,
        st.departure_time_s,
        st.pickup_type,
        st.drop_off_type
      FROM gtfs_trips t
      JOIN gtfs_stop_times st ON st.trip_id = t.trip_id
      WHERE t.service_id IN (${placeholders})
        AND EXISTS (
          SELECT 1
          FROM gtfs_stop_times st2
          WHERE st2.trip_id = t.trip_id
            AND st2.departure_time_s < ?
        )
      ORDER BY t.trip_id, st.stop_sequence
    `;
    params = [...serviceIds, windowS];
  }

  const stmt = db.prepare(sql);
  let currentTripId: string | null = null;
  let currentTrip: RawPlannerTrip | null = null;

  for (const row of stmt.iterate(...params) as Iterable<DbTripStopTimeRow>) {
    if (row.trip_id !== currentTripId) {
      currentTripId = row.trip_id;
      currentTrip = {
        tripId: row.trip_id,
        serviceDate,
        routeId: row.route_id,
        headsign: row.trip_headsign,
        shapeId: row.shape_id,
        stopTimes: [],
      };
      outTrips.push(currentTrip);
    }

    const st: RawPlannerStopTime = {
      stopId: row.stop_id,
      stopSequence: row.stop_sequence,
      arrivalTimeS: row.arrival_time_s + timeOffsetS,
      departureTimeS: row.departure_time_s + timeOffsetS,
      pickupType: row.pickup_type,
      dropOffType: row.drop_off_type,
    };
    currentTrip!.stopTimes.push(st);
  }
}

/**
 * Ładuje surowe dane sieci z bazy SQLite dla zadanego dnia rozkładowego (`D`):
 * - kursy z dnia poprzedniego (`D - 1`) przekraczające 24:00,
 * - pełny rozkład dnia bieżącego (`D`),
 * - wczesne kursy dnia następnego (`D + 1`, domyślnie przed 06:00), aby obsłużyć zapytania ok. 23:50.
 */
export function loadPlannerNetworkFromDb(
  db: Database.Database,
  serviceDate: string | number,
  options: LoadPlannerNetworkOptions = {},
): RawPlannerNetwork {
  const nextDayWindowS = options.nextDayWindowS ?? DEFAULT_NEXT_DAY_WINDOW_S;
  const currentDate = toWarsawGtfsDate(serviceDate);
  const prevDate = shiftGtfsDate(currentDate, -1);
  const nextDate = shiftGtfsDate(currentDate, 1);

  const originMs = serviceDayOriginUtcMs(currentDate);
  const prevOriginMs = serviceDayOriginUtcMs(prevDate);
  const nextOriginMs = serviceDayOriginUtcMs(nextDate);

  const prevOffsetS = Math.round((prevOriginMs - originMs) / 1000);
  const nextOffsetS = Math.round((nextOriginMs - originMs) / 1000);

  const stopRows = db
    .prepare('SELECT stop_id, stop_name, group_id, stop_lat, stop_lon FROM gtfs_stops')
    .all() as DbStopRow[];

  const stops: RawPlannerStop[] = stopRows.map((row) => ({
    stopId: row.stop_id,
    stopName: row.stop_name,
    stopGroupId: row.group_id,
    lat: row.stop_lat,
    lon: row.stop_lon,
  }));

  const routeRows = db
    .prepare('SELECT route_id, route_short_name, route_type, route_color FROM gtfs_routes')
    .all() as DbRouteRow[];

  const routes: RawPlannerRoute[] = routeRows.map((row) => ({
    routeId: row.route_id,
    shortName: row.route_short_name,
    mode: row.route_type === 0 ? 'tram' : 'bus',
    color: row.route_color,
  }));

  const trips: RawPlannerTrip[] = [];
  loadTripsForServiceDay(db, prevDate, prevOffsetS, 'after_midnight', 0, trips);
  loadTripsForServiceDay(db, currentDate, 0, 'all', 0, trips);
  if (nextDayWindowS > 0) {
    loadTripsForServiceDay(db, nextDate, nextOffsetS, 'early_morning', nextDayWindowS, trips);
  }

  return {
    serviceDate: currentDate,
    originMs,
    stops,
    routes,
    trips,
  };
}

/**
 * Ładuje sieć z SQLite i buduje skompilowany graf RAPTOR w pamięci.
 */
export function loadPlannerGraphFromDb(
  db: Database.Database,
  serviceDate: string | number,
  options: LoadPlannerNetworkOptions = {},
): PlannerGraph {
  const network = loadPlannerNetworkFromDb(db, serviceDate, options);
  return buildPlannerGraph(network);
}
