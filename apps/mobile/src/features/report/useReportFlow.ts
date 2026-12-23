import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { CategoryId, LatLon, StopGroup } from '@kanaralert/shared';
import { appClock, useApi, useAppConfig, useLocation } from '../../api';
import { useAuth } from '../auth';
import { useLinesMap } from '../departures/useLinesMap';
import { SUGGESTION_REFRESH_INTERVAL_MS } from './constants';
import { applyCreatedIncidentToCache, applyDeletedIncidentToCache } from './reportCache';
import {
  applyLateSuggestionToDraft,
  createDraftFromSuggestion,
  markStopSearchInteracted,
  selectLineManually,
  selectStopManually,
  setStopPickerOpen,
  type ReportDraftState,
} from './reportDraft';
import { decideGpsRefresh, type GpsRefreshTrigger } from './reportLocationRefresh';
import { createReportSubmitController, type ReportSubmitSnapshot } from './reportSubmitController';
import {
  createSuggestionsController,
  type ReportLocationInput,
  type SuggestionsSnapshot,
} from './reportSuggestionsController';
import { shouldRefreshSuggestionsInBackground } from './reportVisibility';

function isAppStateActive(state: AppStateStatus | string | null | undefined): boolean {
  return state === 'active';
}

export function useReportFlow(isReportTabVisible: boolean) {
  const { client } = useApi();
  const { config } = useAppConfig();
  const { requireAuth, dismissPendingActionError } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const linesMap = useLinesMap();
  const hasDemoLocation = (config?.demoLocation ?? null) !== null;

  const [isAppActive, setIsAppActive] = useState<boolean>(() =>
    isAppStateActive(AppState.currentState),
  );
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [isLinePickerOpen, setIsLinePickerOpen] = useState(false);
  const [draft, setDraft] = useState<ReportDraftState>(() => createDraftFromSuggestion(null, null));

  // Śledzimy czas ostatniego świeżego odczytu GPS (osobno od statycznego demoLocation)
  const lastGpsReadingAtMsRef = useRef<number | null>(null);
  const prevLocationStatusRef = useRef(location.status);
  const prevGpsCoordsRef = useRef<LatLon | null>(null);

  if (location.source === 'gps' && location.status === 'granted' && location.coords !== null) {
    const cameFromLoading = prevLocationStatusRef.current === 'loading';
    const coordsChanged =
      prevGpsCoordsRef.current === null ||
      prevGpsCoordsRef.current.lat !== location.coords.lat ||
      prevGpsCoordsRef.current.lon !== location.coords.lon;
    if (lastGpsReadingAtMsRef.current === null || cameFromLoading || coordsChanged) {
      lastGpsReadingAtMsRef.current = appClock.nowMs();
    }
    prevGpsCoordsRef.current = location.coords;
  } else if (location.status !== 'loading' && location.source !== 'demo') {
    lastGpsReadingAtMsRef.current = null;
    prevGpsCoordsRef.current = null;
  }
  prevLocationStatusRef.current = location.status;

  const currentLocationInput: ReportLocationInput = useMemo(
    () => ({
      coords: location.coords,
      status: location.status,
      source: location.source,
      gpsReadingAtMs: location.source === 'gps' ? lastGpsReadingAtMsRef.current : null,
    }),
    [location.coords, location.status, location.source],
  );

  const latestLocationInputRef = useRef<ReportLocationInput>(currentLocationInput);
  latestLocationInputRef.current = currentLocationInput;

  const refreshLocationRef = useRef(location.refresh);
  refreshLocationRef.current = location.refresh;

  const requireAuthRef = useRef(requireAuth);
  requireAuthRef.current = requireAuth;

  const dismissPendingActionErrorRef = useRef(dismissPendingActionError);
  dismissPendingActionErrorRef.current = dismissPendingActionError;

  const clientRef = useRef(client);
  clientRef.current = client;

  const hasDemoLocationRef = useRef(hasDemoLocation);
  hasDemoLocationRef.current = hasDemoLocation;

  const triggerGpsRefresh = useCallback((trigger: GpsRefreshTrigger): boolean => {
    const current = latestLocationInputRef.current;
    const decision = decideGpsRefresh({
      source: current.source,
      status: current.status,
      trigger,
      hasDemoLocation: hasDemoLocationRef.current,
    });
    if (decision === 'none') {
      return false;
    }
    if (decision === 'refresh') {
      void refreshLocationRef.current();
      return true;
    }
    // decision === 'check_permission_then_refresh': dla denied sprawdzamy bez promptu, czy użytkownik przyznał zgodę w ustawieniach
    void Location.getForegroundPermissionsAsync()
      .then((perm) => {
        if (perm.status === Location.PermissionStatus.GRANTED) {
          void refreshLocationRef.current();
        }
      })
      .catch(() => {
        // Ignorujemy błąd odczytu uprawnień; użytkownik nadal może wybrać przystanek ręcznie
      });
    return true;
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      setIsAppActive(isAppStateActive(next));
    });
    return () => {
      subscription.remove();
    };
  }, []);

  const suggestionsController = useMemo(
    () =>
      createSuggestionsController({
        fetchSuggestions: (coords) => clientRef.current.getReportSuggestions(coords),
        nowMs: () => appClock.nowMs(),
      }),
    [],
  );

  const [suggestionsState, setSuggestionsState] = useState<SuggestionsSnapshot>(() =>
    suggestionsController.getState(),
  );

  useEffect(() => {
    const unsubscribe = suggestionsController.subscribe(setSuggestionsState);
    return () => {
      unsubscribe();
      suggestionsController.dispose();
    };
  }, [suggestionsController]);

  const submitController = useMemo(
    () =>
      createReportSubmitController({
        createIncident: (body) => clientRef.current.createIncident(body),
        deleteIncident: (id) => clientRef.current.deleteIncident(id),
        requireAuth: (action) => requireAuthRef.current(action),
        dismissPendingActionError: () => dismissPendingActionErrorRef.current(),
        nowMs: () => appClock.nowMs(),
        getCurrentCoords: () => latestLocationInputRef.current.coords,
        onIncidentCreated: (created) => {
          applyCreatedIncidentToCache(queryClient, created);
        },
        onIncidentDeleted: (incidentId) => {
          applyDeletedIncidentToCache(queryClient, incidentId);
        },
        onCloseSheet: () => {
          setIsLinePickerOpen(false);
          setIsSheetOpen(false);
        },
        onAnnounce: (message) => {
          AccessibilityInfo.announceForAccessibility(message);
        },
      }),
    [queryClient],
  );

  const [submitState, setSubmitState] = useState<ReportSubmitSnapshot>(() =>
    submitController.getState(),
  );

  useEffect(() => {
    const unsubscribe = submitController.subscribe(setSubmitState);
    return () => {
      unsubscribe();
      submitController.dispose();
    };
  }, [submitController]);

  const backgroundRefreshEnabled = shouldRefreshSuggestionsInBackground({
    isReportTabVisible,
    isAppActive,
    isSheetOpen,
  });

  // Po powrocie z tła lub z innej zakładki (np. Konto) od razu odświeżamy pozycję GPS
  const prevAppActiveRef = useRef(isAppActive);
  const prevReportTabVisibleRef = useRef(isReportTabVisible);
  useEffect(() => {
    const resumedFromBackground = !prevAppActiveRef.current && isAppActive;
    const focusedTab = !prevReportTabVisibleRef.current && isReportTabVisible;
    prevAppActiveRef.current = isAppActive;
    prevReportTabVisibleRef.current = isReportTabVisible;

    if (!backgroundRefreshEnabled) {
      return;
    }
    if (resumedFromBackground) {
      triggerGpsRefresh('resume_from_background');
    } else if (focusedTab) {
      triggerGpsRefresh('tab_focus');
    }
  }, [isAppActive, isReportTabVisible, backgroundRefreshEnabled, triggerGpsRefresh]);

  const allowSuggestionFetch =
    backgroundRefreshEnabled ||
    (isSheetOpen &&
      draft.selectedStop === null &&
      !draft.isManualStop &&
      !draft.hasUserInteractedWithStopSearch);

  // Reaguje na zmiany lokalizacji (loading nie kasuje ważnej podpowiedzi; stary GPS unieważnia)
  useEffect(() => {
    void suggestionsController.syncLocation(currentLocationInput, {
      allowFetch: allowSuggestionFetch,
    });
  }, [currentLocationInput, allowSuggestionFetch, suggestionsController]);

  // Okresowe odświeżanie w tle (co 60 s) wyłącznie na widocznym ekranie i aktywnej aplikacji
  useEffect(() => {
    if (!backgroundRefreshEnabled) {
      return;
    }

    const timer = setInterval(() => {
      const triggeredGps = triggerGpsRefresh('interval');
      if (!triggeredGps) {
        void suggestionsController.syncLocation(latestLocationInputRef.current, {
          allowFetch: true,
        });
      }
    }, SUGGESTION_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(timer);
    };
  }, [backgroundRefreshEnabled, suggestionsController, triggerGpsRefresh]);

  // Jeśli arkusz otwarto podczas ładowania podpowiedzi, uzupełniamy go tylko, gdy użytkownik jeszcze niczego nie wybrał
  useEffect(() => {
    if (!isSheetOpen || suggestionsState.suggestion === null) {
      return;
    }
    setDraft((prev) =>
      applyLateSuggestionToDraft(
        prev,
        suggestionsState.suggestion,
        latestLocationInputRef.current.coords,
      ),
    );
  }, [isSheetOpen, suggestionsState.suggestion]);

  const openSheet = useCallback(() => {
    // Synchroniczna blokada ponownego otwarcia „Zgłoś” w trakcie trwającego wysyłania
    if (submitController.isSubmittingSync()) {
      return;
    }
    submitController.clearSheetError();
    const current = latestLocationInputRef.current;
    const fresh = suggestionsController.getFreshSuggestion(current);
    setDraft(createDraftFromSuggestion(fresh, current.coords));
    setIsLinePickerOpen(false);
    setIsSheetOpen(true);

    // Przy otwarciu arkusza ponawiamy GPS (także po błędzie/braku usług lub przyznaniu zgody w ustawieniach)
    const triggeredGps = triggerGpsRefresh('open_sheet');
    if (!triggeredGps && fresh === null && current.coords !== null) {
      void suggestionsController.syncLocation(current, { force: true });
    }
  }, [submitController, suggestionsController, triggerGpsRefresh]);

  const closeSheet = useCallback(() => {
    if (submitController.isSubmittingSync()) {
      return;
    }
    setIsLinePickerOpen(false);
    setIsSheetOpen(false);
    submitController.clearSheetError();
  }, [submitController]);

  const handleOpenStopPicker = useCallback(() => {
    setIsLinePickerOpen(false);
    setDraft((prev) => setStopPickerOpen(prev, true));
  }, []);

  const handleCloseStopPicker = useCallback(() => {
    setDraft((prev) => setStopPickerOpen(prev, false));
  }, []);

  const handleStopSearchInteract = useCallback(() => {
    setDraft((prev) => markStopSearchInteracted(prev));
  }, []);

  const handleSelectStop = useCallback(
    (stop: StopGroup) => {
      submitController.clearSheetError();
      setDraft((prev) => selectStopManually(prev, stop));
    },
    [submitController],
  );

  const handleSelectLine = useCallback(
    (line: string | null) => {
      submitController.clearSheetError();
      setDraft((prev) => selectLineManually(prev, line));
    },
    [submitController],
  );

  const handleSelectCategory = useCallback(
    (category: CategoryId) => {
      if (!draft.selectedStop) {
        return;
      }
      void submitController.submit({
        category,
        stopGroupId: draft.selectedStop.id,
        stopName: draft.selectedStop.name,
        line: draft.selectedLine,
        isManualStop: draft.isManualStop,
        initiatedCoords: draft.suggestionSourceCoords,
      });
    },
    [draft, submitController],
  );

  const handleUndo = useCallback(() => {
    void submitController.undoCurrent();
  }, [submitController]);

  const handleDismissBanner = useCallback(() => {
    submitController.dismissBanner();
  }, [submitController]);

  const isLoadingSuggestion =
    suggestionsState.isLoading || (location.status === 'loading' && draft.selectedStop === null);

  return {
    isSheetOpen,
    isLinePickerOpen,
    setIsLinePickerOpen,
    draft,
    linesMap,
    locationStatus: location.status,
    isLoadingSuggestion,
    suggestionError: suggestionsState.error,
    isSubmitting: submitState.isSubmitting,
    submittingCategory: submitState.submittingCategory,
    sheetError: submitState.sheetError,
    banner: submitState.banner,
    openSheet,
    closeSheet,
    handleOpenStopPicker,
    handleCloseStopPicker,
    handleStopSearchInteract,
    handleSelectStop,
    handleSelectLine,
    handleSelectCategory,
    handleUndo,
    handleDismissBanner,
  };
}
