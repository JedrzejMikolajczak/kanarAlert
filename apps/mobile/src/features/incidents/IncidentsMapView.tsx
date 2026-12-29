import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES_BY_ID, MOBILE_TEXTS, type Incident, type LatLon } from '@kanaralert/shared';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import { colors, elevation, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { JourneyRouteOverlay, type ActiveJourneyState } from '../journey';
import { collectJourneyCoordinates, computeRouteRegion } from '../planner/mapRegion';
import { formatIncidentTitle, getCategoryIconName } from './categoryMeta';
import { DEFAULT_MAP_DELTA, FOCUSED_MAP_DELTA, POZNAN_CENTER } from './constants';
import { groupIncidentsForMap, type GroupMapMarker, type SingleMapMarker } from './markerSpread';

const ROUTE_FIT_EDGE_PADDING = {
  top: 88,
  right: 48,
  bottom: 96,
  left: 48,
};

type SingleIncidentPinProps = {
  marker: SingleMapMarker;
  isSelected: boolean;
  onPress: (incidentId: string) => void;
};

const SingleIncidentPin = memo(function SingleIncidentPin({
  marker,
  isSelected,
  onPress,
}: SingleIncidentPinProps) {
  const { incident, coordinate } = marker;
  const category = CATEGORIES_BY_ID[incident.category];
  const iconName = getCategoryIconName(incident.category);
  const title = formatIncidentTitle(incident);

  const [tracksViewChanges, setTracksViewChanges] = useState<boolean>(Platform.OS === 'android');

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    setTracksViewChanges(true);
    const timer = setTimeout(() => {
      setTracksViewChanges(false);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [isSelected, incident.category, incident.line]);

  return (
    <Marker
      coordinate={coordinate}
      onPress={() => onPress(incident.id)}
      tracksViewChanges={tracksViewChanges}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={isSelected ? 30 : 20}
      accessibilityLabel={title}
      accessibilityRole="button"
    >
      <View
        accessible
        accessibilityLabel={title}
        style={[styles.pinWrapper, isSelected && styles.pinWrapperSelected]}
      >
        <View
          style={[
            styles.pinCircle,
            { backgroundColor: category.color },
            isSelected && styles.pinCircleSelected,
          ]}
        >
          <Ionicons
            name={iconName}
            size={isSelected ? 17 : 15}
            color={colors.textOnDark}
            accessibilityElementsHidden
          />
        </View>
        {incident.line !== null && (
          <View style={[styles.linePill, isSelected && styles.linePillSelected]}>
            <Text style={styles.linePillText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {incident.line}
            </Text>
          </View>
        )}
      </View>
    </Marker>
  );
});

type GroupIncidentPinProps = {
  marker: GroupMapMarker;
  isSelected: boolean;
  onPress: (stopGroupId: string, stopName: string) => void;
};

const GroupIncidentPin = memo(function GroupIncidentPin({
  marker,
  isSelected,
  onPress,
}: GroupIncidentPinProps) {
  const label = `${marker.stopName} - ${marker.count} ${MOBILE_TEXTS.map.groupMarkerCountSuffix}`;
  const previewCategories = useMemo(() => {
    const seen = new Set<string>();
    const colorsList: string[] = [];
    for (const item of marker.incidents) {
      if (!seen.has(item.category)) {
        seen.add(item.category);
        colorsList.push(CATEGORIES_BY_ID[item.category].color);
      }
      if (colorsList.length >= 4) {
        break;
      }
    }
    return colorsList;
  }, [marker.incidents]);

  const [tracksViewChanges, setTracksViewChanges] = useState<boolean>(Platform.OS === 'android');

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    setTracksViewChanges(true);
    const timer = setTimeout(() => {
      setTracksViewChanges(false);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [isSelected, marker.count]);

  return (
    <Marker
      coordinate={marker.coordinate}
      onPress={() => onPress(marker.stopGroupId, marker.stopName)}
      tracksViewChanges={tracksViewChanges}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={isSelected ? 32 : 22}
      accessibilityLabel={label}
      accessibilityRole="button"
    >
      <View
        accessible
        accessibilityLabel={label}
        style={[styles.pinWrapper, isSelected && styles.pinWrapperSelected]}
      >
        <View style={[styles.groupBadge, isSelected && styles.groupBadgeSelected]}>
          <View style={styles.groupCountRow}>
            <Ionicons
              name="layers-outline"
              size={12}
              color={isSelected ? colors.textOnPrimary : colors.textSecondary}
              accessibilityElementsHidden
            />
            <Text
              maxFontSizeMultiplier={1.2}
              style={[styles.groupCountText, isSelected && styles.groupCountTextSelected]}
            >
              {marker.count}
            </Text>
          </View>
          <View style={styles.groupBarsRow}>
            {previewCategories.map((colorHex) => (
              <View
                key={colorHex}
                style={[styles.groupCategoryBar, { backgroundColor: colorHex }]}
              />
            ))}
          </View>
        </View>
      </View>
    </Marker>
  );
});

type IncidentsMapViewProps = {
  incidents: Incident[];
  selectedIncidentId: string | null;
  selectedStopGroupId: string | null;
  onSelectIncident: (incidentId: string) => void;
  onSelectStopGroup: (stopGroupId: string, stopName: string) => void;
  userCoords: LatLon | null;
  isLoading: boolean;
  showEmptyState: boolean;
  filtersActive: boolean;
  onClearFilters: () => void;
  activeJourney?: ActiveJourneyState | null;
  isRouteScopeActive?: boolean;
  isFocused?: boolean;
  onRouteFitted?: (sessionId: number) => void;
};

export function IncidentsMapView({
  incidents,
  selectedIncidentId,
  selectedStopGroupId,
  onSelectIncident,
  onSelectStopGroup,
  userCoords,
  isLoading,
  showEmptyState,
  filtersActive,
  onClearFilters,
  activeJourney = null,
  isRouteScopeActive = false,
  isFocused = true,
  onRouteFitted,
}: IncidentsMapViewProps) {
  const mapRef = useRef<MapView | null>(null);
  const isMapReadyRef = useRef(false);
  const hasLayoutRef = useRef(false);

  const activeJourneyObject = activeJourney?.journey ?? null;
  const activeSessionId = activeJourney?.sessionId ?? null;
  const fittedSessionId = activeJourney?.fittedSessionId ?? null;

  const routeCoords = useMemo(
    () => (activeJourneyObject ? collectJourneyCoordinates(activeJourneyObject) : []),
    [activeJourneyObject],
  );

  // Stały initialRegion - mapa nigdy nie przesuwa się sama podczas pollingu co 5 s.
  // Jeśli zakładka Mapa otwiera się pierwszy raz już z aktywną podróżą, startuje od razu w obszarze trasy.
  const initialRegionRef = useRef<Region>(
    computeRouteRegion(routeCoords) ?? {
      latitude: userCoords?.lat ?? POZNAN_CENTER.lat,
      longitude: userCoords?.lon ?? POZNAN_CENTER.lon,
      ...DEFAULT_MAP_DELTA,
    },
  );

  const fitActiveRouteIfNeeded = useCallback(() => {
    if (
      !isFocused ||
      activeSessionId === null ||
      fittedSessionId === activeSessionId ||
      !isMapReadyRef.current ||
      !hasLayoutRef.current ||
      !mapRef.current ||
      routeCoords.length === 0
    ) {
      return;
    }

    onRouteFitted?.(activeSessionId);

    const coordsToFit = routeCoords;
    requestAnimationFrame(() => {
      if (!mapRef.current) {
        return;
      }
      if (coordsToFit.length === 1) {
        const only = coordsToFit[0]!;
        mapRef.current.animateToRegion(
          {
            latitude: only.latitude,
            longitude: only.longitude,
            latitudeDelta: 0.008,
            longitudeDelta: 0.008,
          },
          0,
        );
        return;
      }

      mapRef.current.fitToCoordinates(coordsToFit, {
        edgePadding: ROUTE_FIT_EDGE_PADDING,
        animated: false,
      });
    });
  }, [isFocused, activeSessionId, fittedSessionId, routeCoords, onRouteFitted]);

  useEffect(() => {
    fitActiveRouteIfNeeded();
  }, [fitActiveRouteIfNeeded]);

  const handleMapReady = useCallback(() => {
    isMapReadyRef.current = true;
    fitActiveRouteIfNeeded();
  }, [fitActiveRouteIfNeeded]);

  const handleMapLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0) {
        hasLayoutRef.current = true;
        fitActiveRouteIfNeeded();
      }
    },
    [fitActiveRouteIfNeeded],
  );

  const markers = useMemo(() => groupIncidentsForMap(incidents), [incidents]);

  const handleRecenter = () => {
    const target = userCoords ?? POZNAN_CENTER;
    mapRef.current?.animateToRegion(
      {
        latitude: target.lat,
        longitude: target.lon,
        ...FOCUSED_MAP_DELTA,
      },
      300,
    );
  };

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={initialRegionRef.current}
        onMapReady={handleMapReady}
        onLayout={handleMapLayout}
        showsUserLocation={userCoords !== null}
        showsMyLocationButton={false}
        toolbarEnabled={false}
        moveOnMarkerPress={false}
        accessibilityLabel={
          activeJourneyObject
            ? MOBILE_TEXTS.journey.mapWithRouteAccessibilityLabel
            : MOBILE_TEXTS.map.viewMap
        }
      >
        {activeJourneyObject ? <JourneyRouteOverlay journey={activeJourneyObject} /> : null}

        {markers.map((marker) =>
          marker.kind === 'single' ? (
            <SingleIncidentPin
              key={marker.key}
              marker={marker}
              isSelected={marker.incident.id === selectedIncidentId}
              onPress={onSelectIncident}
            />
          ) : (
            <GroupIncidentPin
              key={marker.key}
              marker={marker}
              isSelected={
                marker.stopGroupId === selectedStopGroupId ||
                marker.incidents.some((item) => item.id === selectedIncidentId)
              }
              onPress={onSelectStopGroup}
            />
          ),
        )}
      </MapView>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={MOBILE_TEXTS.map.recenterButton}
        onPress={handleRecenter}
        style={({ pressed }) => [styles.recenterButton, pressed && styles.pressed]}
      >
        <Ionicons
          name="locate-outline"
          size={22}
          color={colors.textPrimary}
          accessibilityElementsHidden
        />
      </Pressable>

      {isLoading && (
        <View style={styles.loadingPillWrap} pointerEvents="none">
          <View style={styles.loadingPill} accessible accessibilityRole="progressbar">
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingPillText}>{MOBILE_TEXTS.states.loading}</Text>
          </View>
        </View>
      )}

      {showEmptyState && !isLoading && isRouteScopeActive && (
        <View style={styles.routeEmptyOverlay} pointerEvents="box-none">
          <View style={styles.routeEmptyPill}>
            <Text
              maxFontSizeMultiplier={1.3}
              style={styles.routeEmptyText}
              accessibilityRole="text"
            >
              {filtersActive
                ? MOBILE_TEXTS.journey.emptyRouteFilteredShort
                : MOBILE_TEXTS.journey.emptyRouteTitle}
            </Text>
            {filtersActive ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.map.filterClear}
                onPress={onClearFilters}
                style={({ pressed }) => [styles.routeEmptyClearButton, pressed && styles.pressed]}
              >
                <Text maxFontSizeMultiplier={1.25} style={styles.routeEmptyClearText}>
                  {MOBILE_TEXTS.map.filterClearShort}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      )}

      {showEmptyState && !isLoading && !isRouteScopeActive && (
        <View style={styles.emptyOverlay} pointerEvents="box-none">
          <View style={styles.emptyCard} accessible accessibilityRole="text">
            <Text style={styles.emptyTitle}>
              {filtersActive ? MOBILE_TEXTS.map.emptyFilteredTitle : MOBILE_TEXTS.map.emptyAllTitle}
            </Text>
            <Text style={styles.emptyDescription}>
              {filtersActive
                ? MOBILE_TEXTS.map.emptyFilteredDescription
                : MOBILE_TEXTS.map.emptyAllDescription}
            </Text>
            {filtersActive && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MOBILE_TEXTS.map.filterClear}
                onPress={onClearFilters}
                style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
              >
                <Text style={styles.clearButtonText}>{MOBILE_TEXTS.map.filterClear}</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  map: {
    flex: 1,
  },
  pinWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 2,
  },
  pinWrapperSelected: {
    transform: [{ scale: 1.1 }],
  },
  pinCircle: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.background,
    ...elevation.fab,
  },
  pinCircleSelected: {
    width: 36,
    height: 36,
    borderWidth: 2.5,
    borderColor: colors.textPrimary,
  },
  groupBadge: {
    minWidth: 38,
    paddingHorizontal: 7,
    paddingTop: 4,
    paddingBottom: 4,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
    borderWidth: 2,
    borderColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    ...elevation.fab,
  },
  groupBadgeSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.background,
  },
  groupCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  groupCountText: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: colors.textPrimary,
  },
  groupCountTextSelected: {
    color: colors.textOnPrimary,
  },
  groupBarsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  groupCategoryBar: {
    width: 6,
    height: 3,
    borderRadius: 1.5,
  },
  linePill: {
    marginTop: -5,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    minWidth: 22,
    alignItems: 'center',
  },
  linePillSelected: {
    borderColor: colors.textPrimary,
  },
  linePillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: colors.textPrimary,
  },
  recenterButton: {
    position: 'absolute',
    top: spacing.md,
    right: spacing.md,
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.fab,
  },
  loadingPillWrap: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
  },
  loadingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    ...elevation.fab,
  },
  loadingPillText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  emptyOverlay: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    right: spacing.md + MIN_TOUCH_TARGET + spacing.sm,
  },
  routeEmptyOverlay: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    right: spacing.md + MIN_TOUCH_TARGET + spacing.sm,
    alignItems: 'flex-start',
  },
  routeEmptyPill: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.background,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
    ...elevation.fab,
  },
  routeEmptyText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textSecondary,
    flexShrink: 1,
  },
  routeEmptyClearButton: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeEmptyClearText: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emptyCard: {
    backgroundColor: colors.background,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
    ...elevation.fab,
  },
  emptyTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  emptyDescription: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  clearButton: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearButtonText: {
    ...typography.caption,
    fontWeight: '600',
    color: colors.textOnPrimary,
  },
  pressed: {
    opacity: 0.78,
  },
});
