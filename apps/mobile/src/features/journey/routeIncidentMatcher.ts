import { haversine, type Incident, type Journey, type LatLon } from '@kanaralert/shared';
import {
  filterIncidentsLocally,
  hasActiveIncidentFilters,
  type IncidentFilterState,
} from '../incidents/incidentFilters';
import type { MapIncidentsScope } from './activeJourneyStore';

/**
 * Maksymalna odległość (w metrach) między położeniem przystanku zgłoszenia (środkiem grupy)
 * a odcinkiem trasy podróży. Grupy przystanków ZTM obejmują słupki do 500 m (środek grupy
 * leży zwykle <= 250 m od słupka), natomiast osobne grupy o tej samej nazwie są oddalone
 * o > 500 m (sekcja 5, pułapka 7). Próg 400 m pewnie dopasowuje właściwą grupę i odrzuca dalekie.
 */
export const MAX_ROUTE_STOP_MATCH_DISTANCE_M = 400;

const DEG_TO_RAD = Math.PI / 180;

type RouteStopAnchor =
  | {
      readonly kind: 'polyline';
      readonly stopNames: ReadonlySet<string>;
      readonly path: readonly LatLon[];
    }
  | {
      readonly kind: 'endpoint';
      readonly stopName: string;
      readonly point: LatLon;
    };

export type JourneyRouteIndex = {
  readonly lines: ReadonlySet<string>;
  readonly anchors: readonly RouteStopAnchor[];
};

function normalizeLine(line: string): string {
  return line.trim().toLowerCase();
}

export function normalizeStopName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Wylicza najkrótszą odległość w metrach od punktu do odcinka [a, b]
 * w lokalnym rzucie równoodległościowym z końcowym wyliczeniem przez `haversine`.
 */
export function distanceToSegmentM(point: LatLon, a: LatLon, b: LatLon): number {
  const cosLat = Math.cos(point.lat * DEG_TO_RAD);
  const ax = (a.lon - point.lon) * cosLat;
  const ay = a.lat - point.lat;
  const bx = (b.lon - point.lon) * cosLat;
  const by = b.lat - point.lat;

  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;

  if (abLenSq <= 1e-18) {
    return haversine(point, a);
  }

  // Rzut punktu (0, 0) na odcinek AB
  const t = Math.max(0, Math.min(1, -(ax * abx + ay * aby) / abLenSq));
  const closest: LatLon = {
    lat: a.lat + t * (b.lat - a.lat),
    lon: a.lon + t * (b.lon - a.lon),
  };
  return haversine(point, closest);
}

/**
 * Najkrótsza odległość (w metrach) od punktu do łamanej `path`.
 */
export function distanceToPolylineM(point: LatLon, path: readonly LatLon[]): number {
  if (path.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (path.length === 1) {
    return haversine(point, path[0]!);
  }

  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < path.length - 1; i += 1) {
    const dist = distanceToSegmentM(point, path[i]!, path[i + 1]!);
    if (dist < best) {
      best = dist;
    }
  }
  return best;
}

/**
 * Buduje lekki indeks trasy (linie przejazdów oraz przystanki z ich geometrią)
 * na potrzeby szybkiego lokalnego dopasowania zgłoszeń.
 */
export function buildJourneyRouteIndex(journey: Journey): JourneyRouteIndex {
  const lines = new Set<string>();
  const anchors: RouteStopAnchor[] = [];

  for (const leg of journey.legs) {
    if (leg.kind === 'ride') {
      const normalizedLine = normalizeLine(leg.line);
      if (normalizedLine.length > 0) {
        lines.add(normalizedLine);
      }

      const stopNames = new Set<string>();
      const fromNorm = normalizeStopName(leg.from);
      const toNorm = normalizeStopName(leg.to);
      if (fromNorm.length > 0) {
        stopNames.add(fromNorm);
      }
      if (toNorm.length > 0) {
        stopNames.add(toNorm);
      }
      for (const stop of leg.stops) {
        const stopNorm = normalizeStopName(stop.name);
        if (stopNorm.length > 0) {
          stopNames.add(stopNorm);
        }
      }

      if (stopNames.size > 0 && leg.path.length > 0) {
        anchors.push({
          kind: 'polyline',
          stopNames,
          path: leg.path,
        });
      }
    } else if (leg.kind === 'walk' && leg.path.length > 0) {
      const fromNorm = normalizeStopName(leg.from);
      const toNorm = normalizeStopName(leg.to);
      if (fromNorm.length > 0) {
        anchors.push({
          kind: 'endpoint',
          stopName: fromNorm,
          point: leg.path[0]!,
        });
      }
      if (toNorm.length > 0) {
        anchors.push({
          kind: 'endpoint',
          stopName: toNorm,
          point: leg.path[leg.path.length - 1]!,
        });
      }
    }
  }

  return { lines, anchors };
}

/**
 * Sprawdza, czy zgłoszenie należy do „Mojej trasy”:
 * - zgłoszenie z linią (`line !== null`): pasuje wtedy i tylko wtedy, gdy linia jest jedną z linii podróży,
 * - zgłoszenie bez linii (`line === null`): pasuje, gdy przystanek leży na trasie podróży
 *   (wsiadanie, przystanki pośrednie, przesiadka lub wysiadanie) — dopasowany po nazwie I odległości.
 */
export function isIncidentOnJourney(
  incident: Pick<Incident, 'line' | 'stopName' | 'lat' | 'lon'>,
  routeIndex: JourneyRouteIndex,
  maxStopDistanceM: number = MAX_ROUTE_STOP_MATCH_DISTANCE_M,
): boolean {
  if (incident.line !== null) {
    return routeIndex.lines.has(normalizeLine(incident.line));
  }

  const normalizedStop = normalizeStopName(incident.stopName);
  if (normalizedStop.length === 0) {
    return false;
  }

  const incidentPoint: LatLon = { lat: incident.lat, lon: incident.lon };

  for (const anchor of routeIndex.anchors) {
    if (anchor.kind === 'polyline') {
      if (
        anchor.stopNames.has(normalizedStop) &&
        distanceToPolylineM(incidentPoint, anchor.path) <= maxStopDistanceM
      ) {
        return true;
      }
    } else if (
      anchor.stopName === normalizedStop &&
      haversine(incidentPoint, anchor.point) <= maxStopDistanceM
    ) {
      return true;
    }
  }

  return false;
}

export type ScopedIncidentsInput = {
  readonly incidents: readonly Incident[];
  readonly filters: IncidentFilterState;
  readonly activeJourney: {
    readonly journey: Journey;
    readonly scope: MapIncidentsScope;
  } | null;
  readonly routeIndex?: JourneyRouteIndex | null;
};

export type ScopedIncidentsResult = {
  readonly visibleIncidents: Incident[];
  readonly offRouteCount: number;
  readonly isRouteScopeActive: boolean;
  readonly effectiveFilters: IncidentFilterState;
  readonly filtersActive: boolean;
};

/**
 * Lokalnie zawęża pełną listę zgłoszeń z uwzględnieniem aktywnej podróży i przełącznika
 * „Moja trasa” / „Wszystko”.
 * - W trybie „Moja trasa” filtr linii jest ignorowany (ukryty w UI, ale zachowany w stanie),
 *   a kategorie działają normalnie. Licznik `offRouteCount` mówi, ile zgłoszeń spełniających
 *   wybrane kategorie znajduje się poza trasą.
 * - W trybie „Wszystko” (lub bez aktywnej podróży) działają pełne filtry kategorii i linii.
 */
export function resolveScopedIncidents(input: ScopedIncidentsInput): ScopedIncidentsResult {
  const isRouteScopeActive = input.activeJourney !== null && input.activeJourney.scope === 'route';

  if (!isRouteScopeActive) {
    const visibleIncidents = filterIncidentsLocally(input.incidents, input.filters);
    return {
      visibleIncidents,
      offRouteCount: 0,
      isRouteScopeActive: false,
      effectiveFilters: input.filters,
      filtersActive: hasActiveIncidentFilters(input.filters),
    };
  }

  const effectiveFilters: IncidentFilterState = {
    categories: input.filters.categories,
    line: null,
  };
  const categoryFiltered = filterIncidentsLocally(input.incidents, effectiveFilters);
  const routeIndex = input.routeIndex ?? buildJourneyRouteIndex(input.activeJourney!.journey);

  const visibleIncidents: Incident[] = [];
  let offRouteCount = 0;

  for (const incident of categoryFiltered) {
    if (isIncidentOnJourney(incident, routeIndex)) {
      visibleIncidents.push(incident);
    } else {
      offRouteCount += 1;
    }
  }

  return {
    visibleIncidents,
    offRouteCount,
    isRouteScopeActive: true,
    effectiveFilters,
    filtersActive: hasActiveIncidentFilters(effectiveFilters),
  };
}

export type SelectionReconcileInput = {
  readonly selectedIncidentId: string | null;
  readonly selectedStopGroupId: string | null;
  readonly allIncidents: readonly Pick<Incident, 'id' | 'stopGroupId'>[];
  readonly nextVisibleIncidents: readonly Pick<Incident, 'id' | 'stopGroupId'>[];
};

export type SelectionReconcileResult = {
  readonly closeIncident: boolean;
  readonly closeStopGroup: boolean;
};

/**
 * Decyduje, czy zamknąć otwartą kartę zgłoszenia lub listę przystanku przy zmianie
 * widoku („Moja trasa” / „Wszystko” lub zakończenie podróży):
 * - zamyka kartę, jeśli zgłoszenie nadal jest aktywne w pełnej liście, ale zniknęło z bieżącego widoku,
 * - NIE zamyka karty, jeśli zgłoszenie zniknęło z pełnej listy (wygasło/odrzucono/usunięto — karta ma pokazać status),
 * - zamyka arkusz przystanku, jeśli po przełączeniu nie zostało na nim żadne widoczne zgłoszenie.
 */
export function reconcileIncidentSelection(
  input: SelectionReconcileInput,
): SelectionReconcileResult {
  let closeIncident = false;
  if (input.selectedIncidentId !== null) {
    const stillVisible = input.nextVisibleIncidents.some(
      (item) => item.id === input.selectedIncidentId,
    );
    const stillInAll = input.allIncidents.some((item) => item.id === input.selectedIncidentId);
    closeIncident = !stillVisible && stillInAll;
  }

  let closeStopGroup = false;
  if (input.selectedStopGroupId !== null) {
    const hasAnyAtStop = input.nextVisibleIncidents.some(
      (item) => item.stopGroupId === input.selectedStopGroupId,
    );
    closeStopGroup = !hasAnyAtStop;
  }

  return { closeIncident, closeStopGroup };
}
