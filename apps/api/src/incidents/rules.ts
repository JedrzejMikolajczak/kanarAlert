import {
  CATEGORIES_BY_ID,
  type CategoryId,
  type IncidentStatus,
  type VoteValue,
} from '@kanaralert/shared';

export const UNDO_WINDOW_MS = 60_000;
export const REPORT_LIMIT_MAX = 5;
export const REPORT_LIMIT_WINDOW_MS = 60 * 60 * 1000;
export const REJECT_NET_THRESHOLD = 3;
export const MAX_TTL_MULTIPLIER = 3;
export const CONFIRM_EXTENSION_DIVISOR = 2;

export function getCategoryTtlMs(category: CategoryId): number {
  return CATEGORIES_BY_ID[category].ttlS * 1000;
}

export function computeInitialExpiresAt(category: CategoryId, createdAtMs: number): number {
  return createdAtMs + getCategoryTtlMs(category);
}

export function computeMaxExpiresAt(category: CategoryId, createdAtMs: number): number {
  return createdAtMs + getCategoryTtlMs(category) * MAX_TTL_MULTIPLIER;
}

/**
 * Wylicza efektywny status zgłoszenia w chwili `nowMs`.
 * Wygasanie jest liczone przy odczycie: zgłoszenie jest aktywne dopóki `expiresAtMs > nowMs`,
 * więc wygasa dokładnie w chwili `nowMs === expiresAtMs`.
 */
export function resolveIncidentStatus(
  status: IncidentStatus,
  expiresAtMs: number,
  nowMs: number,
): IncidentStatus {
  if (status === 'active' && expiresAtMs <= nowMs) {
    return 'expired';
  }
  return status;
}

export function isIncidentActive(
  status: IncidentStatus,
  expiresAtMs: number,
  nowMs: number,
): boolean {
  return resolveIncidentStatus(status, expiresAtMs, nowMs) === 'active';
}

/**
 * Sprawdza, czy zgłoszenie mieści się jeszcze w oknie cofnięcia (do 60 s włącznie).
 */
export function isWithinUndoWindow(createdAtMs: number, nowMs: number): boolean {
  return nowMs - createdAtMs <= UNDO_WINDOW_MS;
}

/**
 * Wylicza nowy czas wygaśnięcia po potwierdzeniu zgłoszenia:
 * `min(max(expiresAt, now + TTL/2), createdAt + 3×TTL)`.
 * Potwierdzenie nigdy nie skraca `expiresAt` i nigdy nie przekracza górnej granicy `createdAt + 3×TTL`.
 */
export function computeExtendedExpiresAt(params: {
  category: CategoryId;
  createdAtMs: number;
  expiresAtMs: number;
  nowMs: number;
}): number {
  const ttlMs = getCategoryTtlMs(params.category);
  const candidate = Math.max(params.expiresAtMs, params.nowMs + ttlMs / CONFIRM_EXTENSION_DIVISOR);
  const cap = params.createdAtMs + ttlMs * MAX_TTL_MULTIPLIER;
  return Math.min(candidate, cap);
}

/**
 * Sprawdza próg odrzucenia: `rejects − confirms ≥ 3`.
 */
export function shouldRejectIncident(confirms: number, rejects: number): boolean {
  return rejects - confirms >= REJECT_NET_THRESHOLD;
}

export interface ApplyVoteInput {
  category: CategoryId;
  createdAtMs: number;
  expiresAtMs: number;
  confirms: number;
  rejects: number;
  previousVote: VoteValue | null;
  nextVote: VoteValue;
  nowMs: number;
}

export interface ApplyVoteResult {
  changed: boolean;
  confirms: number;
  rejects: number;
  expiresAtMs: number;
  status: 'active' | 'rejected';
}

/**
 * Czysta reguła oddania lub zmiany głosu na aktywnym zgłoszeniu:
 * - powtórzenie tego samego głosu nie zmienia liczników ani `expiresAt`,
 * - `confirm` (nowy lub zmiana z `reject`) przedłuża `expiresAt` według reguły `computeExtendedExpiresAt`,
 * - `reject` (nowy lub zmiana z `confirm`) nie zmienia `expiresAt`,
 * - gdy po zmianie `rejects − confirms ≥ 3`, status przechodzi w końcowe `'rejected'`.
 */
export function applyVoteRule(input: ApplyVoteInput): ApplyVoteResult {
  if (input.previousVote === input.nextVote) {
    return {
      changed: false,
      confirms: input.confirms,
      rejects: input.rejects,
      expiresAtMs: input.expiresAtMs,
      status: 'active',
    };
  }

  let confirms = input.confirms;
  let rejects = input.rejects;

  if (input.previousVote === 'confirm') {
    confirms = Math.max(0, confirms - 1);
  } else if (input.previousVote === 'reject') {
    rejects = Math.max(0, rejects - 1);
  }

  if (input.nextVote === 'confirm') {
    confirms += 1;
  } else {
    rejects += 1;
  }

  const expiresAtMs =
    input.nextVote === 'confirm'
      ? computeExtendedExpiresAt({
          category: input.category,
          createdAtMs: input.createdAtMs,
          expiresAtMs: input.expiresAtMs,
          nowMs: input.nowMs,
        })
      : input.expiresAtMs;

  const status: 'active' | 'rejected' = shouldRejectIncident(confirms, rejects)
    ? 'rejected'
    : 'active';

  return {
    changed: true,
    confirms,
    rejects,
    expiresAtMs,
    status,
  };
}

export type ReportLimitResult = { allowed: true } | { allowed: false; retryAtMs: number };

/**
 * Sprawdza limit zgłoszeń (5 w oknie 60 min na konto, niezależnie od statusu).
 * Zgłoszenie z chwilą `t` liczy się w oknie, gdy `t > nowMs - REPORT_LIMIT_WINDOW_MS`,
 * dzięki czemu dokładnie w `oldest + 60 min` okno zwalnia miejsce.
 */
export function evaluateReportLimit(
  createdAtTimestampsMs: readonly number[],
  nowMs: number,
): ReportLimitResult {
  const windowStartMs = nowMs - REPORT_LIMIT_WINDOW_MS;
  const inWindow = createdAtTimestampsMs.filter((ts) => ts > windowStartMs).sort((a, b) => a - b);

  if (inWindow.length < REPORT_LIMIT_MAX) {
    return { allowed: true };
  }

  const blockingIndex = inWindow.length - REPORT_LIMIT_MAX;
  const retryAtMs = inWindow[blockingIndex]! + REPORT_LIMIT_WINDOW_MS;

  return { allowed: false, retryAtMs };
}

/**
 * Zaokrągla timestamp w górę do pełnej sekundy (ms), aby format ISO z dokładnością do sekund
 * (`formatWarsawIso`) nigdy nie zwrócił `retryAt` wcześniejszego niż realny moment odblokowania.
 */
export function roundUpToWholeSecondMs(epochMs: number): number {
  return Math.ceil(epochMs / 1000) * 1000;
}
