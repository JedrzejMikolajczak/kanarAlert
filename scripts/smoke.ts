import {
  AdminIncidentsResponseSchema,
  AdminUserActionResponseSchema,
  ApiErrorResponseSchema,
  ConfigResponseSchema,
  CreateIncidentResponseSchema,
  IncidentResponseSchema,
  IncidentsResponseSchema,
  LoginResponseSchema,
  PlanResponseSchema,
  RegisterResponseSchema,
  ReportSuggestionsResponseSchema,
  StopDeparturesResponseSchema,
  StopsResponseSchema,
  VoteIncidentResponseSchema,
  type CategoryId,
  type Journey,
  type StopGroup,
} from '@kanaralert/shared';
import type { z } from 'zod';
import { STEP7_EXTEND_INCIDENT_ID, STEP8_INCIDENT_ID } from '../apps/api/src/db/seed';
import { startIsolatedDemoServer } from './smokeServer';

type StepStatus = 'PASS' | 'FAIL' | 'TYLKO NA TELEFONIE';

interface StepOutcome {
  step: number;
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

function getRideLines(journey: Journey): string[] {
  return journey.legs.filter((leg) => leg.kind === 'ride').map((leg) => leg.line);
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

async function main(): Promise<void> {
  const totalStart = performance.now();
  console.log('=== KanarAlert Smoke Test (sekcja 7 backlogu) ===');
  console.log('Uruchamianie świeżego serwera demo w katalogu tymczasowym...');

  const server = await startIsolatedDemoServer('smoke');
  const outcomes: StepOutcome[] = [];

  const runStep = async (step: number, title: string, fn: () => Promise<string>): Promise<void> => {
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

  try {
    console.log(
      `Serwer gotowy: ${server.baseUrl} (PID ${server.pid}, baza tymczasowa: ${server.dbPath})`,
    );

    const config = await httpJson(server.baseUrl, {
      path: '/v1/config',
      expectedStatus: 200,
      schema: ConfigResponseSchema,
    });
    assert(config.demoMode === true, 'Oczekiwano demoMode=true w /v1/config.');
    assert(config.demoLocation !== null, 'Oczekiwano demoLocation != null w /v1/config.');

    const politechnika = await findStopByExactName(server.baseUrl, 'Politechnika');
    const sobieskiego = await findStopByExactName(server.baseUrl, 'Os. Sobieskiego');
    const lawica = await findStopByExactName(server.baseUrl, 'Port Lotniczy Ławica');
    const kaponiera = await findStopByExactName(server.baseUrl, 'Rondo Kaponiera');

    // Krok 1: B, bez konta: Planuj Politechnika -> Os. Sobieskiego (w tym bezpośrednie linią 16)
    await runStep(1, 'Planuj: Politechnika → Os. Sobieskiego (bez konta)', async () => {
      const plan = await httpJson(server.baseUrl, {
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
      const direct16 = plan.journeys.find(
        (j) => j.transfers === 0 && getRideLines(j).includes('16'),
      );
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
      const plan = await httpJson(server.baseUrl, {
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

      return `połączeń=${plan.journeys.length}, znaleziono 13 → 159 (${transfer13to159.departAt.slice(11, 16)}→${transfer13to159.arriveAt.slice(11, 16)}); rysowanie trasy na mapie: tylko na telefonie`;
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
      const dep = await httpJson(server.baseUrl, {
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
      const login = await httpJson(server.baseUrl, {
        method: 'POST',
        path: '/v1/auth/login',
        body: { email: 'ania@kanaralert.test', password: server.seedPassword },
        expectedStatus: 200,
        schema: LoginResponseSchema,
      });
      aniaToken = login.token;
      aniaUserId = login.user.id;

      const suggestions = await httpJson(server.baseUrl, {
        method: 'POST',
        path: '/v1/report-suggestions',
        body: config.demoLocation,
        expectedStatus: 200,
        schema: ReportSuggestionsResponseSchema,
      });
      assert(suggestions.stop !== null, 'Podpowiedź przystanku dla demoLocation zwróciła null.');
      assert(
        suggestions.suggestedLine !== null,
        'Podpowiedź linii dla demoLocation zwróciła null.',
      );
      suggestedStopId = suggestions.stop.id;
      suggestedLine = suggestions.suggestedLine;

      const created = await httpJson(server.baseUrl, {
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
      const list = await httpJson(server.baseUrl, {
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
        const unauthErr = await httpJson(server.baseUrl, {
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

        const before = await httpJson(server.baseUrl, {
          path: `/v1/incidents/${STEP7_EXTEND_INCIDENT_ID}`,
          expectedStatus: 200,
          schema: IncidentResponseSchema,
          rawCheck: (raw) =>
            assertNoAuthorInPublicIncident(raw, `GET /v1/incidents/${STEP7_EXTEND_INCIDENT_ID}`),
        });

        const registered = await httpJson(server.baseUrl, {
          method: 'POST',
          path: '/v1/auth/register',
          body: {
            email: 'smoke-b@kanaralert.test',
            password: server.seedPassword,
            acceptTerms: true,
            termsVersion: config.termsVersion,
          },
          expectedStatus: 201,
          schema: RegisterResponseSchema,
        });
        bobToken = registered.token;

        const after = await httpJson(server.baseUrl, {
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
      const before = await httpJson(server.baseUrl, {
        path: `/v1/incidents/${STEP8_INCIDENT_ID}`,
        token: bobToken,
        expectedStatus: 200,
        schema: IncidentResponseSchema,
      });
      assert(
        before.rejects === 2 && before.confirms === 0 && before.status === 'active',
        `Nieoczekiwany stan początkowy ${STEP8_INCIDENT_ID}: status=${before.status}, confirms=${before.confirms}, rejects=${before.rejects}.`,
      );

      const after = await httpJson(server.baseUrl, {
        method: 'POST',
        path: `/v1/incidents/${STEP8_INCIDENT_ID}/votes`,
        token: bobToken,
        body: { value: 'reject' },
        expectedStatus: 200,
        schema: VoteIncidentResponseSchema,
      });
      assert(after.status === 'rejected', `Oczekiwano status=rejected, otrzymano ${after.status}.`);
      assert(after.rejects === 3, `Oczekiwano rejects=3, otrzymano ${after.rejects}.`);

      const list = await httpJson(server.baseUrl, {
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
        await httpJson(server.baseUrl, {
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

      const limitErr = await httpJson(server.baseUrl, {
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
      const serverConfigNow = await httpJson(server.baseUrl, {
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
      const modLogin = await httpJson(server.baseUrl, {
        method: 'POST',
        path: '/v1/auth/login',
        body: { email: 'moderator@kanaralert.test', password: server.seedPassword },
        expectedStatus: 200,
        schema: LoginResponseSchema,
      });
      assert(
        modLogin.user.role === 'admin',
        `Oczekiwano roli admin, otrzymano ${modLogin.user.role}.`,
      );

      const adminList = await httpJson(server.baseUrl, {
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
        server.baseUrl,
        'DELETE',
        `/v1/admin/incidents/${step5IncidentId}`,
        modLogin.token,
      );

      const blockedRes = await httpJson(server.baseUrl, {
        method: 'POST',
        path: `/v1/admin/users/${aniaUserId}/block`,
        token: modLogin.token,
        expectedStatus: 200,
        schema: AdminUserActionResponseSchema,
      });
      assert(
        blockedRes.user.blocked === true,
        'Konto Ani nie zostało oznaczone jako blocked=true.',
      );

      const listForB = await httpJson(server.baseUrl, {
        path: '/v1/incidents',
        token: bobToken,
        expectedStatus: 200,
        schema: IncidentsResponseSchema,
      });
      assert(
        !listForB.incidents.some((inc) => inc.id === step5IncidentId),
        `Usunięte zgłoszenie ${step5IncidentId} nadal jest widoczne dla B.`,
      );

      const blockedErr = await httpJson(server.baseUrl, {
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

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\nWYNIK SMOKE: BŁĄD — ${message}`);
  process.exitCode = 1;
});
