import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { haversine } from '@kanaralert/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../db';
import { importGtfsFromZip } from '../gtfs/import';
import { gtfsTimeToEpochMs, serviceDayOriginUtcMs } from '../gtfs/importHelpers';
import { buildZipFromDir, FICTIONAL_MINI_GTFS_DIR } from '../gtfs/importTestHelpers';
import {
  buildPlannerGraph,
  loadPlannerNetworkFromDb,
  MAX_ACCESS_EGRESS_WALK_M,
  MAX_TRANSFER_WALK_M,
  MAX_TRANSFERS,
  MIN_TRANSFER_TIME_S,
  planRoutes,
  WALK_DISTANCE_MULTIPLIER,
  WALK_SPEED_MPS,
  type PlannerEndpoint,
  type PlannerJourney,
  type PlannerQuery,
  type RawPlannerNetwork,
  type RawPlannerRoute,
  type RawPlannerStop,
  type RawPlannerTrip,
} from './index';

// --- Deterministyczny PRNG (Mulberry32) z zapisanym ziarnem ---
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Niezależny algorytm wzorcowy (przeszukiwanie wyczerpujące, bez kodu RAPTOR) ---
function exhaustiveOracle(
  network: RawPlannerNetwork,
  query: PlannerQuery,
): Array<{ transfers: number; arriveAtMs: number; departAtMs: number }> {
  const maxTransfers = Math.max(0, Math.min(MAX_TRANSFERS, query.maxTransfers ?? MAX_TRANSFERS));
  const maxRounds = maxTransfers + 1;
  const departAtS = Math.ceil((query.departAtMs - network.originMs) / 1000);
  const INF = Number.POSITIVE_INFINITY;

  const stopById = new Map<string, RawPlannerStop>();
  for (const s of network.stops) {
    stopById.set(s.stopId, s);
  }

  const walkDuration = (straightM: number): number =>
    straightM <= 0 ? 0 : Math.ceil((straightM * WALK_DISTANCE_MULTIPLIER) / WALK_SPEED_MPS);

  const resolveStops = (ep: PlannerEndpoint): Map<string, number> => {
    const map = new Map<string, number>();
    if (ep.type === 'stop') {
      if (stopById.has(ep.stopId)) {
        map.set(ep.stopId, 0);
      }
      return map;
    }
    if (ep.type === 'stopGroup') {
      for (const s of network.stops) {
        if (s.stopGroupId === ep.stopGroupId) {
          map.set(s.stopId, 0);
        }
      }
      return map;
    }
    for (const s of network.stops) {
      const d = haversine({ lat: ep.lat, lon: ep.lon }, { lat: s.lat, lon: s.lon });
      if (d <= MAX_ACCESS_EGRESS_WALK_M) {
        map.set(s.stopId, walkDuration(d));
      }
    }
    return map;
  };

  const access = resolveStops(query.from);
  const egress = resolveStops(query.to);
  if (access.size === 0 || egress.size === 0) {
    return [];
  }

  // Wszystkie pary słupków w zasięgu 300 m (naiwne O(N^2))
  const footpaths = new Map<string, Array<{ to: string; walkS: number }>>();
  for (const a of network.stops) {
    const list: Array<{ to: string; walkS: number }> = [];
    for (const b of network.stops) {
      if (a.stopId === b.stopId) {
        continue;
      }
      const d = haversine({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon });
      if (d <= MAX_TRANSFER_WALK_M) {
        list.push({ to: b.stopId, walkS: walkDuration(d) });
      }
    }
    footpaths.set(a.stopId, list);
  }

  // Normalizacja kolejności stopTimes dla każdego kursu
  const sortedTrips = network.trips
    .filter((t) => t.stopTimes.length >= 2)
    .map((t) => ({
      ...t,
      stopTimes: t.stopTimes.slice().sort((a, b) => a.stopSequence - b.stopSequence),
    }));

  // Niezależny wyczerpujący przebieg wsteczny: najpóźniejszy czas wyjścia (>= departAtS)
  // osiągający cel w <= targetArrS w dokładnie `rounds` przejazdach.
  const findExhaustiveLatestDepartureS = (rounds: number, targetArrS: number): number => {
    let alightLimit = new Map<string, number>();
    for (const [stopId, egWalkS] of egress) {
      alightLimit.set(stopId, targetArrS - egWalkS);
    }

    for (let r = 1; r <= rounds; r += 1) {
      const boardDep = new Map<string, number>();
      for (const trip of sortedTrips) {
        const sts = trip.stopTimes;
        const len = sts.length;
        for (let b = 0; b < len - 1; b += 1) {
          const stB = sts[b]!;
          if (stB.pickupType === 1) {
            continue;
          }
          for (let a = b + 1; a < len; a += 1) {
            const stA = sts[a]!;
            if (stA.dropOffType === 1) {
              continue;
            }
            const lim = alightLimit.get(stA.stopId);
            if (lim === undefined || stA.arrivalTimeS > lim) {
              continue;
            }
            const prev = boardDep.get(stB.stopId) ?? -INF;
            if (stB.departureTimeS > prev) {
              boardDep.set(stB.stopId, stB.departureTimeS);
            }
          }
        }
      }

      if (r === rounds) {
        let bestOriginDep = -INF;
        for (const [stopId, accWalkS] of access) {
          const dep = boardDep.get(stopId);
          if (dep !== undefined) {
            const originDep = dep - accWalkS;
            if (originDep >= departAtS && originDep > bestOriginDep) {
              bestOriginDep = originDep;
            }
          }
        }
        return bestOriginDep;
      }

      const nextAlightLimit = new Map<string, number>();
      for (const [stopId, dep] of boardDep) {
        const sameLim = dep - MIN_TRANSFER_TIME_S;
        if (sameLim > (nextAlightLimit.get(stopId) ?? -INF)) {
          nextAlightLimit.set(stopId, sameLim);
        }
        for (const fp of footpaths.get(stopId) ?? []) {
          const footLim = dep - MIN_TRANSFER_TIME_S - fp.walkS;
          if (footLim > (nextAlightLimit.get(fp.to) ?? -INF)) {
            nextAlightLimit.set(fp.to, footLim);
          }
        }
      }
      alightLimit = nextAlightLimit;
    }

    return -INF;
  };

  // ready[stopId] = najwcześniejszy czas gotowości do wsiadania przed rundą k
  let ready = new Map<string, number>();
  for (const [stopId, walkS] of access) {
    ready.set(stopId, departAtS + walkS);
  }

  const results: Array<{ transfers: number; arriveAtMs: number; departAtMs: number }> = [];
  let bestOverallTarget = INF;

  for (let round = 1; round <= maxRounds; round += 1) {
    const rideArr = new Map<string, number>();

    // Przeszukaj każdy kurs i każdą parę (wsiadanie < wysiadanie)
    for (const trip of sortedTrips) {
      const sts = trip.stopTimes;
      const len = sts.length;
      for (let b = 0; b < len - 1; b += 1) {
        const stB = sts[b]!;
        if (stB.pickupType === 1) {
          continue;
        }
        const rTime = ready.get(stB.stopId);
        if (rTime === undefined || stB.departureTimeS < rTime) {
          continue;
        }
        for (let a = b + 1; a < len; a += 1) {
          const stA = sts[a]!;
          if (stA.dropOffType === 1) {
            continue;
          }
          const prev = rideArr.get(stA.stopId) ?? INF;
          if (stA.arrivalTimeS < prev) {
            rideArr.set(stA.stopId, stA.arrivalTimeS);
          }
        }
      }
    }

    // Sprawdź dotarcie do celu po rundzie `round`
    let roundBestTarget = INF;
    for (const [stopId, egWalkS] of egress) {
      const arr = rideArr.get(stopId);
      if (arr !== undefined && arr + egWalkS < roundBestTarget) {
        roundBestTarget = arr + egWalkS;
      }
    }

    if (roundBestTarget < bestOverallTarget) {
      bestOverallTarget = roundBestTarget;
      const latestDepS = findExhaustiveLatestDepartureS(round, roundBestTarget);
      results.push({
        transfers: round - 1,
        arriveAtMs: network.originMs + roundBestTarget * 1000,
        departAtMs: network.originMs + latestDepS * 1000,
      });
    }

    // Wyznacz gotowość do kolejnej rundy (bez łączenia przejść pieszych w łańcuch)
    const nextReady = new Map<string, number>();
    for (const [stopId, arr] of rideArr) {
      const sameReady = arr + MIN_TRANSFER_TIME_S;
      if (sameReady < (nextReady.get(stopId) ?? INF)) {
        nextReady.set(stopId, sameReady);
      }
      for (const fp of footpaths.get(stopId) ?? []) {
        const footReady = arr + MIN_TRANSFER_TIME_S + fp.walkS;
        if (footReady < (nextReady.get(fp.to) ?? INF)) {
          nextReady.set(fp.to, footReady);
        }
      }
    }
    ready = nextReady;
  }

  return results;
}

// --- Kontrola spójności każdego zwróconego połączenia ---
function assertJourneysConsistent(
  network: RawPlannerNetwork,
  query: PlannerQuery,
  journeys: PlannerJourney[],
): void {
  const maxTransfers = Math.max(0, Math.min(MAX_TRANSFERS, query.maxTransfers ?? MAX_TRANSFERS));
  const stopById = new Map(network.stops.map((s) => [s.stopId, s]));
  const tripByKey = new Map(network.trips.map((t) => [`${t.serviceDate}:${t.tripId}`, t]));

  // Zbiór Pareto: rosnąca liczba przesiadek, ściśle malejący czas przyjazdu
  for (let i = 1; i < journeys.length; i += 1) {
    expect(journeys[i]!.transfers).toBeGreaterThan(journeys[i - 1]!.transfers);
    expect(journeys[i]!.arriveAtMs).toBeLessThan(journeys[i - 1]!.arriveAtMs);
  }

  for (const j of journeys) {
    expect(j.legs.length).toBeGreaterThan(0);
    expect(j.departAtMs).toBeGreaterThanOrEqual(query.departAtMs);
    expect(j.arriveAtMs).toBeGreaterThanOrEqual(j.departAtMs);
    expect(j.durationS).toBe(Math.round((j.arriveAtMs - j.departAtMs) / 1000));
    expect(j.departAtMs).toBe(j.legs[0]!.departAtMs);
    expect(j.arriveAtMs).toBe(j.legs[j.legs.length - 1]!.arriveAtMs);

    const rideLegs = j.legs.filter((l) => l.kind === 'ride');
    const walkLegs = j.legs.filter((l) => l.kind === 'walk');
    expect(rideLegs.length).toBeGreaterThanOrEqual(1);
    expect(j.transfers).toBe(rideLegs.length - 1);
    expect(j.transfers).toBeLessThanOrEqual(maxTransfers);
    expect(j.walkM).toBe(walkLegs.reduce((sum, l) => sum + l.distanceM, 0));

    // Monotoniczność czasów i brak dwóch sąsiednich odcinków pieszych
    for (let i = 0; i < j.legs.length; i += 1) {
      const leg = j.legs[i]!;
      expect(leg.arriveAtMs).toBeGreaterThanOrEqual(leg.departAtMs);
      if (i > 0) {
        const prev = j.legs[i - 1]!;
        expect(leg.departAtMs).toBeGreaterThanOrEqual(prev.arriveAtMs);
        expect(prev.kind === 'walk' && leg.kind === 'walk').toBe(false);
      }
    }

    // Sprawdzenie każdego odcinka przejazdu z surowymi danymi kursu
    for (const leg of rideLegs) {
      const rawTrip = tripByKey.get(`${leg.serviceDate}:${leg.tripId}`);
      expect(rawTrip).toBeDefined();
      const sortedSts = rawTrip!.stopTimes.slice().sort((a, b) => a.stopSequence - b.stopSequence);

      expect(leg.stops.length).toBeGreaterThanOrEqual(2);
      expect(leg.stops[0]!.stopId).toBe(leg.fromStopId);
      expect(leg.stops[leg.stops.length - 1]!.stopId).toBe(leg.toStopId);
      expect(leg.stops[0]!.departureAtMs).toBe(leg.departAtMs);
      expect(leg.stops[leg.stops.length - 1]!.arrivalAtMs).toBe(leg.arriveAtMs);

      const firstIdx = sortedSts.findIndex(
        (st) =>
          st.stopSequence === leg.stops[0]!.stopSequence && st.stopId === leg.stops[0]!.stopId,
      );
      expect(firstIdx).toBeGreaterThanOrEqual(0);
      expect(firstIdx).toBeLessThan(sortedSts.length - 1);
      expect(sortedSts[firstIdx]!.pickupType).not.toBe(1);

      const lastIdx = firstIdx + leg.stops.length - 1;
      expect(lastIdx).toBeLessThan(sortedSts.length);
      expect(lastIdx).toBeGreaterThan(0);
      expect(sortedSts[lastIdx]!.dropOffType).not.toBe(1);

      for (let k = 0; k < leg.stops.length; k += 1) {
        const v = leg.stops[k]!;
        const raw = sortedSts[firstIdx + k]!;
        expect(v.stopId).toBe(raw.stopId);
        expect(v.stopSequence).toBe(raw.stopSequence);
        expect(v.arrivalAtMs).toBe(network.originMs + raw.arrivalTimeS * 1000);
        expect(v.departureAtMs).toBe(network.originMs + raw.departureTimeS * 1000);
      }
    }

    // Sprawdzenie zapasu przesiadek między kolejnymi przejazdami
    for (let i = 0; i < j.legs.length; i += 1) {
      const leg = j.legs[i]!;
      if (leg.kind !== 'ride') {
        continue;
      }
      const next = j.legs[i + 1];
      if (!next) {
        continue;
      }
      if (next.kind === 'ride') {
        // Przesiadka na tym samym słupku
        expect(next.fromStopId).toBe(leg.toStopId);
        expect(next.departAtMs - leg.arriveAtMs).toBeGreaterThanOrEqual(MIN_TRANSFER_TIME_S * 1000);
      } else if (next.kind === 'walk' && i + 2 < j.legs.length) {
        // Przesiadka z dojściem na inny słupek
        const afterWalk = j.legs[i + 2]!;
        expect(afterWalk.kind).toBe('ride');
        if (afterWalk.kind === 'ride') {
          expect(next.fromStopId).toBe(leg.toStopId);
          expect(next.toStopId).toBe(afterWalk.fromStopId);
          const sFrom = stopById.get(leg.toStopId)!;
          const sTo = stopById.get(afterWalk.fromStopId)!;
          const straightM = haversine(
            { lat: sFrom.lat, lon: sFrom.lon },
            { lat: sTo.lat, lon: sTo.lon },
          );
          expect(straightM).toBeLessThanOrEqual(MAX_TRANSFER_WALK_M);
          expect(afterWalk.departAtMs - leg.arriveAtMs).toBeGreaterThanOrEqual(
            (MIN_TRANSFER_TIME_S + next.durationS) * 1000,
          );
        }
      }
    }

    // Zgodność z początkiem i końcem zapytania
    const firstLeg = j.legs[0]!;
    if (query.from.type === 'stop') {
      expect(firstLeg.kind).toBe('ride');
      if (firstLeg.kind === 'ride') {
        expect(firstLeg.fromStopId).toBe(query.from.stopId);
      }
    } else if (query.from.type === 'stopGroup') {
      expect(firstLeg.kind).toBe('ride');
      if (firstLeg.kind === 'ride') {
        expect(stopById.get(firstLeg.fromStopId)!.stopGroupId).toBe(query.from.stopGroupId);
      }
    } else {
      const boardStopId = firstLeg.kind === 'walk' ? firstLeg.toStopId! : firstLeg.fromStopId;
      const s = stopById.get(boardStopId)!;
      const d = haversine({ lat: query.from.lat, lon: query.from.lon }, { lat: s.lat, lon: s.lon });
      expect(d).toBeLessThanOrEqual(MAX_ACCESS_EGRESS_WALK_M);
    }

    const lastLeg = j.legs[j.legs.length - 1]!;
    if (query.to.type === 'stop') {
      expect(lastLeg.kind).toBe('ride');
      if (lastLeg.kind === 'ride') {
        expect(lastLeg.toStopId).toBe(query.to.stopId);
      }
    } else if (query.to.type === 'stopGroup') {
      expect(lastLeg.kind).toBe('ride');
      if (lastLeg.kind === 'ride') {
        expect(stopById.get(lastLeg.toStopId)!.stopGroupId).toBe(query.to.stopGroupId);
      }
    } else {
      const alightStopId = lastLeg.kind === 'walk' ? lastLeg.fromStopId! : lastLeg.toStopId;
      const s = stopById.get(alightStopId)!;
      const d = haversine({ lat: query.to.lat, lon: query.to.lon }, { lat: s.lat, lon: s.lon });
      expect(d).toBeLessThanOrEqual(MAX_ACCESS_EGRESS_WALK_M);
    }
  }
}

// --- Pomocnik do budowania małych sieci syntetycznych w testach ---
function makeSyntheticNetwork(
  stops: RawPlannerStop[],
  routes: RawPlannerRoute[],
  trips: RawPlannerTrip[],
  serviceDate = '20261216',
): RawPlannerNetwork {
  return {
    serviceDate,
    originMs: serviceDayOriginUtcMs(serviceDate),
    stops,
    routes,
    trips,
  };
}

describe('RAPTOR planner — mini-GTFS (Gotowe, gdy)', () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;
  let miniNetwork: RawPlannerNetwork;
  let miniGraph: ReturnType<typeof buildPlannerGraph>;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanaralert-t07-'));
    const zipPath = path.join(tmpDir, 'mini-gtfs.zip');
    await buildZipFromDir(FICTIONAL_MINI_GTFS_DIR, zipPath);

    db = openDatabase(':memory:');
    runMigrations(db);
    await importGtfsFromZip(db, zipPath);

    // 2026-12-16 (środa): aktywne SVC_WEEKDAY i SVC_SPECIAL; wczoraj (2026-12-15) aktywne SVC_WEEKDAY
    miniNetwork = loadPlannerNetworkFromDb(db, '2026-12-16');
    miniGraph = buildPlannerGraph(miniNetwork);
  });

  afterAll(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. znajduje połączenie bezpośrednie (S1 -> S5)', () => {
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'S1' },
      to: { type: 'stop', stopId: 'S5' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 7 * 3600 + 55 * 60),
    };
    const journeys = planRoutes(miniGraph, query);
    assertJourneysConsistent(miniNetwork, query, journeys);

    expect(journeys).toHaveLength(1);
    const j = journeys[0]!;
    expect(j.transfers).toBe(0);
    expect(j.departAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600));
    expect(j.arriveAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 20 * 60));
    expect(j.legs).toHaveLength(1);
    expect(j.legs[0]!.kind).toBe('ride');
    if (j.legs[0]!.kind === 'ride') {
      expect(j.legs[0]!.tripId).toBe('T1_0800');
      expect(j.legs[0]!.line).toBe('1');
      expect(j.legs[0]!.mode).toBe('tram');
      expect(j.legs[0]!.stops.map((s) => s.stopId)).toEqual(['S1', 'S3', 'S5']);
      expect(j.legs[0]!.stops.map((s) => s.stopSequence)).toEqual([0, 1, 2]);
    }
  });

  it('2. znajduje połączenie z 1 przesiadką na tym samym słupku (S1 -> S3 -> S6)', () => {
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'S1' },
      to: { type: 'stop', stopId: 'S6' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 8 * 3600),
    };
    const journeys = planRoutes(miniGraph, query);
    assertJourneysConsistent(miniNetwork, query, journeys);

    // T1_0800 (S1 08:00 -> S3 08:10) + 120 s >= 60 s -> T2_0812 (S3 08:12 -> S6 08:32)
    // Uwaga: istnieje też bezpośredni T4_NIGHT o 24:50 -> 25:25 (0 przesiadek), więc Pareto zawiera oba!
    const oneTransfer = journeys.find((j) => j.transfers === 1);
    expect(oneTransfer).toBeDefined();
    expect(oneTransfer!.arriveAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 32 * 60));
    expect(oneTransfer!.legs).toHaveLength(2);
    expect(oneTransfer!.legs[0]!.kind).toBe('ride');
    expect(oneTransfer!.legs[1]!.kind).toBe('ride');
    if (oneTransfer!.legs[0]!.kind === 'ride' && oneTransfer!.legs[1]!.kind === 'ride') {
      expect(oneTransfer!.legs[0]!.tripId).toBe('T1_0800');
      expect(oneTransfer!.legs[1]!.tripId).toBe('T2_0812');
    }
  });

  it('3. znajduje przesiadkę z dojściem pieszym na inny słupek (S1 -> S3 -> pieszo -> S4 -> S8)', () => {
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'S1' },
      to: { type: 'stop', stopId: 'S8' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 8 * 3600),
    };
    const journeys = planRoutes(miniGraph, query);
    assertJourneysConsistent(miniNetwork, query, journeys);

    expect(journeys).toHaveLength(1);
    const j = journeys[0]!;
    expect(j.transfers).toBe(1);
    expect(j.arriveAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 24 * 60));
    expect(j.legs).toHaveLength(3);
    expect(j.legs[0]!.kind).toBe('ride');
    expect(j.legs[1]!.kind).toBe('walk');
    expect(j.legs[2]!.kind).toBe('ride');
    if (j.legs[1]!.kind === 'walk') {
      expect(j.legs[1]!.fromStopId).toBe('S3');
      expect(j.legs[1]!.toStopId).toBe('S4');
      expect(j.legs[1]!.distanceM).toBeGreaterThan(0);
      expect(j.legs[1]!.durationS).toBeGreaterThan(0);
    }
    if (j.legs[2]!.kind === 'ride') {
      expect(j.legs[2]!.tripId).toBe('T3_0816');
      expect(j.legs[2]!.line).toBe('103');
    }
  });

  it('4. zwraca pustą listę przy braku trasy (S6 -> S1 oraz punkt poza zasięgiem 800 m)', () => {
    const q1: PlannerQuery = {
      from: { type: 'stop', stopId: 'S6' },
      to: { type: 'stop', stopId: 'S1' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 8 * 3600),
    };
    expect(planRoutes(miniGraph, q1)).toEqual([]);

    const q2: PlannerQuery = {
      from: { type: 'point', lat: 52.5, lon: 16.5 },
      to: { type: 'stop', stopId: 'S5' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 8 * 3600),
    };
    expect(planRoutes(miniGraph, q2)).toEqual([]);
  });

  it('5. obsługuje kursy po północy z poprzedniego dnia rozkładowego (00:45 -> T4_NIGHT z wczoraj)', () => {
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'S1' },
      to: { type: 'stop', stopId: 'S6' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 45 * 60), // 00:45:00
    };
    const journeys = planRoutes(miniGraph, query);
    assertJourneysConsistent(miniNetwork, query, journeys);

    expect(journeys).toHaveLength(1);
    const j = journeys[0]!;
    expect(j.transfers).toBe(0);
    expect(j.departAtMs).toBe(gtfsTimeToEpochMs('2026-12-15', 24 * 3600 + 50 * 60));
    expect(j.arriveAtMs).toBe(gtfsTimeToEpochMs('2026-12-15', 25 * 3600 + 25 * 60));
    if (j.legs[0]!.kind === 'ride') {
      expect(j.legs[0]!.tripId).toBe('T4_NIGHT');
      expect(j.legs[0]!.serviceDate).toBe('20261215');
      expect(j.legs[0]!.line).toBe('201');
    }
  });

  it('6. respektuje zakaz wsiadania pickup_type = 1 (S7 -> S6 pomija T2_0812, łapie T2_0830)', () => {
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'S7' },
      to: { type: 'stop', stopId: 'S6' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 15 * 60),
    };
    const journeys = planRoutes(miniGraph, query);
    assertJourneysConsistent(miniNetwork, query, journeys);

    expect(journeys).toHaveLength(1);
    const leg = journeys[0]!.legs[0]!;
    expect(leg.kind).toBe('ride');
    if (leg.kind === 'ride') {
      expect(leg.tripId).toBe('T2_0830');
      expect(leg.departAtMs).toBe(gtfsTimeToEpochMs('2026-12-16', 8 * 3600 + 38 * 60));
    }
  });

  it('7. obsługuje zapytanie o 23:50 i łapie kurs z kolejnego dnia rozkładowego (D+1)', () => {
    // W mini-GTFS 2026-12-16 (środa) o 23:50: najbliższy kurs T4_NIGHT z D jedzie o 24:50 (00:50 D+1).
    // Sprawdźmy też scenariusz, w którym D+1 ma kurs o 00:10 (wcześniejszy niż 24:50 z D):
    const stops: RawPlannerStop[] = [
      { stopId: 'A', stopName: 'A', stopGroupId: 'G_A', lat: 52.4, lon: 16.9 },
      { stopId: 'B', stopName: 'B', stopGroupId: 'G_B', lat: 52.41, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R1', shortName: '1', mode: 'bus', color: '000000' },
    ];
    const net = makeSyntheticNetwork(stops, routes, [
      {
        tripId: 'NEXT_DAY_0010',
        serviceDate: '20261217',
        routeId: 'R1',
        headsign: 'B',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'A',
            stopSequence: 0,
            arrivalTimeS: 86400 + 600,
            departureTimeS: 86400 + 600,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'B',
            stopSequence: 1,
            arrivalTimeS: 86400 + 1200,
            departureTimeS: 86400 + 1200,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
    ]);
    const g = buildPlannerGraph(net);
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'A' },
      to: { type: 'stop', stopId: 'B' },
      departAtMs: gtfsTimeToEpochMs('2026-12-16', 23 * 3600 + 50 * 60),
    };
    const journeys = planRoutes(g, query);
    assertJourneysConsistent(net, query, journeys);
    expect(journeys).toHaveLength(1);
    if (journeys[0]!.legs[0]!.kind === 'ride') {
      expect(journeys[0]!.legs[0]!.tripId).toBe('NEXT_DAY_0010');
      expect(journeys[0]!.legs[0]!.serviceDate).toBe('20261217');
    }
  });

  it('8. porównanie z przeszukiwaniem wyczerpującym: 250 losowych zapytań na mini-GTFS (ziarno 20261216)', () => {
    const rng = createRng(20261216);
    const stopIds = miniNetwork.stops.map((s) => s.stopId);
    const groupIds = Array.from(new Set(miniNetwork.stops.map((s) => s.stopGroupId))).sort();

    const randomEndpoint = (): PlannerEndpoint => {
      const kind = rng();
      if (kind < 0.5) {
        return { type: 'stop', stopId: stopIds[Math.floor(rng() * stopIds.length)]! };
      }
      if (kind < 0.75) {
        return { type: 'stopGroup', stopGroupId: groupIds[Math.floor(rng() * groupIds.length)]! };
      }
      // Losowy punkt w okolicach przystanków (czasem w zasięgu 800 m, czasem poza)
      const base = miniNetwork.stops[Math.floor(rng() * miniNetwork.stops.length)]!;
      const dLat = (rng() - 0.5) * 0.012;
      const dLon = (rng() - 0.5) * 0.018;
      return { type: 'point', lat: base.lat + dLat, lon: base.lon + dLon };
    };

    let nonEmptyCount = 0;
    for (let i = 0; i < 250; i += 1) {
      // Mieszanka okien aktywnych (po północy, poranny szczyt, południe, późny wieczór) i całej doby
      const bucket = rng();
      let timeS: number;
      if (bucket < 0.25) {
        timeS = Math.floor(rng() * 5400); // 00:00–01:30
      } else if (bucket < 0.65) {
        timeS = 7 * 3600 + 30 * 60 + Math.floor(rng() * 5400); // 07:30–09:00
      } else if (bucket < 0.8) {
        timeS = 11 * 3600 + 30 * 60 + Math.floor(rng() * 3600); // 11:30–12:30
      } else {
        timeS = Math.floor(rng() * (25 * 3600 + 30 * 60)); // cała doba
      }
      const query: PlannerQuery = {
        from: randomEndpoint(),
        to: randomEndpoint(),
        departAtMs: miniNetwork.originMs + timeS * 1000,
      };

      const actual = planRoutes(miniGraph, query);
      assertJourneysConsistent(miniNetwork, query, actual);

      const expected = exhaustiveOracle(miniNetwork, query);
      const actualSummary = actual.map((j) => ({
        transfers: j.transfers,
        arriveAtMs: j.arriveAtMs,
        departAtMs: j.departAtMs,
      }));
      expect(actualSummary).toEqual(expected);

      if (actual.length > 0) {
        nonEmptyCount += 1;
      }
    }
    expect(nonEmptyCount).toBeGreaterThanOrEqual(40);
  });
});

describe('RAPTOR planner — reguły brzegowe i pułapki', () => {
  it('ucieczka kursu przy zbyt krótkiej przesiadce (59 s -> brak, 60 s -> łapie; z dojściem +59 s vs +60 s)', () => {
    const stops: RawPlannerStop[] = [
      { stopId: 'A', stopName: 'A', stopGroupId: 'GA', lat: 52.4, lon: 16.9 },
      { stopId: 'B', stopName: 'B', stopGroupId: 'GB', lat: 52.405, lon: 16.9 },
      // C ok. 111 m od B -> scaled ~144.7 m -> walkTime = ceil(144.7 / 1.2) = 121 s
      { stopId: 'C', stopName: 'C', stopGroupId: 'GC', lat: 52.406, lon: 16.9 },
      { stopId: 'D', stopName: 'D', stopGroupId: 'GD', lat: 52.415, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R1', shortName: '1', mode: 'tram', color: 'D0006F' },
      { routeId: 'R2', shortName: '2', mode: 'bus', color: '003594' },
    ];

    const distBC = haversine({ lat: 52.405, lon: 16.9 }, { lat: 52.406, lon: 16.9 });
    const walkBC = Math.ceil((distBC * WALK_DISTANCE_MULTIPLIER) / WALK_SPEED_MPS);

    const net = makeSyntheticNetwork(stops, routes, [
      {
        tripId: 'LEG1',
        serviceDate: '20261216',
        routeId: 'R1',
        headsign: 'B',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'A',
            stopSequence: 0,
            arrivalTimeS: 28800,
            departureTimeS: 28800,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'B',
            stopSequence: 1,
            arrivalTimeS: 29400,
            departureTimeS: 29400,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
      // Za krótka przesiadka na B: +59 s
      {
        tripId: 'SAME_TOO_SHORT',
        serviceDate: '20261216',
        routeId: 'R2',
        headsign: 'D',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'B',
            stopSequence: 0,
            arrivalTimeS: 29459,
            departureTimeS: 29459,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'D',
            stopSequence: 1,
            arrivalTimeS: 29800,
            departureTimeS: 29800,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
      // Dokładnie 60 s na B -> łapie!
      {
        tripId: 'SAME_EXACT_60',
        serviceDate: '20261216',
        routeId: 'R2',
        headsign: 'D',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'B',
            stopSequence: 0,
            arrivalTimeS: 29460,
            departureTimeS: 29460,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'D',
            stopSequence: 1,
            arrivalTimeS: 30000,
            departureTimeS: 30000,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
      // Za krótka przesiadka z dojściem B -> C: +59 + walkBC
      {
        tripId: 'WALK_TOO_SHORT',
        serviceDate: '20261216',
        routeId: 'R2',
        headsign: 'D',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'C',
            stopSequence: 0,
            arrivalTimeS: 29400 + 59 + walkBC,
            departureTimeS: 29400 + 59 + walkBC,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'D',
            stopSequence: 1,
            arrivalTimeS: 29700,
            departureTimeS: 29700,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
      // Dokładnie +60 + walkBC na C -> łapie i jest szybszy niż SAME_EXACT_60!
      {
        tripId: 'WALK_EXACT',
        serviceDate: '20261216',
        routeId: 'R2',
        headsign: 'D',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'C',
            stopSequence: 0,
            arrivalTimeS: 29400 + 60 + walkBC,
            departureTimeS: 29400 + 60 + walkBC,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'D',
            stopSequence: 1,
            arrivalTimeS: 29900,
            departureTimeS: 29900,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
    ]);

    const g = buildPlannerGraph(net);
    const q: PlannerQuery = {
      from: { type: 'stop', stopId: 'A' },
      to: { type: 'stop', stopId: 'D' },
      departAtMs: net.originMs + 28800 * 1000,
    };
    const journeys = planRoutes(g, q);
    assertJourneysConsistent(net, q, journeys);

    expect(journeys).toHaveLength(1);
    const ride2 = journeys[0]!.legs[2]!;
    expect(ride2.kind).toBe('ride');
    if (ride2.kind === 'ride') {
      expect(ride2.tripId).toBe('WALK_EXACT');
    }

    // Usuń WALK_EXACT -> powinien złapać SAME_EXACT_60 (a NIE SAME_TOO_SHORT ani WALK_TOO_SHORT)
    const net2 = { ...net, trips: net.trips.filter((t) => t.tripId !== 'WALK_EXACT') };
    const g2 = buildPlannerGraph(net2);
    const journeys2 = planRoutes(g2, q);
    assertJourneysConsistent(net2, q, journeys2);
    expect(journeys2).toHaveLength(1);
    const ride2b = journeys2[0]!.legs[1]!;
    expect(ride2b.kind).toBe('ride');
    if (ride2b.kind === 'ride') {
      expect(ride2b.tripId).toBe('SAME_EXACT_60');
    }
  });

  it('rozdziela wyprzedzające się kursy na osobne wzorce FIFO i znajduje szybszy kurs', () => {
    const stops: RawPlannerStop[] = [
      { stopId: 'A', stopName: 'A', stopGroupId: 'GA', lat: 52.4, lon: 16.9 },
      { stopId: 'B', stopName: 'B', stopGroupId: 'GB', lat: 52.41, lon: 16.9 },
      { stopId: 'C', stopName: 'C', stopGroupId: 'GC', lat: 52.42, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R1', shortName: '1', mode: 'bus', color: '525252' },
    ];
    const net = makeSyntheticNetwork(stops, routes, [
      // Wolny kurs: 08:00 -> 08:10 -> 08:30
      {
        tripId: 'SLOW',
        serviceDate: '20261216',
        routeId: 'R1',
        headsign: 'C',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'A',
            stopSequence: 0,
            arrivalTimeS: 28800,
            departureTimeS: 28800,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'B',
            stopSequence: 1,
            arrivalTimeS: 29400,
            departureTimeS: 29400,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'C',
            stopSequence: 2,
            arrivalTimeS: 30600,
            departureTimeS: 30600,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
      // Szybki kurs wyprzedzający: 08:05 -> 08:12 -> 08:20 (odjeżdża później z A, ale przyjeżdża wcześniej do C!)
      {
        tripId: 'FAST',
        serviceDate: '20261216',
        routeId: 'R1',
        headsign: 'C',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'A',
            stopSequence: 0,
            arrivalTimeS: 29100,
            departureTimeS: 29100,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'B',
            stopSequence: 1,
            arrivalTimeS: 29520,
            departureTimeS: 29520,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'C',
            stopSequence: 2,
            arrivalTimeS: 30000,
            departureTimeS: 30000,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
    ]);

    const g = buildPlannerGraph(net);
    expect(g.patternCount).toBe(2);

    const q: PlannerQuery = {
      from: { type: 'stop', stopId: 'A' },
      to: { type: 'stop', stopId: 'C' },
      departAtMs: net.originMs + 28800 * 1000,
    };
    const journeys = planRoutes(g, q);
    assertJourneysConsistent(net, q, journeys);
    expect(journeys).toHaveLength(1);
    expect(journeys[0]!.arriveAtMs).toBe(net.originMs + 30000 * 1000);
    if (journeys[0]!.legs[0]!.kind === 'ride') {
      expect(journeys[0]!.legs[0]!.tripId).toBe('FAST');
    }
  });

  it('obsługuje kurs z pętlą (ten sam słupek występuje dwukrotnie) oraz drop_off_type = 1', () => {
    const stops: RawPlannerStop[] = [
      { stopId: 'A', stopName: 'A', stopGroupId: 'GA', lat: 52.4, lon: 16.9 },
      { stopId: 'B', stopName: 'B', stopGroupId: 'GB', lat: 52.41, lon: 16.9 },
      { stopId: 'C', stopName: 'C', stopGroupId: 'GC', lat: 52.42, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R1', shortName: '10', mode: 'bus', color: '525252' },
    ];
    const net = makeSyntheticNetwork(stops, routes, [
      {
        tripId: 'LOOP',
        serviceDate: '20261216',
        routeId: 'R1',
        headsign: 'Pętla',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'A',
            stopSequence: 0,
            arrivalTimeS: 28800,
            departureTimeS: 28800,
            pickupType: 0,
            dropOffType: 0,
          },
          // Na B pierwszym razem nie wolno wysiadać (dropOffType = 1)
          {
            stopId: 'B',
            stopSequence: 1,
            arrivalTimeS: 29100,
            departureTimeS: 29100,
            pickupType: 0,
            dropOffType: 1,
          },
          {
            stopId: 'C',
            stopSequence: 2,
            arrivalTimeS: 29400,
            departureTimeS: 29400,
            pickupType: 0,
            dropOffType: 0,
          },
          // Drugie odwiedzenie B z dozwolonym wysiadaniem
          {
            stopId: 'B',
            stopSequence: 3,
            arrivalTimeS: 29700,
            departureTimeS: 29700,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
    ]);

    const g = buildPlannerGraph(net);
    const q: PlannerQuery = {
      from: { type: 'stop', stopId: 'A' },
      to: { type: 'stop', stopId: 'B' },
      departAtMs: net.originMs + 28800 * 1000,
    };
    const journeys = planRoutes(g, q);
    assertJourneysConsistent(net, q, journeys);
    expect(journeys).toHaveLength(1);
    expect(journeys[0]!.arriveAtMs).toBe(net.originMs + 29700 * 1000);
    if (journeys[0]!.legs[0]!.kind === 'ride') {
      expect(journeys[0]!.legs[0]!.stops.map((s) => s.stopSequence)).toEqual([0, 1, 2, 3]);
    }
  });

  it('respektuje limit maks. 3 przesiadek (4 rundy) i nie łączy przejść pieszych w łańcuch', () => {
    // 5 odcinków (4 przesiadki) -> brak trasy przy maks. 3 przesiadkach; 4 odcinki (3 przesiadki) -> działa
    const stops: RawPlannerStop[] = [
      { stopId: 'S0', stopName: 'S0', stopGroupId: 'G0', lat: 52.4, lon: 16.9 },
      { stopId: 'S1', stopName: 'S1', stopGroupId: 'G1', lat: 52.41, lon: 16.9 },
      { stopId: 'S2', stopName: 'S2', stopGroupId: 'G2', lat: 52.42, lon: 16.9 },
      { stopId: 'S3', stopName: 'S3', stopGroupId: 'G3', lat: 52.43, lon: 16.9 },
      { stopId: 'S4', stopName: 'S4', stopGroupId: 'G4', lat: 52.44, lon: 16.9 },
      { stopId: 'S5', stopName: 'S5', stopGroupId: 'G5', lat: 52.45, lon: 16.9 },
      // Łańcuch pieszy od S1: W1 (+200 m) -> W2 (+200 m, czyli 400 m od S1 > 300 m)
      { stopId: 'W1', stopName: 'W1', stopGroupId: 'GW1', lat: 52.4118, lon: 16.9 },
      { stopId: 'W2', stopName: 'W2', stopGroupId: 'GW2', lat: 52.4136, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R', shortName: '1', mode: 'bus', color: '525252' },
    ];
    const makeHop = (
      id: string,
      from: string,
      to: string,
      dep: number,
      arr: number,
    ): RawPlannerTrip => ({
      tripId: id,
      serviceDate: '20261216',
      routeId: 'R',
      headsign: to,
      shapeId: null,
      stopTimes: [
        {
          stopId: from,
          stopSequence: 0,
          arrivalTimeS: dep,
          departureTimeS: dep,
          pickupType: 0,
          dropOffType: 0,
        },
        {
          stopId: to,
          stopSequence: 1,
          arrivalTimeS: arr,
          departureTimeS: arr,
          pickupType: 1,
          dropOffType: 0,
        },
      ],
    });

    const net = makeSyntheticNetwork(stops, routes, [
      makeHop('H1', 'S0', 'S1', 28800, 29000),
      makeHop('H2', 'S1', 'S2', 29100, 29300),
      makeHop('H3', 'S2', 'S3', 29400, 29600),
      makeHop('H4', 'S3', 'S4', 29700, 29900),
      makeHop('H5', 'S4', 'S5', 30000, 30200),
      // Kurs z W2 do S5 — osiągalny tylko gdyby połączyć pieszo S1 -> W1 -> W2 (zabronione!)
      makeHop('H_CHAIN', 'W2', 'S5', 31000, 31200),
    ]);

    const g = buildPlannerGraph(net);

    // 3 przesiadki (S0 -> S4): znalezione
    const q4: PlannerQuery = {
      from: { type: 'stop', stopId: 'S0' },
      to: { type: 'stop', stopId: 'S4' },
      departAtMs: net.originMs + 28800 * 1000,
    };
    const j4 = planRoutes(g, q4);
    assertJourneysConsistent(net, q4, j4);
    expect(j4).toHaveLength(1);
    expect(j4[0]!.transfers).toBe(3);

    // 4 przesiadki (S0 -> S5) oraz niedozwolony łańcuch pieszy S1->W1->W2: brak trasy!
    const q5: PlannerQuery = {
      from: { type: 'stop', stopId: 'S0' },
      to: { type: 'stop', stopId: 'S5' },
      departAtMs: net.originMs + 28800 * 1000,
    };
    expect(planRoutes(g, q5)).toEqual([]);
  });

  it('porównanie z przeszukiwaniem wyczerpującym na 5 losowych małych sieciach (250 zapytań, ziarno 99123)', () => {
    const rng = createRng(99123);
    let totalQueries = 0;
    let totalNonEmpty = 0;

    for (let netIdx = 0; netIdx < 5; netIdx += 1) {
      const stopCount = 10 + Math.floor(rng() * 5);
      const stops: RawPlannerStop[] = [];
      for (let i = 0; i < stopCount; i += 1) {
        // Rozmieszczenie w kwadracie ok. 1,5 km x 1,5 km, żeby było dużo par <= 300 m i > 300 m
        stops.push({
          stopId: `N${netIdx}_S${i}`,
          stopName: `Stop ${i}`,
          stopGroupId: `G${Math.floor(i / 2)}`,
          lat: 52.4 + (rng() - 0.5) * 0.014,
          lon: 16.9 + (rng() - 0.5) * 0.022,
        });
      }

      const routes: RawPlannerRoute[] = [
        { routeId: 'R0', shortName: '10', mode: 'tram', color: 'D0006F' },
        { routeId: 'R1', shortName: '20', mode: 'bus', color: '003594' },
        { routeId: 'R2', shortName: '30', mode: 'bus', color: '525252' },
      ];

      const trips: RawPlannerTrip[] = [];
      const tripCount = 35 + Math.floor(rng() * 20);
      for (let t = 0; t < tripCount; t += 1) {
        const len = 2 + Math.floor(rng() * 5);
        // Celowo dopuszczamy powtórzenia słupków (pętle) i różne prędkości (wyprzedzanie)
        const baseDep = 28800 + Math.floor(rng() * 7200);
        const speedStep = 120 + Math.floor(rng() * 300);
        const stopTimes = [];
        let curTime = baseDep;
        for (let p = 0; p < len; p += 1) {
          const sIdx = Math.floor(rng() * stopCount);
          const dwell = rng() < 0.2 ? 30 : 0;
          const pickupRoll = rng();
          const dropRoll = rng();
          stopTimes.push({
            stopId: stops[sIdx]!.stopId,
            stopSequence: p,
            arrivalTimeS: curTime,
            departureTimeS: curTime + dwell,
            pickupType: pickupRoll < 0.15 ? 1 : pickupRoll < 0.4 ? 3 : 0,
            dropOffType: dropRoll < 0.15 ? 1 : dropRoll < 0.4 ? 3 : 0,
          });
          curTime += dwell + speedStep + Math.floor(rng() * 120);
        }
        trips.push({
          tripId: `N${netIdx}_T${t}`,
          serviceDate: '20261216',
          routeId: routes[t % routes.length]!.routeId,
          headsign: `Dest ${t}`,
          shapeId: null,
          stopTimes,
        });
      }

      const net = makeSyntheticNetwork(stops, routes, trips);
      const g = buildPlannerGraph(net);

      for (let qIdx = 0; qIdx < 50; qIdx += 1) {
        const fromStop = stops[Math.floor(rng() * stopCount)]!;
        const toStop = stops[Math.floor(rng() * stopCount)]!;
        const usePointFrom = rng() < 0.3;
        const usePointTo = rng() < 0.3;
        const departS = 28800 + Math.floor(rng() * 6000);

        const query: PlannerQuery = {
          from: usePointFrom
            ? {
                type: 'point',
                lat: fromStop.lat + (rng() - 0.5) * 0.006,
                lon: fromStop.lon + (rng() - 0.5) * 0.009,
              }
            : { type: 'stop', stopId: fromStop.stopId },
          to: usePointTo
            ? {
                type: 'point',
                lat: toStop.lat + (rng() - 0.5) * 0.006,
                lon: toStop.lon + (rng() - 0.5) * 0.009,
              }
            : { type: 'stop', stopId: toStop.stopId },
          departAtMs: net.originMs + departS * 1000,
        };

        const actual = planRoutes(g, query);
        assertJourneysConsistent(net, query, actual);

        const expected = exhaustiveOracle(net, query);
        expect(
          actual.map((j) => ({
            transfers: j.transfers,
            arriveAtMs: j.arriveAtMs,
            departAtMs: j.departAtMs,
          })),
        ).toEqual(expected);

        totalQueries += 1;
        if (actual.length > 0) {
          totalNonEmpty += 1;
        }
      }
    }

    expect(totalQueries).toBe(250);
    expect(totalNonEmpty).toBeGreaterThan(100);
  });

  it('wybiera bliższy przystanek wsiadania tego samego kursu przy starcie z punktu (<= 800 m)', () => {
    // Punkt startu leży ~50 m od NEAR i ~600 m od FAR; ten sam kurs najpierw staje na FAR, potem na NEAR
    const stops: RawPlannerStop[] = [
      { stopId: 'FAR', stopName: 'Daleki', stopGroupId: 'GF', lat: 52.4054, lon: 16.9 },
      { stopId: 'NEAR', stopName: 'Bliski', stopGroupId: 'GN', lat: 52.4004, lon: 16.9 },
      { stopId: 'DEST', stopName: 'Cel', stopGroupId: 'GD', lat: 52.42, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R1', shortName: '222', mode: 'bus', color: '525252' },
    ];
    const net = makeSyntheticNetwork(stops, routes, [
      {
        tripId: 'T_LINE_222',
        serviceDate: '20261216',
        routeId: 'R1',
        headsign: 'Cel',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'FAR',
            stopSequence: 0,
            arrivalTimeS: 29500,
            departureTimeS: 29500,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'NEAR',
            stopSequence: 1,
            arrivalTimeS: 29620,
            departureTimeS: 29620,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'DEST',
            stopSequence: 2,
            arrivalTimeS: 30000,
            departureTimeS: 30000,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
    ]);

    const g = buildPlannerGraph(net);
    const query: PlannerQuery = {
      from: { type: 'point', lat: 52.4, lon: 16.9 },
      to: { type: 'stop', stopId: 'DEST' },
      departAtMs: net.originMs + 28800 * 1000,
    };

    const journeys = planRoutes(g, query);
    assertJourneysConsistent(net, query, journeys);

    expect(journeys).toHaveLength(1);
    const j = journeys[0]!;
    expect(j.legs).toHaveLength(2);
    expect(j.legs[0]!.kind).toBe('walk');
    expect(j.legs[1]!.kind).toBe('ride');
    if (j.legs[0]!.kind === 'walk' && j.legs[1]!.kind === 'ride') {
      expect(j.legs[0]!.toStopId).toBe('NEAR');
      expect(j.legs[1]!.fromStopId).toBe('NEAR');
      expect(j.legs[1]!.stops.map((s) => s.stopId)).toEqual(['NEAR', 'DEST']);
    }
  });

  it('unika zbędnego przejścia pieszego przy przesiadce, gdy kolejny kurs staje też na słupku wysiadania', () => {
    // Kurs 1 dowozi na S_ALIGHT. Kurs 2 najpierw staje na S_WALK (~200 m od S_ALIGHT), a potem na S_ALIGHT.
    const stops: RawPlannerStop[] = [
      { stopId: 'S_START', stopName: 'Start', stopGroupId: 'GS', lat: 52.39, lon: 16.9 },
      { stopId: 'S_ALIGHT', stopName: 'Przesiadka', stopGroupId: 'GA', lat: 52.4, lon: 16.9 },
      { stopId: 'S_WALK', stopName: 'Obok', stopGroupId: 'GW', lat: 52.4018, lon: 16.9 },
      { stopId: 'S_END', stopName: 'Koniec', stopGroupId: 'GE', lat: 52.42, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'R1', shortName: '1', mode: 'bus', color: '525252' },
      { routeId: 'R2', shortName: '598', mode: 'bus', color: '003594' },
    ];
    const net = makeSyntheticNetwork(stops, routes, [
      {
        tripId: 'LEG1',
        serviceDate: '20261216',
        routeId: 'R1',
        headsign: 'Przesiadka',
        shapeId: null,
        stopTimes: [
          {
            stopId: 'S_START',
            stopSequence: 0,
            arrivalTimeS: 28800,
            departureTimeS: 28800,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'S_ALIGHT',
            stopSequence: 1,
            arrivalTimeS: 29100,
            departureTimeS: 29100,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
      {
        tripId: 'LEG2_598',
        serviceDate: '20261216',
        routeId: 'R2',
        headsign: 'Koniec',
        shapeId: null,
        stopTimes: [
          // Czas 29500 > 29100 + 60 + walk(~217 s), więc oba słupki są osiągalne
          {
            stopId: 'S_WALK',
            stopSequence: 0,
            arrivalTimeS: 29500,
            departureTimeS: 29500,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'S_ALIGHT',
            stopSequence: 1,
            arrivalTimeS: 29620,
            departureTimeS: 29620,
            pickupType: 0,
            dropOffType: 0,
          },
          {
            stopId: 'S_END',
            stopSequence: 2,
            arrivalTimeS: 30000,
            departureTimeS: 30000,
            pickupType: 1,
            dropOffType: 0,
          },
        ],
      },
    ]);

    const g = buildPlannerGraph(net);
    const query: PlannerQuery = {
      from: { type: 'stop', stopId: 'S_START' },
      to: { type: 'stop', stopId: 'S_END' },
      departAtMs: net.originMs + 28800 * 1000,
    };

    const journeys = planRoutes(g, query);
    assertJourneysConsistent(net, query, journeys);

    expect(journeys).toHaveLength(1);
    const j = journeys[0]!;
    expect(j.transfers).toBe(1);
    expect(j.walkM).toBe(0);
    expect(j.legs).toHaveLength(2);
    expect(j.legs[0]!.kind).toBe('ride');
    expect(j.legs[1]!.kind).toBe('ride');
    if (j.legs[1]!.kind === 'ride') {
      expect(j.legs[1]!.fromStopId).toBe('S_ALIGHT');
      expect(j.legs[1]!.stops.map((s) => s.stopId)).toEqual(['S_ALIGHT', 'S_END']);
    }
  });

  it('T25: wybiera najpóźniejsze wyjście z punktu (z uwzględnieniem dojścia pieszego) i respektuje bufor 60 s na przesiadce', () => {
    // Punkt startu leży ~50 m od S_NEAR (walk ~55 s) i ~400 m od S_FAR (walk ~434 s).
    // Kurs F1 z S_NEAR: 08:02 -> B 08:12 (wyjście z punktu ~08:01:05)
    // Kurs F2 z S_NEAR: 08:15 -> B 08:25 (wyjście z punktu ~08:14:05) — zostawia 60 s zapasu na M1 (08:26)!
    // Kurs F3 z S_NEAR: 08:16 -> B 08:25:01 (wyjście ~08:15:05) — zostawia tylko 59 s na M1 -> NIE WOLNO wybrać!
    // Kurs F_FAR z S_FAR: 08:18 -> B 08:25 (wyjście ~08:10:46 < 08:14:05, mimo późniejszego odjazdu pojazdu!)
    const stops: RawPlannerStop[] = [
      { stopId: 'S_NEAR', stopName: 'Bliski', stopGroupId: 'GN', lat: 52.40045, lon: 16.9 },
      { stopId: 'S_FAR', stopName: 'Daleki', stopGroupId: 'GF', lat: 52.4036, lon: 16.9 },
      { stopId: 'B', stopName: 'Węzeł', stopGroupId: 'GB', lat: 52.415, lon: 16.9 },
      { stopId: 'C', stopName: 'Cel', stopGroupId: 'GC', lat: 52.43, lon: 16.9 },
    ];
    const routes: RawPlannerRoute[] = [
      { routeId: 'RF', shortName: '10', mode: 'bus', color: '003594' },
      { routeId: 'RM', shortName: '20', mode: 'tram', color: 'D0006F' },
    ];

    const makeTrip = (
      id: string,
      routeId: string,
      from: string,
      to: string,
      depS: number,
      arrS: number,
    ): RawPlannerTrip => ({
      tripId: id,
      serviceDate: '20261216',
      routeId,
      headsign: to,
      shapeId: null,
      stopTimes: [
        {
          stopId: from,
          stopSequence: 0,
          arrivalTimeS: depS,
          departureTimeS: depS,
          pickupType: 0,
          dropOffType: 0,
        },
        {
          stopId: to,
          stopSequence: 1,
          arrivalTimeS: arrS,
          departureTimeS: arrS,
          pickupType: 1,
          dropOffType: 0,
        },
      ],
    });

    const net = makeSyntheticNetwork(stops, routes, [
      makeTrip('F1', 'RF', 'S_NEAR', 'B', 8 * 3600 + 2 * 60, 8 * 3600 + 12 * 60),
      makeTrip('F2_OPT', 'RF', 'S_NEAR', 'B', 8 * 3600 + 15 * 60, 8 * 3600 + 25 * 60),
      makeTrip('F3_TOO_TIGHT', 'RF', 'S_NEAR', 'B', 8 * 3600 + 16 * 60, 8 * 3600 + 25 * 60 + 1),
      makeTrip('F_FAR', 'RF', 'S_FAR', 'B', 8 * 3600 + 18 * 60, 8 * 3600 + 25 * 60),
      makeTrip('M1', 'RM', 'B', 'C', 8 * 3600 + 26 * 60, 8 * 3600 + 40 * 60),
    ]);

    const g = buildPlannerGraph(net);
    const query: PlannerQuery = {
      from: { type: 'point', lat: 52.4, lon: 16.9 },
      to: { type: 'stop', stopId: 'C' },
      departAtMs: net.originMs + 8 * 3600 * 1000,
    };

    const journeys = planRoutes(g, query);
    assertJourneysConsistent(net, query, journeys);

    const expected = exhaustiveOracle(net, query);
    expect(
      journeys.map((j) => ({
        transfers: j.transfers,
        arriveAtMs: j.arriveAtMs,
        departAtMs: j.departAtMs,
      })),
    ).toEqual(expected);

    expect(journeys).toHaveLength(1);
    const ride1 = journeys[0]!.legs[1]!;
    expect(ride1.kind).toBe('ride');
    if (ride1.kind === 'ride') {
      expect(ride1.tripId).toBe('F2_OPT');
    }
  });
});
