import type { Journey } from '@kanaralert/shared';

/**
 * Pamięć podręczna ostatnio wyszukanych połączeń w ramach sesji aplikacji.
 * Ekran szczegółów dostaje wyłącznie `id` w parametrach trasy (bez obiektu ani współrzędnych w URL).
 */
const journeyMap = new Map<string, Journey>();

export function setPlannedJourneys(journeys: readonly Journey[]): void {
  journeyMap.clear();
  for (const journey of journeys) {
    journeyMap.set(journey.id, journey);
  }
}

export function getPlannedJourneyById(id: string | undefined): Journey | null {
  if (!id) {
    return null;
  }
  return journeyMap.get(id) ?? null;
}

export function clearPlannedJourneys(): void {
  journeyMap.clear();
}

/**
 * Zachowuje otwarty obiekt połączenia na ekranie szczegółów nawet wtedy,
 * gdy pamięć planera w tle zostanie zastąpiona nowszym wyszukiwaniem.
 */
export function resolveRetainedJourney(
  retained: { id: string | undefined; journey: Journey | null },
  nextId: string | undefined,
  lookup: (id: string | undefined) => Journey | null = getPlannedJourneyById,
): { id: string | undefined; journey: Journey | null } {
  if (retained.id === nextId && retained.journey !== null) {
    return retained;
  }
  return {
    id: nextId,
    journey: lookup(nextId),
  };
}
