import { focusManager, QueryClient } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { shouldRetryApiError } from './errors';

export const DEFAULT_MAX_RETRIES = 1;

export function createAppQueryClient(maxRetries: number = DEFAULT_MAX_RETRIES): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => {
          if (!shouldRetryApiError(error)) {
            return false;
          }
          return failureCount < maxRetries;
        },
        staleTime: 15_000,
        refetchOnReconnect: true,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

/**
 * Podpina stan aplikacji React Native (AppState) pod focusManager TanStack Query,
 * dzięki czemu polling i refetch na powrót do aplikacji działają poprawnie na iOS/Android.
 */
export function setupAppStateFocusManager(): () => void {
  const handleChange = (status: string | null | undefined) => {
    focusManager.setFocused(status === 'active');
  };

  handleChange(AppState.currentState);
  const subscription = AppState.addEventListener('change', handleChange);
  return () => {
    subscription.remove();
  };
}
