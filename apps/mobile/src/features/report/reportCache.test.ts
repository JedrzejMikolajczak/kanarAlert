import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { Incident, IncidentsResponse } from '@kanaralert/shared';
import { buildIncidentDetailQueryKey, buildIncidentsQueryKey } from '../incidents/incidentFilters';
import { applyCreatedIncidentToCache, applyDeletedIncidentToCache } from './reportCache';

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'inc-new-1',
    lat: 52.4083,
    lon: 16.9125,
    category: 'ticket_control',
    line: '5',
    stopGroupId: 'sg-kaponiera',
    stopName: 'Rondo Kaponiera',
    createdAt: '2026-12-16T15:30:00+01:00',
    expiresAt: '2026-12-16T15:50:00+01:00',
    status: 'active',
    confirms: 0,
    rejects: 0,
    myVote: null,
    isMine: true,
    ...overrides,
  };
}

describe('reportCache', () => {
  it('dodaje nowe zgłoszenie od razu do pasujących list i usuwa je po wycofaniu', () => {
    const queryClient = new QueryClient();
    const allKey = buildIncidentsQueryKey({ categories: [], line: null });
    const controlKey = buildIncidentsQueryKey({ categories: ['ticket_control'], line: '5' });
    const otherKey = buildIncidentsQueryKey({ categories: ['breakdown'], line: null });

    queryClient.setQueryData<IncidentsResponse>(allKey, { incidents: [] });
    queryClient.setQueryData<IncidentsResponse>(controlKey, { incidents: [] });
    queryClient.setQueryData<IncidentsResponse>(otherKey, { incidents: [] });

    const created = makeIncident();
    applyCreatedIncidentToCache(queryClient, created);

    expect(queryClient.getQueryData<IncidentsResponse>(allKey)?.incidents).toHaveLength(1);
    expect(queryClient.getQueryData<IncidentsResponse>(controlKey)?.incidents).toHaveLength(1);
    expect(queryClient.getQueryData<IncidentsResponse>(otherKey)?.incidents).toHaveLength(0);
    expect(queryClient.getQueryData<Incident>(buildIncidentDetailQueryKey(created.id))?.id).toBe(
      created.id,
    );

    applyDeletedIncidentToCache(queryClient, created.id);

    expect(queryClient.getQueryData<IncidentsResponse>(allKey)?.incidents).toHaveLength(0);
    expect(queryClient.getQueryData<IncidentsResponse>(controlKey)?.incidents).toHaveLength(0);
    expect(
      queryClient.getQueryData<Incident>(buildIncidentDetailQueryKey(created.id))?.status,
    ).toBe('withdrawn');
  });
});
