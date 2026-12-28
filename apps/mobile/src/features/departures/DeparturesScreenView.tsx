import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LatLon, type StopGroup } from '@kanaralert/shared';
import { useCallback, useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useApi, useLocation, useStickyQueryState } from '../../api';
import { ScreenContainer } from '../../components';
import { StopSearchInput, StopSearchResultsList, useStopSearch } from '../stops';
import { colors, MIN_TOUCH_TARGET, radii, SCREEN_PADDING, spacing, typography } from '../../theme';
import { DepartureBoard } from './DepartureBoard';
import { shouldUpdateNearbyCoords } from './departuresLogic';
import { useLinesMap } from './useLinesMap';

const NEARBY_RADIUS_M = 800;

function getLocationNoticeText(
  status: 'loading' | 'granted' | 'denied' | 'unavailable' | 'error',
): string | null {
  switch (status) {
    case 'denied':
      return MOBILE_TEXTS.location.statusDenied;
    case 'unavailable':
      return MOBILE_TEXTS.location.statusUnavailable;
    case 'error':
      return MOBILE_TEXTS.location.statusError;
    default:
      return null;
  }
}

export function DeparturesScreenView() {
  const { client } = useApi();
  const location = useLocation();
  const lineMap = useLinesMap();
  const search = useStopSearch();

  const [selectedStop, setSelectedStop] = useState<StopGroup | null>(null);
  const [nearbyCoords, setNearbyCoords] = useState<LatLon | null>(() => location.coords);

  useEffect(() => {
    setNearbyCoords((previous) =>
      shouldUpdateNearbyCoords(previous, location.coords) ? location.coords : previous,
    );
  }, [location.coords]);

  const nearbyQuery = useQuery({
    queryKey: ['stops', 'nearby', nearbyCoords?.lat ?? null, nearbyCoords?.lon ?? null] as const,
    queryFn: () =>
      client.getNearbyStops({
        lat: nearbyCoords!.lat,
        lon: nearbyCoords!.lon,
        radiusM: NEARBY_RADIUS_M,
      }),
    enabled: nearbyCoords !== null,
    staleTime: 60_000,
  });

  const stickyNearby = useStickyQueryState(nearbyQuery);

  const handleSelectStop = useCallback(
    (stop: StopGroup) => {
      Keyboard.dismiss();
      setSelectedStop(stop);
      search.clear();
    },
    [search],
  );

  const handleChangeStop = useCallback(() => {
    setSelectedStop(null);
  }, []);

  const isSearching = search.query.trim().length > 0;
  const locationNotice = getLocationNoticeText(location.status);

  return (
    <ScreenContainer>
      <View style={styles.topBar}>
        {!selectedStop || isSearching ? (
          <Text accessibilityRole="header" style={styles.title}>
            {MOBILE_TEXTS.departures.title}
          </Text>
        ) : null}
        <StopSearchInput
          value={search.query}
          onChangeText={search.setQuery}
          onClear={search.clear}
        />
      </View>

      {isSearching ? (
        <View style={styles.body}>
          <StopSearchResultsList
            stops={search.stops}
            isLoading={search.isLoading}
            error={search.error}
            onRetry={search.retry}
            onSelectStop={handleSelectStop}
            lineStyles={lineMap}
            emptyTitle={MOBILE_TEXTS.stops.noResultsTitle}
            emptyDescription={MOBILE_TEXTS.stops.noResultsDescription}
            errorTitle={MOBILE_TEXTS.stops.searchErrorTitle}
            loadingMessage={MOBILE_TEXTS.stops.searching}
          />
        </View>
      ) : selectedStop ? (
        <DepartureBoard
          key={selectedStop.id}
          stop={selectedStop}
          lineMap={lineMap}
          onChangeStop={handleChangeStop}
        />
      ) : (
        <View style={styles.body}>
          <View style={styles.sectionHeader}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              {MOBILE_TEXTS.departures.nearbyTitle}
            </Text>
            {location.source === 'demo' ? (
              <Text style={styles.locationBadgeText}>{MOBILE_TEXTS.departures.sourceDemo}</Text>
            ) : null}
          </View>

          {locationNotice ? (
            <View style={styles.locationCard}>
              <View style={styles.locationCardHeader}>
                <Ionicons
                  name="location-outline"
                  size={18}
                  color={colors.textSecondary}
                  accessibilityElementsHidden
                />
                <Text style={styles.locationCardText}>{locationNotice}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.location.refreshAction}
                onPress={() => {
                  void location.refresh();
                }}
                style={({ pressed }) => [
                  styles.refreshLocationButton,
                  pressed && styles.refreshLocationButtonPressed,
                ]}
              >
                <Text maxFontSizeMultiplier={1.35} style={styles.refreshLocationText}>
                  {MOBILE_TEXTS.location.refreshAction}
                </Text>
              </Pressable>
            </View>
          ) : (
            <StopSearchResultsList
              stops={stickyNearby.data?.stops ?? []}
              isLoading={location.status === 'loading' || stickyNearby.isInitialLoading}
              error={stickyNearby.error}
              isRetrying={stickyNearby.isRetrying}
              onRetry={() => {
                void nearbyQuery.refetch();
              }}
              onSelectStop={handleSelectStop}
              lineStyles={lineMap}
              emptyTitle={MOBILE_TEXTS.departures.nearbyEmptyTitle}
              emptyDescription={MOBILE_TEXTS.departures.nearbyEmptyDescription}
              errorTitle={MOBILE_TEXTS.departures.nearbyErrorTitle}
              loadingMessage={
                location.status === 'loading'
                  ? MOBILE_TEXTS.location.statusLoading
                  : MOBILE_TEXTS.departures.nearbyLoading
              }
            />
          )}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  body: {
    flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    gap: spacing.sm,
  },
  sectionTitle: {
    ...typography.label,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  locationBadgeText: {
    ...typography.label,
    color: colors.warning,
  },
  locationCard: {
    margin: SCREEN_PADDING,
    padding: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    gap: spacing.md,
  },
  locationCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  locationCardText: {
    ...typography.body,
    color: colors.textSecondary,
    flex: 1,
    minWidth: 0,
  },
  refreshLocationButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.background,
    justifyContent: 'center',
  },
  refreshLocationButtonPressed: {
    backgroundColor: colors.surfaceMuted,
  },
  refreshLocationText: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
});
