import { ADMIN_TEXTS, type IncidentStatus } from '@kanaralert/shared';

const STATUS_SYMBOLS: Readonly<Record<IncidentStatus, string>> = {
  active: '●',
  expired: '◷',
  rejected: '✕',
  removed: '⊘',
  withdrawn: '↩',
};

interface StatusBadgeProps {
  status: IncidentStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span className={`status-badge status-badge--${status}`}>
      <span className="status-badge__symbol" aria-hidden="true">
        {STATUS_SYMBOLS[status]}
      </span>
      <span>{ADMIN_TEXTS.statuses[status]}</span>
    </span>
  );
}
