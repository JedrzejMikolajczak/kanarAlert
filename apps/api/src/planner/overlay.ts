import { computeTripRtSchedule, type ComputedTripRtSchedule, type RtSnapshot } from '../rt';
import type { PlannerGraph } from './types';

export interface OverlaySubPattern {
  basePatternIdx: number;
  stopCount: number;
  tripCount: number;
  canBoard: Uint8Array;
  canAlight: Uint8Array;
  tripGlobalIdxs: Int32Array;
  baseLocalTripIdxs: Int32Array;
  arrTimes: Int32Array;
  depTimes: Int32Array;
  isRealtime: Uint8Array;
  isPassed: Uint8Array;
  isSkipped: Uint8Array;
}

/**
 * Niemutowalna nakładka czasów przewidywanych na bazowy `PlannerGraph`.
 * - Bazowy graf (budowany raz na dzień w ~1 s) nigdy nie jest modyfikowany.
 * - Wzorce bez zmian RT nie trafiają do nakładki (zero narzutu w RAPTOR).
 * - Wzorce z opóźnieniami, odwołaniami lub miniętymi/pominiętymi przystankami są rozdzielane
 *   na pod-wzorce FIFO o identycznej masce `(canBoard, canAlight)`, dzięki czemu wyszukiwanie
 *   binarne w przód i wstecz zachowuje 100% poprawności nawet przy wyprzedzaniu się kursów.
 * - Przedział `[validFromMs, validUntilMs)` określa dokładnie, kiedy zbiór kursów objętych regułą
 *   „jedzie teraz albo rusza w ciągu 120 min” pozostaje niezmieniony.
 */
export interface PlannerOverlay {
  readonly rtVersion: string | null;
  readonly validFromMs: number;
  readonly validUntilMs: number;
  readonly hasOverrides: boolean;
  readonly patternOverrideStart: Int32Array;
  readonly patternOverrideEnd: Int32Array;
  readonly subPatterns: OverlaySubPattern[];
}

interface CandidateSubTrip {
  globalTripIdx: number;
  baseLocalTripIdx: number;
  tripId: string;
  serviceDate: string;
  arrTimes: Int32Array;
  depTimes: Int32Array;
  isRealtime: Uint8Array;
  isPassed: Uint8Array;
  isSkipped: Uint8Array;
}

function compareStringsAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareCandidateTrips(
  a: CandidateSubTrip,
  b: CandidateSubTrip,
  canBoard: Uint8Array,
  canAlight: Uint8Array,
): number {
  const len = canBoard.length;
  for (let i = 0; i < len; i += 1) {
    if (canBoard[i] !== 1 && canAlight[i] !== 1) {
      continue;
    }
    const depDiff = a.depTimes[i]! - b.depTimes[i]!;
    if (depDiff !== 0) {
      return depDiff;
    }
    const arrDiff = a.arrTimes[i]! - b.arrTimes[i]!;
    if (arrDiff !== 0) {
      return arrDiff;
    }
  }
  const dateDiff = compareStringsAsc(a.serviceDate, b.serviceDate);
  if (dateDiff !== 0) {
    return dateDiff;
  }
  return compareStringsAsc(a.tripId, b.tripId);
}

function isFifoCompatibleForMask(
  prev: CandidateSubTrip,
  next: CandidateSubTrip,
  canBoard: Uint8Array,
  canAlight: Uint8Array,
): boolean {
  const len = canBoard.length;
  for (let i = 0; i < len; i += 1) {
    if (canBoard[i] !== 1 && canAlight[i] !== 1) {
      continue;
    }
    if (prev.depTimes[i]! > next.depTimes[i]! || prev.arrTimes[i]! > next.arrTimes[i]!) {
      return false;
    }
  }
  return true;
}

/**
 * Buduje niemutowalną nakładkę RT na `PlannerGraph` dla jednego zamrożonego `rtSnapshot` i chwili `nowMs`.
 * Czas wykonania na pełnym GTFS Poznania wynosi ok. 1–3 ms.
 */
export function buildPlannerOverlay(
  graph: PlannerGraph,
  rtSnapshot: RtSnapshot,
  nowMs: number,
): PlannerOverlay {
  const patternCount = graph.patternCount;
  const patternOverrideStart = new Int32Array(patternCount).fill(-1);
  const patternOverrideEnd = new Int32Array(patternCount).fill(-1);

  if (!rtSnapshot.hasData || patternCount === 0) {
    return {
      rtVersion: rtSnapshot.version,
      validFromMs: Number.NEGATIVE_INFINITY,
      validUntilMs: Number.POSITIVE_INFINITY,
      hasOverrides: false,
      patternOverrideStart,
      patternOverrideEnd,
      subPatterns: [],
    };
  }

  let validFromMs = Number.NEGATIVE_INFINITY;
  let validUntilMs = Number.POSITIVE_INFINITY;

  const constrainValidity = (applicableFromMs: number, applicableUntilMs: number): void => {
    if (!Number.isFinite(applicableFromMs) && !Number.isFinite(applicableUntilMs)) {
      return;
    }
    if (nowMs < applicableFromMs) {
      if (applicableFromMs < validUntilMs) {
        validUntilMs = applicableFromMs;
      }
    } else if (nowMs <= applicableUntilMs) {
      if (applicableFromMs > validFromMs) {
        validFromMs = applicableFromMs;
      }
      const nextEdge = applicableUntilMs + 1;
      if (nextEdge < validUntilMs) {
        validUntilMs = nextEdge;
      }
    } else {
      const pastEdge = applicableUntilMs + 1;
      if (pastEdge > validFromMs) {
        validFromMs = pastEdge;
      }
    }
  };

  const {
    originMs,
    patternStopOffset,
    patternStopCount,
    patternCanBoard,
    patternCanAlight,
    patternTripOffset,
    patternTripCount,
    patternTripGlobalIdx,
    patternTimeOffset,
    arrTimes,
    depTimes,
    stopSequences,
    tripId,
    tripServiceDate,
  } = graph;

  const subPatterns: OverlaySubPattern[] = [];
  let hasOverrides = false;

  for (let p = 0; p < patternCount; p += 1) {
    const tCount = patternTripCount[p]!;
    if (tCount === 0) {
      continue;
    }

    const tripOff = patternTripOffset[p]!;
    let anyCandidateUpdate = false;
    for (let t = 0; t < tCount; t += 1) {
      const globalTrip = patternTripGlobalIdx[tripOff + t]!;
      if (rtSnapshot.hasTripUpdate(tripId[globalTrip]!)) {
        anyCandidateUpdate = true;
        break;
      }
    }

    if (!anyCandidateUpdate) {
      continue;
    }

    const stopOff = patternStopOffset[p]!;
    const sCount = patternStopCount[p]!;
    const timeOff = patternTimeOffset[p]!;

    const rtResults: Array<ComputedTripRtSchedule | null> = new Array(tCount);
    let anyTripModified = false;

    for (let t = 0; t < tCount; t += 1) {
      const globalTrip = patternTripGlobalIdx[tripOff + t]!;
      const tid = tripId[globalTrip]!;
      if (!rtSnapshot.hasTripUpdate(tid)) {
        rtResults[t] = null;
        continue;
      }
      const tripBase = timeOff + t * sCount;
      const rt = computeTripRtSchedule({
        tripId: tid,
        originMs,
        stopSequences,
        schedArrS: arrTimes,
        schedDepS: depTimes,
        offset: tripBase,
        length: sCount,
        nowMs,
        rtSnapshot,
      });
      constrainValidity(rt.applicableFromMs, rt.applicableUntilMs);
      if (rt.modified) {
        rtResults[t] = rt;
        anyTripModified = true;
      } else {
        rtResults[t] = null;
      }
    }

    if (!anyTripModified) {
      continue;
    }

    hasOverrides = true;
    const baseCanBoard = patternCanBoard.subarray(stopOff, stopOff + sCount);
    const baseCanAlight = patternCanAlight.subarray(stopOff, stopOff + sCount);

    const maskGroups = new Map<
      string,
      {
        canBoard: Uint8Array;
        canAlight: Uint8Array;
        trips: CandidateSubTrip[];
      }
    >();

    for (let t = 0; t < tCount; t += 1) {
      const rt = rtResults[t];
      if (rt && rt.canceled) {
        continue;
      }

      const globalTrip = patternTripGlobalIdx[tripOff + t]!;
      const tripBase = timeOff + t * sCount;

      let maskKey = 'BASE';
      let canBoard = baseCanBoard;
      let canAlight = baseCanAlight;
      let tripArr: Int32Array;
      let tripDep: Int32Array;
      let tripRt: Uint8Array;
      let tripPassed: Uint8Array;
      let tripSkipped: Uint8Array;

      if (rt) {
        tripArr = rt.expArrS;
        tripDep = rt.expDepS;
        tripRt = rt.realtime;
        tripPassed = rt.passed;
        tripSkipped = rt.skipped;

        let hasRestrictedStop = false;
        for (let i = 0; i < sCount; i += 1) {
          if (rt.passed[i] === 1 || rt.skipped[i] === 1) {
            hasRestrictedStop = true;
            break;
          }
        }

        if (hasRestrictedStop) {
          const customBoard = new Uint8Array(sCount);
          const customAlight = new Uint8Array(sCount);
          let firstBoard = -1;
          let lastAlight = -1;
          const parts: string[] = new Array(sCount);

          for (let i = 0; i < sCount; i += 1) {
            const blocked = rt.passed[i] === 1 || rt.skipped[i] === 1;
            const b = !blocked && baseCanBoard[i] === 1 ? 1 : 0;
            const a = !blocked && baseCanAlight[i] === 1 ? 1 : 0;
            customBoard[i] = b;
            customAlight[i] = a;
            if (b === 1 && firstBoard === -1) {
              firstBoard = i;
            }
            if (a === 1) {
              lastAlight = i;
            }
            parts[i] = `${b}${a}`;
          }

          // Jeśli na tym kursie nie ma już żadnej możliwej pary (wsiadanie < wysiadanie), pomijamy go.
          if (firstBoard === -1 || lastAlight === -1 || firstBoard >= lastAlight) {
            continue;
          }

          canBoard = customBoard;
          canAlight = customAlight;
          maskKey = parts.join('');
        }
      } else {
        tripArr = arrTimes.subarray(tripBase, tripBase + sCount);
        tripDep = depTimes.subarray(tripBase, tripBase + sCount);
        tripRt = new Uint8Array(sCount);
        tripPassed = new Uint8Array(sCount);
        tripSkipped = new Uint8Array(sCount);
      }

      const candidate: CandidateSubTrip = {
        globalTripIdx: globalTrip,
        baseLocalTripIdx: t,
        tripId: tripId[globalTrip]!,
        serviceDate: tripServiceDate[globalTrip]!,
        arrTimes: tripArr,
        depTimes: tripDep,
        isRealtime: tripRt,
        isPassed: tripPassed,
        isSkipped: tripSkipped,
      };

      const existingGroup = maskGroups.get(maskKey);
      if (existingGroup) {
        existingGroup.trips.push(candidate);
      } else {
        maskGroups.set(maskKey, {
          canBoard,
          canAlight,
          trips: [candidate],
        });
      }
    }

    const startSubIdx = subPatterns.length;
    const sortedMaskKeys = Array.from(maskGroups.keys()).sort(compareStringsAsc);

    for (const key of sortedMaskKeys) {
      const group = maskGroups.get(key)!;
      group.trips.sort((a, b) => compareCandidateTrips(a, b, group.canBoard, group.canAlight));

      const chains: CandidateSubTrip[][] = [];
      for (let i = 0; i < group.trips.length; i += 1) {
        const cand = group.trips[i]!;
        let placed = false;
        for (let c = 0; c < chains.length; c += 1) {
          const chain = chains[c]!;
          const last = chain[chain.length - 1]!;
          if (isFifoCompatibleForMask(last, cand, group.canBoard, group.canAlight)) {
            chain.push(cand);
            placed = true;
            break;
          }
        }
        if (!placed) {
          chains.push([cand]);
        }
      }

      for (let c = 0; c < chains.length; c += 1) {
        const chain = chains[c]!;
        const cLen = chain.length;
        const subGlobalIdxs = new Int32Array(cLen);
        const subBaseLocalIdxs = new Int32Array(cLen);
        const subArr = new Int32Array(cLen * sCount);
        const subDep = new Int32Array(cLen * sCount);
        const subRt = new Uint8Array(cLen * sCount);
        const subPassed = new Uint8Array(cLen * sCount);
        const subSkipped = new Uint8Array(cLen * sCount);

        for (let ti = 0; ti < cLen; ti += 1) {
          const item = chain[ti]!;
          subGlobalIdxs[ti] = item.globalTripIdx;
          subBaseLocalIdxs[ti] = item.baseLocalTripIdx;
          const off = ti * sCount;
          subArr.set(item.arrTimes, off);
          subDep.set(item.depTimes, off);
          subRt.set(item.isRealtime, off);
          subPassed.set(item.isPassed, off);
          subSkipped.set(item.isSkipped, off);
        }

        subPatterns.push({
          basePatternIdx: p,
          stopCount: sCount,
          tripCount: cLen,
          canBoard: group.canBoard,
          canAlight: group.canAlight,
          tripGlobalIdxs: subGlobalIdxs,
          baseLocalTripIdxs: subBaseLocalIdxs,
          arrTimes: subArr,
          depTimes: subDep,
          isRealtime: subRt,
          isPassed: subPassed,
          isSkipped: subSkipped,
        });
      }
    }

    patternOverrideStart[p] = startSubIdx;
    patternOverrideEnd[p] = subPatterns.length;
  }

  return {
    rtVersion: rtSnapshot.version,
    validFromMs,
    validUntilMs,
    hasOverrides,
    patternOverrideStart,
    patternOverrideEnd,
    subPatterns,
  };
}
