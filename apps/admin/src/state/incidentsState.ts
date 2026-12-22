import { ADMIN_TEXTS, type AdminIncident, type IncidentStatus } from '@kanaralert/shared';

export type StatusFilter = 'all' | IncidentStatus;

export const CONFIG_RESYNC_POLL_INTERVAL = 6;

export interface IncidentsLoadError {
  readonly message: string;
  readonly isOffline: boolean;
}

export interface IncidentsListState {
  readonly activeFilter: StatusFilter;
  readonly loadedFilter: StatusFilter | null;
  readonly incidents: readonly AdminIncident[];
  readonly error: IncidentsLoadError | null;
}

export type IncidentsViewMode = 'loading' | 'error' | 'empty_all' | 'empty_filtered' | 'table';

export interface ExpiryTimeDisplay {
  readonly label: string;
  readonly showRemaining: boolean;
}

/**
 * Zwraca opis drugiej linii czasu w tabeli zgłoszeń:
 * - `active`: „Wygasa:” wraz z czasem pozostałym,
 * - `expired`: „Wygasło:”,
 * - `removed` / `rejected` / `withdrawn`: brak drugiej linii (zgłoszenie zamknięte przed wygaśnięciem
 *   nie może wyświetlać „Wygasło:” dla przyszłej godziny).
 */
export function getIncidentExpiryDisplay(
  incident: Pick<AdminIncident, 'status'>,
): ExpiryTimeDisplay | null {
  if (incident.status === 'active') {
    return {
      label: ADMIN_TEXTS.table.expiresLabel,
      showRemaining: true,
    };
  }
  if (incident.status === 'expired') {
    return {
      label: ADMIN_TEXTS.table.expiredAtLabel,
      showRemaining: false,
    };
  }
  return null;
}

/**
 * Wyznacza tryb widoku listy na podstawie powiązania pobranych danych z bieżącym filtrem.
 * Po zmianie filtra (`loadedFilter !== activeFilter`) nigdy nie pokazuje wierszy poprzedniego
 * filtra ani komunikatu „Brak zgłoszeń” przed otrzymaniem odpowiedzi dla nowego filtra.
 */
export function getIncidentsViewMode(state: IncidentsListState): IncidentsViewMode {
  const hasDataForActiveFilter = state.loadedFilter === state.activeFilter;
  if (!hasDataForActiveFilter) {
    return state.error ? 'error' : 'loading';
  }
  if (state.incidents.length === 0) {
    return state.activeFilter === 'all' ? 'empty_all' : 'empty_filtered';
  }
  return 'table';
}

export function shouldShowStaleErrorBanner(state: IncidentsListState): boolean {
  return state.loadedFilter === state.activeFilter && state.error !== null;
}

/**
 * Decyduje, czy po udanym pobraniu listy należy ponownie zsynchronizować zegar z /v1/config:
 * gdy zegar nie był jeszcze zsynchronizowany, po odzyskaniu połączenia po błędzie lub okresowo.
 */
export function shouldResyncConfig(params: {
  isClockSynced: boolean;
  recoveredFromError: boolean;
  fetchesSinceConfigSync: number;
}): boolean {
  if (!params.isClockSynced || params.recoveredFromError) {
    return true;
  }
  return params.fetchesSinceConfigSync >= CONFIG_RESYNC_POLL_INTERVAL;
}

export interface FetchRequestToken {
  readonly seq: number;
  readonly filter: StatusFilter;
  readonly mutationVersion: number;
}

export interface RequestOrderTracker {
  beginFetch: (filter: StatusFilter) => FetchRequestToken;
  markMutation: () => number;
  shouldApplyFetch: (token: FetchRequestToken, currentFilter: StatusFilter) => boolean;
  reset: () => void;
}

/**
 * Pilnuje kolejności odpowiedzi GET /v1/admin/incidents:
 * - odrzuca spóźnioną odpowiedź sprzed zmiany filtra,
 * - odrzuca odpowiedź starszą niż już zaakceptowana,
 * - odrzuca odpowiedź z żądania rozpoczętego przed lokalną akcją (usunięcie/blokada),
 *   aby spóźniony poll nie cofnął wykonanej zmiany.
 */
export function createRequestOrderTracker(): RequestOrderTracker {
  let nextSeq = 0;
  let lastAppliedSeq = 0;
  let mutationVersion = 0;

  return {
    beginFetch(filter: StatusFilter): FetchRequestToken {
      nextSeq += 1;
      return {
        seq: nextSeq,
        filter,
        mutationVersion,
      };
    },
    markMutation(): number {
      mutationVersion += 1;
      return mutationVersion;
    },
    shouldApplyFetch(token: FetchRequestToken, currentFilter: StatusFilter): boolean {
      if (token.filter !== currentFilter) {
        return false;
      }
      if (token.seq < lastAppliedSeq) {
        return false;
      }
      if (token.mutationVersion < mutationVersion) {
        return false;
      }
      lastAppliedSeq = token.seq;
      return true;
    },
    reset(): void {
      nextSeq = 0;
      lastAppliedSeq = 0;
      mutationVersion = 0;
    },
  };
}

/**
 * Przycisk „Usuń” ma sens wyłącznie dla aktywnych zgłoszeń (`active`),
 * ponieważ pozostałe statusy (`expired`, `rejected`, `removed`, `withdrawn`)
 * są już nieaktywne i niewidoczne na publicznej mapie.
 */
export function canRemoveIncident(incident: Pick<AdminIncident, 'status'>): boolean {
  return incident.status === 'active';
}

export function isSelfAuthor(
  incident: Pick<AdminIncident, 'author'>,
  currentUserId: string,
): boolean {
  return incident.author.id === currentUserId;
}

export function canBlockOrUnblockAuthor(
  incident: Pick<AdminIncident, 'author'>,
  currentUserId: string,
): boolean {
  if (incident.author.id === currentUserId && !incident.author.blocked) {
    return false;
  }
  return true;
}

/**
 * Aktualizuje listę zgłoszeń po usunięciu jednego zgłoszenia.
 * Przy filtrze „Wszystkie” lub „Usunięte” wiersz zostaje ze statusem `removed`,
 * a przy innych filtrach (np. „Aktywne”) znika z bieżącego widoku.
 */
export function applyIncidentRemoved(
  incidents: readonly AdminIncident[],
  incidentId: string,
  activeFilter: StatusFilter,
): AdminIncident[] {
  if (activeFilter === 'all' || activeFilter === 'removed') {
    return incidents.map((item) =>
      item.id === incidentId ? { ...item, status: 'removed' } : item,
    );
  }
  return incidents.filter((item) => item.id !== incidentId);
}

/**
 * Aktualizuje stan blokady autora we wszystkich wierszach należących do tego samego konta.
 */
export function applyUserBlockedState(
  incidents: readonly AdminIncident[],
  userId: string,
  blocked: boolean,
): AdminIncident[] {
  let changed = false;
  const next = incidents.map((item) => {
    if (item.author.id !== userId || item.author.blocked === blocked) {
      return item;
    }
    changed = true;
    return {
      ...item,
      author: {
        ...item.author,
        blocked,
      },
    };
  });
  return changed ? next : [...incidents];
}
