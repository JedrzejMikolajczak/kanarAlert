import { MOBILE_TEXTS } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { validateLoginInput, validateRegisterInput } from './validation';

describe('walidacja formularzy logowania i rejestracji', () => {
  it('waliduje formularz logowania i przycina spacje wokół e-maila', () => {
    const invalid = validateLoginInput({ email: 'nie-email', password: '' });
    expect(invalid.success).toBe(false);
    expect(invalid.errors.email).toBe(MOBILE_TEXTS.auth.validation.invalidEmail);
    expect(invalid.errors.password).toBe(MOBILE_TEXTS.auth.validation.passwordRequired);

    const valid = validateLoginInput({
      email: '  ania@kanaralert.test  ',
      password: 'Password123!',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe('ania@kanaralert.test');
    }
  });

  it('wymaga akceptacji regulaminu, wersji regulaminu i hasła min. 8 znaków przy rejestracji', () => {
    const missingConsentAndVersion = validateRegisterInput({
      email: 'ania@kanaralert.test',
      password: 'short',
      acceptTerms: false,
      termsVersion: null,
    });
    expect(missingConsentAndVersion.success).toBe(false);
    expect(missingConsentAndVersion.errors.password).toBe(
      MOBILE_TEXTS.auth.validation.passwordTooShort,
    );
    expect(missingConsentAndVersion.errors.acceptTerms).toBe(
      MOBILE_TEXTS.auth.validation.termsRequired,
    );
    expect(missingConsentAndVersion.errors.termsVersion).toBe(
      MOBILE_TEXTS.auth.validation.termsVersionMissing,
    );

    const valid = validateRegisterInput({
      email: '  jan@kanaralert.test ',
      password: 'Password123!',
      acceptTerms: true,
      termsVersion: '2026-12-demo-1',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data).toEqual({
        email: 'jan@kanaralert.test',
        password: 'Password123!',
        acceptTerms: true,
        termsVersion: '2026-12-demo-1',
      });
    }
  });
});
