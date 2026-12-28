/**
 * Odstęp automatycznego odświeżania podpowiedzi w tle na widocznym ekranie.
 */
export const SUGGESTION_REFRESH_INTERVAL_MS = 60_000;

/**
 * Maksymalny wiek podpowiedzi przystanku/linii (3 min).
 * Starsza podpowiedź jest traktowana jako nieaktualna i nie może zostać wysłana bez odświeżenia.
 */
export const SUGGESTION_MAX_AGE_MS = 3 * 60_000;

/**
 * Maksymalny wiek odczytu GPS (2 min).
 * Zbyt stary odczyt GPS (np. po powrocie z tła) nie jest używany ani do pokazania podpowiedzi,
 * ani do pobrania nowej podpowiedzi, dopóki nie nadejdzie świeży odczyt.
 */
export const GPS_READING_MAX_AGE_MS = 2 * 60_000;

/**
 * Minimalne przemieszczenie (50 m), przy którym pobieramy nową podpowiedź w tle.
 * Ignoruje drobne drgnięcia GPS.
 */
export const SUGGESTION_MOVE_THRESHOLD_M = 50;

/**
 * Maksymalna odległość (150 m) od miejsca pobrania podpowiedzi.
 * Po jej przekroczeniu stara podpowiedź jest natychmiast unieważniana.
 */
export const SUGGESTION_INVALIDATE_DISTANCE_M = 150;

/**
 * Czas wyświetlania paska „Cofnij” po wysłaniu zgłoszenia (10 s).
 */
export const UNDO_BAR_DURATION_MS = 10_000;

/**
 * Czas wyświetlania krótkiego potwierdzenia „Wycofano zgłoszenie.”.
 */
export const UNDO_CONFIRMATION_DURATION_MS = 3_000;

/**
 * Maksymalny czas trwania logowania gościa (2 min), po którym nie wysyłamy po cichu
 * automatycznie podpowiedzianego przystanku.
 */
export const PENDING_REPORT_MAX_AGE_MS = 2 * 60_000;

/**
 * Tolerancja cofnięcia zegara (np. restart serwera demo), po której podpowiedź jest unieważniana.
 */
export const CLOCK_REWIND_TOLERANCE_MS = 5_000;

/**
 * Krótkie okno ochronne po automatycznej podmianie podpowiedzianego przystanku/linii (1 s).
 * Zapobiega wysłaniu świeżo podmienionego przystanku przypadkowym dotknięciem pod palcem.
 */
export const SUGGESTION_SWAP_GUARD_MS = 1_000;

/**
 * Odstęp sprawdzania świeżości otwartego arkusza „Zgłoś” (15 s).
 */
export const OPEN_SHEET_FRESHNESS_CHECK_INTERVAL_MS = 15_000;
