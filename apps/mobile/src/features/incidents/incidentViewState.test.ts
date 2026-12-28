import { mockIncidents } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { resolveIncidentsViewState, resolveStopSheetViewState } from './incidentViewState';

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

  it('przy zmianie filtra filtruje poprzednie dane lokalnie i nigdy nie udaje wyniku nowego filtra', () => {
    const allIncidents = mockIncidents.incidents;
    const onlyControls = resolveIncidentsViewState({
      data: undefined,
      isPending: true,
      isFetching: true,
      error: null,
      previousIncidents: allIncidents,
      filters: { categories: ['ticket_control'], line: null },
    });

    expect(onlyControls.isLoading).toBe(true);
    expect(onlyControls.showEmptyState).toBe(false);
    expect(onlyControls.showListCount).toBe(false);
    expect(onlyControls.incidents.length).toBeGreaterThan(0);
    expect(onlyControls.incidents.every((item) => item.category === 'ticket_control')).toBe(true);

    // Filtr bez dopasowań w poprzednich danych -> nadal ładowanie, nigdy pusty wynik przed odpowiedzią
    const unmatchedWhileLoading = resolveIncidentsViewState({
      data: undefined,
      isPending: true,
      isFetching: true,
      error: null,
      previousIncidents: allIncidents,
      filters: { categories: [], line: '999' },
    });

    expect(unmatchedWhileLoading.isLoading).toBe(true);
    expect(unmatchedWhileLoading.showEmptyState).toBe(false);
    expect(unmatchedWhileLoading.showListCount).toBe(false);
    expect(unmatchedWhileLoading.incidents).toEqual([]);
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

describe('resolveStopSheetViewState', () => {
  it('nie pokazuje komunikatu o braku zgłoszeń w trakcie ładowania (zmiana filtra / logowanie)', () => {
    expect(
      resolveStopSheetViewState({
        incidents: [],
        isLoading: true,
        hasError: false,
      }),
    ).toEqual({ kind: 'loading', showCount: false });
  });

  it('pokazuje przefiltrowane zgłoszenia podczas ładowania bez przedwczesnego licznika', () => {
    expect(
      resolveStopSheetViewState({
        incidents: mockIncidents.incidents.slice(0, 1),
        isLoading: true,
        hasError: false,
      }),
    ).toEqual({ kind: 'list', showCount: false });
  });

  it('pokazuje stan błędu zamiast fałszywego „Brak aktywnych zgłoszeń”', () => {
    expect(
      resolveStopSheetViewState({
        incidents: [],
        isLoading: false,
        hasError: true,
      }),
    ).toEqual({ kind: 'error', showCount: false });
  });

  it('pokazuje pusty wynik i licznik (0) wyłącznie po udanej odpowiedzi bez zgłoszeń', () => {
    expect(
      resolveStopSheetViewState({
        incidents: [],
        isLoading: false,
        hasError: false,
      }),
    ).toEqual({ kind: 'empty', showCount: true });

    expect(
      resolveStopSheetViewState({
        incidents: mockIncidents.incidents.slice(0, 2),
        isLoading: false,
        hasError: false,
      }),
    ).toEqual({ kind: 'list', showCount: true });
  });
});
