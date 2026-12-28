import { MOBILE_TEXTS, type Journey } from '@kanaralert/shared';
import { Fragment, useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { colors, radii } from '../../theme';
import { getLineMapColors } from './lineStyle';
import { collectJourneyCoordinates, computeRouteRegion, toMapCoordinates } from './mapRegion';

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

  const startCoord = allCoords[0]!;
  const endCoord = allCoords[allCoords.length - 1]!;
  const firstLeg = journey.legs[0];
  const lastLeg = journey.legs[journey.legs.length - 1];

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
        {journey.legs.map((leg, index) => {
          const coords = toMapCoordinates(leg.path);
          if (coords.length < 2) {
            return null;
          }
          if (leg.kind === 'walk') {
            return (
              <Polyline
                key={`walk-${index}`}
                coordinates={coords}
                strokeColor={colors.textSecondary}
                strokeWidth={4}
                lineDashPattern={[6, 6]}
                lineCap="round"
              />
            );
          }
          const lineColors = getLineMapColors(leg.color);
          return (
            <Fragment key={`ride-${leg.line}-${index}`}>
              {lineColors.casingColor ? (
                <Polyline
                  coordinates={coords}
                  strokeColor={lineColors.casingColor}
                  strokeWidth={8}
                  lineCap="round"
                  lineJoin="round"
                />
              ) : null}
              <Polyline
                coordinates={coords}
                strokeColor={lineColors.strokeColor}
                strokeWidth={5}
                lineCap="round"
                lineJoin="round"
              />
            </Fragment>
          );
        })}

        <Marker
          coordinate={startCoord}
          title={firstLeg?.from ?? MOBILE_TEXTS.planner.details.mapStartMarker}
          pinColor={colors.success}
        />
        <Marker
          coordinate={endCoord}
          title={lastLeg?.to ?? MOBILE_TEXTS.planner.details.mapEndMarker}
          pinColor={colors.primary}
        />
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
