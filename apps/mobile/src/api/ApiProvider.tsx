import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ConfigResponse } from '@kanaralert/shared';
import type { ApiClient, TokenProvider, UnauthorizedHandler } from './client';
import { appClock } from './clock';
import { createServerConnectivityStore } from './connection';
import { readMobileEnv } from './env';
import { createHttpApiClient } from './httpClient';
import { createMockApiClient } from './mockClient';
import { createAppQueryClient, setupAppStateFocusManager } from './queryClient';
import { useStickyQueryState } from './useStickyQueryState';

export const CONFIG_QUERY_KEY = ['config'] as const;
const OFFLINE_RECHECK_INTERVAL_MS = 5_000;

type ApiContextValue = {
  client: ApiClient;
  isMockMode: boolean;
  setTokenProvider: (provider: TokenProvider | null) => void;
  setUnauthorizedHandler: (handler: UnauthorizedHandler | null) => void;
  isOffline: boolean;
  config: ConfigResponse | undefined;
  isConfigLoading: boolean;
  isConfigRetrying: boolean;
  hasConfigSettled: boolean;
  configError: unknown;
  retryConfig: () => Promise<void>;
};

const ApiContext = createContext<ApiContextValue | null>(null);

function ApiConfigCoordinator({
  client,
  isMockMode,
  setTokenProvider,
  setUnauthorizedHandler,
  connectivityStore,
  children,
}: PropsWithChildren<{
  client: ApiClient;
  isMockMode: boolean;
  setTokenProvider: (provider: TokenProvider | null) => void;
  setUnauthorizedHandler: (handler: UnauthorizedHandler | null) => void;
  connectivityStore: ReturnType<typeof createServerConnectivityStore>;
}>) {
  const [isOffline, setIsOffline] = useState(() => connectivityStore.getIsOffline());
  const wasOfflineRef = useRef(isOffline);

  useEffect(() => {
    return connectivityStore.subscribe(setIsOffline);
  }, [connectivityStore]);

  const configQuery = useQuery({
    queryKey: CONFIG_QUERY_KEY,
    queryFn: async () => {
      const data = await client.getConfig();
      appClock.syncServerTime(data.serverTime);
      return data;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: () => (connectivityStore.getIsOffline() ? OFFLINE_RECHECK_INTERVAL_MS : false),
  });

  useEffect(() => {
    const recovered = wasOfflineRef.current && !isOffline;
    wasOfflineRef.current = isOffline;
    if (recovered && !configQuery.isFetching) {
      void configQuery.refetch();
    }
  }, [isOffline, configQuery]);

  const stickyConfig = useStickyQueryState(configQuery);

  const retryConfig = useCallback(async () => {
    await configQuery.refetch();
  }, [configQuery]);

  const value = useMemo<ApiContextValue>(
    () => ({
      client,
      isMockMode,
      setTokenProvider,
      setUnauthorizedHandler,
      isOffline,
      config: stickyConfig.data,
      isConfigLoading: stickyConfig.isInitialLoading,
      isConfigRetrying: stickyConfig.isRetrying,
      hasConfigSettled: stickyConfig.hasSettledOnce,
      configError: stickyConfig.error,
      retryConfig,
    }),
    [
      client,
      isMockMode,
      setTokenProvider,
      setUnauthorizedHandler,
      isOffline,
      stickyConfig.data,
      stickyConfig.isInitialLoading,
      stickyConfig.isRetrying,
      stickyConfig.hasSettledOnce,
      stickyConfig.error,
      retryConfig,
    ],
  );

  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>;
}

export function ApiProvider({ children }: PropsWithChildren) {
  const env = useMemo(() => readMobileEnv(), []);
  const queryClient = useMemo(() => createAppQueryClient(), []);
  const connectivityStore = useMemo(() => createServerConnectivityStore(), []);
  const tokenProviderRef = useRef<TokenProvider | null>(null);
  const unauthorizedHandlerRef = useRef<UnauthorizedHandler | null>(null);

  const setTokenProvider = useCallback((provider: TokenProvider | null) => {
    tokenProviderRef.current = provider;
  }, []);

  const setUnauthorizedHandler = useCallback((handler: UnauthorizedHandler | null) => {
    unauthorizedHandlerRef.current = handler;
  }, []);

  const client = useMemo<ApiClient>(() => {
    const onConnectivityChange = (online: boolean) => {
      if (online) {
        connectivityStore.markOnline();
      } else {
        connectivityStore.markOffline();
      }
    };

    if (env.useMocks) {
      return createMockApiClient({
        getToken: () => tokenProviderRef.current?.() ?? null,
        onConnectivityChange,
      });
    }

    return createHttpApiClient({
      baseUrl: env.apiUrl,
      getToken: () => tokenProviderRef.current?.() ?? null,
      onUnauthorized: (rejectedToken) => unauthorizedHandlerRef.current?.(rejectedToken),
      onConnectivityChange,
    });
  }, [env.apiUrl, env.useMocks, connectivityStore]);

  useEffect(() => {
    return setupAppStateFocusManager();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ApiConfigCoordinator
        client={client}
        isMockMode={env.useMocks}
        setTokenProvider={setTokenProvider}
        setUnauthorizedHandler={setUnauthorizedHandler}
        connectivityStore={connectivityStore}
      >
        {children}
      </ApiConfigCoordinator>
    </QueryClientProvider>
  );
}

function useApiContext(): ApiContextValue {
  const ctx = useContext(ApiContext);
  if (!ctx) {
    throw new Error('useApi musi być wywoływane wewnątrz ApiProvider.');
  }
  return ctx;
}

export function useApi() {
  const { client, isMockMode, setTokenProvider, setUnauthorizedHandler } = useApiContext();
  return { client, isMockMode, setTokenProvider, setUnauthorizedHandler };
}

export function useAppConfig() {
  const {
    config,
    isConfigLoading,
    isConfigRetrying,
    hasConfigSettled,
    configError,
    retryConfig,
    isMockMode,
  } = useApiContext();
  return {
    config,
    isLoading: isConfigLoading,
    isRetrying: isConfigRetrying,
    hasSettled: hasConfigSettled,
    error: configError,
    retry: retryConfig,
    isMockMode,
  };
}

export function useServerConnection() {
  const { isOffline, retryConfig } = useApiContext();
  return {
    isOffline,
    retry: retryConfig,
  };
}
