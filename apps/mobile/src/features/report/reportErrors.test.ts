import { describe, expect, it } from 'vitest';
import { MOBILE_TEXTS } from '@kanaralert/shared';
import { ApiClientError } from '../../api/errors';
import { formatReportSubmitError, formatRetryTimeWarsaw, formatUndoError } from './reportErrors';

describe('reportErrors', () => {
  it('formatuje retryAt w strefie Europe/Warsaw (czas zimowy i letni)', () => {
    // 15:32 UTC w grudniu (CET, UTC+1) -> 16:32
    expect(formatRetryTimeWarsaw('2026-12-16T15:32:00.000Z')).toBe('16:32');
    // 15:32 UTC w lipcu (CEST, UTC+2) -> 17:32
    expect(formatRetryTimeWarsaw('2026-07-16T15:32:00.000Z')).toBe('17:32');
    // Jawne przesunięcie +01:00
    expect(formatRetryTimeWarsaw('2026-12-16T16:32:00+01:00')).toBe('16:32');
    expect(formatRetryTimeWarsaw(undefined)).toBeNull();
    expect(formatRetryTimeWarsaw('nieprawidłowa-data')).toBeNull();
  });

  it('pokazuje czytelny komunikat o limicie wraz z godziną odblokowania', () => {
    const err = new ApiClientError({
      kind: 'api',
      status: 429,
      code: 'REPORT_LIMIT',
      message: 'Osiągnięto limit zgłoszeń.',
      retryAt: '2026-12-16T16:32:00+01:00',
    });

    expect(formatReportSubmitError(err)).toContain('Kolejne zgłoszenie o 16:32');
  });

  it('pokazuje komunikat zastępczy dla limitu bez poprawnego retryAt', () => {
    const err = new ApiClientError({
      kind: 'api',
      status: 429,
      code: 'REPORT_LIMIT',
      message: 'Limit',
    });

    expect(formatReportSubmitError(err)).toBe(MOBILE_TEXTS.report.errors.limitFallback);
  });

  it('ma własny komunikat dla zablokowanego konta (403 BLOCKED)', () => {
    const err = new ApiClientError({
      kind: 'api',
      status: 403,
      code: 'BLOCKED',
      message: 'Zablokowane',
    });

    expect(formatReportSubmitError(err)).toBe(MOBILE_TEXTS.report.errors.blocked);
  });

  it('przy timeout informuje o konieczności sprawdzenia mapy zamiast ponawiania', () => {
    const err = new ApiClientError({
      kind: 'timeout',
      message: MOBILE_TEXTS.errors.timeout,
    });

    const formatted = formatReportSubmitError(err);
    expect(formatted).toBe(MOBILE_TEXTS.report.errors.timeout);
    expect(formatted.toLowerCase()).toContain('mapę');
  });

  it('obsługuje 409 UNDO_EXPIRED oraz błąd sieci przy wycofaniu', () => {
    const expired = formatUndoError(
      new ApiClientError({
        kind: 'api',
        status: 409,
        code: 'UNDO_EXPIRED',
        message: 'Minął czas.',
      }),
    );
    expect(expired.canRetry).toBe(false);
    expect(expired.message).toBe(MOBILE_TEXTS.report.undoExpired);

    const network = formatUndoError(
      new ApiClientError({
        kind: 'network',
        message: MOBILE_TEXTS.errors.network,
      }),
    );
    expect(network.canRetry).toBe(true);
    expect(network.message).toBe(MOBILE_TEXTS.errors.network);
  });
});
