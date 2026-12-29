import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import type { Journey } from '@kanaralert/shared';
import { Platform, StyleSheet, View } from 'react-native';
import { Marker, Polyline } from 'react-native-maps';
import { colors, radii } from '../../theme';
import {
  buildJourneyRouteGeometry,
  type RouteStopMarker,
  type RouteStopMarkerKind,
} from './journeyRoutePoints';

type RoutePointMarkerProps = {
  marker: RouteStopMarker;
};

const RoutePointMarker = memo(function RoutePointMarker({ marker }: RoutePointMarkerProps) {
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
  }, [marker.kind]);

  return (
    <Marker
      coordinate={marker.coordinate}
      title={marker.title}
      description={marker.description}
      tracksViewChanges={tracksViewChanges}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={3}
      accessibilityLabel={marker.accessibilityLabel}
    >
      <RouteNodeBadge kind={marker.kind} />
    </Marker>
  );
});

function RouteNodeBadge({ kind }: { kind: RouteStopMarkerKind }) {
  switch (kind) {
    case 'start':
      return <View style={styles.walkNodeStart} accessibilityElementsHidden />;
    case 'board':
      return (
        <View style={styles.boardBadge} accessibilityElementsHidden>
          <View style={styles.boardInnerDot} />
        </View>
      );
    case 'transfer':
      return (
        <View style={styles.transferBadge} accessibilityElementsHidden>
          <Ionicons name="swap-horizontal" size={12} color={colors.textPrimary} />
        </View>
      );
    case 'alight':
      return <View style={styles.alightNode} accessibilityElementsHidden />;
    case 'end':
      return (
        <View style={styles.endBadge} accessibilityElementsHidden>
          <Ionicons name="flag" size={11} color={colors.textOnPrimary} />
        </View>
      );
  }
}

type JourneyRouteOverlayProps = {
  journey: Journey;
};

/**
 * Wspólna warstwa trasy podróży (odcinki w kolorach linii z obwódką dla jasnych kolorów,
 * przerywane dojścia piesze oraz punkty wsiadania, przesiadek i wysiadania).
 * Używana zarówno w szczegółach połączenia (`JourneyMap`), jak i na zakładce Mapa (`IncidentsMapView`).
 * Referencje współrzędnych są stabilne między odświeżeniami, aby trasa nie mrugała co 5 s.
 */
export const JourneyRouteOverlay = memo(function JourneyRouteOverlay({
  journey,
}: JourneyRouteOverlayProps) {
  const geometry = useMemo(() => buildJourneyRouteGeometry(journey), [journey]);

  return (
    <>
      {geometry.segments.map((segment) => {
        if (segment.kind === 'walk') {
          return (
            <Polyline
              key={segment.key}
              coordinates={segment.coordinates as { latitude: number; longitude: number }[]}
              strokeColor={colors.textSecondary}
              strokeWidth={4}
              lineDashPattern={[6, 6]}
              lineCap="round"
              zIndex={2}
            />
          );
        }

        return (
          <Fragment key={segment.key}>
            {segment.colors.casingColor ? (
              <Polyline
                coordinates={segment.coordinates as { latitude: number; longitude: number }[]}
                strokeColor={segment.colors.casingColor}
                strokeWidth={8}
                lineCap="round"
                lineJoin="round"
                zIndex={1}
              />
            ) : null}
            <Polyline
              coordinates={segment.coordinates as { latitude: number; longitude: number }[]}
              strokeColor={segment.colors.strokeColor}
              strokeWidth={5}
              lineCap="round"
              lineJoin="round"
              zIndex={2}
            />
          </Fragment>
        );
      })}

      {geometry.markers.map((marker) => (
        <RoutePointMarker key={marker.key} marker={marker} />
      ))}
    </>
  );
});

const styles = StyleSheet.create({
  walkNodeStart: {
    width: 14,
    height: 14,
    borderRadius: radii.full,
    backgroundColor: colors.background,
    borderWidth: 3,
    borderColor: colors.success,
  },
  boardBadge: {
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: colors.success,
    borderWidth: 2.5,
    borderColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boardInnerDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.background,
  },
  transferBadge: {
    width: 22,
    height: 22,
    borderRadius: radii.full,
    backgroundColor: colors.background,
    borderWidth: 2.5,
    borderColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alightNode: {
    width: 14,
    height: 14,
    borderRadius: radii.full,
    backgroundColor: colors.background,
    borderWidth: 3,
    borderColor: colors.textPrimary,
  },
  endBadge: {
    width: 22,
    height: 22,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    borderWidth: 2.5,
    borderColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
