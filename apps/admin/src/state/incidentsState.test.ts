import { ADMIN_TEXTS, type AdminIncident } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_RESYNC_POLL_INTERVAL,
  applyIncidentRemoved,
  applyUserBlockedState,
  canBlockOrUnblockAuthor,
  canRemoveIncident,
  createRequestOrderTracker,
  getIncidentExpiryDisplay,
  getIncidentsViewMode,
  shouldResyncConfig,
  shouldShowStaleErrorBanner,
} from './incidentsState';

function makeIncident(overrides: Partial<AdminIncident> = {}): AdminIncident {
  return {
    id: 'inc-1',
    lat: 52.408,
    lon: 16.912,
    category: 'ticket_control',
    line: '5',
    stopGroupId: 'sg-kaponiera',
    stopName: 'Rondo Kaponiera',
    createdAt: '2026-12-16T15:25:00+01:00',
    expiresAt: '2026-12-16T15:45:00+01:00',
    status: 'active',
    confirms: 2,
    rejects: 0,
    myVote: null,
    isMine: false,
    author: {
      id: 'user-ania',
      email: 'ania@kanaralert.test',
      blocked: false,
    },
    ...overrides,
  };
}

describe('request ordering and stale response guard', () => {
  it('rejects response from before a filter change', () => {
    const tracker = createRequestOrderTracker();
    const reqAll = tracker.beginFetch('all');
    const reqActive = tracker.beginFetch('active');

    expect(tracker.shouldApplyFetch(reqAll, 'active')).toBe(false);
    expect(tracker.shouldApplyFetch(reqActive, 'active')).toBe(true);
  });

  it('rejects older out-of-order response for the same filter', () => {
    const tracker = createRequestOrderTracker();
    const req1 = tracker.beginFetch('all');
    const req2 = tracker.beginFetch('all');

    expect(tracker.shouldApplyFetch(req2, 'all')).toBe(true);
    expect(tracker.shouldApplyFetch(req1, 'all')).toBe(false);
  });

  it('rejects delayed poll started before a local mutation completed', () => {
    const tracker = createRequestOrderTracker();
    const pollBeforeAction = tracker.beginFetch('all');

    // User removes incident or blocks account while poll is in flight
    tracker.markMutation();

    expect(tracker.shouldApplyFetch(pollBeforeAction, 'all')).toBe(false);

    const pollAfterAction = tracker.beginFetch('all');
    expect(tracker.shouldApplyFetch(pollAfterAction, 'all')).toBe(true);
  });
});

describe('incident action rules and state merging', () => {
  it('allows removing only active incidents', () => {
    expect(canRemoveIncident({ status: 'active' })).toBe(true);
    expect(canRemoveIncident({ status: 'expired' })).toBe(false);
    expect(canRemoveIncident({ status: 'rejected' })).toBe(false);
    expect(canRemoveIncident({ status: 'removed' })).toBe(false);
    expect(canRemoveIncident({ status: 'withdrawn' })).toBe(false);
  });

  it('prevents blocking own account while allowing blocking other accounts', () => {
    const ownIncident = makeIncident({
      author: { id: 'admin-1', email: 'mod@kanaralert.test', blocked: false },
    });
    const otherIncident = makeIncident({
      author: { id: 'user-2', email: 'ania@kanaralert.test', blocked: false },
    });

    expect(canBlockOrUnblockAuthor(ownIncident, 'admin-1')).toBe(false);
    expect(canBlockOrUnblockAuthor(otherIncident, 'admin-1')).toBe(true);
  });

  it('updates incident status to removed on "all" filter and removes row on "active" filter', () => {
    const list = [makeIncident({ id: 'inc-1' }), makeIncident({ id: 'inc-2' })];

    const onAll = applyIncidentRemoved(list, 'inc-1', 'all');
    expect(onAll).toHaveLength(2);
    expect(onAll[0]?.status).toBe('removed');
    expect(onAll[1]?.status).toBe('active');

    const onActive = applyIncidentRemoved(list, 'inc-1', 'active');
    expect(onActive).toHaveLength(1);
    expect(onActive[0]?.id).toBe('inc-2');
  });

  it('propagates block and unblock state to all rows belonging to the same author', () => {
    const list = [
      makeIncident({
        id: 'inc-1',
        author: { id: 'user-ania', email: 'ania@kanaralert.test', blocked: false },
      }),
      makeIncident({
        id: 'inc-2',
        author: { id: 'user-bartek', email: 'bartek@kanaralert.test', blocked: false },
      }),
      makeIncident({
        id: 'inc-3',
        author: { id: 'user-ania', email: 'ania@kanaralert.test', blocked: false },
      }),
    ];

    const blocked = applyUserBlockedState(list, 'user-ania', true);
    expect(blocked.map((item) => item.author.blocked)).toEqual([true, false, true]);

    const unblocked = applyUserBlockedState(blocked, 'user-ania', false);
    expect(unblocked.map((item) => item.author.blocked)).toEqual([false, false, false]);
  });
});

describe('expiry time display rule (col-time)', () => {
  it('shows "Wygasa:" with remaining time for active and "Wygasło:" only for expired', () => {
    expect(getIncidentExpiryDisplay({ status: 'active' })).toEqual({
      label: ADMIN_TEXTS.table.expiresLabel,
      showRemaining: true,
    });
    expect(getIncidentExpiryDisplay({ status: 'expired' })).toEqual({
      label: ADMIN_TEXTS.table.expiredAtLabel,
      showRemaining: false,
    });
  });

  it('omits expiry line for removed, rejected, and withdrawn incidents', () => {
    expect(getIncidentExpiryDisplay({ status: 'removed' })).toBeNull();
    expect(getIncidentExpiryDisplay({ status: 'rejected' })).toBeNull();
    expect(getIncidentExpiryDisplay({ status: 'withdrawn' })).toBeNull();
  });
});

describe('filter-scoped list view state', () => {
  const sampleIncidents = [makeIncident({ id: 'inc-1', status: 'active' })];
  const offlineError = { message: 'Brak połączenia', isOffline: true };

  it('shows loading (never previous filter rows) after switching filter while request is in flight', () => {
    const state = {
      activeFilter: 'expired' as const,
      loadedFilter: 'all' as const,
      incidents: sampleIncidents,
      error: null,
    };
    expect(getIncidentsViewMode(state)).toBe('loading');
    expect(shouldShowStaleErrorBanner(state)).toBe(false);
  });

  it('shows full error state (never previous filter rows) when filter switch fails offline', () => {
    const state = {
      activeFilter: 'expired' as const,
      loadedFilter: 'all' as const,
      incidents: sampleIncidents,
      error: offlineError,
    };
    expect(getIncidentsViewMode(state)).toBe('error');
    expect(shouldShowStaleErrorBanner(state)).toBe(false);
  });

  it('never shows empty state for a newly selected filter when previous filter was empty', () => {
    const loadingAllAfterEmptyExpired = {
      activeFilter: 'all' as const,
      loadedFilter: 'expired' as const,
      incidents: [],
      error: null,
    };
    expect(getIncidentsViewMode(loadingAllAfterEmptyExpired)).toBe('loading');

    const failedAllAfterEmptyExpired = {
      activeFilter: 'all' as const,
      loadedFilter: 'expired' as const,
      incidents: [],
      error: offlineError,
    };
    expect(getIncidentsViewMode(failedAllAfterEmptyExpired)).toBe('error');
  });

  it('shows empty state only after a successful response for the active filter', () => {
    expect(
      getIncidentsViewMode({
        activeFilter: 'all',
        loadedFilter: 'all',
        incidents: [],
        error: null,
      }),
    ).toBe('empty_all');

    expect(
      getIncidentsViewMode({
        activeFilter: 'expired',
        loadedFilter: 'expired',
        incidents: [],
        error: null,
      }),
    ).toBe('empty_filtered');
  });

  it('keeps table and shows stale error banner during background poll failure on same filter', () => {
    const state = {
      activeFilter: 'all' as const,
      loadedFilter: 'all' as const,
      incidents: sampleIncidents,
      error: offlineError,
    };
    expect(getIncidentsViewMode(state)).toBe('table');
    expect(shouldShowStaleErrorBanner(state)).toBe(true);
  });
});

describe('clock config resync rule', () => {
  it('resyncs when clock is not synced, when recovering from error, or periodically', () => {
    expect(
      shouldResyncConfig({
        isClockSynced: false,
        recoveredFromError: false,
        fetchesSinceConfigSync: 0,
      }),
    ).toBe(true);

    expect(
      shouldResyncConfig({
        isClockSynced: true,
        recoveredFromError: true,
        fetchesSinceConfigSync: 1,
      }),
    ).toBe(true);

    expect(
      shouldResyncConfig({
        isClockSynced: true,
        recoveredFromError: false,
        fetchesSinceConfigSync: CONFIG_RESYNC_POLL_INTERVAL - 1,
      }),
    ).toBe(false);

    expect(
      shouldResyncConfig({
        isClockSynced: true,
        recoveredFromError: false,
        fetchesSinceConfigSync: CONFIG_RESYNC_POLL_INTERVAL,
      }),
    ).toBe(true);
  });
});
