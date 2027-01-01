import {
  haversine,
  MOBILE_TEXTS,
  type Journey,
  type JourneyAlert,
  type LatLon,
  type Leg,
  type PlanRefreshBody,
  type PlanRefreshResponse,
  type RefreshedJourney,
  type RefreshedRide,
  type RideLeg,
  type RideLegStop,
  type StopGroup,
  type WalkLeg,
} from '@kanaralert/shared';
import {
  formatDelayMinutes,
  getDepartureDataSourceLabel,
  getDepartureDataSourceLongLabel,
  resolveDepartureDataSource,
  type DepartureDataSource,
} from '../departures/departuresLogic';
import type { PlaceSelection } from './plannerState';
import {
  computeDisplayedMinuteDiff,
  formatWarsawIsoFromMs,
  formatWarsawTimeHHMM,
  parseIsoToMs,
  resolveCustomDeparture,
} from './plannerTime';

export const JOURNEY_REFRESH_INTERVAL_MS = 30_000;
export const FRESH_ARRIVAL_WINDOW_MS = 90_000;
const MIN_TRANSFER_BUFFER_MS = 60_000;
const MAX_REFRESH_JOURNEYS = 5;
const MAX_REFRESH_RIDES = 4;

export type JourneyDataSource = DepartureDataSource | 'partial_schedule';

export type JourneyTransferDisruption =
  | {
      readonly kind: 'missed_transfer';
      /** Indeks przesiadki w tablicy przejazdów (między rides[rideIndex] a rides[rideIndex + 1]). */
      readonly rideIndex: number;
      /** Indeks odcinka dojeżdżającego w `journey.legs`. */
      readonly arrivingLegIndex: number;
      /** Indeks odcinka, na który nie zdąży się przesiąść, w `journey.legs`. */
      readonly nextLegIndex: number;
      /** Nazwa przystanku przesiadkowego. */
      readonly stopName: string;
      /** Numer linii, na którą nie zdąży się przesiąść. */
      readonly nextLine: string;
      /** Przybliżone współrzędne przystanku przesiadkowego (wyłącznie w RAM, do dopasowania przystanku). */
      readonly stopCoord: LatLon | null;
    }
  | {
      readonly kind: 'canceled';
      /** Indeks odwołanego przejazdu w tablicy przejazdów. */
      readonly rideIndex: number;
      /** Indeks odwołanego przejazdu w `journey.legs`. */
      readonly legIndex: number;
      /** Numer odwołanej linii. */
      readonly line: string;
      /** Przystanek wsiadania dla odwołanego przejazdu. */
      readonly stopName: string;
      /** Przybliżone współrzędne przystanku wsiadania (wyłącznie w RAM). */
      readonly stopCoord: LatLon | null;
    };

export type JourneyLiveMeta = {
  readonly updatedAtMs: number;
  readonly disruption: JourneyTransferDisruption | null;
  readonly canceledLegIndices: readonly number[];
  readonly refreshUnavailable: boolean;
  readonly missedTransferRideIndex: number | null;
};

export type MergedJourneyResult = {
  readonly journey: Journey;
  readonly meta: JourneyLiveMeta;
};

export type JourneyTimingSummary = {
  readonly source: JourneyDataSource | null;
  readonly sourceLabel: string | null;
  readonly sourceLongLabel: string | null;
  readonly expectedDepartHHMM: string;
  readonly expectedArriveHHMM: string;
  readonly scheduledDepartHHMM: string;
  readonly scheduledArriveHHMM: string;
  readonly departDelayLabel: string | null;
  readonly arriveDelayLabel: string | null;
  /** Zwięzła etykieta opóźnienia obok głównej godziny (np. „+3 min”, „przyj. +4 min”). */
  readonly combinedDelayLabel: string | null;
  readonly isDelayed: boolean;
  readonly isEarly: boolean;
  /** `true` wyłącznie gdy wszystkie przejazdy mają dane na żywo i oba czasy są o czasie. */
  readonly isOnTime: boolean;
  readonly hasScheduleDifference: boolean;
  readonly hasAlerts: boolean;
};

export type JourneyPollingConditionInput = {
  readonly hasRefreshableJourneys: boolean;
  readonly isScreenFocused: boolean;
  readonly isAppActive: boolean;
};

export function createInitialJourneyLiveMeta(nowMs: number): JourneyLiveMeta {
  return {
    updatedAtMs: nowMs,
    disruption: null,
    canceledLegIndices: [],
    refreshUnavailable: false,
    missedTransferRideIndex: null,
  };
}

/**
 * Zwraca listę indeksów odcinków `kind === 'ride'` w `journey.legs`.
 */
export function getRideLegIndices(legs: readonly Leg[]): number[] {
  const indices: number[] = [];
  for (let i = 0; i < legs.length; i += 1) {
    if (legs[i]?.kind === 'ride') {
      indices.push(i);
    }
  }
  return indices;
}

/**
 * Sprawdza, czy połączenie zawiera co najmniej jeden przejazd (trasy piesze nie wymagają odświeżania).
 */
export function isJourneyRefreshable(journey: Pick<Journey, 'legs'>): boolean {
  return journey.legs.some((leg) => leg.kind === 'ride');
}

/**
 * Buduje żądanie `POST /v1/plan/refresh` dla 1–5 połączeń zawierających przejazdy.
 * Zwraca `null`, gdy żadne połączenie nie ma odcinków przejazdu.
 */
export function buildPlanRefreshBody(journeys: readonly Journey[]): PlanRefreshBody | null {
  const items: PlanRefreshBody['journeys'] = [];
  const seenIds = new Set<string>();

  for (const journey of journeys) {
    if (items.length >= MAX_REFRESH_JOURNEYS) {
      break;
    }
    if (seenIds.has(journey.id)) {
      continue;
    }
    const rideRefs = journey.legs
      .filter((leg): leg is RideLeg => leg.kind === 'ride')
      .slice(0, MAX_REFRESH_RIDES)
      .map((leg) => leg.ref);

    if (rideRefs.length === 0) {
      continue;
    }

    seenIds.add(journey.id);
    items.push({
      id: journey.id,
      rides: rideRefs,
    });
  }

  return items.length > 0 ? { journeys: items } : null;
}

/**
 * Przelicza `alerts[].legIndex` z odpowiedzi `/v1/plan/refresh` (indeks w `rides`)
 * na indeks w `journey.legs` (z uwzględnieniem dojść pieszych).
 */
export function remapRefreshAlertsToLegIndices(
  alerts: readonly JourneyAlert[],
  legs: readonly Leg[],
): JourneyAlert[] {
  const rideLegIndices = getRideLegIndices(legs);
  const mapped: JourneyAlert[] = [];

  for (const alert of alerts) {
    const legIndex = rideLegIndices[alert.legIndex];
    if (legIndex === undefined) {
      continue;
    }
    mapped.push({
      ...alert,
      legIndex,
    });
  }

  return sortJourneyAlertsForDisplay(mapped);
}

/**
 * Sortuje utrudnienia: najpierw potwierdzone, potem w kolejności odcinków na trasie.
 */
export function sortJourneyAlertsForDisplay(alerts: readonly JourneyAlert[]): JourneyAlert[] {
  return [...alerts].sort((a, b) => {
    if (a.confirmed !== b.confirmed) {
      return a.confirmed ? -1 : 1;
    }
    if (a.legIndex !== b.legIndex) {
      return a.legIndex - b.legIndex;
    }
    return a.incidentId.localeCompare(b.incidentId);
  });
}

function getLegDurationMs(leg: Pick<WalkLeg, 'departAt' | 'arriveAt'>): number {
  const start = parseIsoToMs(leg.departAt);
  const end = parseIsoToMs(leg.arriveAt);
  if (start === null || end === null || end <= start) {
    return 0;
  }
  return end - start;
}

function mergeRideStopsPreservingPast(
  prevStops: readonly RideLegStop[],
  nextStops: readonly RideLegStop[],
  nowMs: number,
  nextRealtime: boolean,
): RideLegStop[] {
  if (nextStops.length === 0) {
    return [...prevStops];
  }
  const prevByNameAndScheduled = new Map<string, RideLegStop>();
  for (const stop of prevStops) {
    prevByNameAndScheduled.set(`${stop.name}|${stop.scheduledAt}`, stop);
  }

  return nextStops.map((nextStop) => {
    const prev = prevByNameAndScheduled.get(`${nextStop.name}|${nextStop.scheduledAt}`);
    if (!prev) {
      return nextStop;
    }
    const prevAtMs = parseIsoToMs(prev.at);
    const nextAtMs = parseIsoToMs(nextStop.at);
    if (prevAtMs !== null && prevAtMs <= nowMs) {
      // Przystanek już minięty — nie cofamy jego godziny (szczególnie po utracie danych na żywo).
      if (!nextRealtime || (nextAtMs !== null && nextAtMs < prevAtMs)) {
        return prev;
      }
    }
    return nextStop;
  });
}

/**
 * Odcinek uznajemy za potwierdzony jako przyjechany tylko wtedy, gdy jego planowany/ostatni
 * przyjazd już minął ORAZ ostatni udany stan był świeży względem tego przyjazdu (≤ 90 s przed nim lub po nim).
 * Po przerwie w odświeżaniu (np. telefon w kieszeni) stare dane nie mogą blokować świeżego `realtime: true`.
 */
function wasArrivalConfirmedByFreshState(
  prevArriveMs: number | null,
  nowMs: number,
  prevUpdatedAtMs: number,
): boolean {
  if (prevArriveMs === null || prevArriveMs > nowMs) {
    return false;
  }
  return prevUpdatedAtMs >= prevArriveMs - FRESH_ARRIVAL_WINDOW_MS;
}

function mergeSingleRideLeg(
  prevRide: RideLeg,
  nextRide: RefreshedRide | null | undefined,
  nowMs: number,
  wasPreviouslyCanceled: boolean,
  prevUpdatedAtMs: number,
): { ride: RideLeg; wasMissing: boolean; isCanceled: boolean } {
  if (!nextRide) {
    return { ride: prevRide, wasMissing: true, isCanceled: wasPreviouslyCanceled };
  }

  const prevDepartMs = parseIsoToMs(prevRide.departAt);
  const prevArriveMs = parseIsoToMs(prevRide.arriveAt);

  // Odcinek raz oznaczony jako odwołany zostaje odwołany także po swojej godzinie przyjazdu,
  // dopóki serwer nie cofnie odwołania przed godziną odjazdu.
  if (wasPreviouslyCanceled) {
    const uncanceledBeforeDeparture =
      !nextRide.canceled && prevDepartMs !== null && nowMs < prevDepartMs;
    if (!uncanceledBeforeDeparture) {
      return {
        ride: nextRide.canceled
          ? {
              ...prevRide,
              departAt: nextRide.departAt,
              arriveAt: nextRide.arriveAt,
              scheduledDepartAt: nextRide.scheduledDepartAt,
              scheduledArriveAt: nextRide.scheduledArriveAt,
              delayS: nextRide.delayS,
              realtime: nextRide.realtime,
              stops: nextRide.stops.length > 0 ? nextRide.stops : prevRide.stops,
            }
          : prevRide,
        wasMissing: false,
        isCanceled: true,
      };
    }
  } else if (prevArriveMs !== null && prevArriveMs <= nowMs) {
    // Odcinek nie był odwołany i jego poprzedni przyjazd już minął:
    // - przy świeżym poprzednim stanie uznajemy go za przejechany i nie nadpisujemy,
    // - przy starym stanie (po przerwie w odświeżaniu) i `realtime: false` nadal nie cofamy godzin do rozkładu,
    // - przy starym stanie i świeżym `realtime: true` przyjmujemy aktualne dane serwera.
    if (
      wasArrivalConfirmedByFreshState(prevArriveMs, nowMs, prevUpdatedAtMs) ||
      !nextRide.realtime
    ) {
      return { ride: prevRide, wasMissing: false, isCanceled: false };
    }
  }

  if (nextRide.canceled) {
    return {
      ride: {
        ...prevRide,
        departAt: nextRide.departAt,
        arriveAt: nextRide.arriveAt,
        scheduledDepartAt: nextRide.scheduledDepartAt,
        scheduledArriveAt: nextRide.scheduledArriveAt,
        delayS: nextRide.delayS,
        realtime: nextRide.realtime,
        stops: nextRide.stops.length > 0 ? nextRide.stops : prevRide.stops,
      },
      wasMissing: false,
      isCanceled: true,
    };
  }

  const nextDepartMs = parseIsoToMs(nextRide.departAt);
  const nextArriveMs = parseIsoToMs(nextRide.arriveAt);

  // Odcinek w trakcie jazdy (już odjechał, jeszcze nie dojechał):
  // jeśli RT nagle zniknie i serwer cofnie się do rozkładu, nie cofamy godzin w tył.
  if (prevDepartMs !== null && prevDepartMs <= nowMs) {
    if (
      prevRide.realtime &&
      !nextRide.realtime &&
      nextArriveMs !== null &&
      prevArriveMs !== null &&
      nextArriveMs < prevArriveMs
    ) {
      return { ride: prevRide, wasMissing: false, isCanceled: false };
    }

    const keepDepart = !nextRide.realtime || (nextDepartMs !== null && nextDepartMs < prevDepartMs);

    return {
      ride: {
        ...prevRide,
        departAt: keepDepart ? prevRide.departAt : nextRide.departAt,
        arriveAt: nextRide.arriveAt,
        scheduledDepartAt: nextRide.scheduledDepartAt,
        scheduledArriveAt: nextRide.scheduledArriveAt,
        delayS: nextRide.delayS,
        realtime: nextRide.realtime,
        stops: mergeRideStopsPreservingPast(
          prevRide.stops,
          nextRide.stops,
          nowMs,
          nextRide.realtime,
        ),
      },
      wasMissing: false,
      isCanceled: false,
    };
  }

  return {
    ride: {
      ...prevRide,
      departAt: nextRide.departAt,
      arriveAt: nextRide.arriveAt,
      scheduledDepartAt: nextRide.scheduledDepartAt,
      scheduledArriveAt: nextRide.scheduledArriveAt,
      delayS: nextRide.delayS,
      realtime: nextRide.realtime,
      stops: nextRide.stops.length > 0 ? nextRide.stops : prevRide.stops,
    },
    wasMissing: false,
    isCanceled: false,
  };
}

/**
 * Przesuwa odcinki piesze razem z zaktualizowanymi przejazdami:
 * - dojścia przed pierwszym przejazdem kotwiczone są wstecz od jego `departAt`,
 * - dojścia przesiadkowe i końcowe kotwiczone są wprzód od `arriveAt` poprzedniego odcinka.
 */
function shiftWalkLegsWithRides(legs: readonly Leg[]): Leg[] {
  const firstRideIdx = legs.findIndex((leg) => leg.kind === 'ride');
  if (firstRideIdx === -1) {
    return [...legs];
  }

  const result: Leg[] = [...legs];

  // Dojścia przed pierwszym przejazdem (idąc wstecz od pierwszego przejazdu).
  let anchorMs = parseIsoToMs(result[firstRideIdx]!.departAt);
  for (let i = firstRideIdx - 1; i >= 0 && anchorMs !== null; i -= 1) {
    const leg = result[i]!;
    if (leg.kind !== 'walk') {
      continue;
    }
    const durationMs = getLegDurationMs(leg);
    const arriveMs = anchorMs;
    const departMs = arriveMs - durationMs;
    result[i] = {
      ...leg,
      departAt: formatWarsawIsoFromMs(departMs),
      arriveAt: formatWarsawIsoFromMs(arriveMs),
    };
    anchorMs = departMs;
  }

  // Dojścia przesiadkowe i końcowe (idąc wprzód od pierwszego przejazdu).
  for (let i = firstRideIdx + 1; i < result.length; i += 1) {
    const leg = result[i]!;
    if (leg.kind !== 'walk') {
      continue;
    }
    const prevLeg = result[i - 1]!;
    const prevArriveMs = parseIsoToMs(prevLeg.arriveAt);
    if (prevArriveMs === null) {
      continue;
    }
    const durationMs = getLegDurationMs(leg);
    result[i] = {
      ...leg,
      departAt: formatWarsawIsoFromMs(prevArriveMs),
      arriveAt: formatWarsawIsoFromMs(prevArriveMs + durationMs),
    };
  }

  return result;
}

function getTransferWalkDurationMs(
  legs: readonly Leg[],
  arrivingLegIndex: number,
  nextLegIndex: number,
): number {
  let walkMs = 0;
  for (let i = arrivingLegIndex + 1; i < nextLegIndex; i += 1) {
    const leg = legs[i];
    if (leg?.kind === 'walk') {
      walkMs += getLegDurationMs(leg);
    }
  }
  return walkMs;
}

function getLastCoord(path: readonly LatLon[]): LatLon | null {
  return path.length > 0 ? path[path.length - 1]! : null;
}

function getFirstCoord(path: readonly LatLon[]): LatLon | null {
  return path.length > 0 ? path[0]! : null;
}

function isTransferAlreadyCompleted(params: {
  prevArrivingRide: RideLeg;
  prevNextRide: RideLeg;
  transferWalkMs: number;
  transferRideIndex: number;
  nowMs: number;
  prevMeta?: JourneyLiveMeta;
}): boolean {
  const { prevArrivingRide, prevNextRide, transferWalkMs, transferRideIndex, nowMs, prevMeta } =
    params;

  if (prevMeta?.missedTransferRideIndex === transferRideIndex) {
    return false;
  }

  const prevArriveMs = parseIsoToMs(prevArrivingRide.arriveAt);
  const prevNextDepartMs = parseIsoToMs(prevNextRide.departAt);
  if (prevArriveMs === null || prevNextDepartMs === null) {
    return false;
  }

  const prevUpdatedAtMs = prevMeta?.updatedAtMs ?? nowMs;
  // Przesiadka odbyła się przed `nowMs` tylko wtedy, gdy poprzedni stan był świeży względem przyjazdu
  // i przesiadka była wykonalna w dotychczasowym stanie połączenia.
  const arrivalConfirmed = wasArrivalConfirmedByFreshState(prevArriveMs, nowMs, prevUpdatedAtMs);
  const nextInPast = prevNextDepartMs <= nowMs;
  const wasFeasible = prevArriveMs + transferWalkMs + MIN_TRANSFER_BUFFER_MS <= prevNextDepartMs;
  return arrivalConfirmed && nextInPast && wasFeasible;
}

function detectUpcomingDisruption(params: {
  prevLegs: readonly Leg[];
  mergedLegs: readonly Leg[];
  rideLegIndices: readonly number[];
  canceledLegIndices: ReadonlySet<number>;
  serverMissedTransferIndex: number | null;
  nowMs: number;
  prevMeta?: JourneyLiveMeta;
}): { disruption: JourneyTransferDisruption | null; missedTransferRideIndex: number | null } {
  const {
    prevLegs,
    mergedLegs,
    rideLegIndices,
    canceledLegIndices,
    serverMissedTransferIndex,
    nowMs,
    prevMeta,
  } = params;

  // 1. Najpierw sprawdzamy pierwszy nieukończony odwołany kurs.
  for (let rideIdx = 0; rideIdx < rideLegIndices.length; rideIdx += 1) {
    const legIndex = rideLegIndices[rideIdx]!;
    if (!canceledLegIndices.has(legIndex)) {
      continue;
    }
    const leg = mergedLegs[legIndex] as RideLeg;
    return {
      disruption: {
        kind: 'canceled',
        rideIndex: rideIdx,
        legIndex,
        line: leg.line,
        stopName: leg.from,
        stopCoord: getFirstCoord(leg.path),
      },
      missedTransferRideIndex: null,
    };
  }

  // 2. Następnie sprawdzamy wyłącznie przesiadki jeszcze przed pasażerem (albo niezrealizowane).
  for (let rideIdx = 0; rideIdx < rideLegIndices.length - 1; rideIdx += 1) {
    const arrivingLegIndex = rideLegIndices[rideIdx]!;
    const nextLegIndex = rideLegIndices[rideIdx + 1]!;

    const prevArrivingRide = prevLegs[arrivingLegIndex] as RideLeg;
    const prevNextRide = prevLegs[nextLegIndex] as RideLeg;
    const mergedArrivingRide = mergedLegs[arrivingLegIndex] as RideLeg;
    const mergedNextRide = mergedLegs[nextLegIndex] as RideLeg;

    const transferWalkMs = getTransferWalkDurationMs(prevLegs, arrivingLegIndex, nextLegIndex);

    if (
      isTransferAlreadyCompleted({
        prevArrivingRide,
        prevNextRide,
        transferWalkMs,
        transferRideIndex: rideIdx,
        nowMs,
        prevMeta,
      })
    ) {
      continue;
    }

    const prevArriveMs = parseIsoToMs(prevArrivingRide.arriveAt);
    const prevNextDepartMs = parseIsoToMs(prevNextRide.departAt);
    const prevUpdatedAtMs = prevMeta?.updatedAtMs ?? nowMs;
    // Pasażer już wysiadł z odcinka dojeżdżającego przy wykonalnej przesiadce (potwierdzone świeżym stanem):
    // serwer nie zna historii i mógł powiększyć opóźnienie po wysiadce (dziennik T32),
    // więc pomijamy serverMissedTransferIndex, ale zachowujemy lokalne wykrycie (np. przyspieszenie kolejnego kursu).
    const alreadyAlightedFeasibly =
      prevMeta?.missedTransferRideIndex !== rideIdx &&
      wasArrivalConfirmedByFreshState(prevArriveMs, nowMs, prevUpdatedAtMs) &&
      prevArriveMs !== null &&
      prevNextDepartMs !== null &&
      prevArriveMs + transferWalkMs + MIN_TRANSFER_BUFFER_MS <= prevNextDepartMs;

    const arrivedMs = parseIsoToMs(mergedArrivingRide.arriveAt);
    const nextDepartMs = parseIsoToMs(mergedNextRide.departAt);
    const locallyMissed =
      arrivedMs !== null &&
      nextDepartMs !== null &&
      arrivedMs + transferWalkMs + MIN_TRANSFER_BUFFER_MS > nextDepartMs;

    const serverReported = !alreadyAlightedFeasibly && serverMissedTransferIndex === rideIdx;

    if (serverReported || locallyMissed) {
      return {
        disruption: {
          kind: 'missed_transfer',
          rideIndex: rideIdx,
          arrivingLegIndex,
          nextLegIndex,
          stopName: mergedArrivingRide.to,
          nextLine: mergedNextRide.line,
          stopCoord: getLastCoord(mergedArrivingRide.path) ?? getFirstCoord(mergedNextRide.path),
        },
        missedTransferRideIndex: rideIdx,
      };
    }
  }

  return { disruption: null, missedTransferRideIndex: null };
}

function mergeAlertsForRefreshedJourney(params: {
  prevAlerts: readonly JourneyAlert[];
  refreshed: RefreshedJourney;
  legs: readonly Leg[];
  rideLegIndices: readonly number[];
  missingRideLegIndices: ReadonlySet<number>;
}): JourneyAlert[] {
  const { prevAlerts, refreshed, legs, rideLegIndices, missingRideLegIndices } = params;

  // Gdy żaden przejazd nie został odnaleziony, zostawiamy ostatnie znane utrudnienia.
  if (missingRideLegIndices.size === rideLegIndices.length) {
    return sortJourneyAlertsForDisplay(prevAlerts);
  }

  const mappedFresh = remapRefreshAlertsToLegIndices(refreshed.alerts, legs);

  if (missingRideLegIndices.size === 0) {
    return mappedFresh;
  }

  // Częściowy brak danych: dla odświeżonych przejazdów bierzemy świeże alerty,
  // a dla brakujących (`null`) zachowujemy poprzednie.
  const combined: JourneyAlert[] = [...mappedFresh];
  const seenIncidentIds = new Set(mappedFresh.map((alert) => alert.incidentId));

  for (const prevAlert of prevAlerts) {
    if (
      missingRideLegIndices.has(prevAlert.legIndex) &&
      !seenIncidentIds.has(prevAlert.incidentId)
    ) {
      seenIncidentIds.add(prevAlert.incidentId);
      combined.push(prevAlert);
    }
  }

  return sortJourneyAlertsForDisplay(combined);
}

/**
 * Czysta funkcja łącząca połączenie z odpowiedzią `/v1/plan/refresh` w podanym czasie `nowMs` (z `appClock`):
 * - zachowuje `id` oraz strukturę połączenia,
 * - nie nadpisuje już przejechanych odcinków i nie cofa godzin po zakończeniu kursu,
 * - przesuwa dojścia piesze razem z przejazdami i przelicza `departAt`, `arriveAt`, `durationS`,
 * - przelicza `alerts[].legIndex` z indeksu `rides` na indeks `legs`,
 * - ignoruje `missedTransferIndex` dla przesiadek już odbytych,
 * - przy `found: false` lub `null` w `rides` zostawia ostatnie znane godziny i sygnalizuje brak danych.
 */
export function mergeJourneyWithRefresh(
  journey: Journey,
  refreshed: RefreshedJourney | null | undefined,
  nowMs: number,
  prevMeta?: JourneyLiveMeta,
): MergedJourneyResult {
  const baseMeta = prevMeta ?? createInitialJourneyLiveMeta(nowMs);

  // Brak pozycji w odpowiedzi (np. połączenie było już w locie z innego ekranu lub odpowiedź z poprzedniego wyszukiwania):
  // zostawiamy połączenie i jego metadane bez zmian.
  if (refreshed === undefined) {
    return {
      journey,
      meta: baseMeta,
    };
  }

  if (refreshed === null) {
    return {
      journey,
      meta: {
        ...baseMeta,
        refreshUnavailable: true,
      },
    };
  }

  const rideLegIndices = getRideLegIndices(journey.legs);
  if (rideLegIndices.length === 0) {
    return {
      journey,
      meta: {
        ...baseMeta,
        updatedAtMs: nowMs,
        refreshUnavailable: false,
      },
    };
  }

  const updatedLegs: Leg[] = [...journey.legs];
  const missingRideLegIndices = new Set<number>();
  const canceledLegIndicesSet = new Set<number>();
  const prevCanceledSet = new Set(baseMeta.canceledLegIndices);

  for (let rideIdx = 0; rideIdx < rideLegIndices.length; rideIdx += 1) {
    const legIndex = rideLegIndices[rideIdx]!;
    const prevRide = journey.legs[legIndex] as RideLeg;
    const refreshedRide = refreshed.rides[rideIdx];

    const merged = mergeSingleRideLeg(
      prevRide,
      refreshedRide,
      nowMs,
      prevCanceledSet.has(legIndex),
      baseMeta.updatedAtMs,
    );
    updatedLegs[legIndex] = merged.ride;

    if (merged.wasMissing) {
      missingRideLegIndices.add(legIndex);
    }
    if (merged.isCanceled) {
      canceledLegIndicesSet.add(legIndex);
    }
  }

  const allRidesMissing = missingRideLegIndices.size === rideLegIndices.length;
  const anyRideMissing = missingRideLegIndices.size > 0;
  const refreshUnavailable = !refreshed.found || anyRideMissing;

  const shiftedLegs = shiftWalkLegsWithRides(updatedLegs);

  const firstLeg = shiftedLegs[0]!;
  const lastLeg = shiftedLegs[shiftedLegs.length - 1]!;
  const departAt = firstLeg.departAt;
  const arriveAt = lastLeg.arriveAt;
  const departMs = parseIsoToMs(departAt);
  const arriveMs = parseIsoToMs(arriveAt);
  const durationS =
    departMs !== null && arriveMs !== null && arriveMs >= departMs
      ? Math.round((arriveMs - departMs) / 1000)
      : journey.durationS;

  const mergedAlerts = mergeAlertsForRefreshedJourney({
    prevAlerts: journey.alerts,
    refreshed,
    legs: shiftedLegs,
    rideLegIndices,
    missingRideLegIndices,
  });

  const { disruption, missedTransferRideIndex } = detectUpcomingDisruption({
    prevLegs: journey.legs,
    mergedLegs: shiftedLegs,
    rideLegIndices,
    canceledLegIndices: canceledLegIndicesSet,
    serverMissedTransferIndex: refreshed.missedTransferIndex,
    nowMs,
    prevMeta: baseMeta,
  });

  const mergedJourney: Journey = {
    ...journey,
    departAt,
    arriveAt,
    durationS,
    legs: shiftedLegs,
    alerts: mergedAlerts,
  };

  return {
    journey: mergedJourney,
    meta: {
      updatedAtMs: allRidesMissing ? baseMeta.updatedAtMs : nowMs,
      disruption,
      canceledLegIndices: [...canceledLegIndicesSet].sort((a, b) => a - b),
      refreshUnavailable,
      missedTransferRideIndex,
    },
  };
}

/**
 * Odświeża listę połączeń w miejscu: kolejność oraz `id` nigdy nie ulegają zmianie.
 * Połączenia nieobecne w `response.journeys` pozostają bez zmian wraz ze swoimi metadanymi.
 */
export function mergeJourneysListWithRefresh(
  journeys: readonly Journey[],
  response: PlanRefreshResponse,
  nowMs: number,
  prevMetaById: ReadonlyMap<string, JourneyLiveMeta> = new Map(),
): {
  journeys: Journey[];
  metaById: Map<string, JourneyLiveMeta>;
  matchedCount: number;
} {
  const refreshedById = new Map<string, RefreshedJourney>();
  for (const item of response.journeys) {
    refreshedById.set(item.id, item);
  }

  const nextJourneys: Journey[] = [];
  const nextMetaById = new Map<string, JourneyLiveMeta>();
  let matchedCount = 0;

  for (const journey of journeys) {
    const prevMeta = prevMetaById.get(journey.id);
    if (!isJourneyRefreshable(journey)) {
      nextJourneys.push(journey);
      nextMetaById.set(journey.id, prevMeta ?? createInitialJourneyLiveMeta(nowMs));
      continue;
    }

    const refreshed = refreshedById.get(journey.id);
    if (refreshed === undefined) {
      nextJourneys.push(journey);
      nextMetaById.set(journey.id, prevMeta ?? createInitialJourneyLiveMeta(nowMs));
      continue;
    }

    matchedCount += 1;
    const merged = mergeJourneyWithRefresh(journey, refreshed, nowMs, prevMeta);
    nextJourneys.push(merged.journey);
    nextMetaById.set(journey.id, merged.meta);
  }

  return {
    journeys: nextJourneys,
    metaById: nextMetaById,
    matchedCount,
  };
}

/**
 * Uczciwe rozróżnienie źródła danych całego połączenia:
 * - brak przejazdów (trasa piesza) → `null`,
 * - wszystkie przejazdy bez danych na żywo → `'schedule'` („rozkład”),
 * - wszystkie przejazdy z danymi na żywo → `'demo'` lub `'live'` (jak w Odjazdach),
 * - część przejazdów z danymi na żywo, a część tylko z rozkładu → `'partial_schedule'` („częściowo rozkład”).
 */
export function resolveJourneyDataSource(
  journey: Pick<Journey, 'legs'>,
  demoMode: boolean,
): JourneyDataSource | null {
  const rideLegs = journey.legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
  if (rideLegs.length === 0) {
    return null;
  }

  let realtimeCount = 0;
  for (const ride of rideLegs) {
    if (ride.realtime) {
      realtimeCount += 1;
    }
  }

  if (realtimeCount === 0) {
    return 'schedule';
  }
  if (realtimeCount === rideLegs.length) {
    return resolveDepartureDataSource(true, demoMode);
  }
  return 'partial_schedule';
}

export function getJourneyDataSourceLabel(source: JourneyDataSource): string {
  if (source === 'partial_schedule') {
    return MOBILE_TEXTS.planner.live.sourcePartialSchedule;
  }
  return getDepartureDataSourceLabel(source);
}

export function getJourneyDataSourceLongLabel(source: JourneyDataSource): string {
  if (source === 'partial_schedule') {
    return MOBILE_TEXTS.planner.live.sourcePartialScheduleLong;
  }
  return getDepartureDataSourceLongLabel(source);
}

/**
 * Wyznacza rozkładowe granice połączenia (`scheduledDepartMs`, `scheduledArriveMs`),
 * przesuwając dojścia przed pierwszym i po ostatnim przejeździe do godzin rozkładowych.
 */
export function getJourneyScheduledBoundsMs(
  journey: Pick<Journey, 'departAt' | 'arriveAt' | 'legs'>,
): {
  scheduledDepartMs: number | null;
  scheduledArriveMs: number | null;
} {
  const rideIndices = getRideLegIndices(journey.legs);
  if (rideIndices.length === 0) {
    return {
      scheduledDepartMs: parseIsoToMs(journey.departAt),
      scheduledArriveMs: parseIsoToMs(journey.arriveAt),
    };
  }

  const firstRideIdx = rideIndices[0]!;
  const lastRideIdx = rideIndices[rideIndices.length - 1]!;
  const firstRide = journey.legs[firstRideIdx] as RideLeg;
  const lastRide = journey.legs[lastRideIdx] as RideLeg;

  let leadingWalkMs = 0;
  for (let i = 0; i < firstRideIdx; i += 1) {
    const leg = journey.legs[i]!;
    if (leg.kind === 'walk') {
      leadingWalkMs += getLegDurationMs(leg);
    }
  }

  let trailingWalkMs = 0;
  for (let i = lastRideIdx + 1; i < journey.legs.length; i += 1) {
    const leg = journey.legs[i]!;
    if (leg.kind === 'walk') {
      trailingWalkMs += getLegDurationMs(leg);
    }
  }

  const firstSchedMs = parseIsoToMs(firstRide.scheduledDepartAt);
  const lastSchedMs = parseIsoToMs(lastRide.scheduledArriveAt);

  return {
    scheduledDepartMs:
      firstSchedMs !== null ? firstSchedMs - leadingWalkMs : parseIsoToMs(journey.departAt),
    scheduledArriveMs:
      lastSchedMs !== null ? lastSchedMs + trailingWalkMs : parseIsoToMs(journey.arriveAt),
  };
}

function formatDisplayedMinuteDelay(diffMin: number | null): string | null {
  if (diffMin === null || diffMin === 0) {
    return null;
  }
  return formatDelayMinutes(diffMin * 60);
}

/**
 * Wyznacza podsumowanie godzin przewidywanych, rozkładowych, opóźnienia i źródła danych
 * dla karty i nagłówka szczegółów połączenia.
 * Różnice minut liczone są z wyświetlanych godzin HH:MM, aby odejmowanie zawsze się zgadzało.
 */
export function getJourneyTimingSummary(
  journey: Pick<Journey, 'departAt' | 'arriveAt' | 'legs' | 'alerts'>,
  demoMode: boolean,
): JourneyTimingSummary {
  const source = resolveJourneyDataSource(journey, demoMode);
  const expectedDepartHHMM = formatWarsawTimeHHMM(journey.departAt);
  const expectedArriveHHMM = formatWarsawTimeHHMM(journey.arriveAt);
  const { scheduledDepartMs, scheduledArriveMs } = getJourneyScheduledBoundsMs(journey);
  const scheduledDepartHHMM =
    scheduledDepartMs !== null ? formatWarsawTimeHHMM(scheduledDepartMs) : expectedDepartHHMM;
  const scheduledArriveHHMM =
    scheduledArriveMs !== null ? formatWarsawTimeHHMM(scheduledArriveMs) : expectedArriveHHMM;

  const rideLegs = journey.legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
  const firstRide = rideLegs[0] ?? null;
  const lastRide = rideLegs[rideLegs.length - 1] ?? null;

  const departDelayMin =
    firstRide?.realtime && scheduledDepartMs !== null
      ? computeDisplayedMinuteDiff(journey.departAt, scheduledDepartMs)
      : null;
  const arriveDelayMin =
    lastRide?.realtime && scheduledArriveMs !== null
      ? computeDisplayedMinuteDiff(journey.arriveAt, scheduledArriveMs)
      : null;

  const departDelayLabel = formatDisplayedMinuteDelay(departDelayMin);
  const arriveDelayLabel = formatDisplayedMinuteDelay(arriveDelayMin);

  let combinedDelayLabel: string | null = null;
  if (departDelayLabel && arriveDelayLabel) {
    combinedDelayLabel =
      departDelayLabel === arriveDelayLabel
        ? departDelayLabel
        : `odj. ${departDelayLabel} · przyj. ${arriveDelayLabel}`;
  } else if (departDelayLabel) {
    combinedDelayLabel = rideLegs.length > 1 ? `odj. ${departDelayLabel}` : departDelayLabel;
  } else if (arriveDelayLabel) {
    combinedDelayLabel = rideLegs.length > 1 ? `przyj. ${arriveDelayLabel}` : arriveDelayLabel;
  }

  const isDelayed =
    (departDelayLabel !== null && !departDelayLabel.startsWith('-')) ||
    (arriveDelayLabel !== null && !arriveDelayLabel.startsWith('-'));
  const isEarly =
    !isDelayed &&
    ((departDelayLabel !== null && departDelayLabel.startsWith('-')) ||
      (arriveDelayLabel !== null && arriveDelayLabel.startsWith('-')));

  const allRealtime = source === 'live' || source === 'demo';
  const hasAlerts = journey.alerts.length > 0;
  // Bez danych na żywo (rozkład lub połączenie mieszane) nie pokazujemy „o czasie”.
  const isOnTime = allRealtime && combinedDelayLabel === null && !hasAlerts;
  const hasScheduleDifference =
    combinedDelayLabel !== null &&
    (scheduledDepartHHMM !== expectedDepartHHMM || scheduledArriveHHMM !== expectedArriveHHMM);

  return {
    source,
    sourceLabel: source ? getJourneyDataSourceLabel(source) : null,
    sourceLongLabel: source ? getJourneyDataSourceLongLabel(source) : null,
    expectedDepartHHMM,
    expectedArriveHHMM,
    scheduledDepartHHMM,
    scheduledArriveHHMM,
    departDelayLabel,
    arriveDelayLabel,
    combinedDelayLabel,
    isDelayed,
    isEarly,
    isOnTime,
    hasScheduleDifference,
    hasAlerts,
  };
}

/**
 * Zwięzłe, neutralne ostrzeżenie w jednej linii na karcie połączenia:
 * kategoria, linia, przystanek i status potwierdzenia (np. „Awaria na 13, Politechnika · potwierdzone”).
 */
export function formatJourneyAlertShort(alert: JourneyAlert, extraCount = 0): string {
  const live = MOBILE_TEXTS.planner.live;
  const category =
    alert.category === 'breakdown' ? live.alertBreakdownShort : live.alertDelayDetourShort;
  const place = alert.line
    ? `${category} ${live.alertLinePrefix} ${alert.line}, ${alert.stopName}`
    : `${category}, ${alert.stopName}`;
  const status = alert.confirmed ? live.alertConfirmed : live.alertUnconfirmed;
  const extraSuffix = extraCount > 0 ? ` (${live.moreAlertsPrefix}${extraCount})` : '';
  return `${place} · ${status}${extraSuffix}`;
}

/**
 * Pełna, neutralna treść ostrzeżenia w szczegółach połączenia (bez obwiniania i bez obietnic).
 */
export function formatJourneyAlertFull(alert: JourneyAlert): string {
  const live = MOBILE_TEXTS.planner.live;
  const category =
    alert.category === 'breakdown' ? live.alertBreakdownFull : live.alertDelayDetourFull;
  const place = alert.line
    ? `${category} ${live.alertLineFullPrefix} ${alert.line}, ${alert.stopName}`
    : `${category}, ${alert.stopName}`;
  const status = alert.confirmed ? live.alertConfirmed : live.alertUnconfirmed;
  return `${place} (${status}). ${live.timesMayChangeSentence}`;
}

/**
 * Neutralny komunikat o straconej przesiadce lub odwołanym kursie: mówi wprost, co i gdzie się stało.
 */
export function formatDisruptionMessage(disruption: JourneyTransferDisruption): string {
  const live = MOBILE_TEXTS.planner.live;
  if (disruption.kind === 'canceled') {
    return `${live.canceledRidePrefix} ${disruption.line} ${live.canceledRideFromPrefix} ${disruption.stopName}.`;
  }
  return `${live.missedTransferAt} ${disruption.stopName} (${live.missedTransferLinePrefix} ${disruption.nextLine}).`;
}

/**
 * Formatuje informację „Stan z HH:MM” z podanego znacznika czasu (z `appClock`).
 */
export function formatStaleTimestampLabel(updatedAtMs: number): string {
  return `${MOBILE_TEXTS.planner.live.staleAtPrefix} ${formatWarsawTimeHHMM(updatedAtMs)}`;
}

/**
 * Odświeżanie połączeń co 30 s działa wyłącznie, gdy są połączenia z przejazdami,
 * ekran jest widoczny oraz aplikacja jest na pierwszym planie.
 */
export function shouldPollJourneys(input: JourneyPollingConditionInput): boolean {
  return input.hasRefreshableJourneys && input.isScreenFocused && input.isAppActive;
}

/**
 * Wylicza czas oczekiwania (ms) do kolejnego odświeżenia na podstawie czasu ostatniej aktualizacji.
 */
export function computeNextRefreshDelayMs(params: {
  lastUpdatedAtMs: number | null;
  nowMs: number;
  intervalMs?: number;
}): number {
  const intervalMs = params.intervalMs ?? JOURNEY_REFRESH_INTERVAL_MS;
  if (params.lastUpdatedAtMs === null) {
    return 0;
  }
  const elapsedMs = params.nowMs - params.lastUpdatedAtMs;
  if (elapsedMs < 0) {
    // Zegar demo się cofnął — czekamy pełny interwał zamiast pętli 0 ms.
    return intervalMs;
  }
  return Math.max(0, intervalMs - elapsedMs);
}

export type JourneyRefreshCoordinator = {
  /**
   * Wysyła jedno zbiorcze żądanie `/v1/plan/refresh` dla podanych połączeń,
   * pomijając te, dla których żądanie jest już w toku (brak podwójnych żądań).
   */
  refresh: (journeys: readonly Journey[]) => Promise<PlanRefreshResponse | null>;
  isInFlight: (journeyId: string) => boolean;
  getInFlightCount: () => number;
};

export type PlannerSearchContext = {
  readonly from: PlaceSelection;
  readonly fromQuery: string;
  readonly to: PlaceSelection;
  readonly toQuery: string;
  readonly timeMode: 'now' | 'custom';
  readonly customTime: { readonly hour: number; readonly minute: number } | null;
  readonly departAtIso?: string;
};

export type ResolvedJourneyReplan =
  | {
      readonly kind: 'repeat_original';
      /** Zapamiętane w RAM zapytanie aktywnej podróży (powtarzane przed pierwszym odjazdem). */
      readonly searchContext?: PlannerSearchContext | null;
    }
  | {
      readonly kind: 'from_stop_to_destination';
      readonly fromStopName: string;
      readonly fromCoord: LatLon | null;
      readonly toPlace: PlaceSelection;
      readonly toStopName: string;
      readonly toCoord: LatLon | null;
      readonly departAtIso?: string;
    };

/**
 * Czysta funkcja wyznaczająca żądanie „Szukaj od nowa” dla straconej przesiadki lub odwołanego kursu:
 * - przed rozpoczęciem podróży LUB przed odjazdem pierwszego przejazdu (nawet gdy podróż już „rozpoczęta”):
 *   powtarza pierwotne zapytanie (skąd/dokąd — dla aktywnej podróży jej własne zapisane zapytanie z RAM),
 * - po odjeździe pierwszego przejazdu w trakcie podróży:
 *   szuka od przystanku przesiadki / odwołanego kursu do celu z `departAt = max(teraz, przyjazd na przystanek)`
 *   (dla odwołanego dalszego kursu: przyjazd poprzedniego przejazdu + ewentualne dojście piesze).
 */
export function resolveJourneyReplanRequest(params: {
  readonly journey: Journey;
  readonly disruption: JourneyTransferDisruption;
  readonly isActiveJourney: boolean;
  readonly nowMs: number;
  readonly destinationPlace?: PlaceSelection;
  readonly searchContext?: PlannerSearchContext | null;
}): ResolvedJourneyReplan {
  const {
    journey,
    disruption,
    isActiveJourney,
    nowMs,
    destinationPlace = null,
    searchContext = null,
  } = params;

  if (!isActiveJourney) {
    return { kind: 'repeat_original' };
  }

  const rideLegIndices = getRideLegIndices(journey.legs);
  const firstRideLegIndex = rideLegIndices[0];
  if (firstRideLegIndex !== undefined) {
    const firstRide = journey.legs[firstRideLegIndex] as RideLeg;
    const firstDepartMs = parseIsoToMs(firstRide.departAt);
    if (firstDepartMs !== null && nowMs < firstDepartMs) {
      return searchContext
        ? { kind: 'repeat_original', searchContext }
        : { kind: 'repeat_original' };
    }
  }

  let arrivalAtStopMs: number | null = null;
  if (disruption.kind === 'missed_transfer') {
    const arrivingRide = journey.legs[disruption.arrivingLegIndex];
    if (arrivingRide?.kind === 'ride') {
      arrivalAtStopMs = parseIsoToMs(arrivingRide.arriveAt);
    }
  } else if (disruption.rideIndex > 0) {
    const prevRideLegIndex = rideLegIndices[disruption.rideIndex - 1];
    if (prevRideLegIndex !== undefined) {
      const prevRide = journey.legs[prevRideLegIndex] as RideLeg;
      const prevArriveMs = parseIsoToMs(prevRide.arriveAt);
      if (prevArriveMs !== null) {
        const transferWalkMs = getTransferWalkDurationMs(
          journey.legs,
          prevRideLegIndex,
          disruption.legIndex,
        );
        arrivalAtStopMs = prevArriveMs + transferWalkMs;
      }
    }
  }

  const effectiveDepartMs = arrivalAtStopMs !== null ? Math.max(nowMs, arrivalAtStopMs) : nowMs;
  const departAtIso =
    effectiveDepartMs > nowMs ? formatWarsawIsoFromMs(effectiveDepartMs) : undefined;

  const lastLeg = journey.legs[journey.legs.length - 1];
  const toStopName = lastLeg?.to.trim() || MOBILE_TEXTS.planner.details.mapEndMarker;
  const toCoord = lastLeg ? getLastCoord(lastLeg.path) : null;

  return {
    kind: 'from_stop_to_destination',
    fromStopName: disruption.stopName,
    fromCoord: disruption.stopCoord,
    toPlace: destinationPlace ?? searchContext?.to ?? null,
    toStopName,
    toCoord,
    ...(departAtIso ? { departAtIso } : {}),
  };
}

/**
 * Wyznacza żądanie „Szukaj od nowa” z poziomu karty na liście Planuj,
 * spójnie ze szczegółami i Mapą (uwzględniając aktywną podróż po `id`).
 */
export function resolveJourneyReplanForCard(params: {
  readonly journey: Journey;
  readonly disruption: JourneyTransferDisruption;
  readonly activeJourney: {
    readonly journey: Pick<Journey, 'id'>;
    readonly destinationPlace: PlaceSelection;
    readonly searchContext?: PlannerSearchContext | null;
  } | null;
  readonly nowMs: number;
}): ResolvedJourneyReplan {
  const isThisJourneyActive = Boolean(
    params.activeJourney && params.activeJourney.journey.id === params.journey.id,
  );
  return resolveJourneyReplanRequest({
    journey: params.journey,
    disruption: params.disruption,
    isActiveJourney: isThisJourneyActive,
    nowMs: params.nowMs,
    destinationPlace: isThisJourneyActive ? (params.activeJourney?.destinationPlace ?? null) : null,
    searchContext: isThisJourneyActive ? (params.activeJourney?.searchContext ?? null) : null,
  });
}

/**
 * Wyznacza tryb czasu dla ponownego wyszukania („Szukaj od nowa”) powtarzającego pierwotne zapytanie:
 * - zapisana godzina, która już minęła względem `nowMs`, przechodzi na „Teraz” (nie planuje na jutro!),
 * - zapisana godzina w przyszłości zostaje bez zmian.
 */
export function resolveRepeatSearchTime(params: {
  readonly timeMode: 'now' | 'custom';
  readonly customTime: { readonly hour: number; readonly minute: number } | null;
  readonly departAtIso?: string;
  readonly nowMs: number;
}): {
  readonly timeMode: 'now' | 'custom';
  readonly customTime: { readonly hour: number; readonly minute: number } | null;
} {
  if (params.timeMode !== 'custom' || params.customTime === null) {
    return { timeMode: 'now', customTime: params.customTime };
  }

  if (params.departAtIso) {
    const savedDepartMs = parseIsoToMs(params.departAtIso);
    if (savedDepartMs !== null) {
      return savedDepartMs <= params.nowMs
        ? { timeMode: 'now', customTime: params.customTime }
        : { timeMode: 'custom', customTime: params.customTime };
    }
  }

  const resolved = resolveCustomDeparture(
    params.nowMs,
    params.customTime.hour,
    params.customTime.minute,
  );
  if (resolved.day === 'tomorrow') {
    return { timeMode: 'now', customTime: params.customTime };
  }
  return { timeMode: 'custom', customTime: params.customTime };
}

/**
 * Wybiera najlepszą grupę przystanków pasującą do nazwy przystanku (i opcjonalnie współrzędnych),
 * używane przy ponownym wyszukiwaniu trasy od przystanku straconej przesiadki.
 */
export function pickBestStopMatch(
  stops: readonly StopGroup[],
  targetName: string,
  targetCoord: LatLon | null = null,
): StopGroup | null {
  if (stops.length === 0) {
    return null;
  }
  const normalize = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/ł/g, 'l')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const normalizedTarget = normalize(targetName);
  const exactMatches = stops.filter((stop) => normalize(stop.name) === normalizedTarget);
  const pool = exactMatches.length > 0 ? exactMatches : stops;

  if (!targetCoord || pool.length === 1) {
    return pool[0]!;
  }

  let best = pool[0]!;
  let bestDist = haversine(targetCoord, best);
  for (let i = 1; i < pool.length; i += 1) {
    const candidate = pool[i]!;
    const dist = haversine(targetCoord, candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Współdzielony koordynator odświeżania w pamięci RAM — zapobiega równoległym,
 * podwójnym żądaniom o to samo połączenie pomiędzy listą, szczegółami i Mapą.
 */
export function createJourneyRefreshCoordinator(
  refreshPlan: (body: PlanRefreshBody) => Promise<PlanRefreshResponse>,
): JourneyRefreshCoordinator {
  const inFlightIds = new Set<string>();

  return {
    refresh: async (journeys: readonly Journey[]): Promise<PlanRefreshResponse | null> => {
      const eligible = journeys.filter(
        (journey) => isJourneyRefreshable(journey) && !inFlightIds.has(journey.id),
      );
      const body = buildPlanRefreshBody(eligible);
      if (!body) {
        return null;
      }

      const ids = body.journeys.map((item) => item.id);
      for (const id of ids) {
        inFlightIds.add(id);
      }

      try {
        return await refreshPlan(body);
      } finally {
        for (const id of ids) {
          inFlightIds.delete(id);
        }
      }
    },
    isInFlight: (journeyId: string) => inFlightIds.has(journeyId),
    getInFlightCount: () => inFlightIds.size,
  };
}
