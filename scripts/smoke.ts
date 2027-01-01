import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AdminIncidentsResponseSchema,
  AdminUserActionResponseSchema,
  ApiErrorResponseSchema,
  ConfigResponseSchema,
  CreateIncidentResponseSchema,
  IncidentResponseSchema,
  IncidentsResponseSchema,
  LoginResponseSchema,
  PlanRefreshResponseSchema,
  PlanResponseSchema,
  RegisterResponseSchema,
  ReportSuggestionsResponseSchema,
  StopDeparturesResponseSchema,
  StopsResponseSchema,
  VoteIncidentResponseSchema,
  type CategoryId,
  type Journey,
  type JourneyAlert,
  type PlanResponse,
  type RideLeg,
  type StopGroup,
} from '@kanaralert/shared';
import type { z } from 'zod';
import {
  CONFIRMED_BREAKDOWN_INCIDENT_ID,
  STEP7_EXTEND_INCIDENT_ID,
  STEP8_INCIDENT_ID,
} from '../apps/api/src/db/seed';
import { startIsolatedDemoServer } from './smokeServer';

export type StepStatus = 'PASS' | 'FAIL' | 'TYLKO NA TELEFONIE';

export interface StepOutcome {
  step: number | string;
  title: string;
  status: StepStatus;
  detail: string;
  durationMs: number;
}

const FORBIDDEN_PUBLIC_INCIDENT_KEYS = ['author', 'userId', 'user_id', 'email'] as const;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function assertNoAuthorInPublicIncident(raw: unknown, context: string): void {
  assert(
    typeof raw === 'object' && raw !== null && !Array.isArray(raw),
    `${context}: odpowiedź zgłoszenia nie jest obiektem JSON.`,
  );
  const record = raw as Record<string, unknown>;
  for (const key of FORBIDDEN_PUBLIC_INCIDENT_KEYS) {
    assert(!(key in record), `${context}: publiczne zgłoszenie zawiera zakazane pole "${key}".`);
  }
}

interface HttpJsonOptions<T> {
  method?: 'GET' | 'POST' | 'DELETE';
  path: string;
  token?: string;
  body?: unknown;
  expectedStatus: number;
  schema: z.ZodType<T>;
  rawCheck?: (raw: unknown) => void;
}

async function httpJson<T>(baseUrl: string, options: HttpJsonOptions<T>): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }

  const res = await fetch(`${baseUrl}${options.path}`, {
    method,
    headers,
    body: bodyStr,
    signal: AbortSignal.timeout(10_000),
  });

  const text = await res.text();
  if (res.status !== options.expectedStatus) {
    throw new Error(
      `${method} ${options.path}: oczekiwano HTTP ${options.expectedStatus}, otrzymano ${res.status}. Treść: ${text.slice(0, 300)}`,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new Error(
      `${method} ${options.path}: nieprawidłowy JSON w odpowiedzi: ${text.slice(0, 200)}`,
    );
  }

  if (options.rawCheck) {
    options.rawCheck(parsedJson);
  }

  const result = options.schema.safeParse(parsedJson);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    throw new Error(`${method} ${options.path}: odpowiedź niezgodna ze schematem Zod: ${issues}`);
  }

  return result.data;
}

async function httpNoContent(
  baseUrl: string,
  method: 'DELETE',
  urlPath: string,
  token: string,
): Promise<void> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 204) {
    const text = await res.text();
    throw new Error(
      `${method} ${urlPath}: oczekiwano HTTP 204, otrzymano ${res.status}. Treść: ${text.slice(0, 300)}`,
    );
  }
}

async function findStopByExactName(baseUrl: string, name: string): Promise<StopGroup> {
  const encoded = encodeURIComponent(name);
  const data = await httpJson(baseUrl, {
    path: `/v1/stops?q=${encoded}&limit=10`,
    expectedStatus: 200,
    schema: StopsResponseSchema,
  });
  const exact = data.stops.find((s) => s.name === name);
  assert(exact, `Nie znaleziono przystanku o dokładnej nazwie "${name}" w /v1/stops.`);
  return exact;
}

function getRideLegs(journey: Journey): RideLeg[] {
  return journey.legs.filter((leg): leg is RideLeg => leg.kind === 'ride');
}

function getRideLines(journey: Journey): string[] {
  return getRideLegs(journey).map((leg) => leg.line);
}

function isDelayedRideLeg(leg: RideLeg): boolean {
  return (
    leg.realtime &&
    leg.delayS !== null &&
    leg.delayS !== 0 &&
    (leg.departAt !== leg.scheduledDepartAt || leg.arriveAt !== leg.scheduledArriveAt)
  );
}

function hasConfirmedLineAlert(journey: Journey): boolean {
  return journey.alerts.some((alert) => alert.confirmed && alert.line !== null);
}

function mapPlanAlertsToRefreshAlerts(journey: Journey): JourneyAlert[] {
  const rideIndexByLegIndex = new Map<number, number>();
  let rideIdx = 0;
  journey.legs.forEach((leg, legIndex) => {
    if (leg.kind === 'ride') {
      rideIndexByLegIndex.set(legIndex, rideIdx);
      rideIdx += 1;
    }
  });

  return journey.alerts.map((alert) => {
    const mappedIndex = rideIndexByLegIndex.get(alert.legIndex);
    assert(
      mappedIndex !== undefined,
      `Alert ${alert.incidentId} w połączeniu ${journey.id} wskazuje legIndex=${alert.legIndex}, który nie jest odcinkiem przejazdu.`,
    );
    return {
      ...alert,
      legIndex: mappedIndex,
    };
  });
}

function assertAlertsEqual(
  actual: readonly JourneyAlert[],
  expected: readonly JourneyAlert[],
  context: string,
): void {
  assert(
    actual.length === expected.length,
    `${context}: oczekiwano ${expected.length} alertów, otrzymano ${actual.length}.`,
  );
  for (let i = 0; i < expected.length; i += 1) {
    const a = actual[i]!;
    const e = expected[i]!;
    assert(
      a.incidentId === e.incidentId &&
        a.category === e.category &&
        a.line === e.line &&
        a.stopName === e.stopName &&
        a.legIndex === e.legIndex &&
        a.confirmed === e.confirmed &&
        a.expiresAt === e.expiresAt,
      `${context}: niezgodność alertu[${i}]: otrzymano ${JSON.stringify(a)}, oczekiwano ${JSON.stringify(e)}.`,
    );
  }
}

function formatStepLine(outcome: StepOutcome): string {
  const tag =
    outcome.status === 'PASS'
      ? '[PASS]'
      : outcome.status === 'TYLKO NA TELEFONIE'
        ? '[TYLKO NA TELEFONIE]'
        : '[FAIL]';
  const timePart = outcome.status === 'TYLKO NA TELEFONIE' ? '' : ` (${outcome.durationMs} ms)`;
  return `Krok ${String(outcome.step).padStart(2, ' ')} ${tag} ${outcome.title}${timePart} — ${outcome.detail}`;
}

export async function runSmokeSuite(baseUrl: string, seedPassword: string): Promise<StepOutcome[]> {
  const outcomes: StepOutcome[] = [];

  const runStep = async (
    step: number | string,
    title: string,
    fn: () => Promise<string>,
  ): Promise<void> => {
    const start = performance.now();
    try {
      const detail = await fn();
      const outcome: StepOutcome = {
        step,
        title,
        status: 'PASS',
        detail,
        durationMs: Math.round(performance.now() - start),
      };
      outcomes.push(outcome);
      console.log(formatStepLine(outcome));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const outcome: StepOutcome = {
        step,
        title,
        status: 'FAIL',
        detail: message,
        durationMs: Math.round(performance.now() - start),
      };
      outcomes.push(outcome);
      console.error(formatStepLine(outcome));
      throw err;
    }
  };

  const config = await httpJson(baseUrl, {
    path: '/v1/config',
    expectedStatus: 200,
    schema: ConfigResponseSchema,
  });
  assert(config.demoMode === true, 'Oczekiwano demoMode=true w /v1/config.');
  assert(config.demoLocation !== null, 'Oczekiwano demoLocation != null w /v1/config.');

  const politechnika = await findStopByExactName(baseUrl, 'Politechnika');
  const sobieskiego = await findStopByExactName(baseUrl, 'Os. Sobieskiego');
  const lawica = await findStopByExactName(baseUrl, 'Port Lotniczy Ławica');
  const kaponiera = await findStopByExactName(baseUrl, 'Rondo Kaponiera');
  const gorczyn = await findStopByExactName(baseUrl, 'Górczyn PKM');

  let step2Plan: PlanResponse = { journeys: [] };

  // Krok 1: B, bez konta: Planuj Politechnika -> Os. Sobieskiego (w tym bezpośrednie linią 16)
  await runStep(1, 'Planuj: Politechnika → Os. Sobieskiego (bez konta)', async () => {
    const plan = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/plan',
      body: {
        from: { type: 'stop', stopGroupId: politechnika.id },
        to: { type: 'stop', stopGroupId: sobieskiego.id },
      },
      expectedStatus: 200,
      schema: PlanResponseSchema,
    });

    assert(plan.journeys.length >= 1, 'Oczekiwano co najmniej 1 połączenia.');
    const direct16 = plan.journeys.find((j) => j.transfers === 0 && getRideLines(j).includes('16'));
    assert(
      direct16,
      `Brak bezpośredniego połączenia linią 16. Otrzymane trasy: ${plan.journeys
        .map((j) => `${getRideLines(j).join('->')} (przesiadki=${j.transfers})`)
        .join(', ')}`,
    );
    assert(direct16.durationS > 0, 'Czas przejazdu połączenia linią 16 musi być > 0 s.');

    return `połączeń=${plan.journeys.length}, bezpośrednie linia 16 (${direct16.departAt.slice(11, 16)}→${direct16.arriveAt.slice(11, 16)}, ${Math.round(direct16.durationS / 60)} min)`;
  });

  // Krok 2: B, bez konta: Planuj Politechnika -> Port Lotniczy Ławica (przesiadka 13 -> 159)
  await runStep(2, 'Planuj: Politechnika → Port Lotniczy Ławica (przesiadka)', async () => {
    const plan = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/plan',
      body: {
        from: { type: 'stop', stopGroupId: politechnika.id },
        to: { type: 'stop', stopGroupId: lawica.id },
      },
      expectedStatus: 200,
      schema: PlanResponseSchema,
    });

    assert(plan.journeys.length >= 1, 'Oczekiwano co najmniej 1 połączenia.');
    const transfer13to159 = plan.journeys.find((j) => {
      const lines = getRideLines(j);
      return j.transfers >= 1 && lines.length === 2 && lines[0] === '13' && lines[1] === '159';
    });
    assert(
      transfer13to159,
      `Brak połączenia z przesiadką 13 → 159. Otrzymane trasy: ${plan.journeys
        .map((j) => getRideLines(j).join('->'))
        .join(', ')}`,
    );
    for (const leg of transfer13to159.legs) {
      if (leg.kind === 'ride') {
        assert(leg.stops.length >= 2, `Odcinek linii ${leg.line} ma za mało przystanków.`);
        assert(leg.path.length >= 2, `Odcinek linii ${leg.line} ma za mało punktów trasy.`);
      }
    }

    step2Plan = plan;
    return `połączeń=${plan.journeys.length}, znaleziono 13 → 159 (${transfer13to159.departAt.slice(11, 16)}→${transfer13to159.arriveAt.slice(11, 16)}); rysowanie trasy na mapie: tylko na telefonie`;
  });

  // Krok 2a: Planer zwraca opóźnione połączenie, w którym godzina przewidywana różni się od rozkładowej
  await runStep('2a', 'Planer: opóźnione połączenie (przewidywana ≠ rozkładowej)', async () => {
    const delayedPairs: Array<{ journey: Journey; leg: RideLeg }> = [];

    for (const journey of step2Plan.journeys) {
      const firstLeg = journey.legs[0]!;
      const lastLeg = journey.legs[journey.legs.length - 1]!;
      assert(
        journey.departAt === firstLeg.departAt && journey.arriveAt === lastLeg.arriveAt,
        `Połączenie ${journey.id}: graniczne godziny nie zgadzają się z pierwszym/ostatnim odcinkiem.`,
      );
      const expectedDurationS = Math.round(
        (Date.parse(journey.arriveAt) - Date.parse(journey.departAt)) / 1000,
      );
      assert(
        journey.durationS === expectedDurationS,
        `Połączenie ${journey.id}: durationS=${journey.durationS} ≠ ${expectedDurationS}.`,
      );

      for (const leg of getRideLegs(journey)) {
        if (isDelayedRideLeg(leg)) {
          const depDiffS = Math.round(
            (Date.parse(leg.departAt) - Date.parse(leg.scheduledDepartAt)) / 1000,
          );
          const arrDiffS = Math.round(
            (Date.parse(leg.arriveAt) - Date.parse(leg.scheduledArriveAt)) / 1000,
          );
          assert(
            depDiffS === leg.delayS || arrDiffS === leg.delayS,
            `Linia ${leg.line}: przesunięcie godzin (${depDiffS}s / ${arrDiffS}s) nie zgadza się z delayS=${leg.delayS}.`,
          );
          assert(
            Date.parse(leg.arriveAt) >= Date.parse(leg.departAt),
            `Linia ${leg.line}: arriveAt (${leg.arriveAt}) jest przed departAt (${leg.departAt}).`,
          );
          assert(
            leg.stops.some((stop) => stop.at !== stop.scheduledAt),
            `Linia ${leg.line}: żaden przystanek w stops nie ma at ≠ scheduledAt mimo opóźnienia.`,
          );
          delayedPairs.push({ journey, leg });
        }
      }
    }

    assert(
      delayedPairs.length > 0,
      'Brak opóźnionego połączenia z godziną przewidywaną różną od rozkładowej w wyniku /v1/plan.',
    );

    const sample = delayedPairs[0]!.leg;
    return `opóźnionych odcinków=${delayedPairs.length} (np. linia ${sample.line}: rozkład ${sample.scheduledDepartAt.slice(11, 19)} → przewidywany ${sample.departAt.slice(11, 19)}, delayS=${sample.delayS})`;
  });

  // Krok 2b: /v1/plan/refresh zwraca te same id i godziny spójne z /v1/plan
  await runStep('2b', 'Planer: /v1/plan/refresh spójny z /v1/plan', async () => {
    const journeysWithRides = step2Plan.journeys.filter((j) => getRideLegs(j).length > 0);
    assert(journeysWithRides.length >= 1, 'Brak połączeń z odcinkami przejazdu do odświeżenia.');

    const refreshBody = {
      journeys: journeysWithRides.map((j) => ({
        id: j.id,
        rides: getRideLegs(j).map((ride) => ride.ref),
      })),
    };

    const refreshed = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/plan/refresh',
      body: refreshBody,
      expectedStatus: 200,
      schema: PlanRefreshResponseSchema,
    });

    assert(
      refreshed.journeys.length === journeysWithRides.length,
      `/v1/plan/refresh zwrócił ${refreshed.journeys.length} połączeń zamiast ${journeysWithRides.length}.`,
    );

    let verifiedRides = 0;
    let delayedRefreshedRides = 0;

    for (let i = 0; i < journeysWithRides.length; i += 1) {
      const pj = journeysWithRides[i]!;
      const rj = refreshed.journeys[i]!;

      assert(
        rj.id === pj.id,
        `/v1/plan/refresh[${i}]: niezgodne id (otrzymano "${rj.id}", oczekiwano "${pj.id}").`,
      );
      assert(rj.found === true, `/v1/plan/refresh[${i}] (${rj.id}): oczekiwano found=true.`);
      assert(
        rj.missedTransferIndex === null,
        `/v1/plan/refresh[${i}] (${rj.id}): nieoczekiwane missedTransferIndex=${rj.missedTransferIndex}.`,
      );

      const planRides = getRideLegs(pj);
      assert(
        rj.rides.length === planRides.length,
        `/v1/plan/refresh[${i}] (${rj.id}): liczba rides (${rj.rides.length}) ≠ ${planRides.length}.`,
      );

      for (let k = 0; k < planRides.length; k += 1) {
        const pr = planRides[k]!;
        const rr = rj.rides[k];
        assert(rr !== null && rr !== undefined, `Brak danych ride[${k}] dla połączenia ${rj.id}.`);
        assert(rr.canceled === false, `Nieoczekiwanie canceled=true dla ${rj.id} ride[${k}].`);
        assert(
          rr.ref.tripId === pr.ref.tripId &&
            rr.ref.serviceDate === pr.ref.serviceDate &&
            rr.ref.fromStopSequence === pr.ref.fromStopSequence &&
            rr.ref.toStopSequence === pr.ref.toStopSequence,
          `Niezgodny ref w /v1/plan/refresh dla ${rj.id} ride[${k}].`,
        );
        assert(
          rr.departAt === pr.departAt &&
            rr.arriveAt === pr.arriveAt &&
            rr.scheduledDepartAt === pr.scheduledDepartAt &&
            rr.scheduledArriveAt === pr.scheduledArriveAt &&
            rr.delayS === pr.delayS &&
            rr.realtime === pr.realtime,
          `Rozbieżne godziny/opóźnienie w /v1/plan/refresh dla ${rj.id} ride[${k}] (linia ${pr.line}): ` +
            `plan=${pr.departAt}→${pr.arriveAt} (delayS=${pr.delayS}, rt=${pr.realtime}) vs ` +
            `refresh=${rr.departAt}→${rr.arriveAt} (delayS=${rr.delayS}, rt=${rr.realtime}).`,
        );
        assert(
          rr.stops.length === pr.stops.length,
          `Liczba przystanków w /v1/plan/refresh (${rr.stops.length}) ≠ /v1/plan (${pr.stops.length}) dla ${rj.id} ride[${k}].`,
        );
        for (let s = 0; s < pr.stops.length; s += 1) {
          const ps = pr.stops[s]!;
          const rs = rr.stops[s]!;
          assert(
            rs.name === ps.name && rs.at === ps.at && rs.scheduledAt === ps.scheduledAt,
            `Rozbieżność przystanku[${s}] w /v1/plan/refresh dla ${rj.id} ride[${k}].`,
          );
        }

        verifiedRides += 1;
        if (
          rr.realtime &&
          rr.delayS !== null &&
          rr.delayS !== 0 &&
          (rr.departAt !== rr.scheduledDepartAt || rr.arriveAt !== rr.scheduledArriveAt)
        ) {
          delayedRefreshedRides += 1;
        }
      }

      const expectedRefreshAlerts = mapPlanAlertsToRefreshAlerts(pj);
      assertAlertsEqual(rj.alerts, expectedRefreshAlerts, `/v1/plan/refresh[${i}] (${rj.id})`);
    }

    assert(
      delayedRefreshedRides > 0,
      'W odpowiedzi /v1/plan/refresh nie potwierdzono żadnego opóźnionego odcinka.',
    );

    return `odświeżono=${refreshed.journeys.length} połączeń (${verifiedRides} odcinków, opóźnionych=${delayedRefreshedRides}), id/godziny/alerty zgodne`;
  });

  // Krok 2c: Objazd potwierdzonej awarii (demo-inc-10, breakdown linii 5 na Głogowska/Hetmańska)
  await runStep(
    '2c',
    `Planer: objazd potwierdzonej awarii (${CONFIRMED_BREAKDOWN_INCIDENT_ID})`,
    async () => {
      const breakdown = await httpJson(baseUrl, {
        path: `/v1/incidents/${CONFIRMED_BREAKDOWN_INCIDENT_ID}`,
        expectedStatus: 200,
        schema: IncidentResponseSchema,
        rawCheck: (raw) =>
          assertNoAuthorInPublicIncident(
            raw,
            `GET /v1/incidents/${CONFIRMED_BREAKDOWN_INCIDENT_ID}`,
          ),
      });
      assert(
        breakdown.status === 'active' &&
          breakdown.category === 'breakdown' &&
          breakdown.confirms > breakdown.rejects &&
          breakdown.line !== null,
        `Zgłoszenie ${CONFIRMED_BREAKDOWN_INCIDENT_ID} nie jest aktywną potwierdzoną awarią z linią ` +
          `(status=${breakdown.status}, category=${breakdown.category}, confirms=${breakdown.confirms}, rejects=${breakdown.rejects}, line=${breakdown.line}).`,
      );

      const plan = await httpJson(baseUrl, {
        method: 'POST',
        path: '/v1/plan',
        body: {
          from: { type: 'stop', stopGroupId: gorczyn.id },
          to: { type: 'stop', stopGroupId: politechnika.id },
        },
        expectedStatus: 200,
        schema: PlanResponseSchema,
      });

      assert(
        plan.journeys.length >= 2,
        `Oczekiwano co najmniej 2 połączeń (objazd + dotknięte), otrzymano ${plan.journeys.length}.`,
      );

      const firstAffectedIdx = plan.journeys.findIndex(hasConfirmedLineAlert);
      assert(
        firstAffectedIdx !== -1,
        `Brak połączenia z potwierdzonym utrudnieniem na liście wyników Górczyn PKM → Politechnika.`,
      );
      assert(
        firstAffectedIdx > 0,
        `Dotknięte połączenie stoi jako pierwsze (indeks 0) — brak objazdu bez utrudnień przed dotkniętym.`,
      );

      for (let i = 0; i < plan.journeys.length; i += 1) {
        const disrupted = hasConfirmedLineAlert(plan.journeys[i]!);
        if (i < firstAffectedIdx) {
          assert(!disrupted, `Połączenie[${i}] przed objazdem ma potwierdzone utrudnienie.`);
        } else {
          assert(
            disrupted,
            `Czyste połączenie[${i}] stoi po dotkniętym połączeniu[${firstAffectedIdx}] — błędna kolejność objazdu.`,
          );
        }
      }

      const firstClean = plan.journeys[0]!;
      assert(
        !getRideLines(firstClean).includes(breakdown.line),
        `Pierwszy objazd (${getRideLines(firstClean).join('→')}) nadal używa dotkniętej linii ${breakdown.line}.`,
      );

      const affectedJourney = plan.journeys.find((j) =>
        j.alerts.some(
          (a) =>
            a.incidentId === CONFIRMED_BREAKDOWN_INCIDENT_ID &&
            a.category === 'breakdown' &&
            a.confirmed === true,
        ),
      );
      assert(
        affectedJourney,
        `Dotknięte połączenie z potwierdzoną awarią ${CONFIRMED_BREAKDOWN_INCIDENT_ID} zniknęło z listy wyników.`,
      );

      const breakdownAlert = affectedJourney.alerts.find(
        (a) => a.incidentId === CONFIRMED_BREAKDOWN_INCIDENT_ID,
      )!;
      assert(
        breakdownAlert.line === breakdown.line && breakdownAlert.stopName === breakdown.stopName,
        `Niezgodne dane alertu awarii: ${JSON.stringify(breakdownAlert)}.`,
      );
      const alertedLeg = affectedJourney.legs[breakdownAlert.legIndex];
      assert(
        alertedLeg && alertedLeg.kind === 'ride' && alertedLeg.line === breakdown.line,
        `Alert ${CONFIRMED_BREAKDOWN_INCIDENT_ID} wskazuje błędny legIndex=${breakdownAlert.legIndex}.`,
      );

      // Sprawdź także spójność alertu potwierdzonej awarii w /v1/plan/refresh
      const refreshAffected = await httpJson(baseUrl, {
        method: 'POST',
        path: '/v1/plan/refresh',
        body: {
          journeys: [
            {
              id: affectedJourney.id,
              rides: getRideLegs(affectedJourney).map((r) => r.ref),
            },
          ],
        },
        expectedStatus: 200,
        schema: PlanRefreshResponseSchema,
      });
      const refreshedItem = refreshAffected.journeys[0]!;
      assert(
        refreshedItem.id === affectedJourney.id && refreshedItem.found,
        `Odświeżenie dotkniętego połączenia ${affectedJourney.id} nie powiodło się.`,
      );
      assertAlertsEqual(
        refreshedItem.alerts,
        mapPlanAlertsToRefreshAlerts(affectedJourney),
        `/v1/plan/refresh (${affectedJourney.id})`,
      );

      return `objazd na 1. miejscu (${getRideLines(firstClean).join('→')}), czystych=${firstAffectedIdx}, dotknięta linia ${breakdown.line} na końcu z confirmed=true`;
    },
  );

  // Krok 2d: Zgłoszenie ticket_control na linii z wyniku nie zmienia kolejności ani godzin planera
  await runStep('2d', 'Planer: zgłoszenie ticket_control nie zmienia wyniku', async () => {
    const configBefore = await httpJson(baseUrl, {
      path: '/v1/config',
      expectedStatus: 200,
      schema: ConfigResponseSchema,
    });
    const fixedDepartAt = configBefore.serverTime;

    const planReqBody = {
      from: { type: 'stop' as const, stopGroupId: politechnika.id },
      to: { type: 'stop' as const, stopGroupId: sobieskiego.id },
      departAt: fixedDepartAt,
    };

    const planBefore = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/plan',
      body: planReqBody,
      expectedStatus: 200,
      schema: PlanResponseSchema,
    });
    assert(planBefore.journeys.length >= 1, 'Brak połączeń przed zgłoszeniem ticket_control.');

    const targetRide = getRideLegs(planBefore.journeys[0]!)[0];
    assert(targetRide, 'Pierwsze połączenie nie ma odcinka przejazdu.');
    const targetStop = await findStopByExactName(baseUrl, targetRide.from);

    // Używamy moderatora i Bartka, żeby nie zużyć limitu zgłoszeń Ani (krok 5 i 9)
    const modLogin = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/auth/login',
      body: { email: 'moderator@kanaralert.test', password: seedPassword },
      expectedStatus: 200,
      schema: LoginResponseSchema,
    });
    const bartekLogin = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/auth/login',
      body: { email: 'bartek@kanaralert.test', password: seedPassword },
      expectedStatus: 200,
      schema: LoginResponseSchema,
    });

    const created = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/incidents',
      token: modLogin.token,
      body: {
        category: 'ticket_control',
        stopGroupId: targetStop.id,
        line: targetRide.line,
      },
      expectedStatus: 201,
      schema: CreateIncidentResponseSchema,
      rawCheck: (raw) => assertNoAuthorInPublicIncident(raw, 'POST /v1/incidents (2d)'),
    });

    try {
      const confirmed = await httpJson(baseUrl, {
        method: 'POST',
        path: `/v1/incidents/${created.id}/votes`,
        token: bartekLogin.token,
        body: { value: 'confirm' },
        expectedStatus: 200,
        schema: VoteIncidentResponseSchema,
      });
      assert(
        confirmed.confirms === 1 && confirmed.status === 'active',
        `Nie udało się potwierdzić zgłoszenia ticket_control (${created.id}).`,
      );

      const planAfter = await httpJson(baseUrl, {
        method: 'POST',
        path: '/v1/plan',
        body: planReqBody,
        expectedStatus: 200,
        schema: PlanResponseSchema,
      });

      assert(
        planAfter.journeys.length === planBefore.journeys.length,
        `ticket_control zmieniło liczbę połączeń: ${planBefore.journeys.length} → ${planAfter.journeys.length}.`,
      );

      for (let i = 0; i < planBefore.journeys.length; i += 1) {
        const beforeJ = planBefore.journeys[i]!;
        const afterJ = planAfter.journeys[i]!;

        assert(
          afterJ.id === beforeJ.id,
          `ticket_control zmieniło kolejność połączeń na pozycji ${i}: ${beforeJ.id} → ${afterJ.id}.`,
        );
        assert(
          afterJ.departAt === beforeJ.departAt &&
            afterJ.arriveAt === beforeJ.arriveAt &&
            afterJ.durationS === beforeJ.durationS &&
            afterJ.transfers === beforeJ.transfers,
          `ticket_control zmieniło godziny połączenia ${beforeJ.id}: ` +
            `${beforeJ.departAt}→${beforeJ.arriveAt} vs ${afterJ.departAt}→${afterJ.arriveAt}.`,
        );
        assertAlertsEqual(afterJ.alerts, beforeJ.alerts, `ticket_control na ${beforeJ.id}`);

        const beforeRides = getRideLegs(beforeJ);
        const afterRides = getRideLegs(afterJ);
        assert(
          afterRides.length === beforeRides.length,
          `ticket_control zmieniło liczbę odcinków połączenia ${beforeJ.id}.`,
        );
        for (let k = 0; k < beforeRides.length; k += 1) {
          const br = beforeRides[k]!;
          const ar = afterRides[k]!;
          assert(
            ar.line === br.line &&
              ar.departAt === br.departAt &&
              ar.arriveAt === br.arriveAt &&
              ar.scheduledDepartAt === br.scheduledDepartAt &&
              ar.scheduledArriveAt === br.scheduledArriveAt &&
              ar.delayS === br.delayS &&
              ar.realtime === br.realtime,
            `ticket_control zmieniło odcinek[${k}] linii ${br.line} w połączeniu ${beforeJ.id}.`,
          );
        }
      }
    } finally {
      // Wycofaj tymczasowe zgłoszenie, żeby nie zaśmiecało dalszych kroków 5–10
      await httpNoContent(baseUrl, 'DELETE', `/v1/incidents/${created.id}`, modLogin.token);
    }

    return `potwierdzone ticket_control (linia ${targetRide.line} @ ${targetStop.name}) nie zmieniło żadnego z ${planBefore.journeys.length} połączeń`;
  });

  // Krok 3: czysto wizualny na telefonie
  const step3Outcome: StepOutcome = {
    step: 3,
    title: '„Rozpocznij podróż” → przypomnienie o bilecie',
    status: 'TYLKO NA TELEFONIE',
    detail: 'krok wyłącznie w aplikacji mobilnej (UI), niezaliczony testem HTTP',
    durationMs: 0,
  };
  outcomes.push(step3Outcome);
  console.log(formatStepLine(step3Outcome));

  // Krok 4: B, bez konta: Odjazdy z Rondo Kaponiera (część z opóźnieniem)
  await runStep(4, 'Odjazdy z „Rondo Kaponiera” (bez konta)', async () => {
    const dep = await httpJson(baseUrl, {
      path: `/v1/stops/${encodeURIComponent(kaponiera.id)}/departures?limit=20`,
      expectedStatus: 200,
      schema: StopDeparturesResponseSchema,
    });

    assert(dep.departures.length > 0, 'Tablica odjazdów dla Rondo Kaponiera jest pusta.');
    const delayed = dep.departures.filter((d) => d.realtime && d.delayS !== null && d.delayS > 0);
    assert(
      delayed.length > 0,
      'Oczekiwano co najmniej jednego odjazdu z opóźnieniem (RT_MODE=simulated).',
    );

    return `odjazdów=${dep.departures.length}, z opóźnieniem=${delayed.length}`;
  });

  // Dane współdzielone między krokami 5–10
  let aniaToken = '';
  let aniaUserId = '';
  let step5IncidentId = '';
  let suggestedStopId = '';
  let suggestedLine: string | null = null;
  let bobToken = '';

  // Krok 5: A (ania@kanaralert.test): podpowiedź lokalizacji + zgłoszenie kontroli biletów
  await runStep(5, 'A (Ania): podpowiedź i zgłoszenie „Kontrola biletów”', async () => {
    const login = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/auth/login',
      body: { email: 'ania@kanaralert.test', password: seedPassword },
      expectedStatus: 200,
      schema: LoginResponseSchema,
    });
    aniaToken = login.token;
    aniaUserId = login.user.id;

    const suggestions = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/report-suggestions',
      body: config.demoLocation,
      expectedStatus: 200,
      schema: ReportSuggestionsResponseSchema,
    });
    assert(suggestions.stop !== null, 'Podpowiedź przystanku dla demoLocation zwróciła null.');
    assert(suggestions.suggestedLine !== null, 'Podpowiedź linii dla demoLocation zwróciła null.');
    suggestedStopId = suggestions.stop.id;
    suggestedLine = suggestions.suggestedLine;

    const created = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/incidents',
      token: aniaToken,
      body: {
        category: 'ticket_control',
        stopGroupId: suggestedStopId,
        line: suggestedLine,
      },
      expectedStatus: 201,
      schema: CreateIncidentResponseSchema,
      rawCheck: (raw) => assertNoAuthorInPublicIncident(raw, 'POST /v1/incidents'),
    });

    assert(created.status === 'active', `Oczekiwano status=active, otrzymano ${created.status}.`);
    assert(created.isMine === true, 'Oczekiwano isMine=true dla autorki.');
    step5IncidentId = created.id;

    return `id=${created.id}, przystanek=${created.stopName}, linia=${created.line}; 2 dotknięcia i przypomnienie o bilecie: tylko na telefonie`;
  });

  // Krok 6: B (bez konta) widzi nowe zgłoszenie na liście publicznej bez autora
  await runStep(6, 'B (bez konta): nowe zgłoszenie widoczne w API', async () => {
    const list = await httpJson(baseUrl, {
      path: '/v1/incidents',
      expectedStatus: 200,
      schema: IncidentsResponseSchema,
      rawCheck: (raw) => {
        const obj = raw as { incidents?: unknown[] };
        assert(Array.isArray(obj.incidents), 'Brak tablicy incidents.');
        for (const item of obj.incidents) {
          assertNoAuthorInPublicIncident(item, 'GET /v1/incidents');
        }
      },
    });

    const found = list.incidents.find((inc) => inc.id === step5IncidentId);
    assert(
      found,
      `Zgłoszenie z kroku 5 (${step5IncidentId}) nie jest widoczne w GET /v1/incidents.`,
    );
    assert(found.isMine === false, 'Dla gościa pole isMine musi być false.');
    assert(found.myVote === null, 'Dla gościa pole myVote musi być null.');

    return `widoczne od razu w API (${list.incidents.length} aktywnych, brak autora); limit <= 10 s zapewnia polling co 5 s (nie zmierzono na telefonie; mapa: tylko na telefonie)`;
  });

  // Krok 7: B próbuje potwierdzić bez konta (401) -> rejestruje się -> potwierdza demo-inc-05 i wydłuża expiresAt
  await runStep(
    7,
    `B: 401 bez konta → rejestracja → potwierdzenie ${STEP7_EXTEND_INCIDENT_ID}`,
    async () => {
      const unauthErr = await httpJson(baseUrl, {
        method: 'POST',
        path: `/v1/incidents/${STEP7_EXTEND_INCIDENT_ID}/votes`,
        body: { value: 'confirm' },
        expectedStatus: 401,
        schema: ApiErrorResponseSchema,
      });
      assert(
        unauthErr.error.code === 'UNAUTHENTICATED',
        `Oczekiwano UNAUTHENTICATED, otrzymano ${unauthErr.error.code}.`,
      );

      const before = await httpJson(baseUrl, {
        path: `/v1/incidents/${STEP7_EXTEND_INCIDENT_ID}`,
        expectedStatus: 200,
        schema: IncidentResponseSchema,
        rawCheck: (raw) =>
          assertNoAuthorInPublicIncident(raw, `GET /v1/incidents/${STEP7_EXTEND_INCIDENT_ID}`),
      });

      const registered = await httpJson(baseUrl, {
        method: 'POST',
        path: '/v1/auth/register',
        body: {
          email: 'smoke-b@kanaralert.test',
          password: seedPassword,
          acceptTerms: true,
          termsVersion: config.termsVersion,
        },
        expectedStatus: 201,
        schema: RegisterResponseSchema,
      });
      bobToken = registered.token;

      const after = await httpJson(baseUrl, {
        method: 'POST',
        path: `/v1/incidents/${STEP7_EXTEND_INCIDENT_ID}/votes`,
        token: bobToken,
        body: { value: 'confirm' },
        expectedStatus: 200,
        schema: VoteIncidentResponseSchema,
        rawCheck: (raw) => assertNoAuthorInPublicIncident(raw, 'POST /v1/incidents/:id/votes'),
      });

      assert(
        after.confirms === before.confirms + 1,
        `Oczekiwano confirms=${before.confirms + 1}, otrzymano ${after.confirms}.`,
      );
      assert(after.myVote === 'confirm', `Oczekiwano myVote=confirm, otrzymano ${after.myVote}.`);
      const beforeExpMs = Date.parse(before.expiresAt);
      const afterExpMs = Date.parse(after.expiresAt);
      assert(
        afterExpMs > beforeExpMs,
        `Czas wygaśnięcia ${STEP7_EXTEND_INCIDENT_ID} nie wydłużył się (${before.expiresAt} → ${after.expiresAt}).`,
      );

      const extendedS = Math.round((afterExpMs - beforeExpMs) / 1000);
      return `confirms ${before.confirms}→${after.confirms}, expiresAt wydłużony o +${extendedS} s`;
    },
  );

  // Krok 8: B odrzuca demo-inc-03 (z 2 odrzuceniami) -> status rejected i znika z listy aktywnych
  await runStep(8, `B: odrzucenie ${STEP8_INCIDENT_ID} → znika z aktywnych`, async () => {
    const before = await httpJson(baseUrl, {
      path: `/v1/incidents/${STEP8_INCIDENT_ID}`,
      token: bobToken,
      expectedStatus: 200,
      schema: IncidentResponseSchema,
    });
    assert(
      before.rejects === 2 && before.confirms === 0 && before.status === 'active',
      `Nieoczekiwany stan początkowy ${STEP8_INCIDENT_ID}: status=${before.status}, confirms=${before.confirms}, rejects=${before.rejects}.`,
    );

    const after = await httpJson(baseUrl, {
      method: 'POST',
      path: `/v1/incidents/${STEP8_INCIDENT_ID}/votes`,
      token: bobToken,
      body: { value: 'reject' },
      expectedStatus: 200,
      schema: VoteIncidentResponseSchema,
    });
    assert(after.status === 'rejected', `Oczekiwano status=rejected, otrzymano ${after.status}.`);
    assert(after.rejects === 3, `Oczekiwano rejects=3, otrzymano ${after.rejects}.`);

    const list = await httpJson(baseUrl, {
      path: '/v1/incidents',
      token: bobToken,
      expectedStatus: 200,
      schema: IncidentsResponseSchema,
    });
    assert(
      !list.incidents.some((inc) => inc.id === STEP8_INCIDENT_ID),
      `${STEP8_INCIDENT_ID} nadal figuruje w GET /v1/incidents po odrzuceniu.`,
    );

    return `rejects 2→3, status=rejected, nieobecne w GET /v1/incidents`;
  });

  // Krok 9: A tworzy 4 kolejne zgłoszenia (razem 5 z krokiem 5), a 6. daje 429 REPORT_LIMIT z retryAt w przyszłości
  await runStep(9, 'A: limit 5 zgłoszeń / 60 min → 6. daje 429 REPORT_LIMIT', async () => {
    const extraCategories: CategoryId[] = [
      'crowding',
      'delay_detour',
      'vehicle_fault',
      'breakdown',
    ];
    for (const category of extraCategories) {
      await httpJson(baseUrl, {
        method: 'POST',
        path: '/v1/incidents',
        token: aniaToken,
        body: {
          category,
          stopGroupId: suggestedStopId,
          line: suggestedLine,
        },
        expectedStatus: 201,
        schema: CreateIncidentResponseSchema,
      });
    }

    const limitErr = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/incidents',
      token: aniaToken,
      body: {
        category: 'danger',
        stopGroupId: suggestedStopId,
        line: suggestedLine,
      },
      expectedStatus: 429,
      schema: ApiErrorResponseSchema,
    });

    assert(
      limitErr.error.code === 'REPORT_LIMIT',
      `Oczekiwano code=REPORT_LIMIT, otrzymano ${limitErr.error.code}.`,
    );
    const serverConfigNow = await httpJson(baseUrl, {
      path: '/v1/config',
      expectedStatus: 200,
      schema: ConfigResponseSchema,
    });
    const retryAtMs = Date.parse(limitErr.error.retryAt);
    const serverNowMs = Date.parse(serverConfigNow.serverTime);
    assert(
      retryAtMs > serverNowMs,
      `retryAt (${limitErr.error.retryAt}) nie jest w przyszłości względem zegara serwera (${serverConfigNow.serverTime}).`,
    );

    return `4 kolejne zgłoszenia 201 (razem 5), 6. → 429 REPORT_LIMIT, retryAt=${limitErr.error.retryAt} (> serverTime)`;
  });

  // Krok 10: Moderator usuwa zgłoszenie A z kroku 5 i blokuje konto A
  await runStep(10, 'Moderator: usuwa zgłoszenie A i blokuje konto A', async () => {
    const modLogin = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/auth/login',
      body: { email: 'moderator@kanaralert.test', password: seedPassword },
      expectedStatus: 200,
      schema: LoginResponseSchema,
    });
    assert(
      modLogin.user.role === 'admin',
      `Oczekiwano roli admin, otrzymano ${modLogin.user.role}.`,
    );

    const adminList = await httpJson(baseUrl, {
      path: '/v1/admin/incidents?status=active',
      token: modLogin.token,
      expectedStatus: 200,
      schema: AdminIncidentsResponseSchema,
    });
    const target = adminList.incidents.find((inc) => inc.id === step5IncidentId);
    assert(target, `Moderator nie widzi zgłoszenia ${step5IncidentId} na liście active.`);
    assert(
      target.author.id === aniaUserId && target.author.email === 'ania@kanaralert.test',
      `Nieprawidłowy autor w widoku moderatora: ${target.author.email}.`,
    );

    await httpNoContent(
      baseUrl,
      'DELETE',
      `/v1/admin/incidents/${step5IncidentId}`,
      modLogin.token,
    );

    const blockedRes = await httpJson(baseUrl, {
      method: 'POST',
      path: `/v1/admin/users/${aniaUserId}/block`,
      token: modLogin.token,
      expectedStatus: 200,
      schema: AdminUserActionResponseSchema,
    });
    assert(blockedRes.user.blocked === true, 'Konto Ani nie zostało oznaczone jako blocked=true.');

    const listForB = await httpJson(baseUrl, {
      path: '/v1/incidents',
      token: bobToken,
      expectedStatus: 200,
      schema: IncidentsResponseSchema,
    });
    assert(
      !listForB.incidents.some((inc) => inc.id === step5IncidentId),
      `Usunięte zgłoszenie ${step5IncidentId} nadal jest widoczne dla B.`,
    );

    const blockedErr = await httpJson(baseUrl, {
      method: 'POST',
      path: '/v1/incidents',
      token: aniaToken,
      body: {
        category: 'ticket_control',
        stopGroupId: suggestedStopId,
        line: suggestedLine,
      },
      expectedStatus: 403,
      schema: ApiErrorResponseSchema,
    });
    assert(
      blockedErr.error.code === 'BLOCKED',
      `Oczekiwano code=BLOCKED dla zablokowanego konta, otrzymano ${blockedErr.error.code}.`,
    );

    return `usunięto ${step5IncidentId} (znika u B w API od razu; limit <= 10 s zapewnia polling co 5 s — nie zmierzono na telefonie), A dostaje 403 BLOCKED`;
  });

  return outcomes;
}

async function main(): Promise<void> {
  const totalStart = performance.now();
  console.log('=== KanarAlert Smoke Test (sekcja 7 backlogu) ===');
  console.log('Uruchamianie świeżego serwera demo w katalogu tymczasowym...');

  const server = await startIsolatedDemoServer('smoke');
  try {
    console.log(
      `Serwer gotowy: ${server.baseUrl} (PID ${server.pid}, baza tymczasowa: ${server.dbPath})`,
    );

    const outcomes = await runSmokeSuite(server.baseUrl, server.seedPassword);
    const totalMs = Math.round(performance.now() - totalStart);
    const passed = outcomes.filter((o) => o.status === 'PASS').length;
    const phoneOnly = outcomes.filter((o) => o.status === 'TYLKO NA TELEFONIE').length;
    console.log('');
    console.log(
      `WYNIK SMOKE: OK — ${passed} kroków HTTP zaliczonych, ${phoneOnly} krok(i) „TYLKO NA TELEFONIE” (całość ${totalMs} ms).`,
    );
  } finally {
    await server.stop();
  }
}

const currentFile = fileURLToPath(import.meta.url);
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedFile === currentFile) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\nWYNIK SMOKE: BŁĄD — ${message}`);
    process.exitCode = 1;
  });
}
