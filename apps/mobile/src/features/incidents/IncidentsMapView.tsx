import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES_BY_ID, MOBILE_TEXTS, type Incident, type LatLon } from '@kanaralert/shared';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import { colors, MIN_TOUCH_TARGET, radii, spacing, typography } from '../../theme';
import { formatIncidentTitle, getCategoryIconName } from './categoryMeta';
import { DEFAULT_MAP_DELTA, FOCUSED_MAP_DELTA, POZNAN_CENTER } from './constants';
import { groupIncidentsForMap, type GroupMapMarker, type SingleMapMarker } from './markerSpread';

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
      zIndex={isSelected ? 10 : 1}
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
            size={isSelected ? 18 : 16}
            color={colors.textOnDark}
            accessibilityElementsHidden
          />
        </View>
        {incident.line !== null && (
          <View style={styles.linePill}>
            <Text style={styles.linePillText} numberOfLines={1}>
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
  const label = `${marker.stopName} – ${marker.count} ${MOBILE_TEXTS.map.groupMarkerCountSuffix}`;
  const previewCategories = useMemo(() => {
    const seen = new Set<string>();
    const colorsList: string[] = [];
    for (const item of marker.incidents) {
      if (!seen.has(item.category)) {
        seen.add(item.category);
        colorsList.push(CATEGORIES_BY_ID[item.category].color);
      }
      if (colorsList.length >= 3) {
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
      zIndex={isSelected ? 12 : 5}
      accessibilityLabel={label}
      accessibilityRole="button"
    >
      <View
        accessible
        accessibilityLabel={label}
        style={[styles.pinWrapper, isSelected && styles.pinWrapperSelected]}
      >
        <View style={[styles.groupCircle, isSelected && styles.groupCircleSelected]}>
          <Text style={styles.groupCountText}>{marker.count}</Text>
        </View>
        <View style={styles.groupDotsRow}>
          {previewCategories.map((colorHex) => (
            <View key={colorHex} style={[styles.groupCategoryDot, { backgroundColor: colorHex }]} />
          ))}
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
}: IncidentsMapViewProps) {
  const mapRef = useRef<MapView | null>(null);

  // Stały initialRegion — mapa nigdy nie przesuwa się sama podczas pollingu co 5 s.
  const initialRegionRef = useRef<Region>({
    latitude: userCoords?.lat ?? POZNAN_CENTER.lat,
    longitude: userCoords?.lon ?? POZNAN_CENTER.lon,
    ...DEFAULT_MAP_DELTA,
  });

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
        showsUserLocation={userCoords !== null}
        showsMyLocationButton={false}
        toolbarEnabled={false}
        moveOnMarkerPress={false}
      >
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

      {showEmptyState && !isLoading && (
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
    transform: [{ scale: 1.12 }],
  },
  pinCircle: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.background,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 4,
  },
  pinCircleSelected: {
    width: 38,
    height: 38,
    borderWidth: 3,
    borderColor: colors.textPrimary,
  },
  groupCircle: {
    minWidth: 38,
    height: 38,
    paddingHorizontal: 8,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: colors.background,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  groupCircleSelected: {
    borderWidth: 3,
    borderColor: colors.textPrimary,
  },
  groupCountText: {
    fontSize: 15,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.textOnPrimary,
  },
  groupDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: -4,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  groupCategoryDot: {
    width: 7,
    height: 7,
    borderRadius: radii.full,
  },
  linePill: {
    marginTop: -6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    minWidth: 22,
    alignItems: 'center',
  },
  linePillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  recenterButton: {
    position: 'absolute',
    top: spacing.md,
    right: spacing.md,
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: radii.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.15,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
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
    borderRadius: radii.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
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
  emptyCard: {
    backgroundColor: colors.background,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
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
