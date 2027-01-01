import type { Journey } from '@kanaralert/shared';
import { appClock } from '../../api/clock';
import {
  createInitialJourneyLiveMeta,
  isJourneyRefreshable,
  type JourneyLiveMeta,
  type PlannerSearchContext,
  type ResolvedJourneyReplan,
} from './journeyRefresh';

export type { PlannerSearchContext };

export type PendingPlannerReplan = ResolvedJourneyReplan;

export type PlannedJourneysSnapshot = {
  readonly journeys: readonly Journey[];
  readonly metaById: ReadonlyMap<string, JourneyLiveMeta>;
  readonly lastUpdatedAtMs: number | null;
};

/**
 * Pamięć podręczna ostatnio wyszukanych połączeń wyłącznie w RAM.
 * Ekran szczegółów dostaje wyłącznie `id` w parametrach trasy (bez obiektu ani współrzędnych w URL).
 */
let orderedJourneys: Journey[] = [];
const journeyMap = new Map<string, Journey>();
let metaMap = new Map<string, JourneyLiveMeta>();
let lastUpdatedAtMs: number | null = null;
let lastSearchContext: PlannerSearchContext | null = null;
let pendingReplan: PendingPlannerReplan | null = null;

const journeyListeners = new Set<() => void>();
const replanListeners = new Set<() => void>();

let cachedSnapshot: PlannedJourneysSnapshot = {
  journeys: orderedJourneys,
  metaById: metaMap,
  lastUpdatedAtMs,
};

function emitJourneysChange(): void {
  cachedSnapshot = {
    journeys: orderedJourneys,
    metaById: metaMap,
    lastUpdatedAtMs,
  };
  for (const listener of journeyListeners) {
    listener();
  }
}

function emitReplanChange(): void {
  for (const listener of replanListeners) {
    listener();
  }
}

export function getPlannedJourneysSnapshot(): PlannedJourneysSnapshot {
  return cachedSnapshot;
}

export function subscribePlannedJourneys(listener: () => void): () => void {
  journeyListeners.add(listener);
  return () => {
    journeyListeners.delete(listener);
  };
}

function areJourneyArraysEqual(prev: readonly Journey[], next: readonly Journey[]): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i] !== next[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Wyznacza czas stanu całej listy jako najstarszy znacznik `meta.updatedAtMs`
 * spośród połączeń z przejazdami (lub wszystkich połączeń, gdy lista jest wyłącznie piesza).
 * Dzięki temu odświeżenie jednego połączenia (np. ze szczegółów lub Mapy) ani odpowiedź
 * bez przejazdów nie zawyża „Stan z HH:MM” nad pozostałymi pozycjami na liście.
 */
function computePlannedJourneysLastUpdatedAtMs(
  journeys: readonly Journey[],
  nextMetaById: ReadonlyMap<string, JourneyLiveMeta>,
  fallbackMs: number,
): number | null {
  if (journeys.length === 0) {
    return null;
  }

  let oldestRefreshableMs: number | null = null;
  let oldestAnyMs: number | null = null;

  for (const journey of journeys) {
    const updatedAtMs = nextMetaById.get(journey.id)?.updatedAtMs;
    if (typeof updatedAtMs !== 'number' || !Number.isFinite(updatedAtMs)) {
      continue;
    }
    if (oldestAnyMs === null || updatedAtMs < oldestAnyMs) {
      oldestAnyMs = updatedAtMs;
    }
    if (isJourneyRefreshable(journey)) {
      if (oldestRefreshableMs === null || updatedAtMs < oldestRefreshableMs) {
        oldestRefreshableMs = updatedAtMs;
      }
    }
  }

  if (oldestRefreshableMs !== null) {
    return oldestRefreshableMs;
  }
  return oldestAnyMs ?? fallbackMs;
}

export function setPlannedJourneys(
  journeys: readonly Journey[],
  nowMs: number = appClock.nowMs(),
): void {
  const nextUpdatedAtMs = journeys.length > 0 ? nowMs : null;
  if (areJourneyArraysEqual(orderedJourneys, journeys) && lastUpdatedAtMs === nextUpdatedAtMs) {
    return;
  }
  orderedJourneys = [...journeys];
  journeyMap.clear();
  metaMap = new Map<string, JourneyLiveMeta>();
  for (const journey of journeys) {
    journeyMap.set(journey.id, journey);
    metaMap.set(journey.id, createInitialJourneyLiveMeta(nowMs));
  }
  lastUpdatedAtMs = computePlannedJourneysLastUpdatedAtMs(orderedJourneys, metaMap, nowMs);
  emitJourneysChange();
}

/**
 * Aktualizuje listę połączeń w miejscu po odpowiedzi `/v1/plan/refresh`,
 * zachowując kolejność i identyfikatory połączeń.
 */
export function applyRefreshedPlannedJourneys(
  journeys: readonly Journey[],
  nextMetaById: ReadonlyMap<string, JourneyLiveMeta>,
  nowMs: number = appClock.nowMs(),
): void {
  const nextUpdatedAtMs = computePlannedJourneysLastUpdatedAtMs(journeys, nextMetaById, nowMs);
  const sameJourneys = areJourneyArraysEqual(orderedJourneys, journeys);
  const sameMeta =
    sameJourneys &&
    metaMap.size === nextMetaById.size &&
    journeys.every((item) => metaMap.get(item.id) === nextMetaById.get(item.id));
  if (sameJourneys && sameMeta && lastUpdatedAtMs === nextUpdatedAtMs) {
    return;
  }
  orderedJourneys = [...journeys];
  journeyMap.clear();
  metaMap = new Map(nextMetaById);
  for (const journey of journeys) {
    journeyMap.set(journey.id, journey);
  }
  lastUpdatedAtMs = nextUpdatedAtMs;
  emitJourneysChange();
}

/**
 * Aktualizuje pojedyncze połączenie (np. odświeżone z poziomu szczegółów lub Mapy),
 * jeśli znajduje się w bieżącej liście planera — bez zmiany kolejności.
 */
export function updatePlannedJourneyById(
  journey: Journey,
  meta: JourneyLiveMeta,
  nowMs: number = appClock.nowMs(),
): boolean {
  const index = orderedJourneys.findIndex((item) => item.id === journey.id);
  if (index === -1) {
    return false;
  }
  const nextMetaMap = new Map(metaMap);
  nextMetaMap.set(journey.id, meta);
  const nextList = [...orderedJourneys];
  nextList[index] = journey;
  const nextUpdatedAtMs = computePlannedJourneysLastUpdatedAtMs(nextList, nextMetaMap, nowMs);

  if (
    orderedJourneys[index] === journey &&
    metaMap.get(journey.id) === meta &&
    lastUpdatedAtMs === nextUpdatedAtMs
  ) {
    return true;
  }
  orderedJourneys = nextList;
  journeyMap.set(journey.id, journey);
  metaMap = nextMetaMap;
  lastUpdatedAtMs = nextUpdatedAtMs;
  emitJourneysChange();
  return true;
}

export function getPlannedJourneyById(id: string | undefined): Journey | null {
  if (!id) {
    return null;
  }
  return journeyMap.get(id) ?? null;
}

export function getPlannedJourneyMetaById(id: string | undefined): JourneyLiveMeta | null {
  if (!id) {
    return null;
  }
  return metaMap.get(id) ?? null;
}

export function setLastPlannerSearchContext(context: PlannerSearchContext | null): void {
  lastSearchContext = context;
}

export function getLastPlannerSearchContext(): PlannerSearchContext | null {
  return lastSearchContext;
}

export function requestPlannerReplan(request: PendingPlannerReplan): void {
  pendingReplan = request;
  emitReplanChange();
}

export function getPendingPlannerReplan(): PendingPlannerReplan | null {
  return pendingReplan;
}

export function consumePendingPlannerReplan(): PendingPlannerReplan | null {
  const current = pendingReplan;
  if (current !== null) {
    pendingReplan = null;
    emitReplanChange();
  }
  return current;
}

export function subscribePendingPlannerReplan(listener: () => void): () => void {
  replanListeners.add(listener);
  return () => {
    replanListeners.delete(listener);
  };
}

export function clearPlannedJourneys(): void {
  const hadJourneys = orderedJourneys.length > 0 || metaMap.size > 0 || lastUpdatedAtMs !== null;
  const hadReplan = pendingReplan !== null;
  lastSearchContext = null;

  if (hadJourneys) {
    orderedJourneys = [];
    journeyMap.clear();
    metaMap = new Map();
    lastUpdatedAtMs = null;
    emitJourneysChange();
  }
  if (hadReplan) {
    pendingReplan = null;
    emitReplanChange();
  }
}

/**
 * Zachowuje otwarty obiekt połączenia na ekranie szczegółów nawet wtedy,
 * gdy pamięć planera w tle zostanie zastąpiona nowszym wyszukiwaniem.
 */
export function resolveRetainedJourney(
  retained: { id: string | undefined; journey: Journey | null },
  nextId: string | undefined,
  lookup: (id: string | undefined) => Journey | null = getPlannedJourneyById,
): { id: string | undefined; journey: Journey | null } {
  if (retained.id === nextId && retained.journey !== null) {
    return retained;
  }
  return {
    id: nextId,
    journey: lookup(nextId),
  };
}
