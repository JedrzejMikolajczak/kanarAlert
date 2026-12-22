import { MOBILE_TEXTS } from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../../api/errors';
import { createPendingActionStore } from './pendingAction';

describe('createPendingActionStore', () => {
  it('wykonuje oczekującą akcję dokładnie raz po zalogowaniu/rejestracji', async () => {
    const store = createPendingActionStore();
    const run = vi.fn(async () => {});
    const onSuccess = vi.fn();

    store.setPending({ label: 'Potwierdzenie zgłoszenia', run, onSuccess });
    expect(store.getSnapshot()).toMatchObject({
      hasPending: true,
      label: 'Potwierdzenie zgłoszenia',
      isRunning: false,
      lastError: null,
    });

    const first = await store.consumeAndRun();
    const second = await store.consumeAndRun();

    expect(first).toEqual({ executed: true, ok: true });
    expect(second).toEqual({ executed: false });
    expect(run).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toMatchObject({
      hasPending: false,
      label: null,
      isRunning: false,
      lastError: null,
    });
  });

  it('chroni przed podwójnym dotknięciem i równoległym wywołaniem consumeAndRun', async () => {
    const store = createPendingActionStore();
    const firstActionRun = vi.fn(async () => {});
    let finishRun!: () => void;
    const secondActionRun = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRun = resolve;
        }),
    );

    // Podwójne dotknięcie przed otwarciem ekranu logowania nadpisuje pojedynczy slot w pamięci
    store.setPending({ label: 'Głos 1', run: firstActionRun });
    store.setPending({ label: 'Głos 2', run: secondActionRun });

    // Dwa równoległe wywołania consumeAndRun uruchamiają akcję tylko raz
    const p1 = store.consumeAndRun();
    const p2 = store.consumeAndRun();

    expect(store.getSnapshot().isRunning).toBe(true);
    finishRun();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ executed: true, ok: true });
    expect(r2).toEqual({ executed: false });
    expect(firstActionRun).not.toHaveBeenCalled();
    expect(secondActionRun).toHaveBeenCalledTimes(1);
  });

  it('kasuje oczekującą akcję po rezygnacji z logowania', async () => {
    const store = createPendingActionStore();
    const run = vi.fn(async () => {});

    store.setPending({ label: 'Dodanie zgłoszenia', run });
    store.cancelPending();

    expect(store.getSnapshot().hasPending).toBe(false);
    const result = await store.consumeAndRun();
    expect(result).toEqual({ executed: false });
    expect(run).not.toHaveBeenCalled();
  });

  it('przy błędzie akcji zapisuje komunikat, wywołuje onError i nie ponawia akcji sama', async () => {
    const store = createPendingActionStore();
    const apiError = new ApiClientError({
      kind: 'api',
      status: 403,
      code: 'BLOCKED',
      message: 'To konto zostało zablokowane.',
    });
    const run = vi.fn(async () => {
      throw apiError;
    });
    const onError = vi.fn();

    store.setPending({ label: 'Potwierdzenie zgłoszenia', run, onError });
    const result = await store.consumeAndRun();

    expect(result).toEqual({ executed: true, ok: false, error: apiError });
    expect(run).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(apiError);
    expect(store.getSnapshot()).toMatchObject({
      hasPending: false,
      isRunning: false,
      lastError: `${MOBILE_TEXTS.auth.pendingActionFailedPrefix} To konto zostało zablokowane.`,
    });

    // Kolejne wywołanie nie ponawia nieudanej akcji
    const retry = await store.consumeAndRun();
    expect(retry).toEqual({ executed: false });
    expect(run).toHaveBeenCalledTimes(1);

    store.clearError();
    expect(store.getSnapshot().lastError).toBeNull();
  });

  it('przy błędzie akcji zalogowanego (runImmediate) nie dodaje przedrostka po zalogowaniu', async () => {
    const store = createPendingActionStore();
    const apiError = new ApiClientError({
      kind: 'api',
      status: 403,
      code: 'BLOCKED',
      message: 'To konto zostało zablokowane.',
    });
    const run = vi.fn(async () => {
      throw apiError;
    });
    const onError = vi.fn();

    const result = await store.runImmediate({
      key: 'vote:inc-01',
      label: 'Potwierdzenie zgłoszenia',
      run,
      onError,
    });

    expect(result).toEqual({ status: 'executed', ok: false, error: apiError });
    expect(onError).toHaveBeenCalledWith(apiError);
    expect(store.getSnapshot().lastError).toBe('To konto zostało zablokowane.');
    expect(store.getSnapshot().lastError).not.toContain(
      MOBILE_TEXTS.auth.pendingActionFailedPrefix,
    );
  });
});
