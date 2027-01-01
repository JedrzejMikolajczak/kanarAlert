import { mockPlan, type Journey } from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_JOURNEY_AUTO_END_DELAY_MS,
  computeNextAutoEndCheckDelayMs,
  createActiveJourneyStore,
  getActiveJourneyAutoEndAtMs,
  getJourneyDestination,
  isActiveJourneyExpired,
} from './activeJourneyStore';

const DIRECT_JOURNEY: Journey = mockPlan.journeys[0]!;
const TRANSFER_JOURNEY: Journey = mockPlan.journeys[1]!;

describe('activeJourneyStore', () => {
  it('uruchamia podróż, ustawia domyślnie „Moja trasa” i przypomnienie, a kolejne połączenie zastępuje poprzednie', () => {
    let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const store = createActiveJourneyStore(() => nowMs);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.getSnapshot()).toBeNull();

    const first = store.start(DIRECT_JOURNEY);
    expect(first.journey).toBe(DIRECT_JOURNEY);
    expect(first.sessionId).toBe(1);
    expect(first.startedAtMs).toBe(nowMs);
    expect(first.scope).toBe('route');
    expect(first.showMapTicketReminder).toBe(true);
    expect(first.fittedSessionId).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    // Użytkownik dopasował mapę, zamknął przypomnienie i przełączył widok na Wszystko
    store.markFitted(first.sessionId);
    store.dismissMapTicketReminder();
    store.setScope('all');

    expect(store.getSnapshot()?.fittedSessionId).toBe(1);
    expect(store.getSnapshot()?.showMapTicketReminder).toBe(false);
    expect(store.getSnapshot()?.scope).toBe('all');

    // Rozpoczęcie innego połączenia zastępuje poprzednie i resetuje przełącznik, przypomnienie i dopasowanie
    nowMs = Date.parse('2026-12-16T15:35:00+01:00');
    const second = store.start(TRANSFER_JOURNEY);
    expect(second.journey).toBe(TRANSFER_JOURNEY);
    expect(second.sessionId).toBe(2);
    expect(second.startedAtMs).toBe(nowMs);
    expect(second.scope).toBe('route');
    expect(second.showMapTicketReminder).toBe(true);
    expect(second.fittedSessionId).toBeNull();

    unsubscribe();
  });

  it('pozwala podmienić połączenie na odświeżone (T34) bez utraty przełącznika, przypomnienia i bez ponownego ruchu mapy', () => {
    const nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const store = createActiveJourneyStore(() => nowMs);

    expect(store.updateJourney(DIRECT_JOURNEY)).toBe(false);

    const started = store.start(DIRECT_JOURNEY);
    store.markFitted(started.sessionId);
    store.dismissMapTicketReminder();
    store.setScope('all');

    const refreshed: Journey = {
      ...DIRECT_JOURNEY,
      arriveAt: '2026-12-16T15:58:00+01:00',
      durationS: DIRECT_JOURNEY.durationS + 240,
    };

    expect(store.updateJourney(refreshed)).toBe(true);

    const after = store.getSnapshot();
    expect(after?.journey).toBe(refreshed);
    expect(after?.sessionId).toBe(started.sessionId);
    expect(after?.fittedSessionId).toBe(started.sessionId);
    expect(after?.scope).toBe('all');
    expect(after?.showMapTicketReminder).toBe(false);
    expect(after?.startedAtMs).toBe(started.startedAtMs);
  });

  it('kończy podróż ręcznie oraz samoczynnie dokładnie 30 min po planowanym przyjeździe według appClock', () => {
    const arriveMs = Date.parse(DIRECT_JOURNEY.arriveAt); // 15:54:00
    const autoEndMs = arriveMs + ACTIVE_JOURNEY_AUTO_END_DELAY_MS; // 16:24:00
    expect(getActiveJourneyAutoEndAtMs(DIRECT_JOURNEY)).toBe(autoEndMs);

    let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const store = createActiveJourneyStore(() => nowMs);

    // Zakończenie ręczne
    store.start(DIRECT_JOURNEY);
    expect(store.getSnapshot()).not.toBeNull();
    store.end();
    expect(store.getSnapshot()).toBeNull();

    // Zakończenie samoczynne po 30 min od przyjazdu
    store.start(DIRECT_JOURNEY);

    nowMs = autoEndMs - 1;
    expect(isActiveJourneyExpired(DIRECT_JOURNEY, nowMs)).toBe(false);
    expect(store.expireIfNeeded(nowMs)).toBe(false);
    expect(store.getSnapshot()).not.toBeNull();

    nowMs = autoEndMs;
    expect(isActiveJourneyExpired(DIRECT_JOURNEY, nowMs)).toBe(true);
    expect(store.expireIfNeeded(nowMs)).toBe(true);
    expect(store.getSnapshot()).toBeNull();
  });

  it('poprawnie obsługuje cofnięcie zegara demo (nie kończy przedwcześnie ani nie wskrzesza zakończonej podróży)', () => {
    const arriveMs = Date.parse(DIRECT_JOURNEY.arriveAt); // 15:54:00
    const autoEndMs = arriveMs + ACTIVE_JOURNEY_AUTO_END_DELAY_MS; // 16:24:00

    // Przypadek 1: zegar demo cofa się w trakcie aktywnej podróży (np. restart serwera demo z 15:45 na 15:30)
    let nowMs = Date.parse('2026-12-16T15:45:00+01:00');
    const store = createActiveJourneyStore(() => nowMs);
    store.start(DIRECT_JOURNEY);

    nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    expect(store.expireIfNeeded(nowMs)).toBe(false);
    expect(store.getSnapshot()?.journey.id).toBe(DIRECT_JOURNEY.id);

    // Nadal aktywna tuż przed 16:24 i kończy się dopiero o 16:24
    nowMs = autoEndMs - 10_000;
    expect(computeNextAutoEndCheckDelayMs(DIRECT_JOURNEY, nowMs)).toBe(10_000);
    expect(store.expireIfNeeded(nowMs)).toBe(false);
    expect(store.getSnapshot()).not.toBeNull();

    // Gdy do końca daleko, interwał jest ograniczony do 30 s (aby wyłapać skok zegara demo)
    expect(
      computeNextAutoEndCheckDelayMs(DIRECT_JOURNEY, Date.parse('2026-12-16T15:30:00+01:00')),
    ).toBe(30_000);

    nowMs = autoEndMs;
    expect(computeNextAutoEndCheckDelayMs(DIRECT_JOURNEY, nowMs)).toBe(0);
    expect(store.expireIfNeeded(nowMs)).toBe(true);
    expect(store.getSnapshot()).toBeNull();

    // Przypadek 2: cofnięcie zegara demo po samoczynnym zakończeniu NIE przywraca zakończonej podróży
    nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    expect(store.expireIfNeeded(nowMs)).toBe(false);
    expect(store.getSnapshot()).toBeNull();
  });

  it('przesuwa samoczynny koniec podróży wraz z opóźnieniem przyjazdu z odświeżania (T34)', () => {
    const initialArriveMs = Date.parse(DIRECT_JOURNEY.arriveAt);
    const oldAutoEndMs = initialArriveMs + ACTIVE_JOURNEY_AUTO_END_DELAY_MS;
    const delayMs = 15 * 60_000;
    const delayedArriveIso = new Date(initialArriveMs + delayMs).toISOString();
    const newAutoEndMs = initialArriveMs + delayMs + ACTIVE_JOURNEY_AUTO_END_DELAY_MS;

    let nowMs = Date.parse('2026-12-16T15:30:00+01:00');
    const store = createActiveJourneyStore(() => nowMs);
    store.start(DIRECT_JOURNEY, nowMs);

    store.updateJourney({
      ...DIRECT_JOURNEY,
      arriveAt: delayedArriveIso,
      durationS: DIRECT_JOURNEY.durationS + 15 * 60,
    });

    // W dawnym momencie wygaśnięcia podróż nadal trwa, bo przyjazd się przesunął
    nowMs = oldAutoEndMs;
    expect(store.expireIfNeeded(nowMs)).toBe(false);
    expect(store.getSnapshot()).not.toBeNull();

    // Kończy się dopiero 30 min po nowym, opóźnionym przyjeździe
    nowMs = newAutoEndMs;
    expect(store.expireIfNeeded(nowMs)).toBe(true);
    expect(store.getSnapshot()).toBeNull();
  });

  it('wyznacza nazwę celu z ostatniego odcinka podróży', () => {
    expect(getJourneyDestination(DIRECT_JOURNEY)).toBe('Os. Sobieskiego');
    expect(getJourneyDestination(TRANSFER_JOURNEY)).toBe('Os. Sobieskiego');
    expect(getJourneyDestination({ legs: [] })).toBe('Cel');
  });

  it('zapamiętuje pełny searchContext rozpoczętej podróży w RAM i zachowuje go po odświeżeniu danych (runda 3)', () => {
    const nowMs = Date.parse('2026-12-16T15:25:00+01:00');
    const store = createActiveJourneyStore(() => nowMs);

    const stopA = {
      id: 'sg-a',
      name: 'Politechnika',
      lat: 52.4045,
      lon: 16.9502,
      lines: ['13'],
    };
    const stopB = {
      id: 'sg-b',
      name: 'Port Lotniczy Ławica',
      lat: 52.4139,
      lon: 16.8271,
      lines: ['159'],
    };
    const searchContext = {
      from: { kind: 'stop' as const, stop: stopA },
      fromQuery: 'Politechnika',
      to: { kind: 'stop' as const, stop: stopB },
      toQuery: 'Port Lotniczy Ławica',
      timeMode: 'custom' as const,
      customTime: { hour: 15, minute: 30 },
      departAtIso: '2026-12-16T15:30:00+01:00',
    };

    const started = store.start(DIRECT_JOURNEY, nowMs, { searchContext });
    expect(started.searchContext).toEqual(searchContext);
    expect(started.destinationPlace).toEqual({ kind: 'stop', stop: stopB });

    const refreshed: Journey = {
      ...DIRECT_JOURNEY,
      arriveAt: '2026-12-16T15:59:00+01:00',
    };
    expect(store.updateJourney(refreshed)).toBe(true);
    expect(store.getSnapshot()?.searchContext).toEqual(searchContext);
    expect(store.getSnapshot()?.destinationPlace).toEqual({ kind: 'stop', stop: stopB });
  });
});
