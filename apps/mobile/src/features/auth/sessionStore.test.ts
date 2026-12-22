import { ERROR_MESSAGES, MOBILE_TEXTS, PUBLIC_ENDPOINT_MOCKS, type User } from '@kanaralert/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { createHttpApiClient } from '../../api/httpClient';
import { createMockApiClient } from '../../api/mockClient';
import { clearUserDependentQueries } from './queryCache';
import { createSessionStore } from './sessionStore';
import { createMemoryTokenStorage } from './tokenStorage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const USER_ANIA: User = {
  id: 'u-ania',
  email: 'ania@kanaralert.test',
  role: 'user',
  blocked: false,
};

const USER_BARTEK: User = {
  id: 'u-bartek',
  email: 'bartek@kanaralert.test',
  role: 'user',
  blocked: false,
};

describe('createSessionStore', () => {
  it('zapisuje token w magazynie i odtwarza sesję po restarcie aplikacji', async () => {
    const tokenStorage = createMemoryTokenStorage();

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (url.endsWith('/v1/auth/login')) {
        return jsonResponse({ token: 'tok-ania-1', user: USER_ANIA });
      }
      if (url.endsWith('/v1/auth/me') && auth === 'Bearer tok-ania-1') {
        return jsonResponse({ user: USER_ANIA });
      }
      return jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'Brak sesji' } }, 401);
    });

    // Pierwsze uruchomienie: logowanie
    let storeRef: ReturnType<typeof createSessionStore> | null = null;
    const client1 = createHttpApiClient({
      baseUrl: 'http://localhost:3000',
      fetchImpl: fetchMock,
      getToken: () => storeRef?.getToken() ?? null,
    });
    storeRef = createSessionStore({ client: client1, tokenStorage });

    await storeRef.login({ email: 'ania@kanaralert.test', password: 'Password123!' });
    expect(storeRef.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: USER_ANIA,
      hasToken: true,
    });
    expect(await tokenStorage.getToken()).toBe('tok-ania-1');

    // Symulacja restartu aplikacji: nowy store z tym samym tokenStorage
    let store2Ref: ReturnType<typeof createSessionStore> | null = null;
    const client2 = createHttpApiClient({
      baseUrl: 'http://localhost:3000',
      fetchImpl: fetchMock,
      getToken: () => store2Ref?.getToken() ?? null,
    });
    store2Ref = createSessionStore({ client: client2, tokenStorage });

    // Zanim hydrate() się skończy, getToken() wczyta token z tokenStorage
    const loadedToken = await store2Ref.getToken();
    expect(loadedToken).toBe('tok-ania-1');

    await store2Ref.hydrate();
    expect(store2Ref.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: USER_ANIA,
      hasToken: true,
      isHydrated: true,
    });
  });

  it('przy 401 usuwa token, pokazuje komunikat raz i ponawia publiczny odczyt jako gość', async () => {
    const tokenStorage = createMemoryTokenStorage('expired-token');
    const onSessionChanged = vi.fn();

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (url.endsWith('/v1/incidents')) {
        if (auth === 'Bearer expired-token') {
          return jsonResponse(
            { error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED } },
            401,
          );
        }
        return jsonResponse(PUBLIC_ENDPOINT_MOCKS.incidents);
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND } }, 404);
    });

    let storeRef: ReturnType<typeof createSessionStore> | null = null;
    const client = createHttpApiClient({
      baseUrl: 'http://localhost:3000',
      fetchImpl: fetchMock,
      getToken: () => storeRef?.getToken() ?? null,
      onUnauthorized: async (rejectedToken) => {
        await storeRef?.handleUnauthorized(rejectedToken);
      },
    });
    storeRef = createSessionStore({ client, tokenStorage, onSessionChanged });

    const notices: Array<string | null> = [];
    storeRef.subscribe((snap) => notices.push(snap.sessionNotice));

    // Dwa równoległe żądania ze starym tokenem -> oba dostają 401, oba wracają jako gość, ale wylogowanie i komunikat tylko raz
    const [res1, res2] = await Promise.all([client.getIncidents(), client.getIncidents()]);

    expect(res1.incidents.length).toBeGreaterThan(0);
    expect(res2.incidents.length).toBeGreaterThan(0);
    expect(await tokenStorage.getToken()).toBeNull();
    expect(storeRef.getSnapshot()).toMatchObject({
      status: 'anonymous',
      user: null,
      hasToken: false,
      sessionNotice: MOBILE_TEXTS.auth.sessionExpiredNotice,
    });
    expect(onSessionChanged).toHaveBeenCalledTimes(1);
    expect(notices.filter((n) => n === MOBILE_TEXTS.auth.sessionExpiredNotice)).toHaveLength(1);
  });

  it('spóźniona odpowiedź 401 dla starego tokenu nie wylogowuje nowej sesji', async () => {
    const tokenStorage = createMemoryTokenStorage('old-token');
    let rejectOldRequest!: (response: Response) => void;

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;

      if (url.endsWith('/v1/incidents') && auth === 'Bearer old-token') {
        return new Promise<Response>((resolve) => {
          rejectOldRequest = resolve;
        });
      }
      if (url.endsWith('/v1/incidents')) {
        return jsonResponse(PUBLIC_ENDPOINT_MOCKS.incidents);
      }
      if (url.endsWith('/v1/auth/login')) {
        return jsonResponse({ token: 'new-token', user: USER_BARTEK });
      }
      return jsonResponse({ user: USER_BARTEK });
    });

    let storeRef: ReturnType<typeof createSessionStore> | null = null;
    const client = createHttpApiClient({
      baseUrl: 'http://localhost:3000',
      fetchImpl: fetchMock,
      getToken: () => storeRef?.getToken() ?? null,
      onUnauthorized: async (rejectedToken) => {
        await storeRef?.handleUnauthorized(rejectedToken);
      },
    });
    storeRef = createSessionStore({ client, tokenStorage });

    // Startuje żądanie ze starym tokenem
    const staleRequest = client.getIncidents();
    // Poczekaj aż fetch zostanie wywołany z old-token
    await vi.waitFor(() => expect(rejectOldRequest).toBeTypeOf('function'));

    // W międzyczasie użytkownik loguje się na nowe konto (nowy token)
    await storeRef.login({ email: 'bartek@kanaralert.test', password: 'Password123!' });
    expect(storeRef.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: USER_BARTEK,
      sessionNotice: null,
    });

    // Teraz przychodzi spóźniona odpowiedź 401 ze starego żądania
    rejectOldRequest(
      jsonResponse(
        { error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED } },
        401,
      ),
    );
    await staleRequest;

    // Nowa sesja musi pozostać nienaruszona i bez komunikatu o wygaśnięciu
    expect(await tokenStorage.getToken()).toBe('new-token');
    expect(storeRef.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: USER_BARTEK,
      hasToken: true,
      sessionNotice: null,
    });
  });

  it('BAD_CREDENTIALS przy logowaniu nie wylogowuje i nie ustawia komunikatu o wygaśnięciu sesji', async () => {
    const tokenStorage = createMemoryTokenStorage();
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(
        { error: { code: 'BAD_CREDENTIALS', message: ERROR_MESSAGES.BAD_CREDENTIALS } },
        401,
      ),
    );

    const onUnauthorized = vi.fn();
    const client = createHttpApiClient({
      baseUrl: 'http://localhost:3000',
      fetchImpl: fetchMock,
      onUnauthorized,
    });
    const store = createSessionStore({ client, tokenStorage });

    await expect(
      store.login({ email: 'ania@kanaralert.test', password: 'wrong-password' }),
    ).rejects.toMatchObject({
      status: 401,
      code: 'BAD_CREDENTIALS',
    });

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(store.getSnapshot().sessionNotice).toBeNull();
  });

  it('brak sieci przy starcie nie wylogowuje i pozwala odświeżyć sesję po powrocie sieci', async () => {
    const tokenStorage = createMemoryTokenStorage('valid-token');
    let online = false;

    const fetchMock = vi.fn<typeof fetch>(async () => {
      if (!online) {
        throw new TypeError('Network request failed');
      }
      return jsonResponse({ user: USER_ANIA });
    });

    let storeRef: ReturnType<typeof createSessionStore> | null = null;
    const client = createHttpApiClient({
      baseUrl: 'http://localhost:3000',
      fetchImpl: fetchMock,
      getToken: () => storeRef?.getToken() ?? null,
    });
    storeRef = createSessionStore({ client, tokenStorage });

    await storeRef.hydrate();
    expect(await tokenStorage.getToken()).toBe('valid-token');
    expect(storeRef.getSnapshot()).toMatchObject({
      status: 'offline_unverified',
      user: null,
      hasToken: true,
      isHydrated: true,
      sessionNotice: null,
    });

    // Sieć wraca -> refreshMe() weryfikuje konto
    online = true;
    await storeRef.refreshMe();
    expect(storeRef.getSnapshot()).toMatchObject({
      status: 'authenticated',
      user: USER_ANIA,
      hasToken: true,
      hydrateError: null,
    });
  });

  it('wylogowanie i zmiana konta czyszczą zapytania zależne od użytkownika w TanStack Query', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['config'], PUBLIC_ENDPOINT_MOCKS.config);
    queryClient.setQueryData(['stops', 'kaponiera'], PUBLIC_ENDPOINT_MOCKS.stops);
    queryClient.setQueryData(['incidents'], PUBLIC_ENDPOINT_MOCKS.incidents);
    queryClient.setQueryData(['incident', 'inc-01'], PUBLIC_ENDPOINT_MOCKS.incidentDetail);
    queryClient.setQueryData(['auth', 'me'], { user: USER_ANIA });

    const tokenStorage = createMemoryTokenStorage('tok-1');
    const mockClient = createMockApiClient({
      getToken: () => tokenStorage.getToken(),
    });
    const store = createSessionStore({
      client: mockClient,
      tokenStorage,
      onSessionChanged: () => clearUserDependentQueries(queryClient),
    });

    await store.logout();

    expect(queryClient.getQueryData(['config'])).toEqual(PUBLIC_ENDPOINT_MOCKS.config);
    expect(queryClient.getQueryData(['stops', 'kaponiera'])).toEqual(PUBLIC_ENDPOINT_MOCKS.stops);
    expect(queryClient.getQueryData(['incidents'])).toBeUndefined();
    expect(queryClient.getQueryData(['incident', 'inc-01'])).toBeUndefined();
    expect(queryClient.getQueryData(['auth', 'me'])).toBeUndefined();
  });

  it('pozwala przejść rejestrację, logowanie i me na kliencie mock', async () => {
    const tokenStorage = createMemoryTokenStorage();
    let storeRef: ReturnType<typeof createSessionStore> | null = null;
    const mockClient = createMockApiClient({
      getToken: () => storeRef?.getToken() ?? null,
    });
    storeRef = createSessionStore({ client: mockClient, tokenStorage });

    const registered = await storeRef.register({
      email: 'nowy@kanaralert.test',
      password: 'Password123!',
      acceptTerms: true,
      termsVersion: '2026-12-demo-1',
    });
    expect(registered.email).toBe('nowy@kanaralert.test');
    expect(storeRef.getSnapshot().status).toBe('authenticated');

    await storeRef.logout();
    expect(storeRef.getSnapshot().status).toBe('anonymous');

    const loggedIn = await storeRef.login({
      email: 'ania@kanaralert.test',
      password: 'Password123!',
    });
    expect(loggedIn.email).toBe('ania@kanaralert.test');
    expect(storeRef.getSnapshot().status).toBe('authenticated');
  });
});
