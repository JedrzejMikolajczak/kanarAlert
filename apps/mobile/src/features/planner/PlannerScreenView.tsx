import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey, type PlanBody, type StopGroup } from '@kanaralert/shared';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { appClock, useApi, useAppConfig, useLocation } from '../../api';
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
import {
  DepartureTimePicker,
  type CustomTimeValue,
  type DepartureTimeMode,
} from './DepartureTimePicker';
import { JourneyCard } from './JourneyCard';
import { setPlannedJourneys } from './journeyStore';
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
import { isJourneyDeparted, resolveCustomDeparture } from './plannerTime';
import { StopAutocompleteField } from './StopAutocompleteField';
import { useScopedStickyQueryState } from './useScopedStickyQueryState';

type SubmittedPlanSearch = {
  id: number;
  body: PlanBody;
};

export function PlannerScreenView() {
  const router = useRouter();
  const { client } = useApi();
  const { config } = useAppConfig();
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

  const [validationError, setValidationError] = useState<{
    field: 'from' | 'to' | 'general';
    message: string;
  } | null>(null);

  const searchSeqRef = useRef(0);
  const submittingSearchRef = useRef(false);
  const [submittedSearch, setSubmittedSearch] = useState<SubmittedPlanSearch | null>(null);

  const searchCoordinator = useMemo(
    () => createPlannerSearchCoordinator((resolving) => setIsResolvingLocation(resolving)),
    [],
  );

  // Odświeżaj etykietę „Teraz HH:MM” i stan „Odjechało” według appClock (bez ponawiania zapytania).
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

  // Przy powrocie na zakładkę odświeżamy sam zegar UI; przy wyjściu z ekranu anulujemy czekanie na GPS.
  useFocusEffect(
    useCallback(() => {
      setClockTickMs(appClock.nowMs());
      return () => {
        searchCoordinator.cancel();
      };
    }, [searchCoordinator]),
  );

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

  useEffect(() => {
    if (stickyPlan.data?.journeys) {
      setPlannedJourneys(stickyPlan.data.journeys);
    }
  }, [stickyPlan.data]);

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

  const executeSearch = async (modeOverride?: DepartureTimeMode) => {
    if (planQuery.isFetching || searchCoordinator.isResolving() || submittingSearchRef.current) {
      return;
    }
    Keyboard.dismiss();

    const effectiveTimeMode = modeOverride ?? timeMode;
    if (modeOverride === 'now' && timeMode !== 'now') {
      setTimeMode('now');
    }

    const preValidation = validatePlanPlacesBeforeLocation({
      from,
      fromQuery,
      to,
      toQuery,
    });
    if (!preValidation.ok) {
      setValidationError({ field: preValidation.field, message: preValidation.message });
      return;
    }

    const initiatedNowMs = appClock.nowMs();
    setClockTickMs(initiatedNowMs);

    const departAtIso =
      effectiveTimeMode === 'custom' && customTime
        ? resolveCustomDeparture(initiatedNowMs, customTime.hour, customTime.minute).iso
        : undefined;

    let resolvedCoords = location.coords;
    let resolvedStatus = location.status;

    if (usesMyLocation(from, to)) {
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
      from,
      fromQuery,
      to,
      toQuery,
      locationCoords: resolvedCoords,
      locationStatus: resolvedStatus,
      departAtIso,
    });

    if (!built.ok) {
      setValidationError({ field: built.field, message: built.message });
      return;
    }

    setValidationError(null);
    setClockTickMs(appClock.nowMs());
    submittingSearchRef.current = true;
    searchSeqRef.current += 1;
    setSubmittedSearch({
      id: searchSeqRef.current,
      body: built.body,
    });
  };

  const handleOpenJourney = (journey: Journey) => {
    if (stickyPlan.data?.journeys) {
      setPlannedJourneys(stickyPlan.data.journeys);
    }
    router.push({
      pathname: '/journey/[id]',
      params: { id: journey.id },
    });
  };

  const hasError = stickyPlan.error != null;
  const resultState = classifyPlannerResult({
    hasSearched: submittedSearch !== null,
    isLoading: stickyPlan.isInitialLoading || (planQuery.isFetching && !hasError),
    isError: hasError,
    error: stickyPlan.error,
    journeys: stickyPlan.data?.journeys,
  });

  const isSearchBusy = isResolvingLocation || planQuery.isFetching;
  const searchButtonText = isResolvingLocation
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
      journeys: stickyPlan.data?.journeys,
      nowMs: clockTickMs,
    });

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

              {resultState === 'results' && stickyPlan.data ? (
                <View style={styles.journeysList}>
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
                  {stickyPlan.data.journeys.map((journey) => (
                    <JourneyCard
                      key={journey.id}
                      journey={journey}
                      departed={isJourneyDeparted(journey, clockTickMs)}
                      onPress={handleOpenJourney}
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
});
