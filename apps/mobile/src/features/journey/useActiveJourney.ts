import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { appClock } from '../../api';
import {
  computeNextAutoEndCheckDelayMs,
  expireActiveJourneyIfNeeded,
  getActiveJourney,
  subscribeActiveJourney,
  type ActiveJourneyState,
} from './activeJourneyStore';

/**
 * Zwraca aktywną podróż w pamięci aplikacji i pilnuje jej samoczynnego zakończenia
 * 30 minut po planowanym przyjeździe według `appClock` (odpornie na cofnięcie lub skok zegara demo).
 */
export function useActiveJourney(): ActiveJourneyState | null {
  const active = useSyncExternalStore(subscribeActiveJourney, getActiveJourney, getActiveJourney);

  const sessionId = active?.sessionId ?? null;
  const arriveAt = active?.journey.arriveAt ?? null;

  useEffect(() => {
    if (sessionId === null || arriveAt === null) {
      return;
    }

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const clearScheduled = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const checkAndSchedule = () => {
      if (cancelled) {
        return;
      }
      clearScheduled();
      const nowMs = appClock.nowMs();
      if (expireActiveJourneyIfNeeded(nowMs)) {
        return;
      }
      const snapshot = getActiveJourney();
      if (!snapshot) {
        return;
      }
      const delayMs = computeNextAutoEndCheckDelayMs(snapshot.journey, nowMs);
      if (delayMs === null) {
        return;
      }
      timeoutId = setTimeout(checkAndSchedule, delayMs);
    };

    checkAndSchedule();

    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        checkAndSchedule();
      }
    });

    return () => {
      cancelled = true;
      clearScheduled();
      appStateSubscription.remove();
    };
  }, [sessionId, arriveAt]);

  return active;
}
