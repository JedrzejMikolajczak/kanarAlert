import fs from 'node:fs';
import path from 'node:path';
import { mockIncidents } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  buildIncidentDetailQueryKey,
  buildIncidentsQuery,
  buildIncidentsQueryKey,
  clearIncidentFilters,
  filterIncidentsLocally,
  hasActiveIncidentFilters,
  INITIAL_INCIDENT_FILTERS,
  setLineFilter,
  toggleCategoryFilter,
} from './incidentFilters';

describe('incidentFilters', () => {
  it('łączy wiele kategorii i filtr linii (AND) oraz buduje stabilny klucz zapytania', () => {
    let state = INITIAL_INCIDENT_FILTERS;
    expect(hasActiveIncidentFilters(state)).toBe(false);
    expect(buildIncidentsQuery(state)).toEqual({});

    state = toggleCategoryFilter(state, 'crowding');
    state = toggleCategoryFilter(state, 'ticket_control');
    state = setLineFilter(state, ' 5 ');

    expect(hasActiveIncidentFilters(state)).toBe(true);
    // Kolejność kategorii jest kanoniczna (z CATEGORY_IDS)
    expect(buildIncidentsQuery(state)).toEqual({
      category: ['ticket_control', 'crowding'],
      line: '5',
    });

    const key = buildIncidentsQueryKey(state);
    expect(key[0]).toBe('incidents');
    expect(buildIncidentDetailQueryKey('inc-01')[0]).toBe('incident');
  });

  it('odznacza kategorię przy ponownym kliknięciu i czyści wszystkie filtry', () => {
    let state = toggleCategoryFilter(INITIAL_INCIDENT_FILTERS, 'breakdown');
    state = setLineFilter(state, '12');
    state = toggleCategoryFilter(state, 'breakdown');

    expect(state).toEqual({ categories: [], line: '12' });
    expect(hasActiveIncidentFilters(state)).toBe(true);

    const cleared = clearIncidentFilters();
    expect(cleared).toEqual(INITIAL_INCIDENT_FILTERS);
    expect(hasActiveIncidentFilters(cleared)).toBe(false);
  });

  it('filtruje lokalnie według kategorii i linii jednocześnie', () => {
    const incidents = mockIncidents.incidents;
    const onlyControlAndBreakdown = filterIncidentsLocally(incidents, {
      categories: ['ticket_control', 'breakdown'],
      line: null,
    });
    expect(onlyControlAndBreakdown.map((item) => item.id)).toEqual(['inc-01', 'inc-02']);

    const combined = filterIncidentsLocally(incidents, {
      categories: ['ticket_control', 'breakdown'],
      line: '12',
    });
    expect(combined.map((item) => item.id)).toEqual(['inc-02']);

    const emptyMatch = filterIncidentsLocally(incidents, {
      categories: ['ticket_control'],
      line: '999',
    });
    expect(emptyMatch).toEqual([]);
  });

  it('w pasku filtrów aktywna linia jest pokazana raz (osobne pole dotyku do usunięcia, bez duplikatu w pigułkach)', () => {
    const filterBarSource = fs.readFileSync(path.join(__dirname, 'IncidentFilterBar.tsx'), 'utf8');
    expect(filterBarSource).toContain('activeLineClearButton');
    expect(filterBarSource).toContain('filterClearLinePrefix');
    // Pasek pigułek pokazuje tylko kategorie, bez powtarzania filtra linii
    expect(filterBarSource).not.toContain('filters.line ? (\n              <Pressable');
    expect(filterBarSource).not.toContain(
      '`${MOBILE_TEXTS.map.filterLinePrefix} ${filters.line}`\n                </Text>',
    );
  });
});
