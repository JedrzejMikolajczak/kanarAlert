import {
  haversine,
  type LatLon,
  type ReportSuggestionsResponse,
  type StopGroup,
} from '@kanaralert/shared';
import {
  CLOCK_REWIND_TOLERANCE_MS,
  PENDING_REPORT_MAX_AGE_MS,
  SUGGESTION_INVALIDATE_DISTANCE_M,
} from './constants';

export type SuggestedLineOption = ReportSuggestionsResponse['lines'][number];

export type ReportDraftState = {
  selectedStop: StopGroup | null;
  selectedLine: string | null;
  upcomingLines: readonly SuggestedLineOption[];
  isManualStop: boolean;
  isManualLine: boolean;
  suggestionSourceCoords: LatLon | null;
  isStopPickerOpen: boolean;
  /** Prawda, gdy użytkownik dotknął pola wyszukiwania przystanku lub zaczął pisać. */
  hasUserInteractedWithStopSearch: boolean;
};

export function createDraftFromSuggestion(
  suggestion: ReportSuggestionsResponse | null,
  coords: LatLon | null,
): ReportDraftState {
  if (suggestion && suggestion.stop !== null) {
    const validSuggestedLine =
      suggestion.suggestedLine !== null && suggestion.stop.lines.includes(suggestion.suggestedLine)
        ? suggestion.suggestedLine
        : suggestion.suggestedLine;

    return {
      selectedStop: suggestion.stop,
      selectedLine: validSuggestedLine,
      upcomingLines: suggestion.lines,
      isManualStop: false,
      isManualLine: false,
      suggestionSourceCoords: coords ? { lat: coords.lat, lon: coords.lon } : null,
      isStopPickerOpen: false,
      hasUserInteractedWithStopSearch: false,
    };
  }

  return {
    selectedStop: null,
    selectedLine: null,
    upcomingLines: [],
    isManualStop: false,
    isManualLine: false,
    suggestionSourceCoords: null,
    isStopPickerOpen: false,
    hasUserInteractedWithStopSearch: false,
  };
}

/**
 * Spóźniona podpowiedź nigdy nie może podmienić przystanku ani linii pod palcem użytkownika
 * ani nadpisać ręcznego wyboru, ani zabrać wyszukiwarki po rozpoczęciu wyszukiwania.
 * Może uzupełnić stan wyłącznie wtedy, gdy arkusz czekał na pierwsze załadowanie
 * i użytkownik niczego jeszcze nie wybrał ani nie zaczął szukać.
 */
export function applyLateSuggestionToDraft(
  draft: ReportDraftState,
  suggestion: ReportSuggestionsResponse | null,
  coords: LatLon | null,
): ReportDraftState {
  if (
    draft.selectedStop !== null ||
    draft.isManualStop ||
    draft.isManualLine ||
    draft.isStopPickerOpen ||
    draft.hasUserInteractedWithStopSearch
  ) {
    return draft;
  }
  if (!suggestion || suggestion.stop === null) {
    return draft;
  }
  return createDraftFromSuggestion(suggestion, coords);
}

/**
 * Oznacza, że użytkownik wszedł w pole wyszukiwania przystanku lub wpisał znak.
 * Blokuje późniejszą podmianę widoku przez spóźnioną podpowiedź z GPS/sieci.
 */
export function markStopSearchInteracted(draft: ReportDraftState): ReportDraftState {
  if (draft.hasUserInteractedWithStopSearch) {
    return draft;
  }
  return {
    ...draft,
    hasUserInteractedWithStopSearch: true,
  };
}

/**
 * Po ręcznej zmianie przystanku nie zostaje linia, która tam nie jeździ.
 */
export function selectStopManually(draft: ReportDraftState, stop: StopGroup): ReportDraftState {
  const keepsLine = draft.selectedLine !== null && stop.lines.includes(draft.selectedLine);
  return {
    selectedStop: stop,
    selectedLine: keepsLine ? draft.selectedLine : null,
    upcomingLines: [],
    isManualStop: true,
    isManualLine: keepsLine ? draft.isManualLine : false,
    suggestionSourceCoords: null,
    isStopPickerOpen: false,
    hasUserInteractedWithStopSearch: true,
  };
}

export function selectLineManually(draft: ReportDraftState, line: string | null): ReportDraftState {
  if (line === null) {
    return {
      ...draft,
      selectedLine: null,
      isManualLine: true,
    };
  }
  if (draft.selectedStop && !draft.selectedStop.lines.includes(line)) {
    return draft;
  }
  return {
    ...draft,
    selectedLine: line,
    isManualLine: true,
  };
}

export function setStopPickerOpen(draft: ReportDraftState, open: boolean): ReportDraftState {
  return {
    ...draft,
    isStopPickerOpen: open,
  };
}

export type PendingReportStalenessInput = {
  initiatedAtMs: number;
  nowMs: number;
  isManualStop: boolean;
  initiatedCoords: LatLon | null;
  currentCoords: LatLon | null;
};

/**
 * Reguła długiego logowania gościa:
 * Jeśli przystanek pochodził z automatycznej podpowiedzi GPS (nie był wybrany ręcznie)
 * i od wyboru kategorii minęło ponad 2 minuty albo użytkownik oddalił się o ≥ 150 m,
 * nie wysyłamy zgłoszenia po cichu — prosimy o ponowne potwierdzenie przystanku.
 */
export function isPendingReportStale(input: PendingReportStalenessInput): boolean {
  if (input.isManualStop) {
    return false;
  }
  const elapsedMs = input.nowMs - input.initiatedAtMs;
  if (elapsedMs > PENDING_REPORT_MAX_AGE_MS || elapsedMs < -CLOCK_REWIND_TOLERANCE_MS) {
    return true;
  }
  if (input.initiatedCoords !== null && input.currentCoords !== null) {
    if (haversine(input.initiatedCoords, input.currentCoords) >= SUGGESTION_INVALIDATE_DISTANCE_M) {
      return true;
    }
  }
  return false;
}
