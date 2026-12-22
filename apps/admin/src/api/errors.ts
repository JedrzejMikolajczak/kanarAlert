import { ADMIN_TEXTS, ERROR_MESSAGES, type ErrorCode } from '@kanaralert/shared';

export type AdminApiErrorKind = 'network' | 'timeout' | 'api' | 'schema' | 'http';

export interface AdminApiErrorOptions {
  kind: AdminApiErrorKind;
  message: string;
  status?: number;
  code?: ErrorCode | string;
}

export class AdminApiError extends Error {
  readonly kind: AdminApiErrorKind;
  readonly status?: number;
  readonly code?: ErrorCode | string;

  constructor(options: AdminApiErrorOptions) {
    super(options.message);
    this.name = 'AdminApiError';
    this.kind = options.kind;
    this.status = options.status;
    this.code = options.code;
  }
}

export function isAdminApiError(error: unknown): error is AdminApiError {
  return error instanceof AdminApiError;
}

export function isServerUnreachableError(error: unknown): boolean {
  if (!isAdminApiError(error)) {
    return false;
  }
  return error.kind === 'network' || error.kind === 'timeout';
}

export function getDefaultErrorMessageForCode(code: string): string {
  if (code in ERROR_MESSAGES) {
    return ERROR_MESSAGES[code as ErrorCode];
  }
  return ADMIN_TEXTS.errors.unknownHttp;
}

export function getAdminErrorMessage(error: unknown): string {
  if (isAdminApiError(error)) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return ADMIN_TEXTS.errors.unknownHttp;
}
