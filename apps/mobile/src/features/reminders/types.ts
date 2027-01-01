import type { Journey } from '@kanaralert/shared';

export const REMINDER_ID_PREFIX = 'kanaralert:reminder:';
export const REMINDER_DATA_SOURCE = 'kanaralert_reminder';

export type ReminderSourceMode = 'live' | 'demo' | 'schedule';

export type ReminderWalkSource = 'journey' | 'external' | 'none';

export type ReminderKind =
  'start' | 'before_leave' | 'leave_now' | 'before_departure' | 'time_change' | 'canceled';

export type ReminderSlot = 'immediate' | 'before_leave' | 'leave_now' | 'before_departure';

export type ReminderCalculationInput = {
  /** Aktywne połączenie z planera (lub zaktualizowane przez /v1/plan/refresh). */
  readonly journey: Journey;
  /** Bieżący czas aplikacji z appClock.nowMs(). */
  readonly nowMs: number;
  /**
   * Opcjonalny czas dojścia pieszego na pierwszy przystanek (w sekundach),
   * używany wyłącznie gdy połączenie nie zaczyna się od odcinka pieszego.
   */
  readonly externalWalkDurationS?: number | null;
  /**
   * Czas aktualności danych (epoch ms według appClock).
   * Domyślnie `nowMs`. Pokazywany w treści powiadomienia.
   */
  readonly dataUpdatedAtMs?: number | null;
  /**
   * Czy aplikacja działa w trybie demo (`config.demoMode`).
   * Gdy pierwszy przejazd ma `realtime === false`, źródło to zawsze `'schedule'`.
   */
  readonly demoMode?: boolean;
  /** Czy pierwszy przejazd został odwołany (`RefreshedRide.canceled === true`). */
  readonly firstRideCanceled?: boolean;
};

export type JourneyDepartureTiming = {
  readonly line: string;
  readonly stopName: string;
  /** Przewidywana chwila odjazdu pierwszego pojazdu, wyrównana do wyświetlanej minuty HH:MM:00. */
  readonly departAtMs: number;
  readonly departMinute: number;
  readonly departAtHHMM: string;
  /** Rozkładowa chwila odjazdu pierwszego pojazdu, wyrównana do wyświetlanej minuty HH:MM:00. */
  readonly scheduledDepartAtMs: number;
  readonly scheduledDepartAtHHMM: string;
  /** Chwila wyjścia z zapasem 2 min, wyrównana do wyświetlanej minuty HH:MM:00. */
  readonly leaveAtMs: number;
  readonly leaveMinute: number;
  readonly leaveAtHHMM: string;
  /** Czas dojścia pieszego na pierwszy przystanek (w sekundach). */
  readonly walkDurationS: number;
  readonly walkSource: ReminderWalkSource;
  /** Różnica w minutach liczona z wyświetlanych HH:MM (może być <= 0). */
  readonly minutesToLeave: number;
  readonly minutesToDeparture: number;
  /** Opóźnienie w minutach dla danych na żywo / demo; null dla rozkładu lub jazdy o czasie (0). */
  readonly delayMinutes: number | null;
  readonly delayLabel: string | null;
  readonly source: ReminderSourceMode;
  readonly dataUpdatedAtMs: number;
  readonly dataUpdatedAtHHMM: string;
  readonly canceled: boolean;
  readonly leaveIsNextDay: boolean;
  readonly departIsNextDay: boolean;
};

export type PlannedReminder = {
  readonly kind: ReminderKind;
  readonly slot: ReminderSlot;
  readonly identifier: string;
  readonly immediate: boolean;
  /** Ciche powiadomienie (np. podsumowanie na starcie, żeby trafiało na ekran blokady bez dźwięku). */
  readonly silent: boolean;
  /** Docelowa chwila w osi czasu aplikacji (epoch ms z appClock). */
  readonly triggerAtMs: number;
  /** Różnica w ms względem `nowMs` (czas rzeczywisty do dostarczenia, zawsze >= 0). */
  readonly delayMs: number;
  /** Opóźnienie w sekundach (0 = natychmiast, >= 1 = TIME_INTERVAL). */
  readonly delaySeconds: number;
  readonly title: string;
  readonly body: string;
  readonly mergedKinds: readonly ReminderKind[];
};

export type JourneyCountdownPhase =
  'walk_only' | 'canceled' | 'before_leave' | 'leave_now' | 'before_departure' | 'departed';

export type JourneyCountdownState = {
  readonly phase: JourneyCountdownPhase;
  readonly primaryLabel: string;
  readonly secondaryLabel: string | null;
  readonly line: string | null;
  readonly stopName: string | null;
  readonly leaveAtMs: number | null;
  readonly leaveAtHHMM: string | null;
  readonly departAtMs: number | null;
  readonly departAtHHMM: string | null;
  readonly scheduledDepartAtHHMM: string | null;
  readonly minutesToLeave: number | null;
  readonly minutesToDeparture: number | null;
  readonly walkDurationS: number;
  readonly walkSource: ReminderWalkSource;
  readonly delayMinutes: number | null;
  readonly delayLabel: string | null;
  readonly source: ReminderSourceMode;
  readonly sourceLabel: string;
  readonly dataUpdatedAtHHMM: string;
  readonly leaveIsNextDay: boolean;
  readonly departIsNextDay: boolean;
};

export type ReminderPermissionStatus = 'granted' | 'denied' | 'undetermined';

export type ScheduledReminderRequest = {
  readonly identifier: string;
  readonly title: string;
  readonly body: string;
  /** 0 = natychmiastowe dostarczenie, > 0 = opóźnienie w sekundach czasu rzeczywistego. */
  readonly delaySeconds: number;
  readonly silent: boolean;
  readonly data?: Readonly<Record<string, string>>;
};

export type ReminderNotificationsAdapter = {
  /** Jednorazowa konfiguracja kanałów Android i handlera foreground (bez pytania o zgodę). */
  ensureConfigured: () => Promise<void>;
  /** Sprawdza bieżący stan zgody bez wyświetlania systemowego monitu. */
  getPermissionStatus: () => Promise<ReminderPermissionStatus>;
  /** Pyta o zgodę na powiadomienia lokalne (wywoływane wyłącznie jawnie). */
  requestPermission: () => Promise<ReminderPermissionStatus>;
  /** Planuje pojedyncze powiadomienie o podanym identyfikatorze. */
  schedule: (request: ScheduledReminderRequest) => Promise<string>;
  /** Kasuje pojedyncze zaplanowane powiadomienie po identyfikatorze. */
  cancelScheduled: (identifier: string) => Promise<void>;
  /** Zwraca identyfikatory wszystkich zaplanowanych powiadomień. */
  getAllScheduledIdentifiers: () => Promise<string[]>;
  /** Kasuje pojedyncze widoczne powiadomienie (z centrum powiadomień / ekranu blokady). */
  dismissPresented: (identifier: string) => Promise<void>;
  /** Zwraca identyfikatory wszystkich widocznych powiadomień. */
  getPresentedIdentifiers: () => Promise<string[]>;
};

export type ReminderSyncInput = Omit<ReminderCalculationInput, 'nowMs'> & {
  /** Identyfikator sesji z activeJourneyStore (zmiana sessionId = nowa podróż). */
  readonly sessionId: number;
  /** Opcjonalny czas aplikacji (domyślnie z zegara przekazanego do kontrolera / appClock). */
  readonly nowMs?: number;
};

export type ReminderSyncStatus =
  'scheduled' | 'updated' | 'unchanged' | 'cleared' | 'permission_denied' | 'superseded' | 'error';

export type ReminderSyncResult = {
  readonly ok: boolean;
  readonly status: ReminderSyncStatus;
  readonly permission: ReminderPermissionStatus | null;
  readonly scheduledIdentifiers: readonly string[];
  readonly canceledIdentifiers: readonly string[];
  readonly immediateKind: ReminderKind | null;
};

export type ReminderClearResult = {
  readonly ok: boolean;
  readonly canceledCount: number;
  readonly dismissedCount: number;
};
