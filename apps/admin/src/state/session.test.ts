import type { LoginResponse } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_SESSION_STATE,
  applyAdminAccessRevoked,
  applyLoginSuccess,
  applyLogout,
  applyUnauthorized,
  getSessionToken,
} from './session';

const adminLoginResponse: LoginResponse = {
  token: 'admin-jwt-token',
  user: {
    id: 'u-admin',
    email: 'moderator@kanaralert.test',
    role: 'admin',
    blocked: false,
  },
};

const userLoginResponse: LoginResponse = {
  token: 'user-jwt-token',
  user: {
    id: 'u-ania',
    email: 'ania@kanaralert.test',
    role: 'user',
    blocked: false,
  },
};

describe('admin session state', () => {
  it('starts logged out with no token', () => {
    expect(INITIAL_SESSION_STATE).toEqual({
      status: 'logged_out',
      sessionExpired: false,
    });
    expect(getSessionToken(INITIAL_SESSION_STATE)).toBeNull();
  });

  it('authenticates admin user and keeps token in memory state', () => {
    const next = applyLoginSuccess(adminLoginResponse);
    expect(next).toEqual({
      status: 'authenticated',
      token: 'admin-jwt-token',
      user: adminLoginResponse.user,
    });
    expect(getSessionToken(next)).toBe('admin-jwt-token');
  });

  it('denies access immediately for non-admin user without storing token', () => {
    const next = applyLoginSuccess(userLoginResponse);
    expect(next).toEqual({
      status: 'access_denied',
      email: 'ania@kanaralert.test',
    });
    expect(getSessionToken(next)).toBeNull();
  });

  it('logs out with sessionExpired flag on 401 for current token only', () => {
    const authed = applyLoginSuccess(adminLoginResponse);

    // Stale token 401 should not disturb current session
    const ignored = applyUnauthorized(authed, 'older-token');
    expect(ignored).toBe(authed);

    // Matching token 401 logs out with sessionExpired
    const expired = applyUnauthorized(authed, 'admin-jwt-token');
    expect(expired).toEqual({
      status: 'logged_out',
      sessionExpired: true,
    });
    expect(getSessionToken(expired)).toBeNull();
  });

  it('transitions to access_denied when admin role is revoked mid-session', () => {
    const authed = applyLoginSuccess(adminLoginResponse);
    const revoked = applyAdminAccessRevoked(authed);
    expect(revoked).toEqual({
      status: 'access_denied',
      email: 'moderator@kanaralert.test',
    });
    expect(getSessionToken(revoked)).toBeNull();
  });

  it('clears session cleanly on explicit logout', () => {
    const loggedOut = applyLogout();
    expect(loggedOut).toEqual({
      status: 'logged_out',
      sessionExpired: false,
    });
  });
});
