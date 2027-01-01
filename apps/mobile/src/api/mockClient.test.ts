import {
  CATEGORIES_BY_ID,
  DEMO_NOW,
  MOBILE_TEXTS,
  PUBLIC_ENDPOINT_MOCKS,
} from '@kanaralert/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from './errors';
import { createMockApiClient } from './mockClient';

describe('createMockApiClient', () => {
  it('zwraca poprawne dane mock dla endpointów publicznych bez backendu', async () => {
    const client = createMockApiClient();

    const config = await client.getConfig();
    const lines = await client.getLines();
    const plan = await client.planJourney({
      from: { type: 'stop', stopGroupId: 'stop-politechnika' },
      to: { type: 'stop', stopGroupId: 'stop-os-sobieskiego' },
    });
    const departures = await client.getStopDepartures('stop-rondo-kaponiera', { limit: 2 });

    expect(config).toEqual(PUBLIC_ENDPOINT_MOCKS.config);
    expect(lines.lines.length).toBeGreaterThan(0);
    expect(plan.journeys.length).toBeGreaterThan(0);
    expect(departures.departures).toHaveLength(2);
  });

  it('wyszukuje przystanki bez polskich znaków i filtruje zgłoszenia', async () => {
    const client = createMockApiClient();

    const stops = await client.getStops({ q: 'srodka' });
    expect(stops.stops.some((stop) => stop.name === 'Rondo Śródka')).toBe(true);

    const incidents = await client.getIncidents({ category: ['ticket_control'], line: '5' });
    expect(incidents.incidents.length).toBeGreaterThan(0);
    expect(
      incidents.incidents.every((inc) => inc.category === 'ticket_control' && inc.line === '5'),
    ).toBe(true);
  });

  it('zwraca 404 NOT_FOUND dla nieistniejącego zgłoszenia', async () => {
    const client = createMockApiClient();

    await expect(client.getIncident('nie-istnieje')).rejects.toMatchObject({
      kind: 'api',
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('pozwala zasymulować jednorazowy i stały błąd', async () => {
    const onConnectivityChange = vi.fn();
    const client = createMockApiClient({ onConnectivityChange });

    const networkError = new ApiClientError({
      kind: 'network',
      message: MOBILE_TEXTS.errors.network,
    });

    client.simulateNextError(networkError);
    await expect(client.getConfig()).rejects.toBe(networkError);
    expect(onConnectivityChange).toHaveBeenCalledWith(false);

    // Kolejne wywołanie po jednorazowym błędzie wraca do normy
    const ok = await client.getConfig();
    expect(ok.demoMode).toBe(true);
    expect(onConnectivityChange).toHaveBeenLastCalledWith(true);

    // Stały błąd utrzymuje się do wyczyszczenia
    const apiError = new ApiClientError({
      kind: 'api',
      status: 403,
      code: 'BLOCKED',
      message: 'Konto zablokowane',
    });
    client.setSimulatedError(apiError);
    await expect(client.getLines()).rejects.toBe(apiError);
    await expect(client.getStops()).rejects.toBe(apiError);

    client.setSimulatedError(null);
    await expect(client.getLines()).resolves.toEqual(PUBLIC_ENDPOINT_MOCKS.lines);
  });

  it('poprawnie zmienia i powtarza głosy w voteIncident bez podwójnego liczenia', async () => {
    const client = createMockApiClient();

    // inc-01 startuje ze stanem confirms=3, rejects=0, myVote=null
    const afterConfirm1 = await client.voteIncident('inc-01', { value: 'confirm' });
    expect(afterConfirm1).toMatchObject({ confirms: 4, rejects: 0, myVote: 'confirm' });

    // Powtórzenie tego samego głosu nic nie zmienia
    const afterConfirmRepeat = await client.voteIncident('inc-01', { value: 'confirm' });
    expect(afterConfirmRepeat).toMatchObject({ confirms: 4, rejects: 0, myVote: 'confirm' });

    // Zmiana głosu na reject odejmuje poprzedni confirm i dodaje reject
    const afterReject = await client.voteIncident('inc-01', { value: 'reject' });
    expect(afterReject).toMatchObject({ confirms: 3, rejects: 1, myVote: 'reject' });

    // Powtórzenie reject nic nie zmienia
    const afterRejectRepeat = await client.voteIncident('inc-01', { value: 'reject' });
    expect(afterRejectRepeat).toMatchObject({ confirms: 3, rejects: 1, myVote: 'reject' });

    // Ponowna zmiana na confirm odejmuje reject i dodaje confirm
    const afterConfirmBack = await client.voteIncident('inc-01', { value: 'confirm' });
    expect(afterConfirmBack).toMatchObject({ confirms: 4, rejects: 0, myVote: 'confirm' });
  });

  it('odświeża połączenia przez refreshPlan (mock refresh, fallback rozkładowy i nieznane id)', async () => {
    const client = createMockApiClient();
    const plan = await client.planJourney({
      from: { type: 'stop', stopGroupId: 'stop-politechnika' },
      to: { type: 'stop', stopGroupId: 'stop-os-sobieskiego' },
    });

    const direct = plan.journeys[0]!;
    const scheduled = plan.journeys[2]!;
    const directRide = direct.legs.find((leg) => leg.kind === 'ride')!;
    const scheduledRide = scheduled.legs.find((leg) => leg.kind === 'ride')!;

    const refreshed = await client.refreshPlan({
      journeys: [
        { id: direct.id, rides: [directRide.ref] },
        { id: scheduled.id, rides: [scheduledRide.ref] },
        {
          id: 'journey-unknown',
          rides: [
            {
              tripId: 'unknown-trip',
              serviceDate: '2026-12-16',
              fromStopSequence: 1,
              toStopSequence: 2,
            },
          ],
        },
      ],
    });

    expect(refreshed.journeys).toHaveLength(3);
    expect(refreshed.journeys[0]?.found).toBe(true);
    expect(refreshed.journeys[0]?.rides[0]?.delayS).toBe(240);
    expect(refreshed.journeys[1]?.found).toBe(true);
    expect(refreshed.journeys[1]?.rides[0]?.realtime).toBe(false);
    expect(refreshed.journeys[2]).toMatchObject({
      id: 'journey-unknown',
      found: false,
      rides: [null],
      missedTransferIndex: null,
      alerts: [],
    });
  });

  it('nadaje unikalne id po usunięciu innego zgłoszenia i wylicza expiresAt z ttlS kategorii', async () => {
    const client = createMockApiClient();

    const first = await client.createIncident({
      category: 'crowding',
      stopGroupId: 'stop-rondo-kaponiera',
      line: '5',
    });
    await client.deleteIncident('inc-01');
    const second = await client.createIncident({
      category: 'breakdown',
      stopGroupId: 'stop-rondo-kaponiera',
      line: '12',
    });

    expect(first.id).not.toBe(second.id);

    const demoNowMs = Date.parse(DEMO_NOW);
    expect(Date.parse(first.expiresAt) - demoNowMs).toBe(CATEGORIES_BY_ID.crowding.ttlS * 1000);
    expect(Date.parse(second.expiresAt) - demoNowMs).toBe(CATEGORIES_BY_ID.breakdown.ttlS * 1000);
  });
});
