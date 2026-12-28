import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { CategoryId, LatLon, StopGroup } from '@kanaralert/shared';
import { appClock, useApi, useAppConfig, useLocation } from '../../api';
import { useAuth } from '../auth';
import { useLinesMap } from '../departures/useLinesMap';
import {
  OPEN_SHEET_FRESHNESS_CHECK_INTERVAL_MS,
  SUGGESTION_REFRESH_INTERVAL_MS,
} from './constants';
import { applyCreatedIncidentToCache, applyDeletedIncidentToCache } from './reportCache';
import { decideGpsRefresh, type GpsRefreshTrigger } from './reportLocationRefresh';
import {
  createReportSheetController,
  type ReportSheetController,
  type ReportSheetSnapshot,
} from './reportSheetFreshness';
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

  const locationCommitWaitersRef = useRef<Array<() => void>>([]);
  useEffect(() => {
    if (currentLocationInput.status !== 'loading' && locationCommitWaitersRef.current.length > 0) {
      const waiters = locationCommitWaitersRef.current.splice(0);
      for (const resolve of waiters) {
        resolve();
      }
    }
  }, [currentLocationInput]);

  useEffect(() => {
    return () => {
      const waiters = locationCommitWaitersRef.current.splice(0);
      for (const resolve of waiters) {
        resolve();
      }
    };
  }, []);

  const refreshLocationAndWaitForCommit = useCallback(async () => {
    await refreshLocationRef.current();
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const idx = locationCommitWaitersRef.current.indexOf(done);
        if (idx !== -1) {
          locationCommitWaitersRef.current.splice(idx, 1);
        }
        resolve();
      }, 150);
      locationCommitWaitersRef.current.push(done);
    });
  }, []);

  const requireAuthRef = useRef(requireAuth);
  requireAuthRef.current = requireAuth;

  const dismissPendingActionErrorRef = useRef(dismissPendingActionError);
  dismissPendingActionErrorRef.current = dismissPendingActionError;

  const clientRef = useRef(client);
  clientRef.current = client;

  const hasDemoLocationRef = useRef(hasDemoLocation);
  hasDemoLocationRef.current = hasDemoLocation;

  const checkPermissionAndRefresh = useCallback(() => {
    void Location.getForegroundPermissionsAsync()
      .then((perm) => {
        if (perm.status === Location.PermissionStatus.GRANTED) {
          void refreshLocationRef.current();
        }
      })
      .catch(() => {
        // Ignorujemy błąd odczytu uprawnień; użytkownik nadal może wybrać przystanek ręcznie
      });
  }, []);

  const triggerGpsRefresh = useCallback(
    (trigger: GpsRefreshTrigger): boolean => {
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
      checkPermissionAndRefresh();
      return true;
    },
    [checkPermissionAndRefresh],
  );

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

  const sheetControllerRef = useRef<ReportSheetController | null>(null);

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
          sheetControllerRef.current?.closeSheet({ force: true });
        },
        onAnnounce: (message) => {
          AccessibilityInfo.announceForAccessibility(message);
        },
      }),
    [queryClient],
  );

  const sheetController = useMemo(
    () =>
      createReportSheetController({
        suggestionsController,
        submitController,
        nowMs: () => appClock.nowMs(),
        getLocation: () => latestLocationInputRef.current,
        hasDemoLocation: () => hasDemoLocationRef.current,
        refreshLocation: refreshLocationAndWaitForCommit,
        checkPermissionAndRefresh,
        onAnnounce: (message) => {
          AccessibilityInfo.announceForAccessibility(message);
        },
      }),
    [
      suggestionsController,
      submitController,
      checkPermissionAndRefresh,
      refreshLocationAndWaitForCommit,
    ],
  );
  sheetControllerRef.current = sheetController;

  const [sheetState, setSheetState] = useState<ReportSheetSnapshot>(() =>
    sheetController.getState(),
  );

  const [submitState, setSubmitState] = useState<ReportSubmitSnapshot>(() =>
    submitController.getState(),
  );

  useEffect(() => {
    const unsubscribe = suggestionsController.subscribe((next) => {
      setSuggestionsState(next);
      sheetController.handleSuggestionSnapshot(next);
    });
    return () => {
      unsubscribe();
      suggestionsController.dispose();
    };
  }, [suggestionsController, sheetController]);

  useEffect(() => {
    const unsubscribe = sheetController.subscribe(setSheetState);
    return () => {
      unsubscribe();
      sheetController.dispose();
    };
  }, [sheetController]);

  useEffect(() => {
    const unsubscribe = submitController.subscribe(setSubmitState);
    return () => {
      unsubscribe();
      submitController.dispose();
    };
  }, [submitController]);

  const {
    isSheetOpen,
    isLinePickerOpen,
    draft,
    isRefreshingDraft,
    isDraftStale,
    draftRefreshError,
  } = sheetState;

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

    if (resumedFromBackground && isSheetOpen) {
      void sheetController.checkOpenSheetFreshness({
        gpsTrigger: 'resume_from_background',
        allowFetch: true,
      });
      return;
    }

    if (!backgroundRefreshEnabled) {
      return;
    }
    if (resumedFromBackground) {
      triggerGpsRefresh('resume_from_background');
    } else if (focusedTab) {
      triggerGpsRefresh('tab_focus');
    }
  }, [
    isAppActive,
    isReportTabVisible,
    isSheetOpen,
    backgroundRefreshEnabled,
    triggerGpsRefresh,
    sheetController,
  ]);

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
    if (isSheetOpen && isAppActive) {
      void sheetController.checkOpenSheetFreshness({
        gpsTrigger: 'interval',
        allowFetch: true,
      });
    }
  }, [
    currentLocationInput,
    allowSuggestionFetch,
    isSheetOpen,
    isAppActive,
    suggestionsController,
    sheetController,
  ]);

  // Okresowe odświeżanie w tle (co 60 s) wyłącznie na widocznym ekranie i aktywnej aplikacji przy zamkniętym arkuszu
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

  // Okresowe sprawdzanie świeżości otwartego arkusza „Zgłoś” (wiek podpowiedzi, wiek GPS, cofnięcie zegara)
  useEffect(() => {
    if (!isSheetOpen || !isAppActive) {
      return;
    }

    const timer = setInterval(() => {
      void sheetController.checkOpenSheetFreshness({
        gpsTrigger: 'interval',
        allowFetch: true,
      });
    }, OPEN_SHEET_FRESHNESS_CHECK_INTERVAL_MS);

    return () => {
      clearInterval(timer);
    };
  }, [isSheetOpen, isAppActive, sheetController]);

  const openSheet = useCallback(() => {
    sheetController.openSheet();
  }, [sheetController]);

  const closeSheet = useCallback(() => {
    sheetController.closeSheet();
  }, [sheetController]);

  const setIsLinePickerOpen = useCallback(
    (open: boolean) => {
      sheetController.setLinePickerOpen(open);
    },
    [sheetController],
  );

  const handleOpenStopPicker = useCallback(() => {
    sheetController.openStopPicker();
  }, [sheetController]);

  const handleCloseStopPicker = useCallback(() => {
    sheetController.closeStopPicker();
  }, [sheetController]);

  const handleStopSearchInteract = useCallback(() => {
    sheetController.markStopSearchInteracted();
  }, [sheetController]);

  const handleSelectStop = useCallback(
    (stop: StopGroup) => {
      sheetController.selectStop(stop);
    },
    [sheetController],
  );

  const handleSelectLine = useCallback(
    (line: string | null) => {
      sheetController.selectLine(line);
    },
    [sheetController],
  );

  const handleSelectCategory = useCallback(
    (category: CategoryId) => {
      void sheetController.handleCategoryTap(category);
    },
    [sheetController],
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
    isRefreshingDraft,
    isDraftStale,
    draftRefreshError,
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
