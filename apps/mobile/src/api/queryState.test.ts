import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { MOBILE_TEXTS, PUBLIC_ENDPOINT_MOCKS, type ConfigResponse } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from './errors';
import {
  INITIAL_STICKY_QUERY_MEMORY,
  reduceStickyQueryState,
  type StickyQueryMemory,
  type StickyQuerySnapshot,
} from './queryState';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function classifyScreen(snapshot: StickyQuerySnapshot<ConfigResponse>) {
  if (snapshot.isInitialLoading && !snapshot.data) {
    return 'LoadingState';
  }
  if (snapshot.error && !snapshot.data) {
    return 'ErrorState';
  }
  return 'Data';
}

describe('reduceStickyQueryState z QueryObserver (sekwencja: błąd -> ponowienie -> błąd -> sukces)', () => {
  it('utrzymuje ErrorState i hasSettledOnce=true podczas automatycznych/ręcznych ponowień aż do sukcesu', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const attempt1 = deferred<ConfigResponse>();
    const attempt2 = deferred<ConfigResponse>();
    const attempt3 = deferred<ConfigResponse>();
    let callCount = 0;

    const observer = new QueryObserver<ConfigResponse>(queryClient, {
      queryKey: ['config'],
      queryFn: () => {
        callCount += 1;
        if (callCount === 1) return attempt1.promise;
        if (callCount === 2) return attempt2.promise;
        return attempt3.promise;
      },
    });

    let memory: StickyQueryMemory = INITIAL_STICKY_QUERY_MEMORY;
    let current!: StickyQuerySnapshot<ConfigResponse>;
    const observedScreens: string[] = [];
    const settledHistory: boolean[] = [];

    const sync = () => {
      const res = observer.getCurrentResult();
      const next = reduceStickyQueryState(memory, {
        data: res.data,
        isPending: res.isPending,
        isFetching: res.isFetching,
        error: res.error,
      });
      memory = next.memory;
      current = next.snapshot;
      observedScreens.push(classifyScreen(current));
      settledHistory.push(current.hasSettledOnce);
    };

    const unsubscribe = observer.subscribe(() => {
      sync();
    });
    sync();

    // 1. Pierwsze ładowanie -> LoadingState, hasSettledOnce = false
    expect(classifyScreen(current)).toBe('LoadingState');
    expect(current.hasSettledOnce).toBe(false);

    // 2. Pierwszy błąd -> ErrorState, hasSettledOnce = true
    const netErr1 = new ApiClientError({ kind: 'network', message: MOBILE_TEXTS.errors.network });
    attempt1.reject(netErr1);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 10));

    expect(classifyScreen(current)).toBe('ErrorState');
    expect(current.error).toBe(netErr1);
    expect(current.isRetrying).toBe(false);
    expect(current.hasSettledOnce).toBe(true);

    // 3. Ponowne pobranie w toku: surowy QueryObserver wraca do status='pending' i error=null,
    //    ale sticky state nadal trzyma ErrorState i hasSettledOnce=true!
    const refetch2Promise = observer.refetch();
    await Promise.resolve();

    const rawDuringRefetch = observer.getCurrentResult();
    expect(rawDuringRefetch.isPending).toBe(true);
    expect(rawDuringRefetch.error).toBeNull();

    expect(classifyScreen(current)).toBe('ErrorState');
    expect(current.isInitialLoading).toBe(false);
    expect(current.isRetrying).toBe(true);
    expect(current.error).toBe(netErr1);
    expect(current.hasSettledOnce).toBe(true);

    // 4. Ponowne pobranie kończy się kolejnym błędem -> nadal ErrorState
    const netErr2 = new ApiClientError({ kind: 'timeout', message: MOBILE_TEXTS.errors.timeout });
    attempt2.reject(netErr2);
    await refetch2Promise;

    expect(classifyScreen(current)).toBe('ErrorState');
    expect(current.error).toBe(netErr2);
    expect(current.isRetrying).toBe(false);
    expect(current.hasSettledOnce).toBe(true);

    // 5. Kolejne ponowienie kończy się sukcesem -> przejście do danych
    const refetch3Promise = observer.refetch();
    await Promise.resolve();
    expect(classifyScreen(current)).toBe('ErrorState');
    expect(current.isRetrying).toBe(true);

    attempt3.resolve(PUBLIC_ENDPOINT_MOCKS.config);
    await refetch3Promise;

    expect(classifyScreen(current)).toBe('Data');
    expect(current.data).toEqual(PUBLIC_ENDPOINT_MOCKS.config);
    expect(current.error).toBeNull();
    expect(current.isInitialLoading).toBe(false);
    expect(current.isRetrying).toBe(false);
    expect(current.hasSettledOnce).toBe(true);

    // Po pierwszym błędzie ekran nigdy nie wrócił do LoadingState, a hasSettledOnce nigdy nie wróciło do false
    const firstErrorIdx = observedScreens.indexOf('ErrorState');
    expect(firstErrorIdx).toBeGreaterThan(0);
    expect(observedScreens.slice(firstErrorIdx)).not.toContain('LoadingState');
    expect(settledHistory.slice(firstErrorIdx).every(Boolean)).toBe(true);

    unsubscribe();
    queryClient.clear();
  });
});
