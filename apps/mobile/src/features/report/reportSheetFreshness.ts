import { MOBILE_TEXTS, type CategoryId, type StopGroup } from '@kanaralert/shared';
import {
  acknowledgeDraftLineConflict,
  applyLateSuggestionToDraft,
  applyRefreshedSuggestionToDraft,
  canAutoRefreshOpenDraft,
  createDraftFromSuggestion,
  extractSuggestionMeta,
  isDraftInSwapGuardWindow,
  isDraftSuggestionFresh,
  markStopSearchInteracted,
  selectLineManually,
  selectStopManually,
  setDraftSuggestionNotice,
  setStopPickerOpen,
  type ReportDraftState,
} from './reportDraft';
import { decideGpsRefresh, type GpsRefreshTrigger } from './reportLocationRefresh';
import type { ReportSubmitController } from './reportSubmitController';
import {
  isGpsReadingFresh,
  type ReportLocationInput,
  type SuggestionsController,
  type SuggestionsSnapshot,
} from './reportSuggestionsController';

export type ReportSheetSnapshot = {
  isSheetOpen: boolean;
  isLinePickerOpen: boolean;
  draft: ReportDraftState;
  isRefreshingDraft: boolean;
  isDraftStale: boolean;
  draftRefreshError: unknown;
};

export type CategoryTapOutcome =
  | 'submitted'
  | 'redirected'
  | 'blocked_duplicate'
  | 'blocked_swap_guard'
  | 'blocked_line_conflict'
  | 'refreshed_stale'
  | 'refresh_failed'
  | 'no_stop'
  | 'failed';

export type ReportSheetControllerDeps = {
  suggestionsController: SuggestionsController;
  submitController: ReportSubmitController;
  nowMs: () => number;
  getLocation: () => ReportLocationInput;
  hasDemoLocation: () => boolean;
  refreshLocation: () => Promise<void>;
  checkPermissionAndRefresh: () => void;
  onAnnounce?: (message: string) => void;
};

export type ReportSheetController = {
  getState: () => ReportSheetSnapshot;
  subscribe: (listener: (state: ReportSheetSnapshot) => void) => () => void;
  openSheet: () => void;
  closeSheet: (options?: { force?: boolean }) => void;
  setLinePickerOpen: (open: boolean) => void;
  openStopPicker: () => void;
  closeStopPicker: () => void;
  markStopSearchInteracted: () => void;
  selectStop: (stop: StopGroup) => void;
  selectLine: (line: string | null) => void;
  handleSuggestionSnapshot: (snapshot: SuggestionsSnapshot) => void;
  checkOpenSheetFreshness: (options?: {
    gpsTrigger?: GpsRefreshTrigger;
    allowFetch?: boolean;
  }) => Promise<void>;
  handleCategoryTap: (category: CategoryId) => Promise<CategoryTapOutcome>;
  dispose: () => void;
};

/**
 * Kontroler otwartego arkusza „Zgłoś”:
 * - pilnuje świeżości podpowiedzianego przystanku (wiek + przesunięcie + cofnięcie zegara),
 *   wyłącznie ręczny wybór przystanku (`isManualStop`) wyłącza starzenie,
 * - przy ręcznie wybranej linii (`isManualLine && !isManualStop`) nadal odświeża przystanek,
 *   nie zmienia linii po cichu i zatrzymuje pierwsze dotknięcie przy konflikcie przystanek–linia,
 * - chroni przed wysłaniem nieaktualnego przystanku lub przystanku tuż po podmianie (1 s),
 * - synchronicznie blokuje podwójne dotknięcie (także gdy pierwsze tylko odświeżyło przystanek),
 * - nigdy nie przerywa wpisywania w wyszukiwarce przystanku ani wyboru linii.
 */
export function createReportSheetController(
  deps: ReportSheetControllerDeps,
): ReportSheetController {
  let state: ReportSheetSnapshot = {
    isSheetOpen: false,
    isLinePickerOpen: false,
    draft: createDraftFromSuggestion(null, null),
    isRefreshingDraft: false,
    isDraftStale: false,
    draftRefreshError: null,
  };

  let disposed = false;
  let sheetSessionId = 0;
  let refreshingOnTapSync = false;
  let inFlightRefreshPromise: Promise<'refreshed' | 'line_conflict' | 'failed'> | null = null;
  let inFlightRequireRetap = false;
  const listeners = new Set<(next: ReportSheetSnapshot) => void>();

  function computeIsStale(draft: ReportDraftState, isSheetOpen: boolean): boolean {
    if (!isSheetOpen || draft.selectedStop === null || draft.isManualStop) {
      return false;
    }
    return !isDraftSuggestionFresh(draft, deps.getLocation(), deps.nowMs());
  }

  function setState(next: ReportSheetSnapshot): void {
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  }

  async function runOpenSheetRefresh(options: {
    requireRetap: boolean;
    gpsTrigger: GpsRefreshTrigger;
  }): Promise<'refreshed' | 'line_conflict' | 'failed'> {
    if (options.requireRetap) {
      inFlightRequireRetap = true;
    }
    if (inFlightRefreshPromise !== null) {
      return inFlightRefreshPromise;
    }

    const activeSessionId = sheetSessionId;
    const task = (async (): Promise<'refreshed' | 'line_conflict' | 'failed'> => {
      if (
        disposed ||
        !state.isSheetOpen ||
        sheetSessionId !== activeSessionId ||
        !canAutoRefreshOpenDraft(state.draft, state.isLinePickerOpen)
      ) {
        return 'failed';
      }

      setState({
        ...state,
        isRefreshingDraft: true,
        isDraftStale: computeIsStale(state.draft, state.isSheetOpen),
        draftRefreshError: null,
      });

      let location = deps.getLocation();
      const now = deps.nowMs();

      // Jeśli lokalizacja GPS jest nieświeża lub brakuje jej, najpierw odświeżamy GPS
      const needsGpsRefresh =
        location.source !== 'demo' &&
        (location.coords === null ||
          !isGpsReadingFresh(location.source, location.gpsReadingAtMs, now));

      if (needsGpsRefresh) {
        const decision = decideGpsRefresh({
          source: location.source,
          status: location.status,
          trigger: options.gpsTrigger,
          hasDemoLocation: deps.hasDemoLocation(),
        });

        if (decision === 'refresh') {
          await deps.refreshLocation();
          if (disposed || !state.isSheetOpen || sheetSessionId !== activeSessionId) {
            return 'failed';
          }
          location = deps.getLocation();
        } else if (decision === 'check_permission_then_refresh') {
          deps.checkPermissionAndRefresh();
          if (!disposed && state.isSheetOpen && sheetSessionId === activeSessionId) {
            setState({
              ...state,
              isRefreshingDraft: false,
              isDraftStale: computeIsStale(state.draft, state.isSheetOpen),
              draftRefreshError: null,
            });
          }
          return 'failed';
        }
      }

      const afterGpsNow = deps.nowMs();
      if (
        location.coords === null ||
        !isGpsReadingFresh(location.source, location.gpsReadingAtMs, afterGpsNow)
      ) {
        if (!disposed && state.isSheetOpen && sheetSessionId === activeSessionId) {
          setState({
            ...state,
            isRefreshingDraft: false,
            isDraftStale: computeIsStale(state.draft, state.isSheetOpen),
            draftRefreshError: null,
          });
        }
        return 'failed';
      }

      await deps.suggestionsController.syncLocation(location, {
        force: true,
        allowFetch: true,
      });

      if (disposed || !state.isSheetOpen || sheetSessionId !== activeSessionId) {
        return 'failed';
      }

      // W trakcie żądania użytkownik mógł wybrać przystanek ręcznie albo zacząć wyszukiwać
      if (!canAutoRefreshOpenDraft(state.draft, state.isLinePickerOpen)) {
        setState({
          ...state,
          isRefreshingDraft: false,
          isDraftStale: computeIsStale(state.draft, state.isSheetOpen),
          draftRefreshError: null,
        });
        return 'failed';
      }

      const latestLoc = deps.getLocation();
      const freshSnapshot = deps.suggestionsController.getFreshSuggestionSnapshot(latestLoc);
      const rawSnapshot = deps.suggestionsController.getState();

      if (freshSnapshot && freshSnapshot.suggestion !== null) {
        const meta = extractSuggestionMeta(freshSnapshot);
        const result = applyRefreshedSuggestionToDraft(
          state.draft,
          freshSnapshot.suggestion,
          meta,
          deps.nowMs(),
          { requireRetap: inFlightRequireRetap },
        );
        setState({
          ...state,
          draft: result.draft,
          isRefreshingDraft: false,
          isDraftStale: computeIsStale(result.draft, state.isSheetOpen),
          draftRefreshError: null,
        });
        if (result.announcement) {
          deps.onAnnounce?.(result.announcement);
        }
        return result.hasLineConflict ? 'line_conflict' : 'refreshed';
      }

      setState({
        ...state,
        isRefreshingDraft: false,
        isDraftStale: computeIsStale(state.draft, state.isSheetOpen),
        draftRefreshError: rawSnapshot.error ?? null,
      });
      return 'failed';
    })();

    inFlightRefreshPromise = task;
    try {
      return await task;
    } finally {
      if (inFlightRefreshPromise === task) {
        inFlightRefreshPromise = null;
        inFlightRequireRetap = false;
      }
    }
  }

  return {
    getState: () => state,

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    openSheet: () => {
      if (deps.submitController.isSubmittingSync()) {
        return;
      }
      deps.submitController.clearSheetError();
      sheetSessionId += 1;
      inFlightRefreshPromise = null;
      inFlightRequireRetap = false;
      refreshingOnTapSync = false;

      const current = deps.getLocation();
      const freshSnapshot = deps.suggestionsController.getFreshSuggestionSnapshot(current);
      const nextDraft = createDraftFromSuggestion(
        freshSnapshot?.suggestion ?? null,
        current.coords,
        extractSuggestionMeta(freshSnapshot),
      );

      setState({
        isSheetOpen: true,
        isLinePickerOpen: false,
        draft: nextDraft,
        isRefreshingDraft: false,
        isDraftStale: false,
        draftRefreshError: null,
      });

      const decision = decideGpsRefresh({
        source: current.source,
        status: current.status,
        trigger: 'open_sheet',
        hasDemoLocation: deps.hasDemoLocation(),
      });
      if (decision === 'refresh') {
        void deps.refreshLocation();
      } else if (decision === 'check_permission_then_refresh') {
        deps.checkPermissionAndRefresh();
      } else if (freshSnapshot === null && current.coords !== null) {
        void deps.suggestionsController.syncLocation(current, { force: true, allowFetch: true });
      }
    },

    closeSheet: (options) => {
      if (!options?.force && deps.submitController.isSubmittingSync()) {
        return;
      }
      sheetSessionId += 1;
      inFlightRefreshPromise = null;
      inFlightRequireRetap = false;
      refreshingOnTapSync = false;
      deps.submitController.clearSheetError();

      setState({
        ...state,
        isSheetOpen: false,
        isLinePickerOpen: false,
        isRefreshingDraft: false,
        isDraftStale: false,
        draftRefreshError: null,
      });
    },

    setLinePickerOpen: (open) => {
      if (state.isLinePickerOpen === open) {
        return;
      }
      setState({
        ...state,
        isLinePickerOpen: open,
      });
    },

    openStopPicker: () => {
      setState({
        ...state,
        isLinePickerOpen: false,
        draft: setStopPickerOpen(state.draft, true),
        draftRefreshError: null,
      });
    },

    closeStopPicker: () => {
      const nextDraft = setStopPickerOpen(state.draft, false);
      setState({
        ...state,
        draft: nextDraft,
        isDraftStale: computeIsStale(nextDraft, state.isSheetOpen),
      });
    },

    markStopSearchInteracted: () => {
      const nextDraft = markStopSearchInteracted(state.draft);
      if (nextDraft === state.draft) {
        return;
      }
      setState({
        ...state,
        draft: nextDraft,
      });
    },

    selectStop: (stop) => {
      deps.submitController.clearSheetError();
      const nextDraft = selectStopManually(state.draft, stop);
      setState({
        ...state,
        draft: nextDraft,
        isRefreshingDraft: false,
        isDraftStale: false,
        draftRefreshError: null,
      });
    },

    selectLine: (line) => {
      deps.submitController.clearSheetError();
      const hadConflict = state.draft.pendingStopConflict !== null;
      const nextDraft = selectLineManually(state.draft, line, deps.nowMs());
      const resolvedConflict = hadConflict && nextDraft.pendingStopConflict === null;
      setState({
        ...state,
        draft: nextDraft,
        isRefreshingDraft: false,
        isDraftStale: computeIsStale(nextDraft, state.isSheetOpen),
        draftRefreshError: null,
      });
      if (resolvedConflict && nextDraft.selectedStop) {
        const linePart = nextDraft.selectedLine
          ? `, ${MOBILE_TEXTS.map.detailLinePrefix} ${nextDraft.selectedLine}`
          : '';
        deps.onAnnounce?.(
          `${MOBILE_TEXTS.report.stopUpdatedNotice} ${nextDraft.selectedStop.name}${linePart}.`,
        );
      }
    },

    handleSuggestionSnapshot: (snapshot) => {
      if (disposed || !state.isSheetOpen) {
        return;
      }
      const meta = extractSuggestionMeta(snapshot);

      // Przypadek 1: arkusz czekał na pierwszą podpowiedź (selectedStop === null)
      if (state.draft.selectedStop === null && snapshot.suggestion !== null) {
        const nextDraft = applyLateSuggestionToDraft(
          state.draft,
          snapshot.suggestion,
          snapshot.fetchedCoords ?? deps.getLocation().coords,
          meta,
        );
        if (nextDraft !== state.draft) {
          setState({
            ...state,
            draft: nextDraft,
            isDraftStale: computeIsStale(nextDraft, state.isSheetOpen),
            draftRefreshError: null,
          });
        }
        return;
      }

      // Przypadek 2: arkusz ma już podpowiedziany przystanek, który przestał być świeży,
      // a w tle przyszła świeża odpowiedź (np. po odświeżeniu GPS)
      if (
        inFlightRefreshPromise === null &&
        state.draft.selectedStop !== null &&
        canAutoRefreshOpenDraft(state.draft, state.isLinePickerOpen) &&
        !isDraftSuggestionFresh(state.draft, deps.getLocation(), deps.nowMs())
      ) {
        const freshSnapshot = deps.suggestionsController.getFreshSuggestionSnapshot(
          deps.getLocation(),
        );
        if (freshSnapshot && freshSnapshot.suggestion !== null) {
          const result = applyRefreshedSuggestionToDraft(
            state.draft,
            freshSnapshot.suggestion,
            extractSuggestionMeta(freshSnapshot),
            deps.nowMs(),
          );
          setState({
            ...state,
            draft: result.draft,
            isRefreshingDraft: false,
            isDraftStale: computeIsStale(result.draft, state.isSheetOpen),
            draftRefreshError: null,
          });
          if (result.announcement) {
            deps.onAnnounce?.(result.announcement);
          }
        }
      }
    },

    checkOpenSheetFreshness: async (options = {}) => {
      if (disposed || !state.isSheetOpen) {
        return;
      }
      const allowFetch = options.allowFetch ?? true;
      const gpsTrigger = options.gpsTrigger ?? 'interval';
      const stale = computeIsStale(state.draft, state.isSheetOpen);

      if (stale !== state.isDraftStale) {
        setState({
          ...state,
          isDraftStale: stale,
        });
      }

      if (!allowFetch || !stale) {
        return;
      }
      if (!canAutoRefreshOpenDraft(state.draft, state.isLinePickerOpen)) {
        return;
      }
      if (deps.submitController.isSubmittingSync()) {
        return;
      }

      // Jeśli kontroler podpowiedzi ma już świeżą odpowiedź dla aktualnego położenia, użyj jej od razu
      const freshSnapshot = deps.suggestionsController.getFreshSuggestionSnapshot(
        deps.getLocation(),
      );
      if (freshSnapshot && freshSnapshot.suggestion !== null) {
        const result = applyRefreshedSuggestionToDraft(
          state.draft,
          freshSnapshot.suggestion,
          extractSuggestionMeta(freshSnapshot),
          deps.nowMs(),
        );
        setState({
          ...state,
          draft: result.draft,
          isRefreshingDraft: false,
          isDraftStale: computeIsStale(result.draft, state.isSheetOpen),
          draftRefreshError: null,
        });
        if (result.announcement) {
          deps.onAnnounce?.(result.announcement);
        }
        return;
      }

      await runOpenSheetRefresh({
        requireRetap: false,
        gpsTrigger,
      });
    },

    handleCategoryTap: async (category) => {
      if (!state.isSheetOpen || state.draft.selectedStop === null) {
        return 'no_stop';
      }

      // Synchroniczna blokada podwójnego dotknięcia (podczas wysyłania lub odświeżania po nieświeżej podpowiedzi)
      if (deps.submitController.isSubmittingSync() || refreshingOnTapSync) {
        return 'blocked_duplicate';
      }

      // Wyłącznie ręcznie wybrany przystanek omija sprawdzanie świeżości położenia
      if (state.draft.isManualStop) {
        const submitResult = await deps.submitController.submit({
          category,
          stopGroupId: state.draft.selectedStop.id,
          stopName: state.draft.selectedStop.name,
          line: state.draft.selectedLine,
          isManualStop: true,
          initiatedCoords: state.draft.suggestionSourceCoords,
        });
        return submitResult;
      }

      const now = deps.nowMs();
      const freshNow = isDraftSuggestionFresh(state.draft, deps.getLocation(), now);

      // Jeśli wykryto już konflikt z ręcznie wybraną linią (dla bieżącej pozycji) i użytkownik jeszcze go nie potwierdził:
      // pierwsze dotknięcie nic nie wysyła, jasno ogłasza niezgodność i nakłada osłonę 1 s.
      if (
        freshNow &&
        state.draft.pendingStopConflict !== null &&
        state.draft.pendingStopConflict.acknowledgedAtMs === null
      ) {
        const acknowledged = acknowledgeDraftLineConflict(state.draft, now);
        setState({
          ...state,
          draft: acknowledged,
        });
        if (acknowledged.suggestionNotice) {
          deps.onAnnounce?.(acknowledged.suggestionNotice);
        }
        return 'blocked_line_conflict';
      }

      // Ochrona tuż po automatycznej podmianie lub komunikacie konfliktu (1 s)
      if (freshNow && isDraftInSwapGuardWindow(state.draft, now)) {
        if (state.draft.pendingStopConflict === null) {
          const nextDraft = setDraftSuggestionNotice(
            state.draft,
            MOBILE_TEXTS.report.stopSwapGuardHint,
          );
          if (nextDraft !== state.draft) {
            setState({
              ...state,
              draft: nextDraft,
            });
          }
          deps.onAnnounce?.(MOBILE_TEXTS.report.stopSwapGuardHint);
        }
        return 'blocked_swap_guard';
      }

      // Nieświeża podpowiedź (wiek, przesunięcie, cofnięcie zegara, utrata GPS):
      // najpierw pobieramy nową podpowiedź i pokazujemy ją; użytkownik dotyka jeszcze raz
      if (!freshNow) {
        refreshingOnTapSync = true;
        try {
          const outcome = await runOpenSheetRefresh({
            requireRetap: true,
            gpsTrigger: 'open_sheet',
          });
          if (outcome === 'line_conflict') {
            return 'blocked_line_conflict';
          }
          if (outcome === 'refreshed') {
            return 'refreshed_stale';
          }
          const latestLoc = deps.getLocation();
          const failMessage =
            latestLoc.status === 'denied' ||
            latestLoc.status === 'unavailable' ||
            latestLoc.status === 'error'
              ? MOBILE_TEXTS.report.staleStopNoLocationHint
              : MOBILE_TEXTS.report.staleStopRefreshErrorHint;
          deps.onAnnounce?.(failMessage);
          return 'refresh_failed';
        } finally {
          refreshingOnTapSync = false;
        }
      }

      // Świeża podpowiedź (lub świadome drugie dotknięcie po potwierdzeniu konfliktu) -> wysłanie
      const submitResult = await deps.submitController.submit({
        category,
        stopGroupId: state.draft.selectedStop.id,
        stopName: state.draft.selectedStop.name,
        line: state.draft.selectedLine,
        isManualStop: state.draft.pendingStopConflict !== null,
        initiatedCoords: state.draft.suggestionSourceCoords,
      });
      return submitResult;
    },

    dispose: () => {
      disposed = true;
      sheetSessionId += 1;
      inFlightRefreshPromise = null;
      inFlightRequireRetap = false;
      refreshingOnTapSync = false;
      listeners.clear();
    },
  };
}
