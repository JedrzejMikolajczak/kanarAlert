import { appClock } from '../../api/clock';
import { createExpoNotificationsAdapter } from './expoAdapter';
import { computeJourneyCountdown } from './planner';
import { createReminderController, type ReminderController } from './scheduler';
import type {
  JourneyCountdownState,
  ReminderCalculationInput,
  ReminderClearResult,
  ReminderPermissionStatus,
  ReminderSyncInput,
  ReminderSyncResult,
} from './types';

let defaultController: ReminderController | null = null;

function getDefaultController(): ReminderController {
  if (!defaultController) {
    defaultController = createReminderController({
      adapter: createExpoNotificationsAdapter(),
      getNowMs: () => appClock.nowMs(),
    });
  }
  return defaultController;
}

/** Sprawdza stan zgody na lokalne powiadomienia bez wyświetlania pytania systemowego. */
export function getReminderPermissionStatus(): Promise<ReminderPermissionStatus> {
  return getDefaultController().getPermissionStatus();
}

/** Pyta użytkownika o zgodę na lokalne powiadomienia (wywoływać dopiero np. po „Rozpocznij podróż”). */
export function requestReminderPermission(): Promise<ReminderPermissionStatus> {
  return getDefaultController().requestPermission();
}

/** Planuje lub aktualizuje lokalne przypomnienia dla aktywnej podróży. */
export function syncJourneyReminders(input: ReminderSyncInput): Promise<ReminderSyncResult> {
  return getDefaultController().sync(input);
}

/** Kasuje wszystkie własne zaplanowane i widoczne przypomnienia (w tym po zamknięciu aplikacji). */
export function clearJourneyReminders(): Promise<ReminderClearResult> {
  return getDefaultController().clear();
}

/**
 * Wylicza stan odliczania dla paska podróży („Wyjdź za …”, „13 za …”)
 * spójnie z logiką przypomnień. Domyślnie używa `appClock.nowMs()`.
 */
export function getJourneyCountdown(
  input: Omit<ReminderCalculationInput, 'nowMs'> & { readonly nowMs?: number },
): JourneyCountdownState {
  const nowMs =
    typeof input.nowMs === 'number' && Number.isFinite(input.nowMs)
      ? input.nowMs
      : appClock.nowMs();
  return computeJourneyCountdown({
    ...input,
    nowMs,
  });
}

export {
  BEFORE_DEPARTURE_OFFSET_S,
  BEFORE_LEAVE_OFFSET_S,
  buildTimeChangeReminder,
  computeJourneyCountdown,
  computeJourneyDepartureTiming,
  formatReminderTimeHHMM,
  hasSignificantTimingChange,
  isOwnReminderIdentifier,
  LEAVE_BUFFER_S,
  planJourneyReminders,
  REMINDER_MERGE_WINDOW_S,
  toDisplayedMinute,
  toReminderIdentifier,
  WARSAW_TIME_ZONE,
  type PlanJourneyRemindersOptions,
} from './planner';
export {
  createReminderController,
  SUBSEQUENT_ALERT_COOLDOWN_MS,
  SUBSEQUENT_ALERT_MIN_DELTA_MIN,
  type CreateReminderControllerOptions,
  type ReminderController,
} from './scheduler';
export {
  ANDROID_REMINDER_ALERTS_CHANNEL_ID,
  ANDROID_REMINDER_STATUS_CHANNEL_ID,
  createExpoNotificationsAdapter,
} from './expoAdapter';
export {
  formatReminderDelayMinutes,
  formatReminderSourceWithTime,
  formatReminderStatusAndSource,
  getReminderSourceShortLabel,
  REMINDER_TEXTS,
} from './texts';
export {
  REMINDER_DATA_SOURCE,
  REMINDER_ID_PREFIX,
  type JourneyCountdownPhase,
  type JourneyCountdownState,
  type JourneyDepartureTiming,
  type PlannedReminder,
  type ReminderCalculationInput,
  type ReminderClearResult,
  type ReminderKind,
  type ReminderNotificationsAdapter,
  type ReminderPermissionStatus,
  type ReminderSlot,
  type ReminderSourceMode,
  type ReminderSyncInput,
  type ReminderSyncResult,
  type ReminderSyncStatus,
  type ReminderWalkSource,
  type ScheduledReminderRequest,
} from './types';
