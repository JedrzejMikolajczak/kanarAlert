import {
  CATEGORIES_BY_ID,
  MOBILE_TEXTS,
  type CategoryId,
  type CreateIncidentBody,
  type Incident,
  type LatLon,
} from '@kanaralert/shared';
import type { PendingAction, RequireAuthResult } from '../auth';
import { UNDO_BAR_DURATION_MS, UNDO_CONFIRMATION_DURATION_MS } from './constants';
import { isPendingReportStale } from './reportDraft';
import { formatReportSubmitError, formatUndoError } from './reportErrors';

export type ReportSubmissionInput = {
  category: CategoryId;
  stopGroupId: string;
  stopName: string;
  line: string | null;
  isManualStop: boolean;
  initiatedCoords: LatLon | null;
};

export type ReportBannerState =
  | { kind: 'idle' }
  | {
      kind: 'confirmed';
      incident: Incident;
      isUndoing: boolean;
      undoError: string | null;
      canRetryUndo: boolean;
      remainingMs: number;
    }
  | { kind: 'withdrawn'; message: string }
  | { kind: 'stale_after_login'; message: string }
  | { kind: 'error'; message: string };

export type ReportSubmitSnapshot = {
  isSubmitting: boolean;
  submittingCategory: CategoryId | null;
  sheetError: string | null;
  banner: ReportBannerState;
};

export type ReportSubmitControllerDeps = {
  createIncident: (body: CreateIncidentBody) => Promise<Incident>;
  deleteIncident: (id: string) => Promise<void>;
  requireAuth: (action: PendingAction) => Promise<RequireAuthResult>;
  dismissPendingActionError: () => void;
  nowMs: () => number;
  getCurrentCoords: () => LatLon | null;
  onIncidentCreated: (incident: Incident) => void;
  onIncidentDeleted: (incidentId: string) => void;
  onCloseSheet: () => void;
  onAnnounce?: (message: string) => void;
  undoDurationMs?: number;
  withdrawnDurationMs?: number;
};

export type ReportSubmitController = {
  getState: () => ReportSubmitSnapshot;
  isSubmittingSync: () => boolean;
  subscribe: (listener: (state: ReportSubmitSnapshot) => void) => () => void;
  submit: (
    input: ReportSubmissionInput,
  ) => Promise<'submitted' | 'redirected' | 'blocked_duplicate' | 'failed'>;
  undoCurrent: () => Promise<void>;
  dismissBanner: () => void;
  clearSheetError: () => void;
  dispose: () => void;
};

/**
 * Kontroler wysyłania zgłoszeń i 10-sekundowego paska „Cofnij”.
 * - Synchroniczna blokada podwójnego dotknięcia (chroni też przed dotknięciem dwóch różnych kafelków
 *   naraz oraz ponownym „Zgłoś” w trakcie wysyłania).
 * - Brak automatycznego ponawiania POST po timeout.
 * - Obsługa gościa (przez requireAuth) z ochroną przed wysłaniem przeterminowanej lokalizacji.
 */
export function createReportSubmitController(
  deps: ReportSubmitControllerDeps,
): ReportSubmitController {
  const undoDurationMs = deps.undoDurationMs ?? UNDO_BAR_DURATION_MS;
  const withdrawnDurationMs = deps.withdrawnDurationMs ?? UNDO_CONFIRMATION_DURATION_MS;

  let state: ReportSubmitSnapshot = {
    isSubmitting: false,
    submittingCategory: null,
    sheetError: null,
    banner: { kind: 'idle' },
  };

  let submittingSync = false;
  const undoingIds = new Set<string>();
  let disposed = false;
  let autoDismissTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownInterval: ReturnType<typeof setInterval> | null = null;
  let bannerExpiresAtMs: number | null = null;

  const listeners = new Set<(next: ReportSubmitSnapshot) => void>();

  function emit(): void {
    for (const listener of listeners) {
      listener(state);
    }
  }

  function setState(next: ReportSubmitSnapshot): void {
    state = next;
    emit();
  }

  function clearTimers(): void {
    if (autoDismissTimer !== null) {
      clearTimeout(autoDismissTimer);
      autoDismissTimer = null;
    }
    if (countdownInterval !== null) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    bannerExpiresAtMs = null;
  }

  function scheduleConfirmedDismiss(durationMs: number): void {
    clearTimers();
    bannerExpiresAtMs = deps.nowMs() + durationMs;

    countdownInterval = setInterval(() => {
      if (disposed || state.banner.kind !== 'confirmed' || state.banner.isUndoing) {
        return;
      }
      const remaining = Math.max(0, (bannerExpiresAtMs ?? 0) - deps.nowMs());
      setState({
        ...state,
        banner: {
          ...state.banner,
          remainingMs: remaining,
        },
      });
    }, 1_000);

    autoDismissTimer = setTimeout(() => {
      if (disposed) {
        return;
      }
      if (state.banner.kind === 'confirmed' && state.banner.isUndoing) {
        return;
      }
      clearTimers();
      setState({
        ...state,
        banner: { kind: 'idle' },
      });
    }, durationMs);
  }

  function scheduleShortDismiss(durationMs: number): void {
    clearTimers();
    autoDismissTimer = setTimeout(() => {
      if (disposed) {
        return;
      }
      clearTimers();
      setState({
        ...state,
        banner: { kind: 'idle' },
      });
    }, durationMs);
  }

  function formatAnnouncementForIncident(incident: Incident): string {
    const label = CATEGORIES_BY_ID[incident.category].label;
    const linePart = incident.line ? ` linia ${incident.line},` : '';
    return `${MOBILE_TEXTS.report.reportedPrefix} ${label},${linePart} ${incident.stopName}.`;
  }

  return {
    getState: () => state,

    isSubmittingSync: () => submittingSync,

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    clearSheetError: () => {
      if (state.sheetError === null) {
        return;
      }
      setState({ ...state, sheetError: null });
    },

    dismissBanner: () => {
      clearTimers();
      if (state.banner.kind === 'idle') {
        return;
      }
      setState({ ...state, banner: { kind: 'idle' } });
    },

    submit: async (input) => {
      // Synchroniczna blokada podwójnego dotknięcia (ten sam kafelek, inny kafelek lub ponowne „Zgłoś”)
      if (submittingSync) {
        return 'blocked_duplicate';
      }

      submittingSync = true;
      const initiatedAtMs = deps.nowMs();
      const snapshotBody: CreateIncidentBody = {
        category: input.category,
        stopGroupId: input.stopGroupId,
        line: input.line,
      };
      const categoryLabel = CATEGORIES_BY_ID[input.category].label;
      let isAfterGuestRedirect = false;

      setState({
        ...state,
        isSubmitting: true,
        submittingCategory: input.category,
        sheetError: null,
      });

      let outcome: 'submitted' | 'redirected' | 'blocked_duplicate' | 'failed' = 'submitted';

      try {
        const authResult = await deps.requireAuth({
          key: 'report:submit',
          label: `${MOBILE_TEXTS.report.guestPendingLabel}: ${categoryLabel}`,
          run: async () => {
            if (isAfterGuestRedirect) {
              // Jeśli gość wrócił po długim logowaniu, sprawdzamy aktualność lokalizacji
              const stale = isPendingReportStale({
                initiatedAtMs,
                nowMs: deps.nowMs(),
                isManualStop: input.isManualStop,
                initiatedCoords: input.initiatedCoords,
                currentCoords: deps.getCurrentCoords(),
              });

              if (stale) {
                const message = MOBILE_TEXTS.report.errors.staleAfterLogin;
                clearTimers();
                setState({
                  ...state,
                  isSubmitting: false,
                  submittingCategory: null,
                  banner: { kind: 'stale_after_login', message },
                });
                deps.onAnnounce?.(message);
                return;
              }

              // Blokada synchroniczna na czas wykonywania zaległego zgłoszenia po powrocie z logowania
              submittingSync = true;
              setState({
                ...state,
                isSubmitting: true,
                submittingCategory: input.category,
              });
            }

            try {
              const created = await deps.createIncident(snapshotBody);
              if (disposed) {
                return;
              }
              deps.onIncidentCreated(created);
              deps.onCloseSheet();
              setState({
                isSubmitting: false,
                submittingCategory: null,
                sheetError: null,
                banner: {
                  kind: 'confirmed',
                  incident: created,
                  isUndoing: false,
                  undoError: null,
                  canRetryUndo: true,
                  remainingMs: undoDurationMs,
                },
              });
              scheduleConfirmedDismiss(undoDurationMs);
              deps.onAnnounce?.(formatAnnouncementForIncident(created));
            } finally {
              if (isAfterGuestRedirect) {
                submittingSync = false;
              }
            }
          },
          onError: (error) => {
            outcome = 'failed';
            deps.dismissPendingActionError();
            if (disposed) {
              return;
            }
            const formatted = formatReportSubmitError(error);
            if (isAfterGuestRedirect) {
              clearTimers();
              setState({
                ...state,
                isSubmitting: false,
                submittingCategory: null,
                banner: { kind: 'error', message: formatted },
              });
            } else {
              setState({
                ...state,
                isSubmitting: false,
                submittingCategory: null,
                sheetError: formatted,
              });
            }
            deps.onAnnounce?.(formatted);
          },
        });

        if (authResult === 'redirected') {
          isAfterGuestRedirect = true;
          outcome = 'redirected';
          deps.onCloseSheet();
          setState({
            ...state,
            isSubmitting: false,
            submittingCategory: null,
            sheetError: null,
          });
        } else if (authResult === 'ignored_duplicate') {
          outcome = 'blocked_duplicate';
        }
      } finally {
        submittingSync = false;
        if (!disposed && state.isSubmitting) {
          setState({
            ...state,
            isSubmitting: false,
            submittingCategory: null,
          });
        }
      }

      return outcome;
    },

    undoCurrent: async () => {
      if (state.banner.kind !== 'confirmed') {
        return;
      }

      const targetIncident = state.banner.incident;
      if (undoingIds.has(targetIncident.id)) {
        return;
      }

      undoingIds.add(targetIncident.id);
      clearTimers();

      setState({
        ...state,
        banner: {
          ...state.banner,
          isUndoing: true,
          undoError: null,
        },
      });

      try {
        await deps.deleteIncident(targetIncident.id);
        if (disposed) {
          return;
        }
        deps.onIncidentDeleted(targetIncident.id);
        // Zmieniamy pasek tylko wtedy, gdy nadal pokazuje wycofywane zgłoszenie (nie nadpisujemy nowszego B)
        if (state.banner.kind === 'confirmed' && state.banner.incident.id === targetIncident.id) {
          const message = MOBILE_TEXTS.report.withdrawnConfirmation;
          setState({
            ...state,
            banner: { kind: 'withdrawn', message },
          });
          scheduleShortDismiss(withdrawnDurationMs);
          deps.onAnnounce?.(message);
        }
      } catch (error) {
        if (disposed) {
          return;
        }
        const presentation = formatUndoError(error);
        if (state.banner.kind === 'confirmed' && state.banner.incident.id === targetIncident.id) {
          setState({
            ...state,
            banner: {
              ...state.banner,
              isUndoing: false,
              undoError: presentation.message,
              canRetryUndo: presentation.canRetry,
            },
          });
          deps.onAnnounce?.(presentation.message);
        }
      } finally {
        undoingIds.delete(targetIncident.id);
      }
    },

    dispose: () => {
      disposed = true;
      submittingSync = false;
      undoingIds.clear();
      clearTimers();
      listeners.clear();
    },
  };
}
