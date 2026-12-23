import { MOBILE_TEXTS } from '@kanaralert/shared';
import { getUserErrorMessage, isApiClientError } from '../../api/errors';

export const WARSAW_TIME_ZONE = 'Europe/Warsaw';

const warsawTimeFormatter = new Intl.DateTimeFormat('pl-PL', {
  timeZone: WARSAW_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Formatuje znacznik czasu ISO do godziny HH:MM w strefie Europe/Warsaw.
 */
export function formatRetryTimeWarsaw(retryAtIso: string | undefined): string | null {
  if (!retryAtIso) {
    return null;
  }
  const parsedMs = Date.parse(retryAtIso);
  if (Number.isNaN(parsedMs)) {
    return null;
  }
  return warsawTimeFormatter.format(new Date(parsedMs));
}

export function formatReportSubmitError(error: unknown): string {
  if (isApiClientError(error)) {
    if (error.code === 'REPORT_LIMIT') {
      const formattedTime = formatRetryTimeWarsaw(error.retryAt);
      if (formattedTime) {
        return `${MOBILE_TEXTS.report.errors.limitWithTimePrefix} ${formattedTime}.`;
      }
      return MOBILE_TEXTS.report.errors.limitFallback;
    }

    if (error.code === 'BLOCKED') {
      return MOBILE_TEXTS.report.errors.blocked;
    }

    if (error.kind === 'timeout') {
      return MOBILE_TEXTS.report.errors.timeout;
    }

    if (error.kind === 'network') {
      return MOBILE_TEXTS.errors.network;
    }
  }

  return getUserErrorMessage(error);
}

export type UndoErrorPresentation = {
  message: string;
  canRetry: boolean;
};

export function formatUndoError(error: unknown): UndoErrorPresentation {
  if (isApiClientError(error)) {
    if (error.code === 'UNDO_EXPIRED') {
      return {
        message: MOBILE_TEXTS.report.undoExpired,
        canRetry: false,
      };
    }

    if (error.code === 'BLOCKED') {
      return {
        message: MOBILE_TEXTS.report.errors.blocked,
        canRetry: false,
      };
    }

    if (error.code === 'NOT_FOUND' || error.code === 'INCIDENT_CLOSED') {
      return {
        message: error.message,
        canRetry: false,
      };
    }

    if (error.kind === 'network' || error.kind === 'timeout') {
      return {
        message: error.message,
        canRetry: true,
      };
    }
  }

  return {
    message: getUserErrorMessage(error) || MOBILE_TEXTS.report.undoFailedFallback,
    canRetry: true,
  };
}
