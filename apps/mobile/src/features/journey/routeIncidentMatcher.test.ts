import { mockIncidents, mockPlan, type Incident, type Journey } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import { INITIAL_INCIDENT_FILTERS, type IncidentFilterState } from '../incidents/incidentFilters';
import {
  buildJourneyRouteIndex,
  isIncidentOnJourney,
  reconcileIncidentSelection,
  resolveScopedIncidents,
} from './routeIncidentMatcher';

const DIRECT_JOURNEY: Journey = mockPlan.journeys[0]!; // linia 16: Politechnika -> Rondo Kaponiera -> Most Teatralny -> Os. Sobieskiego
const TRANSFER_JOURNEY: Journey = mockPlan.journeys[1]!; // linia 5 (Politechnika -> Rondo Kaponiera) + walk + linia 15 (Rondo Kaponiera -> Most Teatralny -> Os. Sobieskiego)
const BASE_INCIDENT: Incident = mockIncidents.incidents[0]!;

function makeIncident(overrides: Partial<Incident>): Incident {
  return {
    ...BASE_INCIDENT,
    ...overrides,
  };
}

function makeWalkOnlyJourney(): Journey {
  const walkTemplate = DIRECT_JOURNEY.legs.find((leg) => leg.kind === 'walk')!;
  return {
    ...DIRECT_JOURNEY,
    id: 'journey-walk-only',
    transfers: 0,
    walkM: 650,
    legs: [
      {
        ...walkTemplate,
        from: 'Politechnika',
        to: 'Rondo Śródka',
        distanceM: 650,
        path: [
          { lat: 52.4036, lon: 16.9494 },
          { lat: 52.4092, lon: 16.9571 },
        ],
      },
    ],
  };
}

describe('routeIncidentMatcher', () => {
  it('dopasowuje zgłoszenia na liniach podróży i odrzuca inne linie (nawet na tym samym przystanku)', () => {
    const index = buildJourneyRouteIndex(DIRECT_JOURNEY);

    // Linia 16 (na trasie) — pasuje nawet daleko od przystanku początkowego
    const onMyLine = makeIncident({
      id: 'inc-line-16',
      line: '16',
      stopName: 'Inny Przystanek',
      lat: 52.45,
      lon: 16.99,
    });
    expect(isIncidentOnJourney(onMyLine, index)).toBe(true);

    // Linia 5 na Rondzie Kaponiera (przez które jedzie 16) — inna linia, więc poza trasą
    const otherLineAtSharedStop = makeIncident({
      id: 'inc-line-5',
      line: '5',
      stopName: 'Rondo Kaponiera',
      lat: 52.4079,
      lon: 16.9125,
    });
    expect(isIncidentOnJourney(otherLineAtSharedStop, index)).toBe(false);
  });

  it('dopasowuje zgłoszenia bez linii na przystankach trasy po nazwie i odległości, a odrzuca tę samą nazwę daleko', () => {
    const index = buildJourneyRouteIndex(DIRECT_JOURNEY);

    // Zgłoszenie bez linii na przystanku pośrednim (Most Teatralny), ok. 110 m od przebiegu
    const intermediateStopNear = makeIncident({
      id: 'inc-null-near',
      line: null,
      stopName: 'Most Teatralny',
      lat: 52.4126,
      lon: 16.9136,
    });
    expect(isIncidentOnJourney(intermediateStopNear, index)).toBe(true);

    // Ta sama nazwa przystanku (sekcja 5, pułapka 7), ale oddalona o ~900 m od trasy
    const sameNameFar = makeIncident({
      id: 'inc-null-far',
      line: null,
      stopName: 'Most Teatralny',
      lat: 52.4119,
      lon: 16.926, // ~900 m na wschód
    });
    expect(isIncidentOnJourney(sameNameFar, index)).toBe(false);

    // Inny przystanek niedaleko trasy — nazwa nie pasuje
    const otherStopName = makeIncident({
      id: 'inc-null-other',
      line: null,
      stopName: 'Poznań Główny',
      lat: 52.4079,
      lon: 16.9125,
    });
    expect(isIncidentOnJourney(otherStopName, index)).toBe(false);
  });

  it('obsługuje trasę z przesiadką: linie obu odcinków oraz przystanek przesiadkowy bez linii', () => {
    const index = buildJourneyRouteIndex(TRANSFER_JOURNEY);

    // Linia pierwszego odcinka (5)
    expect(
      isIncidentOnJourney(
        makeIncident({ id: 'inc-5', line: '5', stopName: 'Politechnika' }),
        index,
      ),
    ).toBe(true);

    // Linia drugiego odcinka (15)
    expect(
      isIncidentOnJourney(
        makeIncident({ id: 'inc-15', line: '15', stopName: 'Os. Sobieskiego' }),
        index,
      ),
    ).toBe(true);

    // Zgłoszenie bez linii na przystanku przesiadkowym (Rondo Kaponiera)
    expect(
      isIncidentOnJourney(
        makeIncident({
          id: 'inc-transfer-null',
          line: null,
          stopName: 'Rondo Kaponiera',
          lat: 52.408,
          lon: 16.9126,
        }),
        index,
      ),
    ).toBe(true);

    // Linia 16 nie występuje w tym wariancie przesiadkowym (5 -> 15)
    expect(
      isIncidentOnJourney(
        makeIncident({ id: 'inc-16', line: '16', stopName: 'Rondo Kaponiera' }),
        index,
      ),
    ).toBe(false);
  });

  it('obsługuje połączenie wyłącznie piesze (brak linii, dopasowuje zgłoszenia bez linii na przystankach końcowych)', () => {
    const walkOnly = makeWalkOnlyJourney();
    const index = buildJourneyRouteIndex(walkOnly);

    expect(index.lines.size).toBe(0);

    // Zgłoszenie z linią nie pasuje do trasy wyłącznie pieszej
    expect(
      isIncidentOnJourney(
        makeIncident({
          id: 'inc-walk-line',
          line: '16',
          stopName: 'Politechnika',
          lat: 52.4036,
          lon: 16.9494,
        }),
        index,
      ),
    ).toBe(false);

    // Zgłoszenie bez linii na przystanku początkowym / docelowym dojścia pieszego pasuje
    expect(
      isIncidentOnJourney(
        makeIncident({
          id: 'inc-walk-start',
          line: null,
          stopName: 'Politechnika',
          lat: 52.4036,
          lon: 16.9494,
        }),
        index,
      ),
    ).toBe(true);

    expect(
      isIncidentOnJourney(
        makeIncident({
          id: 'inc-walk-end',
          line: null,
          stopName: 'Rondo Śródka',
          lat: 52.4092,
          lon: 16.9571,
        }),
        index,
      ),
    ).toBe(true);

    // Ta sama nazwa przystanku daleko od trasy pieszej nie pasuje
    expect(
      isIncidentOnJourney(
        makeIncident({
          id: 'inc-walk-far',
          line: null,
          stopName: 'Rondo Śródka',
          lat: 52.42,
          lon: 16.9571,
        }),
        index,
      ),
    ).toBe(false);
  });

  it('wylicza licznik poza trasą, ignoruje filtr linii w „Moja trasa” i przywraca go w „Wszystko” oraz po zakończeniu', () => {
    const incidents = mockIncidents.incidents;
    // W mockIncidents: inc-01 (5), inc-02 (12), inc-03 (8), inc-04 (16), inc-05 (15), inc-06 (null, Poznań Główny)
    // Dla DIRECT_JOURNEY (linia 16): na trasie jest tylko inc-04 (16), a 5 jest poza trasą.
    const savedFilters: IncidentFilterState = {
      categories: [],
      line: '5',
    };

    const routeScoped = resolveScopedIncidents({
      incidents,
      filters: savedFilters,
      activeJourney: { journey: DIRECT_JOURNEY, scope: 'route' },
    });

    expect(routeScoped.isRouteScopeActive).toBe(true);
    expect(routeScoped.visibleIncidents.map((i) => i.id)).toEqual(['inc-04']);
    expect(routeScoped.offRouteCount).toBe(5);
    // Ukryty filtr linii nie aktywuje znacznika aktywnych filtrów w „Moja trasa”
    expect(routeScoped.filtersActive).toBe(false);
    expect(routeScoped.effectiveFilters.line).toBeNull();

    // Po przełączeniu na „Wszystko” zapisany filtr linii ('5') wraca natychmiast
    const allScoped = resolveScopedIncidents({
      incidents,
      filters: savedFilters,
      activeJourney: { journey: DIRECT_JOURNEY, scope: 'all' },
    });

    expect(allScoped.isRouteScopeActive).toBe(false);
    expect(allScoped.visibleIncidents.map((i) => i.id)).toEqual(['inc-01']);
    expect(allScoped.offRouteCount).toBe(0);
    expect(allScoped.filtersActive).toBe(true);

    // Z aktywnym filtrem kategorii w „Moja trasa” licznik poza trasą obejmuje tylko wybrane kategorie
    const withCategory = resolveScopedIncidents({
      incidents,
      filters: { categories: ['crowding', 'ticket_control'], line: '5' },
      activeJourney: { journey: DIRECT_JOURNEY, scope: 'route' },
    });
    // crowding (inc-04, na trasie) + ticket_control (inc-01, poza trasą)
    expect(withCategory.visibleIncidents.map((i) => i.id)).toEqual(['inc-04']);
    expect(withCategory.offRouteCount).toBe(1);
    expect(withCategory.filtersActive).toBe(true);

    // Po zakończeniu podróży działają zwykłe filtry
    const afterEnd = resolveScopedIncidents({
      incidents,
      filters: INITIAL_INCIDENT_FILTERS,
      activeJourney: null,
    });
    expect(afterEnd.isRouteScopeActive).toBe(false);
    expect(afterEnd.visibleIncidents).toHaveLength(incidents.length);
    expect(afterEnd.offRouteCount).toBe(0);
  });

  it('przewidywalnie zamyka otwartą kartę lub listę przystanku, gdy znikają po przełączeniu widoku', () => {
    const allIncidents = mockIncidents.incidents;
    const onRouteOnly = [allIncidents.find((item) => item.id === 'inc-04')!]; // Politechnika, linia 16

    // Zgłoszenie spoza trasy (inc-01) znika po przełączeniu na „Moja trasa” -> karta się zamyka
    expect(
      reconcileIncidentSelection({
        selectedIncidentId: 'inc-01',
        selectedStopGroupId: null,
        allIncidents,
        nextVisibleIncidents: onRouteOnly,
      }),
    ).toEqual({ closeIncident: true, closeStopGroup: false });

    // Zgłoszenie na trasie (inc-04) zostaje otwarte po przełączeniu
    expect(
      reconcileIncidentSelection({
        selectedIncidentId: 'inc-04',
        selectedStopGroupId: null,
        allIncidents,
        nextVisibleIncidents: onRouteOnly,
      }),
    ).toEqual({ closeIncident: false, closeStopGroup: false });

    // Zgłoszenie, które wygasło na serwerze (nie ma go już w allIncidents) -> NIE zamykamy karty
    expect(
      reconcileIncidentSelection({
        selectedIncidentId: 'inc-expired-999',
        selectedStopGroupId: null,
        allIncidents,
        nextVisibleIncidents: onRouteOnly,
      }),
    ).toEqual({ closeIncident: false, closeStopGroup: false });

    // Lista przystanku bez widocznych zgłoszeń w nowym widoku zamyka się; przystanek z pozostałym zgłoszeniem zostaje
    expect(
      reconcileIncidentSelection({
        selectedIncidentId: null,
        selectedStopGroupId: 'stop-rondo-kaponiera',
        allIncidents,
        nextVisibleIncidents: onRouteOnly,
      }),
    ).toEqual({ closeIncident: false, closeStopGroup: true });

    expect(
      reconcileIncidentSelection({
        selectedIncidentId: null,
        selectedStopGroupId: 'stop-politechnika',
        allIncidents,
        nextVisibleIncidents: onRouteOnly,
      }),
    ).toEqual({ closeIncident: false, closeStopGroup: false });
  });
});
