import {
  INITIAL_STICKY_QUERY_MEMORY,
  reduceStickyQueryState,
  type QueryStateInput,
  type StickyQueryMemory,
  type StickyQuerySnapshot,
} from '../../api/queryState';

/**
 * Opcje zapytania POST /v1/plan: wyniki nie mogą się same przeładowywać
 * przy powrocie z tła lub odzyskaniu sieci, żeby nie podmieniać ID otwartego połączenia.
 */
export const PLAN_QUERY_OPTIONS = {
  staleTime: Infinity,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchOnMount: false,
  refetchInterval: false,
} as const;

export type ScopedStickyQueryMemory = {
  readonly scopeKey: number;
  readonly sticky: StickyQueryMemory;
};

export const INITIAL_SCOPED_STICKY_MEMORY: ScopedStickyQueryMemory = {
  scopeKey: 0,
  sticky: INITIAL_STICKY_QUERY_MEMORY,
};

/**
 * Zachowuje błąd podczas ponowień tego samego wyszukiwania (`scopeKey`),
 * ale resetuje go natychmiast przy rozpoczęciu nowego wyszukiwania.
 */
export function reduceScopedStickyQueryState<TData>(
  memory: ScopedStickyQueryMemory,
  scopeKey: number,
  input: QueryStateInput<TData>,
): { memory: ScopedStickyQueryMemory; snapshot: StickyQuerySnapshot<TData> } {
  const baseSticky = memory.scopeKey === scopeKey ? memory.sticky : INITIAL_STICKY_QUERY_MEMORY;
  const { memory: nextSticky, snapshot } = reduceStickyQueryState(baseSticky, input);
  return {
    memory: { scopeKey, sticky: nextSticky },
    snapshot,
  };
}
