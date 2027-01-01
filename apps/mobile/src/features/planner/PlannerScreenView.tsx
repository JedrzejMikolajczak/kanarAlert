import { Ionicons } from '@expo/vector-icons';
import {
  MOBILE_TEXTS,
  type Journey,
  type PlaceInput,
  type PlanBody,
  type PlanRefreshResponse,
  type StopGroup,
} from '@kanaralert/shared';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { appClock, isServerUnreachableError, useApi, useAppConfig, useLocation } from '../../api';
import { EmptyState, ErrorState, LoadingState, ScreenContainer } from '../../components';
import {
  colors,
  MIN_TOUCH_TARGET,
  radii,
  REPORT_FAB_CLEARANCE,
  SCREEN_PADDING,
  spacing,
  typography,
} from '../../theme';
import { getActiveJourney, updateActiveJourney } from '../journey';
import {
  DepartureTimePicker,
  type CustomTimeValue,
  type DepartureTimeMode,
} from './DepartureTimePicker';
import { JourneyCard } from './JourneyCard';
import {
  mergeJourneysListWithRefresh,
  pickBestStopMatch,
  resolveJourneyReplanForCard,
  resolveRepeatSearchTime,
} from './journeyRefresh';
import {
  applyRefreshedPlannedJourneys,
  consumePendingPlannerReplan,
  getLastPlannerSearchContext,
  getPlannedJourneysSnapshot,
  setLastPlannerSearchContext,
  setPlannedJourneys,
  subscribePendingPlannerReplan,
  subscribePlannedJourneys,
  type PendingPlannerReplan,
} from './journeyStore';
import { createPlannerSearchCoordinator } from './plannerLocation';
import { PLAN_QUERY_OPTIONS } from './plannerQueryState';
import {
  buildPlanRequest,
  classifyPlannerResult,
  getPlaceDisplayText,
  getSamePlaceValidationError,
  shouldShowSearchFromNowPrompt,
  swapPlannerPlaces,
  usesMyLocation,
  validatePlanPlacesBeforeLocation,
  type PlaceSelection,
} from './plannerState';
import {
  formatWarsawTimeHHMM,
  getWarsawParts,
  isJourneyDeparted,
  parseIsoToMs,
  resolveCustomDeparture,
} from './plannerTime';
import { StopAutocompleteField } from './StopAutocompleteField';
import { useJourneysRefresh } from './useJourneysRefresh';
import { useScopedStickyQueryState } from './useScopedStickyQueryState';

type SubmittedPlanSearch = {
  id: number;
  body: PlanBody;
};

export function PlannerScreenView() {
  const router = useRouter();
  const { client } = useApi();
  const { config } = useAppConfig();
  const demoMode = config?.demoMode ?? true;
  const location = useLocation();

  const [from, setFrom] = useState<PlaceSelection>({ kind: 'my_location' });
  const [fromQuery, setFromQuery] = useState<string>(MOBILE_TEXTS.planner.myLocationLabel);
  const [to, setTo] = useState<PlaceSelection>(null);
  const [toQuery, setToQuery] = useState<string>('');
  const userEditedFromRef = useRef(false);

  const [timeMode, setTimeMode] = useState<DepartureTimeMode>('now');
  const [customTime, setCustomTime] = useState<CustomTimeValue | null>(null);
  const [clockTickMs, setClockTickMs] = useState<number>(() => appClock.nowMs());
  const [isResolvingLocation, setIsResolvingLocation] = useState(false);
  const [isResolvingReplan, setIsResolvingReplan] = useState(false);

  const [validationError, setValidationError] = useState<{
    field: 'from' | 'to' | 'general';
    message: string;
  } | null>(null);

  const searchSeqRef = useRef(0);
  const submittingSearchRef = useRef(false);
  const lastSyncedSearchIdRef = useRef<number>(0);
  const [submittedSearch, setSubmittedSearch] = useState<SubmittedPlanSearch | null>(null);

  const plannedSnapshot = useSyncExternalStore(
    subscribePlannedJourneys,
    getPlannedJourneysSnapshot,
    getPlannedJourneysSnapshot,
  );

  const searchCoordinator = useMemo(
    () => createPlannerSearchCoordinator((resolving) => setIsResolvingLocation(resolving)),
    [],
  );

  // Odświeżaj etykietę „Teraz HH:MM” i stan „Odjechało” według appClock (bez ponawiania zapytania /plan).
  useEffect(() => {
    setClockTickMs(appClock.nowMs());
    const interval = setInterval(() => {
      setClockTickMs(appClock.nowMs());
    }, 10_000);
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setClockTickMs(appClock.nowMs());
      }
    });
    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [config?.serverTime]);

  useEffect(() => {
    return () => {
      searchCoordinator.cancel();
    };
  }, [searchCoordinator]);

  // Jeśli użytkownik nie edytował „Skąd” i nie mamy żadnej dostępnej pozycji,
  // wyczyść pole, aby od razu można było wpisać przystanek bez blokowania.
  useEffect(() => {
    if (userEditedFromRef.current) {
      return;
    }
    if (
      location.status === 'denied' ||
      location.status === 'unavailable' ||
      (location.status === 'error' && location.coords === null)
    ) {
      setFrom(null);
      setFromQuery('');
    } else if (location.coords !== null && from === null) {
      setFrom({ kind: 'my_location' });
      setFromQuery(MOBILE_TEXTS.planner.myLocationLabel);
    }
  }, [location.status, location.coords, from]);

  // Uwaga (prywatność): queryKey zawiera wyłącznie licznik `id`, nigdy współrzędnych GPS.
  const planQuery = useQuery({
    queryKey: ['planner', 'plan', submittedSearch?.id ?? 0],
    enabled: submittedSearch !== null,
    queryFn: async () => {
      if (!submittedSearch) {
        return { journeys: [] };
      }
      return client.planJourney(submittedSearch.body);
    },
    ...PLAN_QUERY_OPTIONS,
  });

  const stickyPlan = useScopedStickyQueryState(submittedSearch?.id ?? 0, planQuery);

  useEffect(() => {
    submittingSearchRef.current = false;
  }, [submittedSearch?.id]);

  // Synchronizacja świeżych wyników `/v1/plan` do pamięci planera (raz na każde wyszukiwanie).
  useEffect(() => {
    if (
      submittedSearch !== null &&
      stickyPlan.data?.journeys &&
      lastSyncedSearchIdRef.current !== submittedSearch.id
    ) {
      lastSyncedSearchIdRef.current = submittedSearch.id;
      setPlannedJourneys(stickyPlan.data.journeys, appClock.nowMs());
    }
  }, [submittedSearch, stickyPlan.data]);

  const handleFromQueryChange = (text: string) => {
    searchCoordinator.cancel();
    userEditedFromRef.current = true;
    setFrom(null);
    setFromQuery(text);
    setValidationError(null);
  };

  const handleToQueryChange = (text: string) => {
    searchCoordinator.cancel();
    setTo(null);
    setToQuery(text);
    setValidationError(null);
  };

  const handleSelectFromStop = (stop: StopGroup) => {
    searchCoordinator.cancel();
    userEditedFromRef.current = true;
    setFrom({ kind: 'stop', stop });
    setFromQuery(stop.name);
    setValidationError(null);
  };

  const handleSelectToStop = (stop: StopGroup) => {
    searchCoordinator.cancel();
    setTo({ kind: 'stop', stop });
    setToQuery(stop.name);
    setValidationError(null);
  };

  const handleSelectFromMyLocation = () => {
    searchCoordinator.cancel();
    userEditedFromRef.current = true;
    setFrom({ kind: 'my_location' });
    setFromQuery(MOBILE_TEXTS.planner.myLocationLabel);
    setValidationError(null);
  };

  const handleSelectToMyLocation = () => {
    searchCoordinator.cancel();
    setTo({ kind: 'my_location' });
    setToQuery(MOBILE_TEXTS.planner.myLocationLabel);
    setValidationError(null);
  };

  const handleClearFrom = () => {
    searchCoordinator.cancel();
    userEditedFromRef.current = true;
    setFrom(null);
    setFromQuery('');
    setValidationError(null);
  };

  const handleClearTo = () => {
    searchCoordinator.cancel();
    setTo(null);
    setToQuery('');
    setValidationError(null);
  };

  const handleSwap = () => {
    searchCoordinator.cancel();
    userEditedFromRef.current = true;
    const swapped = swapPlannerPlaces({ from, fromQuery, to, toQuery });
    setFrom(swapped.from);
    setFromQuery(swapped.from ? getPlaceDisplayText(swapped.from) : swapped.fromQuery);
    setTo(swapped.to);
    setToQuery(swapped.to ? getPlaceDisplayText(swapped.to) : swapped.toQuery);
    setValidationError(null);
  };

  const submitPlanBody = useCallback(
    (
      body: PlanBody,
      context: {
        from: PlaceSelection;
        fromQuery: string;
        to: PlaceSelection;
        toQuery: string;
        timeMode: DepartureTimeMode;
        customTime: CustomTimeValue | null;
      },
    ) => {
      setValidationError(null);
      setClockTickMs(appClock.nowMs());
      setLastPlannerSearchContext({
        ...context,
        departAtIso: body.departAt,
      });
      submittingSearchRef.current = true;
      searchSeqRef.current += 1;
      setSubmittedSearch({
        id: searchSeqRef.current,
        body,
      });
    },
    [],
  );

  const executeSearch = useCallback(
    async (
      modeOverride?: DepartureTimeMode,
      placesOverride?: {
        from: PlaceSelection;
        fromQuery: string;
        to: PlaceSelection;
        toQuery: string;
        customTime?: CustomTimeValue | null;
      },
    ) => {
      if (planQuery.isFetching || searchCoordinator.isResolving() || submittingSearchRef.current) {
        return;
      }
      Keyboard.dismiss();

      const targetFrom = placesOverride ? placesOverride.from : from;
      const targetFromQuery = placesOverride ? placesOverride.fromQuery : fromQuery;
      const targetTo = placesOverride ? placesOverride.to : to;
      const targetToQuery = placesOverride ? placesOverride.toQuery : toQuery;
      const targetCustomTime =
        placesOverride && placesOverride.customTime !== undefined
          ? placesOverride.customTime
          : customTime;

      const effectiveTimeMode = modeOverride ?? timeMode;
      if (modeOverride === 'now' && timeMode !== 'now') {
        setTimeMode('now');
      }

      const preValidation = validatePlanPlacesBeforeLocation({
        from: targetFrom,
        fromQuery: targetFromQuery,
        to: targetTo,
        toQuery: targetToQuery,
      });
      if (!preValidation.ok) {
        setValidationError({ field: preValidation.field, message: preValidation.message });
        return;
      }

      const initiatedNowMs = appClock.nowMs();
      setClockTickMs(initiatedNowMs);

      const departAtIso =
        effectiveTimeMode === 'custom' && targetCustomTime
          ? resolveCustomDeparture(initiatedNowMs, targetCustomTime.hour, targetCustomTime.minute)
              .iso
          : undefined;

      let resolvedCoords = location.coords;
      let resolvedStatus = location.status;

      if (usesMyLocation(targetFrom, targetTo)) {
        const coordinated = await searchCoordinator.resolveLocationForSearch({
          location,
          refreshLocation: location.refresh,
          nowMs: () => appClock.nowMs(),
        });

        if (coordinated.outcome === 'ignored_busy' || coordinated.outcome === 'cancelled') {
          return;
        }

        if (coordinated.result.ok) {
          resolvedCoords = coordinated.result.coords;
          resolvedStatus = 'granted';
        } else {
          resolvedCoords = null;
          resolvedStatus = coordinated.result.status;
        }
      }

      const built = buildPlanRequest({
        from: targetFrom,
        fromQuery: targetFromQuery,
        to: targetTo,
        toQuery: targetToQuery,
        locationCoords: resolvedCoords,
        locationStatus: resolvedStatus,
        departAtIso,
      });

      if (!built.ok) {
        setValidationError({ field: built.field, message: built.message });
        return;
      }

      submitPlanBody(built.body, {
        from: targetFrom,
        fromQuery: targetFromQuery,
        to: targetTo,
        toQuery: targetToQuery,
        timeMode: effectiveTimeMode,
        customTime: targetCustomTime,
      });
    },
    [
      planQuery.isFetching,
      searchCoordinator,
      from,
      fromQuery,
      to,
      toQuery,
      customTime,
      timeMode,
      location,
      submitPlanBody,
    ],
  );

  const runPendingReplan = useCallback(
    async (replan: PendingPlannerReplan) => {
      if (replan.kind === 'repeat_original') {
        const nowMs = appClock.nowMs();
        const saved = replan.searchContext ?? getLastPlannerSearchContext();
        if (saved) {
          const resolvedTime = resolveRepeatSearchTime({
            timeMode: saved.timeMode,
            customTime: saved.customTime,
            departAtIso: saved.departAtIso,
            nowMs,
          });
          userEditedFromRef.current = true;
          setFrom(saved.from);
          setFromQuery(saved.fromQuery);
          setTo(saved.to);
          setToQuery(saved.toQuery);
          setTimeMode(resolvedTime.timeMode);
          setCustomTime(resolvedTime.customTime);
          await executeSearch(resolvedTime.timeMode, {
            from: saved.from,
            fromQuery: saved.fromQuery,
            to: saved.to,
            toQuery: saved.toQuery,
            customTime: resolvedTime.customTime,
          });
        } else {
          const resolvedTime = resolveRepeatSearchTime({
            timeMode,
            customTime,
            nowMs,
          });
          setTimeMode(resolvedTime.timeMode);
          await executeSearch(resolvedTime.timeMode);
        }
        return;
      }

      setIsResolvingReplan(true);
      setValidationError(null);
      try {
        let resolvedFromStop: StopGroup | null = null;
        try {
          const fromRes = await client.getStops({ q: replan.fromStopName, limit: 10 });
          resolvedFromStop = pickBestStopMatch(
            fromRes.stops,
            replan.fromStopName,
            replan.fromCoord,
          );
        } catch {
          resolvedFromStop = null;
        }

        let nextToSelection: PlaceSelection = replan.toPlace;
        let nextToQuery = nextToSelection
          ? getPlaceDisplayText(nextToSelection)
          : replan.toStopName;
        let toInput: PlaceInput | null = null;

        if (nextToSelection?.kind === 'stop') {
          toInput = { type: 'stop', stopGroupId: nextToSelection.stop.id };
        } else if (nextToSelection?.kind === 'my_location' && location.coords) {
          toInput = {
            type: 'point',
            lat: location.coords.lat,
            lon: location.coords.lon,
            label: MOBILE_TEXTS.planner.myLocationLabel,
          };
        } else {
          try {
            const toRes = await client.getStops({ q: replan.toStopName, limit: 10 });
            const matchedTo = pickBestStopMatch(toRes.stops, replan.toStopName, replan.toCoord);
            if (matchedTo) {
              nextToSelection = { kind: 'stop', stop: matchedTo };
              nextToQuery = matchedTo.name;
              toInput = { type: 'stop', stopGroupId: matchedTo.id };
            }
          } catch {
            // Spadek do współrzędnych punktu docelowego, jeśli dostępne.
          }
          if (!toInput && replan.toCoord) {
            toInput = {
              type: 'point',
              lat: replan.toCoord.lat,
              lon: replan.toCoord.lon,
              label: replan.toStopName,
            };
          }
        }

        const nextFromSelection: PlaceSelection = resolvedFromStop
          ? { kind: 'stop', stop: resolvedFromStop }
          : null;
        const nextFromQuery = resolvedFromStop ? resolvedFromStop.name : replan.fromStopName;

        const nextDepartMs = replan.departAtIso ? parseIsoToMs(replan.departAtIso) : null;
        const nextCustomTime: CustomTimeValue | null =
          nextDepartMs !== null
            ? (() => {
                const parts = getWarsawParts(nextDepartMs);
                return { hour: parts.hour, minute: parts.minute };
              })()
            : null;
        const nextTimeMode: DepartureTimeMode = nextCustomTime !== null ? 'custom' : 'now';

        userEditedFromRef.current = true;
        setFrom(nextFromSelection);
        setFromQuery(nextFromQuery);
        setTo(nextToSelection);
        setToQuery(nextToQuery);
        setTimeMode(nextTimeMode);
        if (nextCustomTime !== null) {
          setCustomTime(nextCustomTime);
        }

        const fromInput: PlaceInput | null = resolvedFromStop
          ? { type: 'stop', stopGroupId: resolvedFromStop.id }
          : replan.fromCoord
            ? {
                type: 'point',
                lat: replan.fromCoord.lat,
                lon: replan.fromCoord.lon,
                label: replan.fromStopName,
              }
            : null;

        if (!fromInput || !toInput) {
          setValidationError({
            field: 'general',
            message: MOBILE_TEXTS.planner.states.errorTitle,
          });
          return;
        }

        submitPlanBody(
          {
            from: fromInput,
            to: toInput,
            ...(replan.departAtIso ? { departAt: replan.departAtIso } : {}),
          },
          {
            from: nextFromSelection,
            fromQuery: nextFromQuery,
            to: nextToSelection,
            toQuery: nextToQuery,
            timeMode: nextTimeMode,
            customTime: nextCustomTime,
          },
        );
      } finally {
        setIsResolvingReplan(false);
      }
    },
    [client, customTime, executeSearch, location.coords, submitPlanBody, timeMode],
  );

  const runPendingReplanRef = useRef(runPendingReplan);
  runPendingReplanRef.current = runPendingReplan;

  // Przy powrocie na zakładkę odświeżamy zegar UI oraz obsługujemy ewentualne „Szukaj od nowa” ze szczegółów / Mapy.
  useFocusEffect(
    useCallback(() => {
      setClockTickMs(appClock.nowMs());
      const pending = consumePendingPlannerReplan();
      if (pending) {
        void runPendingReplanRef.current(pending);
      }
      return () => {
        searchCoordinator.cancel();
      };
    }, [searchCoordinator]),
  );

  useEffect(() => {
    return subscribePendingPlannerReplan(() => {
      const pending = consumePendingPlannerReplan();
      if (pending) {
        void runPendingReplanRef.current(pending);
      }
    });
  }, []);

  const hasError = stickyPlan.error != null;
  const resultState = classifyPlannerResult({
    hasSearched: submittedSearch !== null,
    isLoading:
      isResolvingReplan || stickyPlan.isInitialLoading || (planQuery.isFetching && !hasError),
    isError: hasError,
    error: stickyPlan.error,
    journeys: stickyPlan.data?.journeys,
  });

  const displayedJourneys = useMemo<readonly Journey[]>(() => {
    if (resultState !== 'results' || !stickyPlan.data?.journeys) {
      return [];
    }
    if (
      submittedSearch !== null &&
      lastSyncedSearchIdRef.current === submittedSearch.id &&
      plannedSnapshot.journeys.length > 0
    ) {
      return plannedSnapshot.journeys;
    }
    return stickyPlan.data.journeys;
  }, [resultState, stickyPlan.data?.journeys, submittedSearch, plannedSnapshot.journeys]);

  const handleListRefreshed = useCallback((response: PlanRefreshResponse, nowMs: number) => {
    const current = getPlannedJourneysSnapshot();
    const merged = mergeJourneysListWithRefresh(
      current.journeys,
      response,
      nowMs,
      current.metaById,
    );
    // Spóźniona odpowiedź, która nie pasuje do żadnego połączenia na bieżącej liście,
    // nie może nadpisywać `lastUpdatedAtMs` nowej listy.
    if (merged.matchedCount === 0) {
      return;
    }
    applyRefreshedPlannedJourneys(merged.journeys, merged.metaById, nowMs);

    // Jeśli aktywna podróż znajduje się na tej liście, zsynchronizuj ją bez osobnego żądania.
    const active = getActiveJourney();
    if (active) {
      const matched = merged.journeys.find((item) => item.id === active.journey.id);
      if (matched) {
        updateActiveJourney(matched, merged.metaById.get(matched.id));
      }
    }
    setClockTickMs(nowMs);
  }, []);

  const { refreshError, retryRefresh } = useJourneysRefresh({
    journeys: displayedJourneys,
    lastUpdatedAtMs: plannedSnapshot.lastUpdatedAtMs,
    onRefreshed: handleListRefreshed,
    enabled: resultState === 'results' && !planQuery.isFetching && !isResolvingReplan,
    scopeKey: submittedSearch?.id ?? 0,
  });

  const handleOpenJourney = (journey: Journey) => {
    if (displayedJourneys.length > 0 && lastSyncedSearchIdRef.current !== submittedSearch?.id) {
      setPlannedJourneys(displayedJourneys, appClock.nowMs());
    }
    router.push({
      pathname: '/journey/[id]',
      params: { id: journey.id },
    });
  };

  const handleReplanJourney = useCallback(
    (journey: Journey) => {
      const meta = plannedSnapshot.metaById.get(journey.id);
      if (!meta?.disruption) {
        return;
      }
      const replan = resolveJourneyReplanForCard({
        journey,
        disruption: meta.disruption,
        activeJourney: getActiveJourney(),
        nowMs: appClock.nowMs(),
      });
      void runPendingReplanRef.current(replan);
    },
    [plannedSnapshot.metaById],
  );

  const isSearchBusy = isResolvingLocation || isResolvingReplan || planQuery.isFetching;
  const searchButtonText = isResolvingReplan
    ? MOBILE_TEXTS.planner.live.replanLoading
    : isResolvingLocation
      ? MOBILE_TEXTS.planner.resolvingLocationButton
      : planQuery.isFetching
        ? MOBILE_TEXTS.planner.searchingButton
        : MOBILE_TEXTS.planner.searchButton;

  const samePlaceError = getSamePlaceValidationError(from, to);
  const fromError = validationError?.field === 'from' ? validationError.message : null;
  const toError =
    (validationError?.field === 'to' ? validationError.message : null) ?? samePlaceError;

  const hasLocation = location.coords !== null;
  const locationHint =
    location.status === 'denied'
      ? MOBILE_TEXTS.location.statusDenied
      : location.status === 'unavailable'
        ? MOBILE_TEXTS.location.statusUnavailable
        : location.status === 'error' && location.coords === null
          ? MOBILE_TEXTS.location.statusError
          : null;

  const showSearchFromNowPrompt =
    resultState === 'results' &&
    submittedSearch !== null &&
    shouldShowSearchFromNowPrompt({
      journeys: displayedJourneys,
      nowMs: clockTickMs,
    });

  const listStaleTimeHHMM =
    plannedSnapshot.lastUpdatedAtMs !== null
      ? formatWarsawTimeHHMM(plannedSnapshot.lastUpdatedAtMs)
      : null;

  return (
    <ScreenContainer>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.formSection}>
            <Text accessibilityRole="header" style={styles.title}>
              {MOBILE_TEXTS.planner.screenTitle}
            </Text>

            {locationHint ? <Text style={styles.locationHintText}>{locationHint}</Text> : null}

            <View style={[styles.pairBox, Boolean(fromError || toError) && styles.pairBoxError]}>
              <View style={styles.pairInputs}>
                <StopAutocompleteField
                  embedded
                  markerKind="origin"
                  label={MOBILE_TEXTS.planner.fromLabel}
                  placeholder={MOBILE_TEXTS.planner.fromPlaceholder}
                  selection={from}
                  query={fromQuery}
                  hasLocation={hasLocation}
                  errorMessage={fromError}
                  onChangeQuery={handleFromQueryChange}
                  onSelectStop={handleSelectFromStop}
                  onSelectMyLocation={handleSelectFromMyLocation}
                  onClear={handleClearFrom}
                />
                <View style={styles.pairDivider} />
                <StopAutocompleteField
                  embedded
                  markerKind="destination"
                  label={MOBILE_TEXTS.planner.toLabel}
                  placeholder={MOBILE_TEXTS.planner.toPlaceholder}
                  selection={to}
                  query={toQuery}
                  hasLocation={hasLocation}
                  errorMessage={toError}
                  onChangeQuery={handleToQueryChange}
                  onSelectStop={handleSelectToStop}
                  onSelectMyLocation={handleSelectToMyLocation}
                  onClear={handleClearTo}
                />
              </View>

              <View style={styles.swapColumn}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={MOBILE_TEXTS.planner.swapPlacesLabel}
                  onPress={handleSwap}
                  style={({ pressed }) => [styles.swapButton, pressed && styles.swapButtonPressed]}
                >
                  <Ionicons
                    name="swap-vertical"
                    size={20}
                    color={colors.textPrimary}
                    accessibilityElementsHidden
                  />
                </Pressable>
              </View>
            </View>

            <DepartureTimePicker
              nowMs={clockTickMs}
              mode={timeMode}
              customTime={customTime}
              onSelectNow={() => {
                searchCoordinator.cancel();
                setTimeMode('now');
              }}
              onSelectCustomTime={(time) => {
                searchCoordinator.cancel();
                setCustomTime(time);
                setTimeMode('custom');
              }}
            />

            {validationError?.field === 'general' ? (
              <Text accessibilityRole="alert" style={styles.generalError}>
                {validationError.message}
              </Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={searchButtonText}
              accessibilityState={{ busy: isSearchBusy, disabled: isSearchBusy }}
              disabled={isSearchBusy}
              onPress={() => void executeSearch()}
              style={({ pressed }) => [
                styles.searchButton,
                (pressed || isSearchBusy) && styles.searchButtonPressed,
              ]}
            >
              {isSearchBusy ? (
                <ActivityIndicator size="small" color={colors.textOnPrimary} />
              ) : null}
              <Text maxFontSizeMultiplier={1.35} style={styles.searchButtonLabel}>
                {searchButtonText}
              </Text>
            </Pressable>
          </View>

          {resultState !== 'idle' ? (
            <View style={styles.resultsSection}>
              {resultState === 'loading' ? (
                <LoadingState message={MOBILE_TEXTS.planner.states.loadingJourneys} />
              ) : null}

              {resultState === 'offline' ? (
                <ErrorState
                  title={MOBILE_TEXTS.planner.states.offlineTitle}
                  error={stickyPlan.error}
                  onRetry={() => void planQuery.refetch()}
                  isRetrying={stickyPlan.isRetrying}
                  buttonVariant="secondary"
                />
              ) : null}

              {resultState === 'error' ? (
                <ErrorState
                  title={MOBILE_TEXTS.planner.states.errorTitle}
                  error={stickyPlan.error}
                  onRetry={() => void planQuery.refetch()}
                  isRetrying={stickyPlan.isRetrying}
                  buttonVariant="secondary"
                />
              ) : null}

              {resultState === 'empty' ? (
                <EmptyState
                  title={MOBILE_TEXTS.planner.states.noJourneysTitle}
                  description={MOBILE_TEXTS.planner.states.noJourneysDescription}
                />
              ) : null}

              {resultState === 'results' && displayedJourneys.length > 0 ? (
                <View style={styles.journeysList}>
                  {refreshError && listStaleTimeHHMM ? (
                    <View style={styles.refreshStaleBar} accessibilityRole="alert">
                      <View style={styles.refreshStaleTextWrap}>
                        <Ionicons
                          name="cloud-offline-outline"
                          size={17}
                          color={colors.warning}
                          accessibilityElementsHidden
                        />
                        <Text maxFontSizeMultiplier={1.35} style={styles.refreshStaleText}>
                          {isServerUnreachableError(refreshError)
                            ? `${MOBILE_TEXTS.planner.live.offlineStalePrefix} ${listStaleTimeHHMM}`
                            : `${MOBILE_TEXTS.planner.live.refreshErrorStalePrefix} ${listStaleTimeHHMM}`}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={MOBILE_TEXTS.states.retry}
                        onPress={() => void retryRefresh()}
                        style={({ pressed }) => [
                          styles.refreshRetryButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text maxFontSizeMultiplier={1.3} style={styles.refreshRetryLabel}>
                          {MOBILE_TEXTS.states.retry}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {showSearchFromNowPrompt ? (
                    <View style={styles.staleResultsBar}>
                      <Text style={styles.staleResultsText}>
                        {MOBILE_TEXTS.planner.states.departedNotice}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={MOBILE_TEXTS.planner.states.searchFromNowButton}
                        accessibilityState={{ busy: isSearchBusy, disabled: isSearchBusy }}
                        disabled={isSearchBusy}
                        onPress={() => void executeSearch('now')}
                        style={({ pressed }) => [
                          styles.searchFromNowButton,
                          (pressed || isSearchBusy) && styles.searchFromNowButtonPressed,
                        ]}
                      >
                        <Text maxFontSizeMultiplier={1.35} style={styles.searchFromNowLabel}>
                          {MOBILE_TEXTS.planner.states.searchFromNowButton}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {displayedJourneys.map((journey) => (
                    <JourneyCard
                      key={journey.id}
                      journey={journey}
                      demoMode={demoMode}
                      liveMeta={plannedSnapshot.metaById.get(journey.id) ?? null}
                      departed={isJourneyDeparted(journey, clockTickMs)}
                      onPress={handleOpenJourney}
                      onReplan={() => handleReplanJourney(journey)}
                      replanDisabled={isSearchBusy}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: REPORT_FAB_CLEARANCE,
  },
  formSection: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.background,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  locationHintText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  pairBox: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  pairBoxError: {
    borderColor: colors.danger,
  },
  pairInputs: {
    flex: 1,
    minWidth: 0,
  },
  pairDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: spacing.md + 20 + spacing.sm,
  },
  swapColumn: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderSubtle,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingTop: MIN_TOUCH_TARGET / 2,
  },
  swapButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  generalError: {
    ...typography.caption,
    color: colors.danger,
  },
  searchButton: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  searchButtonPressed: {
    backgroundColor: colors.primaryPressed,
  },
  searchButtonLabel: {
    ...typography.bodyBold,
    color: colors.textOnPrimary,
  },
  resultsSection: {
    minHeight: 140,
  },
  journeysList: {
    backgroundColor: colors.background,
  },
  refreshStaleBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.xs,
    backgroundColor: colors.warningSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.warningBorder,
  },
  refreshStaleTextWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
    minWidth: 180,
  },
  refreshStaleText: {
    ...typography.timeCaption,
    color: colors.warning,
    fontWeight: '600',
    flex: 1,
  },
  refreshRetryButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  refreshRetryLabel: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '700',
  },
  staleResultsBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: SCREEN_PADDING,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  staleResultsText: {
    ...typography.caption,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  searchFromNowButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchFromNowButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  searchFromNowLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.78,
  },
});
