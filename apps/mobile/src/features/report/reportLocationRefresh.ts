import type { LocationSource, LocationStatus } from '../../api/location';

export type GpsRefreshTrigger = 'resume_from_background' | 'tab_focus' | 'interval' | 'open_sheet';

export type DecideGpsRefreshInput = {
  source: LocationSource;
  status: LocationStatus;
  trigger: GpsRefreshTrigger;
  hasDemoLocation: boolean;
};

export type GpsRefreshDecision = 'none' | 'refresh' | 'check_permission_then_refresh';

/**
 * Decyduje, czy i w jaki sposób odświeżyć pozycję GPS w warstwie zgłaszania:
 * - przy `demoLocation` lub `status === 'loading'` nic nie robi,
 * - przy `granted`, `error` oraz `unavailable` ponawia `location.refresh()` dla każdego wyzwalacza,
 *   aby odzyskać lokalizację po chwilowym błędzie lub włączeniu GPS,
 * - przy `denied` NIE wywołuje w pętli okna prośby o zgodę — po powrocie z tła lub przy otwarciu
 *   arkusza sprawdza najpierw `getForegroundPermissionsAsync()` i odświeża tylko po przyznaniu zgody.
 */
export function decideGpsRefresh(input: DecideGpsRefreshInput): GpsRefreshDecision {
  if (input.hasDemoLocation || input.source === 'demo') {
    return 'none';
  }
  if (input.status === 'loading') {
    return 'none';
  }
  if (input.status === 'granted' || input.status === 'error' || input.status === 'unavailable') {
    return 'refresh';
  }
  // status === 'denied'
  if (input.trigger === 'resume_from_background' || input.trigger === 'open_sheet') {
    return 'check_permission_then_refresh';
  }
  return 'none';
}
