import type { Incident, IncidentsResponse } from '@kanaralert/shared';
import { filterIncidentsLocally, type IncidentFilterState } from './incidentFilters';

export type IncidentsViewStateInput = {
  data: IncidentsResponse | undefined;
  isPending: boolean;
  isFetching: boolean;
  error: unknown;
  /** Poprzednio pobrane zgłoszenia tego samego użytkownika — przefiltrowane lokalnie na czas ładowania nowego filtra. */
  previousIncidents?: readonly Incident[];
  filters?: IncidentFilterState;
};

export type IncidentsViewState = {
  incidents: Incident[];
  /** Prawdziwe ładowanie, gdy bieżący klucz (pierwszy start, nowy filtr, reset po logowaniu) nie ma jeszcze danych. */
  isLoading: boolean;
  /** Błąd przy braku danych dla bieżącego klucza (ekran ErrorState). */
  showErrorState: boolean;
  /** Błąd pollingu przy zachowanych ostatnich danych (baner nieaktualnych danych). */
  showStaleBanner: boolean;
  /** Pokazuje komunikat „Brak zgłoszeń” wyłącznie gdy bieżący klucz faktycznie zwrócił pustą listę. */
  showEmptyState: boolean;
  /** Liczba na przycisku „Lista (N)” jest pokazywana tylko gdy mamy potwierdzone dane (nie „Lista (0)” w trakcie ładowania). */
  showListCount: boolean;
};

export type StopSheetViewState = {
  kind: 'loading' | 'error' | 'empty' | 'list';
  showCount: boolean;
};

/**
 * Rozwiązuje stan widoku listy/mapy tak, aby zmiana filtra lub reset zapytań po logowaniu
 * nigdy nie pokazywały fałszywego „Brak zgłoszeń” ani „Lista (0)” w trakcie pobierania,
 * a pozostawione dane z poprzedniego filtra nigdy nie udawały wyniku nowego.
 */
export function resolveIncidentsViewState(input: IncidentsViewStateInput): IncidentsViewState {
  const hasData = input.data !== undefined;
  const incidents = input.data?.incidents ?? [];

  if (!hasData) {
    if (input.error != null) {
      return {
        incidents: [],
        isLoading: false,
        showErrorState: true,
        showStaleBanner: false,
        showEmptyState: false,
        showListCount: false,
      };
    }

    const filteredPreview =
      input.previousIncidents && input.previousIncidents.length > 0 && input.filters
        ? filterIncidentsLocally(input.previousIncidents, input.filters)
        : [];

    return {
      incidents: filteredPreview,
      isLoading: true,
      showErrorState: false,
      showStaleBanner: false,
      showEmptyState: false,
      showListCount: false,
    };
  }

  return {
    incidents,
    isLoading: false,
    showErrorState: false,
    showStaleBanner: input.error != null,
    showEmptyState: incidents.length === 0,
    showListCount: true,
  };
}

/**
 * Rozwiązuje stan arkusza zgłoszeń na wybranym przystanku.
 * Tekst „Brak aktywnych zgłoszeń na tym przystanku” pojawia się wyłącznie po udanej odpowiedzi,
 * nigdy podczas ładowania nowego filtra, logowania/wylogowania ani błędu.
 */
export function resolveStopSheetViewState(input: {
  incidents: readonly Incident[];
  isLoading: boolean;
  hasError: boolean;
}): StopSheetViewState {
  if (input.incidents.length > 0) {
    return {
      kind: 'list',
      showCount: !input.isLoading,
    };
  }
  if (input.isLoading) {
    return {
      kind: 'loading',
      showCount: false,
    };
  }
  if (input.hasError) {
    return {
      kind: 'error',
      showCount: false,
    };
  }
  return {
    kind: 'empty',
    showCount: true,
  };
}
