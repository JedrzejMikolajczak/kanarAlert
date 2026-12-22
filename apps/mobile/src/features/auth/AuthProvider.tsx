import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import type { LoginBody, RegisterBody, User } from '@kanaralert/shared';
import { useApi, useServerConnection } from '../../api';
import { createAuthCoordinator, type RequireAuthResult } from './authCoordinator';
import {
  createPendingActionStore,
  type PendingAction,
  type PendingActionSnapshot,
} from './pendingAction';
import { clearUserDependentQueries } from './queryCache';
import { createSecureTokenStorage } from './secureTokenStorage';
import { createSessionStore, type SessionSnapshot } from './sessionStore';
import type { TokenStorage } from './tokenStorage';

export type AuthContextValue = {
  status: SessionSnapshot['status'];
  user: User | null;
  isAuthenticated: boolean;
  isHydrated: boolean;
  hasToken: boolean;
  isRefreshing: boolean;
  hydrateError: string | null;
  sessionNotice: string | null;
  dismissSessionNotice: () => void;
  hasPendingAction: boolean;
  pendingActionLabel: string | null;
  isRunningPendingAction: boolean;
  pendingActionError: string | null;
  dismissPendingActionError: () => void;
  login: (body: LoginBody) => Promise<User>;
  register: (body: RegisterBody) => Promise<User>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  /**
   * Mechanizm „dokończ po zalogowaniu” dla ekranów wymagających konta (np. głosowanie, zgłaszanie).
   * - Jeśli użytkownik jest zalogowany, wykonuje akcję od razu bez zapisywania jej w magazynie
   *   oczekujących akcji; przy podanym `key` duplikat w trakcie trwania akcji zwraca `'ignored_duplicate'`.
   * - Jeśli użytkownik nie jest zalogowany, zapamiętuje jedną oczekującą akcję w pamięci
   *   i otwiera ekran logowania (`'redirected'`). Po zalogowaniu lub rejestracji akcja wykona się dokładnie raz.
   */
  requireAuth: (action: PendingAction) => Promise<RequireAuthResult>;
  cancelPendingAction: () => void;
  completeAuthFlow: () => boolean;
  setAuthFlowActive: (active: boolean) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export type AuthProviderProps = PropsWithChildren<{
  tokenStorage?: TokenStorage;
}>;

export function AuthProvider({ children, tokenStorage }: AuthProviderProps) {
  const { client, setTokenProvider, setUnauthorizedHandler } = useApi();
  const { isOffline } = useServerConnection();
  const queryClient = useQueryClient();
  const router = useRouter();

  const isAuthFlowActiveRef = useRef(false);

  const resolvedStorage = useMemo(() => tokenStorage ?? createSecureTokenStorage(), [tokenStorage]);

  const pendingActionStore = useMemo(() => createPendingActionStore(), []);

  const sessionStore = useMemo(
    () =>
      createSessionStore({
        client,
        tokenStorage: resolvedStorage,
        onSessionChanged: () => {
          clearUserDependentQueries(queryClient);
        },
        onSessionCleared: () => {
          pendingActionStore.cancelPending();
        },
      }),
    [client, resolvedStorage, queryClient, pendingActionStore],
  );

  const coordinator = useMemo(
    () =>
      createAuthCoordinator({
        sessionStore,
        pendingActionStore,
        openAuthScreen: () => {
          router.push('/auth/login');
        },
        closeAuthScreen: () => {
          if (router.canGoBack()) {
            router.back();
          } else {
            router.replace('/(tabs)/account');
          }
        },
        isAuthFlowActive: () => isAuthFlowActiveRef.current,
      }),
    [sessionStore, pendingActionStore, router],
  );

  // Rejestrujemy dostawcę tokenu i obsługę 401 natychmiast, zanim dzieci wyślą pierwsze zapytania.
  const wiredStoreRef = useRef<typeof sessionStore | null>(null);
  if (wiredStoreRef.current !== sessionStore) {
    wiredStoreRef.current = sessionStore;
    setTokenProvider(() => sessionStore.getToken());
    setUnauthorizedHandler(async (rejectedToken) => {
      await sessionStore.handleUnauthorized(rejectedToken);
    });
  }

  useEffect(() => {
    setTokenProvider(() => sessionStore.getToken());
    setUnauthorizedHandler(async (rejectedToken) => {
      await sessionStore.handleUnauthorized(rejectedToken);
    });
    void sessionStore.hydrate();

    return () => {
      setTokenProvider(null);
      setUnauthorizedHandler(null);
    };
  }, [sessionStore, setTokenProvider, setUnauthorizedHandler]);

  const session: SessionSnapshot = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getSnapshot,
  );

  const pending: PendingActionSnapshot = useSyncExternalStore(
    pendingActionStore.subscribe,
    pendingActionStore.getSnapshot,
    pendingActionStore.getSnapshot,
  );

  // Po odzyskaniu sieci odświeżamy niezweryfikowaną sesję z zapisanego tokenu.
  const wasOfflineRef = useRef(isOffline);
  useEffect(() => {
    const recovered = wasOfflineRef.current && !isOffline;
    wasOfflineRef.current = isOffline;
    if (recovered && session.status === 'offline_unverified' && !session.isRefreshing) {
      void sessionStore.refreshMe();
    }
  }, [isOffline, session.status, session.isRefreshing, sessionStore]);

  const login = useCallback((body: LoginBody) => sessionStore.login(body), [sessionStore]);

  const register = useCallback((body: RegisterBody) => sessionStore.register(body), [sessionStore]);

  const logout = useCallback(async () => {
    await sessionStore.logout();
  }, [sessionStore]);

  const refreshMe = useCallback(() => sessionStore.refreshMe(), [sessionStore]);

  const dismissSessionNotice = useCallback(
    () => sessionStore.dismissSessionNotice(),
    [sessionStore],
  );

  const dismissPendingActionError = useCallback(
    () => pendingActionStore.clearError(),
    [pendingActionStore],
  );

  const cancelPendingAction = useCallback(
    () => pendingActionStore.cancelPending(),
    [pendingActionStore],
  );

  const setAuthFlowActive = useCallback((active: boolean) => {
    isAuthFlowActiveRef.current = active;
  }, []);

  const completeAuthFlow = useCallback(() => coordinator.completeAuthFlow(), [coordinator]);

  const requireAuth = useCallback(
    (action: PendingAction) => coordinator.requireAuth(action),
    [coordinator],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status: session.status,
      user: session.user,
      isAuthenticated: session.status === 'authenticated' && session.user !== null,
      isHydrated: session.isHydrated,
      hasToken: session.hasToken,
      isRefreshing: session.isRefreshing,
      hydrateError: session.hydrateError,
      sessionNotice: session.sessionNotice,
      dismissSessionNotice,
      hasPendingAction: pending.hasPending,
      pendingActionLabel: pending.label,
      isRunningPendingAction: pending.isRunning,
      pendingActionError: pending.lastError,
      dismissPendingActionError,
      login,
      register,
      logout,
      refreshMe,
      requireAuth,
      cancelPendingAction,
      completeAuthFlow,
      setAuthFlowActive,
    }),
    [
      session,
      pending,
      dismissSessionNotice,
      dismissPendingActionError,
      login,
      register,
      logout,
      refreshMe,
      requireAuth,
      cancelPendingAction,
      completeAuthFlow,
      setAuthFlowActive,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth musi być wywoływane wewnątrz AuthProvider.');
  }
  return ctx;
}
