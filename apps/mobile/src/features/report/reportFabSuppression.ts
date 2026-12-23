import { useSyncExternalStore } from 'react';

type SuppressionEntry = {
  tabSegment: string | null;
};

const activeReasons = new Map<string, SuppressionEntry>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Tymczasowo ukrywa pływający przycisk „Zgłoś” (np. gdy na aktywnej Mapie otwarty jest
 * dolny panel szczegółów zgłoszenia lub lista przystanku), aby nie zasłaniał przycisków.
 * Przekazanie `tabSegment` ogranicza ukrywanie wyłącznie do tej zakładki.
 */
export function setReportFabSuppressed(
  reason: string,
  suppressed: boolean,
  tabSegment: string | null = null,
): void {
  const existing = activeReasons.get(reason);
  if (suppressed) {
    if (existing && existing.tabSegment === tabSegment) {
      return;
    }
    activeReasons.set(reason, { tabSegment });
    notify();
    return;
  }
  if (!existing) {
    return;
  }
  activeReasons.delete(reason);
  notify();
}

export function isReportFabSuppressed(activeTabSegment?: string): boolean {
  for (const entry of activeReasons.values()) {
    if (entry.tabSegment === null || activeTabSegment === undefined) {
      return true;
    }
    if (entry.tabSegment === activeTabSegment) {
      return true;
    }
  }
  return false;
}

export function subscribeReportFabSuppression(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useIsReportFabSuppressed(activeTabSegment?: string): boolean {
  return useSyncExternalStore(
    subscribeReportFabSuppression,
    () => isReportFabSuppressed(activeTabSegment),
    () => isReportFabSuppressed(activeTabSegment),
  );
}
