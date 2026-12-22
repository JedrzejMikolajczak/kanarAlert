import type { IncidentStatus } from '@kanaralert/shared';
import { INCIDENTS_POLL_INTERVAL_MS } from './constants';

export type AppVisibilityState = 'active' | 'background' | 'inactive' | 'unknown' | 'extension';

export type PollingConditionInput = {
  isScreenFocused: boolean;
  appState: AppVisibilityState;
};

/**
 * Polling listy zgłoszeń działa wyłącznie wtedy, gdy zakładka Mapa jest widoczna
 * ORAZ aplikacja jest na pierwszym planie (`appState === 'active'`).
 */
export function shouldPollIncidents(input: PollingConditionInput): boolean {
  return input.isScreenFocused && input.appState === 'active';
}

/**
 * Zwraca `true`, gdy ekran właśnie stał się aktywny (powrót na zakładkę lub z tła)
 * i należy natychmiast odświeżyć listę bez czekania na kolejny interwał 5 s.
 */
export function shouldRefetchOnVisibilityChange(
  previous: PollingConditionInput,
  current: PollingConditionInput,
): boolean {
  return !shouldPollIncidents(previous) && shouldPollIncidents(current);
}

export type DetailPollingInput = {
  isPollingActive: boolean;
  isDetailEnabled: boolean;
  status: IncidentStatus | undefined;
};

/**
 * Gdy otwarta karta korzysta z zapytania po id (bo zgłoszenie wypadło z listy po filtrze lub usunięciu),
 * odpytujemy co 5 s pod tym samym warunkiem widoczności, dopóki status jest `active` (lub nieznany).
 * Dla statusu końcowego (`expired`, `rejected`, `removed`, `withdrawn`) polling się zatrzymuje.
 */
export function getIncidentDetailRefetchInterval(input: DetailPollingInput): number | false {
  if (!input.isPollingActive || !input.isDetailEnabled) {
    return false;
  }
  if (input.status !== undefined && input.status !== 'active') {
    return false;
  }
  return INCIDENTS_POLL_INTERVAL_MS;
}
