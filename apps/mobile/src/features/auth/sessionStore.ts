import { MOBILE_TEXTS, type LoginBody, type RegisterBody, type User } from '@kanaralert/shared';
import type { ApiClient } from '../../api/client';
import { getUserErrorMessage, isApiClientError } from '../../api/errors';
import type { TokenStorage } from './tokenStorage';

export type SessionStatus = 'hydrating' | 'anonymous' | 'authenticated' | 'offline_unverified';

export type SessionSnapshot = {
  status: SessionStatus;
  user: User | null;
  hasToken: boolean;
  isHydrated: boolean;
  isRefreshing: boolean;
  sessionNotice: string | null;
  hydrateError: string | null;
};

export type SessionStoreOptions = {
  client: ApiClient;
  tokenStorage: TokenStorage;
  onSessionChanged?: () => void;
  /** Wywoływane przy wylogowaniu lub wygaśnięciu sesji (401), nigdy przy logowaniu/rejestracji. */
  onSessionCleared?: () => void;
};

export type SessionStore = {
  getToken: () => Promise<string | null>;
  hydrate: () => Promise<void>;
  refreshMe: () => Promise<void>;
  login: (body: LoginBody) => Promise<User>;
  register: (body: RegisterBody) => Promise<User>;
  logout: () => Promise<void>;
  handleUnauthorized: (rejectedToken: string) => Promise<boolean>;
  dismissSessionNotice: () => void;
  getSnapshot: () => SessionSnapshot;
  subscribe: (listener: (snapshot: SessionSnapshot) => void) => () => void;
};

export function createSessionStore(options: SessionStoreOptions): SessionStore {
  const { client, tokenStorage, onSessionChanged, onSessionCleared } = options;

  let currentToken: string | null = null;
  let tokenLoaded = false;
  let tokenLoadPromise: Promise<string | null> | null = null;
  let hydratePromise: Promise<void> | null = null;

  let snapshot: SessionSnapshot = {
    status: 'hydrating',
    user: null,
    hasToken: false,
    isHydrated: false,
    isRefreshing: false,
    sessionNotice: null,
    hydrateError: null,
  };

  const listeners = new Set<(next: SessionSnapshot) => void>();

  function updateSnapshot(patch: Partial<SessionSnapshot>): void {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  function ensureTokenLoaded(): Promise<string | null> {
    if (tokenLoaded) {
      return Promise.resolve(currentToken);
    }
    if (!tokenLoadPromise) {
      tokenLoadPromise = tokenStorage
        .getToken()
        .then((loaded) => {
          if (!tokenLoaded) {
            currentToken = loaded && loaded.length > 0 ? loaded : null;
            tokenLoaded = true;
          }
          return currentToken;
        })
        .catch(() => {
          if (!tokenLoaded) {
            currentToken = null;
            tokenLoaded = true;
          }
          return currentToken;
        });
    }
    return tokenLoadPromise;
  }

  async function handleUnauthorized(rejectedToken: string): Promise<boolean> {
    await ensureTokenLoaded();
    if (!currentToken || currentToken !== rejectedToken) {
      return false;
    }

    // Synchroniczne wyczyszczenie tokenu w pamięci przed await zapobiega podwójnemu wylogowaniu.
    currentToken = null;
    tokenLoaded = true;
    updateSnapshot({
      status: 'anonymous',
      user: null,
      hasToken: false,
      isHydrated: true,
      isRefreshing: false,
      hydrateError: null,
      sessionNotice: MOBILE_TEXTS.auth.sessionExpiredNotice,
    });

    await tokenStorage.deleteToken();
    onSessionCleared?.();
    onSessionChanged?.();
    return true;
  }

  async function fetchCurrentUserForToken(expectedToken: string): Promise<void> {
    try {
      const me = await client.getMe();
      if (currentToken !== expectedToken) {
        return;
      }
      updateSnapshot({
        status: 'authenticated',
        user: me.user,
        hasToken: true,
        isHydrated: true,
        isRefreshing: false,
        hydrateError: null,
      });
    } catch (error) {
      if (currentToken !== expectedToken) {
        return;
      }

      if (isApiClientError(error) && error.status === 401) {
        await handleUnauthorized(expectedToken);
        return;
      }

      // Brak sieci lub błąd 5xx przy starcie NIE wylogowuje — token zostaje zachowany.
      updateSnapshot({
        status: 'offline_unverified',
        user: null,
        hasToken: true,
        isHydrated: true,
        isRefreshing: false,
        hydrateError: getUserErrorMessage(error),
      });
    }
  }

  async function hydrate(): Promise<void> {
    if (hydratePromise) {
      return hydratePromise;
    }

    hydratePromise = (async () => {
      const loadedToken = await ensureTokenLoaded();
      if (!loadedToken) {
        // Jeśli w międzyczasie użytkownik zdążył się zalogować, nie nadpisujemy stanu.
        if (currentToken === null) {
          updateSnapshot({
            status: 'anonymous',
            user: null,
            hasToken: false,
            isHydrated: true,
            isRefreshing: false,
            hydrateError: null,
          });
        }
        return;
      }

      updateSnapshot({ hasToken: true });
      await fetchCurrentUserForToken(loadedToken);
    })();

    return hydratePromise;
  }

  async function refreshMe(): Promise<void> {
    const token = await ensureTokenLoaded();
    if (!token) {
      updateSnapshot({
        status: 'anonymous',
        user: null,
        hasToken: false,
        isHydrated: true,
        isRefreshing: false,
        hydrateError: null,
      });
      return;
    }

    updateSnapshot({ isRefreshing: true, hydrateError: null });
    await fetchCurrentUserForToken(token);
  }

  async function applyAuthenticatedSession(token: string, user: User): Promise<User> {
    await tokenStorage.setToken(token);
    currentToken = token;
    tokenLoaded = true;
    updateSnapshot({
      status: 'authenticated',
      user,
      hasToken: true,
      isHydrated: true,
      isRefreshing: false,
      sessionNotice: null,
      hydrateError: null,
    });
    onSessionChanged?.();
    return user;
  }

  async function login(body: LoginBody): Promise<User> {
    const response = await client.login(body);
    return applyAuthenticatedSession(response.token, response.user);
  }

  async function register(body: RegisterBody): Promise<User> {
    const response = await client.register(body);
    return applyAuthenticatedSession(response.token, response.user);
  }

  async function logout(): Promise<void> {
    currentToken = null;
    tokenLoaded = true;
    updateSnapshot({
      status: 'anonymous',
      user: null,
      hasToken: false,
      isHydrated: true,
      isRefreshing: false,
      sessionNotice: null,
      hydrateError: null,
    });
    await tokenStorage.deleteToken();
    onSessionCleared?.();
    onSessionChanged?.();
  }

  return {
    getToken: () => ensureTokenLoaded(),
    hydrate,
    refreshMe,
    login,
    register,
    logout,
    handleUnauthorized,
    dismissSessionNotice: () => {
      if (snapshot.sessionNotice !== null) {
        updateSnapshot({ sessionNotice: null });
      }
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
