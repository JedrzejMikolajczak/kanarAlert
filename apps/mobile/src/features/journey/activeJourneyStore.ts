import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { appClock } from '../../api/clock';

export type MapIncidentsScope = 'route' | 'all';

export type ActiveJourneyState = {
  readonly journey: Journey;
  /** Monotoniczne ID sesji podróży — rośnie tylko przy starcie lub zamianie, nie przy odświeżeniu danych (T34). */
  readonly sessionId: number;
  /** Moment rozpoczęcia podróży według appClock.nowMs(). */
  readonly startedAtMs: number;
  /** Zakres widocznych zgłoszeń na Mapie podczas podróży. */
  readonly scope: MapIncidentsScope;
  /** Jednorazowe przypomnienie o bilecie pokazywane na Mapie po rozpoczęciu podróży. */
  readonly showMapTicketReminder: boolean;
  /** Ostatnie sessionId, dla którego Mapa dopasowała już kadr do trasy. */
  readonly fittedSessionId: number | null;
};

/** Podróż kończy się samoczynnie 30 minut po planowanym przyjeździe według appClock. */
export const ACTIVE_JOURNEY_AUTO_END_DELAY_MS = 30 * 60_000;

/** Maksymalny odstęp między kontrolami zegara (chroni przed przesunięciem/cofnięciem appClock). */
const MAX_AUTO_END_CHECK_INTERVAL_MS = 30_000;
const MIN_AUTO_END_CHECK_INTERVAL_MS = 1_000;

export function getActiveJourneyAutoEndAtMs(journey: Pick<Journey, 'arriveAt'>): number | null {
  const arriveMs = Date.parse(journey.arriveAt);
  if (!Number.isFinite(arriveMs)) {
    return null;
  }
  return arriveMs + ACTIVE_JOURNEY_AUTO_END_DELAY_MS;
}

export function isActiveJourneyExpired(journey: Pick<Journey, 'arriveAt'>, nowMs: number): boolean {
  const endAtMs = getActiveJourneyAutoEndAtMs(journey);
  if (endAtMs === null || !Number.isFinite(nowMs)) {
    return false;
  }
  return nowMs >= endAtMs;
}

/**
 * Wylicza opóźnienie do kolejnego sprawdzenia wygaśnięcia podróży (1–30 s),
 * aby wykryć także skok lub cofnięcie `appClock` bez przedwczesnego kończenia podróży.
 */
export function computeNextAutoEndCheckDelayMs(
  journey: Pick<Journey, 'arriveAt'>,
  nowMs: number,
): number | null {
  const endAtMs = getActiveJourneyAutoEndAtMs(journey);
  if (endAtMs === null || !Number.isFinite(nowMs)) {
    return null;
  }
  const remainingMs = endAtMs - nowMs;
  if (remainingMs <= 0) {
    return 0;
  }
  return Math.min(
    Math.max(remainingMs, MIN_AUTO_END_CHECK_INTERVAL_MS),
    MAX_AUTO_END_CHECK_INTERVAL_MS,
  );
}

export function getJourneyDestination(journey: Pick<Journey, 'legs'>): string {
  const lastLeg = journey.legs[journey.legs.length - 1];
  const destination = lastLeg?.to.trim();
  if (destination && destination.length > 0) {
    return destination;
  }
  return MOBILE_TEXTS.planner.details.mapEndMarker;
}

export type ActiveJourneyStore = {
  getSnapshot: () => ActiveJourneyState | null;
  subscribe: (listener: () => void) => () => void;
  start: (journey: Journey, nowMs?: number) => ActiveJourneyState;
  /** Podmienia dane połączenia w trakcie tej samej podróży (dla T34) bez resetu przełącznika i bez ruchu mapy. */
  updateJourney: (journey: Journey) => boolean;
  setScope: (scope: MapIncidentsScope) => void;
  dismissMapTicketReminder: () => void;
  markFitted: (sessionId: number) => void;
  end: () => void;
  expireIfNeeded: (nowMs?: number) => boolean;
  reset: () => void;
};

/**
 * Tworzy lekki magazyn jednej aktywnej podróży wyłącznie w pamięci RAM.
 * Trasa nigdy nie trafia do URL, logów ani pamięci trwałej (sekcja 3 backlogu).
 */
export function createActiveJourneyStore(
  getNowMs: () => number = () => appClock.nowMs(),
): ActiveJourneyStore {
  let current: ActiveJourneyState | null = null;
  let nextSessionId = 0;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  const getSnapshot = (): ActiveJourneyState | null => current;

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const start = (journey: Journey, nowMs: number = getNowMs()): ActiveJourneyState => {
    nextSessionId += 1;
    current = {
      journey,
      sessionId: nextSessionId,
      startedAtMs: nowMs,
      scope: 'route',
      showMapTicketReminder: true,
      fittedSessionId: null,
    };
    notify();
    return current;
  };

  const updateJourney = (journey: Journey): boolean => {
    if (!current) {
      return false;
    }
    if (current.journey === journey) {
      return true;
    }
    current = {
      ...current,
      journey,
    };
    notify();
    return true;
  };

  const setScope = (scope: MapIncidentsScope): void => {
    if (!current || current.scope === scope) {
      return;
    }
    current = {
      ...current,
      scope,
    };
    notify();
  };

  const dismissMapTicketReminder = (): void => {
    if (!current || !current.showMapTicketReminder) {
      return;
    }
    current = {
      ...current,
      showMapTicketReminder: false,
    };
    notify();
  };

  const markFitted = (sessionId: number): void => {
    if (!current || current.sessionId !== sessionId || current.fittedSessionId === sessionId) {
      return;
    }
    current = {
      ...current,
      fittedSessionId: sessionId,
    };
    notify();
  };

  const end = (): void => {
    if (!current) {
      return;
    }
    current = null;
    notify();
  };

  const expireIfNeeded = (nowMs: number = getNowMs()): boolean => {
    if (!current) {
      return false;
    }
    if (!isActiveJourneyExpired(current.journey, nowMs)) {
      return false;
    }
    current = null;
    notify();
    return true;
  };

  const reset = (): void => {
    const hadValue = current !== null;
    current = null;
    nextSessionId = 0;
    if (hadValue) {
      notify();
    }
  };

  return {
    getSnapshot,
    subscribe,
    start,
    updateJourney,
    setScope,
    dismissMapTicketReminder,
    markFitted,
    end,
    expireIfNeeded,
    reset,
  };
}

const defaultStore = createActiveJourneyStore(() => appClock.nowMs());

export function getActiveJourney(): ActiveJourneyState | null {
  return defaultStore.getSnapshot();
}

export function subscribeActiveJourney(listener: () => void): () => void {
  return defaultStore.subscribe(listener);
}

export function startActiveJourney(journey: Journey, nowMs?: number): ActiveJourneyState {
  return defaultStore.start(journey, nowMs);
}

export function updateActiveJourney(journey: Journey): boolean {
  return defaultStore.updateJourney(journey);
}

export function setActiveJourneyScope(scope: MapIncidentsScope): void {
  defaultStore.setScope(scope);
}

export function dismissActiveJourneyTicketReminder(): void {
  defaultStore.dismissMapTicketReminder();
}

export function markActiveJourneyFitted(sessionId: number): void {
  defaultStore.markFitted(sessionId);
}

export function endActiveJourney(): void {
  defaultStore.end();
}

export function expireActiveJourneyIfNeeded(nowMs?: number): boolean {
  return defaultStore.expireIfNeeded(nowMs);
}

export function resetActiveJourneyStore(): void {
  defaultStore.reset();
}
