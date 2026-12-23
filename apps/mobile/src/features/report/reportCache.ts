import type { QueryClient } from '@tanstack/react-query';
import type { Incident, IncidentsResponse } from '@kanaralert/shared';
import {
  buildIncidentDetailQueryKey,
  filterIncidentsLocally,
  type IncidentFilterState,
} from '../incidents/incidentFilters';

function extractFiltersFromQueryKey(queryKey: readonly unknown[]): IncidentFilterState | null {
  if (queryKey.length < 3 || queryKey[0] !== 'incidents' || queryKey[1] !== 'list') {
    return null;
  }
  const raw = queryKey[2];
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.categories)) {
    return null;
  }
  const line = typeof record.line === 'string' ? record.line : null;
  return {
    categories: record.categories as IncidentFilterState['categories'],
    line,
  };
}

/**
 * Natychmiast wstawia nowe zgłoszenie do cache'u listy zgłoszeń (z uwzględnieniem filtrów)
 * oraz inicjuje odświeżenie z serwera, aby autor od razu widział pinezkę na mapie.
 */
export function applyCreatedIncidentToCache(queryClient: QueryClient, created: Incident): void {
  queryClient.setQueryData<Incident>(buildIncidentDetailQueryKey(created.id), created);

  const cachedLists = queryClient.getQueriesData<IncidentsResponse>({
    queryKey: ['incidents', 'list'],
  });

  for (const [queryKey, prev] of cachedLists) {
    if (!prev) {
      continue;
    }
    const filters = extractFiltersFromQueryKey(queryKey);
    const matches = filters ? filterIncidentsLocally([created], filters).length > 0 : true;
    if (!matches) {
      continue;
    }
    const alreadyPresent = prev.incidents.some((item) => item.id === created.id);
    if (alreadyPresent) {
      continue;
    }
    queryClient.setQueryData<IncidentsResponse>(queryKey, {
      incidents: [created, ...prev.incidents],
    });
  }

  void queryClient.invalidateQueries({ queryKey: ['incidents', 'list'] });
}

/**
 * Natychmiast usuwa wycofane zgłoszenie z cache'u mapy/listy i odświeża listę z serwera,
 * dzięki czemu pinezka znika od razu.
 */
export function applyDeletedIncidentToCache(queryClient: QueryClient, incidentId: string): void {
  queryClient.setQueriesData<IncidentsResponse>({ queryKey: ['incidents', 'list'] }, (prev) => {
    if (!prev) {
      return prev;
    }
    return {
      incidents: prev.incidents.filter((item) => item.id !== incidentId),
    };
  });

  queryClient.setQueryData<Incident | undefined>(buildIncidentDetailQueryKey(incidentId), (prev) =>
    prev ? { ...prev, status: 'withdrawn' } : prev,
  );

  void queryClient.invalidateQueries({ queryKey: ['incidents', 'list'] });
}
