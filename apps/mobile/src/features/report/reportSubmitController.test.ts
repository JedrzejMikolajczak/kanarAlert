import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOBILE_TEXTS, type CreateIncidentBody, type Incident } from '@kanaralert/shared';
import { ApiClientError } from '../../api/errors';
import { createPendingActionStore, type PendingAction } from '../auth/pendingAction';
import { PENDING_REPORT_MAX_AGE_MS } from './constants';
import { createReportSubmitController, type ReportSubmissionInput } from './reportSubmitController';

const SAMPLE_INPUT: ReportSubmissionInput = {
  category: 'ticket_control',
  stopGroupId: 'sg-kaponiera',
  stopName: 'Rondo Kaponiera',
  line: '5',
  isManualStop: false,
  initiatedCoords: { lat: 52.4083, lon: 16.9125 },
};

function makeIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'inc-101',
    lat: 52.4083,
    lon: 16.9125,
    category: 'ticket_control',
    line: '5',
    stopGroupId: 'sg-kaponiera',
    stopName: 'Rondo Kaponiera',
    createdAt: '2026-12-16T15:30:00+01:00',
    expiresAt: '2026-12-16T15:50:00+01:00',
    status: 'active',
    confirms: 0,
    rejects: 0,
    myVote: null,
    isMine: true,
    ...overrides,
  };
}

describe('reportSubmitController', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('blokuje synchronicznie szybkie podwójne dotknięcie tego samego i dwóch różnych kafelków', async () => {
    let resolveCreate!: (incident: Incident) => void;
    const createIncident = vi.fn(
      () =>
        new Promise<Incident>((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const pendingStore = createPendingActionStore();
    const onIncidentCreated = vi.fn();
    const onCloseSheet = vi.fn();

    const controller = createReportSubmitController({
      createIncident,
      deleteIncident: vi.fn(async () => undefined),
      requireAuth: async (action: PendingAction) => {
        const res = await pendingStore.runImmediate(action);
        return res.status === 'ignored_duplicate' ? 'ignored_duplicate' : 'executed';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => 1_000_000,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated,
      onIncidentDeleted: vi.fn(),
      onCloseSheet,
    });

    const first = controller.submit(SAMPLE_INPUT);
    // Natychmiast po pierwszym wywołaniu blokada synchroniczna jest aktywna
    expect(controller.isSubmittingSync()).toBe(true);

    // Drugie dotknięcie tego samego kafelka -> zablokowane
    const secondSame = await controller.submit(SAMPLE_INPUT);
    expect(secondSame).toBe('blocked_duplicate');

    // Drugie dotknięcie INNEGO kafelka w trakcie wysyłania -> zablokowane
    const secondDifferent = await controller.submit({
      ...SAMPLE_INPUT,
      category: 'breakdown',
    });
    expect(secondDifferent).toBe('blocked_duplicate');

    expect(createIncident).toHaveBeenCalledTimes(1);

    resolveCreate(makeIncident());
    const firstResult = await first;
    expect(firstResult).toBe('submitted');
    expect(controller.isSubmittingSync()).toBe(false);
    expect(onIncidentCreated).toHaveBeenCalledTimes(1);
    expect(onCloseSheet).toHaveBeenCalledTimes(1);
    expect(controller.getState().banner.kind).toBe('confirmed');

    controller.dispose();
  });

  it('pokazuje komunikat o limicie z godziną w Europe/Warsaw i nie wyświetla podwójnego banera auth', async () => {
    const pendingStore = createPendingActionStore();
    const createIncident = vi.fn(async () => {
      throw new ApiClientError({
        kind: 'api',
        status: 429,
        code: 'REPORT_LIMIT',
        message: 'Osiągnięto limit.',
        retryAt: '2026-12-16T16:32:00+01:00',
      });
    });

    const controller = createReportSubmitController({
      createIncident,
      deleteIncident: vi.fn(async () => undefined),
      requireAuth: async (action) => {
        await pendingStore.runImmediate(action);
        return 'executed';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => 1_000_000,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated: vi.fn(),
      onIncidentDeleted: vi.fn(),
      onCloseSheet: vi.fn(),
    });

    const result = await controller.submit(SAMPLE_INPUT);
    expect(result).toBe('failed');
    expect(controller.getState().sheetError).toContain('Kolejne zgłoszenie o 16:32');
    expect(pendingStore.getSnapshot().lastError).toBeNull();

    controller.dispose();
  });

  it('przy timeout nie ponawia POST i informuje o sprawdzeniu mapy', async () => {
    const pendingStore = createPendingActionStore();
    const createIncident = vi.fn(async () => {
      throw new ApiClientError({
        kind: 'timeout',
        message: MOBILE_TEXTS.errors.timeout,
      });
    });

    const controller = createReportSubmitController({
      createIncident,
      deleteIncident: vi.fn(async () => undefined),
      requireAuth: async (action) => {
        await pendingStore.runImmediate(action);
        return 'executed';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => 1_000_000,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated: vi.fn(),
      onIncidentDeleted: vi.fn(),
      onCloseSheet: vi.fn(),
    });

    await controller.submit(SAMPLE_INPUT);
    expect(createIncident).toHaveBeenCalledTimes(1);
    expect(controller.getState().sheetError).toBe(MOBILE_TEXTS.report.errors.timeout);

    controller.dispose();
  });

  it('obsługuje pasek „Cofnij” przez 10 s, wycofanie oraz 409 UNDO_EXPIRED', async () => {
    vi.useFakeTimers();
    let now = 1_000_000;
    const pendingStore = createPendingActionStore();
    const deleteIncident = vi.fn(async () => undefined);
    const onIncidentDeleted = vi.fn();

    const controller = createReportSubmitController({
      createIncident: async () => makeIncident(),
      deleteIncident,
      requireAuth: async (action) => {
        await pendingStore.runImmediate(action);
        return 'executed';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => now,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated: vi.fn(),
      onIncidentDeleted,
      onCloseSheet: vi.fn(),
      undoDurationMs: 10_000,
      withdrawnDurationMs: 3_000,
    });

    await controller.submit(SAMPLE_INPUT);
    expect(controller.getState().banner.kind).toBe('confirmed');

    // Wycofanie w trakcie 10 s
    await controller.undoCurrent();
    expect(deleteIncident).toHaveBeenCalledWith('inc-101');
    expect(onIncidentDeleted).toHaveBeenCalledWith('inc-101');
    expect(controller.getState().banner.kind).toBe('withdrawn');

    // Po 3 s komunikat „Wycofano” znika
    vi.advanceTimersByTime(3_000);
    expect(controller.getState().banner.kind).toBe('idle');

    // Przypadek 409 UNDO_EXPIRED
    deleteIncident.mockRejectedValueOnce(
      new ApiClientError({
        kind: 'api',
        status: 409,
        code: 'UNDO_EXPIRED',
        message: 'Minął czas.',
      }),
    );

    await controller.submit(SAMPLE_INPUT);
    await controller.undoCurrent();
    const bannerAfterExpired = controller.getState().banner;
    expect(bannerAfterExpired.kind).toBe('confirmed');
    if (bannerAfterExpired.kind === 'confirmed') {
      expect(bannerAfterExpired.undoError).toBe(MOBILE_TEXTS.report.undoExpired);
      expect(bannerAfterExpired.canRetryUndo).toBe(false);
    }

    // Automatyczne zniknięcie po 10 s bez wycofania
    await controller.submit(SAMPLE_INPUT);
    expect(controller.getState().banner.kind).toBe('confirmed');
    now += 10_000;
    vi.advanceTimersByTime(10_000);
    expect(controller.getState().banner.kind).toBe('idle');

    controller.dispose();
  });

  it('dla gościa wysyła zgłoszenie raz po zalogowaniu z tym samym przystankiem i linią', async () => {
    let now = 1_000_000;
    const pendingStore = createPendingActionStore();
    const sentBodies: CreateIncidentBody[] = [];

    const controller = createReportSubmitController({
      createIncident: async (body) => {
        sentBodies.push(body);
        return makeIncident({
          category: body.category,
          stopGroupId: body.stopGroupId,
          line: body.line,
        });
      },
      deleteIncident: vi.fn(async () => undefined),
      requireAuth: async (action) => {
        pendingStore.setPending(action);
        return 'redirected';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => now,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated: vi.fn(),
      onIncidentDeleted: vi.fn(),
      onCloseSheet: vi.fn(),
    });

    const result = await controller.submit(SAMPLE_INPUT);
    expect(result).toBe('redirected');
    expect(sentBodies).toHaveLength(0);

    // Gość loguje się po 30 sekundach w tym samym miejscu
    now += 30_000;
    await pendingStore.consumeAndRun();
    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0]).toEqual({
      category: 'ticket_control',
      stopGroupId: 'sg-kaponiera',
      line: '5',
    });
    expect(controller.getState().banner.kind).toBe('confirmed');

    // Ponowne consumeAndRun nie wysyła duplikatu
    await pendingStore.consumeAndRun();
    expect(sentBodies).toHaveLength(1);

    controller.dispose();
  });

  it('nie wysyła po cichu starej lokalizacji, gdy logowanie gościa trwało ponad 2 min', async () => {
    let now = 1_000_000;
    const pendingStore = createPendingActionStore();
    const createIncident = vi.fn(async () => makeIncident());

    const controller = createReportSubmitController({
      createIncident,
      deleteIncident: vi.fn(async () => undefined),
      requireAuth: async (action) => {
        pendingStore.setPending(action);
        return 'redirected';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => now,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated: vi.fn(),
      onIncidentDeleted: vi.fn(),
      onCloseSheet: vi.fn(),
    });

    await controller.submit(SAMPLE_INPUT);

    // Logowanie trwało 2 minuty i 10 sekund
    now += PENDING_REPORT_MAX_AGE_MS + 10_000;
    await pendingStore.consumeAndRun();

    expect(createIncident).not.toHaveBeenCalled();
    expect(controller.getState().banner.kind).toBe('stale_after_login');

    controller.dispose();
  });

  it('spóźniona odpowiedź cofania dla A nie nadpisuje paska nowszego zgłoszenia B (sukces ani błąd)', async () => {
    let resolveDeleteA!: () => void;
    let rejectDeleteB!: (err: unknown) => void;
    const pendingStore = createPendingActionStore();
    const onIncidentDeleted = vi.fn();

    let seq = 0;
    const createIncident = vi.fn(async () => {
      seq += 1;
      return makeIncident({ id: `inc-${seq}` });
    });

    const deleteIncident = vi
      .fn<(id: string) => Promise<void>>()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveDeleteA = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectDeleteB = reject;
          }),
      );

    const controller = createReportSubmitController({
      createIncident,
      deleteIncident,
      requireAuth: async (action) => {
        await pendingStore.runImmediate(action);
        return 'executed';
      },
      dismissPendingActionError: () => pendingStore.clearError(),
      nowMs: () => 1_000_000,
      getCurrentCoords: () => SAMPLE_INPUT.initiatedCoords,
      onIncidentCreated: vi.fn(),
      onIncidentDeleted,
      onCloseSheet: vi.fn(),
    });

    // Wysłanie A i rozpoczęcie cofania A przy wolnej sieci
    await controller.submit(SAMPLE_INPUT);
    const undoAPromise = controller.undoCurrent();

    // Zanim wróci odpowiedź DELETE dla A, użytkownik wysyła B
    await controller.submit({ ...SAMPLE_INPUT, category: 'crowding' });
    const bannerBeforeUndoA = controller.getState().banner;
    expect(bannerBeforeUndoA.kind).toBe('confirmed');
    if (bannerBeforeUndoA.kind === 'confirmed') {
      expect(bannerBeforeUndoA.incident.id).toBe('inc-2');
    }

    // Spóźniony sukces DELETE dla A usuwa A z cache, ale NIE nadpisuje paska B
    resolveDeleteA();
    await undoAPromise;
    expect(onIncidentDeleted).toHaveBeenCalledWith('inc-1');
    const bannerAfterUndoA = controller.getState().banner;
    expect(bannerAfterUndoA.kind).toBe('confirmed');
    if (bannerAfterUndoA.kind === 'confirmed') {
      expect(bannerAfterUndoA.incident.id).toBe('inc-2');
    }

    // Teraz cofanie B przy wolnej sieci kończy się błędem po wysłaniu C -> błąd B NIE psuje paska C
    const undoBPromise = controller.undoCurrent();
    await controller.submit({ ...SAMPLE_INPUT, category: 'breakdown' });
    rejectDeleteB(
      new ApiClientError({
        kind: 'api',
        status: 409,
        code: 'UNDO_EXPIRED',
        message: 'Minął czas.',
      }),
    );
    await undoBPromise;

    const bannerAfterUndoBError = controller.getState().banner;
    expect(bannerAfterUndoBError.kind).toBe('confirmed');
    if (bannerAfterUndoBError.kind === 'confirmed') {
      expect(bannerAfterUndoBError.incident.id).toBe('inc-3');
      expect(bannerAfterUndoBError.undoError).toBeNull();
    }

    controller.dispose();
  });
});
