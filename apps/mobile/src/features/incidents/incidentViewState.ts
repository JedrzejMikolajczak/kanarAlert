import type { Incident, IncidentsResponse } from '@kanaralert/shared';

export type IncidentsViewStateInput = {
  data: IncidentsResponse | undefined;
  isPending: boolean;
  isFetching: boolean;
  error: unknown;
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
  /** Liczba na przycisku „Lista (N)” jest pokazywana tylko gdy mamy dane (nie „Lista (0)” w trakcie ładowania). */
  showListCount: boolean;
};

/**
 * Rozwiązuje stan widoku listy/mapy tak, aby zmiana filtra lub reset zapytań po logowaniu
 * nigdy nie pokazywały fałszywego „Brak zgłoszeń” ani „Lista (0)” w trakcie pobierania.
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

    return {
      incidents: [],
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
