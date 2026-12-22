import { Ionicons } from '@expo/vector-icons';
import { MOBILE_TEXTS, type LatLon, type StopGroup } from '@kanaralert/shared';
import { useCallback, useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useApi, useLocation, useStickyQueryState } from '../../api';
import { ScreenContainer } from '../../components';
import { StopSearchInput, StopSearchResultsList, useStopSearch } from '../stops';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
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
        <Text accessibilityRole="header" style={styles.title}>
          {MOBILE_TEXTS.departures.title}
        </Text>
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
              <Text style={styles.locationBadgeText}>{MOBILE_TEXTS.location.statusDemo}</Text>
            ) : null}
          </View>

          {locationNotice ? (
            <View style={styles.locationCard}>
              <View style={styles.locationCardHeader}>
                <Ionicons
                  name="location-outline"
                  size={20}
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
                <Text style={styles.refreshLocationText}>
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
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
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
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: 2,
  },
  sectionTitle: {
    ...typography.heading,
    color: colors.textPrimary,
  },
  locationBadgeText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  locationCard: {
    margin: spacing.lg,
    padding: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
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
    flexShrink: 1,
  },
  refreshLocationButton: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
    justifyContent: 'center',
  },
  refreshLocationButtonPressed: {
    backgroundColor: colors.primarySoft,
  },
  refreshLocationText: {
    ...typography.bodyBold,
    color: colors.primary,
  },
});
