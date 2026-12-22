import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../../api';
import {
  createStopSearchController,
  DEFAULT_STOP_SEARCH_LIMIT,
  STOP_SEARCH_DEBOUNCE_MS,
  type StopSearchController,
  type StopSearchState,
} from './stopSearchController';

export type UseStopSearchOptions = {
  limit?: number;
  debounceMs?: number;
  minQueryLength?: number;
};

export type UseStopSearchResult = StopSearchState & {
  setQuery: (query: string) => void;
  clear: () => void;
  retry: () => void;
};

/**
 * Wspólny hook wyszukiwania przystanków (T15 Planer, T16 Odjazdy, T19 Zgłaszanie).
 * Opóźnia zapytania o 250 ms i odrzuca spóźnione odpowiedzi dla starszych fraz.
 */
export function useStopSearch(options: UseStopSearchOptions = {}): UseStopSearchResult {
  const { client } = useApi();
  const limit = options.limit ?? DEFAULT_STOP_SEARCH_LIMIT;
  const debounceMs = options.debounceMs ?? STOP_SEARCH_DEBOUNCE_MS;
  const minQueryLength = options.minQueryLength ?? 1;

  const controllerRef = useRef<StopSearchController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createStopSearchController({
      searchStops: (q, lim) => client.getStops({ q, limit: lim }),
      debounceMs,
      limit,
      minQueryLength,
    });
  }

  const [state, setState] = useState<StopSearchState>(() => controllerRef.current!.getState());

  useEffect(() => {
    const controller = createStopSearchController({
      searchStops: (q, lim) => client.getStops({ q, limit: lim }),
      debounceMs,
      limit,
      minQueryLength,
    });
    const previousQuery = controllerRef.current?.getState().query ?? '';
    controllerRef.current?.dispose();
    controllerRef.current = controller;

    const unsubscribe = controller.subscribe(setState);
    if (previousQuery.length > 0) {
      controller.setQuery(previousQuery);
    } else {
      setState(controller.getState());
    }

    return () => {
      unsubscribe();
      controller.dispose();
    };
  }, [client, debounceMs, limit, minQueryLength]);

  const setQuery = useCallback((query: string) => {
    controllerRef.current?.setQuery(query);
  }, []);

  const clear = useCallback(() => {
    controllerRef.current?.clear();
  }, []);

  const retry = useCallback(() => {
    controllerRef.current?.retry();
  }, []);

  return {
    ...state,
    setQuery,
    clear,
    retry,
  };
}
