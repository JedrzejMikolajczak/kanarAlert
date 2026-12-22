export type QueryStateInput<TData> = {
  readonly data: TData | undefined;
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly error: unknown;
};

export type StickyQuerySnapshot<TData> = {
  readonly data: TData | undefined;
  readonly isInitialLoading: boolean;
  readonly isRetrying: boolean;
  readonly error: unknown;
  readonly hasSettledOnce: boolean;
};

export type StickyQueryMemory = {
  readonly lastError: unknown;
  readonly hasSettledOnce: boolean;
};

export const INITIAL_STICKY_QUERY_MEMORY: StickyQueryMemory = {
  lastError: null,
  hasSettledOnce: false,
};

/**
 * TanStack Query v5 przy ponownym pobraniu zapytania bez danych (data === undefined)
 * tymczasowo ustawia status='pending' i error=null. Ta funkcja zachowuje ostatni błąd
 * do momentu otrzymania danych, dzięki czemu ekran nie wraca do LoadingState w każdym cyklu.
 */
export function reduceStickyQueryState<TData>(
  memory: StickyQueryMemory,
  input: QueryStateInput<TData>,
): { memory: StickyQueryMemory; snapshot: StickyQuerySnapshot<TData> } {
  if (input.data !== undefined) {
    return {
      memory: { lastError: null, hasSettledOnce: true },
      snapshot: {
        data: input.data,
        isInitialLoading: false,
        isRetrying: false,
        error: null,
        hasSettledOnce: true,
      },
    };
  }

  if (input.error != null) {
    return {
      memory: { lastError: input.error, hasSettledOnce: true },
      snapshot: {
        data: undefined,
        isInitialLoading: false,
        isRetrying: input.isFetching,
        error: input.error,
        hasSettledOnce: true,
      },
    };
  }

  if (memory.lastError != null) {
    return {
      memory,
      snapshot: {
        data: undefined,
        isInitialLoading: false,
        isRetrying: input.isFetching,
        error: memory.lastError,
        hasSettledOnce: true,
      },
    };
  }

  const hasSettledOnce = memory.hasSettledOnce || !input.isPending;
  return {
    memory: { lastError: null, hasSettledOnce },
    snapshot: {
      data: undefined,
      isInitialLoading: !hasSettledOnce && input.isPending,
      isRetrying: false,
      error: null,
      hasSettledOnce,
    },
  };
}
