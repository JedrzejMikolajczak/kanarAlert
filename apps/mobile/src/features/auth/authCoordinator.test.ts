import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient } from '../../api/mockClient';
import { createAuthCoordinator } from './authCoordinator';
import { createPendingActionStore } from './pendingAction';
import { createSessionStore } from './sessionStore';
import { createMemoryTokenStorage } from './tokenStorage';

function createHarness(options: { initialToken?: string | null; authFlowActive?: boolean } = {}) {
  const tokenStorage = createMemoryTokenStorage(options.initialToken ?? null);
  const pendingActionStore = createPendingActionStore();
  let storeRef: ReturnType<typeof createSessionStore> | null = null;

  const client = createMockApiClient({
    getToken: () => storeRef?.getToken() ?? null,
  });

  storeRef = createSessionStore({
    client,
    tokenStorage,
    onSessionCleared: () => {
      pendingActionStore.cancelPending();
    },
  });

  let authFlowActive = options.authFlowActive ?? false;
  const openAuthScreen = vi.fn(() => {
    authFlowActive = true;
  });
  const closeAuthScreen = vi.fn(() => {
    authFlowActive = false;
  });

  const coordinator = createAuthCoordinator({
    sessionStore: storeRef,
    pendingActionStore,
    openAuthScreen,
    closeAuthScreen,
    isAuthFlowActive: () => authFlowActive,
  });

  return {
    sessionStore: storeRef,
    pendingActionStore,
    coordinator,
    openAuthScreen,
    closeAuthScreen,
    setAuthFlowActive: (active: boolean) => {
      authFlowActive = active;
    },
  };
}

describe('createAuthCoordinator (requireAuth i completeAuthFlow)', () => {
  it('podwójne dotknięcie zalogowanego (ten sam key) odrzuca duplikat i nie zostawia akcji w pamięci', async () => {
    const { sessionStore, pendingActionStore, coordinator, setAuthFlowActive, closeAuthScreen } =
      createHarness({ initialToken: 'tok-ania' });
    await sessionStore.hydrate();

    let finishFirst!: () => void;
    const run = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );

    const firstPromise = coordinator.requireAuth({ key: 'report', label: 'Zgłoszenie', run });
    const secondResult = await coordinator.requireAuth({ key: 'report', label: 'Zgłoszenie', run });

    expect(secondResult).toBe('ignored_duplicate');
    expect(pendingActionStore.getSnapshot().hasPending).toBe(false);

    finishFirst();
    expect(await firstPromise).toBe('executed');
    expect(run).toHaveBeenCalledTimes(1);
    expect(pendingActionStore.getSnapshot().hasPending).toBe(false);

    // Późniejsze niezwiązane wygaśnięcie i ponowne logowanie nie może uruchomić starej akcji
    await sessionStore.handleUnauthorized('tok-ania');
    setAuthFlowActive(true);
    await sessionStore.login({ email: 'ania@kanaralert.test', password: 'Password123!' });
    coordinator.completeAuthFlow();

    expect(closeAuthScreen).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('dwie różne akcje zalogowanego (różne key lub bez key) wykonują się obie bez gubienia drugiej', async () => {
    const { sessionStore, pendingActionStore, coordinator } = createHarness({
      initialToken: 'tok-ania',
    });
    await sessionStore.hydrate();

    let finishA!: () => void;
    let finishB!: () => void;
    const voteA = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishA = resolve;
        }),
    );
    const voteB = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishB = resolve;
        }),
    );

    const pA = coordinator.requireAuth({ key: 'vote:inc-A', run: voteA });
    const pB = coordinator.requireAuth({ key: 'vote:inc-B', run: voteB });

    expect(pendingActionStore.getSnapshot().hasPending).toBe(false);
    expect(voteA).toHaveBeenCalledTimes(1);
    expect(voteB).toHaveBeenCalledTimes(1);

    finishA();
    finishB();
    expect(await Promise.all([pA, pB])).toEqual(['executed', 'executed']);
    expect(pendingActionStore.getSnapshot().hasPending).toBe(false);
  });

  it('po wygaśnięciu sesji (401) gość wywołujący requireAuth otwiera ekran logowania i wykonuje akcję raz', async () => {
    const { sessionStore, pendingActionStore, coordinator, openAuthScreen, closeAuthScreen } =
      createHarness({ initialToken: 'tok-old' });
    await sessionStore.hydrate();

    // Nawet gdyby w pamięci była jakaś oczekująca akcja, 401 musi ją wyczyścić
    pendingActionStore.setPending({ label: 'Stara akcja', run: vi.fn(async () => {}) });
    await sessionStore.handleUnauthorized('tok-old');
    expect(pendingActionStore.getSnapshot().hasPending).toBe(false);

    const voteRun = vi.fn(async () => {});
    const res = await coordinator.requireAuth({
      key: 'vote:inc-01',
      label: 'Potwierdzenie zgłoszenia',
      run: voteRun,
    });

    expect(res).toBe('redirected');
    expect(openAuthScreen).toHaveBeenCalledTimes(1);
    expect(voteRun).not.toHaveBeenCalled();

    // Logowanie + completeAuthFlow wykonuje akcję dokładnie raz
    await sessionStore.login({ email: 'ania@kanaralert.test', password: 'Password123!' });
    const completed = coordinator.completeAuthFlow();

    expect(completed).toBe(true);
    expect(closeAuthScreen).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(voteRun).toHaveBeenCalledTimes(1));
  });

  it('completeAuthFlow nie nawiguje, gdy użytkownik opuścił przepływ logowania przed odpowiedzią serwera', async () => {
    const { sessionStore, pendingActionStore, coordinator, closeAuthScreen, setAuthFlowActive } =
      createHarness({ authFlowActive: true });

    const pendingRun = vi.fn(async () => {});
    pendingActionStore.setPending({ label: 'Głos', run: pendingRun });

    // Użytkownik klika „Anuluj” / cofa gestem w trakcie wysyłania formularza
    setAuthFlowActive(false);
    pendingActionStore.cancelPending();

    // Spóźniona odpowiedź logowania kończy się sukcesem
    await sessionStore.login({ email: 'ania@kanaralert.test', password: 'Password123!' });
    const completed = coordinator.completeAuthFlow();

    expect(completed).toBe(false);
    expect(closeAuthScreen).not.toHaveBeenCalled();
    expect(pendingRun).not.toHaveBeenCalled();
    expect(sessionStore.getSnapshot().status).toBe('authenticated');
  });
});
