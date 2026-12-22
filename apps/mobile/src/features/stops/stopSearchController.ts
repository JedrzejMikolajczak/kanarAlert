import type { StopGroup, StopsResponse } from '@kanaralert/shared';

export const STOP_SEARCH_DEBOUNCE_MS = 250;
export const DEFAULT_STOP_SEARCH_LIMIT = 10;

export type StopSearchState = {
  readonly query: string;
  readonly debouncedQuery: string;
  readonly stops: readonly StopGroup[];
  readonly isLoading: boolean;
  readonly error: unknown;
  readonly hasSearched: boolean;
};

export type StopSearchFetcher = (query: string, limit: number) => Promise<StopsResponse>;

export type StopSearchControllerOptions = {
  searchStops: StopSearchFetcher;
  debounceMs?: number;
  limit?: number;
  minQueryLength?: number;
};

export type StopSearchController = {
  getState: () => StopSearchState;
  subscribe: (listener: (state: StopSearchState) => void) => () => void;
  setQuery: (query: string) => void;
  clear: () => void;
  retry: () => void;
  dispose: () => void;
};

const INITIAL_STATE: StopSearchState = {
  query: '',
  debouncedQuery: '',
  stops: [],
  isLoading: false,
  error: null,
  hasSearched: false,
};

/**
 * Kontroler wyszukiwania przystanków z opóźnieniem (domyślnie 250 ms) i ochroną przed
 * wyścigiem zapytań: spóźniona odpowiedź dla starszej frazy jest ignorowana.
 */
export function createStopSearchController(
  options: StopSearchControllerOptions,
): StopSearchController {
  const debounceMs = options.debounceMs ?? STOP_SEARCH_DEBOUNCE_MS;
  const limit = options.limit ?? DEFAULT_STOP_SEARCH_LIMIT;
  const minQueryLength = options.minQueryLength ?? 1;

  let state: StopSearchState = INITIAL_STATE;
  let requestSeq = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const listeners = new Set<(next: StopSearchState) => void>();

  function emit(next: StopSearchState) {
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  }

  function clearPendingTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function executeSearch(trimmedQuery: string) {
    if (disposed) {
      return;
    }
    const mySeq = ++requestSeq;
    emit({
      ...state,
      debouncedQuery: trimmedQuery,
      isLoading: true,
      error: null,
    });

    options.searchStops(trimmedQuery, limit).then(
      (response) => {
        if (disposed || mySeq !== requestSeq) {
          return;
        }
        emit({
          ...state,
          debouncedQuery: trimmedQuery,
          stops: response.stops,
          isLoading: false,
          error: null,
          hasSearched: true,
        });
      },
      (error: unknown) => {
        if (disposed || mySeq !== requestSeq) {
          return;
        }
        emit({
          ...state,
          debouncedQuery: trimmedQuery,
          stops: [],
          isLoading: false,
          error,
          hasSearched: true,
        });
      },
    );
  }

  function setQuery(query: string) {
    if (disposed) {
      return;
    }
    clearPendingTimer();

    const trimmed = query.trim();
    if (trimmed.length < minQueryLength) {
      // Unieważnij ewentualne zapytania w locie, aby nie nadpisały wyczyszczonego pola.
      requestSeq += 1;
      emit({
        query,
        debouncedQuery: '',
        stops: [],
        isLoading: false,
        error: null,
        hasSearched: false,
      });
      return;
    }

    // Unieważnij poprzednie zapytania w locie od razu po zmianie frazy.
    requestSeq += 1;
    emit({
      ...state,
      query,
      isLoading: true,
      error: null,
    });

    if (debounceMs <= 0) {
      executeSearch(trimmed);
      return;
    }

    timer = setTimeout(() => {
      timer = null;
      executeSearch(trimmed);
    }, debounceMs);
  }

  function retry() {
    if (disposed) {
      return;
    }
    clearPendingTimer();
    const trimmed = state.query.trim();
    if (trimmed.length < minQueryLength) {
      return;
    }
    executeSearch(trimmed);
  }

  function clear() {
    setQuery('');
  }

  function dispose() {
    disposed = true;
    clearPendingTimer();
    requestSeq += 1;
    listeners.clear();
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setQuery,
    clear,
    retry,
    dispose,
  };
}
