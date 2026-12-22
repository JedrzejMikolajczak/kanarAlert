import type { Incident } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { groupIncidentsForMap } from './markerSpread';

function makeIncident(overrides: Partial<Incident> & { id: string }): Incident {
  return {
    lat: 52.4079,
    lon: 16.9125,
    category: 'ticket_control',
    line: '5',
    stopGroupId: 'stop-kaponiera',
    stopName: 'Rondo Kaponiera',
    createdAt: '2026-12-16T15:20:00+01:00',
    expiresAt: '2026-12-16T15:40:00+01:00',
    status: 'active',
    confirms: 0,
    rejects: 0,
    myVote: null,
    isMine: false,
    ...overrides,
  };
}

describe('groupIncidentsForMap', () => {
  it('zwraca pojedynczą pinezkę dla jednego zgłoszenia na przystanku', () => {
    const incident = makeIncident({ id: 'inc-1' });
    const markers = groupIncidentsForMap([incident]);

    expect(markers).toHaveLength(1);
    expect(markers[0]).toEqual({
      kind: 'single',
      key: 'inc-1',
      stopGroupId: 'stop-kaponiera',
      stopName: 'Rondo Kaponiera',
      coordinate: {
        latitude: incident.lat,
        longitude: incident.lon,
      },
      incident,
    });
  });

  it('łączy 2 zgłoszenia na tym samym przystanku w jedną pinezkę grupową z licznikiem 2', () => {
    const incidents = [
      makeIncident({ id: 'inc-1', createdAt: '2026-12-16T15:20:00+01:00' }),
      makeIncident({ id: 'inc-2', createdAt: '2026-12-16T15:21:00+01:00', category: 'crowding' }),
    ];

    const markers = groupIncidentsForMap(incidents);
    expect(markers).toHaveLength(1);
    const marker = markers[0]!;
    expect(marker.kind).toBe('group');
    if (marker.kind === 'group') {
      expect(marker.count).toBe(2);
      expect(marker.incidents.map((item) => item.id)).toEqual(['inc-1', 'inc-2']);
      expect(marker.stopName).toBe('Rondo Kaponiera');
    }
  });

  it('łączy 6 zgłoszeń na Rondzie Kaponiera w jedną czytelną pinezkę grupową z licznikiem 6', () => {
    const incidents = Array.from({ length: 6 }, (_, index) =>
      makeIncident({
        id: `inc-${index + 1}`,
        createdAt: `2026-12-16T15:2${index}:00+01:00`,
      }),
    );

    const markers = groupIncidentsForMap(incidents);
    // Zamiast 6 nakładających się pinezek przy startowym zoomie mamy 1 pinezkę grupową z licznikiem 6
    expect(markers).toHaveLength(1);
    const marker = markers[0]!;
    expect(marker.kind).toBe('group');
    if (marker.kind === 'group') {
      expect(marker.count).toBe(6);
      expect(marker.incidents).toHaveLength(6);
      expect(marker.incidents.map((item) => item.id)).toEqual([
        'inc-1',
        'inc-2',
        'inc-3',
        'inc-4',
        'inc-5',
        'inc-6',
      ]);
      expect(marker.coordinate).toEqual({
        latitude: 52.4079,
        longitude: 16.9125,
      });
    }
  });

  it('zachowuje stabilny klucz i kolejność niezależnie od kolejności wejściowej z API', () => {
    const a = makeIncident({ id: 'inc-a', createdAt: '2026-12-16T15:20:00+01:00' });
    const b = makeIncident({ id: 'inc-b', createdAt: '2026-12-16T15:22:00+01:00' });

    const first = groupIncidentsForMap([a, b]);
    const reversed = groupIncidentsForMap([b, a]);

    expect(first).toEqual(reversed);
  });

  it('zostawia osobne pinezki dla zgłoszeń z różnych przystanków', () => {
    const kaponiera = makeIncident({ id: 'inc-1', lat: 52.4079, lon: 16.9125 });
    const teatralny = makeIncident({
      id: 'inc-2',
      lat: 52.4119,
      lon: 16.9127,
      stopGroupId: 'stop-teatralny',
      stopName: 'Most Teatralny',
    });

    const markers = groupIncidentsForMap([kaponiera, teatralny]);
    expect(markers).toHaveLength(2);
    expect(markers.every((m) => m.kind === 'single')).toBe(true);
  });
});
