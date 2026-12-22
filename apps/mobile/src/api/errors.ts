import { ERROR_MESSAGES, MOBILE_TEXTS, type ErrorCode } from '@kanaralert/shared';

export type ApiErrorKind = 'network' | 'timeout' | 'api' | 'schema' | 'http' | 'config';

export type ApiClientErrorOptions = {
  kind: ApiErrorKind;
  message: string;
  status?: number;
  code?: ErrorCode | string;
  retryAt?: string;
  cause?: unknown;
};

export class ApiClientError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly code?: ErrorCode | string;
  readonly retryAt?: string;

  constructor(options: ApiClientErrorOptions) {
    super(options.message);
    this.name = 'ApiClientError';
    this.kind = options.kind;
    this.status = options.status;
    this.code = options.code;
    this.retryAt = options.retryAt;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export function isApiClientError(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError;
}

export function isServerUnreachableError(error: unknown): boolean {
  if (!isApiClientError(error)) {
    return false;
  }
  return error.kind === 'network' || error.kind === 'timeout';
}

/**
 * Błędów 4xx, błędów konfiguracji i błędów schematu nigdy nie ponawiamy.
 */
export function shouldRetryApiError(error: unknown): boolean {
  if (!isApiClientError(error)) {
    return true;
  }
  if (error.kind === 'config' || error.kind === 'schema') {
    return false;
  }
  if (error.status !== undefined && error.status >= 400 && error.status < 500) {
    return false;
  }
  return error.kind === 'network' || error.kind === 'timeout' || (error.status ?? 0) >= 500;
}

export function getUserErrorMessage(error: unknown): string {
  if (isApiClientError(error)) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return MOBILE_TEXTS.errors.unknownHttp;
}

export function getDefaultErrorMessageForCode(code: string): string {
  if (code in ERROR_MESSAGES) {
    return ERROR_MESSAGES[code as ErrorCode];
  }
  return MOBILE_TEXTS.errors.unknownHttp;
}
