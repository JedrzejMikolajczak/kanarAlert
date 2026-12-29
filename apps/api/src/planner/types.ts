export const WALK_DISTANCE_MULTIPLIER = 1.3;
export const WALK_SPEED_MPS = 1.2;
export const MAX_ACCESS_EGRESS_WALK_M = 800;
export const MAX_TRANSFER_WALK_M = 300;
export const MIN_TRANSFER_TIME_S = 60;
export const MAX_TRANSFERS = 3;
export const DEFAULT_NEXT_DAY_WINDOW_S = 6 * 3600;

export const INF_TIME = 0x3fffffff;

export type TransportMode = 'tram' | 'bus';

/**
 * Oblicza dystans pieszy (linia prosta * 1,3) i czas dojścia (prędkość 1,2 m/s).
 * Limity 800 m (początek/koniec) i 300 m (przesiadka) dotyczą odległości w linii prostej.
 */
export function computeWalkMetrics(straightDistanceM: number): {
  distanceM: number;
  durationS: number;
} {
  if (straightDistanceM <= 0) {
    return { distanceM: 0, durationS: 0 };
  }
  const scaledM = straightDistanceM * WALK_DISTANCE_MULTIPLIER;
  return {
    distanceM: Math.round(scaledM),
    durationS: Math.ceil(scaledM / WALK_SPEED_MPS),
  };
}

export interface RawPlannerStop {
  stopId: string;
  stopName: string;
  stopGroupId: string;
  lat: number;
  lon: number;
}

export interface RawPlannerRoute {
  routeId: string;
  shortName: string;
  mode: TransportMode;
  color: string;
}

export interface RawPlannerStopTime {
  stopId: string;
  stopSequence: number;
  /** Czas przyjazdu w sekundach względem `originMs` grafu. */
  arrivalTimeS: number;
  /** Czas odjazdu w sekundach względem `originMs` grafu. */
  departureTimeS: number;
  pickupType: number;
  dropOffType: number;
}

export interface RawPlannerTrip {
  tripId: string;
  /** Dzień rozkładowy kursu w formacie YYYYMMDD. */
  serviceDate: string;
  routeId: string;
  headsign: string;
  shapeId: string | null;
  stopTimes: RawPlannerStopTime[];
}

export interface RawPlannerNetwork {
  /** Główny dzień rozkładowy (YYYYMMDD) załadowanego grafu. */
  serviceDate: string;
  /** Początek dnia rozkładowego (`serviceDayOriginUtcMs(serviceDate)`) w epoch ms. */
  originMs: number;
  stops: RawPlannerStop[];
  routes: RawPlannerRoute[];
  trips: RawPlannerTrip[];
}

export interface SpatialGrid {
  cellLatDeg: number;
  cellLonDeg: number;
  cells: Map<number, Int32Array>;
}

/**
 * Skompilowana struktura sieci w pamięci do wyszukiwania RAPTOR.
 * Wszystkie tablice czasów i indeksów są płaskimi tablicami typowanymi.
 */
export interface PlannerGraph {
  serviceDate: string;
  originMs: number;

  // Przystanki (słupki)
  stopCount: number;
  stopIds: string[];
  stopNames: string[];
  stopGroupIds: string[];
  stopLats: Float64Array;
  stopLons: Float64Array;
  stopIdToIdx: Map<string, number>;
  stopGroupToStopIdxs: Map<string, Int32Array>;
  spatialGrid: SpatialGrid;

  // Przesiadki piesze <= 300 m w linii prostej (CSR)
  footpathOffset: Int32Array;
  footpathTarget: Int32Array;
  footpathWalkTimeS: Int32Array;
  footpathWalkDistM: Int32Array;

  // Linie
  routeCount: number;
  routeId: string[];
  routeShortName: string[];
  routeMode: TransportMode[];
  routeColor: string[];

  // Kursy (instancje kursów z D-1, D, D+1)
  tripCount: number;
  tripId: string[];
  tripServiceDate: string[];
  tripRouteIdx: Int32Array;
  tripHeadsign: string[];
  tripShapeId: Array<string | null>;
  tripPatternIdx: Int32Array;
  tripLocalIdxInPattern: Int32Array;
  tripKeyToGlobalIdx: Map<string, number>;

  // Wzorce (identyczna sekwencja słupków oraz zasad wsiadania i wysiadania, bez wyprzedzania)
  patternCount: number;
  patternStopOffset: Int32Array;
  patternStopCount: Int32Array;
  patternStops: Int32Array;
  patternCanBoard: Uint8Array;
  patternCanAlight: Uint8Array;

  patternTripOffset: Int32Array;
  patternTripCount: Int32Array;
  patternTripGlobalIdx: Int32Array;

  patternTimeOffset: Int32Array;
  arrTimes: Int32Array;
  depTimes: Int32Array;
  stopSequences: Int32Array;

  // Indeks: słupek -> wzorce (CSR)
  stopPatternOffset: Int32Array;
  stopPatternIdx: Int32Array;
  stopPatternPos: Int32Array;
}

export type PlannerEndpoint =
  | { type: 'stop'; stopId: string }
  | { type: 'stopGroup'; stopGroupId: string }
  | { type: 'point'; lat: number; lon: number };

export interface PlannerQuery {
  from: PlannerEndpoint;
  to: PlannerEndpoint;
  /** Czas odjazdu w epoch ms. */
  departAtMs: number;
  /** Maksymalna liczba przesiadek (domyślnie 3 -> 4 rundy). */
  maxTransfers?: number;
}

export interface PlannerStopVisit {
  stopId: string;
  stopGroupId: string;
  stopName: string;
  lat: number;
  lon: number;
  stopSequence: number;
  arrivalAtMs: number;
  departureAtMs: number;
  scheduledArrivalAtMs: number;
  scheduledDepartureAtMs: number;
}

export interface PlannerWalkLeg {
  kind: 'walk';
  fromStopId: string | null;
  toStopId: string | null;
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  departAtMs: number;
  arriveAtMs: number;
  distanceM: number;
  durationS: number;
}

export interface PlannerRideLeg {
  kind: 'ride';
  tripId: string;
  serviceDate: string;
  routeId: string;
  line: string;
  mode: TransportMode;
  headsign: string;
  color: string;
  shapeId: string | null;
  fromStopId: string;
  toStopId: string;
  fromStopSequence: number;
  toStopSequence: number;
  departAtMs: number;
  arriveAtMs: number;
  scheduledDepartAtMs: number;
  scheduledArriveAtMs: number;
  delayS: number | null;
  realtime: boolean;
  stops: PlannerStopVisit[];
}

export type PlannerLeg = PlannerWalkLeg | PlannerRideLeg;

export interface PlannerJourney {
  departAtMs: number;
  arriveAtMs: number;
  durationS: number;
  transfers: number;
  walkM: number;
  legs: PlannerLeg[];
}
