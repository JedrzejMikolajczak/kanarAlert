import type {
  ReportSuggestionsBody,
  ReportSuggestionsResponse,
  StopGroup,
  SuggestedLine,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import type { GetTripStopDelay } from '../gtfs/departures';
import {
  getActiveServiceIds,
  serviceDayOriginUtcMs,
  toWarsawGtfsDate,
} from '../gtfs/importHelpers';
import { compareLineNamesNatural } from '../gtfs/lines';
import { findNearbyStops } from '../gtfs/stops';
import {
  computeTripRtSchedule,
  createRtSnapshotFromGetDelay,
  EMPTY_RT_SNAPSHOT,
  type ComputedTripRtSchedule,
  type RtDelayProvider,
  type RtSnapshot,
} from '../rt';

export const SUGGEST_MAX_RADIUS_M = 300;
export const SUGGEST_PAST_WINDOW_MS = 3 * 60_000;
export const SUGGEST_FUTURE_WINDOW_MS = 10 * 60_000;

/**
 * Przesunięcie wstecz w sekundach przy włączonym providerze opóźnień (T13),
 * aby wyłapać opóźnione kursy, które rozkładowo odjechały wcześniej.
 */
const REALTIME_LOOKBACK_SECONDS = 3600;

/**
 * Zapas do przodu w sekundach przy włączonym providerze opóźnień
 * (na wypadek niewielkiego przyspieszenia kursu).
 */
const REALTIME_LOOKAHEAD_SECONDS = 300;

/**
 * Górna granica sekund od początku dnia rozkładowego dla kursów z dnia poprzedniego.
 */
const MAX_PREV_DAY_DEPARTURE_S = 36 * 3600;
const SQLITE_IN_CHUNK_SIZE = 500;

interface RawSuggestionDepartureRow {
  trip_id: string;
  stop_sequence: number;
  departure_time_s: number;
  stop_headsign: string | null;
  trip_headsign: string;
  route_short_name: string;
}

interface RawTripStopTimeRow {
  trip_id: string;
  stop_sequence: number;
  arrival_time_s: number;
  departure_time_s: number;
}

interface SuggestionTripScheduleEntry {
  seqToIndex: Map<number, number>;
  rt: ComputedTripRtSchedule;
}

interface SuggestionDepartureCandidate {
  tripId: string;
  stopSequence: number;
  line: string;
  headsign: string;
  expectedAtMs: number;
  absDiffMs: number;
  isPast: boolean;
}

const headsignCollator = new Intl.Collator('pl', { sensitivity: 'base' });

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

function queryWindowDepartures(
  db: Database.Database,
  groupId: string,
  serviceIds: readonly string[],
  minDepartureS: number,
  maxDepartureS: number,
): RawSuggestionDepartureRow[] {
  if (serviceIds.length === 0 || minDepartureS > maxDepartureS) {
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
         r.route_short_name
       FROM gtfs_stops s
       JOIN gtfs_stop_times st
         ON st.stop_id = s.stop_id
       JOIN gtfs_trips t
         ON t.trip_id = st.trip_id
       JOIN gtfs_routes r
         ON r.route_id = t.route_id
       WHERE s.group_id = ?
         AND st.departure_time_s >= ?
         AND st.departure_time_s <= ?
         AND st.pickup_type != 1
         AND t.service_id IN (${servicePlaceholders})
         AND EXISTS (
           SELECT 1
           FROM gtfs_stop_times st_next
           WHERE st_next.trip_id = st.trip_id
             AND st_next.stop_sequence > st.stop_sequence
         )`,
    )
    .all(groupId, minDepartureS, maxDepartureS, ...serviceIds) as RawSuggestionDepartureRow[];
}

/**
 * Kolejność kandydatów na podpowiedź linii:
 * 1. Najbliższy odjazd względem `nowMs` (wartość bezwzględna `|expectedAtMs - nowMs|`).
 * 2. Przy remisie odległości czasowej: odjazd bieżący/przyszły przed przeszłym.
 * 3. Przy dalszym remisie: naturalna kolejność nazwy linii, potem kierunek, potem `tripId` i `stopSequence`.
 */
export function compareSuggestionCandidates(
  a: SuggestionDepartureCandidate,
  b: SuggestionDepartureCandidate,
): number {
  if (a.absDiffMs !== b.absDiffMs) {
    return a.absDiffMs - b.absDiffMs;
  }
  if (a.isPast !== b.isPast) {
    return a.isPast ? 1 : -1;
  }
  const lineDiff = compareLineNamesNatural(a.line, b.line);
  if (lineDiff !== 0) {
    return lineDiff;
  }
  const headsignDiff = headsignCollator.compare(a.headsign, b.headsign);
  if (headsignDiff !== 0) {
    return headsignDiff;
  }
  if (a.headsign !== b.headsign) {
    return a.headsign < b.headsign ? -1 : 1;
  }
  if (a.tripId !== b.tripId) {
    return a.tripId < b.tripId ? -1 : 1;
  }
  return a.stopSequence - b.stopSequence;
}

export interface GetReportSuggestionsOptions {
  nowMs: number;
  getDelay?: GetTripStopDelay;
  rtProvider?: RtDelayProvider;
  rtSnapshot?: RtSnapshot;
}

function resolveSuggestionsRtSnapshot(options: GetReportSuggestionsOptions): RtSnapshot {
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

function loadSuggestionTripRtSchedules(
  db: Database.Database,
  tripIds: readonly string[],
  originMs: number,
  nowMs: number,
  rtSnapshot: RtSnapshot,
): Map<string, SuggestionTripScheduleEntry> {
  const result = new Map<string, SuggestionTripScheduleEntry>();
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
    result.set(tripId, { seqToIndex, rt });
  }

  return result;
}

/**
 * Wyznacza podpowiedź najbliższego przystanku (do 300 m) oraz linii z odjazdami
 * w oknie [-3 min, +10 min] od `nowMs`. Współrzędne użytkownika nie są nigdzie zapisywane.
 */
export function getReportSuggestions(
  db: Database.Database,
  input: ReportSuggestionsBody,
  options: GetReportSuggestionsOptions,
): ReportSuggestionsResponse {
  const nearby = findNearbyStops(db, {
    lat: input.lat,
    lon: input.lon,
    radiusM: SUGGEST_MAX_RADIUS_M,
  });

  if (nearby.length === 0) {
    return {
      stop: null,
      lines: [],
      suggestedLine: null,
    };
  }

  const nearest = nearby[0]!;
  const stop: StopGroup = {
    id: nearest.id,
    name: nearest.name,
    lat: nearest.lat,
    lon: nearest.lon,
    lines: nearest.lines,
  };

  const rtSnapshot = resolveSuggestionsRtSnapshot(options);
  const hasRt = rtSnapshot.hasData;
  const extraLookbackMs = hasRt ? REALTIME_LOOKBACK_SECONDS * 1000 : 0;
  const extraLookaheadMs = hasRt ? REALTIME_LOOKAHEAD_SECONDS * 1000 : 0;

  const windowStartMs = options.nowMs - SUGGEST_PAST_WINDOW_MS;
  const windowEndMs = options.nowMs + SUGGEST_FUTURE_WINDOW_MS;

  const todayDate = toWarsawGtfsDate(options.nowMs);
  const yesterdayDate = shiftGtfsDate(todayDate, -1);
  const tomorrowDate = shiftGtfsDate(todayDate, 1);

  const candidates: SuggestionDepartureCandidate[] = [];

  const collectForServiceDay = (serviceDate: string, maxCapS?: number): void => {
    const originMs = serviceDayOriginUtcMs(serviceDate);
    const queryMinS = Math.max(0, Math.floor((windowStartMs - extraLookbackMs - originMs) / 1000));
    const queryMaxS = Math.ceil((windowEndMs + extraLookaheadMs - originMs) / 1000);

    if (queryMaxS < 0) {
      return;
    }

    const cappedMaxS = maxCapS !== undefined ? Math.min(queryMaxS, maxCapS) : queryMaxS;
    if (queryMinS > cappedMaxS) {
      return;
    }

    const serviceIds = getActiveServiceIds(db, serviceDate);
    if (serviceIds.length === 0) {
      return;
    }

    const rows = queryWindowDepartures(db, stop.id, serviceIds, queryMinS, cappedMaxS);
    if (rows.length === 0) {
      return;
    }

    const rtTripIds: string[] = [];
    if (hasRt) {
      const seen = new Set<string>();
      for (const row of rows) {
        if (!seen.has(row.trip_id) && rtSnapshot.hasTripUpdate(row.trip_id)) {
          seen.add(row.trip_id);
          rtTripIds.push(row.trip_id);
        }
      }
    }

    const tripSchedules = loadSuggestionTripRtSchedules(
      db,
      rtTripIds,
      originMs,
      options.nowMs,
      rtSnapshot,
    );

    for (const row of rows) {
      let expectedAtMs = originMs + row.departure_time_s * 1000;
      const schedule = tripSchedules.get(row.trip_id);
      if (schedule && schedule.rt.applicable) {
        if (schedule.rt.canceled) {
          continue;
        }
        const idx = schedule.seqToIndex.get(row.stop_sequence);
        if (idx !== undefined) {
          if (schedule.rt.skipped[idx] === 1) {
            continue;
          }
          expectedAtMs = originMs + schedule.rt.expDepS[idx]! * 1000;
        }
      }

      if (expectedAtMs < windowStartMs || expectedAtMs > windowEndMs) {
        continue;
      }

      const line = row.route_short_name.trim();
      const stopHeadsign = row.stop_headsign?.trim() ?? '';
      const tripHeadsign = row.trip_headsign.trim();
      const headsign =
        stopHeadsign.length > 0 ? stopHeadsign : tripHeadsign.length > 0 ? tripHeadsign : line;

      candidates.push({
        tripId: row.trip_id,
        stopSequence: row.stop_sequence,
        line,
        headsign,
        expectedAtMs,
        absDiffMs: Math.abs(expectedAtMs - options.nowMs),
        isPast: expectedAtMs < options.nowMs,
      });
    }
  };

  // 1. Poprzedni dzień rozkładowy (kursy po północy: 24:00–30:32).
  collectForServiceDay(yesterdayDate, MAX_PREV_DAY_DEPARTURE_S);

  // 2. Bieżący dzień rozkładowy.
  collectForServiceDay(todayDate);

  // 3. Następny dzień rozkładowy (gdy okno +10 min przechodzi przez północ, np. 23:55).
  collectForServiceDay(tomorrowDate);

  candidates.sort(compareSuggestionCandidates);

  const lines: SuggestedLine[] = [];
  const seenPairs = new Set<string>();

  for (const candidate of candidates) {
    const key = `${candidate.line}\u0000${candidate.headsign}`;
    if (seenPairs.has(key)) {
      continue;
    }
    seenPairs.add(key);
    lines.push({
      line: candidate.line,
      headsign: candidate.headsign,
    });
  }

  return {
    stop,
    lines,
    suggestedLine: candidates.length > 0 ? candidates[0]!.line : null,
  };
}
