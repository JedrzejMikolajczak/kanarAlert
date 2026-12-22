import {
  CATEGORY_IDS,
  type CategoryId,
  type Incident,
  type IncidentsQuery,
} from '@kanaralert/shared';

export type IncidentFilterState = {
  categories: CategoryId[];
  line: string | null;
};

export const INITIAL_INCIDENT_FILTERS: IncidentFilterState = {
  categories: [],
  line: null,
};

function sortCategories(categories: readonly CategoryId[]): CategoryId[] {
  const unique = new Set(categories);
  return CATEGORY_IDS.filter((id) => unique.has(id));
}

export function toggleCategoryFilter(
  filters: IncidentFilterState,
  categoryId: CategoryId,
): IncidentFilterState {
  const exists = filters.categories.includes(categoryId);
  const nextCategories = exists
    ? filters.categories.filter((item) => item !== categoryId)
    : sortCategories([...filters.categories, categoryId]);

  return {
    ...filters,
    categories: nextCategories,
  };
}

export function setLineFilter(
  filters: IncidentFilterState,
  line: string | null,
): IncidentFilterState {
  const trimmed = line?.trim() ?? '';
  return {
    ...filters,
    line: trimmed.length > 0 ? trimmed : null,
  };
}

export function clearIncidentFilters(): IncidentFilterState {
  return {
    categories: [],
    line: null,
  };
}

export function hasActiveIncidentFilters(filters: IncidentFilterState): boolean {
  return filters.categories.length > 0 || filters.line !== null;
}

export function buildIncidentsQuery(filters: IncidentFilterState): IncidentsQuery {
  const query: IncidentsQuery = {};
  const sorted = sortCategories(filters.categories);
  if (sorted.length > 0) {
    query.category = sorted;
  }
  if (filters.line !== null) {
    query.line = filters.line;
  }
  return query;
}

/**
 * Klucz zapytania zawsze zaczyna się od `'incidents'`,
 * dzięki czemu wylogowanie/logowanie czyści `myVote` i `isMine` (T17).
 */
export function buildIncidentsQueryKey(filters: IncidentFilterState) {
  const sorted = sortCategories(filters.categories);
  return ['incidents', 'list', { categories: sorted, line: filters.line }] as const;
}

export function buildIncidentDetailQueryKey(incidentId: string) {
  return ['incident', 'detail', incidentId] as const;
}

export function filterIncidentsLocally(
  incidents: readonly Incident[],
  filters: IncidentFilterState,
): Incident[] {
  const categorySet = filters.categories.length > 0 ? new Set(filters.categories) : null;

  return incidents.filter((incident) => {
    if (categorySet && !categorySet.has(incident.category)) {
      return false;
    }
    if (filters.line !== null && incident.line !== filters.line) {
      return false;
    }
    return true;
  });
}
