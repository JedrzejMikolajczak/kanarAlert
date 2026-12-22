export type TokenStorage = {
  getToken: () => Promise<string | null>;
  setToken: (token: string) => Promise<void>;
  deleteToken: () => Promise<void>;
};

export function createMemoryTokenStorage(initialToken: string | null = null): TokenStorage {
  let storedToken: string | null = initialToken;

  return {
    getToken: async () => storedToken,
    setToken: async (token: string) => {
      storedToken = token;
    },
    deleteToken: async () => {
      storedToken = null;
    },
  };
}
