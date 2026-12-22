import * as SecureStore from 'expo-secure-store';
import type { TokenStorage } from './tokenStorage';

const AUTH_TOKEN_KEY = 'kanaralert_auth_token';

export function createSecureTokenStorage(): TokenStorage {
  return {
    getToken: async () => {
      try {
        const value = await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
        return value && value.length > 0 ? value : null;
      } catch {
        return null;
      }
    },

    setToken: async (token: string) => {
      await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
    },

    deleteToken: async () => {
      try {
        await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
      } catch {
        // Ignorujemy błąd usuwania (np. brak wpisu w magazynie).
      }
    },
  };
}
