import { haversine } from '@kanaralert/shared';
import {
  MAX_TRANSFER_WALK_M,
  computeWalkMetrics,
  type PlannerGraph,
  type RawPlannerNetwork,
  type RawPlannerStopTime,
  type RawPlannerTrip,
  type SpatialGrid,
} from './types';

const METERS_PER_DEG_LAT = 111_320;
const CELL_KEY_BIAS = 1_000_000;
const CELL_KEY_STRIDE = 2_000_000;

function compareStringsAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function encodeCellKey(latCell: number, lonCell: number): number {
  return (latCell + CELL_KEY_BIAS) * CELL_KEY_STRIDE + (lonCell + CELL_KEY_BIAS);
}

function buildSpatialGrid(
  stopLats: Float64Array,
  stopLons: Float64Array,
  cellSizeM: number,
): SpatialGrid {
  const stopCount = stopLats.length;
  let sumLat = 0;
  for (let i = 0; i < stopCount; i += 1) {
    sumLat += stopLats[i]!;
  }
  const meanLatDeg = stopCount > 0 ? sumLat / stopCount : 52.4;
  const cosLat = Math.max(0.01, Math.cos((meanLatDeg * Math.PI) / 180));

  const cellLatDeg = cellSizeM / METERS_PER_DEG_LAT;
  const cellLonDeg = cellSizeM / (METERS_PER_DEG_LAT * cosLat);

  const buckets = new Map<number, number[]>();
  for (let i = 0; i < stopCount; i += 1) {
    const latCell = Math.floor(stopLats[i]! / cellLatDeg);
    const lonCell = Math.floor(stopLons[i]! / cellLonDeg);
    const key = encodeCellKey(latCell, lonCell);
    const list = buckets.get(key);
    if (list) {
      list.push(i);
    } else {
      buckets.set(key, [i]);
    }
  }

  const cells = new Map<number, Int32Array>();
  for (const [key, list] of buckets) {
    cells.set(key, Int32Array.from(list));
  }

  return { cellLatDeg, cellLonDeg, cells };
}

/**
 * Zwraca słupki w zasięgu `maxDistanceM` (odległość w linii prostej) od punktu `(lat, lon)`,
 * korzystając z indeksu siatki przestrzennej.
 */
export function querySpatialGrid(
  graph: PlannerGraph,
  lat: number,
  lon: number,
  maxDistanceM: number,
): Array<{ stopIdx: number; straightDistanceM: number }> {
  const { cellLatDeg, cellLonDeg, cells } = graph.spatialGrid;
  const latRadiusCells = Math.ceil(maxDistanceM / (cellLatDeg * METERS_PER_DEG_LAT)) + 1;
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const lonRadiusCells = Math.ceil(maxDistanceM / (cellLonDeg * METERS_PER_DEG_LAT * cosLat)) + 1;

  const centerLatCell = Math.floor(lat / cellLatDeg);
  const centerLonCell = Math.floor(lon / cellLonDeg);

  const results: Array<{ stopIdx: number; straightDistanceM: number }> = [];
  const origin = { lat, lon };

  for (let dLat = -latRadiusCells; dLat <= latRadiusCells; dLat += 1) {
    for (let dLon = -lonRadiusCells; dLon <= lonRadiusCells; dLon += 1) {
      const cell = cells.get(encodeCellKey(centerLatCell + dLat, centerLonCell + dLon));
      if (!cell) {
        continue;
      }
      for (let i = 0; i < cell.length; i += 1) {
        const stopIdx = cell[i]!;
        const dist = haversine(origin, {
          lat: graph.stopLats[stopIdx]!,
          lon: graph.stopLons[stopIdx]!,
        });
        if (dist <= maxDistanceM) {
          results.push({ stopIdx, straightDistanceM: dist });
        }
      }
    }
  }

  results.sort((a, b) => a.stopIdx - b.stopIdx);
  return results;
}

interface NormalizedTrip {
  trip: RawPlannerTrip;
  routeIdx: number;
  stopIdxs: Int32Array;
  canBoard: Uint8Array;
  canAlight: Uint8Array;
  arrTimes: Int32Array;
  depTimes: Int32Array;
  stopSequences: Int32Array;
}

interface BuiltPattern {
  key: string;
  stopIdxs: Int32Array;
  canBoard: Uint8Array;
  canAlight: Uint8Array;
  trips: NormalizedTrip[];
}

function compareNormalizedTrips(a: NormalizedTrip, b: NormalizedTrip): number {
  const len = a.stopIdxs.length;
  for (let i = 0; i < len; i += 1) {
    const depDiff = a.depTimes[i]! - b.depTimes[i]!;
    if (depDiff !== 0) {
      return depDiff;
    }
    const arrDiff = a.arrTimes[i]! - b.arrTimes[i]!;
    if (arrDiff !== 0) {
      return arrDiff;
    }
  }
  const dateDiff = compareStringsAsc(a.trip.serviceDate, b.trip.serviceDate);
  if (dateDiff !== 0) {
    return dateDiff;
  }
  return compareStringsAsc(a.trip.tripId, b.trip.tripId);
}

function isFifoCompatible(prev: NormalizedTrip, next: NormalizedTrip): boolean {
  const len = prev.stopIdxs.length;
  for (let i = 0; i < len; i += 1) {
    if (prev.depTimes[i]! > next.depTimes[i]! || prev.arrTimes[i]! > next.arrTimes[i]!) {
      return false;
    }
  }
  return true;
}

function normalizeColor(raw: string): string {
  const trimmed = raw.trim().replace(/^#/, '');
  if (trimmed.length === 0) {
    return '#525252';
  }
  return `#${trimmed}`;
}

/**
 * Buduje płaskie struktury RAPTOR z surowych danych sieci.
 * Czysta funkcja: deterministyczna, bez dostępu do SQLite ani zegara.
 */
export function buildPlannerGraph(network: RawPlannerNetwork): PlannerGraph {
  // 1. Słupki posortowane deterministycznie po stopId
  const sortedStops = network.stops.slice().sort((a, b) => compareStringsAsc(a.stopId, b.stopId));
  const stopCount = sortedStops.length;

  const stopIds: string[] = new Array(stopCount);
  const stopNames: string[] = new Array(stopCount);
  const stopGroupIds: string[] = new Array(stopCount);
  const stopLats = new Float64Array(stopCount);
  const stopLons = new Float64Array(stopCount);
  const stopIdToIdx = new Map<string, number>();
  const groupBuckets = new Map<string, number[]>();

  for (let i = 0; i < stopCount; i += 1) {
    const s = sortedStops[i]!;
    stopIds[i] = s.stopId;
    stopNames[i] = s.stopName;
    stopGroupIds[i] = s.stopGroupId;
    stopLats[i] = s.lat;
    stopLons[i] = s.lon;
    stopIdToIdx.set(s.stopId, i);

    const bucket = groupBuckets.get(s.stopGroupId);
    if (bucket) {
      bucket.push(i);
    } else {
      groupBuckets.set(s.stopGroupId, [i]);
    }
  }

  const stopGroupToStopIdxs = new Map<string, Int32Array>();
  for (const [groupId, list] of groupBuckets) {
    stopGroupToStopIdxs.set(groupId, Int32Array.from(list));
  }

  // 2. Siatka przestrzenna i przesiadki piesze (<= 300 m w linii prostej)
  const spatialGrid = buildSpatialGrid(stopLats, stopLons, MAX_TRANSFER_WALK_M);

  const footpathTargetsList: number[][] = Array.from({ length: stopCount }, () => []);
  const footpathTimesList: number[][] = Array.from({ length: stopCount }, () => []);
  const footpathDistsList: number[][] = Array.from({ length: stopCount }, () => []);
  let totalFootpaths = 0;

  const { cellLatDeg, cellLonDeg, cells } = spatialGrid;
  for (let i = 0; i < stopCount; i += 1) {
    const lat = stopLats[i]!;
    const lon = stopLons[i]!;
    const latCell = Math.floor(lat / cellLatDeg);
    const lonCell = Math.floor(lon / cellLonDeg);

    const neighbors: Array<{ target: number; walkTimeS: number; walkDistM: number }> = [];
    const origin = { lat, lon };

    for (let dLat = -1; dLat <= 1; dLat += 1) {
      for (let dLon = -1; dLon <= 1; dLon += 1) {
        const cell = cells.get(encodeCellKey(latCell + dLat, lonCell + dLon));
        if (!cell) {
          continue;
        }
        for (let k = 0; k < cell.length; k += 1) {
          const j = cell[k]!;
          if (j === i) {
            continue;
          }
          const dist = haversine(origin, { lat: stopLats[j]!, lon: stopLons[j]! });
          if (dist <= MAX_TRANSFER_WALK_M) {
            const metrics = computeWalkMetrics(dist);
            neighbors.push({
              target: j,
              walkTimeS: metrics.durationS,
              walkDistM: metrics.distanceM,
            });
          }
        }
      }
    }

    neighbors.sort((a, b) => a.target - b.target);
    const targets = footpathTargetsList[i]!;
    const times = footpathTimesList[i]!;
    const dists = footpathDistsList[i]!;
    for (let k = 0; k < neighbors.length; k += 1) {
      const nb = neighbors[k]!;
      targets.push(nb.target);
      times.push(nb.walkTimeS);
      dists.push(nb.walkDistM);
    }
    totalFootpaths += neighbors.length;
  }

  const footpathOffset = new Int32Array(stopCount + 1);
  const footpathTarget = new Int32Array(totalFootpaths);
  const footpathWalkTimeS = new Int32Array(totalFootpaths);
  const footpathWalkDistM = new Int32Array(totalFootpaths);
  let fpCursor = 0;
  for (let i = 0; i < stopCount; i += 1) {
    footpathOffset[i] = fpCursor;
    const targets = footpathTargetsList[i]!;
    const times = footpathTimesList[i]!;
    const dists = footpathDistsList[i]!;
    for (let k = 0; k < targets.length; k += 1) {
      footpathTarget[fpCursor] = targets[k]!;
      footpathWalkTimeS[fpCursor] = times[k]!;
      footpathWalkDistM[fpCursor] = dists[k]!;
      fpCursor += 1;
    }
  }
  footpathOffset[stopCount] = fpCursor;

  // 3. Linie posortowane deterministycznie
  const sortedRoutes = network.routes
    .slice()
    .sort((a, b) => compareStringsAsc(a.routeId, b.routeId));
  const routeCount = sortedRoutes.length;
  const routeId: string[] = new Array(routeCount);
  const routeShortName: string[] = new Array(routeCount);
  const routeMode: Array<'tram' | 'bus'> = new Array(routeCount);
  const routeColor: string[] = new Array(routeCount);
  const routeIdToIdx = new Map<string, number>();

  for (let i = 0; i < routeCount; i += 1) {
    const r = sortedRoutes[i]!;
    routeId[i] = r.routeId;
    routeShortName[i] = r.shortName;
    routeMode[i] = r.mode;
    routeColor[i] = normalizeColor(r.color);
    routeIdToIdx.set(r.routeId, i);
  }

  // 4. Grupowanie kursów we wzorce (identyczne słupki + canBoard + canAlight)
  const rawPatternGroups = new Map<
    string,
    {
      stopIdxs: Int32Array;
      canBoard: Uint8Array;
      canAlight: Uint8Array;
      trips: NormalizedTrip[];
    }
  >();

  for (let t = 0; t < network.trips.length; t += 1) {
    const trip = network.trips[t]!;
    const routeIdx = routeIdToIdx.get(trip.routeId);
    if (routeIdx === undefined || trip.stopTimes.length < 2) {
      continue;
    }

    const sortedStopTimes: RawPlannerStopTime[] = trip.stopTimes
      .slice()
      .sort((a, b) => a.stopSequence - b.stopSequence);

    const len = sortedStopTimes.length;
    const stopIdxs = new Int32Array(len);
    const canBoard = new Uint8Array(len);
    const canAlight = new Uint8Array(len);
    const arrTimes = new Int32Array(len);
    const depTimes = new Int32Array(len);
    const stopSequences = new Int32Array(len);

    let valid = true;
    const keyParts: string[] = new Array(len);

    for (let p = 0; p < len; p += 1) {
      const st = sortedStopTimes[p]!;
      const sIdx = stopIdToIdx.get(st.stopId);
      if (sIdx === undefined) {
        valid = false;
        break;
      }
      const boardFlag = p < len - 1 && st.pickupType !== 1 ? 1 : 0;
      const alightFlag = p > 0 && st.dropOffType !== 1 ? 1 : 0;

      stopIdxs[p] = sIdx;
      canBoard[p] = boardFlag;
      canAlight[p] = alightFlag;
      arrTimes[p] = st.arrivalTimeS;
      depTimes[p] = st.departureTimeS;
      stopSequences[p] = st.stopSequence;
      keyParts[p] = `${sIdx}:${boardFlag}${alightFlag}`;
    }

    if (!valid) {
      continue;
    }

    const patternKey = keyParts.join(',');
    const normalized: NormalizedTrip = {
      trip,
      routeIdx,
      stopIdxs,
      canBoard,
      canAlight,
      arrTimes,
      depTimes,
      stopSequences,
    };

    const existing = rawPatternGroups.get(patternKey);
    if (existing) {
      existing.trips.push(normalized);
    } else {
      rawPatternGroups.set(patternKey, {
        stopIdxs,
        canBoard,
        canAlight,
        trips: [normalized],
      });
    }
  }

  // 5. Rozdzielanie wyprzedzających się kursów na pod-wzorce FIFO
  const sortedPatternKeys = Array.from(rawPatternGroups.keys()).sort(compareStringsAsc);
  const patterns: BuiltPattern[] = [];

  for (const key of sortedPatternKeys) {
    const group = rawPatternGroups.get(key)!;
    group.trips.sort(compareNormalizedTrips);

    const subPatterns: NormalizedTrip[][] = [];
    for (let i = 0; i < group.trips.length; i += 1) {
      const candidate = group.trips[i]!;
      let placed = false;
      for (let s = 0; s < subPatterns.length; s += 1) {
        const sub = subPatterns[s]!;
        const last = sub[sub.length - 1]!;
        if (isFifoCompatible(last, candidate)) {
          sub.push(candidate);
          placed = true;
          break;
        }
      }
      if (!placed) {
        subPatterns.push([candidate]);
      }
    }

    for (let s = 0; s < subPatterns.length; s += 1) {
      patterns.push({
        key: subPatterns.length === 1 ? key : `${key}#${s}`,
        stopIdxs: group.stopIdxs,
        canBoard: group.canBoard,
        canAlight: group.canAlight,
        trips: subPatterns[s]!,
      });
    }
  }

  // 6. Pakowanie wzorców i kursów do płaskich tablic typowanych
  const patternCount = patterns.length;
  let totalPatternStops = 0;
  let totalTrips = 0;
  let totalStopTimes = 0;

  for (let p = 0; p < patternCount; p += 1) {
    const pat = patterns[p]!;
    totalPatternStops += pat.stopIdxs.length;
    totalTrips += pat.trips.length;
    totalStopTimes += pat.stopIdxs.length * pat.trips.length;
  }

  const patternStopOffset = new Int32Array(patternCount + 1);
  const patternStopCount = new Int32Array(patternCount);
  const patternStops = new Int32Array(totalPatternStops);
  const patternCanBoard = new Uint8Array(totalPatternStops);
  const patternCanAlight = new Uint8Array(totalPatternStops);

  const patternTripOffset = new Int32Array(patternCount + 1);
  const patternTripCount = new Int32Array(patternCount);
  const patternTripGlobalIdx = new Int32Array(totalTrips);

  const patternTimeOffset = new Int32Array(patternCount + 1);
  const arrTimes = new Int32Array(totalStopTimes);
  const depTimes = new Int32Array(totalStopTimes);
  const stopSequences = new Int32Array(totalStopTimes);

  const tripId: string[] = new Array(totalTrips);
  const tripServiceDate: string[] = new Array(totalTrips);
  const tripRouteIdx = new Int32Array(totalTrips);
  const tripHeadsign: string[] = new Array(totalTrips);
  const tripShapeId: Array<string | null> = new Array(totalTrips);
  const tripPatternIdx = new Int32Array(totalTrips);
  const tripLocalIdxInPattern = new Int32Array(totalTrips);
  const tripKeyToGlobalIdx = new Map<string, number>();

  const stopPatternEntries: Array<Array<{ patternIdx: number; pos: number }>> = Array.from(
    { length: stopCount },
    () => [],
  );

  let pStopCursor = 0;
  let pTripCursor = 0;
  let pTimeCursor = 0;

  for (let p = 0; p < patternCount; p += 1) {
    const pat = patterns[p]!;
    const sCount = pat.stopIdxs.length;
    const tCount = pat.trips.length;

    patternStopOffset[p] = pStopCursor;
    patternStopCount[p] = sCount;
    for (let i = 0; i < sCount; i += 1) {
      const stopIdx = pat.stopIdxs[i]!;
      patternStops[pStopCursor + i] = stopIdx;
      patternCanBoard[pStopCursor + i] = pat.canBoard[i]!;
      patternCanAlight[pStopCursor + i] = pat.canAlight[i]!;
      stopPatternEntries[stopIdx]!.push({ patternIdx: p, pos: i });
    }
    pStopCursor += sCount;

    patternTripOffset[p] = pTripCursor;
    patternTripCount[p] = tCount;
    patternTimeOffset[p] = pTimeCursor;

    for (let t = 0; t < tCount; t += 1) {
      const nt = pat.trips[t]!;
      const globalTripIdx = pTripCursor + t;
      patternTripGlobalIdx[globalTripIdx] = globalTripIdx;

      tripId[globalTripIdx] = nt.trip.tripId;
      tripServiceDate[globalTripIdx] = nt.trip.serviceDate;
      tripRouteIdx[globalTripIdx] = nt.routeIdx;
      tripHeadsign[globalTripIdx] = nt.trip.headsign;
      tripShapeId[globalTripIdx] = nt.trip.shapeId;
      tripPatternIdx[globalTripIdx] = p;
      tripLocalIdxInPattern[globalTripIdx] = t;
      tripKeyToGlobalIdx.set(`${nt.trip.tripId}\0${nt.trip.serviceDate}`, globalTripIdx);

      const base = pTimeCursor + t * sCount;
      for (let i = 0; i < sCount; i += 1) {
        arrTimes[base + i] = nt.arrTimes[i]!;
        depTimes[base + i] = nt.depTimes[i]!;
        stopSequences[base + i] = nt.stopSequences[i]!;
      }
    }

    pTripCursor += tCount;
    pTimeCursor += tCount * sCount;
  }

  patternStopOffset[patternCount] = pStopCursor;
  patternTripOffset[patternCount] = pTripCursor;
  patternTimeOffset[patternCount] = pTimeCursor;

  // 7. Indeks: słupek -> wzorce (CSR)
  let totalStopPatterns = 0;
  for (let s = 0; s < stopCount; s += 1) {
    totalStopPatterns += stopPatternEntries[s]!.length;
  }
  const stopPatternOffset = new Int32Array(stopCount + 1);
  const stopPatternIdx = new Int32Array(totalStopPatterns);
  const stopPatternPos = new Int32Array(totalStopPatterns);
  let spCursor = 0;
  for (let s = 0; s < stopCount; s += 1) {
    stopPatternOffset[s] = spCursor;
    const entries = stopPatternEntries[s]!;
    for (let i = 0; i < entries.length; i += 1) {
      stopPatternIdx[spCursor] = entries[i]!.patternIdx;
      stopPatternPos[spCursor] = entries[i]!.pos;
      spCursor += 1;
    }
  }
  stopPatternOffset[stopCount] = spCursor;

  return {
    serviceDate: network.serviceDate,
    originMs: network.originMs,
    stopCount,
    stopIds,
    stopNames,
    stopGroupIds,
    stopLats,
    stopLons,
    stopIdToIdx,
    stopGroupToStopIdxs,
    spatialGrid,
    footpathOffset,
    footpathTarget,
    footpathWalkTimeS,
    footpathWalkDistM,
    routeCount,
    routeId,
    routeShortName,
    routeMode,
    routeColor,
    tripCount: totalTrips,
    tripId,
    tripServiceDate,
    tripRouteIdx,
    tripHeadsign,
    tripShapeId,
    tripPatternIdx,
    tripLocalIdxInPattern,
    tripKeyToGlobalIdx,
    patternCount,
    patternStopOffset,
    patternStopCount,
    patternStops,
    patternCanBoard,
    patternCanAlight,
    patternTripOffset,
    patternTripCount,
    patternTripGlobalIdx,
    patternTimeOffset,
    arrTimes,
    depTimes,
    stopSequences,
    stopPatternOffset,
    stopPatternIdx,
    stopPatternPos,
  };
}
