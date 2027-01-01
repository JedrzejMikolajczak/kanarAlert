import type { ReminderSourceMode } from './types';

/**
 * Teksty modułu przypomnień o wyjściu (wyłącznie neutralne komunikaty po polsku,
 * zawierające tylko linię, przystanek i godziny — zgodnie z sekcją 3 i 4 backlogu).
 */
export const REMINDER_TEXTS = {
  channels: {
    statusName: 'Podsumowanie podróży',
    statusDescription:
      'Ciche podsumowanie godziny wyjścia i pierwszego odjazdu na ekranie blokady.',
    alertsName: 'Przypomnienia o wyjściu',
    alertsDescription:
      'Przypomnienia przed wyjściem, przed odjazdem oraz o zmianach godziny kursu.',
  },
  sources: {
    liveShort: 'na żywo',
    demoShort: 'demo',
    scheduleShort: 'rozkład',
    liveWithTimePrefix: 'dane na żywo z',
    demoWithTimePrefix: 'dane demo z',
    scheduleWithTimePrefix: 'wg rozkładu (brak danych na żywo) · stan z',
  },
  delay: {
    latePrefix: 'Opóźnienie',
    earlyPrefix: 'Wcześniej',
    onTime: 'O czasie',
  },
  countdown: {
    walkOnly: 'Trasa piesza',
    canceledPrefix: 'Kurs',
    canceledSuffix: 'odwołany',
    leaveInPrefix: 'Wyjdź za',
    leaveAtPrefix: 'Wyjdź o',
    leaveTomorrowPrefix: 'Wyjdź jutro o',
    leaveNow: 'Wyjdź teraz',
    now: 'teraz',
    departedSuffix: 'odjechało',
    plannedDeparturePrefix: 'Planowany odjazd',
    departurePrefix: 'Odjazd',
    minutesSuffix: 'min',
  },
  notifications: {
    leaveAtPrefix: 'Wyjdź o',
    leaveNow: 'Wyjdź teraz',
    leaveIn5MinPrefix: 'Wyjdź za 5 min',
    linePrefix: 'Linia',
    stopPrefix: 'Przystanek',
    delayTitlePrefix: 'Opóźnienie:',
    earlierTitlePrefix: 'Wcześniej:',
    canceledCheckOther: 'sprawdź inne połączenie',
    earlierDepartureNote: 'Wcześniejszy odjazd',
    timeChangedNote: 'Zmiana godziny',
    in2MinLabel: 'za 2 min',
  },
} as const;

export function formatReminderDelayMinutes(delayMinutes: number | null): string | null {
  if (delayMinutes === null || delayMinutes === 0) {
    return null;
  }
  return delayMinutes > 0
    ? `+${delayMinutes} ${REMINDER_TEXTS.countdown.minutesSuffix}`
    : `${delayMinutes} ${REMINDER_TEXTS.countdown.minutesSuffix}`;
}

export function getReminderSourceShortLabel(source: ReminderSourceMode): string {
  switch (source) {
    case 'live':
      return REMINDER_TEXTS.sources.liveShort;
    case 'demo':
      return REMINDER_TEXTS.sources.demoShort;
    case 'schedule':
      return REMINDER_TEXTS.sources.scheduleShort;
  }
}

export function formatReminderSourceWithTime(
  source: ReminderSourceMode,
  dataUpdatedAtHHMM: string,
): string {
  switch (source) {
    case 'live':
      return `${REMINDER_TEXTS.sources.liveWithTimePrefix} ${dataUpdatedAtHHMM}`;
    case 'demo':
      return `${REMINDER_TEXTS.sources.demoWithTimePrefix} ${dataUpdatedAtHHMM}`;
    case 'schedule':
      return `${REMINDER_TEXTS.sources.scheduleWithTimePrefix} ${dataUpdatedAtHHMM}`;
  }
}

/**
 * Buduje zwięzły, uczciwy opis opóźnienia i pochodzenia danych z godziną aktualności.
 * Dane z rozkładu nigdy nie udają danych na żywo.
 */
export function formatReminderStatusAndSource(params: {
  readonly source: ReminderSourceMode;
  readonly delayMinutes: number | null;
  readonly delayLabel: string | null;
  readonly dataUpdatedAtHHMM: string;
}): string {
  const { source, delayMinutes, delayLabel, dataUpdatedAtHHMM } = params;
  const sourcePart = formatReminderSourceWithTime(source, dataUpdatedAtHHMM);

  if (source === 'schedule') {
    return sourcePart;
  }

  if (delayMinutes !== null && delayLabel !== null) {
    const delayPart =
      delayMinutes > 0
        ? `${REMINDER_TEXTS.delay.latePrefix} ${delayLabel}`
        : `${REMINDER_TEXTS.delay.earlyPrefix} ${delayLabel}`;
    return `${delayPart} · ${sourcePart}`;
  }

  return `${REMINDER_TEXTS.delay.onTime} · ${sourcePart}`;
}
