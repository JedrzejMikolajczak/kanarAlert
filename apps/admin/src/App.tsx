import {
  ADMIN_TEXTS,
  APP_NAME,
  INCIDENT_STATUSES,
  type AdminIncident,
  type ConfigResponse,
  type LoginBody,
} from '@kanaralert/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAdminErrorMessage, isAdminApiError, isServerUnreachableError } from './api/errors';
import { createAdminApiClient } from './api/httpClient';
import { adminClock, formatWarsawClockLabel } from './clock';
import { AccessDeniedView } from './components/AccessDeniedView';
import { ConfirmDialog, type ConfirmDialogRequest } from './components/ConfirmDialog';
import { IncidentsTable } from './components/IncidentsTable';
import { LoginView } from './components/LoginView';
import { getFreshnessIndicator } from './freshness';
import {
  applyIncidentRemoved,
  applyUserBlockedState,
  createRequestOrderTracker,
  getIncidentsViewMode,
  shouldResyncConfig,
  shouldShowStaleErrorBanner,
  type IncidentsLoadError,
  type StatusFilter,
} from './state/incidentsState';
import {
  INITIAL_SESSION_STATE,
  applyAdminAccessRevoked,
  applyLoginSuccess,
  applyLogout,
  applyUnauthorized,
  getSessionToken,
  type AdminSessionState,
} from './state/session';

const POLL_INTERVAL_MS = 5_000;

const FILTER_OPTIONS: readonly { readonly value: StatusFilter; readonly label: string }[] = [
  { value: 'all', label: ADMIN_TEXTS.filters.all },
  ...INCIDENT_STATUSES.map((status) => ({
    value: status as StatusFilter,
    label: ADMIN_TEXTS.filters[status],
  })),
];

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function App() {
  const [session, setSession] = useState<AdminSessionState>(INITIAL_SESSION_STATE);
  const sessionRef = useRef<AdminSessionState>(session);
  sessionRef.current = session;

  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [clockNowMs, setClockNowMs] = useState<number>(() => adminClock.nowMs());

  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const statusFilterRef = useRef<StatusFilter>(statusFilter);
  statusFilterRef.current = statusFilter;

  const [incidents, setIncidents] = useState<AdminIncident[]>([]);
  const [loadedFilter, setLoadedFilter] = useState<StatusFilter | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<IncidentsLoadError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [pendingDialog, setPendingDialog] = useState<ConfirmDialogRequest | null>(null);
  const dialogTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [inFlightKeys, setInFlightKeys] = useState<Set<string>>(() => new Set());
  const inFlightKeysRef = useRef<Set<string>>(new Set());

  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );

  const requestTrackerRef = useRef(createRequestOrderTracker());
  const activeFetchAbortRef = useRef<AbortController | null>(null);
  const isPollInFlightRef = useRef(false);
  const hadLoadErrorRef = useRef(false);
  const fetchesSinceConfigSyncRef = useRef(0);

  const clearWorkspaceState = useCallback(() => {
    activeFetchAbortRef.current?.abort();
    activeFetchAbortRef.current = null;
    isPollInFlightRef.current = false;
    hadLoadErrorRef.current = false;
    fetchesSinceConfigSyncRef.current = 0;
    requestTrackerRef.current.reset();
    inFlightKeysRef.current.clear();
    setInFlightKeys(new Set());
    setPendingDialog(null);
    dialogTriggerRef.current = null;
    setIncidents([]);
    setLoadedFilter(null);
    setIsRefreshing(false);
    setLoadError(null);
    setActionError(null);
    setStatusFilter('all');
    statusFilterRef.current = 'all';
  }, []);

  const handleUnauthorized = useCallback(
    (rejectedToken: string) => {
      const next = applyUnauthorized(sessionRef.current, rejectedToken);
      if (next !== sessionRef.current) {
        sessionRef.current = next;
        clearWorkspaceState();
        setLoginError(null);
        setSession(next);
      }
    },
    [clearWorkspaceState],
  );

  const api = useMemo(
    () =>
      createAdminApiClient({
        baseUrl: import.meta.env.VITE_API_URL,
        getToken: () => getSessionToken(sessionRef.current),
        onUnauthorized: handleUnauthorized,
      }),
    [handleUnauthorized],
  );

  const syncConfig = useCallback(async () => {
    try {
      const nextConfig = await api.getConfig();
      adminClock.syncServerTime(nextConfig.serverTime);
      fetchesSinceConfigSyncRef.current = 0;
      setConfig(nextConfig);
      setClockNowMs(adminClock.nowMs());
    } catch {
      // Brak konfiguracji przed logowaniem nie blokuje formularza; spróbujemy ponownie po połączeniu.
    }
  }, [api]);

  useEffect(() => {
    void syncConfig();
  }, [syncConfig]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const handleVisibilityChange = () => {
      setIsTabVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const fetchIncidents = useCallback(
    async (filter: StatusFilter, source: 'filter' | 'poll' | 'manual') => {
      if (sessionRef.current.status !== 'authenticated') {
        return;
      }

      if (source === 'poll' && isPollInFlightRef.current) {
        return;
      }

      if (source !== 'poll') {
        activeFetchAbortRef.current?.abort();
      }

      const controller = new AbortController();
      activeFetchAbortRef.current = controller;
      isPollInFlightRef.current = true;

      const requestToken = requestTrackerRef.current.beginFetch(filter);

      setIsRefreshing(true);

      try {
        const statusParam = filter === 'all' ? undefined : filter;
        const response = await api.getIncidents(statusParam, controller.signal);

        if (sessionRef.current.status !== 'authenticated') {
          return;
        }

        if (!requestTrackerRef.current.shouldApplyFetch(requestToken, statusFilterRef.current)) {
          return;
        }

        const recoveredFromError = hadLoadErrorRef.current;
        hadLoadErrorRef.current = false;
        fetchesSinceConfigSyncRef.current += 1;

        setIncidents(response.incidents);
        setLoadedFilter(filter);
        setLoadError(null);
        setClockNowMs(adminClock.nowMs());

        if (
          shouldResyncConfig({
            isClockSynced: adminClock.isSynced(),
            recoveredFromError,
            fetchesSinceConfigSync: fetchesSinceConfigSyncRef.current,
          })
        ) {
          void syncConfig();
        }
      } catch (error) {
        if (isAbortError(error) || sessionRef.current.status !== 'authenticated') {
          return;
        }

        if (isAdminApiError(error) && error.status === 401) {
          return;
        }

        if (isAdminApiError(error) && error.status === 403 && error.code === 'FORBIDDEN') {
          const revoked = applyAdminAccessRevoked(sessionRef.current);
          sessionRef.current = revoked;
          clearWorkspaceState();
          setSession(revoked);
          return;
        }

        if (requestToken.filter !== statusFilterRef.current) {
          return;
        }

        hadLoadErrorRef.current = true;
        setLoadError({
          message: getAdminErrorMessage(error),
          isOffline: isServerUnreachableError(error),
        });
      } finally {
        if (activeFetchAbortRef.current === controller) {
          activeFetchAbortRef.current = null;
          isPollInFlightRef.current = false;
          setIsRefreshing(false);
        }
      }
    },
    [api, clearWorkspaceState, syncConfig],
  );

  // Pierwsze pobranie po zalogowaniu oraz polling co 5 s przy widocznej karcie.
  useEffect(() => {
    if (session.status !== 'authenticated') {
      return;
    }

    if (isTabVisible) {
      void fetchIncidents(statusFilterRef.current, 'poll');
    }

    if (!isTabVisible) {
      return;
    }

    const intervalId = window.setInterval(() => {
      void fetchIncidents(statusFilterRef.current, 'poll');
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [session.status, isTabVisible, fetchIncidents]);

  const handleLogin = useCallback(
    async (credentials: LoginBody) => {
      if (isLoggingIn) {
        return;
      }
      setIsLoggingIn(true);
      setLoginError(null);

      try {
        const response = await api.login(credentials);
        const nextSession = applyLoginSuccess(response);
        sessionRef.current = nextSession;
        clearWorkspaceState();
        setSession(nextSession);

        if (nextSession.status === 'authenticated') {
          void syncConfig();
        }
      } catch (error) {
        setLoginError(getAdminErrorMessage(error));
      } finally {
        setIsLoggingIn(false);
      }
    },
    [api, clearWorkspaceState, isLoggingIn, syncConfig],
  );

  const handleLogout = useCallback(() => {
    const next = applyLogout();
    sessionRef.current = next;
    clearWorkspaceState();
    setLoginError(null);
    setSession(next);
  }, [clearWorkspaceState]);

  const handleFilterChange = useCallback(
    (nextFilter: StatusFilter) => {
      if (nextFilter === statusFilterRef.current) {
        return;
      }
      statusFilterRef.current = nextFilter;
      setStatusFilter(nextFilter);
      setLoadError(null);
      void fetchIncidents(nextFilter, 'filter');
    },
    [fetchIncidents],
  );

  const restoreDialogFocus = useCallback(() => {
    const trigger = dialogTriggerRef.current;
    dialogTriggerRef.current = null;
    if (trigger && trigger.isConnected && !trigger.disabled) {
      window.requestAnimationFrame(() => {
        if (trigger.isConnected && !trigger.disabled) {
          trigger.focus();
        }
      });
    }
  }, []);

  const handleCloseDialog = useCallback(() => {
    setPendingDialog(null);
    restoreDialogFocus();
  }, [restoreDialogFocus]);

  const handleRequestRemove = useCallback((incident: AdminIncident, trigger: HTMLButtonElement) => {
    dialogTriggerRef.current = trigger;
    setActionError(null);
    setPendingDialog({ kind: 'remove', incident });
  }, []);

  const handleRequestToggleBlock = useCallback(
    (incident: AdminIncident, trigger: HTMLButtonElement) => {
      dialogTriggerRef.current = trigger;
      setActionError(null);
      setPendingDialog({
        kind: incident.author.blocked ? 'unblock' : 'block',
        authorId: incident.author.id,
        authorEmail: incident.author.email,
      });
    },
    [],
  );

  const setInFlight = useCallback((key: string, active: boolean) => {
    if (active) {
      inFlightKeysRef.current.add(key);
    } else {
      inFlightKeysRef.current.delete(key);
    }
    setInFlightKeys(new Set(inFlightKeysRef.current));
  }, []);

  const handleConfirmDialog = useCallback(async () => {
    if (!pendingDialog || sessionRef.current.status !== 'authenticated') {
      return;
    }

    const actionKey =
      pendingDialog.kind === 'remove'
        ? `remove:${pendingDialog.incident.id}`
        : `user:${pendingDialog.authorId}`;

    if (inFlightKeysRef.current.has(actionKey)) {
      return;
    }

    setInFlight(actionKey, true);
    setActionError(null);
    requestTrackerRef.current.markMutation();

    try {
      if (pendingDialog.kind === 'remove') {
        await api.removeIncident(pendingDialog.incident.id);
        if (sessionRef.current.status !== 'authenticated') {
          return;
        }
        requestTrackerRef.current.markMutation();
        setIncidents((prev) =>
          applyIncidentRemoved(prev, pendingDialog.incident.id, statusFilterRef.current),
        );
      } else if (pendingDialog.kind === 'block') {
        const result = await api.blockUser(pendingDialog.authorId);
        if (sessionRef.current.status !== 'authenticated') {
          return;
        }
        requestTrackerRef.current.markMutation();
        setIncidents((prev) => applyUserBlockedState(prev, result.user.id, result.user.blocked));
      } else {
        const result = await api.unblockUser(pendingDialog.authorId);
        if (sessionRef.current.status !== 'authenticated') {
          return;
        }
        requestTrackerRef.current.markMutation();
        setIncidents((prev) => applyUserBlockedState(prev, result.user.id, result.user.blocked));
      }

      setPendingDialog(null);
      restoreDialogFocus();
    } catch (error) {
      if (sessionRef.current.status !== 'authenticated') {
        return;
      }
      if (isAdminApiError(error) && error.status === 401) {
        return;
      }
      setActionError(getAdminErrorMessage(error));
      setPendingDialog(null);
      restoreDialogFocus();
    } finally {
      setInFlight(actionKey, false);
    }
  }, [api, pendingDialog, restoreDialogFocus, setInFlight]);

  const activeDialogKey = pendingDialog
    ? pendingDialog.kind === 'remove'
      ? `remove:${pendingDialog.incident.id}`
      : `user:${pendingDialog.authorId}`
    : null;
  const isDialogSubmitting = activeDialogKey ? inFlightKeys.has(activeDialogKey) : false;

  if (session.status === 'logged_out') {
    return (
      <LoginView
        sessionExpired={session.sessionExpired}
        isSubmitting={isLoggingIn}
        errorMessage={loginError}
        onSubmit={handleLogin}
      />
    );
  }

  if (session.status === 'access_denied') {
    return <AccessDeniedView email={session.email} onBackToLogin={handleLogout} />;
  }

  const listState = {
    activeFilter: statusFilter,
    loadedFilter,
    incidents,
    error: loadError,
  };
  const viewMode = getIncidentsViewMode(listState);
  const showStaleBanner = shouldShowStaleErrorBanner(listState);
  const freshness = getFreshnessIndicator({
    loadError,
    viewMode,
    isTabVisible,
  });

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div className="admin-header__inner">
          <div className="admin-header__brand">
            <span className="brand-name">{APP_NAME}</span>
            <span className="brand-divider" aria-hidden="true">
              /
            </span>
            <h1 className="brand-title">{ADMIN_TEXTS.appSubtitle}</h1>
            {config?.demoMode ? (
              <span className="demo-clock">
                <span className="demo-clock__label">{ADMIN_TEXTS.header.demoClockBadge}</span>
                <span className="demo-clock__value">{formatWarsawClockLabel(clockNowMs)}</span>
              </span>
            ) : null}
          </div>

          <div className="admin-header__meta">
            <span className="moderator-identity">
              <span className="sr-only">{ADMIN_TEXTS.header.loggedInAs} </span>
              <span>{session.user.email}</span>
            </span>
            <button type="button" className="btn btn--secondary btn--sm" onClick={handleLogout}>
              {ADMIN_TEXTS.header.logoutButton}
            </button>
          </div>
        </div>
      </header>

      <main className="admin-main">
        <section className="toolbar" aria-label={ADMIN_TEXTS.filters.label}>
          <div className="filter-group" role="group" aria-label={ADMIN_TEXTS.filters.label}>
            {FILTER_OPTIONS.map((option) => {
              const selected = statusFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`filter-chip ${selected ? 'filter-chip--active' : ''}`}
                  aria-pressed={selected}
                  onClick={() => handleFilterChange(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="toolbar__status">
            <span
              className={`freshness-indicator freshness-indicator--${freshness.state}`}
              aria-live="polite"
            >
              <span className="freshness-indicator__dot" aria-hidden="true" />
              <span className="freshness-indicator__text">{freshness.label}</span>
            </span>
            <button
              type="button"
              className={`btn btn--secondary btn--sm ${isRefreshing ? 'btn--busy' : ''}`}
              aria-busy={isRefreshing}
              onClick={() => {
                if (!isRefreshing) {
                  void fetchIncidents(statusFilter, 'manual');
                }
              }}
            >
              {ADMIN_TEXTS.header.refreshNowButton}
            </button>
          </div>
        </section>

        {showStaleBanner && loadError ? (
          <div className="alert alert--warning alert--banner" role="alert">
            <span>
              {loadError.isOffline
                ? ADMIN_TEXTS.states.offlineBanner
                : ADMIN_TEXTS.states.refreshErrorBanner}
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void fetchIncidents(statusFilter, 'manual')}
            >
              {ADMIN_TEXTS.states.retryButton}
            </button>
          </div>
        ) : null}

        {actionError ? (
          <div className="alert alert--error alert--banner" role="alert">
            <span>{actionError}</span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setActionError(null)}
            >
              {ADMIN_TEXTS.states.dismissButton}
            </button>
          </div>
        ) : null}

        {viewMode === 'loading' ? (
          <div className="state-card" role="status" aria-live="polite">
            <p className="state-card__title">{ADMIN_TEXTS.states.loading}</p>
          </div>
        ) : viewMode === 'error' && loadError ? (
          <div className="state-card state-card--error" role="alert">
            <h2 className="state-card__title">{ADMIN_TEXTS.states.errorTitle}</h2>
            <p className="state-card__description">{loadError.message}</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                setLoadError(null);
                void fetchIncidents(statusFilter, 'manual');
              }}
            >
              {ADMIN_TEXTS.states.retryButton}
            </button>
          </div>
        ) : viewMode === 'empty_all' || viewMode === 'empty_filtered' ? (
          <div className="state-card" role="status">
            <h2 className="state-card__title">
              {viewMode === 'empty_all'
                ? ADMIN_TEXTS.states.emptyAllTitle
                : ADMIN_TEXTS.states.emptyFilteredTitle}
            </h2>
            <p className="state-card__description">
              {viewMode === 'empty_all'
                ? ADMIN_TEXTS.states.emptyAllDescription
                : ADMIN_TEXTS.states.emptyFilteredDescription}
            </p>
            {viewMode === 'empty_filtered' ? (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => handleFilterChange('all')}
              >
                {ADMIN_TEXTS.states.showAllButton}
              </button>
            ) : null}
          </div>
        ) : (
          <IncidentsTable
            incidents={incidents}
            currentUserId={session.user.id}
            nowMs={clockNowMs}
            inFlightKeys={inFlightKeys}
            onRequestRemove={handleRequestRemove}
            onRequestToggleBlock={handleRequestToggleBlock}
          />
        )}
      </main>

      <footer className="admin-footer">
        <div className="admin-footer__inner">
          <span>{ADMIN_TEXTS.footer.disclaimer}</span>
          {config?.gtfs.attribution ? <span>{config.gtfs.attribution}</span> : null}
        </div>
      </footer>

      {pendingDialog ? (
        <ConfirmDialog
          request={pendingDialog}
          isSubmitting={isDialogSubmitting}
          onCancel={handleCloseDialog}
          onConfirm={() => void handleConfirmDialog()}
        />
      ) : null}
    </div>
  );
}
