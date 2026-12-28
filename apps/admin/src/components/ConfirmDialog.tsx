import { ADMIN_TEXTS, CATEGORIES_BY_ID, type AdminIncident } from '@kanaralert/shared';
import { useEffect, useRef } from 'react';
import { formatWarsawFull } from '../clock';
import { CategoryIcon } from './CategoryIcon';

export type ConfirmDialogRequest =
  | {
      kind: 'remove';
      incident: AdminIncident;
    }
  | {
      kind: 'block';
      authorId: string;
      authorEmail: string;
    }
  | {
      kind: 'unblock';
      authorId: string;
      authorEmail: string;
    };

interface ConfirmDialogProps {
  request: ConfirmDialogRequest;
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selectors = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(container.querySelectorAll<HTMLElement>(selectors));
}

export function ConfirmDialog({ request, isSubmitting, onCancel, onConfirm }: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!isSubmitting) {
          event.preventDefault();
          onCancel();
        }
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = getFocusableElements(dialogRef.current);
        if (focusable.length === 0) {
          return;
        }
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSubmitting, onCancel]);

  const title =
    request.kind === 'remove'
      ? ADMIN_TEXTS.confirm.removeTitle
      : request.kind === 'block'
        ? ADMIN_TEXTS.confirm.blockTitle
        : ADMIN_TEXTS.confirm.unblockTitle;

  const description =
    request.kind === 'remove'
      ? ADMIN_TEXTS.confirm.removeDescription
      : request.kind === 'block'
        ? ADMIN_TEXTS.confirm.blockDescription
        : ADMIN_TEXTS.confirm.unblockDescription;

  const confirmLabel =
    request.kind === 'remove'
      ? isSubmitting
        ? ADMIN_TEXTS.table.removingButton
        : ADMIN_TEXTS.confirm.removeConfirmButton
      : request.kind === 'block'
        ? isSubmitting
          ? ADMIN_TEXTS.table.blockingButton
          : ADMIN_TEXTS.confirm.blockConfirmButton
        : isSubmitting
          ? ADMIN_TEXTS.table.unblockingButton
          : ADMIN_TEXTS.confirm.unblockConfirmButton;

  const confirmClass = request.kind === 'unblock' ? 'btn btn--primary' : 'btn btn--danger';

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
      >
        <h2 id="confirm-dialog-title" className="modal-dialog__title">
          {title}
        </h2>
        <p id="confirm-dialog-description" className="modal-dialog__description">
          {description}
        </p>

        <dl className="modal-details">
          {request.kind === 'remove' ? (
            <>
              <div className="modal-details__row">
                <dt>{ADMIN_TEXTS.confirm.fieldCategory}</dt>
                <dd className="modal-details__category">
                  <CategoryIcon
                    category={request.incident.category}
                    color={CATEGORIES_BY_ID[request.incident.category].color}
                  />
                  <span>{CATEGORIES_BY_ID[request.incident.category].label}</span>
                </dd>
              </div>
              <div className="modal-details__row">
                <dt>{ADMIN_TEXTS.confirm.fieldLine}</dt>
                <dd>
                  {request.incident.line
                    ? `${ADMIN_TEXTS.table.linePrefix} ${request.incident.line}`
                    : ADMIN_TEXTS.table.noLine}
                </dd>
              </div>
              <div className="modal-details__row">
                <dt>{ADMIN_TEXTS.confirm.fieldStop}</dt>
                <dd>{request.incident.stopName}</dd>
              </div>
              <div className="modal-details__row">
                <dt>{ADMIN_TEXTS.confirm.fieldTime}</dt>
                <dd className="tabular-nums">{formatWarsawFull(request.incident.createdAt)}</dd>
              </div>
              <div className="modal-details__row">
                <dt>{ADMIN_TEXTS.confirm.fieldAuthor}</dt>
                <dd>{request.incident.author.email}</dd>
              </div>
            </>
          ) : (
            <div className="modal-details__row">
              <dt>{ADMIN_TEXTS.confirm.fieldAuthor}</dt>
              <dd>{request.authorEmail}</dd>
            </div>
          )}
        </dl>

        <div className="modal-dialog__actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="btn btn--secondary"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            {ADMIN_TEXTS.confirm.cancelButton}
          </button>
          <button
            type="button"
            className={confirmClass}
            onClick={onConfirm}
            disabled={isSubmitting}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
