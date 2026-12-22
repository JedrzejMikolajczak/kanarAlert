import type { StopGroup, StopsResponse } from '@kanaralert/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStopSearchController, STOP_SEARCH_DEBOUNCE_MS } from './stopSearchController';

function makeStop(id: string, name: string): StopGroup {
  return {
    id,
    name,
    lat: 52.408,
    lon: 16.912,
    lines: ['5', '12'],
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('stopSearchController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opóźnia zapytanie o 250 ms i scala szybkie wpisywanie', async () => {
    const searchStops = vi.fn<(q: string, limit: number) => Promise<StopsResponse>>(async (q) => ({
      stops: [makeStop(`id-${q}`, q)],
    }));

    const controller = createStopSearchController({ searchStops });
    controller.setQuery('s');
    vi.advanceTimersByTime(100);
    controller.setQuery('sr');
    vi.advanceTimersByTime(100);
    controller.setQuery('sroda');

    expect(searchStops).not.toHaveBeenCalled();
    expect(controller.getState().isLoading).toBe(true);

    vi.advanceTimersByTime(STOP_SEARCH_DEBOUNCE_MS - 1);
    expect(searchStops).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(searchStops).toHaveBeenCalledTimes(1);
    expect(searchStops).toHaveBeenCalledWith('sroda', 10);

    await vi.runAllTimersAsync();
    expect(controller.getState().isLoading).toBe(false);
    expect(controller.getState().stops).toHaveLength(1);
    expect(controller.getState().stops[0]?.name).toBe('sroda');
  });

  it('ignoruje spóźnioną odpowiedź dla starszej frazy (resolve i reject)', async () => {
    const first = createDeferred<StopsResponse>();
    const second = createDeferred<StopsResponse>();

    const searchStops = vi.fn<(q: string, limit: number) => Promise<StopsResponse>>();
    searchStops.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const controller = createStopSearchController({ searchStops, debounceMs: 250 });

    controller.setQuery('kaponiera');
    vi.advanceTimersByTime(250);
    expect(searchStops).toHaveBeenCalledWith('kaponiera', 10);

    controller.setQuery('sroda');
    vi.advanceTimersByTime(250);
    expect(searchStops).toHaveBeenCalledWith('sroda', 10);

    // Nowsza odpowiedź przychodzi pierwsza.
    second.resolve({ stops: [makeStop('sroda-1', 'Środa Wielkopolska')] });
    await Promise.resolve();
    await Promise.resolve();

    expect(controller.getState().stops.map((s) => s.id)).toEqual(['sroda-1']);
    expect(controller.getState().isLoading).toBe(false);

    // Spóźniona odpowiedź dla starszej frazy nie może nadpisać nowszych wyników.
    first.resolve({ stops: [makeStop('kap-1', 'Rondo Kaponiera')] });
    await Promise.resolve();
    await Promise.resolve();

    expect(controller.getState().stops.map((s) => s.id)).toEqual(['sroda-1']);
    expect(controller.getState().debouncedQuery).toBe('sroda');
    expect(controller.getState().error).toBeNull();
  });

  it('ignoruje spóźniony błąd dla starszej frazy', async () => {
    const first = createDeferred<StopsResponse>();
    const second = createDeferred<StopsResponse>();

    const searchStops = vi.fn<(q: string, limit: number) => Promise<StopsResponse>>();
    searchStops.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const controller = createStopSearchController({ searchStops, debounceMs: 250 });

    controller.setQuery('stara');
    vi.advanceTimersByTime(250);

    controller.setQuery('nowa');
    vi.advanceTimersByTime(250);

    second.resolve({ stops: [makeStop('nowa-1', 'Nowa')] });
    await Promise.resolve();
    await Promise.resolve();

    first.reject(new Error('network error'));
    await Promise.resolve();
    await Promise.resolve();

    expect(controller.getState().error).toBeNull();
    expect(controller.getState().stops.map((s) => s.id)).toEqual(['nowa-1']);
  });

  it('wyczyszczenie pola unieważnia zapytanie w locie', async () => {
    const inflight = createDeferred<StopsResponse>();
    const searchStops = vi.fn(() => inflight.promise);

    const controller = createStopSearchController({ searchStops, debounceMs: 250 });
    controller.setQuery('rondo');
    vi.advanceTimersByTime(250);

    controller.clear();
    expect(controller.getState().query).toBe('');
    expect(controller.getState().stops).toEqual([]);
    expect(controller.getState().isLoading).toBe(false);

    inflight.resolve({ stops: [makeStop('kap', 'Rondo Kaponiera')] });
    await Promise.resolve();
    await Promise.resolve();

    expect(controller.getState().stops).toEqual([]);
    expect(controller.getState().hasSearched).toBe(false);
  });
});
