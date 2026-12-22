import { CATEGORIES, CATEGORY_IDS, type CategoryId } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  MAX_TTL_MULTIPLIER,
  REJECT_NET_THRESHOLD,
  REPORT_LIMIT_MAX,
  REPORT_LIMIT_WINDOW_MS,
  UNDO_WINDOW_MS,
  applyVoteRule,
  computeExtendedExpiresAt,
  computeInitialExpiresAt,
  computeMaxExpiresAt,
  evaluateReportLimit,
  getCategoryTtlMs,
  isIncidentActive,
  isWithinUndoWindow,
  resolveIncidentStatus,
  roundUpToWholeSecondMs,
  shouldRejectIncident,
} from './rules';

const BASE_MS = Date.parse('2026-12-16T15:30:00+01:00');

describe('incidents pure rules', () => {
  it('exports expected business rule constants', () => {
    expect(REPORT_LIMIT_MAX).toBe(5);
    expect(REPORT_LIMIT_WINDOW_MS).toBe(3_600_000);
    expect(REJECT_NET_THRESHOLD).toBe(3);
    expect(MAX_TTL_MULTIPLIER).toBe(3);
    expect(UNDO_WINDOW_MS).toBe(60_000);
  });

  describe.each(CATEGORIES.map((c) => [c.id, c.ttlS * 1000] as const))(
    'expiration and extension for category %s (TTL=%i ms)',
    (category: CategoryId, ttlMs: number) => {
      it('computes initial expiration and expires exactly at expiresAt', () => {
        expect(getCategoryTtlMs(category)).toBe(ttlMs);
        const expiresAt = computeInitialExpiresAt(category, BASE_MS);
        expect(expiresAt).toBe(BASE_MS + ttlMs);

        // 1 ms przed wygaśnięciem -> aktywne
        expect(resolveIncidentStatus('active', expiresAt, expiresAt - 1)).toBe('active');
        expect(isIncidentActive('active', expiresAt, expiresAt - 1)).toBe(true);

        // Dokładnie w expiresAt -> wygasłe
        expect(resolveIncidentStatus('active', expiresAt, expiresAt)).toBe('expired');
        expect(isIncidentActive('active', expiresAt, expiresAt)).toBe(false);

        // 1 ms po wygaśnięciu -> wygasłe
        expect(resolveIncidentStatus('active', expiresAt, expiresAt + 1)).toBe('expired');
      });

      it('never shortens expiresAt on early confirm, extends when now + TTL/2 > expiresAt, and caps at 3xTTL', () => {
        const createdAtMs = BASE_MS;
        const initialExpiresAt = computeInitialExpiresAt(category, createdAtMs);
        const maxExpiresAt = computeMaxExpiresAt(category, createdAtMs);
        expect(maxExpiresAt).toBe(createdAtMs + ttlMs * 3);

        // Potwierdzenie zaraz po utworzeniu -> nie skraca czasu
        const earlyConfirm = computeExtendedExpiresAt({
          category,
          createdAtMs,
          expiresAtMs: initialExpiresAt,
          nowMs: createdAtMs + 1000,
        });
        expect(earlyConfirm).toBe(initialExpiresAt);

        // Potwierdzenie w połowie TTL -> now + TTL/2 === initialExpiresAt (bez zmiany)
        const midpointConfirm = computeExtendedExpiresAt({
          category,
          createdAtMs,
          expiresAtMs: initialExpiresAt,
          nowMs: createdAtMs + ttlMs / 2,
        });
        expect(midpointConfirm).toBe(initialExpiresAt);

        // Potwierdzenie 1 ms po połowie TTL -> wydłuża dokładnie o 1 ms
        const justAfterMidpoint = computeExtendedExpiresAt({
          category,
          createdAtMs,
          expiresAtMs: initialExpiresAt,
          nowMs: createdAtMs + ttlMs / 2 + 1,
        });
        expect(justAfterMidpoint).toBe(initialExpiresAt + 1);

        // Wielokrotne potwierdzenia stopniowo dochodzą do granicy 3xTTL i nie mogą jej przekroczyć
        let currentExpiresAt = initialExpiresAt;
        for (let step = 1; step <= 8; step += 1) {
          const confirmAt = currentExpiresAt - 1;
          currentExpiresAt = computeExtendedExpiresAt({
            category,
            createdAtMs,
            expiresAtMs: currentExpiresAt,
            nowMs: confirmAt,
          });
        }
        expect(currentExpiresAt).toBe(maxExpiresAt);

        // Potwierdzenie tuż przed 3xTTL nie przekracza 3xTTL
        const atCap = computeExtendedExpiresAt({
          category,
          createdAtMs,
          expiresAtMs: maxExpiresAt,
          nowMs: maxExpiresAt - 1,
        });
        expect(atCap).toBe(maxExpiresAt);
      });
    },
  );

  it('covers all 6 categories in CATEGORY_IDS', () => {
    expect(CATEGORY_IDS).toHaveLength(6);
  });

  it('keeps non-active statuses unchanged regardless of nowMs', () => {
    const expiresAt = BASE_MS + 600_000;
    for (const status of ['expired', 'rejected', 'removed', 'withdrawn'] as const) {
      expect(resolveIncidentStatus(status, expiresAt, BASE_MS)).toBe(status);
      expect(resolveIncidentStatus(status, expiresAt, expiresAt + 1000)).toBe(status);
      expect(isIncidentActive(status, expiresAt, BASE_MS)).toBe(false);
    }
  });

  it('checks undo window inclusively at 60 s boundary', () => {
    expect(isWithinUndoWindow(BASE_MS, BASE_MS + UNDO_WINDOW_MS - 1)).toBe(true);
    expect(isWithinUndoWindow(BASE_MS, BASE_MS + UNDO_WINDOW_MS)).toBe(true);
    expect(isWithinUndoWindow(BASE_MS, BASE_MS + UNDO_WINDOW_MS + 1)).toBe(false);
  });

  it('applies vote rules without double counting and ignores repeated identical votes', () => {
    const ttlMs = getCategoryTtlMs('ticket_control');
    const createdAtMs = BASE_MS;
    const expiresAtMs = computeInitialExpiresAt('ticket_control', createdAtMs);
    const laterNow = createdAtMs + ttlMs - 60_000; // 19 min po utworzeniu (TTL = 20 min)

    // Nowy confirm -> +1 confirm i wydłużenie do now + 10 min
    const confirm1 = applyVoteRule({
      category: 'ticket_control',
      createdAtMs,
      expiresAtMs,
      confirms: 0,
      rejects: 0,
      previousVote: null,
      nextVote: 'confirm',
      nowMs: laterNow,
    });
    expect(confirm1).toEqual({
      changed: true,
      confirms: 1,
      rejects: 0,
      expiresAtMs: laterNow + ttlMs / 2,
      status: 'active',
    });

    // Powtórzenie confirm -> brak zmian liczników i brak przedłużenia
    const repeatConfirm = applyVoteRule({
      category: 'ticket_control',
      createdAtMs,
      expiresAtMs: confirm1.expiresAtMs,
      confirms: confirm1.confirms,
      rejects: confirm1.rejects,
      previousVote: 'confirm',
      nextVote: 'confirm',
      nowMs: confirm1.expiresAtMs - 1000,
    });
    expect(repeatConfirm).toEqual({
      changed: false,
      confirms: 1,
      rejects: 0,
      expiresAtMs: confirm1.expiresAtMs,
      status: 'active',
    });

    // Zmiana confirm -> reject: bez podwójnego liczenia i bez skracania expiresAt
    const switchToReject = applyVoteRule({
      category: 'ticket_control',
      createdAtMs,
      expiresAtMs: confirm1.expiresAtMs,
      confirms: 1,
      rejects: 0,
      previousVote: 'confirm',
      nextVote: 'reject',
      nowMs: confirm1.expiresAtMs - 1000,
    });
    expect(switchToReject).toEqual({
      changed: true,
      confirms: 0,
      rejects: 1,
      expiresAtMs: confirm1.expiresAtMs,
      status: 'active',
    });

    // Powtórzenie reject -> brak zmian
    const repeatReject = applyVoteRule({
      category: 'ticket_control',
      createdAtMs,
      expiresAtMs: switchToReject.expiresAtMs,
      confirms: 0,
      rejects: 1,
      previousVote: 'reject',
      nextVote: 'reject',
      nowMs: switchToReject.expiresAtMs - 1000,
    });
    expect(repeatReject).toEqual({
      changed: false,
      confirms: 0,
      rejects: 1,
      expiresAtMs: switchToReject.expiresAtMs,
      status: 'active',
    });

    // Zmiana reject -> confirm: wydłuża jak zwykłe potwierdzenie
    const switchBackNow = switchToReject.expiresAtMs - 30_000;
    const switchToConfirm = applyVoteRule({
      category: 'ticket_control',
      createdAtMs,
      expiresAtMs: switchToReject.expiresAtMs,
      confirms: 0,
      rejects: 1,
      previousVote: 'reject',
      nextVote: 'confirm',
      nowMs: switchBackNow,
    });
    expect(switchToConfirm).toEqual({
      changed: true,
      confirms: 1,
      rejects: 0,
      expiresAtMs: switchBackNow + ttlMs / 2,
      status: 'active',
    });
  });

  it('rejects incident when rejects - confirms >= 3', () => {
    expect(shouldRejectIncident(0, 2)).toBe(false);
    expect(shouldRejectIncident(0, 3)).toBe(true);
    expect(shouldRejectIncident(1, 3)).toBe(false);
    expect(shouldRejectIncident(1, 4)).toBe(true);

    const createdAtMs = BASE_MS;
    const expiresAtMs = computeInitialExpiresAt('danger', createdAtMs);

    // 2 odrzucenia + 1 nowe odrzucenie -> status 'rejected'
    const thirdReject = applyVoteRule({
      category: 'danger',
      createdAtMs,
      expiresAtMs,
      confirms: 0,
      rejects: 2,
      previousVote: null,
      nextVote: 'reject',
      nowMs: createdAtMs + 5_000,
    });
    expect(thirdReject.status).toBe('rejected');
    expect(thirdReject.confirms).toBe(0);
    expect(thirdReject.rejects).toBe(3);
    expect(thirdReject.expiresAtMs).toBe(expiresAtMs);

    // 1 confirm, 2 rejects -> zmiana confirm na reject daje 0 confirms, 3 rejects -> 'rejected'
    const flipReject = applyVoteRule({
      category: 'danger',
      createdAtMs,
      expiresAtMs,
      confirms: 1,
      rejects: 2,
      previousVote: 'confirm',
      nextVote: 'reject',
      nowMs: createdAtMs + 5_000,
    });
    expect(flipReject.status).toBe('rejected');
    expect(flipReject.confirms).toBe(0);
    expect(flipReject.rejects).toBe(3);
  });

  it('evaluates report limit accurately around the exact 60 min boundary', () => {
    const timestamps = [
      BASE_MS,
      BASE_MS + 60_000,
      BASE_MS + 120_000,
      BASE_MS + 180_000,
      BASE_MS + 240_000,
    ];

    // 4 zgłoszenia -> dozwolone
    expect(evaluateReportLimit(timestamps.slice(0, 4), BASE_MS + 240_000)).toEqual({
      allowed: true,
    });

    // 5 zgłoszeń w oknie -> zablokowane, retryAt = najstarsze + 60 min
    const expectedRetryAt = BASE_MS + REPORT_LIMIT_WINDOW_MS;
    expect(evaluateReportLimit(timestamps, BASE_MS + 240_000)).toEqual({
      allowed: false,
      retryAtMs: expectedRetryAt,
    });

    // 1 ms przed retryAt -> nadal zablokowane
    expect(evaluateReportLimit(timestamps, expectedRetryAt - 1)).toEqual({
      allowed: false,
      retryAtMs: expectedRetryAt,
    });

    // Dokładnie w retryAt (60 min po najstarszym) -> dozwolone
    expect(evaluateReportLimit(timestamps, expectedRetryAt)).toEqual({
      allowed: true,
    });

    // Nieposortowane wejście i starsze wpisy spoza okna są poprawnie filtrowane
    const unsortedWithOld = [
      BASE_MS + 240_000,
      BASE_MS - 10_000,
      BASE_MS + 60_000,
      BASE_MS,
      BASE_MS + 180_000,
      BASE_MS + 120_000,
    ];
    expect(evaluateReportLimit(unsortedWithOld, expectedRetryAt - 1)).toEqual({
      allowed: false,
      retryAtMs: expectedRetryAt,
    });
  });

  it('rounds retryAtMs up to whole second only when sub-second ms are present', () => {
    expect(roundUpToWholeSecondMs(BASE_MS)).toBe(BASE_MS);
    expect(roundUpToWholeSecondMs(BASE_MS + 1)).toBe(BASE_MS + 1000);
    expect(roundUpToWholeSecondMs(BASE_MS + 999)).toBe(BASE_MS + 1000);
    expect(roundUpToWholeSecondMs(BASE_MS + 1000)).toBe(BASE_MS + 1000);
  });
});
