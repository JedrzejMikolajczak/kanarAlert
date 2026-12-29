import type { JourneyAlert } from '@kanaralert/shared';
import type { PlannerDisruption } from '../incidents/service';
import type { OverlaySubPattern, PlannerOverlay } from './overlay';
import type { PlannerGraph, PlannerJourney } from './types';

/**
 * Sprawdza, czy przewidywany pobyt pojazdu na przystanku `[expectedArrivalMs, expectedDepartureMs]`
 * mieści się w aktywnym oknie zgłoszenia `[nowMs, expiresAtMs)`.
 * - Pojazd, który już opuścił przystanek (`expectedDepartureMs < nowMs`), nie jest dotknięty.
 * - Zgłoszenie wygasające najpóźniej w chwili przyjazdu (`expectedArrivalMs >= expiresAtMs`) nie dotyczy kursu.
 */
export function isStopVisitWithinDisruptionWindow(
  expectedArrivalMs: number,
  expectedDepartureMs: number,
  nowMs: number,
  expiresAtMs: number,
): boolean {
  return expectedDepartureMs >= nowMs && expectedArrivalMs < expiresAtMs;
}

/**
 * Czy lista alertów połączenia zawiera co najmniej jedno potwierdzone utrudnienie
 * przypisane do konkretnej linii (takie utrudnienie zmienia kolejność i uruchamia objazd).
 * Zgłoszenie bez linii (`line === null`) nigdy nie zmienia kolejności.
 */
export function hasConfirmedLineDisruption(alerts: readonly JourneyAlert[]): boolean {
  for (let i = 0; i < alerts.length; i += 1) {
    const alert = alerts[i]!;
    if (alert.confirmed && alert.line !== null) {
      return true;
    }
  }
  return false;
}

function compareStringsAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministyczne sortowanie alertów przy połączeniu:
 * najpierw potwierdzone, potem wg kolejności odcinków (`legIndex`), kategorii (`breakdown` przed `delay_detour`) i `incidentId`.
 */
export function sortJourneyAlerts(alerts: JourneyAlert[]): JourneyAlert[] {
  return alerts.sort((a, b) => {
    if (a.confirmed !== b.confirmed) {
      return a.confirmed ? -1 : 1;
    }
    if (a.legIndex !== b.legIndex) {
      return a.legIndex - b.legIndex;
    }
    if (a.category !== b.category) {
      return a.category === 'breakdown' ? -1 : 1;
    }
    return compareStringsAsc(a.incidentId, b.incidentId);
  });
}

export interface MatchDisruptionsForTripRideInput {
  legIndex: number;
  line: string;
  originMs: number;
  stopGroupIds: readonly string[];
  expArrS: ArrayLike<number>;
  expDepS: ArrayLike<number>;
  timeOffset?: number;
  isPassed?: ArrayLike<number> | null;
  isSkipped?: ArrayLike<number> | null;
  boardPos: number;
  alightPos: number;
  disruptions: readonly PlannerDisruption[];
  nowMs: number;
}

/**
 * Wspólna reguła dopasowania aktywnych utrudnień (`breakdown` / `delay_detour`) do jednego przejazdu,
 * używana zarówno przez `POST /v1/plan`, jak i `POST /v1/plan/refresh`.
 *
 * - Zgłoszenie z linią: ta sama linia, przystanek z grupy zgłoszenia na pozycji `0..alightPos`
 *   (nie dalszej niż wysiadanie), nie-minięty i nie-pominięty, a przewidywany pobyt w `[nowMs, expiresAtMs)`.
 * - Zgłoszenie bez linii (`line === null`): wyłącznie przystanek wsiadania (`boardPos`) lub wysiadania (`alightPos`),
 *   nie-minięty i nie-pominięty, w `[nowMs, expiresAtMs)`.
 */
export function matchDisruptionsForTripRide(
  input: MatchDisruptionsForTripRideInput,
): JourneyAlert[] {
  const {
    legIndex,
    originMs,
    stopGroupIds,
    expArrS,
    expDepS,
    isPassed,
    isSkipped,
    boardPos,
    alightPos,
    disruptions,
    nowMs,
  } = input;

  if (disruptions.length === 0 || stopGroupIds.length === 0) {
    return [];
  }

  const timeOff = input.timeOffset ?? 0;
  const trimmedLine = input.line.trim();
  const matched: JourneyAlert[] = [];

  for (let di = 0; di < disruptions.length; di += 1) {
    const d = disruptions[di]!;
    if (d.expiresAtMs <= nowMs) {
      continue;
    }

    if (d.line !== null) {
      if (d.line.trim() !== trimmedLine) {
        continue;
      }

      const maxPos = Math.min(alightPos, stopGroupIds.length - 1);
      let hits = false;
      for (let pos = 0; pos <= maxPos; pos += 1) {
        if (stopGroupIds[pos] !== d.stopGroupId) {
          continue;
        }
        if (
          (isPassed && isPassed[timeOff + pos] === 1) ||
          (isSkipped && isSkipped[timeOff + pos] === 1)
        ) {
          continue;
        }
        const arrMs = originMs + expArrS[timeOff + pos]! * 1000;
        const depMs = originMs + expDepS[timeOff + pos]! * 1000;
        if (isStopVisitWithinDisruptionWindow(arrMs, depMs, nowMs, d.expiresAtMs)) {
          hits = true;
          break;
        }
      }

      if (hits) {
        matched.push({
          incidentId: d.incidentId,
          category: d.category,
          line: d.line,
          stopName: d.stopName,
          legIndex,
          confirmed: d.confirmed,
          expiresAt: d.expiresAt,
        });
      }
    } else {
      let hits = false;

      if (
        boardPos >= 0 &&
        boardPos < stopGroupIds.length &&
        stopGroupIds[boardPos] === d.stopGroupId &&
        !(isPassed && isPassed[timeOff + boardPos] === 1) &&
        !(isSkipped && isSkipped[timeOff + boardPos] === 1)
      ) {
        const boardDepMs = originMs + expDepS[timeOff + boardPos]! * 1000;
        if (isStopVisitWithinDisruptionWindow(boardDepMs, boardDepMs, nowMs, d.expiresAtMs)) {
          hits = true;
        }
      }

      if (
        !hits &&
        alightPos >= 0 &&
        alightPos < stopGroupIds.length &&
        stopGroupIds[alightPos] === d.stopGroupId &&
        !(isPassed && isPassed[timeOff + alightPos] === 1) &&
        !(isSkipped && isSkipped[timeOff + alightPos] === 1)
      ) {
        const alightArrMs = originMs + expArrS[timeOff + alightPos]! * 1000;
        if (isStopVisitWithinDisruptionWindow(alightArrMs, alightArrMs, nowMs, d.expiresAtMs)) {
          hits = true;
        }
      }

      if (hits) {
        matched.push({
          incidentId: d.incidentId,
          category: d.category,
          line: null,
          stopName: d.stopName,
          legIndex,
          confirmed: d.confirmed,
          expiresAt: d.expiresAt,
        });
      }
    }
  }

  return matched;
}

/**
 * Wyznacza listę alertów dla jednego połączenia z RAPTOR (`POST /v1/plan`),
 * sprawdzając pełny przebieg każdego kursu (w tym przystanki przed wsiadaniem).
 */
export function computeJourneyAlertsForPlannerJourney(
  journey: PlannerJourney,
  graph: PlannerGraph,
  rtOverlay: PlannerOverlay | undefined,
  disruptions: readonly PlannerDisruption[],
  nowMs: number,
): JourneyAlert[] {
  if (disruptions.length === 0) {
    return [];
  }

  const activeOverlay = rtOverlay && rtOverlay.hasOverrides ? rtOverlay : undefined;
  const collected: JourneyAlert[] = [];
  const seenIncidentIds = new Set<string>();

  for (let legIndex = 0; legIndex < journey.legs.length; legIndex += 1) {
    const leg = journey.legs[legIndex]!;
    if (leg.kind !== 'ride') {
      continue;
    }

    const globalTripIdx = graph.tripKeyToGlobalIdx.get(`${leg.tripId}\0${leg.serviceDate}`);
    if (globalTripIdx === undefined) {
      continue;
    }

    const p = graph.tripPatternIdx[globalTripIdx]!;
    const baseLocalTrip = graph.tripLocalIdxInPattern[globalTripIdx]!;
    const stopOff = graph.patternStopOffset[p]!;
    const sCount = graph.patternStopCount[p]!;
    const baseTimeOff = graph.patternTimeOffset[p]! + baseLocalTrip * sCount;

    let boardPos = -1;
    let alightPos = -1;
    const stopGroupIds: string[] = new Array(sCount);

    for (let pos = 0; pos < sCount; pos += 1) {
      stopGroupIds[pos] = graph.stopGroupIds[graph.patternStops[stopOff + pos]!]!;
      const seq = graph.stopSequences[baseTimeOff + pos]!;
      if (seq === leg.fromStopSequence) {
        boardPos = pos;
      }
      if (seq === leg.toStopSequence) {
        alightPos = pos;
      }
    }

    if (boardPos === -1 || alightPos === -1 || boardPos >= alightPos) {
      continue;
    }

    let expArrS: ArrayLike<number> = graph.arrTimes;
    let expDepS: ArrayLike<number> = graph.depTimes;
    let timeOffset = baseTimeOff;
    let isPassed: ArrayLike<number> | null = null;
    let isSkipped: ArrayLike<number> | null = null;

    if (activeOverlay) {
      const overrideStart = activeOverlay.patternOverrideStart[p]!;
      if (overrideStart !== -1) {
        const overrideEnd = activeOverlay.patternOverrideEnd[p]!;
        let foundInSub = false;
        for (let subIdx = overrideStart; subIdx < overrideEnd && !foundInSub; subIdx += 1) {
          const sub = activeOverlay.subPatterns[subIdx]!;
          for (let ti = 0; ti < sub.tripCount; ti += 1) {
            if (sub.tripGlobalIdxs[ti] === globalTripIdx) {
              expArrS = sub.arrTimes;
              expDepS = sub.depTimes;
              timeOffset = ti * sCount;
              isPassed = sub.isPassed;
              isSkipped = sub.isSkipped;
              foundInSub = true;
              break;
            }
          }
        }
      }
    }

    const legAlerts = matchDisruptionsForTripRide({
      legIndex,
      line: leg.line,
      originMs: graph.originMs,
      stopGroupIds,
      expArrS,
      expDepS,
      timeOffset,
      isPassed,
      isSkipped,
      boardPos,
      alightPos,
      disruptions,
      nowMs,
    });

    for (let i = 0; i < legAlerts.length; i += 1) {
      const alert = legAlerts[i]!;
      if (!seenIncidentIds.has(alert.incidentId)) {
        seenIncidentIds.add(alert.incidentId);
        collected.push(alert);
      }
    }
  }

  return sortJourneyAlerts(collected);
}

interface AvoidanceCandidateTrip {
  globalTripIdx: number;
  baseLocalTripIdx: number;
  tripId: string;
  serviceDate: string;
  canBoard: Uint8Array;
  canAlight: Uint8Array;
  maskKey: string;
  arrTimes: Int32Array;
  depTimes: Int32Array;
  isRealtime: Uint8Array;
  isPassed: Uint8Array;
  isSkipped: Uint8Array;
}

function compareAvoidanceTrips(
  a: AvoidanceCandidateTrip,
  b: AvoidanceCandidateTrip,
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

function isAvoidanceFifoCompatible(
  prev: AvoidanceCandidateTrip,
  next: AvoidanceCandidateTrip,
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

function encodeMaskKey(canBoard: Uint8Array, canAlight: Uint8Array): string {
  const parts: string[] = new Array(canBoard.length);
  for (let i = 0; i < canBoard.length; i += 1) {
    parts[i] = `${canBoard[i]!}${canAlight[i]!}`;
  }
  return parts.join('');
}

export interface AvoidanceOverlayResult {
  readonly overlay: PlannerOverlay | undefined;
  readonly hasBlockedTrips: boolean;
}

/**
 * Buduje niemutowalną nakładkę unikającą potwierdzonych utrudnień na liniach
 * (na bazie istniejącego `PlannerGraph` i opcjonalnej nakładki RT `baseOverlay`).
 *
 * Dla każdego kursu dotkniętego potwierdzonym utrudnieniem od pozycji `firstAffectedPos`
 * zeruje `canAlight` (i `canBoard`) od `firstAffectedPos` do końca kursu:
 * - wysiadanie przed miejscem utrudnienia (`pos < firstAffectedPos`) pozostaje dozwolone,
 * - żaden przejazd w tej nakładce nie może dowieźć do przystanku zgłoszenia ani dalej.
 */
export function buildDisruptionAvoidanceOverlay(
  graph: PlannerGraph,
  baseOverlay: PlannerOverlay | undefined,
  disruptions: readonly PlannerDisruption[],
  nowMs: number,
): AvoidanceOverlayResult {
  const patternCount = graph.patternCount;
  if (patternCount === 0 || disruptions.length === 0) {
    return { overlay: baseOverlay, hasBlockedTrips: false };
  }

  // Indeks: linia -> stopGroupId -> maksymalny `expiresAtMs` potwierdzonych utrudnień
  const disruptionsByLine = new Map<string, Map<string, number>>();
  for (let i = 0; i < disruptions.length; i += 1) {
    const d = disruptions[i]!;
    if (!d.confirmed || d.line === null || d.expiresAtMs <= nowMs) {
      continue;
    }
    const lineKey = d.line.trim();
    let byStop = disruptionsByLine.get(lineKey);
    if (!byStop) {
      byStop = new Map<string, number>();
      disruptionsByLine.set(lineKey, byStop);
    }
    const prevExp = byStop.get(d.stopGroupId);
    if (prevExp === undefined || d.expiresAtMs > prevExp) {
      byStop.set(d.stopGroupId, d.expiresAtMs);
    }
  }

  if (disruptionsByLine.size === 0) {
    return { overlay: baseOverlay, hasBlockedTrips: false };
  }

  const affectedRouteMask = new Uint8Array(graph.routeCount);
  let anyAffectedRoute = false;
  for (let r = 0; r < graph.routeCount; r += 1) {
    if (disruptionsByLine.has(graph.routeShortName[r]!.trim())) {
      affectedRouteMask[r] = 1;
      anyAffectedRoute = true;
    }
  }

  if (!anyAffectedRoute) {
    return { overlay: baseOverlay, hasBlockedTrips: false };
  }

  const activeBaseOverlay = baseOverlay && baseOverlay.hasOverrides ? baseOverlay : undefined;

  let newSubPatterns: OverlaySubPattern[] | null = null;
  let newOverrideStart: Int32Array | null = null;
  let newOverrideEnd: Int32Array | null = null;

  const ensureMutableCopies = (): void => {
    if (newSubPatterns !== null) {
      return;
    }
    if (activeBaseOverlay) {
      newSubPatterns = activeBaseOverlay.subPatterns.slice();
      newOverrideStart = activeBaseOverlay.patternOverrideStart.slice();
      newOverrideEnd = activeBaseOverlay.patternOverrideEnd.slice();
    } else {
      newSubPatterns = [];
      newOverrideStart = new Int32Array(patternCount).fill(-1);
      newOverrideEnd = new Int32Array(patternCount).fill(-1);
    }
  };

  const {
    originMs,
    stopGroupIds,
    routeShortName,
    tripId,
    tripServiceDate,
    tripRouteIdx,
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
  } = graph;

  for (let p = 0; p < patternCount; p += 1) {
    const baseTCount = patternTripCount[p]!;
    if (baseTCount === 0) {
      continue;
    }

    const baseOverrideStart = activeBaseOverlay ? activeBaseOverlay.patternOverrideStart[p]! : -1;
    const baseOverrideEnd = activeBaseOverlay ? activeBaseOverlay.patternOverrideEnd[p]! : -1;

    // Szybki filtr 1: czy wzorzec zawiera choć jeden kurs na linii z potwierdzonym utrudnieniem?
    const patternStopMaps = new Set<Map<string, number>>();
    if (baseOverrideStart !== -1) {
      for (let subIdx = baseOverrideStart; subIdx < baseOverrideEnd; subIdx += 1) {
        const sub = activeBaseOverlay!.subPatterns[subIdx]!;
        for (let ti = 0; ti < sub.tripCount; ti += 1) {
          const rIdx = tripRouteIdx[sub.tripGlobalIdxs[ti]!]!;
          if (affectedRouteMask[rIdx] === 1) {
            const m = disruptionsByLine.get(routeShortName[rIdx]!.trim());
            if (m) {
              patternStopMaps.add(m);
            }
          }
        }
      }
    } else {
      const tripOff = patternTripOffset[p]!;
      for (let t = 0; t < baseTCount; t += 1) {
        const rIdx = tripRouteIdx[patternTripGlobalIdx[tripOff + t]!]!;
        if (affectedRouteMask[rIdx] === 1) {
          const m = disruptionsByLine.get(routeShortName[rIdx]!.trim());
          if (m) {
            patternStopMaps.add(m);
          }
        }
      }
    }

    if (patternStopMaps.size === 0) {
      continue;
    }

    // Szybki filtr 2: czy wzorzec przejeżdża przez którykolwiek przystanek zgłoszenia?
    const stopOff = patternStopOffset[p]!;
    const sCount = patternStopCount[p]!;
    const pStopGroupIds: string[] = new Array(sCount);
    let anyStopMatches = false;

    for (let pos = 0; pos < sCount; pos += 1) {
      const gid = stopGroupIds[patternStops[stopOff + pos]!]!;
      pStopGroupIds[pos] = gid;
      if (!anyStopMatches) {
        for (const m of patternStopMaps) {
          if (m.has(gid)) {
            anyStopMatches = true;
            break;
          }
        }
      }
    }

    if (!anyStopMatches) {
      continue;
    }

    // Zbierz wszystkie kursy wzorca i przytnij maski `canAlight` / `canBoard` dla dotkniętych kursów
    const surviving: AvoidanceCandidateTrip[] = [];
    let patternModified = false;

    const processTrip = (
      globalTripIdx: number,
      baseLocalTripIdx: number,
      origCanBoard: Uint8Array,
      origCanAlight: Uint8Array,
      tripArr: Int32Array,
      tripDep: Int32Array,
      tripRt: Uint8Array,
      tripPassed: Uint8Array,
      tripSkipped: Uint8Array,
    ): void => {
      const rIdx = tripRouteIdx[globalTripIdx]!;
      let firstAffectedPos = -1;

      if (affectedRouteMask[rIdx] === 1) {
        const byStop = disruptionsByLine.get(routeShortName[rIdx]!.trim());
        if (byStop) {
          for (let pos = 0; pos < sCount; pos += 1) {
            if (tripPassed[pos] === 1 || tripSkipped[pos] === 1) {
              continue;
            }
            const maxExpMs = byStop.get(pStopGroupIds[pos]!);
            if (maxExpMs === undefined) {
              continue;
            }
            const arrMs = originMs + tripArr[pos]! * 1000;
            const depMs = originMs + tripDep[pos]! * 1000;
            if (isStopVisitWithinDisruptionWindow(arrMs, depMs, nowMs, maxExpMs)) {
              firstAffectedPos = pos;
              break;
            }
          }
        }
      }

      if (firstAffectedPos === -1) {
        surviving.push({
          globalTripIdx,
          baseLocalTripIdx,
          tripId: tripId[globalTripIdx]!,
          serviceDate: tripServiceDate[globalTripIdx]!,
          canBoard: origCanBoard,
          canAlight: origCanAlight,
          maskKey: encodeMaskKey(origCanBoard, origCanAlight),
          arrTimes: tripArr,
          depTimes: tripDep,
          isRealtime: tripRt,
          isPassed: tripPassed,
          isSkipped: tripSkipped,
        });
        return;
      }

      patternModified = true;
      const customBoard = new Uint8Array(sCount);
      const customAlight = new Uint8Array(sCount);
      let firstBoard = -1;
      let lastAlight = -1;

      for (let pos = 0; pos < firstAffectedPos; pos += 1) {
        const b = origCanBoard[pos]!;
        const a = origCanAlight[pos]!;
        customBoard[pos] = b;
        customAlight[pos] = a;
        if (b === 1 && firstBoard === -1) {
          firstBoard = pos;
        }
        if (a === 1) {
          lastAlight = pos;
        }
      }

      if (firstBoard === -1 || lastAlight === -1 || firstBoard >= lastAlight) {
        // Kurs nie może już obsłużyć żadnego przejazdu kończącego się przed miejscem utrudnienia.
        return;
      }

      // Nie ma sensu wsiadać na pozycji `>= lastAlight`, bo dalej nie wolno wysiąść.
      for (let pos = lastAlight; pos < firstAffectedPos; pos += 1) {
        customBoard[pos] = 0;
      }

      surviving.push({
        globalTripIdx,
        baseLocalTripIdx,
        tripId: tripId[globalTripIdx]!,
        serviceDate: tripServiceDate[globalTripIdx]!,
        canBoard: customBoard,
        canAlight: customAlight,
        maskKey: encodeMaskKey(customBoard, customAlight),
        arrTimes: tripArr,
        depTimes: tripDep,
        isRealtime: tripRt,
        isPassed: tripPassed,
        isSkipped: tripSkipped,
      });
    };

    if (baseOverrideStart !== -1) {
      for (let subIdx = baseOverrideStart; subIdx < baseOverrideEnd; subIdx += 1) {
        const sub = activeBaseOverlay!.subPatterns[subIdx]!;
        for (let ti = 0; ti < sub.tripCount; ti += 1) {
          const off = ti * sCount;
          processTrip(
            sub.tripGlobalIdxs[ti]!,
            sub.baseLocalTripIdxs[ti]!,
            sub.canBoard,
            sub.canAlight,
            sub.arrTimes.subarray(off, off + sCount),
            sub.depTimes.subarray(off, off + sCount),
            sub.isRealtime.subarray(off, off + sCount),
            sub.isPassed.subarray(off, off + sCount),
            sub.isSkipped.subarray(off, off + sCount),
          );
        }
      }
    } else {
      const tripOff = patternTripOffset[p]!;
      const timeOff = patternTimeOffset[p]!;
      const baseCanBoard = patternCanBoard.subarray(stopOff, stopOff + sCount);
      const baseCanAlight = patternCanAlight.subarray(stopOff, stopOff + sCount);
      const zeros = new Uint8Array(sCount);

      for (let t = 0; t < baseTCount; t += 1) {
        const globalTrip = patternTripGlobalIdx[tripOff + t]!;
        const tripBase = timeOff + t * sCount;
        processTrip(
          globalTrip,
          t,
          baseCanBoard,
          baseCanAlight,
          arrTimes.subarray(tripBase, tripBase + sCount),
          depTimes.subarray(tripBase, tripBase + sCount),
          zeros,
          zeros,
          zeros,
        );
      }
    }

    if (!patternModified) {
      continue;
    }

    ensureMutableCopies();
    const startSubIdx = newSubPatterns!.length;

    const maskGroups = new Map<
      string,
      { canBoard: Uint8Array; canAlight: Uint8Array; trips: AvoidanceCandidateTrip[] }
    >();
    for (let i = 0; i < surviving.length; i += 1) {
      const item = surviving[i]!;
      const existing = maskGroups.get(item.maskKey);
      if (existing) {
        existing.trips.push(item);
      } else {
        maskGroups.set(item.maskKey, {
          canBoard: item.canBoard,
          canAlight: item.canAlight,
          trips: [item],
        });
      }
    }

    const sortedKeys = Array.from(maskGroups.keys()).sort(compareStringsAsc);
    for (const key of sortedKeys) {
      const group = maskGroups.get(key)!;
      group.trips.sort((a, b) => compareAvoidanceTrips(a, b, group.canBoard, group.canAlight));

      const chains: AvoidanceCandidateTrip[][] = [];
      for (let i = 0; i < group.trips.length; i += 1) {
        const cand = group.trips[i]!;
        let placed = false;
        for (let c = 0; c < chains.length; c += 1) {
          const chain = chains[c]!;
          if (
            isAvoidanceFifoCompatible(
              chain[chain.length - 1]!,
              cand,
              group.canBoard,
              group.canAlight,
            )
          ) {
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

        newSubPatterns!.push({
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

    newOverrideStart![p] = startSubIdx;
    newOverrideEnd![p] = newSubPatterns!.length;
  }

  if (newSubPatterns === null) {
    return { overlay: baseOverlay, hasBlockedTrips: false };
  }

  return {
    overlay: {
      rtVersion: null,
      validFromMs: nowMs,
      validUntilMs: nowMs,
      hasOverrides: true,
      patternOverrideStart: newOverrideStart!,
      patternOverrideEnd: newOverrideEnd!,
      subPatterns: newSubPatterns,
    },
    hasBlockedTrips: true,
  };
}
