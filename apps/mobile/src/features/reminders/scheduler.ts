import {
  buildTimeChangeReminder,
  computeJourneyDepartureTiming,
  hasSignificantTimingChange,
  isOwnReminderIdentifier,
  planJourneyReminders,
  toDisplayedMinute,
  toReminderIdentifier,
} from './planner';
import {
  REMINDER_DATA_SOURCE,
  type JourneyDepartureTiming,
  type PlannedReminder,
  type ReminderClearResult,
  type ReminderKind,
  type ReminderNotificationsAdapter,
  type ReminderPermissionStatus,
  type ReminderSlot,
  type ReminderSyncInput,
  type ReminderSyncResult,
} from './types';

/** Minimalna różnica (w minutach) od ostatniego alertu lub dostarczonego slotu wymagana do ponownego powiadomienia. */
export const SUBSEQUENT_ALERT_MIN_DELTA_MIN = 5;
/** Minimalny odstęp czasu rzeczywistego (w ms) między kolejnymi niepilnymi alertami o opóźnieniu lub ponownym odwołaniu. */
export const SUBSEQUENT_ALERT_COOLDOWN_MS = 5 * 60_000;

const REARM_DELIVERED_SLOT_MIN_DELTA_MS = SUBSEQUENT_ALERT_MIN_DELTA_MIN * 60_000;

type TrackedFutureSlot = {
  readonly identifier: string;
  readonly slot: ReminderSlot;
  readonly contentKey: string;
  /** Chwila wyzwolenia zaplanowana w OS (w osi czasu appClock). */
  readonly triggerAtMs: number;
  /** Rodzaje przypomnień scalone w ten slot (np. leave_now + before_departure). */
  readonly mergedSlots: readonly ReminderSlot[];
};

type ActiveSessionRecord = {
  readonly sessionId: number;
  readonly timing: JourneyDepartureTiming;
  readonly futureSlots: Map<ReminderSlot, TrackedFutureSlot>;
  /** Sloty, które już zadzwoniły (zaplanowane po upływie czasu lub natychmiastowe), wraz z chwilą dostarczenia. */
  readonly deliveredSlots: Map<ReminderSlot, number>;
  /** Chwila ostatniego wysłanego alertu o odwołaniu kursu (niezerowana przy chwilowym przywróceniu). */
  readonly lastCanceledAlertAtMs: number | null;
  /** Czy w tej sesji wysłano już jednorazowy alert o przywróceniu kursu po odwołaniu. */
  readonly recoveredFromCanceledNotified: boolean;
  readonly lastNotifiedDepartMinute: number;
  readonly lastAlertAtMs: number | null;
};

export type ReminderController = {
  /** Sprawdza stan zgody bez pokazywania systemowego okna. Nigdy nie rzuca błędu. */
  getPermissionStatus: () => Promise<ReminderPermissionStatus>;
  /** Pyta o zgodę użytkownika — wywoływane wyłącznie jawnie. Nigdy nie rzuca błędu. */
  requestPermission: () => Promise<ReminderPermissionStatus>;
  /** Synchronizuje przypomnienia dla podanej sesji podróży. Odporne na równoległe wywołania i błędy. */
  sync: (input: ReminderSyncInput) => Promise<ReminderSyncResult>;
  /** Kasuje wszystkie zaplanowane i widoczne przypomnienia z własnym przedrostkiem (w tym osierocone). */
  clear: () => Promise<ReminderClearResult>;
};

export type CreateReminderControllerOptions = {
  readonly adapter: ReminderNotificationsAdapter;
  readonly getNowMs: () => number;
};

function buildFutureSlotContentKey(
  reminder: PlannedReminder,
  timing: JourneyDepartureTiming,
): string {
  const triggerMinute = toDisplayedMinute(reminder.triggerAtMs);
  const delayKey = timing.delayMinutes ?? 'on_time';
  if (reminder.slot === 'before_departure') {
    return `${reminder.slot}|${triggerMinute}|${timing.departMinute}|${delayKey}|${timing.source}|${timing.line}|${timing.stopName}`;
  }
  return `${reminder.slot}|${triggerMinute}|${timing.leaveMinute}|${timing.departMinute}|${reminder.mergedKinds.join(',')}|${delayKey}|${timing.source}|${timing.line}|${timing.stopName}`;
}

function extractMergedFutureSlots(reminder: PlannedReminder): ReminderSlot[] {
  const slots = new Set<ReminderSlot>();
  if (reminder.slot !== 'immediate') {
    slots.add(reminder.slot);
  }
  for (const kind of reminder.mergedKinds) {
    if (kind === 'before_leave' || kind === 'leave_now' || kind === 'before_departure') {
      slots.add(kind);
    }
  }
  return Array.from(slots);
}

/**
 * Wyznacza aktualną mapę dostarczonych slotów i aktywnych (jeszcze niedostarczonych) slotów
 * względem bieżącego czasu `nowMs`.
 */
function partitionSlotsByDelivery(
  previousSession: ActiveSessionRecord,
  nowMs: number,
): {
  deliveredSlots: Map<ReminderSlot, number>;
  pendingFutureSlots: Map<ReminderSlot, TrackedFutureSlot>;
  expiredFutureSlots: TrackedFutureSlot[];
} {
  const deliveredSlots = new Map<ReminderSlot, number>(previousSession.deliveredSlots);
  const pendingFutureSlots = new Map<ReminderSlot, TrackedFutureSlot>();
  const expiredFutureSlots: TrackedFutureSlot[] = [];

  for (const [slot, tracked] of previousSession.futureSlots.entries()) {
    if (tracked.triggerAtMs <= nowMs) {
      expiredFutureSlots.push(tracked);
      for (const deliveredSlot of tracked.mergedSlots) {
        const prev = deliveredSlots.get(deliveredSlot);
        if (prev === undefined || tracked.triggerAtMs > prev) {
          deliveredSlots.set(deliveredSlot, tracked.triggerAtMs);
        }
      }
    } else {
      pendingFutureSlots.set(slot, tracked);
    }
  }

  return { deliveredSlots, pendingFutureSlots, expiredFutureSlots };
}

function shouldSkipAlreadyDeliveredSlot(
  reminder: PlannedReminder,
  deliveredSlots: ReadonlyMap<ReminderSlot, number>,
): boolean {
  const firedAtMs = deliveredSlots.get(reminder.slot);
  if (firedAtMs === undefined) {
    return false;
  }
  // Przy drobnych przesunięciach (< 5 min) nie planujemy ponownie przypomnienia, które już zadzwoniło.
  // Ponowne zaplanowanie ma sens dopiero przy dużym przesunięciu (>= 5 min).
  return reminder.triggerAtMs - firedAtMs < REARM_DELIVERED_SLOT_MIN_DELTA_MS;
}

function emptySyncResult(
  status: ReminderSyncResult['status'],
  permission: ReminderPermissionStatus | null,
  ok: boolean,
): ReminderSyncResult {
  return {
    ok,
    status,
    permission,
    scheduledIdentifiers: [],
    canceledIdentifiers: [],
    immediateKind: null,
  };
}

function isCooldownElapsed(lastAtMs: number | null, nowMs: number): boolean {
  if (lastAtMs === null) {
    return true;
  }
  return nowMs < lastAtMs || nowMs - lastAtMs >= SUBSEQUENT_ALERT_COOLDOWN_MS;
}

function shouldEmitDelayAlert(params: {
  readonly previousSession: ActiveSessionRecord;
  readonly deliveredSlots: ReadonlyMap<ReminderSlot, number>;
  readonly nextTiming: JourneyDepartureTiming;
  readonly nowMs: number;
  readonly nowMinute: number;
}): {
  shouldEmit: boolean;
  isUrgentLeave: boolean;
  isRecoveryAlert: boolean;
} {
  const { previousSession, deliveredSlots, nextTiming, nowMs, nowMinute } = params;

  const leaveMovedEarlier = nextTiming.leaveMinute < previousSession.timing.leaveMinute;
  const leaveAlreadyDelivered = deliveredSlots.has('leave_now');

  // Pilny alert „Wyjdź teraz” tylko wtedy, gdy chwila wyjścia FAKTYCZNIE przesunęła się wcześniej
  // na „już” (<= teraz) i użytkownik nie dostał jeszcze żadnego „Wyjdź teraz”.
  const isUrgentLeave =
    leaveMovedEarlier && nextTiming.leaveMinute <= nowMinute && !leaveAlreadyDelivered;

  if (isUrgentLeave) {
    return { shouldEmit: true, isUrgentLeave: true, isRecoveryAlert: false };
  }

  // Przywrócenie kursu po odwołaniu może dać najwyżej jeden alert w sesji.
  const recoveredFromCanceled = previousSession.timing.canceled && !nextTiming.canceled;
  if (recoveredFromCanceled) {
    if (!previousSession.recoveredFromCanceledNotified) {
      return { shouldEmit: true, isUrgentLeave: false, isRecoveryAlert: true };
    }
    return { shouldEmit: false, isUrgentLeave: false, isRecoveryAlert: false };
  }

  const departChanged = nextTiming.departMinute !== previousSession.timing.departMinute;
  if (!departChanged) {
    return { shouldEmit: false, isUrgentLeave: false, isRecoveryAlert: false };
  }

  const deltaFromLastNotified = Math.abs(
    nextTiming.departMinute - previousSession.lastNotifiedDepartMinute,
  );
  if (deltaFromLastNotified < 1) {
    return { shouldEmit: false, isUrgentLeave: false, isRecoveryAlert: false };
  }

  // Pierwsza zmiana godziny w sesji daje dokładnie jedno powiadomienie.
  if (previousSession.lastAlertAtMs === null) {
    return { shouldEmit: true, isUrgentLeave: false, isRecoveryAlert: false };
  }

  // Kolejne wahania / stopniowe narastanie opóźnienia aktualizują zaplanowane sloty po cichu,
  // a alert z dźwiękiem wysyłamy dopiero po wyraźnej zmianie i upływie odstępu czasu.
  const cooldownElapsed = isCooldownElapsed(previousSession.lastAlertAtMs, nowMs);
  const largeDelta = deltaFromLastNotified >= SUBSEQUENT_ALERT_MIN_DELTA_MIN;

  return {
    shouldEmit: cooldownElapsed && largeDelta,
    isUrgentLeave: false,
    isRecoveryAlert: false,
  };
}

/**
 * Tworzy kontroler synchronizacji przypomnień:
 * - serializuje operacje na adapterze i przerywa nieaktualne (szybkie start → koniec → start),
 * - podmienia tylko zmienione sloty bez duplikatów i bez gubienia zbliżających się przypomnień,
 * - pamięta dostarczone sloty, więc przypomnienie, które już zadzwoniło, nie dzwoni drugi raz
 *   przy drobnych przesunięciach (< 5 min),
 * - wysyła jedno powiadomienie przy opóźnieniu i odwołaniu (tłumi wahania/serie), a natychmiast
 *   alarmuje przy pierwszym odwołaniu lub gdy przesunięcie faktycznie wyprzedza nową chwilę wyjścia,
 * - czyści wyłącznie własne identyfikatory (`kanaralert:reminder:*`), także po ubiciu aplikacji,
 * - przechwytuje błędy adaptera i brak zgody, nigdy nie rzucając nieobsłużonego wyjątku.
 */
export function createReminderController(
  options: CreateReminderControllerOptions,
): ReminderController {
  const { adapter, getNowMs } = options;

  let latestRevision = 0;
  let queueTail: Promise<void> = Promise.resolve();
  let activeSession: ActiveSessionRecord | null = null;
  /** Wymusza wyczyszczenie zaplanowanych powiadomień w OS (np. po przerwaniu lub błędzie adaptera). */
  let needsOrphanCleanup = true;

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const resultPromise = queueTail.then(work, work);
    queueTail = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  };

  const cancelOwnedScheduledInAdapter = async (): Promise<{
    ok: boolean;
    canceledIdentifiers: string[];
  }> => {
    let hadError = false;
    const canceledIdentifiers: string[] = [];

    let scheduledIds: string[] = [];
    try {
      const allScheduled = await adapter.getAllScheduledIdentifiers();
      scheduledIds = allScheduled.filter(isOwnReminderIdentifier);
    } catch {
      hadError = true;
    }

    for (const id of scheduledIds) {
      try {
        await adapter.cancelScheduled(id);
        canceledIdentifiers.push(id);
      } catch {
        hadError = true;
      }
    }

    return {
      ok: !hadError,
      canceledIdentifiers,
    };
  };

  const clearOwnedNotificationsInAdapter = async (): Promise<{
    ok: boolean;
    canceledIdentifiers: string[];
    dismissedCount: number;
  }> => {
    let hadError = false;
    let dismissedCount = 0;

    try {
      await adapter.ensureConfigured();
    } catch {
      hadError = true;
    }

    const scheduledCleanup = await cancelOwnedScheduledInAdapter();
    if (!scheduledCleanup.ok) {
      hadError = true;
    }

    let presentedIds: string[] = [];
    try {
      const allPresented = await adapter.getPresentedIdentifiers();
      presentedIds = allPresented.filter(isOwnReminderIdentifier);
    } catch {
      hadError = true;
    }

    for (const id of presentedIds) {
      try {
        await adapter.dismissPresented(id);
        dismissedCount += 1;
      } catch {
        hadError = true;
      }
    }

    if (!hadError) {
      needsOrphanCleanup = false;
    }

    return {
      ok: !hadError,
      canceledIdentifiers: scheduledCleanup.canceledIdentifiers,
      dismissedCount,
    };
  };

  const schedulePlannedReminder = async (reminder: PlannedReminder): Promise<string> => {
    return adapter.schedule({
      identifier: reminder.identifier,
      title: reminder.title,
      body: reminder.body,
      delaySeconds: reminder.delaySeconds,
      silent: reminder.silent,
      data: {
        source: REMINDER_DATA_SOURCE,
        kind: reminder.kind,
        slot: reminder.slot,
      },
    });
  };

  const dismissImmediateBestEffort = async (): Promise<void> => {
    const immediateId = toReminderIdentifier('immediate');
    try {
      await adapter.cancelScheduled(immediateId);
    } catch {
      // Ignorujemy brak zaplanowanego slotu natychmiastowego.
    }
    try {
      await adapter.dismissPresented(immediateId);
    } catch {
      // Ignorujemy brak widocznego powiadomienia.
    }
  };

  const getPermissionStatus = async (): Promise<ReminderPermissionStatus> => {
    try {
      return await adapter.getPermissionStatus();
    } catch {
      return 'denied';
    }
  };

  const requestPermission = async (): Promise<ReminderPermissionStatus> => {
    try {
      await adapter.ensureConfigured();
      return await adapter.requestPermission();
    } catch {
      return 'denied';
    }
  };

  const clear = (): Promise<ReminderClearResult> => {
    latestRevision += 1;
    const myRevision = latestRevision;

    return enqueue(async (): Promise<ReminderClearResult> => {
      activeSession = null;
      needsOrphanCleanup = true;

      // Nawet jeśli po clear() przyszło już nowe sync(), czyścimy stan w OS,
      // żeby po przerwanym poprzednim sync() nie zostały śmieci.
      const cleanup = await clearOwnedNotificationsInAdapter();

      if (myRevision !== latestRevision && !cleanup.ok) {
        needsOrphanCleanup = true;
      }

      return {
        ok: cleanup.ok,
        canceledCount: cleanup.canceledIdentifiers.length,
        dismissedCount: cleanup.dismissedCount,
      };
    });
  };

  const sync = (input: ReminderSyncInput): Promise<ReminderSyncResult> => {
    latestRevision += 1;
    const myRevision = latestRevision;

    return enqueue(async (): Promise<ReminderSyncResult> => {
      const isSuperseded = (): boolean => myRevision !== latestRevision;

      if (isSuperseded()) {
        return emptySyncResult('superseded', null, true);
      }

      const nowMs =
        typeof input.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : getNowMs();
      const calcInput = {
        ...input,
        nowMs,
      };

      let permission: ReminderPermissionStatus;
      try {
        await adapter.ensureConfigured();
        if (isSuperseded()) {
          return emptySyncResult('superseded', null, true);
        }
        permission = await adapter.getPermissionStatus();
      } catch {
        return emptySyncResult('error', null, false);
      }

      if (isSuperseded()) {
        return emptySyncResult('superseded', permission, true);
      }

      if (permission !== 'granted') {
        return emptySyncResult('permission_denied', permission, false);
      }

      const nextTiming = computeJourneyDepartureTiming(calcInput);
      if (!nextTiming || (!nextTiming.canceled && nextTiming.minutesToDeparture < 0)) {
        const hadActive = activeSession !== null || needsOrphanCleanup;
        activeSession = null;
        if (!hadActive) {
          return emptySyncResult('cleared', permission, true);
        }
        const cleanup = await clearOwnedNotificationsInAdapter();
        return {
          ok: cleanup.ok,
          status: cleanup.ok ? 'cleared' : 'error',
          permission,
          scheduledIdentifiers: [],
          canceledIdentifiers: cleanup.canceledIdentifiers,
          immediateKind: null,
        };
      }

      // O tym, czy to nowa podróż, decyduje wyłącznie zmiana sessionId (nie flaga sprzątania).
      const isNewSession = activeSession === null || activeSession.sessionId !== input.sessionId;
      const nowMinute = toDisplayedMinute(nowMs);

      // --- Ścieżka 1: Nowa sesja podróży ---
      if (isNewSession) {
        const cleanup = await clearOwnedNotificationsInAdapter();
        if (isSuperseded()) {
          needsOrphanCleanup = true;
          return emptySyncResult('superseded', permission, true);
        }

        const planned = planJourneyReminders(calcInput, { mergeWithNow: true });
        const scheduledIdentifiers: string[] = [];
        const futureSlots = new Map<ReminderSlot, TrackedFutureSlot>();
        const deliveredSlots = new Map<ReminderSlot, number>();
        let immediateKind: ReminderKind | null = null;

        try {
          for (const reminder of planned) {
            if (isSuperseded()) {
              needsOrphanCleanup = true;
              activeSession = null;
              return emptySyncResult('superseded', permission, true);
            }

            const scheduledId = await schedulePlannedReminder(reminder);
            scheduledIdentifiers.push(scheduledId);

            if (reminder.immediate) {
              immediateKind = reminder.kind;
              for (const mergedSlot of extractMergedFutureSlots(reminder)) {
                deliveredSlots.set(mergedSlot, nowMs);
              }
            } else {
              futureSlots.set(reminder.slot, {
                identifier: scheduledId,
                slot: reminder.slot,
                contentKey: buildFutureSlotContentKey(reminder, nextTiming),
                triggerAtMs: reminder.triggerAtMs,
                mergedSlots: extractMergedFutureSlots(reminder),
              });
            }
          }
        } catch {
          needsOrphanCleanup = true;
          activeSession = null;
          return {
            ok: false,
            status: 'error',
            permission,
            scheduledIdentifiers,
            canceledIdentifiers: cleanup.canceledIdentifiers,
            immediateKind,
          };
        }

        if (isSuperseded()) {
          needsOrphanCleanup = true;
          activeSession = null;
          return emptySyncResult('superseded', permission, true);
        }

        if (!nextTiming.canceled && nextTiming.leaveMinute <= nowMinute) {
          deliveredSlots.set('leave_now', nowMs);
        }

        needsOrphanCleanup = false;
        activeSession = {
          sessionId: input.sessionId,
          timing: nextTiming,
          futureSlots,
          deliveredSlots,
          lastCanceledAlertAtMs: nextTiming.canceled ? nowMs : null,
          recoveredFromCanceledNotified: false,
          lastNotifiedDepartMinute: nextTiming.departMinute,
          lastAlertAtMs: null,
        };

        return {
          ok: true,
          status: 'scheduled',
          permission,
          scheduledIdentifiers,
          canceledIdentifiers: cleanup.canceledIdentifiers,
          immediateKind,
        };
      }

      // --- Ścieżka 2: Odświeżenie tej samej sesji podróży ---
      const previousSession = activeSession;
      if (!previousSession) {
        return emptySyncResult('error', permission, false);
      }

      const { deliveredSlots, pendingFutureSlots, expiredFutureSlots } = partitionSlotsByDelivery(
        previousSession,
        nowMs,
      );

      // Kurs nadal odwołany bez zaległego sprzątania → nic nie robimy.
      if (nextTiming.canceled && previousSession.timing.canceled && !needsOrphanCleanup) {
        activeSession = {
          ...previousSession,
          futureSlots: pendingFutureSlots,
          deliveredSlots,
        };
        return emptySyncResult('unchanged', permission, true);
      }

      if (!needsOrphanCleanup && !hasSignificantTimingChange(previousSession.timing, nextTiming)) {
        activeSession = {
          ...previousSession,
          futureSlots: pendingFutureSlots,
          deliveredSlots,
        };
        return emptySyncResult('unchanged', permission, true);
      }

      const scheduledIdentifiers: string[] = [];
      const canceledIdentifiers: string[] = [];

      // Przypadek 2A: Kurs odwołany → kasujemy przyszłe przypomnienia i wysyłamy alert
      // tylko jeśli jeszcze go nie było (lub minął pełny odstęp SUBSEQUENT_ALERT_COOLDOWN_MS).
      if (nextTiming.canceled) {
        try {
          let cleanupFailed = false;
          if (needsOrphanCleanup) {
            const cleanup = await cancelOwnedScheduledInAdapter();
            canceledIdentifiers.push(...cleanup.canceledIdentifiers);
            cleanupFailed = !cleanup.ok;
          } else {
            for (const tracked of [...pendingFutureSlots.values(), ...expiredFutureSlots]) {
              await adapter.cancelScheduled(tracked.identifier);
              canceledIdentifiers.push(tracked.identifier);
            }
          }

          if (isSuperseded()) {
            needsOrphanCleanup = true;
            return emptySyncResult('superseded', permission, true);
          }

          let immediateKind: ReminderKind | null = null;
          let nextCanceledAlertAtMs = previousSession.lastCanceledAlertAtMs;

          const canNotifyCanceled =
            !previousSession.timing.canceled &&
            isCooldownElapsed(previousSession.lastCanceledAlertAtMs, nowMs);

          if (canNotifyCanceled) {
            await dismissImmediateBestEffort();
            const canceledList = planJourneyReminders(calcInput, { mergeWithNow: false });
            const canceledReminder = canceledList[0];

            if (canceledReminder) {
              const id = await schedulePlannedReminder(canceledReminder);
              scheduledIdentifiers.push(id);
              immediateKind = canceledReminder.kind;
              nextCanceledAlertAtMs = nowMs;
              // Zapisujemy fakt wysłania alertu od razu, żeby przerwanie po tym kroku nie powieliło go.
              activeSession = {
                ...previousSession,
                deliveredSlots,
                lastCanceledAlertAtMs: nextCanceledAlertAtMs,
              };
            }
          }

          if (isSuperseded()) {
            needsOrphanCleanup = true;
            return emptySyncResult('superseded', permission, true);
          }

          needsOrphanCleanup = cleanupFailed;
          activeSession = {
            ...previousSession,
            timing: nextTiming,
            futureSlots: new Map(),
            deliveredSlots,
            lastCanceledAlertAtMs: nextCanceledAlertAtMs,
          };

          return {
            ok: true,
            status: 'updated',
            permission,
            scheduledIdentifiers,
            canceledIdentifiers,
            immediateKind,
          };
        } catch {
          needsOrphanCleanup = true;
          return {
            ok: false,
            status: 'error',
            permission,
            scheduledIdentifiers,
            canceledIdentifiers,
            immediateKind: null,
          };
        }
      }

      // Przypadek 2B: Odświeżenie nieodwołanego kursu.
      // Przy odświeżaniu NIE łączymy zbliżających się przypomnień z `nowMs`, aby nic nie zginęło,
      // oraz nie planujemy ponownie slotów, które już zadzwoniły przy drobnym przesunięciu (< 5 min).
      const planned = planJourneyReminders(calcInput, { mergeWithNow: false });
      const desiredFutureBySlot = new Map<ReminderSlot, PlannedReminder>();
      for (const reminder of planned) {
        if (!reminder.immediate && !shouldSkipAlreadyDeliveredSlot(reminder, deliveredSlots)) {
          desiredFutureBySlot.set(reminder.slot, reminder);
        }
      }

      const nextFutureSlots = new Map<ReminderSlot, TrackedFutureSlot>();
      const slotsToCancel: TrackedFutureSlot[] = [];
      const remindersToSchedule: PlannedReminder[] = [];

      if (needsOrphanCleanup) {
        for (const desired of desiredFutureBySlot.values()) {
          remindersToSchedule.push(desired);
        }
      } else {
        // Anulujemy również przeterminowane sloty, których nie planujemy ponownie
        // (na Androidzie bez dokładnych alarmów opóźniony wpis mógł jeszcze nie zadzwonić).
        for (const expired of expiredFutureSlots) {
          if (!desiredFutureBySlot.has(expired.slot)) {
            slotsToCancel.push(expired);
          }
        }

        // Porównujemy wyłącznie oczekujące sloty: zachowujemy niezmienione, kasujemy usunięte lub zmienione.
        for (const [slot, tracked] of pendingFutureSlots.entries()) {
          const desired = desiredFutureBySlot.get(slot);
          if (!desired) {
            slotsToCancel.push(tracked);
            continue;
          }
          const nextKey = buildFutureSlotContentKey(desired, nextTiming);
          if (tracked.contentKey === nextKey) {
            nextFutureSlots.set(slot, tracked);
          } else {
            slotsToCancel.push(tracked);
            remindersToSchedule.push(desired);
          }
        }

        // Dodajemy nowe sloty, których nie ma wśród oczekujących.
        for (const [slot, desired] of desiredFutureBySlot.entries()) {
          if (!pendingFutureSlots.has(slot)) {
            remindersToSchedule.push(desired);
          }
        }
      }

      const alertDecision = shouldEmitDelayAlert({
        previousSession,
        deliveredSlots,
        nextTiming,
        nowMs,
        nowMinute,
      });

      let immediateKind: ReminderKind | null = null;
      let nextLastNotifiedDepartMinute = previousSession.lastNotifiedDepartMinute;
      let nextLastAlertAtMs = previousSession.lastAlertAtMs;
      let nextRecoveredFromCanceledNotified = previousSession.recoveredFromCanceledNotified;

      let cleanupFailed = false;
      try {
        if (needsOrphanCleanup) {
          const cleanup = await cancelOwnedScheduledInAdapter();
          canceledIdentifiers.push(...cleanup.canceledIdentifiers);
          cleanupFailed = !cleanup.ok;
        } else {
          for (const tracked of slotsToCancel) {
            if (isSuperseded()) {
              needsOrphanCleanup = true;
              return emptySyncResult('superseded', permission, true);
            }
            await adapter.cancelScheduled(tracked.identifier);
            canceledIdentifiers.push(tracked.identifier);
          }
        }

        for (const reminder of remindersToSchedule) {
          if (isSuperseded()) {
            needsOrphanCleanup = true;
            return emptySyncResult('superseded', permission, true);
          }
          const scheduledId = await schedulePlannedReminder(reminder);
          scheduledIdentifiers.push(scheduledId);
          nextFutureSlots.set(reminder.slot, {
            identifier: scheduledId,
            slot: reminder.slot,
            contentKey: buildFutureSlotContentKey(reminder, nextTiming),
            triggerAtMs: reminder.triggerAtMs,
            mergedSlots: extractMergedFutureSlots(reminder),
          });
        }

        if (alertDecision.shouldEmit) {
          if (isSuperseded()) {
            needsOrphanCleanup = true;
            return emptySyncResult('superseded', permission, true);
          }
          await dismissImmediateBestEffort();
          const changeReminder = buildTimeChangeReminder({
            previousTiming: previousSession.timing,
            nextTiming,
            nowMs,
            referenceDepartMinute: previousSession.lastNotifiedDepartMinute,
          });
          const scheduledId = await schedulePlannedReminder(changeReminder);
          scheduledIdentifiers.push(scheduledId);
          immediateKind = changeReminder.kind;
          nextLastNotifiedDepartMinute = nextTiming.departMinute;
          nextLastAlertAtMs = nowMs;
          if (alertDecision.isUrgentLeave) {
            deliveredSlots.set('leave_now', nowMs);
          }
          if (alertDecision.isRecoveryAlert) {
            nextRecoveredFromCanceledNotified = true;
          }
          // Zapisujemy dane wysłanego alertu natychmiast, aby przerwanie tuż po tym kroku nie powieliło go.
          activeSession = {
            ...previousSession,
            deliveredSlots,
            lastNotifiedDepartMinute: nextLastNotifiedDepartMinute,
            lastAlertAtMs: nextLastAlertAtMs,
            recoveredFromCanceledNotified: nextRecoveredFromCanceledNotified,
          };
        }
      } catch {
        needsOrphanCleanup = true;
        return {
          ok: false,
          status: 'error',
          permission,
          scheduledIdentifiers,
          canceledIdentifiers,
          immediateKind,
        };
      }

      if (isSuperseded()) {
        needsOrphanCleanup = true;
        return emptySyncResult('superseded', permission, true);
      }

      needsOrphanCleanup = cleanupFailed;
      activeSession = {
        sessionId: input.sessionId,
        timing: nextTiming,
        futureSlots: nextFutureSlots,
        deliveredSlots,
        lastCanceledAlertAtMs: previousSession.lastCanceledAlertAtMs,
        recoveredFromCanceledNotified: nextRecoveredFromCanceledNotified,
        lastNotifiedDepartMinute: nextLastNotifiedDepartMinute,
        lastAlertAtMs: nextLastAlertAtMs,
      };

      return {
        ok: true,
        status: 'updated',
        permission,
        scheduledIdentifiers,
        canceledIdentifiers,
        immediateKind,
      };
    });
  };

  return {
    getPermissionStatus,
    requestPermission,
    sync,
    clear,
  };
}
