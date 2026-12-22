import {
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  type ApiErrorResponse,
  type ErrorCode,
} from '@kanaralert/shared';
import type { z } from 'zod';

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly retryAt?: string;

  constructor(code: ErrorCode, message?: string, options?: { retryAt?: string }) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = ERROR_HTTP_STATUS[code];
    this.retryAt = options?.retryAt;
  }

  public toResponse(): ApiErrorResponse {
    if (this.code === 'REPORT_LIMIT') {
      if (!this.retryAt) {
        throw new Error('AppError(REPORT_LIMIT) wymaga pola retryAt.');
      }
      return {
        error: {
          code: 'REPORT_LIMIT',
          message: this.message,
          retryAt: this.retryAt,
        },
      };
    }

    return {
      error: {
        code: this.code,
        message: this.message,
      },
    };
  }
}

export function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError('VALIDATION');
  }
  return result.data;
}
