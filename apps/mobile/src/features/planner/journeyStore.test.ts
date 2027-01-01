import { mockPlan, type Journey } from '@kanaralert/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialJourneyLiveMeta } from './journeyRefresh';
import {
  applyRefreshedPlannedJourneys,
  clearPlannedJourneys,
  consumePendingPlannerReplan,
  getLastPlannerSearchContext,
  getPlannedJourneyById,
  getPlannedJourneyMetaById,
  getPlannedJourneysSnapshot,
  requestPlannerReplan,
  setLastPlannerSearchContext,
  setPlannedJourneys,
  subscribePendingPlannerReplan,
  subscribePlannedJourneys,
  updatePlannedJourneyById,
} from './journeyStore';

describe('journeyStore', () => {
  beforeEach(() => {
    clearPlannedJourneys();
  });

  it('przechowuje listę połączeń w pamięci i aktualizuje pojedyncze połączenie bez zmiany kolejności', () => {
    const t0 = Date.parse('2026-12-16T15:30:00+01:00');
    const listener = vi.fn();
    const unsub = subscribePlannedJourneys(listener);

    setPlannedJourneys(mockPlan.journeys, t0);
    expect(getPlannedJourneysSnapshot().journeys.map((j) => j.id)).toEqual(
      mockPlan.journeys.map((j) => j.id),
    );
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(t0);

    const second = mockPlan.journeys[1]!;
    const updatedSecond: Journey = {
      ...second,
      arriveAt: '2026-12-16T16:08:00+01:00',
      durationS: second.durationS + 360,
    };
    const t1 = Date.parse('2026-12-16T15:31:00+01:00');
    const nextMeta = createInitialJourneyLiveMeta(t1);

    expect(updatePlannedJourneyById(updatedSecond, nextMeta, t1)).toBe(true);
    expect(getPlannedJourneysSnapshot().journeys.map((j) => j.id)).toEqual(
      mockPlan.journeys.map((j) => j.id),
    );
    expect(getPlannedJourneyById(second.id)?.arriveAt).toBe('2026-12-16T16:08:00+01:00');
    expect(getPlannedJourneyMetaById(second.id)?.updatedAtMs).toBe(t1);
    // Pierwsze połączenie ma nadal dane z t0, więc znacznik całej listy nie rośnie do t1
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(t0);
    expect(listener).toHaveBeenCalledTimes(2);

    // Zbiorcza aktualizacja wszystkich połączeń przesuwa znacznik listy na czas najstarszego odświeżenia
    const t2 = t1 + 30_000;
    const allRefreshedMeta = createInitialJourneyLiveMeta(t2);
    const metaMap = new Map(mockPlan.journeys.map((j) => [j.id, allRefreshedMeta]));
    applyRefreshedPlannedJourneys(mockPlan.journeys, metaMap, t2);
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(t2);

    unsub();
  });

  it('czyszczenie pustego magazynu i ponowny zapis tych samych danych nie powiadamiają słuchaczy', () => {
    const journeysListener = vi.fn();
    const replanListener = vi.fn();
    const unsubJourneys = subscribePlannedJourneys(journeysListener);
    const unsubReplan = subscribePendingPlannerReplan(replanListener);

    // Czyszczenie już pustego magazynu nie emituje zmian
    clearPlannedJourneys();
    expect(journeysListener).not.toHaveBeenCalled();
    expect(replanListener).not.toHaveBeenCalled();

    // Zapis pustej tablicy do pustego magazynu również nie emituje zmian
    const t0 = Date.parse('2026-12-16T15:30:00+01:00');
    setPlannedJourneys([], t0);
    expect(journeysListener).not.toHaveBeenCalled();

    // Zapis nowych danych powiadamia raz, ponowny zapis tych samych danych nie powiadamia ponownie
    setPlannedJourneys(mockPlan.journeys, t0);
    expect(journeysListener).toHaveBeenCalledTimes(1);

    setPlannedJourneys([...mockPlan.journeys], t0);
    expect(journeysListener).toHaveBeenCalledTimes(1);

    const snapshot = getPlannedJourneysSnapshot();
    applyRefreshedPlannedJourneys([...snapshot.journeys], new Map(snapshot.metaById), t0);
    expect(journeysListener).toHaveBeenCalledTimes(1);

    const first = snapshot.journeys[0]!;
    const firstMeta = snapshot.metaById.get(first.id)!;
    expect(updatePlannedJourneyById(first, firstMeta, t0)).toBe(true);
    expect(journeysListener).toHaveBeenCalledTimes(1);

    unsubJourneys();
    unsubReplan();
  });

  it('przekazuje jednorazowe żądanie ponownego wyszukania w RAM i przechowuje kontekst wyszukiwania', () => {
    const replanListener = vi.fn();
    const unsub = subscribePendingPlannerReplan(replanListener);

    setLastPlannerSearchContext({
      from: { kind: 'my_location' },
      fromQuery: 'Moja lokalizacja',
      to: null,
      toQuery: 'Os. Sobieskiego',
      timeMode: 'now',
      customTime: null,
    });
    expect(getLastPlannerSearchContext()?.toQuery).toBe('Os. Sobieskiego');

    requestPlannerReplan({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      fromCoord: { lat: 52.4068, lon: 16.9125 },
      toPlace: null,
      toStopName: 'Port Lotniczy Ławica',
      toCoord: null,
    });

    expect(replanListener).toHaveBeenCalledTimes(1);
    const consumed = consumePendingPlannerReplan();
    expect(consumed).toMatchObject({
      kind: 'from_stop_to_destination',
      fromStopName: 'Bałtyk',
      toStopName: 'Port Lotniczy Ławica',
    });
    // Drugie pobranie zwraca null (jednorazowe)
    expect(consumePendingPlannerReplan()).toBeNull();

    unsub();
  });

  it('odtworzenie uwagi #2 (runda 3): odświeżenie jednego połączenia ani brak danych z Mapy nie zawyża lastUpdatedAtMs całej listy', () => {
    const first = mockPlan.journeys[0]!;
    const second = mockPlan.journeys[1]!;

    setPlannedJourneys([first, second], 1_000);
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(1_000);

    // Odświeżenie jednego połączenia (np. w szczegółach) o 301_000 nie może ustawić 301_000 dla całej listy, bo drugie ma dane z 1_000
    const refreshedFirstMeta = createInitialJourneyLiveMeta(301_000);
    expect(updatePlannedJourneyById(first, refreshedFirstMeta, 301_000)).toBe(true);
    expect(getPlannedJourneyMetaById(first.id)?.updatedAtMs).toBe(301_000);
    expect(getPlannedJourneyMetaById(second.id)?.updatedAtMs).toBe(1_000);
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(1_000);

    // Odpowiedź z Mapy bez żadnego przejazdu (meta.updatedAtMs zostaje 1_000) nie może zawyżyć godziny nawet na jednoelementowej liście
    setPlannedJourneys([first], 1_000);
    const unavailableMeta = {
      ...createInitialJourneyLiveMeta(1_000),
      refreshUnavailable: true,
    };
    expect(updatePlannedJourneyById(first, unavailableMeta, 301_000)).toBe(true);
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(1_000);

    // Zbiorcze odświeżenie, w którym jedno połączenie zachowało starszy znacznik czasu, trzyma minimum z połączeń z przejazdami
    setPlannedJourneys([first, second], 1_000);
    const partialMetaMap = new Map([
      [first.id, createInitialJourneyLiveMeta(301_000)],
      [second.id, createInitialJourneyLiveMeta(1_000)],
    ]);
    applyRefreshedPlannedJourneys([first, second], partialMetaMap, 301_000);
    expect(getPlannedJourneysSnapshot().lastUpdatedAtMs).toBe(1_000);
  });
});
