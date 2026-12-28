import { ADMIN_TEXTS, APP_NAME } from '@kanaralert/shared';

interface AccessDeniedViewProps {
  email: string;
  onBackToLogin: () => void;
}

export function AccessDeniedView({ email, onBackToLogin }: AccessDeniedViewProps) {
  return (
    <div className="auth-shell">
      <section className="auth-card auth-card--denied" role="alert" aria-labelledby="denied-title">
        <div className="auth-card__brand">
          <span className="brand-name">{APP_NAME}</span>
          <span className="brand-divider" aria-hidden="true">
            /
          </span>
          <span className="brand-subtitle">{ADMIN_TEXTS.appSubtitle}</span>
        </div>

        <h1 id="denied-title" className="auth-card__title auth-card__title--denied">
          <span className="denied-symbol" aria-hidden="true">
            ⊘
          </span>
          <span>{ADMIN_TEXTS.accessDenied.title}</span>
        </h1>
        <p className="auth-card__subtitle">{ADMIN_TEXTS.accessDenied.description}</p>

        <p className="denied-account">
          <span className="denied-account__label">{ADMIN_TEXTS.accessDenied.accountLabel}</span>{' '}
          <strong>{email}</strong>
        </p>

        <button type="button" className="btn btn--primary btn--full" onClick={onBackToLogin}>
          {ADMIN_TEXTS.accessDenied.backToLoginButton}
        </button>
      </section>
    </div>
  );
}
