import { ADMIN_TEXTS } from '@kanaralert/shared';
import type { IncidentsLoadError, IncidentsViewMode } from './state/incidentsState';

export type FreshnessState = 'offline' | 'error' | 'loading' | 'paused' | 'fresh';

export interface FreshnessIndicator {
  readonly state: FreshnessState;
  readonly label: string;
}

/**
 * Wyznacza stan i etykietę wskaźnika świeżości danych w pasku narzędzi.
 * Gdy brak jeszcze danych dla bieżącego filtra (`viewMode === 'loading'`),
 * pokazuje neutralny stan ładowania zamiast zielonego „Aktualne”.
 * Podczas odświeżania w tle przy widocznych danych stan pozostaje „fresh” bez migania.
 */
export function getFreshnessIndicator(params: {
  loadError: IncidentsLoadError | null;
  viewMode: IncidentsViewMode;
  isTabVisible: boolean;
}): FreshnessIndicator {
  if (params.loadError) {
    return params.loadError.isOffline
      ? { state: 'offline', label: ADMIN_TEXTS.header.offlineStatusLabel }
      : { state: 'error', label: ADMIN_TEXTS.header.errorStatusLabel };
  }

  if (params.viewMode === 'loading') {
    return { state: 'loading', label: ADMIN_TEXTS.header.refreshingLabel };
  }

  if (!params.isTabVisible) {
    return { state: 'paused', label: ADMIN_TEXTS.header.pausedRefreshLabel };
  }

  return { state: 'fresh', label: ADMIN_TEXTS.header.autoRefreshLabel };
}
