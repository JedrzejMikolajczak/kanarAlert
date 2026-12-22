import { mockIncidents } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { resolveIncidentsViewState } from './incidentViewState';

describe('resolveIncidentsViewState', () => {
  it('nie pokazuje fałszywego „Brak zgłoszeń” ani „Lista (0)” w trakcie ładowania nowego filtra lub po logowaniu', () => {
    const loadingNewKey = resolveIncidentsViewState({
      data: undefined,
      isPending: true,
      isFetching: true,
      error: null,
    });

    expect(loadingNewKey.isLoading).toBe(true);
    expect(loadingNewKey.showEmptyState).toBe(false);
    expect(loadingNewKey.showListCount).toBe(false);
    expect(loadingNewKey.showErrorState).toBe(false);
    expect(loadingNewKey.incidents).toEqual([]);
  });

  it('pokazuje stan pusty dopiero gdy zapytanie zwróciło pustą listę', () => {
    const emptyResolved = resolveIncidentsViewState({
      data: { incidents: [] },
      isPending: false,
      isFetching: false,
      error: null,
    });

    expect(emptyResolved.isLoading).toBe(false);
    expect(emptyResolved.showEmptyState).toBe(true);
    expect(emptyResolved.showListCount).toBe(true);
    expect(emptyResolved.incidents).toEqual([]);
  });

  it('zachowuje ostatnie dane i pokazuje baner przy błędzie pollingu', () => {
    const stale = resolveIncidentsViewState({
      data: mockIncidents,
      isPending: false,
      isFetching: false,
      error: new Error('network'),
    });

    expect(stale.isLoading).toBe(false);
    expect(stale.showStaleBanner).toBe(true);
    expect(stale.showErrorState).toBe(false);
    expect(stale.showEmptyState).toBe(false);
    expect(stale.incidents).toHaveLength(mockIncidents.incidents.length);
  });

  it('pokazuje ekran błędu gdy brak danych i wystąpił błąd', () => {
    const errorState = resolveIncidentsViewState({
      data: undefined,
      isPending: false,
      isFetching: false,
      error: new Error('network'),
    });

    expect(errorState.isLoading).toBe(false);
    expect(errorState.showErrorState).toBe(true);
    expect(errorState.showEmptyState).toBe(false);
    expect(errorState.showListCount).toBe(false);
  });
});
