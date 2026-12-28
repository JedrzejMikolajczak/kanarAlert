import {
  haversine,
  MOBILE_TEXTS,
  type LatLon,
  type ReportSuggestionsResponse,
  type StopGroup,
} from '@kanaralert/shared';
import type { LocationSource } from '../../api/location';
import {
  CLOCK_REWIND_TOLERANCE_MS,
  PENDING_REPORT_MAX_AGE_MS,
  SUGGESTION_INVALIDATE_DISTANCE_M,
  SUGGESTION_SWAP_GUARD_MS,
} from './constants';
import {
  isGpsReadingFresh,
  isSuggestionFresh,
  type ReportLocationInput,
  type SuggestionsSnapshot,
} from './reportSuggestionsController';

export type SuggestedLineOption = ReportSuggestionsResponse['lines'][number];

export type ReportDraftSuggestionMeta = {
  fetchedAtMs: number;
  fetchedCoords: LatLon | null;
  fetchedSource: LocationSource;
  fetchedGpsReadingAtMs: number | null;
};

/**
 * Konflikt między nowo podpowiedzianym przystankiem a ręcznie wybraną linią,
 * której ten nowy przystanek nie obsługuje.
 */
export type PendingStopLineConflict = {
  stop: StopGroup;
  upcomingLines: readonly SuggestedLineOption[];
  meta: ReportDraftSuggestionMeta | null;
  detectedAtMs: number;
  /** Czas (appClock.nowMs()) pierwszego dotknięcia, które poinformowało o konflikcie; null przed dotknięciem. */
  acknowledgedAtMs: number | null;
};

export type ReportDraftState = {
  selectedStop: StopGroup | null;
  selectedLine: string | null;
  upcomingLines: readonly SuggestedLineOption[];
  isManualStop: boolean;
  isManualLine: boolean;
  suggestionSourceCoords: LatLon | null;
  /** Metadane świeżości aktualnie wyświetlanej podpowiedzi (null przy ręcznym przystanku lub braku podpowiedzi). */
  suggestionMeta: ReportDraftSuggestionMeta | null;
  /** Czas (appClock.nowMs()) ostatniej automatycznej podmiany/potwierdzenia podpowiedzi w otwartym arkuszu. */
  suggestionSwappedAtMs: number | null;
  /** Krótka, spokojna informacja przy przystanku po automatycznym odświeżeniu podpowiedzi lub konflikcie linii. */
  suggestionNotice: string | null;
  /** Konflikt, gdy nowo wykryty przystanek nie obsługuje ręcznie wybranej linii. */
  pendingStopConflict: PendingStopLineConflict | null;
  isStopPickerOpen: boolean;
  /** Prawda, gdy użytkownik dotknął pola wyszukiwania przystanku lub zaczął pisać. */
  hasUserInteractedWithStopSearch: boolean;
};

export function formatLineStopMismatchNotice(
  newStopName: string,
  line: string,
  currentStopName: string,
): string {
  return MOBILE_TEXTS.report.lineStopMismatchNoticeTemplate
    .replace('{newStop}', newStopName)
    .replace('{line}', line)
    .replace('{currentStop}', currentStopName);
}

export function formatNoNearbyStopWithLineHint(line: string): string {
  return MOBILE_TEXTS.report.noNearbyStopWithLineHintTemplate.replace('{line}', line);
}

export function extractSuggestionMeta(
  snapshot: Pick<
    SuggestionsSnapshot,
    'fetchedAtMs' | 'fetchedCoords' | 'fetchedSource' | 'fetchedGpsReadingAtMs'
  > | null,
): ReportDraftSuggestionMeta | null {
  if (!snapshot || snapshot.fetchedAtMs === null) {
    return null;
  }
  return {
    fetchedAtMs: snapshot.fetchedAtMs,
    fetchedCoords: snapshot.fetchedCoords
      ? { lat: snapshot.fetchedCoords.lat, lon: snapshot.fetchedCoords.lon }
      : null,
    fetchedSource: snapshot.fetchedSource,
    fetchedGpsReadingAtMs: snapshot.fetchedGpsReadingAtMs,
  };
}

export function createDraftFromSuggestion(
  suggestion: ReportSuggestionsResponse | null,
  coords: LatLon | null,
  meta?: ReportDraftSuggestionMeta | null,
): ReportDraftState {
  if (suggestion && suggestion.stop !== null) {
    const validSuggestedLine =
      suggestion.suggestedLine !== null && suggestion.stop.lines.includes(suggestion.suggestedLine)
        ? suggestion.suggestedLine
        : suggestion.suggestedLine;

    const resolvedCoords = coords
      ? { lat: coords.lat, lon: coords.lon }
      : meta?.fetchedCoords
        ? { lat: meta.fetchedCoords.lat, lon: meta.fetchedCoords.lon }
        : null;

    return {
      selectedStop: suggestion.stop,
      selectedLine: validSuggestedLine,
      upcomingLines: suggestion.lines,
      isManualStop: false,
      isManualLine: false,
      suggestionSourceCoords: resolvedCoords,
      suggestionMeta: meta ?? null,
      suggestionSwappedAtMs: null,
      suggestionNotice: null,
      pendingStopConflict: null,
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
    suggestionMeta: null,
    suggestionSwappedAtMs: null,
    suggestionNotice: null,
    pendingStopConflict: null,
    isStopPickerOpen: false,
    hasUserInteractedWithStopSearch: false,
  };
}

/**
 * Czy otwarty arkusz może automatycznie odświeżyć podpowiedziany przystanek.
 * O zamrożeniu przystanku decyduje wyłącznie ręczny wybór PRZYSTANKU (`isManualStop`)
 * oraz aktywne wyszukiwanie przystanku lub otwarty wybór linii.
 * Ręczny wybór samej linii nie zamraża automatycznie podpowiedzianego przystanku.
 */
export function canAutoRefreshOpenDraft(
  draft: ReportDraftState,
  isLinePickerOpen: boolean,
): boolean {
  return (
    !draft.isManualStop &&
    !draft.isStopPickerOpen &&
    !draft.hasUserInteractedWithStopSearch &&
    !isLinePickerOpen
  );
}

/**
 * Sprawdza świeżość podpowiedzianego przystanku w otwartym arkuszu,
 * używając wyłącznie istniejących reguł z `reportSuggestionsController.ts`.
 * Wyłącznie ręcznie wybrany przystanek (`isManualStop`) nie podlega starzeniu.
 */
export function isDraftSuggestionFresh(
  draft: ReportDraftState,
  location: ReportLocationInput,
  nowMs: number,
): boolean {
  if (draft.isManualStop) {
    return true;
  }
  if (draft.selectedStop === null || draft.suggestionMeta === null) {
    return false;
  }

  const meta = draft.suggestionMeta;
  if (location.status === 'loading') {
    return isSuggestionFresh(meta.fetchedAtMs, meta.fetchedCoords, null, nowMs, {
      fetchedSource: meta.fetchedSource,
      fetchedGpsReadingAtMs: meta.fetchedGpsReadingAtMs,
      isRefreshingLocation: true,
    });
  }
  if (location.coords === null) {
    return false;
  }
  if (!isGpsReadingFresh(location.source, location.gpsReadingAtMs, nowMs)) {
    return false;
  }
  return isSuggestionFresh(meta.fetchedAtMs, meta.fetchedCoords, location.coords, nowMs, {
    fetchedSource: meta.fetchedSource,
    fetchedGpsReadingAtMs: meta.fetchedGpsReadingAtMs,
  });
}

/**
 * Krótka osłona (1 s) po automatycznej podmianie podpowiedzi lub wykryciu konfliktu w otwartym arkuszu:
 * dotknięcie kafelka tuż po zmianie nie wysyła po cichu zgłoszenia pod palcem.
 */
export function isDraftInSwapGuardWindow(draft: ReportDraftState, nowMs: number): boolean {
  if (draft.isManualStop || draft.suggestionSwappedAtMs === null) {
    return false;
  }
  const elapsedMs = nowMs - draft.suggestionSwappedAtMs;
  return elapsedMs >= -CLOCK_REWIND_TOLERANCE_MS && elapsedMs < SUGGESTION_SWAP_GUARD_MS;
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
  meta?: ReportDraftSuggestionMeta | null,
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
  return createDraftFromSuggestion(suggestion, coords, meta);
}

export type RefreshDraftResult = {
  draft: ReportDraftState;
  changed: boolean;
  stopRemoved: boolean;
  hasLineConflict: boolean;
  announcement: string | null;
};

/**
 * Aktualizuje otwarty arkusz świeżą podpowiedzią po wygaśnięciu poprzedniej (wiek lub przesunięcie).
 * - Nigdy nie zmienia ręcznie wybranego przystanku (`isManualStop`) i nie przerywa wyszukiwania.
 * - Nigdy nie zmienia ręcznie wybranej linii (`isManualLine`, w tym „bez linii”):
 *   - gdy nowy przystanek obsługuje wybraną linię (lub wybrano „bez linii”), podmienia przystanek
 *     z zachowaniem linii i nakłada osłonę 1 s,
 *   - gdy nowy przystanek nie obsługuje ręcznie wybranej linii, zgłasza jawny konflikt
 *     (`pendingStopConflict`) bez cichej zmiany linii i bez cichej wysyłki starego przystanku.
 */
export function applyRefreshedSuggestionToDraft(
  draft: ReportDraftState,
  suggestion: ReportSuggestionsResponse | null,
  meta: ReportDraftSuggestionMeta | null,
  nowMs: number,
  options?: { requireRetap?: boolean },
): RefreshDraftResult {
  if (draft.isManualStop || draft.isStopPickerOpen || draft.hasUserInteractedWithStopSearch) {
    return {
      draft,
      changed: false,
      stopRemoved: false,
      hasLineConflict: false,
      announcement: null,
    };
  }

  if (draft.selectedStop === null) {
    if (!suggestion || suggestion.stop === null) {
      return {
        draft,
        changed: false,
        stopRemoved: false,
        hasLineConflict: false,
        announcement: null,
      };
    }
    const populated = createDraftFromSuggestion(suggestion, meta?.fetchedCoords ?? null, meta);
    return {
      draft: populated,
      changed: true,
      stopRemoved: false,
      hasLineConflict: false,
      announcement: null,
    };
  }

  if (!suggestion || suggestion.stop === null) {
    const preservedManualLine = draft.isManualLine ? draft.selectedLine : null;
    const notice =
      preservedManualLine !== null
        ? formatNoNearbyStopWithLineHint(preservedManualLine)
        : MOBILE_TEXTS.report.noNearbyStopAfterRefreshHint;
    const cleared: ReportDraftState = {
      ...createDraftFromSuggestion(null, null),
      selectedLine: preservedManualLine,
      isManualLine: draft.isManualLine,
      suggestionNotice: notice,
    };
    return {
      draft: cleared,
      changed: true,
      stopRemoved: true,
      hasLineConflict: false,
      announcement: notice,
    };
  }

  const nextCoords = meta?.fetchedCoords
    ? { lat: meta.fetchedCoords.lat, lon: meta.fetchedCoords.lon }
    : draft.suggestionSourceCoords;

  // Ręcznie wybrana linia (w tym „bez linii”) nigdy nie jest zmieniana po cichu
  if (draft.isManualLine) {
    const manualLine = draft.selectedLine;
    const isLineSupported = manualLine === null || suggestion.stop.lines.includes(manualLine);

    if (!isLineSupported) {
      const notice = formatLineStopMismatchNotice(
        suggestion.stop.name,
        manualLine,
        draft.selectedStop.name,
      );
      const requireRetap = options?.requireRetap === true;
      return {
        draft: {
          ...draft,
          suggestionMeta: meta,
          suggestionSwappedAtMs: nowMs,
          suggestionNotice: notice,
          pendingStopConflict: {
            stop: suggestion.stop,
            upcomingLines: suggestion.lines,
            meta,
            detectedAtMs: nowMs,
            acknowledgedAtMs: requireRetap ? nowMs : null,
          },
        },
        changed: false,
        stopRemoved: false,
        hasLineConflict: true,
        announcement: notice,
      };
    }

    const stopChanged = draft.selectedStop.id !== suggestion.stop.id;
    if (stopChanged) {
      const notice = MOBILE_TEXTS.report.stopUpdatedNotice;
      const announcement = `${notice} ${suggestion.stop.name}${
        manualLine ? `, ${MOBILE_TEXTS.map.detailLinePrefix} ${manualLine}` : ''
      }.`;
      return {
        draft: {
          ...draft,
          selectedStop: suggestion.stop,
          selectedLine: manualLine,
          upcomingLines: suggestion.lines,
          isManualLine: true,
          suggestionSourceCoords: nextCoords,
          suggestionMeta: meta,
          suggestionSwappedAtMs: nowMs,
          suggestionNotice: notice,
          pendingStopConflict: null,
        },
        changed: true,
        stopRemoved: false,
        hasLineConflict: false,
        announcement,
      };
    }

    const requireRetap = options?.requireRetap === true;
    return {
      draft: {
        ...draft,
        selectedStop: suggestion.stop,
        selectedLine: manualLine,
        upcomingLines: suggestion.lines,
        isManualLine: true,
        suggestionSourceCoords: nextCoords,
        suggestionMeta: meta,
        suggestionSwappedAtMs: requireRetap ? nowMs : draft.suggestionSwappedAtMs,
        suggestionNotice: requireRetap ? MOBILE_TEXTS.report.stopVerifiedNotice : null,
        pendingStopConflict: null,
      },
      changed: false,
      stopRemoved: false,
      hasLineConflict: false,
      announcement: requireRetap ? MOBILE_TEXTS.report.stopVerifiedNotice : null,
    };
  }

  const stopChanged = draft.selectedStop.id !== suggestion.stop.id;
  const lineChanged = draft.selectedLine !== suggestion.suggestedLine;

  if (stopChanged || lineChanged) {
    const notice = stopChanged
      ? MOBILE_TEXTS.report.stopUpdatedNotice
      : MOBILE_TEXTS.report.lineUpdatedNotice;

    const announcement = stopChanged
      ? `${MOBILE_TEXTS.report.stopUpdatedNotice} ${suggestion.stop.name}${
          suggestion.suggestedLine
            ? `, ${MOBILE_TEXTS.map.detailLinePrefix} ${suggestion.suggestedLine}`
            : ''
        }.`
      : `${MOBILE_TEXTS.report.lineUpdatedNotice} ${
          suggestion.suggestedLine ?? MOBILE_TEXTS.report.noLineLabel
        }.`;

    return {
      draft: {
        ...draft,
        selectedStop: suggestion.stop,
        selectedLine: suggestion.suggestedLine,
        upcomingLines: suggestion.lines,
        suggestionSourceCoords: nextCoords,
        suggestionMeta: meta,
        suggestionSwappedAtMs: nowMs,
        suggestionNotice: notice,
        pendingStopConflict: null,
      },
      changed: true,
      stopRemoved: false,
      hasLineConflict: false,
      announcement,
    };
  }

  const requireRetap = options?.requireRetap === true;
  return {
    draft: {
      ...draft,
      selectedStop: suggestion.stop,
      selectedLine: suggestion.suggestedLine,
      upcomingLines: suggestion.lines,
      suggestionSourceCoords: nextCoords,
      suggestionMeta: meta,
      suggestionSwappedAtMs: requireRetap ? nowMs : draft.suggestionSwappedAtMs,
      suggestionNotice: requireRetap ? MOBILE_TEXTS.report.stopVerifiedNotice : null,
      pendingStopConflict: null,
    },
    changed: false,
    stopRemoved: false,
    hasLineConflict: false,
    announcement: requireRetap ? MOBILE_TEXTS.report.stopVerifiedNotice : null,
  };
}

/**
 * Oznacza konflikt ręcznej linii jako zauważony po pierwszym dotknięciu kafelka
 * i nakłada krótką osłonę 1 s przed świadomym ponownym dotknięciem.
 */
export function acknowledgeDraftLineConflict(
  draft: ReportDraftState,
  nowMs: number,
): ReportDraftState {
  if (!draft.pendingStopConflict) {
    return draft;
  }
  return {
    ...draft,
    suggestionSwappedAtMs: nowMs,
    pendingStopConflict: {
      ...draft.pendingStopConflict,
      acknowledgedAtMs: nowMs,
    },
  };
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
    suggestionMeta: null,
    suggestionSwappedAtMs: null,
    suggestionNotice: null,
    pendingStopConflict: null,
    isStopPickerOpen: false,
    hasUserInteractedWithStopSearch: true,
  };
}

export function selectLineManually(
  draft: ReportDraftState,
  line: string | null,
  nowMs?: number,
): ReportDraftState {
  if (line === null) {
    // Jeśli trwał konflikt linii z nowo wykrytym przystankiem, usunięcie linii rozwiązuje go i przechodzi na nowy przystanek
    if (draft.pendingStopConflict) {
      const conflict = draft.pendingStopConflict;
      return {
        ...draft,
        selectedStop: conflict.stop,
        selectedLine: null,
        upcomingLines: conflict.upcomingLines,
        isManualLine: true,
        suggestionSourceCoords: conflict.meta?.fetchedCoords
          ? { lat: conflict.meta.fetchedCoords.lat, lon: conflict.meta.fetchedCoords.lon }
          : draft.suggestionSourceCoords,
        suggestionMeta: conflict.meta,
        suggestionSwappedAtMs: nowMs ?? null,
        suggestionNotice: MOBILE_TEXTS.report.stopUpdatedNotice,
        pendingStopConflict: null,
      };
    }

    return {
      ...draft,
      selectedLine: null,
      isManualLine: true,
      suggestionSwappedAtMs: null,
      suggestionNotice: null,
    };
  }
  if (draft.selectedStop && !draft.selectedStop.lines.includes(line)) {
    return draft;
  }

  // Jeśli wybrana linia pasuje również do nowo wykrytego przystanku z konfliktu, przechodzimy na aktualny przystanek
  if (draft.pendingStopConflict) {
    const conflict = draft.pendingStopConflict;
    if (conflict.stop.lines.includes(line)) {
      return {
        ...draft,
        selectedStop: conflict.stop,
        selectedLine: line,
        upcomingLines: conflict.upcomingLines,
        isManualLine: true,
        suggestionSourceCoords: conflict.meta?.fetchedCoords
          ? { lat: conflict.meta.fetchedCoords.lat, lon: conflict.meta.fetchedCoords.lon }
          : draft.suggestionSourceCoords,
        suggestionMeta: conflict.meta,
        suggestionSwappedAtMs: nowMs ?? null,
        suggestionNotice: MOBILE_TEXTS.report.stopUpdatedNotice,
        pendingStopConflict: null,
      };
    }

    // Wybrano inną linię ze starego przystanku, której nowy przystanek nadal nie obsługuje -> aktualizuj treść konfliktu
    return {
      ...draft,
      selectedLine: line,
      isManualLine: true,
      suggestionSwappedAtMs: null,
      suggestionNotice: draft.selectedStop
        ? formatLineStopMismatchNotice(conflict.stop.name, line, draft.selectedStop.name)
        : draft.suggestionNotice,
      pendingStopConflict: {
        ...conflict,
        acknowledgedAtMs: null,
      },
    };
  }

  return {
    ...draft,
    selectedLine: line,
    isManualLine: true,
    suggestionSwappedAtMs: null,
    suggestionNotice: null,
  };
}

export function setStopPickerOpen(draft: ReportDraftState, open: boolean): ReportDraftState {
  return {
    ...draft,
    isStopPickerOpen: open,
    // Powrót z wyszukiwarki bez wyboru ręcznego odblokowuje sprawdzanie świeżości podpowiedzi
    hasUserInteractedWithStopSearch:
      !open && draft.selectedStop !== null && !draft.isManualStop
        ? false
        : draft.hasUserInteractedWithStopSearch,
  };
}

export function setDraftSuggestionNotice(
  draft: ReportDraftState,
  notice: string | null,
): ReportDraftState {
  if (draft.suggestionNotice === notice) {
    return draft;
  }
  return {
    ...draft,
    suggestionNotice: notice,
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
