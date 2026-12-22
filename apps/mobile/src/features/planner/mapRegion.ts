import type { Journey, LatLon } from '@kanaralert/shared';

export type MapCoordinate = {
  latitude: number;
  longitude: number;
};

export type MapRegion = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

export function toMapCoordinates(points: readonly LatLon[]): MapCoordinate[] {
  return points.map((point) => ({
    latitude: point.lat,
    longitude: point.lon,
  }));
}

export function collectJourneyCoordinates(journey: Journey): MapCoordinate[] {
  const coords: MapCoordinate[] = [];
  for (const leg of journey.legs) {
    for (const point of leg.path) {
      coords.push({
        latitude: point.lat,
        longitude: point.lon,
      });
    }
  }
  return coords;
}

/**
 * Wylicza początkowy region mapy obejmujący całą trasę z marginesem.
 */
export function computeRouteRegion(coords: readonly MapCoordinate[]): MapRegion | null {
  if (coords.length === 0) {
    return null;
  }
  let minLat = coords[0]!.latitude;
  let maxLat = coords[0]!.latitude;
  let minLon = coords[0]!.longitude;
  let maxLon = coords[0]!.longitude;

  for (const coord of coords) {
    if (coord.latitude < minLat) minLat = coord.latitude;
    if (coord.latitude > maxLat) maxLat = coord.latitude;
    if (coord.longitude < minLon) minLon = coord.longitude;
    if (coord.longitude > maxLon) maxLon = coord.longitude;
  }

  const latSpan = maxLat - minLat;
  const lonSpan = maxLon - minLon;
  const paddingFactor = 1.45;
  const minDelta = 0.008;

  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    latitudeDelta: Math.max(latSpan * paddingFactor, minDelta),
    longitudeDelta: Math.max(lonSpan * paddingFactor, minDelta),
  };
}
