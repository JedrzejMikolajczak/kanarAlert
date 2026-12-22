import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { mockIncidents, type Incident } from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import { INCIDENTS_POLL_INTERVAL_MS } from './constants';
import { buildIncidentDetailQueryKey } from './incidentFilters';
import {
  getIncidentDetailRefetchInterval,
  shouldPollIncidents,
  shouldRefetchOnVisibilityChange,
} from './polling';

describe('polling condition', () => {
  it('włącza polling tylko gdy zakładka jest widoczna i aplikacja na pierwszym planie', () => {
    expect(shouldPollIncidents({ isScreenFocused: true, appState: 'active' })).toBe(true);
    expect(shouldPollIncidents({ isScreenFocused: false, appState: 'active' })).toBe(false);
    expect(shouldPollIncidents({ isScreenFocused: true, appState: 'background' })).toBe(false);
    expect(shouldPollIncidents({ isScreenFocused: true, appState: 'inactive' })).toBe(false);
    expect(shouldPollIncidents({ isScreenFocused: false, appState: 'background' })).toBe(false);
  });

  it('wymusza natychmiastowe odświeżenie przy powrocie na zakładkę lub z tła', () => {
    expect(
      shouldRefetchOnVisibilityChange(
        { isScreenFocused: false, appState: 'active' },
        { isScreenFocused: true, appState: 'active' },
      ),
    ).toBe(true);

    expect(
      shouldRefetchOnVisibilityChange(
        { isScreenFocused: true, appState: 'background' },
        { isScreenFocused: true, appState: 'active' },
      ),
    ).toBe(true);

    expect(
      shouldRefetchOnVisibilityChange(
        { isScreenFocused: true, appState: 'active' },
        { isScreenFocused: true, appState: 'active' },
      ),
    ).toBe(false);

    expect(
      shouldRefetchOnVisibilityChange(
        { isScreenFocused: true, appState: 'active' },
        { isScreenFocused: false, appState: 'active' },
      ),
    ).toBe(false);
  });

  it('odpytuje szczegóły co 5 s dopóki status to active, i zatrzymuje po statusie końcowym', () => {
    expect(
      getIncidentDetailRefetchInterval({
        isPollingActive: true,
        isDetailEnabled: true,
        status: 'active',
      }),
    ).toBe(INCIDENTS_POLL_INTERVAL_MS);

    expect(
      getIncidentDetailRefetchInterval({
        isPollingActive: true,
        isDetailEnabled: true,
        status: undefined,
      }),
    ).toBe(INCIDENTS_POLL_INTERVAL_MS);

    for (const terminalStatus of ['expired', 'rejected', 'removed', 'withdrawn'] as const) {
      expect(
        getIncidentDetailRefetchInterval({
          isPollingActive: true,
          isDetailEnabled: true,
          status: terminalStatus,
        }),
      ).toBe(false);
    }

    expect(
      getIncidentDetailRefetchInterval({
        isPollingActive: false,
        isDetailEnabled: true,
        status: 'active',
      }),
    ).toBe(false);
  });

  it('natychmiast pobiera szczegóły po zniknięciu zgłoszenia z listy mimo świeżego wpisu active w cache (po głosie)', async () => {
    // Domyślny staleTime w aplikacji to 15_000 ms (jak w createAppQueryClient)
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 15_000,
          retry: false,
        },
      },
    });

    const activeAfterVote: Incident = {
      ...mockIncidents.incidents[0]!,
      confirms: 4,
      myVote: 'confirm',
      status: 'active',
    };
    const removedByModerator: Incident = {
      ...activeAfterVote,
      status: 'removed',
    };

    const queryKey = buildIncidentDetailQueryKey(activeAfterVote.id);
    // 1. applyVoteResult zapisało stan `active` do cache szczegółów
    queryClient.setQueryData<Incident>(queryKey, activeAfterVote);

    // 2. W ciągu < 15 s moderator usuwa zgłoszenie -> znika z listy -> włącza się zapytanie po id
    const fetchDetail = vi.fn(async () => removedByModerator);
    const observer = new QueryObserver<Incident>(queryClient, {
      queryKey,
      queryFn: fetchDetail,
      enabled: true,
      staleTime: 0,
      refetchOnMount: 'always',
      refetchInterval: (query) =>
        getIncidentDetailRefetchInterval({
          isPollingActive: true,
          isDetailEnabled: true,
          status: query.state.data?.status,
        }),
      refetchIntervalInBackground: false,
    });

    const unsubscribe = observer.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchDetail).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().data?.status).toBe('removed');

    unsubscribe();
    queryClient.clear();
  });
});
