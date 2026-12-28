import {
  MOBILE_TEXTS,
  type Journey,
  type LatLon,
  type PlaceInput,
  type PlanBody,
  type StopGroup,
} from '@kanaralert/shared';
import { isServerUnreachableError } from '../../api/errors';
import type { LocationStatus } from '../../api/location';
import { getFirstRideDepartAt, isJourneyDeparted } from './plannerTime';

export type PlaceSelection = { kind: 'my_location' } | { kind: 'stop'; stop: StopGroup } | null;

export type PlannerPlacesState = {
  from: PlaceSelection;
  fromQuery: string;
  to: PlaceSelection;
  toQuery: string;
};

export type BuildPlanRequestInput = PlannerPlacesState & {
  locationCoords: LatLon | null;
  locationStatus?: LocationStatus;
  departAtIso?: string;
};

export type BuildPlanRequestResult =
  { ok: true; body: PlanBody } | { ok: false; field: 'from' | 'to' | 'general'; message: string };

export type PreLocationValidationResult =
  { ok: true } | { ok: false; field: 'from' | 'to'; message: string };

export type PlannerResultState = 'idle' | 'loading' | 'offline' | 'error' | 'empty' | 'results';

export type AutocompleteListState = 'hidden' | 'loading' | 'error' | 'empty' | 'results';

export function getPlaceDisplayText(place: PlaceSelection): string {
  if (!place) {
    return '';
  }
  if (place.kind === 'my_location') {
    return MOBILE_TEXTS.planner.myLocationLabel;
  }
  return place.stop.name;
}

export function swapPlannerPlaces(state: PlannerPlacesState): PlannerPlacesState {
  return {
    from: state.to,
    fromQuery: state.toQuery,
    to: state.from,
    toQuery: state.fromQuery,
  };
}

export function usesMyLocation(from: PlaceSelection, to: PlaceSelection): boolean {
  return from?.kind === 'my_location' || to?.kind === 'my_location';
}

/**
 * Zwraca komunikat błędu od razu przy polu, gdy „Skąd” i „Dokąd” wskazują to samo miejsce
 * (ten sam przystanek albo „Moja lokalizacja” w obu polach).
 */
export function getSamePlaceValidationError(
  from: PlaceSelection,
  to: PlaceSelection,
): string | null {
  if (!from || !to) {
    return null;
  }
  if (from.kind === 'stop' && to.kind === 'stop' && from.stop.id === to.stop.id) {
    return MOBILE_TEXTS.planner.validation.sameStop;
  }
  if (from.kind === 'my_location' && to.kind === 'my_location') {
    return MOBILE_TEXTS.planner.validation.sameLocation;
  }
  return null;
}

/**
 * Walidacja pól przed ewentualnym odświeżeniem GPS, żeby nie czekać na GPS,
 * gdy formularz jest niekompletny albo oba pola wskazują to samo miejsce.
 */
export function validatePlanPlacesBeforeLocation(
  input: PlannerPlacesState,
): PreLocationValidationResult {
  if (!input.from) {
    return {
      ok: false,
      field: 'from',
      message:
        input.fromQuery.trim().length > 0
          ? MOBILE_TEXTS.planner.validation.selectFromSuggestion
          : MOBILE_TEXTS.planner.validation.missingFrom,
    };
  }

  if (!input.to) {
    return {
      ok: false,
      field: 'to',
      message:
        input.toQuery.trim().length > 0
          ? MOBILE_TEXTS.planner.validation.selectToSuggestion
          : MOBILE_TEXTS.planner.validation.missingTo,
    };
  }

  const samePlaceError = getSamePlaceValidationError(input.from, input.to);
  if (samePlaceError !== null) {
    return {
      ok: false,
      field: 'to',
      message: samePlaceError,
    };
  }

  return { ok: true };
}

function toPlaceInput(
  place: PlaceSelection,
  locationCoords: LatLon | null,
  locationStatus?: LocationStatus,
): PlaceInput | 'loading_location' | 'missing_location' | null {
  if (!place) {
    return null;
  }
  if (place.kind === 'stop') {
    return {
      type: 'stop',
      stopGroupId: place.stop.id,
    };
  }
  if (!locationCoords) {
    return locationStatus === 'loading' ? 'loading_location' : 'missing_location';
  }
  return {
    type: 'point',
    lat: locationCoords.lat,
    lon: locationCoords.lon,
    label: MOBILE_TEXTS.planner.myLocationLabel,
  };
}

/**
 * Buduje poprawne żądanie POST /v1/plan lub zwraca czytelny błąd walidacji.
 * Wpisany tekst bez wybranego przystanku z listy nie jest wyborem.
 */
export function buildPlanRequest(input: BuildPlanRequestInput): BuildPlanRequestResult {
  const preCheck = validatePlanPlacesBeforeLocation(input);
  if (!preCheck.ok) {
    return preCheck;
  }

  const fromInput = toPlaceInput(input.from, input.locationCoords, input.locationStatus);
  if (fromInput === 'loading_location') {
    return {
      ok: false,
      field: 'from',
      message: MOBILE_TEXTS.planner.validation.locationLoading,
    };
  }
  if (fromInput === 'missing_location' || fromInput === null) {
    return {
      ok: false,
      field: 'from',
      message: MOBILE_TEXTS.planner.validation.locationUnavailable,
    };
  }

  const toInput = toPlaceInput(input.to, input.locationCoords, input.locationStatus);
  if (toInput === 'loading_location') {
    return {
      ok: false,
      field: 'to',
      message: MOBILE_TEXTS.planner.validation.locationLoading,
    };
  }
  if (toInput === 'missing_location' || toInput === null) {
    return {
      ok: false,
      field: 'to',
      message: MOBILE_TEXTS.planner.validation.locationUnavailable,
    };
  }

  const body: PlanBody = {
    from: fromInput,
    to: toInput,
    ...(input.departAtIso ? { departAt: input.departAtIso } : {}),
  };

  return { ok: true, body };
}

/**
 * Określa, czy nad listą wyników pokazać spokojny pasek z przyciskiem „Szukaj od teraz”:
 * - decyduje pierwsze połączenie zawierające przejazd (`kind === 'ride'`),
 * - trasa wyłącznie piesza jest pomijana (pieszo można wyjść zawsze),
 * - działa niezależnie od tego, czy wyszukano „Teraz” czy dla wybranej godziny
 *   (dla godziny w przyszłości żaden przejazd jeszcze nie odjechał, więc pasek się nie pokaże).
 */
export function shouldShowSearchFromNowPrompt(input: {
  readonly journeys: readonly Journey[] | undefined;
  readonly nowMs: number;
}): boolean {
  const firstTransitJourney = input.journeys?.find(
    (journey) => getFirstRideDepartAt(journey) !== null,
  );
  if (!firstTransitJourney) {
    return false;
  }
  return isJourneyDeparted(firstTransitJourney, input.nowMs);
}

/**
 * Rozróżnia trzy odrębne sytuacje wyników: brak połączeń (200 + pusta lista),
 * błąd serwera/walidacji oraz brak sieci.
 */
export function classifyPlannerResult(input: {
  hasSearched: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  journeys: Journey[] | undefined;
}): PlannerResultState {
  if (!input.hasSearched) {
    return 'idle';
  }
  if (input.isLoading) {
    return 'loading';
  }
  if (input.isError) {
    return isServerUnreachableError(input.error) ? 'offline' : 'error';
  }
  if (!input.journeys || input.journeys.length === 0) {
    return 'empty';
  }
  return 'results';
}

/**
 * Zapewnia, że wyświetlane podpowiedzi zawsze odpowiadają aktualnemu tekstowi pola
 * (np. po „Zamień” nie pokażą fałszywego „Brak wyników” ani wyników dla innej frazy).
 */
export function getAutocompleteListState(input: {
  selection: PlaceSelection;
  query: string;
  debouncedQuery: string;
  isLoading: boolean;
  error: unknown;
  hasSearched: boolean;
  stopsCount: number;
}): AutocompleteListState {
  const trimmed = input.query.trim();
  if (input.selection !== null || trimmed.length === 0) {
    return 'hidden';
  }
  if (input.isLoading || input.debouncedQuery !== trimmed) {
    return 'loading';
  }
  if (input.error != null) {
    return 'error';
  }
  if (!input.hasSearched) {
    return 'loading';
  }
  if (input.stopsCount === 0) {
    return 'empty';
  }
  return 'results';
}
