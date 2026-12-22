export type ServerConnectivityListener = (isOffline: boolean) => void;

export type ServerConnectivityStore = {
  getIsOffline: () => boolean;
  markOnline: () => void;
  markOffline: () => void;
  subscribe: (listener: ServerConnectivityListener) => () => void;
};

export function createServerConnectivityStore(): ServerConnectivityStore {
  let isOffline = false;
  const listeners = new Set<ServerConnectivityListener>();

  const notify = (next: boolean) => {
    if (isOffline === next) {
      return;
    }
    isOffline = next;
    for (const listener of listeners) {
      listener(isOffline);
    }
  };

  return {
    getIsOffline: () => isOffline,
    markOnline: () => notify(false),
    markOffline: () => notify(true),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
