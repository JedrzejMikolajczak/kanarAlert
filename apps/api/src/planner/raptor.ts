import { querySpatialGrid } from './graph';
import type { OverlaySubPattern, PlannerOverlay } from './overlay';
import {
  INF_TIME,
  MAX_ACCESS_EGRESS_WALK_M,
  MAX_TRANSFERS,
  MIN_TRANSFER_TIME_S,
  computeWalkMetrics,
  type PlannerEndpoint,
  type PlannerGraph,
  type PlannerJourney,
  type PlannerLeg,
  type PlannerQuery,
  type PlannerRideLeg,
  type PlannerStopVisit,
  type PlannerWalkLeg,
} from './types';

interface ResolvedAccessStop {
  stopIdx: number;
  walkDistanceM: number;
  walkTimeS: number;
}

interface PatternView {
  basePatternIdx: number;
  stopOff: number;
  sCount: number;
  canBoardOff: number;
  canBoard: Uint8Array;
  canAlight: Uint8Array;
  timeOff: number;
  arrTimes: Int32Array;
  depTimes: Int32Array;
  sub: OverlaySubPattern | null;
}

function resolvePatternView(
  graph: PlannerGraph,
  overlay: PlannerOverlay | undefined,
  patternIdx: number,
  subPatternIdx: number,
): PatternView {
  const stopOff = graph.patternStopOffset[patternIdx]!;
  const sCount = graph.patternStopCount[patternIdx]!;
  if (subPatternIdx >= 0 && overlay) {
    const sub = overlay.subPatterns[subPatternIdx]!;
    return {
      basePatternIdx: patternIdx,
      stopOff,
      sCount,
      canBoardOff: 0,
      canBoard: sub.canBoard,
      canAlight: sub.canAlight,
      timeOff: 0,
      arrTimes: sub.arrTimes,
      depTimes: sub.depTimes,
      sub,
    };
  }
  return {
    basePatternIdx: patternIdx,
    stopOff,
    sCount,
    canBoardOff: stopOff,
    canBoard: graph.patternCanBoard,
    canAlight: graph.patternCanAlight,
    timeOff: graph.patternTimeOffset[patternIdx]!,
    arrTimes: graph.arrTimes,
    depTimes: graph.depTimes,
    sub: null,
  };
}

function resolveEndpointStops(
  graph: PlannerGraph,
  endpoint: PlannerEndpoint,
): ResolvedAccessStop[] {
  if (endpoint.type === 'stop') {
    const idx = graph.stopIdToIdx.get(endpoint.stopId);
    if (idx === undefined) {
      return [];
    }
    return [{ stopIdx: idx, walkDistanceM: 0, walkTimeS: 0 }];
  }

  if (endpoint.type === 'stopGroup') {
    const idxs = graph.stopGroupToStopIdxs.get(endpoint.stopGroupId);
    if (!idxs || idxs.length === 0) {
      return [];
    }
    const out: ResolvedAccessStop[] = new Array(idxs.length);
    for (let i = 0; i < idxs.length; i += 1) {
      out[i] = { stopIdx: idxs[i]!, walkDistanceM: 0, walkTimeS: 0 };
    }
    return out;
  }

  const nearby = querySpatialGrid(graph, endpoint.lat, endpoint.lon, MAX_ACCESS_EGRESS_WALK_M);
  const out: ResolvedAccessStop[] = new Array(nearby.length);
  for (let i = 0; i < nearby.length; i += 1) {
    const item = nearby[i]!;
    const metrics = computeWalkMetrics(item.straightDistanceM);
    out[i] = {
      stopIdx: item.stopIdx,
      walkDistanceM: metrics.distanceM,
      walkTimeS: metrics.durationS,
    };
  }
  return out;
}

/**
 * Wyszukiwanie binarne: najmniejszy indeks `t` w `[0, hiExclusive - 1]`,
 * dla którego `depTimes[timeOff + t * sCount + pos] >= readyTimeS`.
 * Zwraca `-1`, jeśli brak takiego kursu.
 */
function findEarliestTrip(
  depTimes: Int32Array,
  timeOff: number,
  sCount: number,
  pos: number,
  hiExclusive: number,
  readyTimeS: number,
): number {
  if (hiExclusive <= 0) {
    return -1;
  }
  const lastDep = depTimes[timeOff + (hiExclusive - 1) * sCount + pos]!;
  if (lastDep < readyTimeS) {
    return -1;
  }
  let lo = 0;
  let hi = hiExclusive - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (depTimes[timeOff + mid * sCount + pos]! >= readyTimeS) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
}

/**
 * Wyszukiwanie binarne: największy indeks `t` w `[loInclusive, tCount - 1]`,
 * dla którego `arrTimes[timeOff + t * sCount + pos] <= limitTimeS`.
 * Zwraca `-1`, jeśli brak takiego kursu.
 */
function findLatestTrip(
  arrTimes: Int32Array,
  timeOff: number,
  sCount: number,
  pos: number,
  loInclusive: number,
  tCount: number,
  limitTimeS: number,
): number {
  if (loInclusive >= tCount) {
    return -1;
  }
  const firstArr = arrTimes[timeOff + loInclusive * sCount + pos]!;
  if (firstArr > limitTimeS) {
    return -1;
  }
  let lo = loInclusive;
  let hi = tCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (arrTimes[timeOff + mid * sCount + pos]! <= limitTimeS) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

const NEG_INF_TIME = -INF_TIME;

/**
 * Czysta funkcja wyszukiwania połączeń algorytmem RAPTOR.
 * Zwraca zbiór Pareto-optymalnych połączeń w kryteriach `(arriveAtMs, transfers)`,
 * gdzie każde połączenie ma najpóźniejszy możliwy czas wyjścia (`>= query.departAtMs`)
 * dla swojego czasu przyjazdu i liczby przesiadek.
 * Gdy podano `overlay`, wyszukuje po przewidywanych czasach z nakładki RT (z zachowaniem FIFO).
 */
export function planRoutes(
  graph: PlannerGraph,
  query: PlannerQuery,
  overlay?: PlannerOverlay,
): PlannerJourney[] {
  const stopCount = graph.stopCount;
  if (stopCount === 0 || graph.patternCount === 0) {
    return [];
  }

  const activeOverlay = overlay && overlay.hasOverrides ? overlay : undefined;
  const maxTransfers = Math.max(0, Math.min(MAX_TRANSFERS, query.maxTransfers ?? MAX_TRANSFERS));
  const maxRounds = maxTransfers + 1;

  const accessStops = resolveEndpointStops(graph, query.from);
  const egressStops = resolveEndpointStops(graph, query.to);
  if (accessStops.length === 0 || egressStops.length === 0) {
    return [];
  }

  const departAtS = Math.ceil((query.departAtMs - graph.originMs) / 1000);

  // Tablice rund:
  // - tauRide[k][s]: najwcześniejszy przyjazd przejazdem w rundzie k (k = 1..maxRounds)
  // - boardReady[k][s]: najwcześniejszy czas gotowości do wsiadania po rundzie k (k = 0..maxRounds)
  const tauRide: Int32Array[] = new Array(maxRounds + 1);
  const boardReady: Int32Array[] = new Array(maxRounds + 1);
  const predPattern: Int32Array[] = new Array(maxRounds + 1);
  const predSubPattern: Int32Array[] = new Array(maxRounds + 1);
  const predLocalTrip: Int32Array[] = new Array(maxRounds + 1);
  const predBoardPos: Int32Array[] = new Array(maxRounds + 1);
  const predAlightPos: Int32Array[] = new Array(maxRounds + 1);

  for (let k = 0; k <= maxRounds; k += 1) {
    tauRide[k] = new Int32Array(stopCount).fill(INF_TIME);
    boardReady[k] = new Int32Array(stopCount).fill(INF_TIME);
    if (k >= 1) {
      predPattern[k] = new Int32Array(stopCount).fill(-1);
      predSubPattern[k] = new Int32Array(stopCount).fill(-1);
      predLocalTrip[k] = new Int32Array(stopCount).fill(-1);
      predBoardPos[k] = new Int32Array(stopCount).fill(-1);
      predAlightPos[k] = new Int32Array(stopCount).fill(-1);
    }
  }

  const bestRide = new Int32Array(stopCount).fill(INF_TIME);
  const bestBoardReady = new Int32Array(stopCount).fill(INF_TIME);

  const accessWalkDistM = new Int32Array(stopCount);
  const accessWalkTimeS = new Int32Array(stopCount);
  const egressWalkDistM = new Int32Array(stopCount);
  const egressWalkTimeS = new Int32Array(stopCount).fill(-1);

  for (let i = 0; i < egressStops.length; i += 1) {
    const e = egressStops[i]!;
    egressWalkTimeS[e.stopIdx] = e.walkTimeS;
    egressWalkDistM[e.stopIdx] = e.walkDistanceM;
  }

  // Runda 0: dojście początkowe (bez 60 s bufora przesiadkowego)
  let markedStops: number[] = [];
  const boardReady0 = boardReady[0]!;
  for (let i = 0; i < accessStops.length; i += 1) {
    const a = accessStops[i]!;
    const ready = departAtS + a.walkTimeS;
    if (ready < boardReady0[a.stopIdx]!) {
      boardReady0[a.stopIdx] = ready;
      bestBoardReady[a.stopIdx] = ready;
      accessWalkDistM[a.stopIdx] = a.walkDistanceM;
      accessWalkTimeS[a.stopIdx] = a.walkTimeS;
      markedStops.push(a.stopIdx);
    }
  }
  markedStops.sort((a, b) => a - b);

  // Struktury pomocnicze wielokrotnego użytku między rundami
  const patternMinPos = new Int32Array(graph.patternCount).fill(-1);
  const improvedRideFlag = new Int32Array(stopCount);
  const markedNextFlag = new Int32Array(stopCount);

  let bestTargetArrival = INF_TIME;
  const roundTargetArrival = new Int32Array(maxRounds + 1).fill(INF_TIME);
  const roundTargetStop = new Int32Array(maxRounds + 1).fill(-1);

  const {
    stopPatternOffset,
    stopPatternIdx,
    stopPatternPos,
    patternStopOffset,
    patternStopCount,
    patternStops,
    patternCanBoard,
    patternCanAlight,
    patternTripCount,
    patternTimeOffset,
    arrTimes,
    depTimes,
    footpathOffset,
    footpathTarget,
    footpathWalkTimeS,
  } = graph;

  for (let k = 1; k <= maxRounds; k += 1) {
    if (markedStops.length === 0) {
      break;
    }

    const prevBoardReady = boardReady[k - 1]!;
    const curTauRide = tauRide[k]!;
    const curPredPattern = predPattern[k]!;
    const curPredSubPattern = predSubPattern[k]!;
    const curPredLocalTrip = predLocalTrip[k]!;
    const curPredBoardPos = predBoardPos[k]!;
    const curPredAlightPos = predAlightPos[k]!;

    // 1. Zbierz wzorce osiągalne z oznaczonych słupków (najwcześniejsza pozycja w każdym wzorcu)
    const queuedPatterns: number[] = [];
    for (let i = 0; i < markedStops.length; i += 1) {
      const s = markedStops[i]!;
      const spStart = stopPatternOffset[s]!;
      const spEnd = stopPatternOffset[s + 1]!;
      for (let idx = spStart; idx < spEnd; idx += 1) {
        const p = stopPatternIdx[idx]!;
        const pos = stopPatternPos[idx]!;
        if (patternCanBoard[patternStopOffset[p]! + pos] !== 1) {
          continue;
        }
        const prevPos = patternMinPos[p]!;
        if (prevPos === -1) {
          patternMinPos[p] = pos;
          queuedPatterns.push(p);
        } else if (pos < prevPos) {
          patternMinPos[p] = pos;
        }
      }
    }

    queuedPatterns.sort((a, b) => a - b);

    // 2. Skanowanie wzorców w rundzie k
    const improvedRideStops: number[] = [];

    const scanForward = (
      p: number,
      subIdx: number,
      startPos: number,
      stopOff: number,
      sCount: number,
      tCount: number,
      timeOff: number,
      maskOff: number,
      canBoardArr: Uint8Array,
      canAlightArr: Uint8Array,
      arrArr: Int32Array,
      depArr: Int32Array,
    ): void => {
      if (tCount <= 0) {
        return;
      }
      let activeTrip = -1;
      let boardPos = -1;

      for (let pos = startPos; pos < sCount; pos += 1) {
        const s = patternStops[stopOff + pos]!;

        // Krok A: wysiadanie z aktywnego kursu
        if (activeTrip !== -1 && canAlightArr[maskOff + pos] === 1) {
          const arr = arrArr[timeOff + activeTrip * sCount + pos]!;
          if (arr < bestRide[s]! && arr < bestTargetArrival) {
            curTauRide[s] = arr;
            bestRide[s] = arr;
            curPredPattern[s] = p;
            curPredSubPattern[s] = subIdx;
            curPredLocalTrip[s] = activeTrip;
            curPredBoardPos[s] = boardPos;
            curPredAlightPos[s] = pos;

            if (improvedRideFlag[s] !== k) {
              improvedRideFlag[s] = k;
              improvedRideStops.push(s);
            }

            const egWalk = egressWalkTimeS[s]!;
            if (egWalk >= 0) {
              const candTarget = arr + egWalk;
              if (candTarget < bestTargetArrival) {
                bestTargetArrival = candTarget;
              }
            }
          }
        }

        // Krok B: wsiadanie na podstawie etykiet z POPRZEDNIEJ rundy (k - 1)
        if (canBoardArr[maskOff + pos] === 1) {
          const ready = prevBoardReady[s]!;
          if (ready < INF_TIME) {
            if (activeTrip === -1) {
              const found = findEarliestTrip(depArr, timeOff, sCount, pos, tCount, ready);
              if (found !== -1) {
                activeTrip = found;
                boardPos = pos;
              }
            } else if (ready <= depArr[timeOff + activeTrip * sCount + pos]!) {
              const earlier = findEarliestTrip(depArr, timeOff, sCount, pos, activeTrip, ready);
              if (earlier !== -1) {
                activeTrip = earlier;
                boardPos = pos;
              }
            }
          }
        }
      }
    };

    for (let qi = 0; qi < queuedPatterns.length; qi += 1) {
      const p = queuedPatterns[qi]!;
      const startPos = patternMinPos[p]!;
      patternMinPos[p] = -1;

      const stopOff = patternStopOffset[p]!;
      const sCount = patternStopCount[p]!;

      const overrideStart = activeOverlay ? activeOverlay.patternOverrideStart[p]! : -1;
      if (overrideStart === -1) {
        scanForward(
          p,
          -1,
          startPos,
          stopOff,
          sCount,
          patternTripCount[p]!,
          patternTimeOffset[p]!,
          stopOff,
          patternCanBoard,
          patternCanAlight,
          arrTimes,
          depTimes,
        );
      } else {
        const overrideEnd = activeOverlay!.patternOverrideEnd[p]!;
        for (let subIdx = overrideStart; subIdx < overrideEnd; subIdx += 1) {
          const sub = activeOverlay!.subPatterns[subIdx]!;
          scanForward(
            p,
            subIdx,
            startPos,
            stopOff,
            sCount,
            sub.tripCount,
            0,
            0,
            sub.canBoard,
            sub.canAlight,
            sub.arrTimes,
            sub.depTimes,
          );
        }
      }
    }

    // Wyznacz najlepszy cel osiągnięty dokładnie w rundzie k (deterministycznie po stopIdx)
    let bestRoundArr = INF_TIME;
    let bestRoundStop = -1;
    for (let i = 0; i < egressStops.length; i += 1) {
      const e = egressStops[i]!;
      const rideArr = curTauRide[e.stopIdx]!;
      if (rideArr < INF_TIME) {
        const totalArr = rideArr + e.walkTimeS;
        if (totalArr < bestRoundArr) {
          bestRoundArr = totalArr;
          bestRoundStop = e.stopIdx;
        }
      }
    }
    roundTargetArrival[k] = bestRoundArr;
    roundTargetStop[k] = bestRoundStop;
    if (bestRoundArr < bestTargetArrival) {
      bestTargetArrival = bestRoundArr;
    }

    // 3. Przesiadki po przejazdach rundy k (bez łączenia przejść pieszych w łańcuch)
    if (k === maxRounds || improvedRideStops.length === 0) {
      break;
    }

    improvedRideStops.sort((a, b) => a - b);

    const curBoardReady = boardReady[k]!;
    const nextMarked: number[] = [];

    for (let i = 0; i < improvedRideStops.length; i += 1) {
      const u = improvedRideStops[i]!;
      const arrU = curTauRide[u]!;

      // Przesiadka na tym samym słupku: +60 s
      const sameReady = arrU + MIN_TRANSFER_TIME_S;
      if (sameReady < bestBoardReady[u]! && sameReady < bestTargetArrival) {
        curBoardReady[u] = sameReady;
        bestBoardReady[u] = sameReady;
        if (markedNextFlag[u] !== k) {
          markedNextFlag[u] = k;
          nextMarked.push(u);
        }
      }

      // Przesiadka na inny słupek (<= 300 m w linii prostej): +60 s + czas dojścia
      const fpStart = footpathOffset[u]!;
      const fpEnd = footpathOffset[u + 1]!;
      for (let fp = fpStart; fp < fpEnd; fp += 1) {
        const v = footpathTarget[fp]!;
        const walkTime = footpathWalkTimeS[fp]!;
        const footReady = arrU + MIN_TRANSFER_TIME_S + walkTime;
        if (footReady < bestBoardReady[v]! && footReady < bestTargetArrival) {
          curBoardReady[v] = footReady;
          bestBoardReady[v] = footReady;
          if (markedNextFlag[v] !== k) {
            markedNextFlag[v] = k;
            nextMarked.push(v);
          }
        }
      }
    }

    nextMarked.sort((a, b) => a - b);
    markedStops = nextMarked;
  }

  // 4. Filtracja Pareto po (arriveAtMs, transfers) oraz wsteczny przebieg RAPTOR
  // wyznaczający najpóźniejsze możliwe wyjście dla każdej pary (arriveAt, transfers)
  const journeys: PlannerJourney[] = [];
  let minPrevArrival = INF_TIME;

  for (let k = 1; k <= maxRounds; k += 1) {
    const arrS = roundTargetArrival[k]!;
    const targetStop = roundTargetStop[k]!;
    if (arrS >= minPrevArrival || targetStop === -1) {
      continue;
    }
    minPrevArrival = arrS;

    const latestJourney = findLatestDepartureJourney(
      graph,
      activeOverlay,
      query,
      k,
      arrS,
      departAtS,
      accessStops,
      egressStops,
      egressWalkDistM,
      egressWalkTimeS,
    );
    if (latestJourney) {
      journeys.push(latestJourney);
    } else {
      journeys.push(
        reconstructJourney(
          graph,
          activeOverlay,
          query,
          k,
          targetStop,
          tauRide,
          boardReady0,
          predPattern,
          predSubPattern,
          predLocalTrip,
          predBoardPos,
          predAlightPos,
          accessWalkDistM,
          accessWalkTimeS,
          egressWalkDistM,
          egressWalkTimeS,
        ),
      );
    }
  }

  return journeys;
}

/**
 * Wsteczny przebieg RAPTOR dla ustalonego czasu przyjazdu `targetArrS` i dokładnie `rounds` przejazdów.
 * Wyznacza połączenie o najpóźniejszym możliwym czasie wyjścia (`>= departAtS`),
 * zachowując ten sam czas przyjazdu (`<= targetArrS`), liczbę przesiadek i wszystkie reguły przesiadek.
 */
function findLatestDepartureJourney(
  graph: PlannerGraph,
  overlay: PlannerOverlay | undefined,
  query: PlannerQuery,
  rounds: number,
  targetArrS: number,
  departAtS: number,
  accessStops: readonly ResolvedAccessStop[],
  egressStops: readonly ResolvedAccessStop[],
  egressWalkDistM: Int32Array,
  egressWalkTimeS: Int32Array,
): PlannerJourney | null {
  const stopCount = graph.stopCount;

  const alightLimit: Int32Array[] = new Array(rounds + 1);
  const tauBoard: Int32Array[] = new Array(rounds + 1);
  const predPattern: Int32Array[] = new Array(rounds + 1);
  const predSubPattern: Int32Array[] = new Array(rounds + 1);
  const predLocalTrip: Int32Array[] = new Array(rounds + 1);
  const predBoardPos: Int32Array[] = new Array(rounds + 1);
  const predAlightPos: Int32Array[] = new Array(rounds + 1);

  for (let r = 0; r <= rounds; r += 1) {
    alightLimit[r] = new Int32Array(stopCount).fill(NEG_INF_TIME);
    if (r >= 1) {
      tauBoard[r] = new Int32Array(stopCount).fill(NEG_INF_TIME);
      predPattern[r] = new Int32Array(stopCount).fill(-1);
      predSubPattern[r] = new Int32Array(stopCount).fill(-1);
      predLocalTrip[r] = new Int32Array(stopCount).fill(-1);
      predBoardPos[r] = new Int32Array(stopCount).fill(-1);
      predAlightPos[r] = new Int32Array(stopCount).fill(-1);
    }
  }

  const bestBoardDep = new Int32Array(stopCount).fill(NEG_INF_TIME);
  const bestAlightLimit = new Int32Array(stopCount).fill(NEG_INF_TIME);

  const alightLimit0 = alightLimit[0]!;
  let markedStops: number[] = [];
  for (let i = 0; i < egressStops.length; i += 1) {
    const e = egressStops[i]!;
    const limit = targetArrS - e.walkTimeS;
    if (limit > alightLimit0[e.stopIdx]! && limit >= departAtS) {
      alightLimit0[e.stopIdx] = limit;
      bestAlightLimit[e.stopIdx] = limit;
      markedStops.push(e.stopIdx);
    }
  }
  markedStops.sort((a, b) => a - b);

  const patternMaxPos = new Int32Array(graph.patternCount).fill(-1);
  const improvedBoardFlag = new Int32Array(stopCount);
  const markedNextFlag = new Int32Array(stopCount);

  const {
    stopPatternOffset,
    stopPatternIdx,
    stopPatternPos,
    patternStopOffset,
    patternStopCount,
    patternStops,
    patternCanBoard,
    patternCanAlight,
    patternTripCount,
    patternTimeOffset,
    arrTimes,
    depTimes,
    footpathOffset,
    footpathTarget,
    footpathWalkTimeS,
  } = graph;

  for (let r = 1; r <= rounds; r += 1) {
    if (markedStops.length === 0) {
      break;
    }

    const prevAlightLimit = alightLimit[r - 1]!;
    const curTauBoard = tauBoard[r]!;
    const curPredPattern = predPattern[r]!;
    const curPredSubPattern = predSubPattern[r]!;
    const curPredLocalTrip = predLocalTrip[r]!;
    const curPredBoardPos = predBoardPos[r]!;
    const curPredAlightPos = predAlightPos[r]!;

    // 1. Zbierz wzorce z oznaczonych słupków wysiadania (najpóźniejsza pozycja w każdym wzorcu)
    const queuedPatterns: number[] = [];
    for (let i = 0; i < markedStops.length; i += 1) {
      const s = markedStops[i]!;
      const spStart = stopPatternOffset[s]!;
      const spEnd = stopPatternOffset[s + 1]!;
      for (let idx = spStart; idx < spEnd; idx += 1) {
        const p = stopPatternIdx[idx]!;
        const pos = stopPatternPos[idx]!;
        if (patternCanAlight[patternStopOffset[p]! + pos] !== 1) {
          continue;
        }
        const prevPos = patternMaxPos[p]!;
        if (prevPos === -1) {
          patternMaxPos[p] = pos;
          queuedPatterns.push(p);
        } else if (pos > prevPos) {
          patternMaxPos[p] = pos;
        }
      }
    }

    queuedPatterns.sort((a, b) => a - b);

    // 2. Skanowanie wzorców wstecz w rundzie r
    const improvedBoardStops: number[] = [];

    const scanBackward = (
      p: number,
      subIdx: number,
      endPos: number,
      stopOff: number,
      sCount: number,
      tCount: number,
      timeOff: number,
      maskOff: number,
      canBoardArr: Uint8Array,
      canAlightArr: Uint8Array,
      arrArr: Int32Array,
      depArr: Int32Array,
    ): void => {
      if (tCount <= 0) {
        return;
      }
      let activeTrip = -1;
      let alightPos = -1;

      for (let pos = endPos; pos >= 0; pos -= 1) {
        const s = patternStops[stopOff + pos]!;

        // Krok A: wsiadanie do aktywnego kursu (wyjście z pojazdu w czasie wstecznym)
        if (activeTrip !== -1 && canBoardArr[maskOff + pos] === 1) {
          const dep = depArr[timeOff + activeTrip * sCount + pos]!;
          if (dep > bestBoardDep[s]! && dep >= departAtS) {
            curTauBoard[s] = dep;
            bestBoardDep[s] = dep;
            curPredPattern[s] = p;
            curPredSubPattern[s] = subIdx;
            curPredLocalTrip[s] = activeTrip;
            curPredBoardPos[s] = pos;
            curPredAlightPos[s] = alightPos;

            if (improvedBoardFlag[s] !== r) {
              improvedBoardFlag[s] = r;
              improvedBoardStops.push(s);
            }
          }
        }

        // Krok B: wysiadanie na podstawie limitów z POPRZEDNIEJ rundy wstecznej (r - 1)
        if (canAlightArr[maskOff + pos] === 1) {
          const limit = prevAlightLimit[s]!;
          if (limit > NEG_INF_TIME) {
            if (activeTrip === -1) {
              const found = findLatestTrip(arrArr, timeOff, sCount, pos, 0, tCount, limit);
              if (found !== -1) {
                activeTrip = found;
                alightPos = pos;
              }
            } else if (limit >= arrArr[timeOff + activeTrip * sCount + pos]!) {
              const later = findLatestTrip(
                arrArr,
                timeOff,
                sCount,
                pos,
                activeTrip + 1,
                tCount,
                limit,
              );
              if (later !== -1) {
                activeTrip = later;
                alightPos = pos;
              }
            }
          }
        }
      }
    };

    for (let qi = 0; qi < queuedPatterns.length; qi += 1) {
      const p = queuedPatterns[qi]!;
      const endPos = patternMaxPos[p]!;
      patternMaxPos[p] = -1;

      const stopOff = patternStopOffset[p]!;
      const sCount = patternStopCount[p]!;

      const overrideStart = overlay ? overlay.patternOverrideStart[p]! : -1;
      if (overrideStart === -1) {
        scanBackward(
          p,
          -1,
          endPos,
          stopOff,
          sCount,
          patternTripCount[p]!,
          patternTimeOffset[p]!,
          stopOff,
          patternCanBoard,
          patternCanAlight,
          arrTimes,
          depTimes,
        );
      } else {
        const overrideEnd = overlay!.patternOverrideEnd[p]!;
        for (let subIdx = overrideStart; subIdx < overrideEnd; subIdx += 1) {
          const sub = overlay!.subPatterns[subIdx]!;
          scanBackward(
            p,
            subIdx,
            endPos,
            stopOff,
            sCount,
            sub.tripCount,
            0,
            0,
            sub.canBoard,
            sub.canAlight,
            sub.arrTimes,
            sub.depTimes,
          );
        }
      }
    }

    // 3. Przesiadki wstecz po rundzie r (bez łączenia przejść pieszych w łańcuch)
    if (r === rounds || improvedBoardStops.length === 0) {
      break;
    }

    improvedBoardStops.sort((a, b) => a - b);

    const curAlightLimit = alightLimit[r]!;
    const nextMarked: number[] = [];

    for (let i = 0; i < improvedBoardStops.length; i += 1) {
      const u = improvedBoardStops[i]!;
      const depU = curTauBoard[u]!;

      // Przesiadka na tym samym słupku: -60 s
      const sameLimit = depU - MIN_TRANSFER_TIME_S;
      if (sameLimit > bestAlightLimit[u]! && sameLimit >= departAtS) {
        curAlightLimit[u] = sameLimit;
        bestAlightLimit[u] = sameLimit;
        if (markedNextFlag[u] !== r) {
          markedNextFlag[u] = r;
          nextMarked.push(u);
        }
      }

      // Przesiadka z innego słupka (<= 300 m, footpaths są symetryczne): -60 s - czas dojścia
      const fpStart = footpathOffset[u]!;
      const fpEnd = footpathOffset[u + 1]!;
      for (let fp = fpStart; fp < fpEnd; fp += 1) {
        const v = footpathTarget[fp]!;
        const walkTime = footpathWalkTimeS[fp]!;
        const footLimit = depU - MIN_TRANSFER_TIME_S - walkTime;
        if (footLimit > bestAlightLimit[v]! && footLimit >= departAtS) {
          curAlightLimit[v] = footLimit;
          bestAlightLimit[v] = footLimit;
          if (markedNextFlag[v] !== r) {
            markedNextFlag[v] = r;
            nextMarked.push(v);
          }
        }
      }
    }

    nextMarked.sort((a, b) => a - b);
    markedStops = nextMarked;
  }

  // Wybierz słupek startowy dający najpóźniejszy moment wyjścia z miejsca startu
  // (przy remisie: najkrótsze dojście piesze, deterministycznie po stopIdx)
  let bestStartStop = -1;
  let bestOriginDep = NEG_INF_TIME;
  let bestStartWalkDist = Number.POSITIVE_INFINITY;
  let bestStartWalkTime = Number.POSITIVE_INFINITY;

  const firstRideBoard = tauBoard[rounds]!;
  for (let i = 0; i < accessStops.length; i += 1) {
    const a = accessStops[i]!;
    const dep = firstRideBoard[a.stopIdx]!;
    if (dep <= NEG_INF_TIME) {
      continue;
    }
    const originDep = dep - a.walkTimeS;
    if (originDep < departAtS) {
      continue;
    }
    if (
      originDep > bestOriginDep ||
      (originDep === bestOriginDep &&
        (a.walkDistanceM < bestStartWalkDist ||
          (a.walkDistanceM === bestStartWalkDist && a.walkTimeS < bestStartWalkTime)))
    ) {
      bestOriginDep = originDep;
      bestStartStop = a.stopIdx;
      bestStartWalkDist = a.walkDistanceM;
      bestStartWalkTime = a.walkTimeS;
    }
  }

  if (bestStartStop === -1) {
    return null;
  }

  return reconstructReverseJourney(
    graph,
    overlay,
    query,
    rounds,
    targetArrS,
    bestStartStop,
    bestStartWalkDist,
    bestStartWalkTime,
    tauBoard,
    predPattern,
    predSubPattern,
    predLocalTrip,
    predBoardPos,
    predAlightPos,
    egressWalkDistM,
    egressWalkTimeS,
  );
}

function buildRideLegFromPattern(
  graph: PlannerGraph,
  view: PatternView,
  localTrip: number,
  bPos: number,
  aPos: number,
): PlannerRideLeg {
  const {
    originMs,
    stopIds,
    stopNames,
    stopGroupIds,
    stopLats,
    stopLons,
    patternStops,
    patternTripOffset,
    patternTripGlobalIdx,
    patternTimeOffset,
    arrTimes: baseArrTimes,
    depTimes: baseDepTimes,
    stopSequences,
    tripId,
    tripServiceDate,
    tripRouteIdx,
    tripHeadsign,
    tripShapeId,
    routeId,
    routeShortName,
    routeMode,
    routeColor,
  } = graph;

  const { basePatternIdx, stopOff, sCount, timeOff, arrTimes, depTimes, sub } = view;
  const tripBase = timeOff + localTrip * sCount;
  const baseLocalTrip = sub ? sub.baseLocalTripIdxs[localTrip]! : localTrip;
  const globalTrip = sub
    ? sub.tripGlobalIdxs[localTrip]!
    : patternTripGlobalIdx[patternTripOffset[basePatternIdx]! + localTrip]!;
  const baseTripBase = patternTimeOffset[basePatternIdx]! + baseLocalTrip * sCount;
  const rIdx = tripRouteIdx[globalTrip]!;

  const visits: PlannerStopVisit[] = [];
  let anyRealtime = false;

  for (let pos = bPos; pos <= aPos; pos += 1) {
    if (sub && sub.isSkipped[tripBase + pos] === 1) {
      continue;
    }
    const sIdx = patternStops[stopOff + pos]!;
    if (sub && sub.isRealtime[tripBase + pos] === 1) {
      anyRealtime = true;
    }
    visits.push({
      stopId: stopIds[sIdx]!,
      stopGroupId: stopGroupIds[sIdx]!,
      stopName: stopNames[sIdx]!,
      lat: stopLats[sIdx]!,
      lon: stopLons[sIdx]!,
      stopSequence: stopSequences[baseTripBase + pos]!,
      arrivalAtMs: originMs + arrTimes[tripBase + pos]! * 1000,
      departureAtMs: originMs + depTimes[tripBase + pos]! * 1000,
      scheduledArrivalAtMs: originMs + baseArrTimes[baseTripBase + pos]! * 1000,
      scheduledDepartureAtMs: originMs + baseDepTimes[baseTripBase + pos]! * 1000,
    });
  }

  const boardStopIdx = patternStops[stopOff + bPos]!;
  const alightStopIdx = patternStops[stopOff + aPos]!;
  const rideDepS = depTimes[tripBase + bPos]!;
  const rideArrS = arrTimes[tripBase + aPos]!;
  const schedDepS = baseDepTimes[baseTripBase + bPos]!;
  const schedArrS = baseArrTimes[baseTripBase + aPos]!;

  const boardRealtime = sub ? sub.isRealtime[tripBase + bPos] === 1 : false;
  const alightRealtime = sub ? sub.isRealtime[tripBase + aPos] === 1 : false;
  let delayS: number | null = null;
  if (boardRealtime) {
    delayS = rideDepS - schedDepS;
  } else if (alightRealtime) {
    delayS = rideArrS - schedArrS;
  } else if (anyRealtime) {
    delayS = rideDepS - schedDepS;
  }

  return {
    kind: 'ride',
    tripId: tripId[globalTrip]!,
    serviceDate: tripServiceDate[globalTrip]!,
    routeId: routeId[rIdx]!,
    line: routeShortName[rIdx]!,
    mode: routeMode[rIdx]!,
    headsign: tripHeadsign[globalTrip]!,
    color: routeColor[rIdx]!,
    shapeId: tripShapeId[globalTrip]!,
    fromStopId: stopIds[boardStopIdx]!,
    toStopId: stopIds[alightStopIdx]!,
    fromStopSequence: stopSequences[baseTripBase + bPos]!,
    toStopSequence: stopSequences[baseTripBase + aPos]!,
    departAtMs: originMs + rideDepS * 1000,
    arriveAtMs: originMs + rideArrS * 1000,
    scheduledDepartAtMs: originMs + schedDepS * 1000,
    scheduledArriveAtMs: originMs + schedArrS * 1000,
    delayS,
    realtime: anyRealtime,
    stops: visits,
  };
}

/**
 * Dla danego przejazdu z rekonstrukcji wstecznej wybiera pozycję wysiadania `pos > bPos`
 * osiągającą cel (dla `round === 1`) lub przesiadkę na kolejny przejazd (dla `round > 1`)
 * przy najkrótszym marszu.
 */
function pickBestAlightingPosition(
  graph: PlannerGraph,
  view: PatternView,
  round: number,
  localTrip: number,
  boardPos: number,
  origAlightPos: number,
  targetArrS: number,
  nextTauBoard: Int32Array | null,
  egressWalkDistM: Int32Array,
  egressWalkTimeS: Int32Array,
): { alightPos: number; nextStopIdx: number; walkDistM: number; walkTimeS: number } {
  const { patternStops, footpathOffset, footpathTarget, footpathWalkDistM, footpathWalkTimeS } =
    graph;
  const { stopOff, sCount, canBoardOff, canAlight, timeOff, arrTimes } = view;
  const tripBase = timeOff + localTrip * sCount;

  let bestPos = origAlightPos;
  let bestNextStop = patternStops[stopOff + origAlightPos]!;
  let bestTotalArr = Number.POSITIVE_INFINITY;
  let bestWalkDist = Number.POSITIVE_INFINITY;
  let bestWalkTime = Number.POSITIVE_INFINITY;

  for (let pos = boardPos + 1; pos < sCount; pos += 1) {
    if (canAlight[canBoardOff + pos] !== 1) {
      continue;
    }
    const s = patternStops[stopOff + pos]!;
    const arr = arrTimes[tripBase + pos]!;

    if (round === 1) {
      const egTime = egressWalkTimeS[s]!;
      if (egTime < 0) {
        continue;
      }
      const totalArr = arr + egTime;
      if (totalArr > targetArrS) {
        continue;
      }
      const egDist = egressWalkDistM[s]!;
      if (
        totalArr < bestTotalArr ||
        (totalArr === bestTotalArr &&
          (egDist < bestWalkDist || (egDist === bestWalkDist && egTime < bestWalkTime)))
      ) {
        bestPos = pos;
        bestNextStop = s;
        bestTotalArr = totalArr;
        bestWalkDist = egDist;
        bestWalkTime = egTime;
      }
    } else {
      const nextDepSame = nextTauBoard![s]!;
      if (nextDepSame > NEG_INF_TIME && arr + MIN_TRANSFER_TIME_S <= nextDepSame) {
        if (0 < bestWalkDist) {
          bestPos = pos;
          bestNextStop = s;
          bestWalkDist = 0;
          bestWalkTime = 0;
        }
        continue;
      }

      let posBestDist = Number.POSITIVE_INFINITY;
      let posBestTime = Number.POSITIVE_INFINITY;
      let posBestNext = -1;

      const fpStart = footpathOffset[s]!;
      const fpEnd = footpathOffset[s + 1]!;
      for (let fp = fpStart; fp < fpEnd; fp += 1) {
        const v = footpathTarget[fp]!;
        const nextDepV = nextTauBoard![v]!;
        if (nextDepV <= NEG_INF_TIME) {
          continue;
        }
        const fpTime = footpathWalkTimeS[fp]!;
        if (arr + MIN_TRANSFER_TIME_S + fpTime > nextDepV) {
          continue;
        }
        const fpDist = footpathWalkDistM[fp]!;
        if (fpDist < posBestDist || (fpDist === posBestDist && fpTime < posBestTime)) {
          posBestDist = fpDist;
          posBestTime = fpTime;
          posBestNext = v;
        }
      }

      if (
        posBestNext !== -1 &&
        (posBestDist < bestWalkDist || (posBestDist === bestWalkDist && posBestTime < bestWalkTime))
      ) {
        bestPos = pos;
        bestNextStop = posBestNext;
        bestWalkDist = posBestDist;
        bestWalkTime = posBestTime;
      }
    }
  }

  return {
    alightPos: bestPos,
    nextStopIdx: bestNextStop,
    walkDistM: bestWalkDist,
    walkTimeS: bestWalkTime,
  };
}

function reconstructReverseJourney(
  graph: PlannerGraph,
  overlay: PlannerOverlay | undefined,
  query: PlannerQuery,
  rounds: number,
  targetArrS: number,
  startStop: number,
  startWalkDistM: number,
  startWalkTimeS: number,
  tauBoard: Int32Array[],
  predPattern: Int32Array[],
  predSubPattern: Int32Array[],
  predLocalTrip: Int32Array[],
  predBoardPos: Int32Array[],
  predAlightPos: Int32Array[],
  egressWalkDistM: Int32Array,
  egressWalkTimeS: Int32Array,
): PlannerJourney {
  const { originMs, stopIds, stopLats, stopLons, patternStops } = graph;

  const legs: PlannerLeg[] = [];
  let curStop = startStop;

  if (query.from.type === 'point' && (startWalkDistM > 0 || startWalkTimeS > 0)) {
    const firstRideDepS = tauBoard[rounds]![startStop]!;
    const accessLeg: PlannerWalkLeg = {
      kind: 'walk',
      fromStopId: null,
      toStopId: stopIds[startStop]!,
      fromLat: query.from.lat,
      fromLon: query.from.lon,
      toLat: stopLats[startStop]!,
      toLon: stopLons[startStop]!,
      departAtMs: originMs + (firstRideDepS - startWalkTimeS) * 1000,
      arriveAtMs: originMs + firstRideDepS * 1000,
      distanceM: startWalkDistM,
      durationS: startWalkTimeS,
    };
    legs.push(accessLeg);
  }

  for (let r = rounds; r >= 1; r -= 1) {
    const p = predPattern[r]![curStop]!;
    const subIdx = predSubPattern[r]![curStop]!;
    const localTrip = predLocalTrip[r]![curStop]!;
    const bPos = predBoardPos[r]![curStop]!;
    const origAlightPos = predAlightPos[r]![curStop]!;

    const view = resolvePatternView(graph, overlay, p, subIdx);
    const picked = pickBestAlightingPosition(
      graph,
      view,
      r,
      localTrip,
      bPos,
      origAlightPos,
      targetArrS,
      r > 1 ? tauBoard[r - 1]! : null,
      egressWalkDistM,
      egressWalkTimeS,
    );
    const aPos = picked.alightPos;

    const rideLeg = buildRideLegFromPattern(graph, view, localTrip, bPos, aPos);
    legs.push(rideLeg);

    const alightStopIdx = patternStops[view.stopOff + aPos]!;
    const rideArrMs = rideLeg.arriveAtMs;

    if (r > 1) {
      const nextStopIdx = picked.nextStopIdx;
      if (nextStopIdx !== alightStopIdx) {
        const transferLeg: PlannerWalkLeg = {
          kind: 'walk',
          fromStopId: stopIds[alightStopIdx]!,
          toStopId: stopIds[nextStopIdx]!,
          fromLat: stopLats[alightStopIdx]!,
          fromLon: stopLons[alightStopIdx]!,
          toLat: stopLats[nextStopIdx]!,
          toLon: stopLons[nextStopIdx]!,
          departAtMs: rideArrMs,
          arriveAtMs: rideArrMs + picked.walkTimeS * 1000,
          distanceM: picked.walkDistM,
          durationS: picked.walkTimeS,
        };
        legs.push(transferLeg);
      }
      curStop = nextStopIdx;
    } else if (query.to.type === 'point' && (picked.walkDistM > 0 || picked.walkTimeS > 0)) {
      const egressLeg: PlannerWalkLeg = {
        kind: 'walk',
        fromStopId: stopIds[alightStopIdx]!,
        toStopId: null,
        fromLat: stopLats[alightStopIdx]!,
        fromLon: stopLons[alightStopIdx]!,
        toLat: query.to.lat,
        toLon: query.to.lon,
        departAtMs: rideArrMs,
        arriveAtMs: rideArrMs + picked.walkTimeS * 1000,
        distanceM: picked.walkDistM,
        durationS: picked.walkTimeS,
      };
      legs.push(egressLeg);
    }
  }

  const departAtMs = legs[0]!.departAtMs;
  const arriveAtMs = legs[legs.length - 1]!.arriveAtMs;
  let walkM = 0;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i]!;
    if (leg.kind === 'walk') {
      walkM += leg.distanceM;
    }
  }

  return {
    departAtMs,
    arriveAtMs,
    durationS: Math.round((arriveAtMs - departAtMs) / 1000),
    transfers: rounds - 1,
    walkM,
    legs,
  };
}

/**
 * Dla danego przejazdu z rekonstrukcji w przód wybiera pozycję wsiadania `pos < aPos`
 * wymagającą najkrótszego marszu.
 */
function pickBestBoardingPosition(
  graph: PlannerGraph,
  view: PatternView,
  round: number,
  localTrip: number,
  origBoardPos: number,
  alightPos: number,
  prevTauRide: Int32Array | null,
  boardReady0: Int32Array,
  accessWalkDistM: Int32Array,
  accessWalkTimeS: Int32Array,
): { boardPos: number; fromStopIdx: number; walkDistM: number; walkTimeS: number } {
  const { patternStops, footpathOffset, footpathTarget, footpathWalkDistM, footpathWalkTimeS } =
    graph;
  const { stopOff, sCount, canBoardOff, canBoard, timeOff, depTimes } = view;
  const tripBase = timeOff + localTrip * sCount;

  let bestPos = origBoardPos;
  let bestFromStop = patternStops[stopOff + origBoardPos]!;
  let bestWalkDist = Number.POSITIVE_INFINITY;
  let bestWalkTime = Number.POSITIVE_INFINITY;

  for (let pos = 0; pos < alightPos; pos += 1) {
    if (canBoard[canBoardOff + pos] !== 1) {
      continue;
    }
    const s = patternStops[stopOff + pos]!;
    const dep = depTimes[tripBase + pos]!;

    if (round === 1) {
      const ready = boardReady0[s]!;
      if (ready > dep) {
        continue;
      }
      const candDist = accessWalkDistM[s]!;
      const candTime = accessWalkTimeS[s]!;
      if (candDist < bestWalkDist || (candDist === bestWalkDist && candTime <= bestWalkTime)) {
        bestPos = pos;
        bestFromStop = s;
        bestWalkDist = candDist;
        bestWalkTime = candTime;
      }
    } else {
      const prevArrS = prevTauRide![s]!;
      if (prevArrS < INF_TIME && prevArrS + MIN_TRANSFER_TIME_S <= dep) {
        bestPos = pos;
        bestFromStop = s;
        bestWalkDist = 0;
        bestWalkTime = 0;
        continue;
      }

      let posBestDist = Number.POSITIVE_INFINITY;
      let posBestTime = Number.POSITIVE_INFINITY;
      let posBestFrom = -1;

      const fpStart = footpathOffset[s]!;
      const fpEnd = footpathOffset[s + 1]!;
      for (let fp = fpStart; fp < fpEnd; fp += 1) {
        const u = footpathTarget[fp]!;
        const prevArrU = prevTauRide![u]!;
        if (prevArrU >= INF_TIME) {
          continue;
        }
        const fpTime = footpathWalkTimeS[fp]!;
        if (prevArrU + MIN_TRANSFER_TIME_S + fpTime > dep) {
          continue;
        }
        const fpDist = footpathWalkDistM[fp]!;
        if (fpDist < posBestDist || (fpDist === posBestDist && fpTime < posBestTime)) {
          posBestDist = fpDist;
          posBestTime = fpTime;
          posBestFrom = u;
        }
      }

      if (
        posBestFrom !== -1 &&
        (posBestDist < bestWalkDist ||
          (posBestDist === bestWalkDist && posBestTime <= bestWalkTime))
      ) {
        bestPos = pos;
        bestFromStop = posBestFrom;
        bestWalkDist = posBestDist;
        bestWalkTime = posBestTime;
      }
    }
  }

  return {
    boardPos: bestPos,
    fromStopIdx: bestFromStop,
    walkDistM: bestWalkDist,
    walkTimeS: bestWalkTime,
  };
}

function reconstructJourney(
  graph: PlannerGraph,
  overlay: PlannerOverlay | undefined,
  query: PlannerQuery,
  rounds: number,
  targetStop: number,
  tauRide: Int32Array[],
  boardReady0: Int32Array,
  predPattern: Int32Array[],
  predSubPattern: Int32Array[],
  predLocalTrip: Int32Array[],
  predBoardPos: Int32Array[],
  predAlightPos: Int32Array[],
  accessWalkDistM: Int32Array,
  accessWalkTimeS: Int32Array,
  egressWalkDistM: Int32Array,
  egressWalkTimeS: Int32Array,
): PlannerJourney {
  const { originMs, stopIds, stopLats, stopLons, patternStops } = graph;

  const reversedLegs: PlannerLeg[] = [];
  let curStop = targetStop;

  if (query.to.type === 'point') {
    const egDist = egressWalkDistM[curStop]!;
    const egTime = egressWalkTimeS[curStop]!;
    if (egDist > 0 || egTime > 0) {
      const lastRideArrS = tauRide[rounds]![curStop]!;
      const egressLeg: PlannerWalkLeg = {
        kind: 'walk',
        fromStopId: stopIds[curStop]!,
        toStopId: null,
        fromLat: stopLats[curStop]!,
        fromLon: stopLons[curStop]!,
        toLat: query.to.lat,
        toLon: query.to.lon,
        departAtMs: originMs + lastRideArrS * 1000,
        arriveAtMs: originMs + (lastRideArrS + egTime) * 1000,
        distanceM: egDist,
        durationS: egTime,
      };
      reversedLegs.push(egressLeg);
    }
  }

  for (let r = rounds; r >= 1; r -= 1) {
    const p = predPattern[r]![curStop]!;
    const subIdx = predSubPattern[r]![curStop]!;
    const localTrip = predLocalTrip[r]![curStop]!;
    const origBoardPos = predBoardPos[r]![curStop]!;
    const aPos = predAlightPos[r]![curStop]!;

    const view = resolvePatternView(graph, overlay, p, subIdx);
    const picked = pickBestBoardingPosition(
      graph,
      view,
      r,
      localTrip,
      origBoardPos,
      aPos,
      r > 1 ? tauRide[r - 1]! : null,
      boardReady0,
      accessWalkDistM,
      accessWalkTimeS,
    );
    const bPos = picked.boardPos;

    const rideLeg = buildRideLegFromPattern(graph, view, localTrip, bPos, aPos);
    reversedLegs.push(rideLeg);

    const boardStopIdx = patternStops[view.stopOff + bPos]!;

    if (r > 1) {
      const fromStopIdx = picked.fromStopIdx;
      if (fromStopIdx !== boardStopIdx) {
        const walkDist = picked.walkDistM;
        const walkTime = picked.walkTimeS;
        const prevArrS = tauRide[r - 1]![fromStopIdx]!;
        const transferLeg: PlannerWalkLeg = {
          kind: 'walk',
          fromStopId: stopIds[fromStopIdx]!,
          toStopId: stopIds[boardStopIdx]!,
          fromLat: stopLats[fromStopIdx]!,
          fromLon: stopLons[fromStopIdx]!,
          toLat: stopLats[boardStopIdx]!,
          toLon: stopLons[boardStopIdx]!,
          departAtMs: originMs + prevArrS * 1000,
          arriveAtMs: originMs + (prevArrS + walkTime) * 1000,
          distanceM: walkDist,
          durationS: walkTime,
        };
        reversedLegs.push(transferLeg);
      }
      curStop = fromStopIdx;
    } else if (query.from.type === 'point') {
      const accDist = picked.walkDistM;
      const accTime = picked.walkTimeS;
      if (accDist > 0 || accTime > 0) {
        const accessLeg: PlannerWalkLeg = {
          kind: 'walk',
          fromStopId: null,
          toStopId: stopIds[boardStopIdx]!,
          fromLat: query.from.lat,
          fromLon: query.from.lon,
          toLat: stopLats[boardStopIdx]!,
          toLon: stopLons[boardStopIdx]!,
          departAtMs: rideLeg.departAtMs - accTime * 1000,
          arriveAtMs: rideLeg.departAtMs,
          distanceM: accDist,
          durationS: accTime,
        };
        reversedLegs.push(accessLeg);
      }
    }
  }

  const legs = reversedLegs.reverse();
  const departAtMs = legs[0]!.departAtMs;
  const arriveAtMs = legs[legs.length - 1]!.arriveAtMs;
  let walkM = 0;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i]!;
    if (leg.kind === 'walk') {
      walkM += leg.distanceM;
    }
  }

  return {
    departAtMs,
    arriveAtMs,
    durationS: Math.round((arriveAtMs - departAtMs) / 1000),
    transfers: rounds - 1,
    walkM,
    legs,
  };
}
