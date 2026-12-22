import { MOBILE_TEXTS } from '@kanaralert/shared';
import { getUserErrorMessage } from '../../api/errors';

export type PendingAction = {
  /**
   * Opcjonalny klucz deduplikacji dla zalogowanego użytkownika (np. `vote:inc-01`, `report`).
   * Podwójne wywołanie z tym samym kluczem podczas trwania akcji zostanie odrzucone (`ignored_duplicate`),
   * natomiast akcja z innym kluczem (lub bez klucza) wykona się niezależnie.
   */
  key?: string;
  /** Krótki opis akcji wyświetlany na ekranie logowania/rejestracji (np. „Potwierdzenie zgłoszenia”). */
  label?: string;
  /** Funkcja wykonywana dokładnie raz po pomyślnym zalogowaniu lub rejestracji (albo od razu dla zalogowanego). */
  run: () => Promise<void>;
  /** Opcjonalny callback po udanym wykonaniu akcji. */
  onSuccess?: () => void;
  /** Opcjonalny callback w razie błędu akcji (błąd jest też pokazywany w globalnym banerze). */
  onError?: (error: unknown) => void;
};

export type PendingActionSnapshot = {
  hasPending: boolean;
  label: string | null;
  isRunning: boolean;
  lastError: string | null;
};

export type PendingActionRunResult =
  | { executed: false }
  | { executed: true; ok: true }
  | { executed: true; ok: false; error: unknown };

export type ImmediateActionRunResult =
  | { status: 'ignored_duplicate' }
  | { status: 'executed'; ok: true }
  | { status: 'executed'; ok: false; error: unknown };

export type PendingActionStore = {
  setPending: (action: PendingAction) => void;
  cancelPending: () => void;
  consumeAndRun: () => Promise<PendingActionRunResult>;
  runImmediate: (action: PendingAction) => Promise<ImmediateActionRunResult>;
  clearError: () => void;
  getSnapshot: () => PendingActionSnapshot;
  subscribe: (listener: (snapshot: PendingActionSnapshot) => void) => () => void;
};

export function createPendingActionStore(): PendingActionStore {
  let pending: PendingAction | null = null;
  let runningCount = 0;
  let isConsumingPending = false;
  const inFlightKeys = new Set<string>();
  let lastError: string | null = null;
  const listeners = new Set<(snapshot: PendingActionSnapshot) => void>();

  let snapshot: PendingActionSnapshot = {
    hasPending: false,
    label: null,
    isRunning: false,
    lastError: null,
  };

  function emit(): void {
    snapshot = {
      hasPending: pending !== null,
      label: pending?.label ?? null,
      isRunning: runningCount > 0,
      lastError,
    };
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  async function executeAction(
    action: PendingAction,
    isAfterAuth: boolean,
  ): Promise<{ ok: true } | { ok: false; error: unknown }> {
    runningCount += 1;
    lastError = null;
    emit();

    try {
      await action.run();
      runningCount -= 1;
      emit();
      action.onSuccess?.();
      return { ok: true };
    } catch (error) {
      runningCount -= 1;
      const message = getUserErrorMessage(error);
      lastError = isAfterAuth
        ? `${MOBILE_TEXTS.auth.pendingActionFailedPrefix} ${message}`
        : message;
      emit();
      action.onError?.(error);
      return { ok: false, error };
    }
  }

  return {
    setPending: (action: PendingAction) => {
      pending = action;
      lastError = null;
      emit();
    },

    cancelPending: () => {
      if (pending === null) {
        return;
      }
      pending = null;
      emit();
    },

    consumeAndRun: async (): Promise<PendingActionRunResult> => {
      if (isConsumingPending || pending === null) {
        return { executed: false };
      }

      // Atomowe pobranie i wyczyszczenie akcji przed await — gwarantuje wykonanie dokładnie raz.
      const action = pending;
      pending = null;
      isConsumingPending = true;

      if (action.key) {
        inFlightKeys.add(action.key);
      }

      try {
        const result = await executeAction(action, true);
        return result.ok
          ? { executed: true, ok: true }
          : { executed: true, ok: false, error: result.error };
      } finally {
        if (action.key) {
          inFlightKeys.delete(action.key);
        }
        isConsumingPending = false;
      }
    },

    runImmediate: async (action: PendingAction): Promise<ImmediateActionRunResult> => {
      if (action.key && inFlightKeys.has(action.key)) {
        return { status: 'ignored_duplicate' };
      }

      if (action.key) {
        inFlightKeys.add(action.key);
      }

      try {
        const result = await executeAction(action, false);
        return result.ok
          ? { status: 'executed', ok: true }
          : { status: 'executed', ok: false, error: result.error };
      } finally {
        if (action.key) {
          inFlightKeys.delete(action.key);
        }
      }
    },

    clearError: () => {
      if (lastError === null) {
        return;
      }
      lastError = null;
      emit();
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
