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
  auth: {
    accountTitle: 'Konto',
    guestHeading: 'Korzystasz bez konta',
    guestDescription:
      'Planowanie podróży, mapa i odjazdy działają bez logowania. Konto jest potrzebne do dodawania zgłoszeń i głosowania.',
    loginButton: 'Zaloguj się',
    registerButton: 'Załóż konto',
    logoutButton: 'Wyloguj się',
    loggingOut: 'Wylogowywanie…',
    loggedInAs: 'Zalogowano jako',
    blockedBadge: 'Konto zablokowane',
    offlineSessionTitle: 'Nie udało się odświeżyć danych konta',
    offlineSessionDescription:
      'Sesja pozostała zapisana na urządzeniu. Sprawdź połączenie z serwerem i spróbuj ponownie.',
    sessionExpiredNotice: 'Twoja sesja wygasła lub została odrzucona. Zaloguj się ponownie.',
    pendingActionFailedPrefix: 'Nie udało się dokończyć akcji po zalogowaniu:',
    dismissNotice: 'Zamknij komunikat',
    backButton: 'Wróć',
    cancelButton: 'Anuluj',
    loginTitle: 'Logowanie',
    loginSubtitle: 'Wpisz adres e-mail i hasło do swojego konta KanarAlert.',
    registerTitle: 'Rejestracja',
    registerSubtitle: 'Załóż konto, aby dodawać zgłoszenia i potwierdzać informacje od pasażerów.',
    pendingLoginHint: 'Zaloguj się, aby dokończyć rozpoczętą akcję.',
    pendingRegisterHint: 'Załóż konto, aby dokończyć rozpoczętą akcję.',
    pendingActionWithLabelPrefix: 'Po zalogowaniu wykonamy:',
    emailLabel: 'Adres e-mail',
    emailPlaceholder: 'np. jan@przyklad.pl',
    passwordLabel: 'Hasło',
    passwordPlaceholder: 'Wpisz hasło',
    passwordRegisterPlaceholder: 'Minimum 8 znaków',
    passwordHelper: 'Hasło musi mieć od 8 do 128 znaków.',
    showPassword: 'Pokaż hasło',
    hidePassword: 'Ukryj hasło',
    switchToRegisterPrompt: 'Nie masz jeszcze konta?',
    switchToRegisterAction: 'Załóż konto',
    switchToLoginPrompt: 'Masz już konto?',
    switchToLoginAction: 'Zaloguj się',
    submittingLogin: 'Logowanie…',
    submittingRegister: 'Zakładanie konta…',
    acceptTermsPrefix: 'Akceptuję',
    acceptTermsAnd: 'oraz zapoznałem(-am) się z',
    acceptTermsCheckboxLabel: 'Akceptuję regulamin oraz politykę prywatności',
    termsUnavailableLoading:
      'Trwa pobieranie aktualnej wersji regulaminu z serwera. Rejestracja będzie dostępna za chwilę.',
    termsUnavailableError:
      'Nie można założyć konta, ponieważ nie udało się pobrać aktualnej wersji regulaminu z serwera.',
    validation: {
      invalidEmail: 'Podaj poprawny adres e-mail.',
      passwordRequired: 'Wpisz hasło.',
      passwordTooShort: 'Hasło musi mieć co najmniej 8 znaków.',
      passwordTooLong: 'Hasło może mieć maksymalnie 128 znaków.',
      termsRequired: 'Zaznacz zgodę na regulamin, aby założyć konto.',
      termsVersionMissing:
        'Brak aktualnej wersji regulaminu z serwera. Odśwież i spróbuj ponownie.',
    },
    legalSectionTitle: 'Dokumenty i informacje',
    termsLinkTitle: 'Regulamin',
    privacyLinkTitle: 'Polityka prywatności',
    ztmSectionTitle: 'Źródło danych rozkładowych',
    ztmLoading: 'Pobieranie informacji o źródle danych…',
    ztmUnavailable: 'Nie udało się pobrać informacji o źródle danych ZTM.',
    ztmDisclaimer:
      'KanarAlert jest niezależną aplikacją demo i nie jest oficjalną aplikacją ZTM Poznań ani Miasta Poznania.',
  },
  legal: {
    draftBanner: 'Wersja robocza demo, bez konsultacji prawnej',
    termsTitle: 'Regulamin',
    privacyTitle: 'Polityka prywatności',
    termsSections: [
      {
        heading: '1. Charakter aplikacji',
        body: 'KanarAlert to wersja demonstracyjna aplikacji dla pasażerów komunikacji miejskiej w Poznaniu. Łączy planer podróży oparty na rozkładach ZTM Poznań oraz zgłoszenia pasażerów w czasie rzeczywistym.',
      },
      {
        heading: '2. Zasady zgłoszeń',
        body: 'Zgłoszenia mają charakter wyłącznie informacyjny i neutralny. Aplikacja nie zachęca do jazdy bez ważnego biletu. Niedozwolone jest podawanie nieprawdziwych zgłoszeń oraz jakichkolwiek danych, opisów czy wizerunków osób kontrolujących.',
      },
      {
        heading: '3. Konto i moderacja',
        body: 'Do dodawania zgłoszeń i głosowania wymagane jest konto (e-mail i hasło). Obowiązuje limit liczby zgłoszeń. Moderator może usunąć zgłoszenie naruszające zasady oraz zablokować konto.',
      },
      {
        heading: '4. Dane rozkładowe ZTM Poznań',
        body: 'Dane rozkładowe pochodzą z otwartych danych ZTM Poznań i zostały przetworzone. Aplikacja nie komunikuje się z systemem PEKA i nie prosi o dane logowania PEKA.',
      },
    ],
    privacySections: [
      {
        heading: '1. Jakie dane zapisujemy',
        body: 'Podczas rejestracji zapisujemy adres e-mail, kryptograficzny skrót (hash) hasła oraz wersję i czas akceptacji regulaminu. Przy zgłoszeniu zapisujemy kategorię, opcjonalnie numer linii oraz nazwę i położenie przystanku.',
      },
      {
        heading: '2. Czego nie zapisujemy',
        body: 'Nie zapisujemy położenia (lokalizacji GPS) użytkownika w bazie danych ani w logach serwera. Współrzędne urządzenia są używane wyłącznie chwilowo do podpowiedzenia najbliższego przystanku lub zaplanowania trasy.',
      },
      {
        heading: '3. Widoczność danych i bezpieczeństwo',
        body: 'Publiczne zgłoszenia w aplikacji nie zawierają adresu e-mail ani identyfikatora autora. Token sesji jest przechowywany lokalnie na urządzeniu w bezpiecznym magazynie (expo-secure-store).',
      },
    ],
  },
  stops: {
    searchPlaceholder: 'Szukaj przystanku…',
    searchAccessibilityLabel: 'Wyszukaj przystanek',
    clearSearchLabel: 'Wyczyść wyszukiwanie',
    searching: 'Szukanie przystanków…',
    noResultsTitle: 'Nie znaleziono przystanków',
    noResultsDescription: 'Sprawdź pisownię lub wpisz inną nazwę przystanku.',
    searchErrorTitle: 'Nie udało się wyszukać przystanków',
    linesPrefix: 'Linie',
  },
  departures: {
    title: 'Odjazdy',
    nearbyTitle: 'Najbliższe przystanki',
    nearbyLoading: 'Szukanie najbliższych przystanków…',
    nearbyEmptyTitle: 'Brak przystanków w pobliżu',
    nearbyEmptyDescription:
      'W pobliżu nie znaleziono przystanków ZTM. Skorzystaj z wyszukiwarki powyżej.',
    nearbyErrorTitle: 'Nie udało się pobrać najbliższych przystanków',
    boardLoading: 'Pobieranie odjazdów…',
    boardEmptyTitle: 'Brak najbliższych odjazdów',
    boardEmptyDescription:
      'Dla tego przystanku nie znaleziono zaplanowanych odjazdów w najbliższym czasie.',
    boardErrorTitle: 'Nie udało się pobrać odjazdów',
    staleNotice: 'Brak połączenia z serwerem. Wyświetlane odjazdy mogą być nieaktualne.',
    refreshErrorNotice:
      'Nie udało się odświeżyć tablicy. Wyświetlane odjazdy mogą być nieaktualne.',
    changeStopButton: 'Zmień przystanek',
    backToStopsLabel: 'Wróć do listy przystanków',
    sourceSchedule: 'rozkład',
    sourceLive: 'na żywo',
    sourceDemo: 'demo',
    sourceScheduleLong: 'według rozkładu',
    sourceLiveLong: 'dane na żywo',
    sourceDemoLong: 'dane demo',
    now: 'teraz',
    tomorrow: 'jutro',
    modeTram: 'Tramwaj',
    modeBus: 'Autobus',
    scheduledPrefix: 'Rozkład',
    delayPrefix: 'opóźnienie',
    earlyPrefix: 'wcześniej',
    onTime: 'o czasie',
    autoRefreshHint: 'Odświeżanie co 15 s',
  },
} as const;
