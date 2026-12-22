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

export const MOBILE_TEXTS = {
  tabs: {
    plan: 'Planuj',
    map: 'Mapa',
    departures: 'Odjazdy',
    account: 'Konto',
  },
  states: {
    loading: 'Ładowanie…',
    emptyTitle: 'Brak wyników',
    emptyDescription: 'Nie znaleziono pasujących danych.',
    errorTitle: 'Nie udało się pobrać danych',
    retry: 'Spróbuj ponownie',
    offlineBanner: 'Brak połączenia z serwerem',
  },
  errors: {
    network: 'Brak połączenia z serwerem. Sprawdź sieć i spróbuj ponownie.',
    timeout: 'Serwer odpowiada zbyt wolno. Spróbuj ponownie.',
    schema: 'Otrzymano nieprawidłową odpowiedź z serwera.',
    configMissingApiUrl:
      'Brak poprawnego adresu API (EXPO_PUBLIC_API_URL). Ustaw go w apps/mobile/.env lub włącz tryb mock (EXPO_PUBLIC_USE_MOCKS=1).',
    unknownHttp: 'Wystąpił błąd serwera. Spróbuj ponownie za chwilę.',
  },
  location: {
    permissionRationale:
      'KanarAlert używa lokalizacji wyłącznie podczas korzystania z aplikacji, aby podpowiadać najbliższe przystanki i ułatwiać planowanie podróży.',
    statusLoading: 'Sprawdzanie lokalizacji…',
    statusDemo: 'Tryb demo: ustalona lokalizacja',
    statusGranted: 'Lokalizacja dostępna',
    statusDenied:
      'Brak zgody na lokalizację — możesz korzystać z aplikacji i wybierać przystanki ręcznie.',
    statusUnavailable:
      'Usługi lokalizacji (GPS) są wyłączone — możesz wybierać przystanki ręcznie.',
    statusError: 'Nie udało się pobrać lokalizacji — możesz wybierać przystanki ręcznie.',
    refreshAction: 'Odśwież lokalizację',
  },
  placeholders: {
    modeMock: 'Tryb mock (bez backendu)',
    modeLive: 'Połączono z API',
    serverTimeLabel: 'Czas serwera',
    planDescription: 'Tutaj zaplanujesz podróż A→B komunikacją miejską w Poznaniu.',
    mapDescription: 'Tutaj zobaczysz aktualne zgłoszenia pasażerów na mapie.',
    departuresDescription: 'Tutaj sprawdzisz najbliższe odjazdy z przystanków ZTM Poznań.',
    accountDescription: 'Tutaj zalogujesz się, sprawdzisz regulamin i informacje o danych ZTM.',
  },
} as const;
