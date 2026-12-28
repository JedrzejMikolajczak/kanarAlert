# KanarAlert (demo)

KanarAlert to prototyp demonstracyjny aplikacji mobilnej dla pasażerów komunikacji miejskiej w Poznaniu. Łączy:

1. **planer podróży A→B** oparty na rozkładach ZTM Poznań (GTFS) i tablicę odjazdów,
2. **zgłoszenia pasażerów na żywo** (kontrole biletów, awarie, opóźnienia/objazdy, tłok, usterki w pojeździe, niebezpieczne sytuacje) wraz z mapą, głosowaniem oraz webowym panelem moderatora.

> **Ważne:** to prototyp przygotowany do pokazu demo, nie wydanie do sklepów ani pilotaż produkcyjny. Działa lokalnie na jednym komputerze w trybie demo z zamrożoną datą rozkładu.

### Nota o biletach i danych ZTM

- **Pamiętaj o ważnym bilecie. KanarAlert informuje o sytuacji w komunikacji i nie zachęca do jazdy bez biletu.** Aplikacja nie sprzedaje biletów, nie łączy się z systemem PEKA, nie proponuje tras omijających kontrole, a zgłoszenia nie zawierają opisów tekstowych ani zdjęć.
- **Źródło danych:** `Dane: ZTM Poznań, aktualizacja 14.12.2026. Dane zostały przetworzone.` (archiwum `data/gtfs/20261215_20261223.zip`). KanarAlert jest niezależną aplikacją demo i nie jest oficjalną aplikacją ZTM Poznań ani Miasta Poznania.

---

## Wymagania

- **Node.js 22 LTS** z **npm** (sprawdzone na Node `v22.18.0`, npm `11.x`).
- **Telefon (iOS lub Android)** z zainstalowaną aplikacją **Expo Go** zgodną z **Expo SDK 58** (`expo ~58.1.4`). Inna wersja SDK w Expo Go nie otworzy projektu.
- **Przeglądarka internetowa** na komputerze (tylko do panelu moderatora).
- **Dostęp do internetu** w telefonie (do ładowania kafelków mapy w aplikacji mobilnej).

---

## Szybki start

Najprostszy sposób uruchomienia całego demo (wystarczy dla osoby spoza projektu):

1. Zainstaluj na komputerze **Node.js 22 LTS** z [nodejs.org](https://nodejs.org) (zawiera `npm`), a na telefonie aplikację **Expo Go** (zgodną z SDK 58).
2. Pobierz kod projektu (np. przez `git clone` albo rozpakuj pobrane archiwum ZIP) i otwórz terminal w katalogu głównym projektu.
3. Zainstaluj zależności i uruchom demo:

```bash
npm ci
npm run demo
```

Z panelem moderatora (otwieranym w przeglądarce na komputerze pod `http://localhost:5173`):

```bash
npm run demo -- --admin
```

Po pojawieniu się kodu QR w terminalu zeskanuj go telefonem:

- **iOS:** aparatem systemowym lub w aplikacji **Expo Go**,
- **Android:** w aplikacji **Expo Go**.

### Co `npm run demo` robi automatycznie

- Sprawdza, czy zależności (`node_modules`) są zainstalowane.
- Jeśli brakuje pliku `.env`, tworzy go na podstawie `.env.example` i generuje losowe `JWT_SECRET` oraz hasło `SEED_PASSWORD` (wypisane raz w podsumowaniu). Istniejącego pliku `.env` **nie nadpisuje**.
- Wykrywa lokalny adres IPv4 komputera i przekazuje go w środowisku procesu do Expo (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_USE_MOCKS=0`).
- Sprawdza dostępność portów przed uruchomieniem procesów.
- Jeśli w bazie SQLite (`DB_PATH`) brakuje tabel GTFS, automatycznie importuje rozkład z `data/gtfs/20261215_20261223.zip`.
- Uruchamia serwer API (w trybie `DEMO_MODE=1` każdy start resetuje konta i zgłoszenia do stanu początkowego), opcjonalnie panel moderatora (`--admin`) oraz Expo z kodem QR.

### Opcje `npm run demo`

```text
Użycie: npm run demo [-- <opcje>]

Opcje:
  --admin                uruchamia dodatkowo panel moderatora (Vite)
  --ip <adres>           ręczny adres IPv4 laptopa w sieci lokalnej (np. 192.168.1.42)
  --api-port <port>      port serwera API (domyślnie PORT z .env lub 3000)
  --app-port <port>      port serwera Expo / Metro (domyślnie 8081)
  --admin-port <port>    port panelu moderatora przy --admin (domyślnie 5173)
  -h, --help             wyświetla tę pomoc
```

Przykłady:

```bash
npm run demo -- --help
npm run demo -- --admin
npm run demo -- --ip 192.168.1.42 --api-port 3001 --app-port 8082
```

### Zatrzymanie i logi

- **Zatrzymanie wszystkiego:** `Ctrl+C` w terminalu z `npm run demo` (zamyka API, Expo i panel moderatora).
- **Logi:** `.agent/demo-api.log` (serwer API) oraz `.agent/demo-admin.log` (panel moderatora przy `--admin`).

---

## Adres IP i sieć

- Telefon i komputer muszą być w **tej samej sieci Wi-Fi** (albo na wspólnym hotspocie).
- `npm run demo` samo wykrywa adres IPv4 komputera (pomija interfejsy VPN, Docker i wirtualne). **Po zmianie sieci** zatrzymaj demo (`Ctrl+C`) i uruchom `npm run demo` ponownie — bez edycji plików.
- Gdy komputer ma kilka interfejsów sieciowych i skrypt wybierze zły adres, sprawdź listę „Inne wykryte adresy IP” w podsumowaniu i uruchom:

  ```bash
  npm run demo -- --ip <adres-IPv4>
  ```

- **Hotspot (zalecane na uczelni i w sieciach firmowych):** sieci uczelniane i gościnne Wi-Fi często blokują ruch między urządzeniami (izolacja klientów). Włącz hotspot w telefonie, podłącz do niego laptop (i ewentualny drugi telefon), po czym uruchom `npm run demo` od nowa.
- Uwaga: tunel Expo (`--tunnel`) udostępnia wyłącznie kod aplikacji z Metro, **nie** przekierowuje zapytań HTTP do lokalnego API na laptopie.

---

## Uruchomienie ręczne (dla programistów)

Jeśli chcesz uruchamiać każdą część w osobnym terminalu:

1. Zainstaluj zależności i przygotuj konfigurację API w katalogu głównym:

   ```bash
   npm ci
   cp .env.example .env
   ```

   Uzupełnij w `.env` zmienne `JWT_SECRET` (np. `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`) oraz `SEED_PASSWORD` (dowolne hasło 8–128 znaków dla kont demo).

2. Przygotuj konfigurację aplikacji mobilnej (Expo wczytuje `EXPO_PUBLIC_*` **wyłącznie** z `apps/mobile/.env`):

   ```bash
   cp apps/mobile/.env.example apps/mobile/.env
   ```

   W `apps/mobile/.env` ustaw prawdziwy adres IPv4 laptopa w `EXPO_PUBLIC_API_URL=http://<IP-laptopa>:3000` i `EXPO_PUBLIC_USE_MOCKS=0` (albo `EXPO_PUBLIC_USE_MOCKS=1`, aby uruchomić aplikację na samych mockach bez backendu).

3. Zaimportuj rozkład GTFS do bazy SQLite (jednorazowo):

   ```bash
   npm run gtfs:import
   ```

4. Uruchom wybrane części w osobnych terminalach:

   ```bash
   # Terminal 1 — API (nasłuchuje na 0.0.0.0:3000)
   npm run dev:api

   # Terminal 2 — Aplikacja mobilna (Expo Go, port 8081)
   npm run dev:mobile

   # Terminal 3 — Panel moderatora (Vite, http://localhost:5173; opcjonalnie)
   npm run dev:admin
   ```

   Panel moderatora domyślnie łączy się z `http://localhost:3000`. Jeśli API działa na innym porcie, ustaw `VITE_API_URL` (np. `VITE_API_URL=http://localhost:3001 npm run dev:admin`).

---

## Konta demo i role

W trybie `DEMO_MODE=1` każdy start serwera API tworzy 4 konta startowe:

| Adres e-mail                | Rola      | Przeznaczenie w demo                                     |
| --------------------------- | --------- | -------------------------------------------------------- |
| `ania@kanaralert.test`      | pasażer   | telefon A; czysty limit zgłoszeń (0 aktywnych na start)  |
| `bartek@kanaralert.test`    | pasażer   | konto dodatkowe, autor części zgłoszeń startowych        |
| `celina@kanaralert.test`    | pasażer   | konto dodatkowe, autorka części zgłoszeń startowych      |
| `moderator@kanaralert.test` | moderator | logowanie do panelu moderatora (`http://localhost:5173`) |

- **Hasło** do wszystkich kont demo pochodzi wyłącznie ze zmiennej `SEED_PASSWORD` w Twoim lokalnym pliku `.env` (nie jest zapisane w repozytorium). Przy pierwszym utworzeniu `.env` przez `npm run demo` hasło wypisywane jest w terminalu.

---

## Scenariusz demo (lista do odhaczania)

**Przygotowanie:**

- Komputer z uruchomionym `npm run demo -- --admin` i panelem otwartym na `http://localhost:5173` (zaloguj `moderator@kanaralert.test`).
- **Telefon A:** otwarta aplikacja w Expo Go, zalogowane konto `ania@kanaralert.test` (zakładka **Konto** → **Zaloguj się**).
- **Telefon B:** otwarta aplikacja w Expo Go jako gość (bez logowania).
- **Lokalizacja w trybie demo:** przy domyślnym `DEMO_MODE=1` serwer zwraca stałą lokalizację `demoLocation` (Rondo Kaponiera), więc aplikacja **nie używa GPS telefonu** — „Moja lokalizacja”, najbliższe przystanki i podpowiadany przystanek w arkuszu **Zgłoś** są zawsze takie same (okolice `Rondo Kaponiera`).
- **Reset przed każdym przejściem:** zatrzymaj demo (`Ctrl+C`) i uruchom `npm run demo -- --admin` ponownie. W `DEMO_MODE=1` start serwera cofa zegar do `2026-12-16 15:30` i odtwarza świeże konta oraz 10 zgłoszeń startowych.
  - Ręczny `npm run demo:reset` czyści konta/zgłoszenia i ładuje je z czasami liczonymi od `DEMO_NOW`, ale **nie cofa zegara działającego serwera** — po 13 min od startu wygasają najkrótsze zgłoszenia (`Tłok`), a po 55 min wszystkie. Przed kolejną próbą zrestartuj serwer.

**Kroki scenariusza:**

- [ ] **1. Planuj — połączenie bezpośrednie (Telefon B, bez konta):** przejdź na zakładkę **Planuj**, wpisz **Skąd:** `Politechnika`, **Dokąd:** `Os. Sobieskiego`, dotknij **Szukaj połączeń**.
  - _Oczekiwany efekt:_ lista połączeń z numerem linii, godzinami i czasem przejazdu, w tym bezpośrednie linią **16**.
- [ ] **2. Planuj — połączenie z przesiadką (Telefon B):** zmień **Dokąd:** na `Port Lotniczy Ławica`, dotknij **Szukaj połączeń**, a potem otwórz połączenie z przesiadką.
  - _Oczekiwany efekt:_ połączenie z przesiadką (np. **13 → 159** z przesiadką na `Bałtyk`), ekran **Szczegóły połączenia** z osią czasu i trasą na mapie.
- [ ] **3. Przypomnienie o bilecie w podróży (Telefon B):** na ekranie **Szczegóły połączenia** dotknij **Rozpocznij podróż**.
  - _Oczekiwany efekt:_ wyświetla się przypomnienie o ważnym bilecie („Pamiętaj o ważnym bilecie…”).
- [ ] **4. Odjazdy z opóźnieniami (Telefon B):** przejdź na zakładkę **Odjazdy**, wyszukaj i wybierz przystanek `Rondo Kaponiera`.
  - _Oczekiwany efekt:_ tablica odjazdów, część kursów ma oznaczenie `demo` oraz wyliczone opóźnienie.
- [ ] **5. Zgłoszenie w 2 dotknięciach (Telefon A, zalogowany):** dotknij przycisku **Zgłoś**, a następnie kafelka **Kontrola biletów**.
  - _Oczekiwany efekt:_ zgłoszenie wysłane 2 dotknięciami (przystanek `Rondo Kaponiera` i linia podpowiedziane automatycznie z `demoLocation`), na dole pojawia się pasek **Zgłoszono:** z przyciskiem **Cofnij** i przypomnieniem o bilecie (znika po 10 s).
- [ ] **6. Widoczność zgłoszenia na żywo (Telefon B):** przejdź na zakładkę **Mapa** w okolice `Rondo Kaponiera`.
  - _Oczekiwany efekt:_ nowa pinezka kontroli biletów pojawia się samoczynnie w **≤ 10 s** (polling co 5 s), bez ręcznego odświeżania; w karcie szczegółów widoczne jest przypomnienie o bilecie.
- [ ] **7. Potwierdzenie z rejestracją (Telefon B, gość):** otwórz na mapie przygotowane zgłoszenie na przystanku **`Politechnika` — Awaria / wypadek, linia `13`** (`demo-inc-05`, żyje **28 minut od startu serwera**), dotknij **Potwierdzam** → przejdź przez **Załóż konto** (zaznacz zgodę na regulamin).
  - _Oczekiwany efekt:_ po rejestracji aplikacja wraca i automatycznie oddaje głos dokładnie raz; licznik potwierdzeń rośnie (`0 → 1`), a czas do wygaśnięcia wyraźnie się wydłuża. _(Uwaga: potwierdzenie świeżego zgłoszenia z kroku 5 nie wydłuży jego czasu, bo do wygaśnięcia zostało ponad połowę TTL)._
- [ ] **8. Odrzucenie fałszywego zgłoszenia (Telefon B, już zalogowany):** otwórz przygotowane zgłoszenie na przystanku **`Fredry` — Usterka w pojeździe, linia `16`** (`demo-inc-03`, żyje **55 minut od startu serwera**, ma już 2 odrzucenia i 0 potwierdzeń) i dotknij **Już nieaktualne**.
  - _Oczekiwany efekt:_ po trzecim odrzuceniu netto zgłoszenie zostaje odrzucone i znika z mapy.
- [ ] **9. Limit zgłoszeń (Telefon A):** dodaj kolejne 4 zgłoszenia (razem 5 z krokiem 5), a następnie spróbuj wysłać 6. zgłoszenie.
  - _Oczekiwany efekt:_ 6. zgłoszenie jest odrzucane z czytelnym komunikatem podającym godzinę odblokowania („Osiągnięto limit zgłoszeń. Kolejne zgłoszenie o …”).
- [ ] **10. Moderacja i blokada konta (Panel moderatora + Telefony A i B):** w panelu (`http://localhost:5173`) znajdź zgłoszenie Ani z kroku 5, kliknij **Usuń** (potwierdź **Usuń zgłoszenie**), a potem **Zablokuj konto** przy koncie `ania@kanaralert.test` (potwierdź **Zablokuj konto**).
  - _Oczekiwany efekt:_ pinezka znika z mapy na telefonie B w **≤ 10 s**; na telefonie A próba wysłania kolejnego zgłoszenia kończy się komunikatem o zablokowanym koncie.

---

## Typowe problemy

| Problem / komunikat                                                  | Przyczyna i rozwiązanie                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Brak katalogu node_modules`                                         | Uruchom `npm ci` przed `npm run demo`.                                                                                                                                                                                                                                                                                           |
| `Port 3000 / 8081 / 5173 ... jest już zajęty`                        | Inny proces zajmuje port. Zatrzymaj poprzednie uruchomienie albo użyj wolnych portów: `npm run demo -- --api-port 3001 --app-port 8082 --admin-port 5174`.                                                                                                                                                                       |
| `Nie wykryto aktywnego adresu IPv4 w sieci lokalnej`                 | Komputer nie ma aktywnego połączenia Wi-Fi/hotspotu albo aktywny jest tylko VPN. Połącz się z Wi-Fi/hotspotem albo podaj adres ręcznie przez `--ip <adres>`.                                                                                                                                                                     |
| `Nieprawidłowa lub niepełna konfiguracja w istniejącym pliku .env`   | `npm run demo` nie nadpisuje istniejącego `.env`. Uzupełnij brakujące `JWT_SECRET` / `SEED_PASSWORD` (wzór w `.env.example`) lub usuń uszkodzony `.env` i uruchom skrypt ponownie.                                                                                                                                               |
| `Brak danych GTFS w bazie oraz brak pliku archiwum GTFS`             | Upewnij się, że istnieje `data/gtfs/20261215_20261223.zip` (albo popraw `GTFS_ZIP` w `.env`) i uruchom `npm run gtfs:import`.                                                                                                                                                                                                    |
| **„Brak używalnych danych”** po zeskanowaniu kodu QR                 | Skanuj kod w aplikacji **Expo Go** (na iOS także systemowym Aparatem). Sprawdź, czy proces `npm run demo` / Metro nadal działa w terminalu i czy Expo Go obsługuje **SDK 58**.                                                                                                                                                   |
| Brak połączenia telefonu z API (pasek „Brak połączenia z serwerem”)  | Sprawdź, czy telefon i komputer są w tej samej sieci Wi-Fi; na sieci uczelnianej przełącz się na hotspot z telefonu; sprawdź zaporę sieciową (porty `3000` i `8081`); jeśli `npm run demo` wybrał zły interfejs, użyj `--ip <adres>`. Przy starcie ręcznym sprawdź `EXPO_PUBLIC_API_URL` w `apps/mobile/.env` (nie `localhost`). |
| Metro uruchomione z nieistniejącego katalogu (błędy Watchman/ENOENT) | W tle został proces Metro po usuniętym lub przeniesionym katalogu. Zatrzymaj ten proces na porcie `8081` (albo użyj `--app-port 8082`) i uruchom ponownie z aktualnego katalogu repozytorium.                                                                                                                                    |
| `Osiągnięto limit zgłoszeń` po wcześniejszych próbach                | Limit to 5 zgłoszeń na konto w 60 min (wycofane też się liczą). Zrestartuj serwer (w `DEMO_MODE=1` czyści limit) albo zaloguj się na `bartek@kanaralert.test` / `celina@kanaralert.test`.                                                                                                                                        |
| Nie pamiętam hasła do kont demo                                      | Hasło jest zapisane w lokalnym pliku `.env` w katalogu głównym repozytorium jako wartość zmiennej `SEED_PASSWORD`.                                                                                                                                                                                                               |
| Pusta mapa bez kafelków (brak internetu)                             | `react-native-maps` wymaga dostępu do internetu do pobierania kafelków mapy. Bez internetu działają dalej widok **Lista** w zakładce **Mapa**, **Planuj** oraz **Odjazdy** (z lokalnego API).                                                                                                                                    |

---

## Znane ograniczenia

- **Zamrożone dane i zegar demo:** w `DEMO_MODE=1` rozkład pochodzi z archiwum `20261215_20261223.zip` (ważnego 15–23.12.2026), zegar startuje od `2026-12-16 15:30`, a każdy start serwera resetuje konta i zgłoszenia. Opóźnienia są symulowane (`RT_MODE=simulated`, oznaczone jako `demo`, nie `na żywo`). Tryb `DEMO_MODE=0` z `RT_MODE=live` wymaga aktualnego archiwum GTFS na bieżący dzień.
- **Stała lokalizacja zamiast GPS w trybie demo:** w `DEMO_MODE=1` serwer (`/v1/config`, `apps/api/src/app.ts`) zwraca stałą lokalizację `demoLocation` (Rondo Kaponiera), więc aplikacja **nie używa GPS telefonu** i nie pyta o uprawnienia lokalizacji — „Moja lokalizacja”, najbliższe przystanki i podpowiadany przystanek w **Zgłoś** są zawsze takie same. Nie ma osobnej flagi wyłączającej samo `demoLocation`; aby sprawdzić prawdziwy GPS telefonu, ustaw w `.env` wartości `DEMO_MODE=0` i `RT_MODE=off` (lub `RT_MODE=live`) — pamiętaj jednak, że `DEMO_MODE=0` przełącza zegar na czas systemowy i wyłącza automatyczny reset danych demo, więc dla działania rozkładów i planera potrzebne jest aktualne archiwum GTFS na bieżący dzień (`GTFS_ZIP` + `npm run gtfs:import`).
- **Jednostanowiskowa architektura:** baza SQLite w jednym pliku na laptopie, brak HTTPS, hostingu i kopii zapasowych. Panel moderatora nasłuchuje wyłącznie na `localhost` (CORS API dopuszcza lokalne adresy panelu), a jego sesja żyje tylko w pamięci karty przeglądarki (odświeżenie wylogowuje).
- **Brak funkcji spoza zakresu demo:** brak logowania Google/Apple, resetu hasła, weryfikacji e-maila, usuwania konta, powiadomień push, ulubionych, reputacji, tras omijających awarie/objazdy, zakupu biletów ani integracji z PEKA. Regulamin i polityka prywatności w aplikacji to wersje robocze bez konsultacji prawnej.
- **Odjazdy i GTFS-RT:** kurs opóźniony o ponad 1 godzinę znika z tablicy po godzinie od czasu rozkładowego; na bardzo gęstych węzłach przy dużych opóźnieniach kolejność końcowych pozycji tablicy może być przybliżona; w trybie `live` opóźnienie dla `trip_id` dotyczy też tego samego kursu w sąsiednim dniu na liście.
- **Planer:** wariant pieszy (< 800 m) nie bierze udziału w odsiewaniu połączeń zdominowanych, a jego ścieżka na mapie to odcinek prosty między punktem startu i celu.
- **Odświeżanie i pasek po zgłoszeniu:** Mapa i panel odświeżają dane co 5 s, a Odjazdy co 15 s (zmiany nie są natychmiastowe). Pasek „Zgłoszono” wraz z przyciskiem **Cofnij** i przypomnieniem o bilecie znika automatycznie po 10 s.
- **Rejestracja:** otwarcie regulaminu w trakcie wysyłania formularza rejestracji może po sukcesie zostawić ekran formularza otwarty w tle.
- **Duża czcionka:** przy największej czcionce systemowej (`accessibility-large`) tablica odjazdów mieści jednocześnie ok. 3 wiersze.
- **Arkusz „Zgłoś”:**
  - po ręcznym wybraniu linii (lub „Bez linii”) i braku przystanku w pobliżu (`stop: null`) arkusz nie uzupełni przystanku automatycznie po wejściu w zasięg — trzeba wybrać przystanek ręcznie albo ponownie otworzyć arkusz;
  - świadome potwierdzenie dotychczasowego przystanku przy konflikcie ręcznie wybranej linii z nowym przystankiem traktowane jest jak wybór ręczny, więc po długim logowaniu gościa aplikacja nie poprosi ponownie o potwierdzenie przystanku.
- **Zależności:** `npm ci` zgłasza ostrzeżenia audytu w zależnościach przejściowych (nie były audytowane pod kątem wdrożenia produkcyjnego).

---

## Sprawdzenie projektu

```bash
# Typecheck, ESLint, Prettier i wszystkie testy jednostkowe/integracyjne
npm run check

# Test dymny całej pętli HTTP ze scenariusza (na izolowanym serwerze i tymczasowej bazie)
npm run smoke

# Lekki test obciążenia (domyślnie: 50 klientów, 60 s, 70% zgłoszenia / 20% odjazdy / 10% planer)
npm run load

# Krótki przebieg testu obciążenia (10 s)
npm run load -- --duration=10
```

- `npm run smoke` i `npm run load` nie wymagają pliku `.env` i nie modyfikują `data/kanaralert.sqlite` (korzystają z osobnego katalogu tymczasowego i archiwum GTFS w `data/gtfs/`).
- `npm run smoke` nie pokrywa kroku 3 ani elementów wizualnych aplikacji mobilnej (mapa, 2 dotknięcia, przypomnienie o bilecie, odświeżenie w ≤ 10 s na ekranie) — te wymagają sprawdzenia na telefonie.
- Wynik `npm run load` to pomiar lokalny na laptopie i nie stanowi dowodu gotowości na pilotaż.
