import { ADMIN_TEXTS, CATEGORIES_BY_ID, type AdminIncident } from '@kanaralert/shared';
import { formatRemainingTime, formatWarsawCompact, formatWarsawFull } from '../clock';
import {
  canBlockOrUnblockAuthor,
  canRemoveIncident,
  getIncidentExpiryDisplay,
  isSelfAuthor,
} from '../state/incidentsState';
import { CategoryIcon } from './CategoryIcon';
import { StatusBadge } from './StatusBadge';

interface IncidentsTableProps {
  incidents: readonly AdminIncident[];
  currentUserId: string;
  nowMs: number;
  inFlightKeys: ReadonlySet<string>;
  onRequestRemove: (incident: AdminIncident, trigger: HTMLButtonElement) => void;
  onRequestToggleBlock: (incident: AdminIncident, trigger: HTMLButtonElement) => void;
}

export function IncidentsTable({
  incidents,
  currentUserId,
  nowMs,
  inFlightKeys,
  onRequestRemove,
  onRequestToggleBlock,
}: IncidentsTableProps) {
  return (
    <div className="table-container">
      <table className="incidents-table">
        <caption className="sr-only">{ADMIN_TEXTS.table.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="col-category">
              {ADMIN_TEXTS.table.colCategory}
            </th>
            <th scope="col" className="col-location">
              {ADMIN_TEXTS.table.colLocation}
            </th>
            <th scope="col" className="col-status">
              {ADMIN_TEXTS.table.colStatus}
            </th>
            <th scope="col" className="col-time">
              {ADMIN_TEXTS.table.colTime}
            </th>
            <th scope="col" className="col-votes">
              {ADMIN_TEXTS.table.colVotes}
            </th>
            <th scope="col" className="col-author">
              {ADMIN_TEXTS.table.colAuthor}
            </th>
            <th scope="col" className="col-actions">
              {ADMIN_TEXTS.table.colActions}
            </th>
          </tr>
        </thead>
        <tbody>
          {incidents.map((incident) => {
            const category = CATEGORIES_BY_ID[incident.category];
            const removable = canRemoveIncident(incident);
            const selfAuthor = isSelfAuthor(incident, currentUserId);
            const canToggleBlock = canBlockOrUnblockAuthor(incident, currentUserId);
            const isRemoving = inFlightKeys.has(`remove:${incident.id}`);
            const isTogglingUser = inFlightKeys.has(`user:${incident.author.id}`);
            const expiryDisplay = getIncidentExpiryDisplay(incident);
            const remaining = expiryDisplay?.showRemaining
              ? formatRemainingTime(incident.expiresAt, nowMs)
              : null;

            return (
              <tr key={incident.id} className={`incident-row incident-row--${incident.status}`}>
                <td className="col-category">
                  <div className="category-cell">
                    <span
                      className="category-swatch"
                      style={{ backgroundColor: category.color }}
                      aria-hidden="true"
                    />
                    <CategoryIcon category={incident.category} color={category.color} />
                    <span className="category-label">{category.label}</span>
                  </div>
                </td>

                <td className="col-location">
                  <div className="location-cell">
                    <span className={incident.line ? 'line-pill' : 'line-pill line-pill--none'}>
                      {incident.line
                        ? `${ADMIN_TEXTS.table.linePrefix} ${incident.line}`
                        : ADMIN_TEXTS.table.noLine}
                    </span>
                    <span className="stop-name">{incident.stopName}</span>
                  </div>
                </td>

                <td className="col-status">
                  <StatusBadge status={incident.status} />
                </td>

                <td className="col-time">
                  <div className="time-cell">
                    <span title={formatWarsawFull(incident.createdAt)}>
                      <span className="time-label">{ADMIN_TEXTS.table.createdLabel}</span>{' '}
                      {formatWarsawCompact(incident.createdAt, nowMs)}
                    </span>
                    {expiryDisplay ? (
                      <span className="time-secondary" title={formatWarsawFull(incident.expiresAt)}>
                        <span className="time-label">{expiryDisplay.label}</span>{' '}
                        {formatWarsawCompact(incident.expiresAt, nowMs)}
                        {remaining ? ` (${remaining})` : ''}
                      </span>
                    ) : null}
                  </div>
                </td>

                <td className="col-votes">
                  <div
                    className="votes-cell"
                    aria-label={`${ADMIN_TEXTS.table.votesConfirmTitle}: ${incident.confirms}, ${ADMIN_TEXTS.table.votesRejectTitle}: ${incident.rejects}`}
                  >
                    <span
                      className="vote-count vote-count--confirm"
                      title={ADMIN_TEXTS.table.votesConfirmTitle}
                    >
                      +{incident.confirms}
                    </span>
                    <span className="vote-sep" aria-hidden="true">
                      /
                    </span>
                    <span
                      className="vote-count vote-count--reject"
                      title={ADMIN_TEXTS.table.votesRejectTitle}
                    >
                      −{incident.rejects}
                    </span>
                  </div>
                </td>

                <td className="col-author">
                  <div className="author-cell">
                    <span className="author-email">{incident.author.email}</span>
                    <div className="author-badges">
                      {incident.author.blocked ? (
                        <span className="mini-badge mini-badge--blocked">
                          {ADMIN_TEXTS.table.authorBlockedBadge}
                        </span>
                      ) : null}
                      {selfAuthor ? (
                        <span className="mini-badge mini-badge--self">
                          {ADMIN_TEXTS.table.authorSelfBadge}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </td>

                <td className="col-actions">
                  <div className="actions-cell">
                    {removable ? (
                      <button
                        type="button"
                        className="btn btn--danger-outline btn--sm"
                        disabled={isRemoving}
                        onClick={(event) => onRequestRemove(incident, event.currentTarget)}
                      >
                        {isRemoving
                          ? ADMIN_TEXTS.table.removingButton
                          : ADMIN_TEXTS.table.removeButton}
                      </button>
                    ) : null}

                    {incident.author.blocked ? (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={isTogglingUser}
                        onClick={(event) => onRequestToggleBlock(incident, event.currentTarget)}
                      >
                        {isTogglingUser
                          ? ADMIN_TEXTS.table.unblockingButton
                          : ADMIN_TEXTS.table.unblockButton}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--warning-outline btn--sm"
                        disabled={!canToggleBlock || isTogglingUser}
                        title={!canToggleBlock ? ADMIN_TEXTS.table.cannotBlockSelfTitle : undefined}
                        aria-label={
                          !canToggleBlock
                            ? `${ADMIN_TEXTS.table.blockButton} — ${ADMIN_TEXTS.table.cannotBlockSelfTitle}`
                            : undefined
                        }
                        onClick={(event) => onRequestToggleBlock(incident, event.currentTarget)}
                      >
                        {isTogglingUser
                          ? ADMIN_TEXTS.table.blockingButton
                          : ADMIN_TEXTS.table.blockButton}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
