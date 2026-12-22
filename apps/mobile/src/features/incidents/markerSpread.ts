import type { Incident } from '@kanaralert/shared';

export type SingleMapMarker = {
  kind: 'single';
  key: string;
  stopGroupId: string;
  stopName: string;
  coordinate: {
    latitude: number;
    longitude: number;
  };
  incident: Incident;
};

export type GroupMapMarker = {
  kind: 'group';
  key: string;
  stopGroupId: string;
  stopName: string;
  coordinate: {
    latitude: number;
    longitude: number;
  };
  count: number;
  incidents: Incident[];
};

export type MapIncidentMarker = SingleMapMarker | GroupMapMarker;

/**
 * Klucz grupowania dla zgłoszeń w tym samym miejscu (ten sam przystanek lub identyczne współrzędne ~1 m).
 */
function buildLocationGroupKey(incident: Incident): string {
  const latKey = Math.round(incident.lat * 100_000);
  const lonKey = Math.round(incident.lon * 100_000);
  return `${latKey}:${lonKey}`;
}

function compareStableOrder(a: Incident, b: Incident): number {
  if (a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Grupuje zgłoszenia w tym samym miejscu:
 * - 1 zgłoszenie -> pojedyncza pinezka kategorii,
 * - >= 2 zgłoszenia -> jedna pinezka grupowa z licznikiem, która otwiera listę zgłoszeń przystanku.
 * Dzięki temu nawet przy startowym zoomie 2 lub 6 zgłoszeń na jednym przystanku nigdy się nie zasłaniają.
 */
export function groupIncidentsForMap(incidents: readonly Incident[]): MapIncidentMarker[] {
  const groups = new Map<string, Incident[]>();

  for (const incident of incidents) {
    const key = buildLocationGroupKey(incident);
    const list = groups.get(key);
    if (list) {
      list.push(incident);
    } else {
      groups.set(key, [incident]);
    }
  }

  const result: MapIncidentMarker[] = [];

  for (const [locationKey, group] of groups.entries()) {
    const sorted = [...group].sort(compareStableOrder);
    const first = sorted[0]!;

    if (sorted.length === 1) {
      result.push({
        kind: 'single',
        key: first.id,
        stopGroupId: first.stopGroupId,
        stopName: first.stopName,
        coordinate: {
          latitude: first.lat,
          longitude: first.lon,
        },
        incident: first,
      });
      continue;
    }

    result.push({
      kind: 'group',
      key: `group:${locationKey}`,
      stopGroupId: first.stopGroupId,
      stopName: first.stopName,
      coordinate: {
        latitude: first.lat,
        longitude: first.lon,
      },
      count: sorted.length,
      incidents: sorted,
    });
  }

  return result;
}
