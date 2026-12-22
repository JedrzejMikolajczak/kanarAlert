import {
  LoginBodySchema,
  MOBILE_TEXTS,
  RegisterBodySchema,
  type LoginBody,
  type RegisterBody,
} from '@kanaralert/shared';

export type LoginFieldErrors = {
  email?: string;
  password?: string;
};

export type RegisterFieldErrors = {
  email?: string;
  password?: string;
  acceptTerms?: string;
  termsVersion?: string;
};

export type ValidationResult<T, TErrors> =
  { success: true; data: T; errors: TErrors } | { success: false; errors: TErrors };

export function validateLoginInput(input: {
  email: string;
  password: string;
}): ValidationResult<LoginBody, LoginFieldErrors> {
  const trimmedEmail = input.email.trim();
  const errors: LoginFieldErrors = {};

  if (input.password.length === 0) {
    errors.password = MOBILE_TEXTS.auth.validation.passwordRequired;
  }

  const parsed = LoginBodySchema.safeParse({
    email: trimmedEmail,
    password: input.password,
  });

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === 'email' && !errors.email) {
        errors.email = MOBILE_TEXTS.auth.validation.invalidEmail;
      } else if (field === 'password' && !errors.password) {
        errors.password = MOBILE_TEXTS.auth.validation.passwordRequired;
      }
    }
    return { success: false, errors };
  }

  return { success: true, data: parsed.data, errors: {} };
}

export function validateRegisterInput(input: {
  email: string;
  password: string;
  acceptTerms: boolean;
  termsVersion: string | null | undefined;
}): ValidationResult<RegisterBody, RegisterFieldErrors> {
  const trimmedEmail = input.email.trim();
  const errors: RegisterFieldErrors = {};

  if (!input.termsVersion || input.termsVersion.trim().length === 0) {
    errors.termsVersion = MOBILE_TEXTS.auth.validation.termsVersionMissing;
  }

  if (!input.acceptTerms) {
    errors.acceptTerms = MOBILE_TEXTS.auth.validation.termsRequired;
  }

  if (input.password.length < 8) {
    errors.password = MOBILE_TEXTS.auth.validation.passwordTooShort;
  } else if (input.password.length > 128) {
    errors.password = MOBILE_TEXTS.auth.validation.passwordTooLong;
  }

  const parsed = RegisterBodySchema.safeParse({
    email: trimmedEmail,
    password: input.password,
    acceptTerms: input.acceptTerms,
    termsVersion: input.termsVersion ?? '',
  });

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === 'email' && !errors.email) {
        errors.email = MOBILE_TEXTS.auth.validation.invalidEmail;
      } else if (field === 'password' && !errors.password) {
        errors.password =
          input.password.length > 128
            ? MOBILE_TEXTS.auth.validation.passwordTooLong
            : MOBILE_TEXTS.auth.validation.passwordTooShort;
      } else if (field === 'acceptTerms' && !errors.acceptTerms) {
        errors.acceptTerms = MOBILE_TEXTS.auth.validation.termsRequired;
      } else if (field === 'termsVersion' && !errors.termsVersion) {
        errors.termsVersion = MOBILE_TEXTS.auth.validation.termsVersionMissing;
      }
    }
    return { success: false, errors };
  }

  return { success: true, data: parsed.data, errors: {} };
}
