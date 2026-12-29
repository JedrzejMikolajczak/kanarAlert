import {
  haversine,
  type JourneyAlert,
  type LatLon,
  type PlanRefreshBody,
  type PlanRefreshResponse,
  type RefreshedJourney,
  type RefreshedRide,
  type RideLegStop,
  type RideRef,
} from '@kanaralert/shared';
import type Database from 'better-sqlite3';
import { formatWarsawIso } from '../clock';
import {
  getActiveServiceIds,
  serviceDayOriginUtcMs,
  toWarsawGtfsDate,
} from '../gtfs/importHelpers';
import { listActivePlannerDisruptions } from '../incidents/service';
import { computeTripRtSchedule, type RtSnapshot } from '../rt';
import { matchDisruptionsForTripRide, sortJourneyAlerts } from './disruptions';
import { MAX_TRANSFER_WALK_M, MIN_TRANSFER_TIME_S, computeWalkMetrics } from './types';

interface TripServiceRow {
  service_id: string;
  route_short_name: string;
}

interface TripStopTimeWithStopRow {
  stop_sequence: number;
  stop_id: string;
  group_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  arrival_time_s: number;
  departure_time_s: number;
}

interface ResolvedRefreshedRide {
  apiRide: RefreshedRide;
  line: string;
  originMs: number;
  stopGroupIds: string[];
  expArrS: Int32Array;
  expDepS: Int32Array;
  isPassed: Uint8Array;
  isSkipped: Uint8Array;
  boardPos: number;
  alightPos: number;
  fromStopId: string;
  toStopId: string;
  fromCoord: LatLon;
  toCoord: LatLon;
  departAtMs: number;
  arriveAtMs: number;
  fromStopPassed: boolean;
  canceled: boolean;
}

function resolveRefreshedRide(
  db: Database.Database,
  ref: RideRef,
  nowMs: number,
  rtSnapshot: RtSnapshot,
  activeServicesCache: Map<string, Set<string>>,
  tripRowsCache: Map<
    string,
    { serviceId: string; line: string; stops: TripStopTimeWithStopRow[] } | null
  >,
): ResolvedRefreshedRide | null {
  const serviceDateYmd = toWarsawGtfsDate(ref.serviceDate);

  let activeServices = activeServicesCache.get(serviceDateYmd);
  if (!activeServices) {
    activeServices = new Set(getActiveServiceIds(db, serviceDateYmd));
    activeServicesCache.set(serviceDateYmd, activeServices);
  }
  if (activeServices.size === 0) {
    return null;
  }

  let cachedTrip = tripRowsCache.get(ref.tripId);
  if (cachedTrip === undefined) {
    const tripRow = db
      .prepare(
        `SELECT t.service_id, r.route_short_name
         FROM gtfs_trips t
         JOIN gtfs_routes r ON r.route_id = t.route_id
         WHERE t.trip_id = ?`,
      )
      .get(ref.tripId) as TripServiceRow | undefined;

    if (!tripRow) {
      cachedTrip = null;
    } else {
      const stopRows = db
        .prepare(
          `SELECT
             st.stop_sequence,
             st.stop_id,
             s.group_id,
             s.stop_name,
             s.stop_lat,
             s.stop_lon,
             st.arrival_time_s,
             st.departure_time_s
           FROM gtfs_stop_times st
           JOIN gtfs_stops s ON s.stop_id = st.stop_id
           WHERE st.trip_id = ?
           ORDER BY st.stop_sequence ASC`,
        )
        .all(ref.tripId) as TripStopTimeWithStopRow[];
      cachedTrip = {
        serviceId: tripRow.service_id,
        line: tripRow.route_short_name.trim(),
        stops: stopRows,
      };
    }
    tripRowsCache.set(ref.tripId, cachedTrip);
  }

  if (!cachedTrip || !activeServices.has(cachedTrip.serviceId) || cachedTrip.stops.length < 2) {
    return null;
  }

  const rows = cachedTrip.stops;
  let fromIdx = -1;
  let toIdx = -1;
  for (let i = 0; i < rows.length; i += 1) {
    const seq = rows[i]!.stop_sequence;
    if (seq === ref.fromStopSequence) {
      fromIdx = i;
    }
    if (seq === ref.toStopSequence) {
      toIdx = i;
    }
  }

  if (fromIdx === -1 || toIdx === -1 || fromIdx >= toIdx) {
    return null;
  }

  const sCount = rows.length;
  const stopSequences = new Int32Array(sCount);
  const schedArrS = new Int32Array(sCount);
  const schedDepS = new Int32Array(sCount);

  for (let i = 0; i < sCount; i += 1) {
    const r = rows[i]!;
    stopSequences[i] = r.stop_sequence;
    schedArrS[i] = r.arrival_time_s;
    schedDepS[i] = r.departure_time_s;
  }

  const originMs = serviceDayOriginUtcMs(serviceDateYmd);
  const rt = computeTripRtSchedule({
    tripId: ref.tripId,
    originMs,
    stopSequences,
    schedArrS,
    schedDepS,
    nowMs,
    rtSnapshot,
  });

  const canceled =
    rt.applicable && (rt.canceled || rt.skipped[fromIdx] === 1 || rt.skipped[toIdx] === 1);

  const stops: RideLegStop[] = [];
  let anyRealtime = canceled;

  for (let i = fromIdx; i <= toIdx; i += 1) {
    if (!canceled && rt.skipped[i] === 1) {
      continue;
    }
    const r = rows[i]!;
    const schedS = i === fromIdx ? schedDepS[i]! : schedArrS[i]!;
    const expS = canceled ? schedS : i === fromIdx ? rt.expDepS[i]! : rt.expArrS[i]!;
    if (!canceled && rt.realtime[i] === 1) {
      anyRealtime = true;
    }
    stops.push({
      name: r.stop_name,
      at: formatWarsawIso(originMs + expS * 1000),
      scheduledAt: formatWarsawIso(originMs + schedS * 1000),
    });
  }

  const scheduledDepartAtMs = originMs + schedDepS[fromIdx]! * 1000;
  const scheduledArriveAtMs = originMs + schedArrS[toIdx]! * 1000;
  const departAtMs = canceled ? scheduledDepartAtMs : originMs + rt.expDepS[fromIdx]! * 1000;
  const arriveAtMs = canceled ? scheduledArriveAtMs : originMs + rt.expArrS[toIdx]! * 1000;

  const boardRt = !canceled && rt.realtime[fromIdx] === 1;
  const alightRt = !canceled && rt.realtime[toIdx] === 1;

  let delayS: number | null = null;
  if (!canceled) {
    if (boardRt) {
      delayS = rt.expDepS[fromIdx]! - schedDepS[fromIdx]!;
    } else if (alightRt) {
      delayS = rt.expArrS[toIdx]! - schedArrS[toIdx]!;
    } else if (anyRealtime) {
      delayS = rt.expDepS[fromIdx]! - schedDepS[fromIdx]!;
    }
  }

  const fromRow = rows[fromIdx]!;
  const toRow = rows[toIdx]!;
  const stopGroupIds = rows.map((r) => r.group_id);

  return {
    apiRide: {
      ref,
      departAt: formatWarsawIso(departAtMs),
      arriveAt: formatWarsawIso(arriveAtMs),
      scheduledDepartAt: formatWarsawIso(scheduledDepartAtMs),
      scheduledArriveAt: formatWarsawIso(scheduledArriveAtMs),
      delayS,
      realtime: anyRealtime,
      canceled,
      stops,
    },
    line: cachedTrip.line,
    originMs,
    stopGroupIds,
    expArrS: canceled ? schedArrS : rt.expArrS,
    expDepS: canceled ? schedDepS : rt.expDepS,
    isPassed: rt.passed,
    isSkipped: rt.skipped,
    boardPos: fromIdx,
    alightPos: toIdx,
    fromStopId: fromRow.stop_id,
    toStopId: toRow.stop_id,
    fromCoord: { lat: fromRow.stop_lat, lon: fromRow.stop_lon },
    toCoord: { lat: toRow.stop_lat, lon: toRow.stop_lon },
    departAtMs,
    arriveAtMs,
    fromStopPassed: rt.applicable && rt.passed[fromIdx] === 1,
    canceled,
  };
}

function computeMissedTransferIndex(
  resolvedRides: readonly ResolvedRefreshedRide[],
  nowMs: number,
): number | null {
  if (resolvedRides.length <= 1) {
    return null;
  }

  for (let i = 0; i < resolvedRides.length - 1; i += 1) {
    const prev = resolvedRides[i]!;
    const next = resolvedRides[i + 1]!;

    if (prev.canceled || next.canceled) {
      return i;
    }

    let requiredGapS: number;
    if (prev.toStopId === next.fromStopId) {
      requiredGapS = MIN_TRANSFER_TIME_S;
    } else {
      const straightDistM = haversine(prev.toCoord, next.fromCoord);
      if (straightDistM > MAX_TRANSFER_WALK_M) {
        return i;
      }
      requiredGapS = MIN_TRANSFER_TIME_S + computeWalkMetrics(straightDistM).durationS;
    }

    if (prev.arriveAtMs + requiredGapS * 1000 > next.departAtMs) {
      return i;
    }

    if (next.fromStopPassed && prev.arriveAtMs + requiredGapS * 1000 > nowMs) {
      return i;
    }
  }

  return null;
}

/**
 * Odświeża godziny 1–5 połączeń na podstawie listy odnośników do kursów (`RideRef`)
 * z jednego zamrożonego snapshotu RT i wyznacza indeks pierwszej zerwanej przesiadki.
 * Nieznany kurs (np. po ponownym imporcie GTFS) zwraca `found: false` zamiast błędu całej odpowiedzi.
 */
export function executePlanRefresh(
  db: Database.Database,
  body: PlanRefreshBody,
  nowMs: number,
  rtSnapshot: RtSnapshot,
): PlanRefreshResponse {
  const activeServicesCache = new Map<string, Set<string>>();
  const tripRowsCache = new Map<
    string,
    { serviceId: string; line: string; stops: TripStopTimeWithStopRow[] } | null
  >();

  // Jedna lista aktywnych utrudnień (`breakdown` / `delay_detour`, nigdy `ticket_control`) i jedno `nowMs` na żądanie.
  const disruptions = listActivePlannerDisruptions(db, nowMs);

  const journeys: RefreshedJourney[] = body.journeys.map((journeyInput) => {
    const resolved = journeyInput.rides.map((ref) =>
      resolveRefreshedRide(db, ref, nowMs, rtSnapshot, activeServicesCache, tripRowsCache),
    );

    const found = resolved.every((item) => item !== null);
    const missedTransferIndex = found
      ? computeMissedTransferIndex(resolved as ResolvedRefreshedRide[], nowMs)
      : null;

    const alerts: JourneyAlert[] = [];
    if (disruptions.length > 0) {
      const seenIncidentIds = new Set<string>();
      for (let rideIndex = 0; rideIndex < resolved.length; rideIndex += 1) {
        const ride = resolved[rideIndex];
        if (!ride) {
          continue;
        }
        const rideAlerts = matchDisruptionsForTripRide({
          legIndex: rideIndex,
          line: ride.line,
          originMs: ride.originMs,
          stopGroupIds: ride.stopGroupIds,
          expArrS: ride.expArrS,
          expDepS: ride.expDepS,
          isPassed: ride.isPassed,
          isSkipped: ride.isSkipped,
          boardPos: ride.boardPos,
          alightPos: ride.alightPos,
          disruptions,
          nowMs,
        });
        for (let i = 0; i < rideAlerts.length; i += 1) {
          const alert = rideAlerts[i]!;
          if (!seenIncidentIds.has(alert.incidentId)) {
            seenIncidentIds.add(alert.incidentId);
            alerts.push(alert);
          }
        }
      }
      sortJourneyAlerts(alerts);
    }

    return {
      id: journeyInput.id,
      found,
      rides: resolved.map((item) => (item ? item.apiRide : null)),
      missedTransferIndex,
      alerts,
    };
  });

  return { journeys };
}
