# KanarAlert – backlog demo dla agentów

> **To jest jedyne źródło prawdy o projekcie.** Przeczytaj sekcje 0–7 w całości, zanim zaczniesz jakiekolwiek zadanie. Sekcja 8 to lista zadań, sekcja 9 to tablica statusów, sekcja 11 to dziennik, przez który agenci przekazują sobie kontekst.
>
> Oznaczenia pochodzenia informacji:
> **[KARTA]** – z karty projektu zespołu (arkusz Excel), nie zmieniaj bez zgody człowieka.
> **[DECYZJA]** – ustalone na potrzeby demo w tym pliku, człowiek może to zmienić.
> **[SPRAWDŹ]** – informacja z zewnątrz, niepotwierdzona na realnych plikach; zweryfikuj, zanim na niej coś oprzesz.

---

## 0. Jak pracować z tym plikiem

### Start każdej sesji
1. Przeczytaj sekcje 0–7.
2. Przeczytaj sekcję 9 (statusy) i ostatnie wpisy sekcji 11 (dziennik).
3. Weź pierwsze zadanie o statusie `TODO`, którego wszystkie zależności mają status `DONE`.
4. Zmień jego status na `WIP` i wpisz siebie w kolumnie „Kto”. Dopiero potem pisz kod.

### W trakcie
- Rób **jedno zadanie naraz**. Zmieniaj tylko pliki z pola „Pliki” zadania. Jeśli musisz ruszyć cudzy plik, zapisz to w dzienniku.
- Równolegle pracuje **najwyżej 3 agentów Gemini** [DECYZJA], każdy nad jednym zadaniem. Kolejny startuje, gdy zależności jego zadania mają status `DONE`, a pola „Pliki” nie pokrywają się z zadaniami w toku.
- Kontrakty (sekcja 5) są wspólne dla backendu, aplikacji i panelu. Zmiana kontraktu = zmiana w `packages/shared` + w sekcji 5 + wpis w dzienniku, wszystko w tym samym commicie.
- Nie dodawaj funkcji spoza zadania. Pomysły wpisuj do sekcji 10.
- Brakuje informacji? Najpierw szukaj w tym pliku. Jeśli jej nie ma i decyzję łatwo odwrócić, wybierz prostszy wariant i zapisz go w dzienniku. Jeśli trudno ją odwrócić albo zmienia zakres, ustaw `BLOCKED` i zadaj człowiekowi pytanie.

### Koniec zadania
Status `DONE` wolno ustawić tylko wtedy, gdy:
- [ ] każdy punkt „Gotowe, gdy” został **faktycznie sprawdzony** (uruchomiony, nie „powinno działać”),
- [ ] `npm run check` przechodzi (typecheck + lint + testy),
- [ ] w dzienniku jest wpis: co powstało, co odbiega od planu, co musi wiedzieć następny agent.

Jeśli coś nie działa, napisz to wprost i zostaw `WIP` albo `BLOCKED`. Nie usuwaj ani nie wyłączaj testów, żeby przeszły.

### Commity
Jeden commit na zadanie: `T07: silnik RAPTOR`. Przy pracy równoległej: osobna gałąź `t07-raptor` na zadanie, a w tym pliku edytuj tylko swój wiersz w sekcji 9 i dopisuj na końcu sekcji 11.

---

## 1. Cel

### Produkt [KARTA]
KanarAlert to aplikacja mobilna dla pasażerów komunikacji miejskiej w Poznaniu. Łączy dwie rzeczy:
1. **planer podróży** A→B na rozkładach ZTM Poznań (GTFS),
2. **zgłoszenia od pasażerów w czasie rzeczywistym** (kontrole biletów, awarie, opóźnienia, objazdy) na wzór Yanosika dla kierowców.

**Problem:** planery takie jak Jakdojade opierają się na danych przewoźnika. Informacje o awariach, objazdach, tłoku i kontrolach krążą chaotycznie po grupach na Facebooku i Telegramie, bez mapy, filtrowania po liniach i weryfikacji.

**Odbiorcy:** studenci i osoby codziennie dojeżdżające, turyści, seniorzy i osoby z niepełnosprawnościami.

### Cel demo [DECYZJA]
Działające demo, które w ok. 5 minut pokazuje na telefonie całą pętlę:

> znajduję połączenie → zgłaszam incydent dwoma dotknięciami → druga osoba widzi go na mapie i potwierdza → moderator usuwa fałszywe zgłoszenie

**Demo jest gotowe, gdy scenariusz z sekcji 7 przechodzi dwa razy z rzędu, bez restartu i bez ręcznych poprawek w bazie.** Każda decyzja ma służyć temu scenariuszowi. Demo to nie wydanie do sklepów i nie pilotaż.

### Kontekst harmonogramu [KARTA]
Scrum, sprinty dwutygodniowe. Projekt trwa od 2.11.2026 do 2.04.2027.

| Kamień | Termin | Zakres |
|---|---|---|
| M4 | 27.12.2026 | makiety, architektura, regulamin (w trakcie, **mogą jeszcze nie istnieć**) |
| M5 | 24.01.2027 | planer A→B na GTFS |
| M6 | 21.02.2027 | zgłoszenia, mapa, konta |
| M7 | 7.03.2027 | MVP kompletne |
| M8 | 21.03.2027 | testy, zamknięta beta |
| M9 | 2.04.2027 | sklepy, start pilotażu |

Zespół: Jędrzej Mikołajczak (PM, backend), Franciszek Dolata (mobile), Juliusz Konczalski (algorytmy), Zofia Włodarska (UX/UI), Mikołaj Glaza (QA), Wiktor Romanowski (bezpieczeństwo). Gdy pojawią się makiety Zofii, mają pierwszeństwo przed sekcją 6.

---

## 2. Zakres demo

### Mapowanie user stories [KARTA] na demo
Numery US są takie jak w arkuszu „Product backlog”.

| US | Treść (skrót) | MoSCoW | MVP | W demo | Zadania |
|---|---|---|---|---|---|
| 17 | Wyszukanie połączenia A→B | Must | Tak | **Tak**, z opóźnieniami na żywo | T03, T05–T08, T15, T32, T34 |
| 6 | Zgłoszenie w maks. 2 kliknięciach | Must | Tak | **Tak** | T10, T19 |
| 7 | Zgłoszenia na mapie z filtrami | Must | Tak | **Tak** | T10, T18 |
| 9 | Potwierdzanie/odrzucanie, wygasanie | Must | Tak | **Tak** | T11, T18 |
| 14 | Panel moderatora | Must | Tak | **Tak** | T12, T21 |
| 15 | Konto (e-mail / Google / Apple) | Must | Tak | **Częściowo:** tylko e-mail + hasło | T09, T17 |
| 16 | Wyszukiwarka i podgląd bez logowania | Should | Tak | **Tak** | T08, T14, T15, T18 |
| 13 | Przypomnienie o zakupie biletu | Should | Tak | **Tak** | T20 |
| 10 | Reputacja i limity | Should | Częściowo | **Częściowo:** tylko limit zgłoszeń | T11 |
| 18 | Odjazdy na żywo | Should | Częściowo | **Częściowo:** rozkład + opóźnienia, jeśli są dane | T06, T13, T16 |
| 2, 3, 4 | Makiety, architektura, regulamin | Must | – | Zastępstwo: sekcje 4 i 6, robocze teksty | T14, T17 |
| 19 | Testy, w tym obciążeniowe | Must | – | **Częściowo:** test dymny i lekki test obciążenia | T23 |
| 11 | Trasa omijająca incydent | Should | Nie | **Częściowo** [DECYZJA człowieka, 2026-12-29]: tylko awarie i objazdy, nigdy kontrole | T33, T34 |
| 5 | Ulubione | Could | Nie | Nie | – |
| 8 | Powiadomienia push | Should | Nie | **Częściowo** [DECYZJA człowieka, 2027-01-01]: tylko lokalne przypomnienia o wyjściu, bez push | T38, T39 |
| 12, 23 | Zakup biletu | Could / Won't | Nie | Nie | – |
| 22 | Statystyki dla miasta | Won't | Nie | Nie | – |
| 1 | Specyfikacja, analiza konkurencji | Must | – | Zrobione przez zespół | – |
| 20, 21 | Sklepy, pilotaż | Must / Should | – | Nie, to Etap III | – |

### Nie buduj
- zakupu ani sprzedaży biletów, płatności, żadnej integracji z PEKA,
- powiadomień push (lokalne przypomnienia z T38 to nie push), ulubionych, reputacji użytkowników,
- logowania Google/Apple, resetu hasła, weryfikacji e-maila,
- wersji webowej dla pasażera (panel moderatora jest webowy, bo to narzędzie wewnętrzne),
- pociągów, rowerów, hulajnóg, innych miast,
- komentarzy, zdjęć i opisów tekstowych w zgłoszeniach,
- Dockera, Kubernetesa, Redisa, kolejek, mikroserwisów, CI/CD, wdrożenia do chmury.

### Rozbieżności w dokumentach zespołu i co z nimi robimy
- Karta projektu wymienia w zakresie zakup biletów, push, reputację i trasy alternatywne, a arkusz „MVP” je wyklucza lub ogranicza. **Dla demo wiąże arkusz „MVP”.**
- US 15 wymaga logowania Google/Apple. Demo go nie spełnia w całości, świadomie.

---

## 3. Zasady nienaruszalne

### Prawo i wizerunek (ryzyko nr 1 w analizie zespołu)
Funkcja zgłaszania kontroli może zostać odczytana jako zachęta do jazdy bez biletu. Dlatego:
1. Przy każdym zgłoszeniu i podglądzie kontroli pokazujemy przypomnienie o bilecie (T20).
2. Teksty są neutralne: „Kontrola biletów – linia 5, Rondo Kaponiera”. Zakazane są sformułowania typu „uciekaj”, „omiń kontrolę”, „bezpiecznie bez biletu” oraz wyśmiewanie kontrolerów.
3. Żadnych opisów, zdjęć ani cech osób kontrolujących. Dlatego zgłoszenie nie ma pola tekstowego.
4. Nie proponujemy trasy omijającej kontrolę, także w wersjach przyszłych: US 11 dotyczy tylko awarii i objazdów.

### Prywatność (RODO)
1. Lokalizację użytkownika wysyłamy tylko w treści `POST`, nigdy w URL. Nie zapisujemy jej w bazie ani w logach. Zgłoszenie przechowuje położenie **przystanku**, nie osoby.
2. Publiczne API nigdy nie zwraca autora zgłoszenia ani jego e-maila.
3. Hasła: `scrypt` z `node:crypto` i losowa sól. Token w aplikacji: `expo-secure-store`.
4. Sekrety tylko w `.env` (w `.gitignore`), a w repo jest `.env.example`.

### Zasady korzystania z danych ZTM [SPRAWDŹ w PDF]
Dokument: <https://www.ztm.poznan.pl/assets/pliki/Zasady-korzystania-ZTM-Poznan.pdf>
1. W aplikacji widoczne są: źródło danych, data ich aktualizacji i informacja o przetworzeniu. Tekst: `Dane: ZTM Poznań, aktualizacja {data}. Dane zostały przetworzone.`
2. Nie używamy logo ZTM ani Miasta Poznania. Aplikacja nie może wyglądać na oficjalną.
3. Zakazane jest oprogramowanie, które komunikuje się z kontem PEKA lub prosi o login i hasło PEKA.
4. Dokument zawiera też zapis ograniczający własne mechanizmy uwierzytelniania użytkowników końcowych. Jego zakres (samo PEKA czy każde konto) **musi ocenić człowiek przed pilotażem**. Demo robi zwykłe konta KanarAlert.

---

## 4. Architektura [DECYZJA]

```
┌─────────────────┐        ┌──────────────────────────────────┐
│ apps/mobile     │  HTTP  │ apps/api (Fastify, jeden proces) │
│ Expo / RN       ├───────►│  ├ planner  RAPTOR w pamięci     │
└─────────────────┘        │  ├ incidents, votes, auth, admin │
┌─────────────────┐        │  ├ gtfs     import, odjazdy      │
│ apps/admin      ├───────►│  └ rt       GTFS-RT lub symulacja│
│ Vite + React    │        └───────────────┬──────────────────┘
└─────────────────┘                  SQLite (1 plik)
        packages/shared: schematy Zod, typy, stałe, dane mock
```

| Obszar | Wybór | Dlaczego |
|---|---|---|
| Język | TypeScript `strict` wszędzie | jeden język, wspólne typy |
| Repo | npm workspaces | bez dodatkowych narzędzi |
| Aplikacja | Expo (stabilne SDK), `expo-router`, TanStack Query | działa w Expo Go, bez kompilacji natywnej |
| Mapa | `react-native-maps` | jest dostępna w Expo Go |
| Backend | Node LTS, Fastify, Zod | prosty i szybki |
| Baza | SQLite, `better-sqlite3`, migracje w plikach SQL | zero instalacji na laptopie |
| Odświeżanie | polling co 5 s | React Native nie ma wbudowanego SSE, a WebSocket niepotrzebnie komplikuje demo |
| Panel | Vite + React | jedna strona |
| Testy | Vitest | |

**Wersja Expo:** w dniu tworzenia pliku stabilne jest SDK 58, a 59 to beta. Nie używaj bety. Przed T01 sprawdź na telefonie do demo, jaką wersję SDK obsługuje zainstalowane Expo Go, i użyj tej samej. Pakiety natywne instaluj wyłącznie przez `npx expo install`.

### Struktura repo
```
backlog.md  CLAUDE.md  AGENTS.md  README.md  .env.example  package.json
apps/api/src/{server.ts,config.ts,clock.ts,db/,gtfs/,planner/,rt/,auth/,incidents/,admin/}
apps/api/migrations/*.sql
apps/mobile/{app/,src/{api,components,features,theme}/}
apps/admin/src/
packages/shared/src/{contracts.ts,categories.ts,texts.ts,geo.ts,mocks/}
data/gtfs/            archiwum ZIP demo (w repo)
data/*.sqlite         generowane, w .gitignore
scripts/              demo-reset, smoke, load
```

### Polecenia (nazwy obowiązujące)
| Polecenie | Działanie |
|---|---|
| `npm run dev:api` / `dev:mobile` / `dev:admin` | uruchamia część |
| `npm run gtfs:import` | ZIP → SQLite |
| `npm run demo` | API, aplikacja z kodem QR i (z `-- --admin`) panel jednym poleceniem |
| `npm run demo:reset` | czyści dane użytkowników i ładuje seed |
| `npm run check` | typecheck + lint + testy, wszystkie pakiety |
| `npm run smoke` | test całej pętli po HTTP |

### Zmienne środowiskowe
```
PORT=3000
DB_PATH=./data/kanaralert.sqlite
JWT_SECRET=            # wygeneruj losowo
DEMO_MODE=1
DEMO_NOW=2026-12-16T15:30:00+01:00
GTFS_ZIP=./data/gtfs/20261215_20261223.zip
RT_MODE=simulated      # simulated | live | off
SEED_PASSWORD=         # hasło kont z seeda
EXPO_PUBLIC_API_URL=http://<IP-laptopa>:3000
EXPO_PUBLIC_USE_MOCKS=0
```

### Zegar demo – najważniejsza pułapka projektu
Archiwa GTFS ZTM są ważne tylko kilka dni (przykłady z 22.12.2026: `20261215_20261223.zip`, `20261221_20261222.zip`, `20261223_20261224.zip`). Aplikacja oparta na prawdziwej dacie przestałaby działać po kilku dniach. Dlatego:
- w repo jest **jedno zamrożone archiwum**, a serwer w `DEMO_MODE=1` startuje z czasem `DEMO_NOW` (środa, popołudniowy szczyt) i odlicza dalej normalnie,
- cała logika biznesowa bierze czas z `clock.now()`. **`Date.now()` i `new Date()` bez argumentu są zabronione** poza `clock.ts` (reguła lint). Wyjątek: ważność JWT,
- aplikacja i panel pobierają `serverTime` z `/v1/config`, liczą przesunięcie i używają go do „za 3 min”, „wygasa za…”,
- po restarcie serwera zegar wraca do `DEMO_NOW`, więc stare zgłoszenia miałyby daty z przyszłości. Dlatego start w trybie demo zawsze wykonuje `demo:reset`,
- przy `DEMO_MODE=0` zegar jest systemowy i potrzebne jest archiwum obejmujące dzisiejszą datę.

### Tryb live [DECYZJA człowieka, 2026-12-29]
`npm run demo -- --live` uruchamia aplikację na prawdziwych danych: dzisiejszy rozkład ze strony ZTM, `trip_updates.pb`, zegar systemowy i prawdziwe położenie telefonu (`DEMO_MODE=0`, `RT_MODE=live`). Ma osobną bazę `data/live.sqlite`, więc niczego nie zmienia w demo. Nie zawiera zmyślonych zgłoszeń: są tylko te, które dodali ludzie. Domyślny `npm run demo` i scenariusz z sekcji 7 zostają bez zmian i działają bez internetu.

### Przypomnienia o wyjściu [DECYZJA człowieka, 2027-01-01]
Po „Rozpocznij podróż” telefon sam planuje powiadomienia widoczne na ekranie blokady: kiedy wyjść, kiedy odjeżdża pierwszy pojazd i jakie ma opóźnienie. Działają w Expo Go (`expo-notifications`, tylko lokalne). Nic nie trafia na serwer. Treść zawiera wyłącznie linię, przystanek i godziny, a zakończenie podróży kasuje wszystkie przypomnienia. To jedyny wyjątek od zasady, że trasa żyje tylko w pamięci RAM. Przy zablokowanym telefonie aplikacja nie pobiera nowych opóźnień, więc powiadomienie mówi, z której godziny są dane.

---

## 5. Kontrakty

Implementacja: `packages/shared/src/contracts.ts` (Zod, typy przez `z.infer`). Przedrostek API: `/v1`. JSON w `camelCase`, czasy w ISO 8601 z przesunięciem, odległości w metrach, czasy trwania w sekundach.

### Kategorie zgłoszeń [KARTA]; czasy i kolory [DECYZJA]
| `id` | Etykieta | Wygasa po | Kolor |
|---|---|---|---|
| `ticket_control` | Kontrola biletów | 20 min | `#7C3AED` |
| `breakdown` | Awaria / wypadek | 60 min | `#DC2626` |
| `delay_detour` | Opóźnienie / objazd | 45 min | `#EA580C` |
| `crowding` | Tłok | 15 min | `#CA8A04` |
| `vehicle_fault` | Usterka w pojeździe | 60 min | `#475569` |
| `danger` | Niebezpieczna sytuacja | 30 min | `#BE123C` |

Kategoria zawsze ma też ikonę i etykietę, bo sam kolor nie wystarcza osobom z zaburzeniami widzenia barw.

### Reguły zgłoszeń [DECYZJA]
- **Status:** `active` → `expired` | `rejected` | `removed` (moderator) | `withdrawn` (autor).
- **Wygasanie:** liczone przy odczycie (`status = 'active' AND expires_at > now`). Bez crona.
- **Potwierdzenie:** `expiresAt = max(expiresAt, now + TTL/2)`, ale nie później niż `createdAt + 3×TTL`.
- **Odrzucenie:** gdy `rejects − confirms ≥ 3`, status zmienia się na `rejected`.
- **Głos:** jeden na użytkownika, można go zmienić. Autor nie głosuje na swoje zgłoszenie.
- **Cofnięcie:** autor może wycofać zgłoszenie do 60 s od utworzenia.
- **Limit:** 5 zgłoszeń na konto w ciągu 60 min (wycofane też się liczą).
- **Zablokowane konto:** może czytać, ale nie może zgłaszać ani głosować.

### Opóźnienia i zgłoszenia w planerze [DECYZJA, 2026-12-29]
- Planer szuka na **przewidywanych** godzinach: rozkład plus opóźnienie kursu. Kurs bez danych na żywo liczy z rozkładu i mówi o tym wprost. Nie obiecujemy dokładności, której dane nie dają.
- Opóźnienie dotyczy tylko kursu, który jedzie teraz albo rusza w ciągu 120 min, w tym konkretnym dniu kursowania. Planer i Odjazdy stosują tę samą regułę i pokazują te same godziny.
- Zgłoszenia `breakdown` i `delay_detour` wpływają na wyniki, `ticket_control` **nigdy** (sekcja 3, punkt 4). Pozostałe kategorie też nie.
- Aktywne zgłoszenie na linii i trasie kursu daje ostrzeżenie przy połączeniu. Gdy potwierdziła je co najmniej jedna osoba więcej, niż je odrzuciła, takie połączenie spada za połączenia bez utrudnień, a w wynikach jest objazd, jeśli istnieje. Połączenia nie ukrywamy.
- Zgłoszenie nie mówi, ile minut potrwa utrudnienie, więc nie zmyślamy minut: godzina dostaje oznaczenie „może się zmienić”.

### Typy główne
```ts
type LatLon = { lat: number; lon: number }

// Grupa słupków o tej samej nazwie, np. wszystkie perony „Rondo Kaponiera”
type StopGroup = LatLon & { id: string; name: string; lines: string[] }

type PlaceInput =
  | { type: 'stop'; stopGroupId: string }
  | ({ type: 'point'; label: string } & LatLon)

type RideRef = { tripId: string; serviceDate: string;
                 fromStopSequence: number; toStopSequence: number }

type Leg =
  | { kind: 'walk'; from: string; to: string; departAt: string; arriveAt: string;
      distanceM: number; path: LatLon[] }
  | { kind: 'ride'; line: string; mode: 'tram' | 'bus'; headsign: string; color: string;
      from: string; to: string; departAt: string; arriveAt: string;
      scheduledDepartAt: string; scheduledArriveAt: string;
      delayS: number | null; realtime: boolean; ref: RideRef;
      stops: { name: string; at: string; scheduledAt: string }[]; path: LatLon[] }

type JourneyAlert = { incidentId: string; category: 'breakdown' | 'delay_detour';
                      line: string | null; stopName: string; legIndex: number;
                      confirmed: boolean; expiresAt: string }

type Journey = { id: string; departAt: string; arriveAt: string;
                 durationS: number; transfers: number; walkM: number;
                 legs: Leg[]; alerts: JourneyAlert[] } // legIndex wskazuje indeks w legs

type RefreshedRide = { ref: RideRef; departAt: string; arriveAt: string;
                       scheduledDepartAt: string; scheduledArriveAt: string;
                       delayS: number | null; realtime: boolean; canceled: boolean;
                       stops: { name: string; at: string; scheduledAt: string }[] }

type RefreshedJourney = { id: string; found: boolean;
                          rides: (RefreshedRide | null)[];
                          missedTransferIndex: number | null;
                          alerts: JourneyAlert[] } // legIndex wskazuje indeks w rides

type Departure = { line: string; mode: 'tram' | 'bus'; headsign: string;
                   scheduledAt: string; expectedAt: string;
                   delayS: number | null; realtime: boolean }   // null = brak danych na żywo

type Incident = LatLon & { id: string; category: CategoryId; line: string | null;
  stopGroupId: string; stopName: string; createdAt: string; expiresAt: string;
  status: IncidentStatus; confirms: number; rejects: number;
  myVote: 'confirm' | 'reject' | null; isMine: boolean }
```

### Endpointy
| Metoda i ścieżka | Dostęp | Wejście → wyjście |
|---|---|---|
| `GET /v1/config` | publiczny | → `{ serverTime, demoMode, demoLocation: LatLon \| null, termsVersion, gtfs: { validFrom, validTo, updatedAt, attribution } }` |
| `GET /v1/stops?q=&limit=10` | publiczny | → `{ stops: StopGroup[] }`; bez polskich znaków też działa („sroda” → „Środa”) |
| `POST /v1/stops/nearby` | publiczny | `{ lat, lon, radiusM? }` → `{ stops: (StopGroup & { distanceM })[] }` |
| `GET /v1/stops/:groupId/departures?limit=20` | publiczny | → `{ stop: StopGroup, departures: Departure[] }` |
| `GET /v1/lines` | publiczny | → `{ lines: { line, mode, color }[] }` |
| `POST /v1/plan` | publiczny | `{ from: PlaceInput, to: PlaceInput, departAt? }` → `{ journeys: Journey[] }` (0–5) |
| `POST /v1/plan/refresh` | publiczny | `{ journeys: { id, rides: RideRef[1..4] }[1..5] }` → `{ journeys: RefreshedJourney[] }` |
| `POST /v1/report-suggestions` | publiczny | `{ lat, lon }` → `{ stop: StopGroup \| null, lines: { line, headsign }[], suggestedLine: string \| null }` |
| `GET /v1/incidents?category=&line=` | publiczny, token opcjonalny | → `{ incidents: Incident[] }`, tylko aktywne; `category` może się powtarzać |
| `GET /v1/incidents/:id` | publiczny, token opcjonalny | → `Incident` |
| `POST /v1/incidents` | konto | `{ category, stopGroupId, line: string \| null }` → `201 Incident` |
| `DELETE /v1/incidents/:id` | autor, do 60 s | → `204` |
| `POST /v1/incidents/:id/votes` | konto | `{ value: 'confirm' \| 'reject' }` → `Incident` |
| `POST /v1/auth/register` | publiczny | `{ email, password, acceptTerms: true, termsVersion }` → `201 { token, user }` |
| `POST /v1/auth/login` | publiczny | `{ email, password }` → `{ token, user }` |
| `GET /v1/auth/me` | konto | → `{ user: { id, email, role, blocked } }` |
| `GET /v1/admin/incidents?status=` | admin | → `{ incidents: (Incident & { author: { id, email, blocked } })[] }` |
| `DELETE /v1/admin/incidents/:id` | admin | → `204`, status `removed` |
| `POST /v1/admin/users/:id/block` i `/unblock` | admin | → `{ user }` |

### Błędy
Zawsze `{ "error": { "code": "...", "message": "tekst po polsku dla użytkownika" } }`.

| HTTP | `code` |
|---|---|
| 400 | `VALIDATION` |
| 401 | `UNAUTHENTICATED`, `BAD_CREDENTIALS` |
| 403 | `FORBIDDEN`, `BLOCKED`, `OWN_INCIDENT` |
| 404 | `NOT_FOUND` |
| 409 | `EMAIL_TAKEN`, `INCIDENT_CLOSED`, `UNDO_EXPIRED` |
| 429 | `REPORT_LIMIT` (dodatkowo `retryAt`) |
| 500 | `INTERNAL` |

Brak połączenia to nie błąd: `200 { "journeys": [] }`.

### Baza (tabele aplikacji)
```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
  blocked INTEGER NOT NULL DEFAULT 0,
  terms_version TEXT NOT NULL, terms_accepted_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL);

CREATE TABLE incidents (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL, line TEXT,
  stop_group_id TEXT NOT NULL, stop_name TEXT NOT NULL,   -- kopia, bo id z GTFS mogą się zmienić
  lat REAL NOT NULL, lon REAL NOT NULL,                   -- położenie przystanku
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX incidents_active ON incidents(status, expires_at);
CREATE INDEX incidents_user ON incidents(user_id, created_at);

CREATE TABLE votes (
  incident_id TEXT NOT NULL REFERENCES incidents(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  value TEXT NOT NULL CHECK (value IN ('confirm','reject')),
  created_at INTEGER NOT NULL, PRIMARY KEY (incident_id, user_id));
```
Czasy w bazie: epoch w milisekundach. Tabele GTFS mają przedrostek `gtfs_` i są w całości odtwarzane przy imporcie.

### Dane GTFS ZTM Poznań – co wiemy
**Źródła**
- Lista archiwów: <https://www.ztm.poznan.pl/otwarte-dane/gtfsfiles/>
- Konkretny plik: `https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261215_20261223.zip`
- Na żywo: `https://www.ztm.poznan.pl/pl/dla-deweloperow/getGtfsRtFile?file=trip_updates.pb` (są też `vehicle_positions.pb` i `feeds.pb`)

**Pułapki**
1. `getGTFSFile` bez parametru zwraca **najnowsze** archiwum, które może obowiązywać dopiero od jutra [SPRAWDŹ]. Zawsze wybieraj plik po zakresie dat i potwierdź go w `calendar.txt` / `feed_info.txt` (w `20261215_20261223.zip` oba pliki mają zakres `20261215`–`20261223`, a `calendar_dates.txt` ma 0 wierszy).
2. `trip_id` z danych na żywo pasują tylko do archiwum obowiązującego danego dnia. **W trybie demo prawdziwe dane na żywo są bezużyteczne**, stąd `RT_MODE=simulated`.
3. `trip_updates.pb` podaje dla kursu jeden wpis z `stop_sequence` i `arrival.delay`, bez `stop_id` [SPRAWDŹ]. Opóźnienie przenosi się na dalsze przystanki.
4. Pojazd czekający na pętli ma duże **ujemne** opóźnienie na **pierwszym przystanku kursu** — zwykle `stop_sequence = 0`, ale dla części kursów pierwszy przystanek ma `stop_sequence > 0` (np. `1_6318834^N` w danych z 2026-12-29: −741 s na `stop_sequence = 1`). Traktuj ujemne opóźnienie na pierwszym przystanku kursu (wraz z jego przeniesieniem na dalsze przystanki) jako 0, inaczej odjazdy zbiją się wokół „teraz”; ujemne opóźnienie zgłoszone w trasie zostaje bez zmian.
5. Godziny w GTFS przekraczają 24:00 (w `20261215_20261223.zip` aż do `30:32:00`). Licz je od „południe minus 12 h” dnia kursowania i uwzględniaj kursy z poprzedniego dnia.
6. W archiwum nie ma `transfers.txt`, więc przesiadki piesze liczymy sami. `shapes.txt` istnieje (100% pokrycia kursów), ale brak kolumny `shape_dist_traveled`.
7. Nazwa przystanku nie jest unikalna (4 nazwy mają słupki oddalone o > 500 m, maks. 943,6 m). Grupuj po nazwie **i** odległości do 500 m. Id grupy musi być deterministyczne.
8. `pickup_type = 1` oznacza zakaz wsiadania, `drop_off_type = 1` zakaz wysiadania. Wartość `3` (przystanek na żądanie, ~30% wierszy) dopuszcza wsiadanie/wysiadanie. Część kursów nie ma `pickup_type = 1` na ostatnim przystanku, więc w odjazdach trzeba pomijać ostatni przystanek niezależnie od `pickup_type`.
9. Wszystkie 9 plików ma UTF-8 BOM i końce linii CRLF, a 6 plików używa pól w cudzysłowach (w tym z przecinkami w treści). Użyj parsera CSV, nie `split(',')`.

---

## 6. Interfejs [DECYZJA, do zastąpienia makietami M4]

**Zasady:** język polski, użycie jedną ręką w biegu, pola dotyku min. 48 px, kontrast WCAG AA, etykiety dla czytników ekranu, obsługa stanów: ładowanie, pusto, błąd, brak sieci. Tylko jasny motyw. Teksty w `packages/shared/src/texts.ts`.

**Zakładki:** Planuj · Mapa · Odjazdy · Konto. Na trzech pierwszych jest pływający przycisk **Zgłoś**.

| Ekran | Zawartość |
|---|---|
| Planuj | pola „Skąd” (domyślnie „Moja lokalizacja”) i „Dokąd”, zamiana miejsc, „Teraz” lub wybrana godzina, lista połączeń |
| Szczegóły połączenia | odcinki na osi czasu, trasa na mapie, przycisk „Rozpocznij podróż” |
| Mapa | pinezki zgłoszeń, filtr kategorii i linii, karta szczegółów z „Potwierdzam” / „Już nieaktualne”; w trakcie podróży trasa na mapie i przełącznik „Moja trasa” / „Wszystko” |
| Odjazdy | najbliższe przystanki, wyszukiwarka, tablica z oznaczeniem „na żywo” lub „rozkład” |
| Zgłoś (arkusz od dołu) | góra: przystanek i linia (można zmienić); dół: 6 dużych kafelków kategorii |
| Konto | logowanie, rejestracja, regulamin, prywatność, źródło danych ZTM, wylogowanie |

**Kierunek wizualny [DECYZJA, 2026-12-28]:** tablica odjazdów, nie szablon aplikacji. Kolor należy do danych: linii, kategorii zgłoszeń i stanu „na żywo”.
- Interfejs jest neutralny: biel, jedna rodzina szarości i prawie czarny atrament `#17191C` dla tekstu, głównych przycisków i zaznaczenia. Bez niebieskiego jako koloru aplikacji.
- Jeden akcent: żółty `#FFC21A` z tekstem `#17191C`, wyłącznie na „Zgłoś”. Najwyżej jeden wypełniony przycisk główny w treści ekranu.
- Hierarchię robią wielkość i grubość pisma. Godziny i minuty są największe, z cyframi równej szerokości (`tabular-nums`). Krój systemowy.
- Grupujemy odstępem i cienką linią. Bez ramek w ramkach, gradientów, rozmycia, ozdobnych cieni, ikon w kolorowych kafelkach i tekstów, które powtarzają to, co widać.
- Jedna skala odstępów (4, 8, 12, 16, 24, 32), jeden margines ekranu 16 i jedna skala zaokrągleń.

**Jak liczymy „maks. 2 kliknięcia” [KARTA]:** (1) „Zgłoś”, (2) kafelek kategorii = zgłoszenie wysłane. Bez ekranu potwierdzenia, za to z paskiem „Zgłoszono. Cofnij”. Warunek: użytkownik jest zalogowany, a lokalizacja jest znana. Ręczna zmiana linii lub przystanku może kosztować dodatkowe dotknięcia.

**Przypomnienie o bilecie:** „Pamiętaj o ważnym bilecie. KanarAlert informuje o sytuacji w komunikacji i nie zachęca do jazdy bez biletu.”

---

## 7. Scenariusz demo (test akceptacyjny całości)

Sprzęt: telefon A (zalogowany `ania@kanaralert.test`), telefon B lub emulator (niezalogowany), laptop z API i panelem.

| # | Krok | Oczekiwany efekt |
|---|---|---|
| 1 | B, bez konta: Planuj, z „Politechnika” do „Os. Sobieskiego” | co najmniej 1 połączenie z linią, godzinami i czasem przejazdu (w tym bezpośrednie linią 16) |
| 2 | B: trasa wymagająca przesiadki: z „Politechnika” do „Port Lotniczy Ławica” | połączenie z przesiadką (np. 13 → 159 na „Bałtyk”), szczegóły i trasa na mapie |
| 3 | B: „Rozpocznij podróż” | przypomnienie o bilecie |
| 4 | B: Odjazdy z „Rondo Kaponiera” | tablica odjazdów, część z opóźnieniem |
| 5 | A: „Zgłoś” → „Kontrola biletów” | 2 dotknięcia, linia i przystanek podpowiedziane, przypomnienie o bilecie |
| 6 | B: Mapa | nowa pinezka pojawia się w ≤ 10 s, bez odświeżania ręcznego |
| 7 | B: „Potwierdzam” → aplikacja prosi o konto → rejestracja | po rejestracji głos zostaje oddany, licznik rośnie, czas wygaśnięcia się wydłuża |
| 8 | B: odrzuca przygotowane zgłoszenie z 2 odrzuceniami | zgłoszenie znika z mapy |
| 9 | A: kolejne zgłoszenia aż do limitu | przy 6. zgłoszeniu czytelny komunikat z godziną odblokowania |
| 10 | Panel: moderator usuwa zgłoszenie A i blokuje konto | pinezka znika u B w ≤ 10 s, A nie może zgłaszać |

Nazwy przystanków sprawdź w danych; jeśli brzmią inaczej, popraw je tutaj.

**Pułapki na żywo:** sieci uczelniane często blokują ruch między urządzeniami, więc użyj hotspotu z telefonu. Tunel Expo obejmuje tylko kod aplikacji, nie API. Mapa potrzebuje internetu. Sala może być daleko od przystanku, dlatego `demoLocation` pozwala udawać położenie przy rondzie Kaponiera.

---

## 8. Zadania

Kolejność faz: **F0** fundament → **F1** backend → **F2** aplikacja i panel → **F3** spięcie. Po T02 fazy F1 i F2 mogą iść równolegle, bo aplikacja ma dane mock.

### F0 – fundament

#### T01 – Szkielet repo
- **Zależy od:** –
- **Pliki:** katalog główny, puste pakiety w `apps/*` i `packages/shared`
- **Zrób:** npm workspaces, TypeScript strict, ESLint, Prettier, Vitest, `.env.example`, `.gitignore`. Pusta aplikacja Expo, serwer Fastify z `GET /health`, pusta strona Vite. `CLAUDE.md` i `AGENTS.md` o treści: „Przed pracą przeczytaj `backlog.md`, sekcje 0–7, 9 i 11. To jedyne źródło prawdy.”
- **Gotowe, gdy:**
  - [ ] `npm install && npm run check` przechodzi na czystym klonie,
  - [ ] trzy polecenia `dev:*` uruchamiają swoje części,
  - [ ] aplikacja otwiera się w Expo Go (jeśli nie masz telefonu, zapisz to w dzienniku jako do sprawdzenia przez człowieka).

#### T02 – Kontrakty i dane mock
- **Zależy od:** T01
- **Pliki:** `packages/shared/**`
- **Zrób:** schematy Zod dla całej sekcji 5, kategorie, teksty, kody błędów, `haversine`. Dane mock dla każdego endpointu publicznego.
- **Gotowe, gdy:**
  - [ ] test sprawdza, że każdy mock przechodzi przez swój schemat,
  - [ ] typy importują się w `api`, `mobile` i `admin`.

#### T03 – Archiwum GTFS i rozpoznanie danych
- **Zależy od:** –
- **Pliki:** `data/gtfs/**`, `docs/gtfs-notatki.md`
- **Zrób:** pobierz `20261215_20261223.zip` (ok. 11 MB) i zapisz w repo. Jeśli zniknął ze strony, weź inne archiwum obejmujące zwykły dzień roboczy i zmień `DEMO_NOW` oraz `GTFS_ZIP`. Jeśli środowisko blokuje pobieranie, ustaw `BLOCKED` i poproś człowieka o plik. Nie twórz zmyślonego rozkładu. Opisz: pliki, kolumny, liczbę wierszy, zakres dat, `route_type`, obecność `shapes`, format `trip_id`. Zweryfikuj pułapki oznaczone [SPRAWDŹ], które da się sprawdzić na archiwum.
- **Gotowe, gdy:**
  - [ ] data z `DEMO_NOW` ma aktywne kursy według `calendar` / `calendar_dates`,
  - [ ] notatki istnieją, a sekcja 5 jest poprawiona tam, gdzie dane mówią co innego.

### F1 – backend

#### T04 – Rdzeń API
- **Zależy od:** T02
- **Pliki:** `apps/api/src/{server,config,clock}.ts`, `apps/api/src/db/**`, `apps/api/migrations/**`
- **Zrób:** konfiguracja z walidacją, `clock.ts` według sekcji 4 i reguła lint na `Date.now()`, migracje, jednolity format błędów, walidacja Zod, CORS dla panelu, logi bez treści żądań i bez tokenów, `GET /v1/config`. Serwer nasłuchuje na `0.0.0.0`, żeby telefon go widział.
- **Gotowe, gdy:**
  - [ ] test: zegar demo startuje od `DEMO_NOW` i płynie,
  - [ ] błędne dane dają `400 VALIDATION` w ustalonym formacie,
  - [ ] `/v1/config` przechodzi przez schemat.

#### T05 – Import GTFS
- **Zależy od:** T03, T04
- **Pliki:** `apps/api/src/gtfs/import*`, migracja tabel `gtfs_*`
- **Zrób:** strumieniowy import ZIP do SQLite w jednej transakcji, grupy przystanków, aktywne `service_id` dla daty, czasy w sekundach (także > 24 h). Ręcznie napisany mini-GTFS (ok. 8 przystanków, 4 linie, w tym kurs po północy) jako dane do testów.
- **Gotowe, gdy:**
  - [ ] `npm run gtfs:import` działa na prawdziwym archiwum, a drugi przebieg daje ten sam wynik,
  - [ ] liczby wierszy zgadzają się z notatkami T03,
  - [ ] testy: BOM, cudzysłowy, `25:10:00`, dwa odległe przystanki o tej samej nazwie to dwie grupy.

#### T06 – Przystanki, linie, odjazdy
- **Zależy od:** T05
- **Pliki:** `apps/api/src/gtfs/{stops,departures,lines}*`
- **Zrób:** endpointy `stops`, `stops/nearby`, `departures`, `lines`. Odjazdy pomijają ostatni przystanek kursu i `pickup_type = 1`. Bez danych na żywo: `delayS: null`, `realtime: false`.
- **Gotowe, gdy:**
  - [ ] wyszukiwanie działa bez polskich znaków i bez względu na wielkość liter,
  - [ ] po północy widać kursy z poprzedniego dnia rozkładowego (test),
  - [ ] odpowiedzi wracają w < 200 ms na pełnych danych.

#### T07 – Silnik planera (RAPTOR)
- **Zależy od:** T05
- **Pliki:** `apps/api/src/planner/**`
- **Zrób:** czysty moduł bez HTTP.
  - Kursy grupuj we **wzorce** o identycznej sekwencji przystanków i tych samych zasadach wsiadania. Linia GTFS to nie wzorzec. Jeśli kursy się wyprzedzają, rozdziel wzorzec.
  - W pamięci trzymaj dzień bieżący i kursy z poprzedniego dnia po 24:00.
  - Maks. 3 przesiadki (4 rundy).
  - Dojście pieszo: odległość w linii prostej × 1,3, prędkość 1,2 m/s, do 800 m na początku i końcu, do 300 m przy przesiadce.
  - Min. czas przesiadki: 60 s na tym samym słupku; na inny słupek 60 s + dojście.
  - Wynik: zbiór Pareto (czas przyjazdu, liczba przesiadek), rekonstrukcja odcinków.
- **Gotowe, gdy:**
  - [ ] testy na mini-GTFS: bezpośrednio, 1 przesiadka, przesiadka z dojściem, brak trasy, po północy, zakaz wsiadania, ucieczka kursu przy zbyt krótkiej przesiadce,
  - [ ] na mini-GTFS wynik zgadza się z prostym przeszukiwaniem wyczerpującym dla losowych par,
  - [ ] na pełnych danych pojedyncze zapytanie trwa < 500 ms.

#### T08 – Endpoint planera
- **Zależy od:** T06, T07
- **Pliki:** `apps/api/src/planner/route.ts`
- **Zrób:** `POST /v1/plan`. Do 5 połączeń z kolejnych odjazdów, bez duplikatów i bez zdominowanych (późniejszy przyjazd przy wcześniejszym lub równym odjeździe i nie mniejszej liczbie przesiadek). Trasa z `shapes`, a gdy ich brak, linia przez przystanki. Krótki dystans (< 800 m) daje też wariant pieszy. Wybierz do scenariusza jedną parę bezpośrednią i jedną z przesiadką.
- **Gotowe, gdy:**
  - [ ] działa bez tokenu (US 16),
  - [ ] 3 połączenia porównano ręcznie z surowymi wierszami `stop_times.txt`, wynik zapisany w dzienniku,
  - [ ] sekcja 7 ma prawdziwe nazwy przystanków,
  - [ ] odpowiedź < 1,5 s.

#### T25 – Planer: najpóźniejsze wyjście
- **Zależy od:** T08
- **Pliki:** `apps/api/src/planner/**`
- **Zrób:** planer czasem każe wyjść wcześniej, niż trzeba, choć późniejsze wyjście daje ten sam przyjazd przy tej samej liczbie przesiadek (np. Częstochowska → Os. Lecha II o 11:00: wyjście 12:14, a wystarczy 13:59, przyjazd 23:52). Każde zwracane połączenie ma mieć najpóźniejszy możliwy odjazd dla swojego przyjazdu i liczby przesiadek. Kontrakt `POST /v1/plan` bez zmian.
- **Gotowe, gdy:**
  - [ ] test na mini-GTFS odtwarza błąd i przechodzi dopiero po poprawce,
  - [ ] na mini-GTFS odjazdy zgadzają się z przeszukiwaniem wyczerpującym dla losowych par,
  - [ ] na pełnych danych co najmniej 300 losowych zapytań: żadnego połączenia nie da się zastąpić późniejszym wyjściem przy nie późniejszym przyjeździe i nie większej liczbie przesiadek,
  - [ ] połączenia ze scenariusza (sekcja 7) nadal się zgadzają,
  - [ ] odpowiedź < 1,5 s.

#### T09 – Konta
- **Zależy od:** T04
- **Pliki:** `apps/api/src/auth/**`
- **Zrób:** rejestracja, logowanie, `me`, JWT na 7 dni, funkcje `requireUser`, `optionalUser`, `requireAdmin`. Hasło min. 8 znaków. Zapis wersji i czasu akceptacji regulaminu. Blokada i rola sprawdzane w bazie przy każdym żądaniu, nie z tokenu.
- **Gotowe, gdy:**
  - [ ] rejestracja bez akceptacji regulaminu daje `400`,
  - [ ] zły e-mail i złe hasło dają identyczną odpowiedź,
  - [ ] hasło ani hash nie pojawiają się w odpowiedziach i logach.

#### T10 – Zgłoszenia i podpowiedzi
- **Zależy od:** T06, T09
- **Pliki:** `apps/api/src/incidents/{routes,service,suggest}*`
- **Zrób:** tworzenie, lista, szczegóły, wycofanie, `report-suggestions`. Podpowiedź: najbliższa grupa przystanków do 300 m; linie z odjazdem od −3 do +10 min; `suggestedLine` to najbliższy odjazd. Jeśli przystanku brak w zasięgu, zwróć `stop: null`. Linia musi istnieć, przystanek też.
- **Gotowe, gdy:**
  - [ ] bez tokenu: czytanie działa, zapis daje `401`,
  - [ ] odpowiedź publiczna nie zawiera autora (test na obecność pól),
  - [ ] filtry kategorii i linii działają razem,
  - [ ] wycofanie po 60 s daje `409 UNDO_EXPIRED`.

#### T11 – Głosy, wygasanie, limit
- **Zależy od:** T10
- **Pliki:** `apps/api/src/incidents/{votes,rules}*`
- **Zrób:** reguły z sekcji 5 jako czyste funkcje, głosowanie w transakcji, limit zgłoszeń.
- **Gotowe, gdy testy potwierdzają:**
  - [ ] wygaśnięcie dokładnie w `expiresAt`, przedłużenie i górną granicę 3×TTL,
  - [ ] zniknięcie po 3 odrzuceniach netto i zmianę głosu bez podwójnego liczenia,
  - [ ] `403` przy głosie na własne zgłoszenie i na zablokowanym koncie,
  - [ ] `429` przy 6. zgłoszeniu wraz z `retryAt`.

#### T12 – API moderatora
- **Zależy od:** T11
- **Pliki:** `apps/api/src/admin/**`
- **Zrób:** endpointy `/v1/admin/*`. Usunięcie to zmiana statusu, nie kasowanie wiersza. Moderator nie może zablokować samego siebie.
- **Gotowe, gdy:**
  - [ ] zwykły użytkownik dostaje `403`, brak tokenu `401`,
  - [ ] usunięte zgłoszenie znika z publicznej listy, a zablokowane konto natychmiast traci możliwość zapisu mimo ważnego tokenu.

#### T13 – Opóźnienia (GTFS-RT)
- **Zależy od:** T06
- **Pliki:** `apps/api/src/rt/**`
- **Zrób:** jeden interfejs `getDelay(tripId, stopSequence)` i trzy tryby. `simulated`: powtarzalne opóźnienia 0–8 min dla ok. 40% kursów, z ustalonym ziarnem. `live`: pobieranie `trip_updates.pb` co 30 s, z pułapkami z sekcji 5. `off`: brak danych. Dane starsze niż 3 min traktuj jak brak danych. Awaria źródła nigdy nie psuje tablicy odjazdów.
- **Uwaga:** w trybie `simulated` aplikacja pokazuje „demo”, nie „na żywo”. Nie udajemy prawdziwych danych.
- **Gotowe, gdy:**
  - [ ] testy na zapisanej próbce `.pb` lub jej ręcznie zbudowanym odpowiedniku obejmują ujemne opóźnienie na pętli,
  - [ ] po odcięciu źródła odjazdy wracają do rozkładu.

### F2 – aplikacja i panel

#### T14 – Szkielet aplikacji
- **Zależy od:** T02
- **Pliki:** `apps/mobile/app/_layout*`, `apps/mobile/app/(tabs)/_layout*`, `apps/mobile/src/{api,components,theme}/**`
- **Zrób:** zakładki, motyw, klient API z walidacją Zod i obsługą błędów, tryb mock, przesunięcie zegara z `/v1/config`, hook lokalizacji (pozwolenie, odmowa, `demoLocation`), komponenty stanów, pasek „Brak połączenia”.
- **Gotowe, gdy:**
  - [ ] aplikacja działa na mockach bez backendu,
  - [ ] odmowa lokalizacji nie blokuje żadnego ekranu,
  - [ ] wyłączony serwer daje komunikat i przycisk „Spróbuj ponownie”, nie pusty ekran.

#### T15 – Planer
- **Zależy od:** T14 (pełny test: T08)
- **Pliki:** `apps/mobile/app/(tabs)/index*`, `apps/mobile/app/journey*`, `apps/mobile/src/features/planner/**`
- **Zrób:** ekrany „Planuj” i „Szczegóły połączenia” według sekcji 6. Podpowiedzi przystanków z opóźnieniem 250 ms.
- **Gotowe, gdy:**
  - [ ] kroki 1–2 scenariusza działają bez logowania na prawdziwym API,
  - [ ] „brak połączeń” ma własny komunikat, inny niż błąd.

#### T16 – Odjazdy
- **Zależy od:** T14 (pełny test: T06, T13)
- **Pliki:** `apps/mobile/app/(tabs)/departures*`, `apps/mobile/src/features/departures/**`
- **Zrób:** najbliższe przystanki, wyszukiwarka, tablica odświeżana co 15 s, rozróżnienie: rozkład, na żywo, demo.
- **Gotowe, gdy:** 
  - [ ] krok 4 scenariusza działa,
  - [ ] bez danych na żywo tablica nadal pokazuje rozkład.

#### T17 – Konto w aplikacji
- **Zależy od:** T14 (pełny test: T09)
- **Pliki:** `apps/mobile/app/(tabs)/account*`, `apps/mobile/app/auth*`, `apps/mobile/src/features/auth/**`
- **Zrób:** rejestracja z niezaznaczonym domyślnie polem zgody, logowanie, wylogowanie, token w `expo-secure-store`. Robocze teksty regulaminu i polityki prywatności z wyraźnym nagłówkiem „Wersja robocza demo, bez konsultacji prawnej”. Informacja o danych ZTM. Mechanizm „dokończ po zalogowaniu”: akcja, która wymagała konta, wykonuje się po powrocie.
- **Gotowe, gdy:**
  - [ ] sesja przetrwa restart aplikacji,
  - [ ] odrzucony token (`401`) wylogowuje z komunikatem,
  - [ ] głos lub zgłoszenie rozpoczęte bez konta wykonuje się po rejestracji dokładnie raz.

#### T18 – Mapa i głosowanie
- **Zależy od:** T14, T17 (pełny test: T10, T11)
- **Pliki:** `apps/mobile/app/(tabs)/map*`, `apps/mobile/src/features/incidents/**`
- **Zrób:** pinezki, filtry kategorii i linii, karta szczegółów z głosami i czasem do wygaśnięcia, polling co 5 s tylko na widocznym ekranie. Zgłoszenia na tym samym przystanku nie mogą się zasłaniać (przesunięcie lub lista).
- **Gotowe, gdy:**
  - [ ] kroki 6–8 scenariusza działają na dwóch urządzeniach,
  - [ ] polling nie przesuwa mapy i nie zamyka otwartej karty,
  - [ ] podgląd działa bez konta.

#### T19 – Zgłaszanie w 2 dotknięciach
- **Zależy od:** T17, T18 (pełny test: T10, T11)
- **Pliki:** `apps/mobile/src/features/report/**`
- **Zrób:** przycisk i arkusz „Zgłoś” według sekcji 6. Podpowiedzi pobierane w tle, zanim użytkownik otworzy arkusz. Blokada podwójnego wysłania. Pasek „Cofnij” przez 10 s.
- **Gotowe, gdy:**
  - [ ] zalogowany użytkownik ze znaną lokalizacją wysyła zgłoszenie dokładnie 2 dotknięciami,
  - [ ] bez lokalizacji można wybrać przystanek ręcznie,
  - [ ] szybkie podwójne dotknięcie tworzy jedno zgłoszenie,
  - [ ] limit pokazuje komunikat z godziną.

#### T20 – Przypomnienie o bilecie
- **Zależy od:** T15, T18, T19
- **Pliki:** `apps/mobile/src/features/ticket/**` oraz miejsca wywołania
- **Zrób:** komponent z tekstem z sekcji 6 w trzech miejscach: „Rozpocznij podróż”, po zgłoszeniu kontroli, w karcie szczegółów kontroli. Bez linków do zakupu.
- **Gotowe, gdy:**
  - [ ] widać je we wszystkich trzech miejscach,
  - [ ] nie dokłada dotknięcia do procesu zgłaszania,
  - [ ] przejrzano wszystkie teksty aplikacji pod kątem sekcji 3.

#### T21 – Panel moderatora
- **Zależy od:** T02 (pełny test: T12)
- **Pliki:** `apps/admin/**`
- **Zrób:** logowanie, tabela zgłoszeń z filtrem statusu, autorem i liczbą głosów, „Usuń” oraz „Zablokuj / Odblokuj konto” z potwierdzeniem, odświeżanie co 5 s. Token w pamięci karty.
- **Gotowe, gdy:** 
  - [ ] krok 10 scenariusza działa,
  - [ ] konto bez roli admina widzi odmowę dostępu.

### F3 – spięcie

#### T22 – Dane startowe i reset
- **Zależy od:** T08, T12, T13
- **Pliki:** `scripts/demo-reset*`, `apps/api/src/db/seed*`
- **Zrób:** konta `ania@`, `bartek@`, `celina@` i `moderator@kanaralert.test` z hasłem z `SEED_PASSWORD`. Ok. 10 aktywnych zgłoszeń we wszystkich kategoriach, na prawdziwych liniach i przystankach, z czasem względem zegara. W tym jedno z dokładnie 2 odrzuceniami (krok 8). Ania ma czysty limit. Automatyczny reset przy starcie w trybie demo.
- **Gotowe, gdy:**
  - [ ] dwa resety z rzędu dają ten sam stan,
  - [ ] każda linia w seedzie faktycznie obsługuje swój przystanek,
  - [ ] reset nie działa przy `DEMO_MODE=0`.

#### T23 – Test dymny i obciążenie
- **Zależy od:** T22
- **Pliki:** `scripts/{smoke,load}*`
- **Zrób:** `npm run smoke` przechodzi scenariusz z sekcji 7 po HTTP na świeżym serwerze. Lekki test obciążenia: 50 równoległych klientów przez 60 s, mieszanka 70% zgłoszenia, 20% odjazdy, 10% planer.
- **Gotowe, gdy:**
  - [ ] smoke przechodzi dwa razy z rzędu,
  - [ ] test obciążenia: brak błędów 5xx, wyniki (p50, p95) w dzienniku. To pomiar na laptopie, nie dowód gotowości na pilotaż.

#### T26 – Wygląd: podstawy, Planuj i Odjazdy
- **Zależy od:** T15, T16, T19, T20
- **Pliki:** `apps/mobile/src/theme/**`, `apps/mobile/src/components/**`, `apps/mobile/app/(tabs)/_layout.tsx`, `apps/mobile/src/features/{planner,departures,stops}/**`
- **Zrób:** wdróż kierunek wizualny z sekcji 6 w motywie i wspólnych komponentach, a potem na ekranach Planuj, Szczegóły połączenia i Odjazdy. Bez zmian w API, nawigacji i działaniu.
- **Gotowe, gdy:**
  - [ ] kolory, pismo, odstępy i zaokrąglenia pochodzą z motywu, a niebieski nie jest już kolorem aplikacji,
  - [ ] na iPhonie 17e bez przewijania widać cały formularz Planuj i co najmniej jedno połączenie po wyszukaniu,
  - [ ] w wierszu odjazdu i połączenia najpierw widać godzinę lub minuty i linię, a długie nazwy nie rozpychają układu,
  - [ ] „Zgłoś” nie zasłania treści, której nie da się odsunąć przewijaniem,
  - [ ] kontrast AA, pola min. 48 px, układ działa z dużą czcionką,
  - [ ] zrzuty przed i po z symulatora obejrzał reviewer, a wszystkie dotychczasowe testy przechodzą.

#### T27 – Wygląd: panel moderatora
- **Zależy od:** T21
- **Pliki:** `apps/admin/**`
- **Zrób:** wdróż kierunek wizualny z sekcji 6 w panelu: logowanie, tabela, filtry, okna potwierdzenia, stany. Bez zmian w API i działaniu.
- **Gotowe, gdy:**
  - [ ] w tabeli od razu widać co, gdzie, od kiedy i kto zgłosił, a „Usuń” i „Zablokuj konto” nie dominują nad treścią,
  - [ ] układ działa przy szerokości 1280, 1024 i 390 px bez ucinania treści,
  - [ ] cała obsługa działa z klawiatury, fokus jest widoczny, kontrast AA,
  - [ ] krok 10 scenariusza nadal działa, a zrzuty przed i po obejrzał reviewer.

#### T28 – Wygląd: Mapa, Zgłoś i Konto
- **Zależy od:** T26
- **Pliki:** `apps/mobile/src/features/{incidents,report,ticket,auth}/**`, `apps/mobile/app/auth/**`
- **Zrób:** wdróż kierunek wizualny z sekcji 6 i komponenty z T26 na Mapie, karcie i liście zgłoszeń, w arkuszu „Zgłoś”, pasku „Cofnij”, przypomnieniu o bilecie, na Koncie, w logowaniu, rejestracji i dokumentach. Bez zmian w API, nawigacji i działaniu.
- **Gotowe, gdy:**
  - [ ] mapa zajmuje większość ekranu, a filtry mieszczą się w jednym rzędzie,
  - [ ] grupa zgłoszeń na mapie nie wygląda jak przycisk aplikacji, a pinezki dają się odróżnić bez koloru,
  - [ ] zgłoszenie nadal wymaga 2 dotknięć, a wszystkie 6 kategorii jest równorzędnych i widocznych bez przewijania na iPhonie 17e,
  - [ ] przypomnienie o bilecie jest całe widoczne w trzech miejscach z T20,
  - [ ] kontrast AA, pola min. 48 px, układ działa z dużą czcionką,
  - [ ] zrzuty przed i po z symulatora obejrzał reviewer, a wszystkie dotychczasowe testy przechodzą.

#### T29 – Demo jednym poleceniem
- **Zależy od:** T22, T23
- **Pliki:** `scripts/demo.ts`, `scripts/demo*.ts`, `package.json`, `.env.example`
- **Zrób:** `npm run demo` uruchamia na laptopie API i aplikację (Expo z kodem QR), a z opcją `--admin` także panel. Sam wykrywa adres IP w sieci lokalnej, przygotowuje brakującą konfigurację i dane, wypisuje konta demo. Bez nowych zależności.
- **Gotowe, gdy:**
  - [ ] na świeżym klonie po `npm ci` jedno polecenie doprowadza do działającego API i kodu QR, bez ręcznej edycji plików,
  - [ ] istniejący `.env` nie jest nadpisywany, a sekrety nie trafiają do repo,
  - [ ] po zmianie sieci aplikacja dostaje nowy adres IP bez edycji plików,
  - [ ] zajęty port, brak sieci i brak danych GTFS dają zrozumiały komunikat po polsku,
  - [ ] `Ctrl+C` zatrzymuje wszystko, żaden proces nie zostaje,
  - [ ] `.env.example` zawiera wszystkie obsługiwane zmienne, w tym `GTFS_RT_URL`.

#### T30 – Planuj: świeże położenie i godziny
- **Zależy od:** T26
- **Pliki:** `apps/mobile/src/features/planner/**` (bez `JourneyDetailsScreenView.tsx`), `apps/mobile/src/api/{useLocation,location}*`
- **Zrób:** „Moja lokalizacja” używa aktualnego położenia, a lista połączeń nie wprowadza w błąd, gdy użytkownik zostawi ją otwartą.
- **Gotowe, gdy:**
  - [ ] wyszukanie z „Moja lokalizacja” po przemieszczeniu się używa nowego położenia, a słaby GPS nie blokuje wyszukiwania na długo,
  - [ ] połączenie, które już odjechało, jest wyraźnie oznaczone, a nowe wyszukiwanie „od teraz” wymaga jednego dotknięcia,
  - [ ] wyniki nie podmieniają się same pod palcem po powrocie sieci lub aplikacji,
  - [ ] współrzędne nadal nie trafiają do adresu URL, kluczy zapytań ani logów,
  - [ ] nowa logika ma testy z zegarem podawanym z zewnątrz.

#### T31 – Mapa i Zgłoś: aktualny przystanek i przypomnienie
- **Zależy od:** T28
- **Pliki:** `apps/mobile/src/features/{report,incidents,ticket}/**`
- **Zrób:** Zgłoszenie zawsze dotyczy miejsca, w którym użytkownik jest teraz, a podgląd kontroli zawsze ma przypomnienie o bilecie.
- **Gotowe, gdy:**
  - [ ] arkusz „Zgłoś” zostawiony otwarty odświeża podpowiedziany przystanek, a wyboru zrobionego ręcznie nie zmienia,
  - [ ] dotknięcie kafelka nie wysyła po cichu nieaktualnego przystanku; świeża podpowiedź to nadal 2 dotknięcia,
  - [ ] lista zgłoszeń i lista przystanku z co najmniej jedną kontrolą pokazują przypomnienie o bilecie raz, w całości (sekcja 3, punkt 1),
  - [ ] zmiana filtra i logowanie nie pokazują na chwilę „Brak aktywnych zgłoszeń”, gdy zgłoszenia są,
  - [ ] włączony filtr linii nie jest pokazany dwa razy,
  - [ ] nowa logika ma testy.

#### T32 – Planer: przewidywane godziny (API)
- **Zależy od:** T13, T25
- **Pliki:** `apps/api/src/{planner,rt}/**`, `apps/api/src/gtfs/departures*`, `apps/api/src/app.ts`, `packages/shared/src/{contracts,mocks}*`, dane testowe w `apps/mobile`, które przestaną się kompilować
- **Zrób:** `POST /v1/plan` szuka połączeń na przewidywanych godzinach (sekcja 5, „Opóźnienia i zgłoszenia w planerze”), a nie dolicza opóźnienia do gotowego wyniku. Odcinek przejazdu dostaje godziny rozkładowe, opóźnienie, informację, czy są dane na żywo, i odnośnik do kursu. Nowy `POST /v1/plan/refresh` przyjmuje do 5 połączeń jako listy odnośników do kursów i zwraca ich aktualne godziny oraz pierwszą przesiadkę, na którą już się nie zdąży.
- **Gotowe, gdy:**
  - [ ] planer proponuje spóźniony kurs, który rozkładowo już odjechał, a jeszcze nie dojechał na przystanek, i nie proponuje kursu, który już ten przystanek minął lub został odwołany,
  - [ ] przesiadka, na którą przez opóźnienie nie da się zdążyć, nie jest proponowana, a przesiadka możliwa dzięki opóźnieniu jest,
  - [ ] niezależne przeszukanie na pełnym GTFS z opóźnieniami (min. 500 zapytań) nie znajduje lepszego wyniku niż planer, także gdy kursy tej samej linii się wyprzedzają,
  - [ ] zapytanie na jutro nie używa dzisiejszych opóźnień, a przy `RT_MODE=off` wyniki są takie jak przed zmianą,
  - [ ] ten sam kurs ma w Odjazdach i w planerze te same godziny,
  - [ ] `id` połączenia nie zmienia się, gdy zmieni się opóźnienie,
  - [ ] zmiana opóźnień co 30 s nie blokuje API, a p95 zapytania pozostaje poniżej 300 ms,
  - [ ] sprawdzone też w trybie `live` na prawdziwym `trip_updates.pb` i archiwum z tego samego dnia, a liczba dopasowanych kursów jest w dzienniku.

#### T33 – Planer: awarie i objazdy ze zgłoszeń (API)
- **Zależy od:** T32
- **Pliki:** `apps/api/src/{planner,rt}/**`, `apps/api/src/incidents/{service,suggest}*`, `apps/api/src/app.ts`, `packages/shared/src/{contracts,mocks}*`, dane testowe w `apps/mobile`, które przestaną się kompilować
- **Zrób:** połączenia z `/v1/plan` i `/v1/plan/refresh` mają listę utrudnień ze zgłoszeń, a potwierdzone utrudnienie zmienia wyniki według reguł z sekcji 5.
- **Gotowe, gdy:**
  - [ ] test dowodzi, że `ticket_control` nie zmienia niczego w odpowiedzi planera: ani wyników, ani kolejności, ani utrudnień,
  - [ ] niepotwierdzona awaria daje samo ostrzeżenie, a potwierdzona przesuwa połączenie za te bez utrudnień i dokłada objazd, jeśli istnieje,
  - [ ] zgłoszenie na innej linii, na części trasy, której kurs do wysiadania nie przejeżdża, wygasłe, odrzucone, usunięte lub wycofane nie ma wpływu,
  - [ ] nowe zgłoszenie działa od następnego zapytania, bez restartu,
  - [ ] pojazd czekający na pętli nie „odjeżdża” przed czasem: ujemne opóźnienie na pierwszym przystanku kursu to 0 także wtedy, gdy ma on `stop_sequence` większe niż 0 (w danych z 2026-12-29 np. −741 s), tak samo w planerze, odświeżaniu, Odjazdach i podpowiedziach,
  - [ ] odpowiedź nie ujawnia autora zgłoszenia, a p95 zapytania pozostaje poniżej 300 ms.

#### T35 – Mapa: moja trasa
- **Zależy od:** T30, T31
- **Pliki:** `apps/mobile/src/features/{journey,incidents,ticket}/**`, `apps/mobile/src/features/planner/{JourneyDetailsScreenView,JourneyStartSection,JourneyMap,lineStyle,mapRegion}*`, `packages/shared/src/texts.ts`
- **Zrób:** „Rozpocznij podróż” zapamiętuje połączenie i otwiera Mapę z narysowaną trasą. Domyślnie widać tylko zgłoszenia z mojej trasy, a przełącznik „Moja trasa” / „Wszystko” pokazuje całą resztę.
- **Gotowe, gdy:**
  - [ ] na zakładce Mapa widać przebieg wszystkich odcinków w kolorach linii, dojścia piesze, miejsca wsiadania, przesiadek i wysiadania,
  - [ ] „Moja trasa” pokazuje zgłoszenia na liniach, którymi jadę, oraz zgłoszenia bez linii na przystankach mojej trasy, i mówi, ile zgłoszeń jest poza nią,
  - [ ] „Wszystko” pokazuje wszystkie zgłoszenia, a trasa zostaje; przełączenie działa od razu, także w widoku listy i bez sieci,
  - [ ] mapa dopasowuje się do trasy raz po rozpoczęciu i nie przesuwa się sama przy odświeżaniu,
  - [ ] widać cel, godzinę przyjazdu i „Zakończ”; po zakończeniu Mapa wygląda jak wcześniej, a zapomniana podróż kończy się sama,
  - [ ] przypomnienie o bilecie nadal pojawia się po rozpoczęciu podróży i przy kontrolach (sekcja 3, punkt 1),
  - [ ] trasa nie trafia do URL, logów ani pamięci trwałej,
  - [ ] kontrast AA, pola min. 48 px, układ działa z dużą czcionką, zrzuty z symulatora obejrzał reviewer.

#### T34 – Planuj i podróż: godziny na żywo
- **Zależy od:** T33, T35
- **Pliki:** `apps/mobile/src/features/{planner,journey}/**`, `apps/mobile/src/features/incidents/MapScreenView.tsx`, `apps/mobile/src/api/**`, `packages/shared/src/texts.ts`
- **Zrób:** lista połączeń, szczegóły i trwająca podróż pokazują przewidywane godziny, różnicę względem rozkładu i utrudnienia. Godziny odświeżają się same.
- **Gotowe, gdy:**
  - [ ] największa jest godzina przewidywana, a opóźnienie i godzina rozkładowa są obok; oznaczenia „na żywo”, „demo” i „rozkład” jak w Odjazdach,
  - [ ] połączenie, w którym część przejazdu jest tylko z rozkładu, nie udaje danych na żywo,
  - [ ] godziny odświeżają się co 30 s na widocznym ekranie, w miejscu: kolejność połączeń nie zmienia się pod palcem,
  - [ ] gdy przez opóźnienie nie zdąży się na przesiadkę, aplikacja mówi to wprost i jednym dotknięciem szuka nowego połączenia,
  - [ ] ostrzeżenie mówi, co i gdzie zgłoszono na linii, a teksty są neutralne (sekcja 3),
  - [ ] brak sieci zostawia ostatnie godziny z informacją, z kiedy są,
  - [ ] nowa logika ma testy z zegarem podawanym z zewnątrz, zrzuty z symulatora obejrzał reviewer.

#### T37 – Tryb live na prawdziwych danych ZTM
- **Zależy od:** T29, T33
- **Pliki:** `scripts/{demo,live}*`, `apps/api/src/{config,server}.ts`, `apps/api/src/db/{seed,liveAccounts}*`, `apps/api/src/rt/**`, `.gitignore`, `.env.example`
- **Zrób:** `npm run demo -- --live` (także z `--admin`) pobiera archiwum obowiązujące dziś, importuje je do osobnej bazy i uruchamia API z danymi na żywo.
- **Gotowe, gdy:**
  - [ ] jedno polecenie na czystym repo kończy się działającą aplikacją: `/v1/config` ma `demoMode: false`, `demoLocation: null` i zakres dat obejmujący dziś, a Odjazdy i planer mają `realtime: true`,
  - [ ] archiwum wybierane jest po dacie w Warszawie, a gdy pasuje kilka, bierzemy to z najpóźniejszym początkiem; zakres jest potwierdzony w środku pliku; pobrany plik jest używany ponownie, a nowy pobierany dopiero wtedy, gdy stary nie obejmuje dziś lub ZTM wydał nowszy na dziś,
  - [ ] terminal pokazuje, do kiedy ważny jest rozkład i ile kursów na żywo pasuje do niego; mniej niż 80% daje ostrzeżenie, a po końcu ważności terminal prosi o ponowne uruchomienie,
  - [ ] brak internetu, zmiana strony ZTM lub uszkodzony plik dają zrozumiały komunikat; gdy zapisany rozkład obejmuje dziś, aplikacja startuje z nim,
  - [ ] konta z seeda są zakładane raz, bez zmyślonych zgłoszeń i głosów; konta, zgłoszenia i głosy ludzi przetrwają ponowne uruchomienie i wymianę rozkładu,
  - [ ] `npm run demo` bez `--live` działa jak dotąd: ta sama baza, zegar, zgłoszenia i brak zapytań do internetu, także po wcześniejszym użyciu `--live`,
  - [ ] testy nie łączą się z internetem.

#### T38 – Przypomnienia o wyjściu: logika i powiadomienia
- **Zależy od:** T35
- **Pliki:** `apps/mobile/src/features/reminders/**`, `apps/mobile/app.json`, `apps/mobile/package.json`, `package-lock.json`
- **Zrób:** samodzielny moduł, który z rozpoczętego połączenia wylicza, kiedy trzeba wyjść i kiedy odjeżdża pierwszy pojazd, oraz planuje, podmienia i kasuje lokalne powiadomienia. Bez podłączania do ekranów (robi to T39).
- **Gotowe, gdy:**
  - [ ] czysta funkcja zwraca listę przypomnień: od razu po starcie („Wyjdź o 15:37 · 13 o 15:42, Politechnika”), 5 min przed wyjściem, w chwili wyjścia z zapasem 2 min i 2 min przed odjazdem; chwile, które minęły, są pomijane, a bliskie sobie łączone,
  - [ ] czas wyjścia uwzględnia dojście piesze z połączenia, a gdy go nie ma, podany z zewnątrz czas dojścia na przystanek,
  - [ ] godziny są przewidywane, a opóźnienie („+4 min”) i godzina danych są w treści; dane z samego rozkładu nie udają danych na żywo,
  - [ ] zmiana godziny o co najmniej minutę podmienia zaplanowane przypomnienia bez duplikatów; opóźnienie lub odwołany kurs daje jedno powiadomienie, a nie serię,
  - [ ] działa z zegarem demo: powiadomienie przychodzi po właściwym czasie rzeczywistym,
  - [ ] brak zgody lub błąd systemu nie psuje aplikacji; o zgodę moduł pyta dopiero na wywołanie,
  - [ ] zakończenie podróży kasuje zaplanowane i widoczne przypomnienia, także te, które zostały po zamknięciu aplikacji,
  - [ ] testy z zegarem z zewnątrz i atrapą powiadomień; aplikacja nadal działa w Expo Go.

#### T39 – Podróż: kiedy wyjść i przypomnienia
- **Zależy od:** T34, T38
- **Pliki:** `apps/mobile/src/features/{journey,reminders,planner}/**`, `apps/mobile/src/features/incidents/MapScreenView.tsx`, `apps/mobile/app/_layout.tsx`, `packages/shared/src/texts.ts`
- **Zrób:** „Rozpocznij podróż” włącza przypomnienia z T38, a pasek podróży pokazuje to samo odliczanie: „Wyjdź za 6 min”, potem „13 za 4 min”, razem z opóźnieniem.
- **Gotowe, gdy:**
  - [ ] po rozpoczęciu podróży na ekranie blokady widać, o której wyjść i o której odjeżdża pierwszy pojazd (**potwierdza człowiek na telefonie**),
  - [ ] pytanie o zgodę pojawia się po „Rozpocznij podróż” z jednym zdaniem wyjaśnienia; odmowa niczego nie blokuje i nie powoduje kolejnych pytań,
  - [ ] gdy połączenie zaczyna się na przystanku, a położenie jest znane, czas wyjścia liczy dojście z miejsca, w którym jestem; położenie nie opuszcza telefonu,
  - [ ] każde odświeżenie godzin aktualizuje pasek i przypomnienia, a nowe opóźnienie, odwołany kurs lub stracona przesiadka są widoczne od razu,
  - [ ] „Zakończ”, samoczynny koniec i rozpoczęcie innej podróży kasują stare przypomnienia,
  - [ ] przypomnienia można wyłączyć jednym dotknięciem w trakcie podróży,
  - [ ] teksty neutralne (sekcja 3), pola min. 48 px, duża czcionka działa, zrzuty z symulatora obejrzał reviewer.

#### T40 – Dane startowe i smoke: opóźnienia i objazd
- **Zależy od:** T33, T37
- **Pliki:** `scripts/smoke*`, `apps/api/src/db/seed*`
- **Zrób:** smoke obejmuje opóźnienia w planerze i utrudnienia. W danych startowych jest potwierdzona awaria, na której widać objazd, i nie psuje ona kroków 1–2.
- **Gotowe, gdy:**
  - [ ] smoke przechodzi dwa razy z rzędu i sprawdza opóźnione połączenie, `/v1/plan/refresh` oraz objazd potwierdzonej awarii,
  - [ ] smoke sprawdza, że zgłoszenie kontroli nie zmienia wyniku planera,
  - [ ] kroki 1–10 z sekcji 7 nadal działają na danych startowych.

#### T36 – Domknięcie: scenariusz i README
- **Zależy od:** T34, T37, T39, T40
- **Pliki:** `README.md`, sekcja 7 tego pliku, `scripts/smoke*` (tylko numeracja i nazwy kroków)
- **Zrób:** scenariusz demo i README obejmują opóźnienia w planerze, utrudnienia, trasę na Mapie i przypomnienia o wyjściu. README opisuje też tryb live i jego ograniczenia.
- **Gotowe, gdy:**
  - [ ] sekcja 7, README i smoke mówią to samo, a ograniczenia opisują, skąd biorą się godziny, kiedy mogą być niedokładne i czego przypomnienia nie pokażą przy zablokowanym telefonie,
  - [ ] całość przeszła w symulatorze na `npm run demo`.

#### T24 – Próba generalna i README
- **Zależy od:** T15, T16, T19, T20, T21, T23, T25, T26, T27, T28, T29, T30, T31, T36
- **Pliki:** `README.md`, poprawki błędów w dowolnym miejscu
- **Zrób:** README: instalacja od zera, uruchomienie, adres IP i hotspot, konta, scenariusz, typowe problemy, znane ograniczenia. Przejście scenariusza na prawdziwych urządzeniach.
- **Gotowe, gdy:**
  - [ ] osoba spoza projektu uruchomi demo z samego README,
  - [ ] scenariusz z sekcji 7 przeszedł dwa razy z rzędu na urządzeniach (**potwierdza człowiek**),
  - [ ] istnieje nagranie ekranu jako plan awaryjny (robi człowiek).

---

## 9. Tablica statusów

Statusy: `TODO` · `WIP` · `BLOCKED` · `DONE`

| ID | Zadanie | Zależy od | Status | Kto |
|---|---|---|---|---|
| T01 | Szkielet repo | – | DONE | człowiek |
| T02 | Kontrakty i mocki | T01 | DONE | Gemini / Claude |
| T03 | Archiwum GTFS | – | DONE | Gemini / Claude |
| T04 | Rdzeń API | T02 | DONE | Gemini / Claude |
| T05 | Import GTFS | T03, T04 | DONE | Gemini / Claude |
| T06 | Przystanki, odjazdy | T05 | DONE | Gemini / Claude |
| T07 | Silnik RAPTOR | T05 | DONE | Gemini / Claude |
| T08 | Endpoint planera | T06, T07 | DONE | Gemini / Claude |
| T09 | Konta | T04 | DONE | Gemini / Claude |
| T10 | Zgłoszenia | T06, T09 | DONE | Gemini / Claude |
| T11 | Głosy, wygasanie, limit | T10 | DONE | Gemini / Claude |
| T12 | API moderatora | T11 | DONE | Gemini / Claude |
| T13 | GTFS-RT | T06 | DONE | Gemini / Claude |
| T14 | Szkielet aplikacji | T02 | DONE | Gemini / Claude |
| T15 | Planer (ekran) | T14 | DONE | Gemini / Claude |
| T16 | Odjazdy (ekran) | T14 | DONE | Gemini / Claude |
| T17 | Konto (ekran) | T14 | DONE | Gemini / Claude |
| T18 | Mapa i głosowanie | T14, T17 | DONE | człowiek |
| T19 | Zgłaszanie | T17, T18 | DONE | człowiek |
| T20 | Przypomnienie o bilecie | T15, T18, T19 | DONE | człowiek |
| T21 | Panel moderatora | T02 | DONE | Gemini / Claude |
| T22 | Seed i reset | T08, T12, T13 | DONE | Gemini / Claude |
| T23 | Smoke i obciążenie | T22 | DONE | Gemini / Claude |
| T24 | Próba generalna | T15, T16, T19, T20, T21, T23, T25, T26, T27, T28, T29, T30, T31, T36 | BLOCKED | Gemini / Claude |
| T25 | Planer: najpóźniejsze wyjście | T08 | DONE | Gemini / Claude |
| T26 | Wygląd: podstawy, Planuj, Odjazdy | T15, T16, T19, T20 | DONE | Gemini / Claude |
| T27 | Wygląd: panel moderatora | T21 | DONE | Gemini / Claude |
| T28 | Wygląd: Mapa, Zgłoś, Konto | T26 | DONE | Gemini / Claude |
| T29 | Demo jednym poleceniem | T22, T23 | DONE | Gemini / Claude |
| T30 | Planuj: świeże położenie i godziny | T26 | DONE | Gemini / Claude |
| T31 | Mapa i Zgłoś: aktualny przystanek | T28 | DONE | Gemini / Claude |
| T32 | Planer: przewidywane godziny (API) | T13, T25 | DONE | Gemini / Claude |
| T33 | Planer: awarie i objazdy (API) | T32 | DONE | Gemini / Claude |
| T34 | Planuj i podróż: godziny na żywo | T33, T35 | DONE | Gemini / Claude |
| T35 | Mapa: moja trasa | T30, T31 | DONE | Gemini / Claude |
| T36 | Domknięcie: scenariusz, README | T34, T37, T39, T40 | TODO | |
| T37 | Tryb live na prawdziwych danych ZTM | T29, T33 | DONE | Gemini / Claude |
| T38 | Przypomnienia o wyjściu: logika i powiadomienia | T35 | DONE | człowiek |
| T39 | Podróż: kiedy wyjść i przypomnienia | T34, T38 | TODO | |
| T40 | Dane startowe i smoke: opóźnienia i objazd | T33, T37 | DONE | Gemini / Claude |

„Pełny test: Txx” przy zadaniach F2 oznacza: zacznij na mockach, ale `DONE` ustaw dopiero po sprawdzeniu na prawdziwym API z tych zadań.

**Jeśli brakuje czasu, tnij w tej kolejności:** test obciążenia (część T23) → T13 (zostaje sam rozkład) → T16. Nie tnij T11, T12, T20 ani T21, bo odpowiadają na główne ryzyka: fałszywe zgłoszenia i zarzut zachęcania do jazdy bez biletu.

---

## 10. Po demo (nie rób bez polecenia człowieka)

- Licznik na żywo na ekranie blokady (Live Activity) i opóźnienia przy zablokowanym telefonie: wymagają własnej kompilacji aplikacji zamiast Expo Go oraz push.
- US 8 push · US 10 reputacja · US 5 ulubione · logowanie Google/Apple (reszta US 15)
- Przed pilotażem: usuwanie konta, reset hasła, weryfikacja e-maila, HTTPS i hosting, automatyczny wybór archiwum GTFS, konsultacja prawna, pełne testy obciążeniowe.

---

## 11. Dziennik (dopisuj na końcu, nie kasuj)

Szablon:
```
### RRRR-MM-DD · Txx · kto
Zrobione: …
Sprawdzone: polecenie → wynik
Odstępstwa od planu: … (albo „brak”)
Następny agent musi wiedzieć: …
```

### 2026-12-22 · start
Zrobione: backlog powstał z arkusza zespołu (karta projektu, interesariusze, ryzyka, product backlog, MVP, kamienie milowe).
Sprawdzone: adresy i nazwy plików GTFS na stronie ZTM. **Zawartości archiwum nie otwierano**, robi to T03.
Następny agent musi wiedzieć: stos technologiczny, reguły liczbowe i układ ekranów to decyzje na potrzeby demo, nie ustalenia zespołu.

### 2026-12-22 · T01 · Gemini, review: Claude
Zrobione: monorepo npm workspaces (`@kanaralert/shared`, `api`, `mobile`, `admin`) z TypeScript strict, ESLint, Prettier, Vitest i `.env.example`; Fastify z `GET /health`, pusta strona Vite + React i jeden ekran Expo SDK 58.
Sprawdzone: `npm ci && npm run check` w worktree → 0; czysta kopia z indeksu: `npm install && npm run check` → 0; `npm run dev:api` (PORT=3917) → `/health` 200; `npm run dev:admin` → 200, tytuł panelu (port 5174, bo 5173 zajęty); mobile `npm run dev -- --port 8917` w `apps/mobile` z CI=1 (8081 zajęty) → paczki iOS i Android HTTP 200, `exposdk:58.0.0`; `npx expo-doctor` → 20/20. DO SPRAWDZENIA PRZEZ CZŁOWIEKA: otwarcie w Expo Go na telefonie demo (`npm run dev:mobile`, zeskanować QR, ma być napis „KanarAlert” bez błędów).
Odstępstwa od planu: `platforms: ["ios","android"]` w `app.json` (brak wersji web dla pasażera); TypeScript `~5.9.3` zamiast 7.x (ograniczenie `typescript-eslint`).
Następny agent musi wiedzieć: `@kanaralert/shared` eksportuje wprost pliki `.ts`, bez kroku build; pakiety natywne tylko przez `npx expo install`; API nie wczytuje jeszcze `.env` (bierze `PORT` ze środowiska, konfiguracja w T04); `npm ci` zgłasza 13 podatności w zależnościach (2 moderate, 11 high), nie były analizowane; reguła lint na `Date.now()` dojdzie w T04.

### 2026-12-22 · T03 · Gemini, review: Claude
Zrobione: Dodano archiwum `data/gtfs/20261215_20261223.zip` i notatki `docs/gtfs-notatki.md`; poprawiono pułapki w sekcji 5 backlogu według danych.
Sprawdzone: `npm ci && npm run check` (przechodzi, 2 testy); `unzip -t` bez błędów; SHA-256 archiwum zgodny z plikiem pobranym ponownie ze strony ZTM; `DEMO_NOW` (2026-12-16): aktywny `service_id` 1, 12103 kursy, 16928 odjazdów 15:30–16:30 (bez `pickup_type = 1` i ostatnich przystanków); liczby z notatek potwierdzone własnym skryptem.
Odstępstwa od planu: brak
Następny agent musi wiedzieć: Wszystkie pliki mają BOM i CRLF, potrzebny parser CSV; godziny sięgają `30:32:00`; `calendar_dates.txt` jest pusty, ale T05 ma obsługiwać wyjątki; brak `transfers.txt` i `shape_dist_traveled`; T06 musi pomijać ostatni przystanek kursu niezależnie od `pickup_type`; `pickup_type`/`drop_off_type` = 3 nie jest zakazem. Szczegóły w `docs/gtfs-notatki.md`.

### 2026-12-22 · T02 · Gemini, review: Claude
Zrobione: `packages/shared`: schematy Zod i typy dla sekcji 5, kategorie, teksty i kody błędów, `haversine`, mocki wszystkich 11 endpointów publicznych (`PUBLIC_ENDPOINT_MOCKS`); nowa zależność `zod` 4.
Sprawdzone: `npm ci && npm run check` → 0 (14/14 testów); tymczasowy import `Incident`, `IncidentSchema`, `mockIncidentDetail` w `api`, `mobile`, `admin` + `tsc --noEmit` → 0 w każdym; test pada po celowym zepsuciu mocka i po usunięciu mocka `login`; `npx expo export` (iOS i Android) → 0.
Odstępstwa od planu: hasło przy rejestracji ma też górny limit 128 znaków; doprecyzowane to, czego sekcja 5 nie określa: `limit` w query (stops 10, maks. 50; departures 20, maks. 100), `radiusM` maks. 5000, `gtfs.validFrom/validTo` jako `YYYY-MM-DD`.
Następny agent musi wiedzieć: `IncidentSchema` to `strictObject`, więc nadmiarowe pola (np. `author`) są błędem; czasy kategorii to `CATEGORIES[].ttlS` w sekundach, a `icon` to symboliczna nazwa do zmapowania w UI; mocki nie są prawdziwym rozkładem ZTM; nowy publiczny endpoint trzeba dopisać do `EXPECTED_PUBLIC_ENDPOINT_KEYS` i `MOCK_SCHEMAS` w teście.

### 2026-12-22 · T01 · człowiek
Zrobione: człowiek otworzył aplikację w Expo Go na telefonie i widzi napis „KanarAlert”. To zamyka punkt T01 oznaczony „do sprawdzenia przez człowieka”.
Następny agent musi wiedzieć: Expo Go na telefonie obsługuje SDK 58, nie zmieniaj wersji SDK. Telefon łączył się z laptopem przez hotspot.

### 2026-12-22 · T04 · Gemini, review: Claude
Zrobione: rdzeń API w `apps/api`: konfiguracja z walidacją (`.env` z katalogu głównego), zegar demo/systemowy/ręczny, SQLite z migracją `001_init.sql`, jednolite błędy, CORS dla lokalnych adresów panelu, logi bez body, tokenów i query, `GET /v1/config`, reguła lint na `Date.now()` i `new Date()`; w kontraktach nowy kod `INTERNAL` (500), dopisany też w sekcji 5.
Sprawdzone: `npm ci && npm run check` → 0 (30/30 testów, w tym start i upływ zegara demo, `400 VALIDATION` i schemat `/v1/config`); `npm run dev:api` z tymczasową bazą → nasłuch `*:PORT`, `serverTime` płynie od `DEMO_NOW`, zły JSON → `400 VALIDATION`, logi bez query i tokenu, CORS tylko dla localhost; bez `JWT_SECRET` czytelny błąd; próbka lint → 2 błędy; daty GTFS i położenie ronda Kaponiera zgodne z archiwum.
Odstępstwa od planu: zmiana w `packages/shared` (kod `INTERNAL`); dodatkowa opcjonalna zmienna `TERMS_VERSION`; metadane GTFS w `apps/api/src/db/gtfsMeta.ts` są na razie wpisane na stałe.
Następny agent musi wiedzieć: `buildApp({ config, clock, db, logger?, getGtfsMeta? })`; w testach `openDatabase(':memory:')`, `runMigrations(db)`, `createManualClock`; błędy przez `new AppError(code, message?, { retryAt })`, walidacja przez `parseOrThrow` lub `Schema.parse`; T05 ma zastąpić stałe w `getGtfsMeta` odczytem z tabel `gtfs_*`; znana luka: błędnie zakodowana ścieżka (np. `/%zz`) dostaje domyślną odpowiedź Fastify `FST_ERR_BAD_URL` zamiast formatu `VALIDATION`.

### 2026-12-22 · T09 · Gemini, review: Claude
Zrobione: konta w `apps/api/src/auth/**`: `POST /v1/auth/register`, `POST /v1/auth/login`, `GET /v1/auth/me`, hasła `scrypt`, JWT HS256 na 7 dni (tylko `sub`, `iat`, `exp`), guardy `optionalUser`, `requireUser`, `requireActiveUser`, `requireAdmin`.
Sprawdzone: `npm ci && npm run check` → 0 (40/40 testów); na tymczasowym serwerze (PORT=3941) `curl`: rejestracja z `acceptTerms: false` i bez tego pola → 400; złe hasło i nieznany e-mail → identyczne 401 o zbliżonym czasie (ok. 31 ms); rejestracja 201, `me` 200, duplikat o innej wielkości liter → 409; w logu serwera brak haseł, hasha i tokenu.
Odstępstwa od planu: trasy podpięte w `apps/api/src/app.ts`; nowa zależność `jose` w `apps/api`.
Następny agent musi wiedzieć: guardy wywołuje się w handlerze (`await requireActiveUser(request)`), nie jako `preHandler`; `requireUser` przepuszcza zablokowane konto, więc zapisy w T10/T11 muszą używać `requireActiveUser` (403 `BLOCKED`); `optionalUser` z błędnym tokenem daje 401, nie gościa; `hashPassword` jest gotowe dla seeda (T22).

### 2026-12-22 · T05 · Gemini, review: Claude
Zrobione: strumieniowy import GTFS (ZIP → tabele `gtfs_*`, migracja `002_gtfs.sql`) w jednej transakcji, grupy przystanków, aktywne `service_id`, czasy w sekundach; `npm run gtfs:import` (nie wymaga `JWT_SECRET`); `getGtfsMeta` czyta `gtfs_meta`; zmyślony mini-GTFS i testy.
Sprawdzone: `npm ci && npm run check` → 0 (53/53); testy GTFS także przy TZ=UTC, Pacific/Kiritimati i America/Los_Angeles; dwa razy `npm run gtfs:import` na `20261215_20261223.zip` bez `JWT_SECRET` (ok. 7 s, ok. 225 MiB RSS) → identyczna suma SHA-256 wszystkich tabel `gtfs_*`; liczby wierszy zgodne z `docs/gtfs-notatki.md`, 12103 kursy w środę 2026-12-16, maks. czas 109920 s, 4 nazwy rozbite na po 2 grupy; testy BOM, cudzysłowów, `25:10:00`, dwóch odległych przystanków i rollbacku przechodzą.
Odstępstwa od planu: nowe zależności `yauzl` (oraz dev: `yazl` i typy); dodatkowa tabela `gtfs_stop_group_lines`; poza `gtfs/import*` zmienione `config.ts` (`loadGtfsImportConfig`), `db/gtfsMeta.ts`, `db/index.ts`, `db/db.test.ts` i skrypty w `package.json`.
Następny agent musi wiedzieć: grupy przystanków to składowe spójne (łańcuch A–B–C co ≤ 500 m daje jedną grupę); id grupy zależy od nazwy i zestawu `stop_id`; funkcje czasu i kalendarza oraz `importGtfsFromZip` są eksportowane z `gtfs/import.ts`, mini-GTFS z `gtfs/importTestHelpers.ts`; import nie sprawdza spójności referencji ani tego, czy wymagane pliki mają wiersze (puste `stops.txt` zastąpiłoby dane pustymi); import trzyma transakcję zapisu przez kilka sekund na przekazanym połączeniu, więc nie uruchamiaj go na połączeniu obsługującym żądania (T22).

### 2026-12-22 · T14 · Gemini, review: Claude
Zrobione: Szkielet aplikacji: cztery zakładki (Planuj, Mapa, Odjazdy, Konto), jasny motyw, klient API z walidacją Zod i obsługą błędów, tryb mock, przesunięcie zegara z /v1/config, hook lokalizacji (z demoLocation), komponenty stanów i pasek „Brak połączenia”.
Sprawdzone: npm ci && npm run check → 82/82 testów, typecheck, lint i format bez błędów; expo-doctor → 20/20; symulator iPhone 17e z Expo Go: mocki bez backendu działają; przy wyłączonym serwerze jest baner, błąd i „Spróbuj ponownie”; po włączeniu serwera testowego (tylko /v1/config) aplikacja sama wraca; po odebraniu zgody na lokalizację i przy demoLocation=null zakładki Planuj, Mapa i Konto pokazują komunikat i nie są zablokowane. VoiceOver nie był uruchamiany.
Odstępstwa od planu: dodany apps/mobile/.env.example; hook lokalizacji leży w apps/mobile/src/api/ zamiast src/hooks/; teksty UI w packages/shared/src/texts.ts.
Następny agent musi wiedzieć: zmienne EXPO_PUBLIC_* Expo czyta tylko z apps/mobile/.env. Przy zapytaniach używaj useStickyQueryState, czasu appClock, lokalizacji useLocation(), stanów z src/components; T17 podpina token przez useApi().setTokenProvider. Do sprawdzenia na iPhonie z VoiceOver (przy okazji, np. w T24): na ekranie błędu i w banerze „Spróbuj ponownie” ma być osobnym, aktywowalnym elementem.

### 2026-12-22 · T06 · Gemini, review: Claude
Zrobione: endpointy `GET /v1/stops`, `POST /v1/stops/nearby`, `GET /v1/stops/:groupId/departures` i `GET /v1/lines`; opcjonalny hook opóźnień `getDelay` dla T13; błędnie zakodowana ścieżka zwraca teraz `400 VALIDATION`.
Sprawdzone: `npm ci && npm run check` → 0 (97/97); na pełnym GTFS: `sroda`, `SRODA`, `środa` → Środa Wielkopolska, `PIATKOWSKA` → Piątkowska; odjazdy z Ronda Kaponiera po 15:30 (pierwsze 8) i od 00:05 do 00:30 po północy (16 pozycji) zgodne z surowym ZIP; `getDelay: () => null` daje to samo co brak hooka (840 przypadków, 40 najgęstszych grup, 0 różnic); wszystkie zmierzone odpowiedzi < 200 ms (odjazdy maks. ok. 19 ms, pierwsze wyszukiwanie po starcie ok. 47 ms).
Odstępstwa od planu: poza plikami zadania zmieniony `apps/api/src/app.ts` (rejestracja tras, `getDelay` w `BuildAppOptions`, `frameworkErrors` dla luki z T04).
Następny agent musi wiedzieć: T13 wpina opóźnienia przez `buildApp({ getDelay })`; z hookiem odjazdy cofają się najwyżej o 3600 s, a okno przyszłe ma zapas `max(2×limit, limit+50)` wierszy na dzień, więc przy dużych opóźnieniach na gęstych węzłach kolejność na końcu listy może być przybliżona. `GET /v1/lines` zwraca kolory `#RRGGBB`, część linii jest biała (`#FFFFFF`), więc UI potrzebuje obramowania.

### 2026-12-22 · T07 · Gemini, review: Claude
Zrobione: silnik RAPTOR w `apps/api/src/planner/**` (wzorce FIFO, maks. 3 przesiadki, dojścia piesze, zbiór Pareto, rekonstrukcja odcinków); w rundzie 2 poprawiony wybór przystanku wsiadania.
Sprawdzone: `npm ci && npm run check` (112/112); niezależne przeszukiwanie z tabel `gtfs_*` na pełnym archiwum (2026-12-16, -19, -21, po 700 zapytań): 0 różnic w (przesiadki, przyjazd) i 0 niespójnych odcinków, maks. 36 ms; `benchmark.ts`: 200 zapytań, p95 2 ms, maks. 14 ms; oba przykłady z rundy 1 poprawione; 1000 zapytań punkt-punkt bez zbędnych dojść i przejść; po wyłączeniu poprawki nie przechodzą 3 testy.
Odstępstwa od planu: brak.
Następny agent musi wiedzieć: T08: `loadPlannerGraphFromDb(db, data)` ładuje jeden dzień (z kursami D-1 po 24:00 i D+1 przed 06:00) i trwa ok. 1 s, więc graf trzeba cache'ować per data; `planRoutes` zwraca tylko zbiór Pareto dla jednego `departAtMs` i nie daje wariantu pieszego; limity 800 m i 300 m liczone są w linii prostej.

### 2026-12-22 · T17 · Gemini, review: Claude
Zrobione: konto w aplikacji (`src/features/auth/**`, `app/auth/*`, zakładka Konto): rejestracja z niezaznaczoną zgodą, logowanie, wylogowanie, token w `expo-secure-store`, robocze regulamin i polityka, informacja o danych ZTM, `401` wylogowuje z komunikatem, mechanizm „dokończ po zalogowaniu” (`useAuth().requireAuth`).
Sprawdzone: `npm ci && npm run check` → 0 (19 plików, 116 testów); `npx expo-doctor` → 20/20; `npx expo export` → paczki iOS i Android; Expo Go na symulatorze iPhone 17e z prawdziwym API (tymczasowa baza, sonda w kodzie wywołująca `requireAuth`, `register` i `completeAuthFlow`, potem usunięta): akcja gościa po rejestracji wykonana 1 raz; po zamknięciu Expo Go i ponownym otwarciu sesja `authenticated`; po zmianie `JWT_SECRET` wylogowanie i baner o wygasłej sesji; ekrany Konto, rejestracja i regulamin obejrzane. Nie sprawdzone: wpisywanie i klikanie w formularzach, klawiatura, VoiceOver, fizyczny telefon; głos i zgłoszenie zastąpiła akcja próbna (brak T10/T11).
Odstępstwa od planu: poza polami zadania zmienione `app/_layout.tsx`, `src/api/*` (obsługa `401`, mock auth), `packages/shared/src/texts.ts`, `app.json`, `package.json`, `package-lock.json` (`expo-secure-store`).
Następny agent musi wiedzieć: T18/T19 używają `useAuth().requireAuth({ key, label, run, onSuccess, onError })` → `executed` (także gdy `run` rzuci błąd) | `ignored_duplicate` | `redirected`; klucze zapytań zależnych od konta zaczynaj od `incidents`/`incident` albo ustaw `meta.userScoped`. Do poprawy: (1) zgoda przy rejestracji ma błąd gramatyczny „zapoznałem(-am) się z polityka prywatności” (ma być „z polityką prywatności”, `RegisterScreenView.tsx`), poprawić najpóźniej przy przeglądzie tekstów w T20; (2) błąd akcji zalogowanego też pokazuje baner z przedrostkiem „Nie udało się dokończyć akcji po zalogowaniu:” (`pendingAction.ts`), T18/T19 powinny to rozdzielić, np. przy komunikacie o limicie; (3) otwarcie regulaminu w trakcie wysyłania rejestracji zostawia po sukcesie formularz na ekranie.

### 2026-12-22 · T10 · Gemini, review: Claude
Zrobione: moduł `apps/api/src/incidents/**`: `POST /v1/incidents`, `GET /v1/incidents` (filtry `category`, `line`), `GET /v1/incidents/:id`, `DELETE /v1/incidents/:id` (wycofanie do 60 s włącznie) i `POST /v1/report-suggestions`.
Sprawdzone: `npm ci && npm run check` → 0 (146/146); żywy serwer na tymczasowej bazie z pełnym GTFS: gość czyta (200), zapis i usuwanie bez tokenu → 401; odpowiedź publiczna bez autora (pola obejrzane, testy kluczy przechodzą); filtry `category` + `line` łączą się przez AND; wycofanie od razu → 204, po 61 s → 409 `UNDO_EXPIRED`; Kaponiera o 15:30 → przystanek i linia w ok. 7 ms; w logu serwera brak współrzędnych, e-maila i tokenu.
Odstępstwa od planu: poza plikami zadania 2 linie w `apps/api/src/app.ts` (rejestracja tras z `getDelay`).
Następny agent musi wiedzieć: T11 może objąć limit i `insertIncidentRecord` jedną transakcją; efektywny status liczy `getEffectiveIncidentStatus`, a publiczny obiekt buduje `toPublicIncident` (`service.ts`); zablokowane konto nie może też wycofać zgłoszenia (403 `BLOCKED`); nieznany przystanek lub linia → 400 `VALIDATION`.

### 2026-12-22 · T11 · Gemini, review: Claude
Zrobione: reguły sekcji 5 jako czyste funkcje (`apps/api/src/incidents/rules.ts`), `POST /v1/incidents/:id/votes` z głosowaniem w transakcji `immediate` (`votes.ts`) i limit 5 zgłoszeń na 60 min z `429 REPORT_LIMIT` + `retryAt` w jednej transakcji z zapisem zgłoszenia.
Sprawdzone: `npm ci && npm run check` → 0 (173/173); `npx vitest run` na `rules.test.ts` i `votes.test.ts` → 27/27 (wygaśnięcie w `expiresAt`, limit 3×TTL, 3 odrzucenia netto, zmiana głosu, 403, 429); żywy serwer z pełnym GTFS i tymczasową bazą: głos na własne → 403, zmiana confirm→reject bez podwójnego liczenia, trzeci reject netto → `rejected`, potem 409, 6. zgłoszenie → 429 z `retryAt`, w logu brak e-maili i tokenów; 403 `BLOCKED` sprawdzony tylko testem.
Odstępstwa od planu: poza `{votes,rules}*` małe zmiany w `apps/api/src/incidents/{service,routes,index}.ts` (podpięcie limitu, rejestracja trasy, eksporty).
Następny agent musi wiedzieć: kolejność błędów głosowania: 401 → 403 `BLOCKED` → 400 → 404 → 403 `OWN_INCIDENT` → 409 `INCIDENT_CLOSED`; `rejected` jest końcowy; powtórzenie tego samego głosu nic nie zmienia; `retryAt` jest zaokrąglane w górę do pełnej sekundy; stałe reguł eksportuje `apps/api/src/incidents`.

### 2026-12-22 · T12 · Gemini, review: Claude
Zrobione: API moderatora w `apps/api/src/admin/**`: `GET /v1/admin/incidents?status=` (status efektywny, autor), `DELETE /v1/admin/incidents/:id` (status `removed`, wiersz i głosy zostają), `POST /v1/admin/users/:id/block` i `/unblock`; własnego konta nie można zablokować.
Sprawdzone: `npm ci && npm run check` → 0 (180/180 testów); żywy serwer z pełnym GTFS i tymczasową bazą (`curl`): 4 endpointy bez tokenu → 401, zwykłe konto → 403; usunięte zgłoszenie znika z publicznej listy; po `block` ten sam token dostaje 403 `BLOCKED` przy zgłoszeniu, głosie i wycofaniu, `me` działa, po `unblock` wycofanie → 204; własne konto → 403, nieznane id → 404; w logu brak e-maili, haseł i tokenów.
Odstępstwa od planu: poza plikami zadania 2 linie w `apps/api/src/app.ts` (rejestracja tras).
Następny agent musi wiedzieć: T21: endpointy `block`/`unblock`/`DELETE` przyjmują pustą treść także z `Content-Type: application/json`; `myVote` i `isMine` są liczone względem moderatora; `DELETE` jest idempotentny dla każdego istniejącego statusu; można zablokować innego moderatora.

### 2026-12-22 · T13 · Gemini, review: Claude
Zrobione: moduł `apps/api/src/rt/**` z `getDelay(tripId, stopSequence)` i trybami `off`, `simulated` (ok. 40% kursów, 0–480 s, stałe ziarno) i `live` (`trip_updates.pb` co 30 s, dane ważne 3 min od `header.timestamp`), podpięty w `server.ts`.
Sprawdzone: `npm ci && npm run check` → 0 (190/190, po połączeniu z T12); serwer na pełnym GTFS, Rondo Kaponiera: `off` 0/20 realtime, `simulated` 6/20, `live` z lokalnym źródłem 20/20, po odcięciu źródła po 100 s nadal 20/20, po 190 s 0/20 i HTTP 200; `DEMO_MODE=0` + `simulated` → błąd startu; prawdziwy plik ZTM z 2026-12-22 zdekodowany (500 kursów, po 1 wpisie, 126 ujemnych opóźnień przy `stop_sequence = 0`). Testy w repo pokrywają ujemne opóźnienie na pętli.
Odstępstwa od planu: poza `rt/**` zmienione `config.ts` (zakaz `simulated` przy `DEMO_MODE=0`, domyślnie wtedy `off`; opcjonalne `GTFS_RT_URL`), `server.ts`, `apps/api/package.json` i `package-lock.json` (zależność `pbf`).
Następny agent musi wiedzieć: T16 etykietuje: `realtime=false` → „rozkład”, `realtime=true` i `demoMode` → „demo”, inaczej „na żywo” (w `DEMO_MODE=1` z `RT_MODE=live` też wyjdzie „demo”). `GTFS_RT_URL` nie ma w `.env.example`. `live` wymaga archiwum z danego dnia: z obecnym tylko 99/500 `trip_id` z 2026-12-22 pasowało. Ograniczenia: kurs opóźniony o ponad 1 h znika z tablicy po godzinie od czasu rozkładowego, a opóźnienie dla `trip_id` dotyczy też tego samego kursu w sąsiednim dniu na liście.

### 2026-12-22 · T08 · Gemini, review: Claude
Zrobione: publiczny `POST /v1/plan` (`apps/api/src/planner/route.ts`): do 5 połączeń z kolejnych odjazdów bez duplikatów i zdominowanych, ścieżki z `shapes` (bez nich linia przez przystanki), wariant pieszy < 800 m, cache grafów per dzień i rozgrzewka przy starcie; sekcja 7 ma prawdziwe nazwy przystanków (bezpośrednia: Politechnika → Os. Sobieskiego, z przesiadką: Politechnika → Port Lotniczy Ławica).
Sprawdzone: `npm ci && npm run check` (202/202); żywy serwer z pełnym GTFS, bez tokenu; 3 połączenia zgodne z surowym `stop_times.txt` (16.12: linia 16 kurs `1_5810119^N+` Politechnika 15:39 → Os. Sobieskiego 16:00; linia 13 `1_5809550^N+` Politechnika 15:37 → Bałtyk 15:50; linia 159 `1_5828330^+` Bałtyk 15:56 → Ławica 16:17); skryptem 6824 odcinki z obu par i 600 losowych zapytań: 0 niezgodności, 0 błędów kolejności, powtórzonych id i zdominowanych przejazdów w obrębie odpowiedzi; najdłuższa odpowiedź 37 ms; w logu brak współrzędnych.
Odstępstwa od planu: poza `route.ts` i jego testem zmienione `apps/api/src/app.ts` (rejestracja trasy), `server.ts` (rozgrzewka przed `listen`) i sekcja 7 backlogu.
Następny agent musi wiedzieć: T15/T23: (1) czasem proponowane wyjście jest wcześniejsze niż trzeba przy tym samym przyjeździe i liczbie przesiadek (we wcześniejszej rundzie recenzji np. Częstochowska → Os. Lecha II o 11:00 dawało 12:14→23:52, choć można wyjść o 13:59), bo `planRoutes` zwraca wczesny odjazd, a pętla ma limit 12 iteracji; nie łamie to definicji z zadania, warto poprawić osobnym zadaniem; (2) wariant pieszy nie bierze udziału w odsiewaniu zdominowanych, a `path` odcinków pieszych to prosta z dwóch punktów.

### 2026-12-22 · T16 · Gemini, review: Claude
Zrobione: ekran „Odjazdy” (najbliższe przystanki, wyszukiwarka, tablica odświeżana co 15 s, oznaczenia „rozkład” / „demo” / „na żywo”) oraz wspólne moduły `components/LineBadge` i `features/stops` dla T15 i T19; teksty w `packages/shared`.
Sprawdzone: `npm ci && npm run check` → 0 (220/220); API z pełnym GTFS, Rondo Kaponiera: `simulated` 6/20 opóźnionych, `off` 0/20 realtime; Expo Go na symulatorze iPhone 17e z prawdziwym API (tymczasowa sonda wybierająca pierwszy z najbliższych przystanków, potem usunięta): tablica z opóźnieniami i „demo”, przy `off` sam „rozkład”, po wyłączeniu API zostają odjazdy z ostrzeżeniem, polling co 15 s staje na innej zakładce i wraca po powrocie; etykiety „jutro HH:MM” i „DD.MM HH:MM” działają w Hermes. Nie sprawdzone: dotykanie i pisanie w wyszukiwarce, VoiceOver, fizyczny telefon.
Odstępstwa od planu: poza plikami zadania `components/{LineBadge.tsx,lineBadgeColor*.ts,index.ts}`, `features/stops/**` i `packages/shared/src/texts.ts`.
Następny agent musi wiedzieć: T15/T19 używają `useStopSearch`, `StopSearchInput`, `StopSearchResultsList` z `features/stops` i `LineBadge` z `components` (kolory linii: `useLinesMap` z `features/departures`). Do sprawdzenia na telefonie (np. w T24): wybór przystanku z listy, wyszukanie „sroda” i VoiceOver na tablicy. Nagłówek tablicy zajmuje dużo miejsca (na iPhone 17e widać 3–4 odjazdy naraz).

### 2026-12-22 · T15 · Gemini, review: Claude
Zrobione: ekrany „Planuj” i „Szczegóły połączenia” (podpowiedzi przystanków, „Teraz” lub wybrana godzina, karty połączeń, oś czasu, mapa trasy, „Rozpocznij podróż”) na wspólnych `useStopSearch` i `LineBadge`; teksty w `packages/shared`.
Sprawdzone: `npm ci && npm run check` → 0 (242/242); `expo-doctor` 20/20 i `expo export`; API z pełnym GTFS przez klienta aplikacji i `buildPlanRequest`: Politechnika → Os. Sobieskiego 5 połączeń (w tym linia 16), → Port Lotniczy 13>159 przez Bałtyk, data spoza rozkładu daje „empty”; Expo Go na symulatorze iPhone 17e (tymczasowe auto-wyszukiwanie, potem usunięte): lista, szczegóły, mapa i oś czasu się wyświetlają. Nie sprawdzone: dotykanie i pisanie (podpowiedzi, „Zamień”, wybór godziny, „Rozpocznij podróż”), VoiceOver, fizyczny telefon.
Odstępstwa od planu: poza plikami zadania `packages/shared/src/texts.ts`, `apps/mobile/{package.json,app.json}` i `package-lock.json` (`react-native-maps`, `@react-native-community/datetimepicker`).
Następny agent musi wiedzieć: T20 podpina przypomnienie w `features/planner/JourneyStartSection.tsx` (komentarz `// T20:`). T24: na telefonie sprawdzić podpowiedzi, „Zamień”, wybór godziny (też Android) i „Rozpocznij podróż”. Drobne do poprawy później: „Moja lokalizacja” używa pozycji odczytanej przy starcie ekranu (bez `refresh()`); po utracie serwera wyniki planera mogą się same odświeżyć (globalny `refetchInterval`), otwarte szczegóły zostają.

### 2026-12-22 · T18 · Gemini, review: Claude
Zrobione: zakładka Mapa z pinezkami (kilka zgłoszeń w jednym miejscu = pinezka z licznikiem i listą przystanku), widokiem listy, filtrami kategorii i linii, kartą szczegółów z głosami i czasem do wygaśnięcia; polling co 5 s tylko na widocznym ekranie (lista oraz karta pobierana po id).
Sprawdzone: `npm ci && npm run check` (264/264); skrypt HTTP na tymczasowym API: gość widzi listę i szczegóły (myVote=null), głos gościa daje 401, po rejestracji „Potwierdzam” daje confirms=1, trzecie odrzucenie daje status rejected i zgłoszenie znika z listy. Polling bez przesuwania mapy i zamykania karty sprawdzony tylko przez testy i przegląd kodu. NIE sprawdzone na urządzeniach. Człowiek ma sprawdzić na telefonie A i B (Expo Go): (1) kroki 6–8 z sekcji 7, w tym pinezkę u B w ≤ 10 s i głos dokończony po rejestracji; (2) przez kilka cykli pollingu przesunięta mapa zostaje w miejscu, a otwarta karta się nie zamyka; (3) 6 zgłoszeń na jednym przystanku daje czytelną pinezkę z licznikiem i listę (iOS i, jeśli jest, Android); (4) podgląd bez konta.
Odstępstwa od planu: poza zakresem plików zmienione `features/auth/pendingAction.ts` z testem (błąd akcji zalogowanego bez przedrostka „po zalogowaniu”) i sekcja `map` w `packages/shared/src/texts.ts`.
Następny agent musi wiedzieć: potwierdzenie świeżego zgłoszenia nie zmienia `expiresAt` (reguła z sekcji 5: max z now + TTL/2), więc „czas się wydłuża” z kroku 7 widać dopiero po upływie ponad połowy TTL; w demo potrzebne starsze zgłoszenie z seeda (T22). Przypomnienie o bilecie (T20) wpina się przez `ticketReminderSlot` w `IncidentDetailCard`. Drobne, nienaprawione: otwarta lista przystanku przy zmianie filtra lub po logowaniu pokazuje przez chwilę „Brak aktywnych zgłoszeń na tym przystanku”.

### 2026-12-22 · T25 · Gemini, review: Claude
Zrobione: `planRoutes` po przebiegu w przód robi wsteczny przebieg RAPTOR i zwraca najpóźniejsze wyjście dla każdej pary (przyjazd, przesiadki); `collectTransitJourneys` kończy po ustaleniu 5 połączeń. Kontrakt `POST /v1/plan` bez zmian.
Sprawdzone: `npm ci && npm run check` (267/267, po połączeniu z main z T18); 4 nowe lub rozszerzone testy padają na starych `raptor.ts` i `route.ts`; własny skrypt na pełnym GTFS (16, 19, 20 i 22.12, 2 ziarna, 1200 zapytań, 4261 połączeń): 0 połączeń z możliwym późniejszym wyjściem, 0 błędów kolejności i bufora przesiadek, pierwsza piątka zgodna z przejściem bez warunku stopu, maks. 46 ms; żywy serwer: linia 16 15:39→16:00, 13>159 15:37→16:17, Częstochowska → Os. Lecha II 22:29→23:52, odpowiedzi do 38 ms.
Odstępstwa od planu: brak.
Następny agent musi wiedzieć: przykład z zadania (wyjście 13:59) nie jest najpóźniejszy: dla przyjazdu 23:52 z 1 przesiadką można wyjść o 22:29, a zapytanie o 11:00 pokazuje wcześniejsze przyjazdy z 2 przesiadkami.

### 2026-12-22 · T22 · Gemini, review: Claude
Zrobione: `resetDemoData` (`apps/api/src/db/seed.ts`): 4 konta ze stałymi id i 10 zgłoszeń we wszystkich 6 kategoriach, czasy liczone od `DEMO_NOW`; `npm run demo:reset` oraz automatyczny reset przy starcie serwera w `DEMO_MODE=1`.
Sprawdzone: `npm ci && npm run check` → 0 (277/277); pełny GTFS w tymczasowej bazie: dwa resety dają identyczne tabele (bez `password_hash`), 4 użytkowników, 10 zgłoszeń, 7 głosów; osobne zapytanie SQL potwierdza, że każda z 10 linii obsługuje swój przystanek 16.12; `DEMO_MODE=0`: CLI kończy się błędem i nic nie zmienia, restart serwera nie czyści danych; żywy serwer: potwierdzenie `demo-inc-05` wydłuża czas, trzecie odrzucenie `demo-inc-03` daje `rejected`, 6. zgłoszenie Ani daje 429, po restarcie 10 zgłoszeń i stary token działa, hasła nie ma w logu.
Odstępstwa od planu: poza plikami zadania `config.ts` (`loadDemoResetConfig`), `db/index.ts`, `server.ts` i `package.json` (`demo:reset`).
Następny agent musi wiedzieć: ręczny `demo:reset` przy długo działającym serwerze ładuje zgłoszenia od `DEMO_NOW`, więc po 13 min od startu najkrótsze są już wygasłe, a po 55 min wszystkie; przed próbą demo i smoke (T23, T24) zrestartuj serwer. Krok 7 robi się na `demo-inc-05` (Politechnika, żyje 28 min od startu), bo świeża pinezka z kroku 5 nie wydłuży czasu; krok 8 na `demo-inc-03` (Fredry). Od teraz serwer w demo z danymi GTFS nie wystartuje bez `SEED_PASSWORD` i przy każdym starcie kasuje konta i zgłoszenia.

### 2026-12-22 · T21 · Gemini, review: Claude
Zrobione: panel moderatora w `apps/admin` (logowanie z tokenem w pamięci karty, tabela z filtrem statusu, autorem i głosami, „Usuń” i „Zablokuj / Odblokuj konto” z potwierdzeniem, odświeżanie co 5 s) oraz `ADMIN_TEXTS` w `packages/shared`.
Sprawdzone: reviewer: `npm ci && npm run check` → 0 (309/309 testów), build panelu → 0; prawdziwe API (tymczasowa baza, pełny GTFS) + panel w Chromium: usunięcie znika z `GET /v1/incidents` (85 ms), po blokadzie zgłoszenie autora → 403 `BLOCKED`, po odblokowaniu → 201; konto bez roli admina widzi „Brak dostępu” bez tabeli i bez tokenu w storage; uwagi z rundy 1 poprawione (zmiana filtra offline i na wolnym API, brak „Wygasło” przy usuniętym, ponowna synchronizacja zegara). Znikanie pinezki na telefonie B nie było tu sprawdzane (aplikacja mobilna).
Odstępstwa od planu: blok `ADMIN_TEXTS` w `packages/shared/src/texts.ts` poza `apps/admin/**`.
Następny agent musi wiedzieć: panel łączy się domyślnie z `http://localhost:3000` (`VITE_API_URL` nadpisuje); CORS API przepuszcza tylko lokalne adresy panelu; „Usuń” jest tylko przy zgłoszeniach `active`.

### 2026-12-22 · T23 · Gemini, review: Claude
Zrobione: `npm run smoke` (kroki 1–2 i 4–10 z sekcji 7 po HTTP, na osobnym serwerze z tymczasową bazą) oraz `npm run load` (50 klientów, 60 s, 70% zgłoszenia / 20% odjazdy / 10% planer, przerwa 50 ms); skrypty w `scripts/{smoke,load}*`.
Sprawdzone: reviewer: `npm ci && npm run check` (309/309); `npm run smoke` 2× z rzędu, kod 0; `npm run load` na laptopie z programami w tle (to nie dowód gotowości na pilotaż): 43167 żądań, 0× 5xx, 4xx, timeoutów i błędów połączenia; p50/p95 w ms: zgłoszenia 14,0/52,0, odjazdy 15,0/52,6, planer 23,4/63,0, razem 15,2/53,5; `node --import tsx --test scripts/load.test.ts` 4/4; SIGINT w trakcie load nie zostawia procesu ani katalogu tymczasowego.
Odstępstwa od planu: dopisane skrypty `smoke` i `load` w `package.json`; `scripts/load.test.ts` używa `node:test` i nie wchodzi w `npm run check`.
Następny agent musi wiedzieć: T24: krok 3 i wszystko wizualne (mapa, 2 dotknięcia, przypomnienia o bilecie, odświeżenie ≤ 10 s w krokach 6 i 10) trzeba sprawdzić na telefonie, smoke tego nie obejmuje; smoke i load nie wymagają `.env` i nie ruszają `data/kanaralert.sqlite`, ale potrzebują archiwum GTFS w `data/gtfs/`.

### 2026-12-23 · T18 · człowiek
Człowiek potwierdził działanie mapy na telefonie słowami „mapa działa” po otrzymaniu listy kroków: Rondo Kaponiera (pinezka z licznikiem i lista), Małe Garbary (nowa pinezka do 10 s bez skoku mapy), Politechnika („Potwierdzam” z logowaniem), Fredry („Już nieaktualne”). Wyników poszczególnych kroków osobno nie podał.

### 2026-12-23 · T19 · Gemini, review: Claude
Zrobione: zgłaszanie w 2 dotknięciach (`apps/mobile/src/features/report/**`): przycisk „Zgłoś” na Planuj, Mapa i Odjazdy, arkusz z 6 kategoriami oraz wyborem przystanku i linii, podpowiedzi pobierane w tle, blokada podwójnego wysłania, pasek „Cofnij” przez 10 s, dokończenie zgłoszenia po logowaniu, komunikat o limicie z godziną.
Sprawdzone: `npm ci && npm run check` → 0 (54 pliki, 343 testy); `npx expo export` → paczki iOS i Android; własny skrypt na tymczasowym API z pełnym GTFS, używający klienta HTTP i logiki aplikacji (bez interfejsu): podpowiedź Rondo Kaponiera, linia 169; trzy jednoczesne wysłania → jeden `POST`; ręczny wybór przystanku „Politechnika” bez podpowiedzi → zgłoszenie; cofnięcie działa; szóste zgłoszenie → „Kolejne zgłoszenie o 16:30.”. NIE sprawdzone: interfejs na symulatorze ani telefonie (dotykanie, klawiatura, układ, VoiceOver). Człowiek ma sprawdzić w Expo Go: (1) zalogowany: „Zgłoś” → „Kontrola biletów” wysyła zgłoszenie 2 dotknięciami, pasek „Cofnij” działa przez 10 s także po zmianie zakładki i wycofanie usuwa pinezkę; (2) bez lokalizacji (`demoLocation: null`, odmowa zgody): wpisanie „Politechnika” w arkuszu nie chowa klawiatury, przystanek da się wybrać i wysłać zgłoszenie, zmiana linii działa; (3) szybkie podwójne dotknięcie kafelka daje jedną pinezkę; (4) 6. zgłoszenie w godzinie pokazuje czytelny komunikat z godziną; (5) przy otwartej karcie na Mapie przycisk „Zgłoś” znika, a na Planuj i Odjazdach jest widoczny; (6) gość: zgłoszenie → rejestracja → wysyła się raz.
Odstępstwa od planu: poza `features/report/**` zmienione `app/(tabs)/_layout.tsx` (osadzenie nakładki), `MapScreenView.tsx` (ukrywanie przycisku przy otwartym panelu), `StopSearchInput.tsx` (prop `onFocus`), dolny margines list w Planuj, Odjazdach, wyszukiwarce i liście zgłoszeń oraz `MOBILE_TEXTS.report` w `packages/shared`.
Następny agent musi wiedzieć: T20 przekazuje `ticketReminderSlot` do `ReportOverlay` (widoczny w pasku potwierdzenia tylko dla `ticket_control`; pasek znika po 10 s). Drobne, nienaprawione: arkusz zostawiony otwarty nie odświeża przystanku z podpowiedzi, więc dotknięcie kafelka po kilku minutach wyśle stary przystanek (jest widoczny na górze arkusza).

### 2026-12-28 · T19 · człowiek
Człowiek potwierdził działanie zgłaszania na telefonie słowami „zglaszanie dziala” po otrzymaniu listy 6 kroków: gość i logowanie z jednym wysłaniem, podwójne dotknięcie kafelka, „Cofnij” po zmianie zakładki, ręczny wybór przystanku i linii, ukrywanie „Zgłoś” przy otwartej karcie na Mapie, limit z godziną. Wyników poszczególnych kroków osobno nie podał.

### 2026-12-28 · T20 · Gemini, review: Claude
Zrobione: komponent `TicketReminderBanner` (`apps/mobile/src/features/ticket/**`) ze wspólną stałą `TICKET_REMINDER`, bez przycisków i linków, wpięty po „Rozpocznij podróż”, w pasku po zgłoszeniu kontroli i w karcie szczegółów kontroli; poprawiony tekst zgody przy rejestracji („z polityką prywatności”).
Sprawdzone: `npm ci && npm run check` → 0 (346 testów); tymczasowy test renderujący `JourneyStartSection`, `ReportUndoBar` i `IncidentDetailCard` (atrapy React Native, wszystkie 6 kategorii, przed i po starcie) → tekst dokładnie raz tylko we właściwych stanach; `npx expo export` → paczki iOS i Android; przegląd `texts.ts`, `categories.ts` i wyszukiwanie zakazanych sformułowań → brak naruszeń sekcji 3; przypomnienie nie ma elementów dotykowych. NIE sprawdzone na telefonie ani symulatorze. Człowiek ma sprawdzić w Expo Go, także z dużą czcionką: (1) Planuj → połączenie → „Rozpocznij podróż”: widać całe przypomnienie (trzeba ewentualnie przewinąć); (2) „Zgłoś” → „Kontrola biletów”: 2 dotknięcia, całe przypomnienie w ciemnym pasku, „Cofnij” działa; inna kategoria bez przypomnienia; (3) Mapa → pinezka kontroli: przypomnienie w karcie, „Potwierdzam” i „Już nieaktualne” nadal widoczne na ekranie; inna kategoria bez przypomnienia; (4) rejestracja: tekst zgody brzmi poprawnie.
Odstępstwa od planu: poza zakresem zmienione `packages/shared/src/texts.ts` i `RegisterScreenView.tsx` (błąd gramatyczny wskazany w dzienniku T17).
Następny agent musi wiedzieć: pasek po zgłoszeniu znika po 10 s razem z przypomnieniem; lista zgłoszeń i lista przystanku na Mapie pokazują kontrole bez przypomnienia (zadanie wymagało go tylko w karcie szczegółów) — przed pilotażem człowiek może uznać, że zasada 3.1 („przy każdym podglądzie”) obejmuje też te listy.

### 2026-12-28 · T20 · człowiek
Człowiek potwierdził na telefonie słowami „wszystko dziala”, po otrzymaniu listy 8 kroków obejmującej T19 i T20 (przypomnienie po „Rozpocznij podróż”, w pasku po zgłoszeniu kontroli i w karcie kontroli; zgłaszanie, „Cofnij”, wybór przystanku i linii, limit). Test na wersji 73f1d8a, więc potwierdza także T19, którego wcześniejsze potwierdzenie mogło dotyczyć starszej wersji. Dużej czcionki i tekstu zgody przy rejestracji ta lista nie obejmowała.

### 2026-12-28 · T27 · Gemini, review: Claude
Zrobione: Panel moderatora w kierunku wizualnym z sekcji 6 (logowanie, tabela, filtry, okna potwierdzenia, stany), układ blokowy tabeli do 959 px, wskaźnik świeżości danych (`freshness.ts`) z testami, data dodania w oknie usuwania; API bez zmian.
Sprawdzone: `npm ci && npm run check` → 0 (350 testów), build panelu → 0; własny przebieg Playwright na tymczasowym API (`DEMO_MODE=1`) i Vite: szerokości 390–1280 px (13 punktów) bez przewijania w poziomie i bez treści wystającej z komórek; Tab z widocznym fokusem 2 px, okna: fokus na „Anuluj”, Escape wraca na „Usuń”; brak tekstów poniżej 4,5:1; stany ładowania i braku sieci; krok 10: usunięte zgłoszenie znika z publicznego API, zablokowane konto dostaje 403; zrzuty przed i po obejrzane.
Odstępstwa od planu: zmienione i dodane teksty `ADMIN_TEXTS` w `packages/shared/src/texts.ts` (poza `apps/admin/**`).
Następny agent musi wiedzieć: przy 960–1023 px linia „Wygasa” i przyciski w wierszu zawijają się (celowo, nic nie jest ucięte); zniknięcie pinezki na telefonie (krok 10) sprawdzono tylko przez publiczne API, pełne przejście na urządzeniach należy do T24.

### 2026-12-28 · T26 · Gemini, review: Claude
Zrobione: Nowy wygląd z sekcji 6 w motywie (neutralne szarości, `#17191C`, żółty akcent tylko na „Zgłoś”, role `time*` z `tabular-nums`, `REPORT_FAB_CLEARANCE`), we wspólnych komponentach oraz na Planuj, Szczegółach połączenia i Odjazdach.
Sprawdzone: reviewer: `npm ci && npm run check` (350/350); na iPhonie 17e z własnym API i Metro na tymczasowych portach: formularz Planuj i 3,5 połączenia przy zwykłej czcionce, formularz i 2 połączenia przy `accessibility-large` („Os. Sobieskiego” w całości), lista przystanków, pasek „Cofnij” (biały przycisk odcięty od ciemnego paska); brak starego niebieskiego w kodzie aplikacji; obejrzane zrzuty Gemini przed i po (tablica odjazdów, szczegóły, błąd, offline).
Odstępstwa od planu: Poza polem „Pliki” zmieniono `features/report/ReportOverlay.tsx` (kolory i stałe przycisku „Zgłoś”) i `features/report/ReportUndoBar.tsx` (kontrast „Cofnij”).
Następny agent musi wiedzieć: T28: przy `accessibility-large` pasek „Zgłoszono” łamie tytuł w środku słów („Zgłoszo/no”, „Politech/nika”) i zajmuje większość ekranu, bo przyciski stoją obok tekstu. Tablica odjazdów przy tej czcionce mieści ok. 3 wiersze. Zrzut `after-large-plan-results.png` w raporcie Gemini pochodzi sprzed poprawki pola.

### 2026-12-28 · T28 · Gemini, review: Claude
Zrobione: Wygląd Mapy, karty, listy i arkusza przystanku, arkusza „Zgłoś”, paska „Cofnij”, przypomnienia o bilecie, Konta, logowania, rejestracji i dokumentów; filtry kategorii w rozwijanym panelu z chipami wybranych; pola dotyku min. 48 px (runda 4: chipy filtra, „Mapa”/„Lista”, chipy innych zgłoszeń w karcie).
Sprawdzone: `npm ci && npm run check` → 350/350; symulator iPhone 17e, mocki (reviewer, runda 4): Mapa, Konto, logowanie, rejestracja, regulamin, arkusz „Zgłoś” z 6 kafelkami bez przewijania, Mapa z 3 filtrami przy large i accessibility-large (stany wymuszone tymczasowo w kodzie i cofnięte); karta, lista, arkusz przystanku i pasek „Cofnij” na zrzutach „after” od Gemini, szczegóły podróży na zrzutach z rundy 3; 2 dotknięcia potwierdzone przeglądem kodu. Na fizycznym telefonie nie sprawdzano.
Odstępstwa od planu: poza listą plików zmienione `planner/JourneyDetailsScreenView.tsx` (przypomnienie o bilecie widoczne po „Rozpocznij podróż”), `departures/DeparturesScreenView.tsx` (bez wersalików w nagłówku sekcji) i `packages/shared/src/texts.ts` (dwie etykiety filtrów); przy włączonych filtrach pod rzędem filtrów pojawia się drugi rząd z chipami; usunięte placeholdery pól hasła.
Następny agent musi wiedzieć: wartości `minHeight` w features/{incidents,report,auth,ticket} dla elementów dotykowych nie schodzą poniżej `MIN_TOUCH_TARGET`; pinezki na Androidzie, gesty i VoiceOver do sprawdzenia na urządzeniach w T24.

### 2026-12-28 · T29 · Gemini, review: Claude
Zrobione: `npm run demo` (opcje `--admin`, `--ip`, `--api-port`, `--app-port`, `--admin-port`) tworzy brakujący `.env`, importuje GTFS, wykrywa adres IP, uruchamia API, opcjonalnie panel i Expo z kodem QR; uzupełniony `.env.example`; testy w `scripts/demo.test.ts`.
Sprawdzone: `npm ci && npm run check` (364/364); świeży klon: `npm ci`, demo z `--admin` w prawdziwym TTY (import GTFS, `/health` 200, QR), `Ctrl+C` bez pozostałych procesów i portów; drugi start nie zmienia `.env`; paczka Metro przy starym `apps/mobile/.env` i dwóch różnych `--ip` daje w działaniu nowy adres i mocki=0; komunikaty: zajęte porty (3), błędny `--ip`, brak i uszkodzony GTFS, niepełny `.env`, brak sieci (podstawione interfejsy), brak `node_modules`. Nie skanowano kodu QR telefonem.
Odstępstwa od planu: jedna linia w `vitest.config.mts`, żeby `npm run check` obejmował testy `scripts/demo*.test.ts`.
Następny agent musi wiedzieć: do README (T24): demo uruchamia `npm run demo`; logi w `.agent/demo-api.log` i `.agent/demo-admin.log`; stary adres z `apps/mobile/.env` nadal widać w paczce, ale zmienne procesu go nadpisują; panel słucha tylko na `localhost`.

### 2026-12-28 · T30 · Gemini, review: Claude
Zrobione: „Moja lokalizacja” w Planuj odświeża GPS starszy niż 1 min (limit 3 s, zapasowo pozycja do 5 min); połączenie, którego pierwszy przejazd odjechał, ma etykietę „Odjechało”, a pasek „Szukaj od teraz” działa jednym dotknięciem; wyniki nie odświeżają się same.
Sprawdzone: `npm ci && npm run check` → 0 (58 plików, 386/386); `vitest run` dla lokalizacji i planera oraz tymczasowa sonda (błąd GPS z zachowaną pozycją nie pyta o podpowiedź w „Zgłoś”, trasa bez przejazdu nie daje paska) → 48/48; `expo export` → 0; przegląd diffu: brak nowych `Date.now`, `new Date()` i `console`. Nie uruchamiałem symulatora ani telefonu.
Odstępstwa od planu: 5 nowych tekstów w `packages/shared/src/texts.ts` (poza listą plików zadania).
Następny agent musi wiedzieć: `useLocation` zachowuje teraz `coords` przy `loading` i `error`, więc nie traktuj samego `coords !== null` jako świeżej pozycji (sprawdzaj `status` lub `updatedAtMs`); `refresh()` zwraca `LocationState` i dołącza do trwającego odczytu, a bez `timeoutMs` czeka do jego końca; w T24 sprawdzić na telefonie ruch z „Moją lokalizacją”, „Szukaj od teraz”, powrót sieci i aplikacji oraz zawijanie `·` przy dużej czcionce.

### 2026-12-28 · T31 · Gemini, review: Claude
Zrobione: otwarty arkusz „Zgłoś” odświeża podpowiedziany przystanek (zamraża go tylko ręczny wybór przystanku; ręczna linia zostaje, a konflikt linii z nowym przystankiem zatrzymuje pierwsze dotknięcie); przypomnienie o bilecie na liście zgłoszeń i liście przystanku; bez chwilowego „Brak aktywnych zgłoszeń”; filtr linii pokazany raz.
Sprawdzone: `npm ci && npm run check` → 411/411; `npx vitest run apps/mobile/src/features/{report,incidents,ticket}` → 83/83; `npx expo export` → kod 0; przejrzane zrzuty z symulatora od Gemini (lista, arkusz przystanku, filtry; dużą czcionką), nie na fizycznym telefonie.
Odstępstwa od planu: nowe teksty w `packages/shared/src/texts.ts`.
Następny agent musi wiedzieć: nie sprawdzono GPS w ruchu ani VoiceOver na telefonie (do T24). Znane braki: (1) przy ręcznej linii lub „bez linii” po odpowiedzi `stop: null` arkusz nie uzupełni przystanku sam, trzeba wybrać ręcznie albo otworzyć arkusz ponownie; (2) świadome potwierdzenie starego przystanku przy konflikcie linii idzie jako ręczny wybór, więc po długim logowaniu gościa nie ma ponownej prośby o potwierdzenie.

### 2026-12-28 · T24 · Gemini, review: Claude
Zrobione: README.md (instalacja od zera, npm run demo, sieć i hotspot, uruchomienie ręczne, konta, scenariusz z sekcji 7 do odhaczania, typowe problemy, znane ograniczenia). Kod bez zmian.
Sprawdzone: npm ci && npm run check (59 plików, 411 testów); w świeżym klonie npm ci i npm run demo -- --admin na portach 3411/8411/5411 (utworzył .env, zaimportował GTFS, /health i /v1/config OK, panel 200, Metro działa, logowanie działa, po zablokowaniu konta Ani zgłoszenie daje 403 BLOCKED); npm run smoke (9 kroków PASS, krok 3 tylko na telefonie); npm run load --duration=10 (7165 żądań, 0 błędów). Nie sprawdzono na telefonie: skanu QR, ekranów aplikacji ani ręcznego wariantu uruchomienia (ten ostatni tylko według raportu Gemini).
Odstępstwa od planu: brak.
Następny agent musi wiedzieć: BLOCKED do czasu, aż człowiek: (1) da osobie spoza projektu uruchomić demo z samego README, (2) przejdzie scenariusz z sekcji 7 dwa razy z rzędu na urządzeniach (przed drugim razem restart serwera i wylogowanie telefonu B), w tym skan QR, przypomnienia o bilecie i odświeżenie ≤ 10 s w krokach 6 i 10, (3) nagra ekran jako plan awaryjny. Przy okazji na telefonie: VoiceOver/TalkBack (też „Spróbuj ponownie”), duża czcionka na Planuj, Odjazdach, Mapie, „Zgłoś” i rejestracji, pinezki i gesty na Androidzie, wyszukanie „sroda”, „Zamień” i wybór godziny, „Odjechało”/„Szukaj od teraz”, a przy DEMO_MODE=0 i RT_MODE=off (z aktualnym GTFS) prawdziwy GPS w „Moja lokalizacja” i arkuszu „Zgłoś”.

### 2026-12-29 · T35 · Gemini, review: Claude
Zrobione: „Rozpocznij podróż” zapamiętuje połączenie w RAM (moduł `features/journey`) i otwiera Mapę z trasą; przełącznik „Moja trasa” / „Wszystko” zawęża zgłoszenia lokalnie z pełnej listy, jest „Zakończ”, samoczynny koniec 30 min po przyjeździe i jednorazowe przypomnienie o bilecie.
Sprawdzone: `npm ci && npm run check` (62 pliki, 425 testów); obejrzane 11 zrzutów Gemini z symulatora (w tym z dużą czcionką); tymczasowy skrypt na lokalnym API z pełnym GTFS i seedem: 5 połączeń z `/v1/plan` (bezpośrednie i z przesiadkami) dało odcinki z dojściami pieszymi, znaczniki wsiadania, przesiadek i wysiadania, poprawne zawężenie zgłoszeń i licznik poza trasą, a sztuczne zgłoszenia bez linii na przystankach przejazdów pasowały do trasy; diff przejrzany pod kątem URL, logów i pamięci trwałej. Nie uruchamiałem sam symulatora ani fizycznego telefonu.
Odstępstwa od planu: brak w zakresie zadania; `npx expo-doctor` wg raportu Gemini 19/20 (rozbieżności wersji patch w istniejących zależnościach, nieruszane; sam nie uruchamiałem).
Następny agent musi wiedzieć: T34 podmienia połączenie przez `updateActiveJourney` (bez resetu przełącznika i kadru); `useIncidentsData` pobiera zawsze pełną listę i filtruje lokalnie, nie przywracaj osobnych zapytań per filtr; dojść pieszych nie widać na zrzutach Gemini (trasy od przystanku do przystanku), a VoiceOver/TalkBack i pinezki na Androidzie nie były sprawdzane na sprzęcie.

### 2026-12-29 · T32 · Gemini, review: Claude
Zrobione: `POST /v1/plan` szuka na przewidywanych godzinach (nakładka RT na graf, także przy wyprzedzaniu), nowy `POST /v1/plan/refresh`, wspólna reguła RT dla planera i Odjazdów, nowe pola `Leg`/`RideRef` w kontraktach i sekcji 5; po rundzie 1 odświeżanie nie cofa już godzin miniętych przystanków do rozkładu.
Sprawdzone: `npm ci && npm run check` → 0 (435/435, już po złączeniu z T35), `realtime.test.ts` (w tym stabilne `id`) i `npm run smoke` → PASS; własna wyrocznia z tabel GTFS na pełnym archiwum demo: 640 zapytań z opóźnieniami, odwołaniami, pominiętymi przystankami i wyprzedzaniem → 0 różnic w czasie przyjazdu, 7179 odcinków z refresh identycznych z planem, Odjazdy 283/283; RT wyłączone vs `main` 320 zapytań → 0 różnic; zapytania na jutro → 0 odcinków na żywo; p95 `executePlan` ok. 21 ms; tryb `live` 2026-12-29 (serwer, `20261227_20261229.zip`): 434/434 kursów z `trip_updates.pb` w archiwum (433 aktywne dziś), 297/297 `found`, Odjazdy 55/55, p95 HTTP ok. 9 ms.
Odstępstwa od planu: jedna linia w `apps/api/src/server.ts` (przekazanie `rtProvider`), poza polem „Pliki”.
Następny agent musi wiedzieć: T34: `missedTransferIndex` bierz pod uwagę tylko dla przesiadek jeszcze przed pasażerem. Serwer nie pamięta historii, więc może błędnie wskazać przesiadkę już odbytą: przy 3–4 przejazdach, gdy wcześniejszy kurs skończył trasę i wrócił do rozkładu, albo gdy opóźnienie pojazdu urosło po wysiadce. Po zakończeniu kursu refresh pokazuje rozkład (`realtime: false`), więc nie nadpisuj nim już przebytych odcinków. `stop_sequence = 0` z ujemnym opóźnieniem jest celowo zerowane (pułapka 4).

### 2026-12-29 · T33 · Gemini, review: Claude
Zrobione: `/v1/plan` i `/v1/plan/refresh` zwracają `alerts` ze zgłoszeń o awariach i objazdach (nigdy kontroli); potwierdzone utrudnienie na linii daje objazd i przesuwa dotknięte połączenie na koniec listy bez ukrywania go; ujemne opóźnienie na pierwszym przystanku kursu to 0 także przy `stop_sequence > 0`.
Sprawdzone: `npm ci && npm run check` (447 testów), `npm run smoke` x2, testy `disruptions.test.ts` i `rt.test.ts` (22), własny skrypt na pełnym GTFS: oba przypadki z rundy 1 (linie 16 i 13) oraz 200 losowych par z potwierdzoną awarią: 0 błędów kolejności, 0 różnic od `ticket_control`, 0 braków dotkniętego połączenia, gdy przejazd mieści się w czasie ważności zgłoszenia, 0 wycieków autora, p95 ok. 27 ms.
Odstępstwa od planu: trzy linie w `apps/api/src/incidents/routes.ts` (przekazanie `rtProvider` do podpowiedzi).
Następny agent musi wiedzieć: `alert.legIndex` w `/v1/plan` to indeks w `legs` (z pieszymi), a w `/v1/plan/refresh` indeks w `rides`, więc T34 musi go przemapować; przy potwierdzonej awarii najwcześniejsze niezdominowane dotknięte połączenie ma zarezerwowane miejsce na końcu limitu 5.

### 2026-12-29 · T37 · Gemini, review: Claude
Zrobione: `npm run demo -- --live` (także z `--admin`) pobiera dzisiejsze archiwum ZTM do `data/live/`, importuje je do `data/live.sqlite` i uruchamia API z zegarem systemowym i opóźnieniami na żywo; konta startowe zakładane raz bez zmyślonych danych; nowy plik trafia do cache i dostaje zapisany SHA-256 dopiero po udanym imporcie, a nieudany import nie blokuje kolejnych startów.
Sprawdzone: `npm ci && npm run check` (465/465); na żywo od czystego stanu z `--live --admin`: `demoMode:false`, `demoLocation:null`, zakres 2026-12-27..29, Odjazdy 10/10 i planer z `realtime:true`, dopasowanie kursów 100%, zgłoszenie przetrwało restart, Ctrl+C przy nowszej wersji pliku → kolejny start importuje ją ponownie, brak sieci / zmieniona strona / uszkodzony plik → start z zapisanego rozkładu z komunikatem, zwykłe demo po live (zegar 2026-12-16, 10 zgłoszeń), dwa starty z nieudanym importem (atrapy) kończą się startem. Na telefonie nie sprawdzano.
Odstępstwa od planu: poza polem „Pliki” tylko re-eksport w `apps/api/src/db/index.ts` i wzorzec `scripts/live*.test.ts` w `vitest.config.mts`.
Następny agent musi wiedzieć: (T36) README ma opisać ograniczenia live: archiwum ZTM bywa ważne 1–2 dni, a po wymianie tuż po północy znikają nocne kursy poprzedniego dnia (godziny >= 24:00, do ok. 05:22); przy `DEMO_MODE=0` serwer z ustawionym `SEED_PASSWORD` zakłada brakujące konta startowe, w tym moderatora.

### 2027-01-01 · T34 · Gemini, review: Claude
Zrobione: lista, szczegóły i trwająca podróż pokazują przewidywane godziny, różnicę względem rozkładu, źródło danych i utrudnienia; odświeżanie `/v1/plan/refresh` co 30 s w miejscu; „Szukaj od nowa” przy straconej przesiadce i odwołanym kursie (rozpoczęta podróż powtarza własne zapytanie zapisane w RAM); „stan z HH:MM” przy braku sieci, dla listy nie nowszy niż najstarsze dane.
Sprawdzone: `npm ci && npm run check` → 0 (495/495); `npm run smoke` → 9/9 kroków HTTP; własny test obu uwag z rundy 3 (czas listy, zapytanie aktywnej podróży) → 2/2; obejrzane zrzuty z symulatora 01–09 (wykonane przez Gemini przed poprawkami z rundy 3, które nie zmieniały widoków); przegląd kodu. Odświeżania co 30 s i „Szukaj od nowa” nie klikałem w działającej aplikacji.
Odstępstwa od planu: brak.
Następny agent musi wiedzieć: T39: połączenie rozpoczętej podróży i jego metadane (`liveMeta`, `searchContext`) są w `activeJourneyStore`, podmieniaj je przez `updateActiveJourney(journey, liveMeta)`; odświeżanie działa tylko na widocznym ekranie (`useJourneysRefresh`), więc nie działa w tle ani na zakładkach Odjazdy i Konto.

### 2027-01-01 · T40 · Gemini, review: Claude
Zrobione: `demo-inc-10` (awaria linii 5 na „Głogowska/Hetmańska”) ma teraz potwierdzenie i służy do pokazu objazdu (`CONFIRMED_BREAKDOWN_INCIDENT_ID`); smoke ma nowe kroki 2a–2d (opóźnienie w planerze, `/v1/plan/refresh`, objazd, kontrola biletów nie zmienia wyniku); dodany test danych startowych.
Sprawdzone: `npm ci && npm run check` (496/496 testów); `npm run smoke` dwa razy z rzędu (13 kroków HTTP PASS, krok 3 tylko na telefonie); w kopii tymczasowej zepsute odświeżanie wywraca 2b, zła kolejność objazdu 2c, a `ticket_control` traktowane jak awaria 2d.
Odstępstwa od planu: brak.
Następny agent musi wiedzieć: do pokazu objazdu w T36 służy trasa „Górczyn PKM” → „Politechnika” (awaria aktywna co najmniej 53 min od `DEMO_NOW`); numery 2a–2d w smoke są tymczasowe do T36; elementy UI z kroków 1–10 nie były sprawdzane na telefonie.

### 2027-01-01 · T38 · Gemini, review: Claude
Zrobione: samodzielny moduł `apps/mobile/src/features/reminders/` (czysty planer i odliczanie, kontroler synchronizacji, adapter `expo-notifications`), bez podpięcia do ekranów (T39); wtyczka `expo-notifications` bez push w `app.json`. Kod przyjęty w rundzie 3; status BLOCKED tylko dlatego, że dostarczania powiadomień nie sprawdzono na urządzeniu.
Sprawdzone: reviewer: `npm ci && npm run check` → 0 (529/529), testy modułu 33/33, `expo export` (iOS i Android) OK, `expo-doctor` z jedynym błędem w postaci różnic patch `expo`/`expo-linking`/`expo-router` (tych wersji T38 nie zmienia); tymczasowa sonda na atrapie: 400 losowych serii wahań ±1 min daje najwyżej 4 dźwięki na podróż. Nie sprawdzono (człowiek, na telefonie z Expo Go, najwygodniej razem z T39, bo T38 nie ma ekranu): po zgodzie powiadomienia pojawiają się na ekranie blokady o właściwych godzinach także z zegarem demo, na otwartej aplikacji nie ma banera ani dźwięku, „Zakończ” kasuje zaplanowane i widoczne (także po ubiciu aplikacji), Android ma oba kanały.
Odstępstwa od planu: brak.
Następny agent musi wiedzieć: (1) T39 zależy od T38 w statusie DONE, więc człowiek musi najpierw wykonać `flow.mjs mark T38 DONE --note-file <plik>` (test na telefonie można przenieść do T39). (2) ZNANY BŁĄD do poprawienia w T39 (`scheduler.ts`, ma `reminders/**` w plikach): odwołany → przywrócony → ponownie odwołany w ciągu 5 min kasuje zaplanowane sloty bez alertu, zostawia widoczne „Wyjdź o …” z alertu o przywróceniu i nie alarmuje także po upływie 5 min, dopóki kurs jest odwołany; odtworzone sondą (`sync` 15:21 odwołany, 15:22 nie, 15:23 i 15:30 odwołany). Oczekiwane: co najmniej usunąć lub zastąpić po cichu nieaktualny wpis i dodać test. (3) Testy bez React Native importują `./planner` i `./scheduler`, nie `./index`. (4) Na Androidzie bez `SCHEDULE_EXACT_ALARM` godziny powiadomień są przybliżone (ująć w README, T36).

### 2027-01-01 · T38 · człowiek
Zrobione: człowiek zgodził się zamknąć T38 bez testu na telefonie i przenieść ten test do T39, bo T38 nie ma ekranu, z którego można uruchomić powiadomienia.
Następny agent musi wiedzieć: T39 kończy się dopiero po sprawdzeniu na telefonie z Expo Go: powiadomienia na ekranie blokady o właściwych godzinach (także z zegarem demo), brak banera i dźwięku na otwartej aplikacji, „Zakończ” kasuje powiadomienia także po ubiciu aplikacji.
