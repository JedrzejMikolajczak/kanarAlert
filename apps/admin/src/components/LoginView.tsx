import { ADMIN_TEXTS, APP_NAME, LoginBodySchema, type LoginBody } from '@kanaralert/shared';
import { useState, type FormEvent } from 'react';

interface LoginViewProps {
  sessionExpired: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (credentials: LoginBody) => void;
}

export function LoginView({
  sessionExpired,
  isSubmitting,
  errorMessage,
  onSubmit,
}: LoginViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const trimmedEmail = email.trim();
    const parsed = LoginBodySchema.safeParse({
      email: trimmedEmail,
      password,
    });

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      if (firstIssue?.path[0] === 'password') {
        setValidationError(ADMIN_TEXTS.login.validationPassword);
      } else {
        setValidationError(ADMIN_TEXTS.login.validationEmail);
      }
      return;
    }

    setValidationError(null);
    onSubmit(parsed.data);
  };

  const displayError = validationError ?? errorMessage;

  return (
    <div className="auth-shell">
      <section className="auth-card" aria-labelledby="admin-login-heading">
        <div className="auth-card__brand">
          <span className="brand-name">{APP_NAME}</span>
          <span className="brand-divider" aria-hidden="true">
            /
          </span>
          <span className="brand-subtitle">{ADMIN_TEXTS.appSubtitle}</span>
        </div>

        <h1 id="admin-login-heading" className="auth-card__title">
          {ADMIN_TEXTS.login.title}
        </h1>
        <p className="auth-card__subtitle">{ADMIN_TEXTS.login.subtitle}</p>

        {sessionExpired ? (
          <div className="alert alert--warning" role="alert">
            {ADMIN_TEXTS.login.sessionExpiredNotice}
          </div>
        ) : null}

        {displayError ? (
          <div className="alert alert--error" role="alert">
            {displayError}
          </div>
        ) : null}

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="admin-email" className="form-label">
              {ADMIN_TEXTS.login.emailLabel}
            </label>
            <input
              id="admin-email"
              name="email"
              type="email"
              autoComplete="username"
              className="form-input"
              placeholder={ADMIN_TEXTS.login.emailPlaceholder}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (validationError) {
                  setValidationError(null);
                }
              }}
              disabled={isSubmitting}
              required
            />
          </div>

          <div className="form-field">
            <label htmlFor="admin-password" className="form-label">
              {ADMIN_TEXTS.login.passwordLabel}
            </label>
            <input
              id="admin-password"
              name="password"
              type="password"
              autoComplete="current-password"
              className="form-input"
              placeholder={ADMIN_TEXTS.login.passwordPlaceholder}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (validationError) {
                  setValidationError(null);
                }
              }}
              disabled={isSubmitting}
              required
            />
          </div>

          <button type="submit" className="btn btn--primary btn--full" disabled={isSubmitting}>
            {isSubmitting ? ADMIN_TEXTS.login.submittingButton : ADMIN_TEXTS.login.submitButton}
          </button>
        </form>
      </section>
    </div>
  );
}
