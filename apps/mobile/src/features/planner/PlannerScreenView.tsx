import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type Journey, type PlanBody, type StopGroup } from '@kanaralert/shared';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { appClock, useApi, useAppConfig, useLocation } from '../../api';
import { EmptyState, ErrorState, LoadingState, ScreenContainer } from '../../components';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import {
  DepartureTimePicker,
  type CustomTimeValue,
  type DepartureTimeMode,
} from './DepartureTimePicker';
import { JourneyCard } from './JourneyCard';
import { setPlannedJourneys } from './journeyStore';
import { PLAN_QUERY_OPTIONS } from './plannerQueryState';
import {
  buildPlanRequest,
  classifyPlannerResult,
  getPlaceDisplayText,
  swapPlannerPlaces,
  type PlaceSelection,
} from './plannerState';
import { resolveCustomDeparture } from './plannerTime';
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

  const [validationError, setValidationError] = useState<{
    field: 'from' | 'to' | 'general';
    message: string;
  } | null>(null);

  const searchSeqRef = useRef(0);
  const [submittedSearch, setSubmittedSearch] = useState<SubmittedPlanSearch | null>(null);

  // Odświeżaj etykietę „Teraz (HH:MM)” na podstawie appClock (nie zegara telefonu).
  useEffect(() => {
    setClockTickMs(appClock.nowMs());
    const interval = setInterval(() => {
      setClockTickMs(appClock.nowMs());
    }, 15_000);
    return () => clearInterval(interval);
  }, [config?.serverTime]);

  // Jeśli użytkownik nie edytował „Skąd” i brak zgody na lokalizację,
  // wyczyść pole, aby od razu można było wpisać przystanek bez blokowania.
  useEffect(() => {
    if (userEditedFromRef.current) {
      return;
    }
    if (
      location.status === 'denied' ||
      location.status === 'unavailable' ||
      location.status === 'error'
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
    if (stickyPlan.data?.journeys) {
      setPlannedJourneys(stickyPlan.data.journeys);
    }
  }, [stickyPlan.data]);

  const handleFromQueryChange = (text: string) => {
    userEditedFromRef.current = true;
    setFrom(null);
    setFromQuery(text);
    setValidationError(null);
  };

  const handleToQueryChange = (text: string) => {
    setTo(null);
    setToQuery(text);
    setValidationError(null);
  };

  const handleSelectFromStop = (stop: StopGroup) => {
    userEditedFromRef.current = true;
    setFrom({ kind: 'stop', stop });
    setFromQuery(stop.name);
    setValidationError(null);
  };

  const handleSelectToStop = (stop: StopGroup) => {
    setTo({ kind: 'stop', stop });
    setToQuery(stop.name);
    setValidationError(null);
  };

  const handleSelectFromMyLocation = () => {
    userEditedFromRef.current = true;
    setFrom({ kind: 'my_location' });
    setFromQuery(MOBILE_TEXTS.planner.myLocationLabel);
    setValidationError(null);
  };

  const handleSelectToMyLocation = () => {
    setTo({ kind: 'my_location' });
    setToQuery(MOBILE_TEXTS.planner.myLocationLabel);
    setValidationError(null);
  };

  const handleClearFrom = () => {
    userEditedFromRef.current = true;
    setFrom(null);
    setFromQuery('');
    setValidationError(null);
  };

  const handleClearTo = () => {
    setTo(null);
    setToQuery('');
    setValidationError(null);
  };

  const handleSwap = () => {
    userEditedFromRef.current = true;
    const swapped = swapPlannerPlaces({ from, fromQuery, to, toQuery });
    setFrom(swapped.from);
    setFromQuery(swapped.from ? getPlaceDisplayText(swapped.from) : swapped.fromQuery);
    setTo(swapped.to);
    setToQuery(swapped.to ? getPlaceDisplayText(swapped.to) : swapped.toQuery);
    setValidationError(null);
  };

  const handleSearch = () => {
    if (planQuery.isFetching) {
      return;
    }
    Keyboard.dismiss();

    const nowMs = appClock.nowMs();
    setClockTickMs(nowMs);

    const departAtIso =
      timeMode === 'custom' && customTime
        ? resolveCustomDeparture(nowMs, customTime.hour, customTime.minute).iso
        : undefined;

    const built = buildPlanRequest({
      from,
      fromQuery,
      to,
      toQuery,
      locationCoords: location.coords,
      locationStatus: location.status,
      departAtIso,
    });

    if (!built.ok) {
      setValidationError({ field: built.field, message: built.message });
      return;
    }

    setValidationError(null);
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

  const hasLocation = location.coords !== null;
  const locationHint =
    location.status === 'denied'
      ? MOBILE_TEXTS.location.statusDenied
      : location.status === 'unavailable'
        ? MOBILE_TEXTS.location.statusUnavailable
        : location.status === 'error'
          ? MOBILE_TEXTS.location.statusError
          : null;

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>{MOBILE_TEXTS.planner.screenTitle}</Text>

        {locationHint ? (
          <View style={styles.locationHintBox}>
            <Ionicons
              name="information-circle-outline"
              size={18}
              color={colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text style={styles.locationHintText}>{locationHint}</Text>
          </View>
        ) : null}

        <View style={styles.formCard}>
          <StopAutocompleteField
            label={MOBILE_TEXTS.planner.fromLabel}
            placeholder={MOBILE_TEXTS.planner.fromPlaceholder}
            selection={from}
            query={fromQuery}
            hasLocation={hasLocation}
            errorMessage={validationError?.field === 'from' ? validationError.message : null}
            onChangeQuery={handleFromQueryChange}
            onSelectStop={handleSelectFromStop}
            onSelectMyLocation={handleSelectFromMyLocation}
            onClear={handleClearFrom}
          />

          <View style={styles.swapRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={MOBILE_TEXTS.planner.swapPlacesLabel}
              onPress={handleSwap}
              style={({ pressed }) => [styles.swapButton, pressed && styles.swapButtonPressed]}
            >
              <Ionicons
                name="swap-vertical"
                size={20}
                color={colors.primary}
                accessibilityElementsHidden
              />
              <Text style={styles.swapButtonText}>{MOBILE_TEXTS.planner.swapButtonText}</Text>
            </Pressable>
          </View>

          <StopAutocompleteField
            label={MOBILE_TEXTS.planner.toLabel}
            placeholder={MOBILE_TEXTS.planner.toPlaceholder}
            selection={to}
            query={toQuery}
            hasLocation={hasLocation}
            errorMessage={validationError?.field === 'to' ? validationError.message : null}
            onChangeQuery={handleToQueryChange}
            onSelectStop={handleSelectToStop}
            onSelectMyLocation={handleSelectToMyLocation}
            onClear={handleClearTo}
          />

          <DepartureTimePicker
            nowMs={clockTickMs}
            mode={timeMode}
            customTime={customTime}
            onSelectNow={() => setTimeMode('now')}
            onSelectCustomTime={(time) => {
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
            accessibilityLabel={MOBILE_TEXTS.planner.searchButton}
            accessibilityState={{ busy: planQuery.isFetching, disabled: planQuery.isFetching }}
            disabled={planQuery.isFetching}
            onPress={handleSearch}
            style={({ pressed }) => [
              styles.searchButton,
              (pressed || planQuery.isFetching) && styles.searchButtonPressed,
            ]}
          >
            {planQuery.isFetching ? (
              <ActivityIndicator size="small" color={colors.textOnPrimary} />
            ) : (
              <Ionicons
                name="search"
                size={18}
                color={colors.textOnPrimary}
                accessibilityElementsHidden
              />
            )}
            <Text style={styles.searchButtonLabel}>
              {planQuery.isFetching
                ? MOBILE_TEXTS.planner.searchingButton
                : MOBILE_TEXTS.planner.searchButton}
            </Text>
          </Pressable>
        </View>

        <View style={styles.resultsSection}>
          {resultState === 'idle' ? (
            <EmptyState
              title={MOBILE_TEXTS.planner.states.initialTitle}
              description={MOBILE_TEXTS.planner.states.initialDescription}
            />
          ) : null}

          {resultState === 'loading' ? (
            <LoadingState message={MOBILE_TEXTS.planner.states.loadingJourneys} />
          ) : null}

          {resultState === 'offline' ? (
            <ErrorState
              title={MOBILE_TEXTS.planner.states.offlineTitle}
              error={stickyPlan.error}
              onRetry={() => void planQuery.refetch()}
              isRetrying={stickyPlan.isRetrying}
            />
          ) : null}

          {resultState === 'error' ? (
            <ErrorState
              title={MOBILE_TEXTS.planner.states.errorTitle}
              error={stickyPlan.error}
              onRetry={() => void planQuery.refetch()}
              isRetrying={stickyPlan.isRetrying}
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
              {stickyPlan.data.journeys.map((journey) => (
                <JourneyCard key={journey.id} journey={journey} onPress={handleOpenJourney} />
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  locationHintBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  locationHintText: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  formCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  swapRow: {
    alignItems: 'flex-end',
  },
  swapButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  swapButtonPressed: {
    backgroundColor: colors.primarySoft,
  },
  swapButtonText: {
    ...typography.bodyBold,
    color: colors.primary,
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
    minHeight: 160,
  },
  journeysList: {
    gap: spacing.md,
  },
});
