export const ERROR_CODES = [
  'VALIDATION',
  'UNAUTHENTICATED',
  'BAD_CREDENTIALS',
  'FORBIDDEN',
  'BLOCKED',
  'OWN_INCIDENT',
  'NOT_FOUND',
  'EMAIL_TAKEN',
  'INCIDENT_CLOSED',
  'UNDO_EXPIRED',
  'REPORT_LIMIT',
  'INTERNAL',
] as const;

type ErrorCodeValue = (typeof ERROR_CODES)[number];

export const ERROR_HTTP_STATUS: Readonly<Record<ErrorCodeValue, number>> = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  BAD_CREDENTIALS: 401,
  FORBIDDEN: 403,
  BLOCKED: 403,
  OWN_INCIDENT: 403,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  INCIDENT_CLOSED: 409,
  UNDO_EXPIRED: 409,
  REPORT_LIMIT: 429,
  INTERNAL: 500,
};

export const ERROR_MESSAGES: Readonly<Record<ErrorCodeValue, string>> = {
  VALIDATION: 'Przesłane dane są nieprawidłowe.',
  UNAUTHENTICATED: 'Zaloguj się, aby wykonać tę akcję.',
  BAD_CREDENTIALS: 'Nieprawidłowy adres e-mail lub hasło.',
  FORBIDDEN: 'Brak uprawnień do wykonania tej akcji.',
  BLOCKED: 'To konto zostało zablokowane i nie może dodawać zgłoszeń ani głosów.',
  OWN_INCIDENT: 'Nie możesz głosować na własne zgłoszenie.',
  NOT_FOUND: 'Nie znaleziono zasobu.',
  EMAIL_TAKEN: 'Konto z tym adresem e-mail już istnieje.',
  INCIDENT_CLOSED: 'To zgłoszenie nie jest już aktywne.',
  UNDO_EXPIRED: 'Minął czas na wycofanie tego zgłoszenia.',
  REPORT_LIMIT: 'Osiągnięto limit zgłoszeń. Spróbuj ponownie później.',
  INTERNAL: 'Wystąpił nieoczekiwany błąd serwera.',
};

export const TICKET_REMINDER =
  'Pamiętaj o ważnym bilecie. KanarAlert informuje o sytuacji w komunikacji i nie zachęca do jazdy bez biletu.';

export const ZTM_ATTRIBUTION_TEMPLATE =
  'Dane: ZTM Poznań, aktualizacja {data}. Dane zostały przetworzone.';

export function formatZtmAttribution(dateLabel: string): string {
  return ZTM_ATTRIBUTION_TEMPLATE.replace('{data}', dateLabel);
}
