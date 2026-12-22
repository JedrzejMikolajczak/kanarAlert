import type { PendingAction, PendingActionStore } from './pendingAction';
import type { SessionStore } from './sessionStore';

export type RequireAuthResult = 'executed' | 'ignored_duplicate' | 'redirected';

export type AuthCoordinatorOptions = {
  sessionStore: SessionStore;
  pendingActionStore: PendingActionStore;
  openAuthScreen: () => void;
  closeAuthScreen: () => void;
  isAuthFlowActive: () => boolean;
};

export type AuthCoordinator = {
  requireAuth: (action: PendingAction) => Promise<RequireAuthResult>;
  completeAuthFlow: () => boolean;
};

/**
 * Czysta (bez Reacta) koordynacja `requireAuth` oraz zakończenia przepływu logowania/rejestracji.
 */
export function createAuthCoordinator(options: AuthCoordinatorOptions): AuthCoordinator {
  const { sessionStore, pendingActionStore, openAuthScreen, closeAuthScreen, isAuthFlowActive } =
    options;

  return {
    requireAuth: async (action: PendingAction): Promise<RequireAuthResult> => {
      let current = sessionStore.getSnapshot();
      if (!current.isHydrated) {
        await sessionStore.hydrate();
        current = sessionStore.getSnapshot();
      }

      if (current.status === 'authenticated' || current.status === 'offline_unverified') {
        const result = await pendingActionStore.runImmediate(action);
        return result.status === 'ignored_duplicate' ? 'ignored_duplicate' : 'executed';
      }

      const alreadyHadPending = pendingActionStore.getSnapshot().hasPending;
      pendingActionStore.setPending(action);
      if (!alreadyHadPending) {
        openAuthScreen();
      }
      return 'redirected';
    },

    completeAuthFlow: (): boolean => {
      if (!isAuthFlowActive()) {
        return false;
      }
      closeAuthScreen();
      void pendingActionStore.consumeAndRun();
      return true;
    },
  };
}
