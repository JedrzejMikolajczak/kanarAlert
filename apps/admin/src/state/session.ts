import type { LoginResponse, User } from '@kanaralert/shared';

export type AdminSessionState =
  | {
      status: 'logged_out';
      sessionExpired: boolean;
    }
  | {
      status: 'access_denied';
      email: string;
    }
  | {
      status: 'authenticated';
      token: string;
      user: User;
    };

export const INITIAL_SESSION_STATE: AdminSessionState = {
  status: 'logged_out',
  sessionExpired: false,
};

/**
 * Przetwarza wynik logowania wyłącznie w pamięci karty.
 * Konto bez roli `admin` nigdy nie zapisuje tokenu i od razu trafia do stanu `access_denied`,
 * dzięki czemu tabela zgłoszeń nigdy nie mignie.
 */
export function applyLoginSuccess(response: LoginResponse): AdminSessionState {
  if (response.user.role !== 'admin') {
    return {
      status: 'access_denied',
      email: response.user.email,
    };
  }
  return {
    status: 'authenticated',
    token: response.token,
    user: response.user,
  };
}

/**
 * Reakcja na 401 w trakcie pracy: wylogowuje tylko, gdy odrzucono bieżący token sesji.
 */
export function applyUnauthorized(
  current: AdminSessionState,
  rejectedToken: string,
): AdminSessionState {
  if (current.status !== 'authenticated' || current.token !== rejectedToken) {
    return current;
  }
  return {
    status: 'logged_out',
    sessionExpired: true,
  };
}

/**
 * Reakcja na odebranie roli admina w trakcie sesji (403 FORBIDDEN z GET /v1/admin/incidents).
 */
export function applyAdminAccessRevoked(current: AdminSessionState): AdminSessionState {
  if (current.status !== 'authenticated') {
    return current;
  }
  return {
    status: 'access_denied',
    email: current.user.email,
  };
}

export function applyLogout(): AdminSessionState {
  return {
    status: 'logged_out',
    sessionExpired: false,
  };
}

export function getSessionToken(session: AdminSessionState): string | null {
  return session.status === 'authenticated' ? session.token : null;
}
