import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView from 'react-native-maps';
import { colors, radii } from '../../theme';
import { JourneyRouteOverlay } from '../journey/JourneyRouteOverlay';
import { collectJourneyCoordinates, computeRouteRegion } from './mapRegion';

type JourneyMapProps = {
  journey: Journey;
};

const FIT_EDGE_PADDING = {
  top: 48,
  right: 48,
  bottom: 48,
  left: 48,
};

export function JourneyMap({ journey }: JourneyMapProps) {
  const mapRef = useRef<MapView | null>(null);

  const allCoords = useMemo(() => collectJourneyCoordinates(journey), [journey]);
  const initialRegion = useMemo(() => computeRouteRegion(allCoords), [allCoords]);

  const fitRoute = useCallback(() => {
    if (!mapRef.current || allCoords.length === 0) {
      return;
    }
    if (allCoords.length === 1) {
      const only = allCoords[0]!;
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
    mapRef.current.fitToCoordinates(allCoords, {
      edgePadding: FIT_EDGE_PADDING,
      animated: false,
    });
  }, [allCoords]);

  useEffect(() => {
    fitRoute();
  }, [fitRoute]);

  if (!initialRegion || allCoords.length === 0) {
    return null;
  }

  return (
    <View
      accessible
      accessibilityLabel={MOBILE_TEXTS.planner.details.mapAccessibilityLabel}
      style={styles.mapContainer}
    >
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={initialRegion}
        onMapReady={fitRoute}
        showsUserLocation={false}
        showsMyLocationButton={false}
        toolbarEnabled={false}
      >
        <JourneyRouteOverlay journey={journey} />
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  mapContainer: {
    height: 220,
    borderRadius: radii.md,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  map: {
    flex: 1,
  },
});
