import { MOBILE_TEXTS, type Incident } from '@kanaralert/shared';

/**
 * Liczba sekund pozostałych do wygaśnięcia względem czasu z `appClock` (nigdy Date.now()).
 * Wartość nigdy nie jest ujemna.
 */
export function getRemainingSeconds(expiresAtIso: string, nowMs: number): number {
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) {
    return 0;
  }
  const diffS = Math.floor((expiresMs - nowMs) / 1000);
  return Math.max(0, diffS);
}

export function isIncidentExpiredAt(
  incident: Pick<Incident, 'status' | 'expiresAt'>,
  nowMs: number,
): boolean {
  if (incident.status !== 'active') {
    return true;
  }
  const expiresMs = Date.parse(incident.expiresAt);
  if (Number.isNaN(expiresMs)) {
    return true;
  }
  return expiresMs <= nowMs;
}

/**
 * Etykieta czasu do wygaśnięcia liczona z `appClock`.
 * Dla czasu <= 0 zwraca „Wygasło” (nigdy liczb ujemnych).
 */
export function formatExpirationLabel(expiresAtIso: string, nowMs: number): string {
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
    return MOBILE_TEXTS.map.expiredLabel;
  }

  const remainingMs = expiresMs - nowMs;
  if (remainingMs < 60_000) {
    return MOBILE_TEXTS.map.expiresUnderMinute;
  }

  const remainingMinutes = Math.ceil(remainingMs / 60_000);
  return `${MOBILE_TEXTS.map.expiresInPrefix} ${remainingMinutes} min`;
}

/**
 * Zwraca komunikat o nieaktywnym statusie zgłoszenia (lub `null`, gdy jest nadal aktywne).
 */
export function getIncidentStatusNotice(
  incident: Pick<Incident, 'status' | 'expiresAt'>,
  nowMs: number,
): string | null {
  switch (incident.status) {
    case 'rejected':
      return MOBILE_TEXTS.map.statusRejected;
    case 'removed':
      return MOBILE_TEXTS.map.statusRemoved;
    case 'withdrawn':
      return MOBILE_TEXTS.map.statusWithdrawn;
    case 'expired':
      return MOBILE_TEXTS.map.statusExpired;
    case 'active':
      return isIncidentExpiredAt(incident, nowMs) ? MOBILE_TEXTS.map.statusExpired : null;
  }
}
