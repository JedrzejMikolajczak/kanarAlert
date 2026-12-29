import { haversine, MOBILE_TEXTS, type Journey, type LatLon } from '@kanaralert/shared';
import { getLineMapColors, type LineMapColors } from '../planner/lineStyle';
import { toMapCoordinates, type MapCoordinate } from '../planner/mapRegion';

export type RoutePolylineSegment =
  | {
      readonly key: string;
      readonly kind: 'walk';
      readonly coordinates: readonly MapCoordinate[];
    }
  | {
      readonly key: string;
      readonly kind: 'ride';
      readonly line: string;
      readonly colors: LineMapColors;
      readonly coordinates: readonly MapCoordinate[];
    };

export type RouteStopMarkerKind = 'start' | 'board' | 'transfer' | 'alight' | 'end';

export type RouteStopMarker = {
  readonly key: string;
  readonly kind: RouteStopMarkerKind;
  readonly coordinate: MapCoordinate;
  readonly title: string;
  readonly description?: string;
  readonly accessibilityLabel: string;
};

export type JourneyRouteGeometry = {
  readonly segments: readonly RoutePolylineSegment[];
  readonly markers: readonly RouteStopMarker[];
};

const START_END_MERGE_DISTANCE_M = 35;
const TRANSFER_MERGE_DISTANCE_M = 80;

function toLatLon(coord: MapCoordinate): LatLon {
  return { lat: coord.latitude, lon: coord.longitude };
}

function getLegStart(path: readonly LatLon[]): MapCoordinate | null {
  if (path.length === 0) {
    return null;
  }
  const first = path[0]!;
  return { latitude: first.lat, longitude: first.lon };
}

function getLegEnd(path: readonly LatLon[]): MapCoordinate | null {
  if (path.length === 0) {
    return null;
  }
  const last = path[path.length - 1]!;
  return { latitude: last.lat, longitude: last.lon };
}

/**
 * Buduje stabilną geometrię trasy (odcinki + punkty wsiadania, przesiadek i wysiadania)
 * współdzieloną przez mapę w szczegółach połączenia oraz zakładkę Mapa.
 */
export function buildJourneyRouteGeometry(journey: Journey): JourneyRouteGeometry {
  const segments: RoutePolylineSegment[] = [];
  const markers: RouteStopMarker[] = [];

  for (let i = 0; i < journey.legs.length; i += 1) {
    const leg = journey.legs[i]!;
    const coords = toMapCoordinates(leg.path);
    if (coords.length < 2) {
      continue;
    }
    if (leg.kind === 'walk') {
      segments.push({
        key: `walk-${i}`,
        kind: 'walk',
        coordinates: coords,
      });
    } else {
      segments.push({
        key: `ride-${leg.line}-${i}`,
        kind: 'ride',
        line: leg.line,
        colors: getLineMapColors(leg.color),
        coordinates: coords,
      });
    }
  }

  const rideIndices: number[] = [];
  for (let i = 0; i < journey.legs.length; i += 1) {
    if (journey.legs[i]!.kind === 'ride') {
      rideIndices.push(i);
    }
  }

  const firstLeg = journey.legs[0];
  const lastLeg = journey.legs[journey.legs.length - 1];
  const overallStart = firstLeg ? getLegStart(firstLeg.path) : null;
  const overallEnd = lastLeg ? getLegEnd(lastLeg.path) : null;

  // Połączenie wyłącznie piesze: punkt startu i cel
  if (rideIndices.length === 0) {
    if (overallStart && firstLeg) {
      const startName = firstLeg.from || MOBILE_TEXTS.planner.details.mapStartMarker;
      markers.push({
        key: 'walk-start',
        kind: 'start',
        coordinate: overallStart,
        title: startName,
        description: MOBILE_TEXTS.planner.details.mapStartMarker,
        accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapStartMarker}: ${startName}`,
      });
    }
    if (overallEnd && lastLeg) {
      const endName = lastLeg.to || MOBILE_TEXTS.planner.details.mapEndMarker;
      markers.push({
        key: 'walk-end',
        kind: 'end',
        coordinate: overallEnd,
        title: endName,
        description: MOBILE_TEXTS.planner.details.mapEndMarker,
        accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapEndMarker}: ${endName}`,
      });
    }
    return { segments, markers };
  }

  const firstRideIdx = rideIndices[0]!;
  const lastRideIdx = rideIndices[rideIndices.length - 1]!;
  const firstRide = journey.legs[firstRideIdx]!;
  const lastRide = journey.legs[lastRideIdx]!;

  const firstBoardCoord = getLegStart(firstRide.path);
  const lastAlightCoord = getLegEnd(lastRide.path);

  // Początkowy punkt dojścia pieszego (tylko jeśli wyraźnie oddalony od miejsca wsiadania)
  if (
    firstLeg &&
    firstRideIdx > 0 &&
    overallStart &&
    firstBoardCoord &&
    haversine(toLatLon(overallStart), toLatLon(firstBoardCoord)) > START_END_MERGE_DISTANCE_M
  ) {
    const startName = firstLeg.from || MOBILE_TEXTS.planner.details.mapStartMarker;
    markers.push({
      key: 'route-start',
      kind: 'start',
      coordinate: overallStart,
      title: startName,
      description: MOBILE_TEXTS.planner.details.mapStartMarker,
      accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapStartMarker}: ${startName}`,
    });
  }

  // Miejsce pierwszego wsiadania
  if (firstBoardCoord && firstRide.kind === 'ride') {
    const boardName = firstRide.from || MOBILE_TEXTS.planner.details.mapBoardMarker;
    const desc = `${MOBILE_TEXTS.planner.details.mapBoardMarker} · ${MOBILE_TEXTS.map.filterLinePrefix} ${firstRide.line}`;
    markers.push({
      key: `board-${firstRideIdx}`,
      kind: 'board',
      coordinate: firstBoardCoord,
      title: boardName,
      description: desc,
      accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapBoardMarker}: ${boardName}, ${MOBILE_TEXTS.map.detailLinePrefix} ${firstRide.line}`,
    });
  }

  // Miejsca przesiadek pomiędzy kolejnymi odcinkami przejazdu
  for (let r = 0; r < rideIndices.length - 1; r += 1) {
    const prevRideIdx = rideIndices[r]!;
    const nextRideIdx = rideIndices[r + 1]!;
    const prevRide = journey.legs[prevRideIdx]!;
    const nextRide = journey.legs[nextRideIdx]!;
    if (prevRide.kind !== 'ride' || nextRide.kind !== 'ride') {
      continue;
    }

    const prevEnd = getLegEnd(prevRide.path);
    const nextStart = getLegStart(nextRide.path);
    if (!prevEnd && !nextStart) {
      continue;
    }

    if (
      prevEnd &&
      nextStart &&
      haversine(toLatLon(prevEnd), toLatLon(nextStart)) > TRANSFER_MERGE_DISTANCE_M
    ) {
      const alightName = prevRide.to || MOBILE_TEXTS.planner.details.mapTransferMarker;
      markers.push({
        key: `transfer-alight-${prevRideIdx}`,
        kind: 'transfer',
        coordinate: prevEnd,
        title: alightName,
        description: `${MOBILE_TEXTS.planner.details.mapTransferMarker} (${prevRide.line} → ${nextRide.line})`,
        accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapTransferMarker}: ${alightName}, ${MOBILE_TEXTS.map.detailLinePrefix} ${prevRide.line} na ${nextRide.line}`,
      });

      const boardName = nextRide.from || MOBILE_TEXTS.planner.details.mapTransferMarker;
      markers.push({
        key: `transfer-board-${nextRideIdx}`,
        kind: 'transfer',
        coordinate: nextStart,
        title: boardName,
        description: `${MOBILE_TEXTS.planner.details.mapBoardMarker} · ${MOBILE_TEXTS.map.filterLinePrefix} ${nextRide.line}`,
        accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapTransferMarker}: ${boardName}, ${MOBILE_TEXTS.map.detailLinePrefix} ${nextRide.line}`,
      });
    } else {
      const transferCoord = nextStart ?? prevEnd!;
      const transferName =
        nextRide.from || prevRide.to || MOBILE_TEXTS.planner.details.mapTransferMarker;
      markers.push({
        key: `transfer-${prevRideIdx}-${nextRideIdx}`,
        kind: 'transfer',
        coordinate: transferCoord,
        title: transferName,
        description: `${MOBILE_TEXTS.planner.details.mapTransferMarker} (${prevRide.line} → ${nextRide.line})`,
        accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapTransferMarker}: ${transferName}, ${MOBILE_TEXTS.map.detailLinePrefix} ${prevRide.line} na ${nextRide.line}`,
      });
    }
  }

  // Wysiadanie z ostatniego pojazdu + opcjonalny punkt końcowy po dojściu pieszym
  const hasSeparateFinalWalk = Boolean(
    lastLeg &&
    lastRideIdx < journey.legs.length - 1 &&
    lastAlightCoord &&
    overallEnd &&
    haversine(toLatLon(lastAlightCoord), toLatLon(overallEnd)) > START_END_MERGE_DISTANCE_M,
  );

  if (hasSeparateFinalWalk && lastAlightCoord && lastRide.kind === 'ride') {
    const alightName = lastRide.to || MOBILE_TEXTS.planner.details.mapAlightMarker;
    markers.push({
      key: `alight-${lastRideIdx}`,
      kind: 'alight',
      coordinate: lastAlightCoord,
      title: alightName,
      description: MOBILE_TEXTS.planner.details.mapAlightMarker,
      accessibilityLabel: `${MOBILE_TEXTS.planner.details.mapAlightMarker}: ${alightName}`,
    });
  }

  const finalCoord = hasSeparateFinalWalk ? overallEnd : (lastAlightCoord ?? overallEnd);
  if (finalCoord && lastLeg) {
    const endName = lastLeg.to || MOBILE_TEXTS.planner.details.mapEndMarker;
    const endDescription = hasSeparateFinalWalk
      ? MOBILE_TEXTS.planner.details.mapEndMarker
      : MOBILE_TEXTS.planner.details.mapAlightMarker;
    markers.push({
      key: 'route-end',
      kind: 'end',
      coordinate: finalCoord,
      title: endName,
      description: endDescription,
      accessibilityLabel: `${endDescription}: ${endName}`,
    });
  }

  return { segments, markers };
}
