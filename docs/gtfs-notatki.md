# Notatki z analizy archiwum GTFS ZTM Poznań

## 1. Metadane archiwum

- **Plik w repo:** `data/gtfs/20261215_20261223.zip` (zapisany bez przepakowania)
- **URL pobrania:** `https://www.ztm.poznan.pl/pl/dla-deweloperow/getGTFSFile/?file=20261215_20261223.zip`
- **Data pobrania:** `2026-12-22` (odpowiedź HTTP `200 OK`, `Content-Type: application/zip`)
- **Rozmiar:** `11306294` bajtów (~10,78 MiB / 11,31 MB)
- **SHA-256:** `6b8af9092669c62a1fd3d5102ada7d051bfb95d3932c22e36264b532149ab0d5`
- **Integralność ZIP:** `unzip -t data/gtfs/20261215_20261223.zip` → `No errors detected in compressed data of data/gtfs/20261215_20261223.zip.`

Polecenia weryfikacji metadanych:

```bash
stat -f%z data/gtfs/20261215_20261223.zip
# 11306294

shasum -a 256 data/gtfs/20261215_20261223.zip
# 6b8af9092669c62a1fd3d5102ada7d051bfb95d3932c22e36264b532149ab0d5  data/gtfs/20261215_20261223.zip

unzip -t data/gtfs/20261215_20261223.zip
# No errors detected in compressed data of data/gtfs/20261215_20261223.zip.
```

---

## 2. Pliki w archiwum, kolumny i liczby wierszy

Archiwum zawiera **9 plików**. Brak `transfers.txt` i `frequencies.txt`.

**Wszystkie 9 plików** ma:

- UTF-8 BOM (`\xef\xbb\xbf`),
- końce linii CRLF (`\r\n`, zero linii z samym `\n`),
- zero znaków nowej linii wewnątrz pól w cudzysłowie (dlatego wynik `wc -l` jest dokładnie równy `wiersze danych + 1` wiersz nagłówka).

| Plik                 | Wiersze danych (bez nagłówka) | Linie (`wc -l`) | BOM | Końce linii | Cudzysłowy (`"`) | Pola z `,` w treści | Kolumny                                                                                                                       |
| -------------------- | ----------------------------: | --------------: | --- | ----------- | ---------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `agency.txt`         |                            14 |              15 | tak | CRLF        | tak              | 0                   | `agency_id`, `agency_name`, `agency_url`, `agency_timezone`, `agency_phone`, `agency_lang`                                    |
| `calendar.txt`       |                             5 |               6 | tak | CRLF        | nie              | 0                   | `service_id`, `monday`, `tuesday`, `wednesday`, `thursday`, `friday`, `saturday`, `sunday`, `start_date`, `end_date`          |
| `calendar_dates.txt` |                             0 |               1 | tak | CRLF        | nie              | 0                   | `service_id`, `date`, `exception_type`                                                                                        |
| `feed_info.txt`      |                             1 |               2 | tak | CRLF        | tak              | 0                   | `feed_publisher_name`, `feed_publisher_url`, `feed_lang`, `feed_start_date`, `feed_end_date`                                  |
| `routes.txt`         |                           221 |             222 | tak | CRLF        | tak              | 33                  | `route_id`, `agency_id`, `route_short_name`, `route_long_name`, `route_desc`, `route_type`, `route_color`, `route_text_color` |
| `shapes.txt`         |                       347 789 |         347 790 | tak | CRLF        | nie              | 0                   | `shape_id`, `shape_pt_lat`, `shape_pt_lon`, `shape_pt_sequence`                                                               |
| `stops.txt`          |                         3 357 |           3 358 | tak | CRLF        | tak              | 0                   | `stop_id`, `stop_code`, `stop_name`, `stop_lat`, `stop_lon`, `zone_id`                                                        |
| `stop_times.txt`     |                     1 196 295 |       1 196 296 | tak | CRLF        | tak              | 41 329              | `trip_id`, `arrival_time`, `departure_time`, `stop_id`, `stop_sequence`, `stop_headsign`, `pickup_type`, `drop_off_type`      |
| `trips.txt`          |                        51 274 |          51 275 | tak | CRLF        | tak              | 2 263               | `route_id`, `service_id`, `trip_id`, `trip_headsign`, `direction_id`, `shape_id`, `wheelchair_accessible`, `brigade`          |

Uwaga dla T05: `trips.txt` zawiera niestandardową kolumnę `brigade` (numer brygady).

Niezależna weryfikacja liczby linii (`wc -l`):

```bash
for f in agency.txt calendar.txt calendar_dates.txt feed_info.txt routes.txt shapes.txt stops.txt stop_times.txt trips.txt; do
  printf "%s: %s\n" "$f" "$(unzip -p data/gtfs/20261215_20261223.zip "$f" | wc -l)"
done
```

Weryfikacja parserem CSV (`encoding="utf-8-sig"`), BOM, końców linii i pól z przecinkiem/nową linią:

```bash
python3 -c 'import csv,io,zipfile; z=zipfile.ZipFile("data/gtfs/20261215_20261223.zip"); [print(n, "bom=", raw.startswith(b"\xef\xbb\xbf"), "crlf=", raw.count(b"\r\n"), "lf_only=", raw.count(b"\n")-raw.count(b"\r\n"), "rows=", sum(1 for _ in csv.reader(io.StringIO(raw.decode("utf-8-sig"))))-1) for n in z.namelist() for raw in [z.read(n)]]'
```

---

## 3. Zakres dat i aktywne kursy (`DEMO_NOW`)

- **`feed_info.txt`:** `feed_publisher_name="ZTM Poznań"`, `feed_lang="pl"`, `feed_start_date="20261215"`, `feed_end_date="20261223"`.
- **`calendar.txt`:** wszystkie 5 wpisów ma zakres `start_date=20261215`, `end_date=20261223`:
  - `service_id = 1`: wtorek, środa, czwartek (`0,1,1,1,0,0,0`) — 12 103 kursy
  - `service_id = 3`: sobota (`0,0,0,0,0,1,0`) — 8 013 kursów
  - `service_id = 5`: poniedziałek (`1,0,0,0,0,0,0`) — 12 100 kursów
  - `service_id = 7`: piątek (`0,0,0,0,1,0,0`) — 12 116 kursów
  - `service_id = 9`: niedziela (`0,0,0,0,0,0,1`) — 6 942 kursy
- **`calendar_dates.txt`:** plik istnieje, ale zawiera **0 wierszy danych** (tylko nagłówek). T05 nadal musi obsługiwać wyjątki (`exception_type` 1 i 2) na wypadek zmiany archiwum w przyszłości.

Aktywne kursy wokół `DEMO_NOW` (`2026-12-16T15:30:00+01:00`, środa):

- **2026-12-16 (środa, dzień `DEMO_NOW`):** aktywne `service_id = ['1']`, **12 103 aktywne kursy**.
- **2026-12-15 (wtorek, dzień poprzedni):** aktywne `service_id = ['1']`, **12 103 aktywne kursy** (w tym 200 kursów z godzinami `>= 24:00:00`, istotnych dla wyszukiwania po północy 16.12).
- **Odjazdy 2026-12-16 w oknie `15:30:00`–`16:30:00`:**
  - wszystkie wpisy `stop_times` z `15:30:00 <= departure_time <= 16:30:00`: **17 715**,
  - z wyłączeniem `pickup_type = 1`: **16 940**,
  - z wyłączeniem `pickup_type = 1` oraz ostatniego przystanku kursu (reguła T06): **16 928**.

Polecenie weryfikujące kursy aktywne i odjazdy dla `DEMO_NOW`:

```bash
python3 -c 'import csv,io,zipfile; z=zipfile.ZipFile("data/gtfs/20261215_20261223.zip"); rd=lambda n: csv.DictReader(io.TextIOWrapper(z.open(n),encoding="utf-8-sig")); sv={r["service_id"] for r in rd("calendar.txt") if r["start_date"]<="20261216"<=r["end_date"] and r["wednesday"]=="1"}; [sv.add(r["service_id"]) if r["exception_type"]=="1" else sv.discard(r["service_id"]) for r in rd("calendar_dates.txt") if r["date"]=="20261216"]; tr={r["trip_id"] for r in rd("trips.txt") if r["service_id"] in sv}; dep=sum(1 for r in rd("stop_times.txt") if r["trip_id"] in tr and "15:30:00"<=r["departure_time"]<="16:30:00" and r["pickup_type"]!="1"); print(f"active_services={sorted(sv)} active_trips={len(tr)} departures_1530_1630={dep}")'
# active_services=['1'] active_trips=12103 departures_1530_1630=16940
```

---

## 4. Linie (`routes.txt`), kolory, `shapes.txt` i `trip_id`

### `route_type` i kolory linii

W `routes.txt` jest **221 linii**, wyłącznie dwóch typów:

- `route_type = 0` (tramwaj): **22 linie** (np. `1`, `3`, `4`, `5`, `6`, `7`, `8`, `9`, `10`, `11`, …)
- `route_type = 3` (autobus): **199 linii** (np. `PKS`, `T7`, `121`, `122`, `123`, `145`, …)

Kolory:

- `route_color` nie jest puste dla **żadnej** linii (`0/221` pustych).
- `route_text_color` nie jest puste dla **żadnej** linii (`0/221` pustych; wartości: `FFFFFF` – 156 linii, `000000` – 65 linii).
- Uwaga dla UI: **58 linii** (55 autobusowych i 3 tramwajowe) ma `route_color = FFFFFF` (białe tło, czarny tekst `000000`) — na jasnym motywie wymagają obramowania lub kontrastowego badge’a. Pozostałe najczęstsze kolory autobusów to `525252` (123 linie) i `000000` (21 linii; m.in. nocne), a tramwaje mają indywidualne kolory HEX (np. `D0006F`, `003594`, `DA291C`, `FF671F`). Wartości są podane bez prefiksu `#`.

### `shapes.txt` i `shape_dist_traveled`

- `shapes.txt` **istnieje** i zawiera **347 789 punktów** dla **1 894 unikalnych `shape_id`**.
- **Pokrycie 100%:** wszystkie 51 274 kursy w `trips.txt` mają niepuste `shape_id`, każdy z 1 894 używanych `shape_id` występuje w `shapes.txt` (0 brakujących, 0 nieużywanych).
- **`shape_dist_traveled` nie występuje** — kolumny tej nie ma ani w `shapes.txt`, ani w `stop_times.txt`.

### Format `trip_id` i `service_id`

- `trip_id` jest w 100% unikalny (`51 274 / 51 274`).
- **Każdy** `trip_id` (`51 274 / 51 274`) ma prefiks `<service_id>_` odpowiadający jego kolumnie `service_id` w `trips.txt`.
- Występują dwa wzorce:
  - `<service_id>_<liczba>^<flagi>` — **50 230 kursów**, np. `1_5756094^Y+`, `1_5756097^Y+` (część po `^` to oznaczenia wariantu/cech kursu z rozkładu, np. taryfa/niskopodłogowość; dokładne znaczenie wszystkich flag nie jest formalnie udokumentowane w archiwum — **nieustalone**, traktować `trip_id` jako nieprzezroczysty identyfikator tekstowy).
  - `<service_id>_<liczba>` — **1 044 kursy**, np. `1_5808404`, `5_5718207`, `7_5818797`.
- Również część po `<service_id>_` jest unikalna (`51 274 / 51 274`), więc numery kursów nie powtarzają się między różnymi `service_id`.
- `service_id` ma 5 wartości (`1`, `3`, `5`, `7`, `9`) odpowiadających grupom dni tygodnia w `calendar.txt`.

Polecenie dla analizy `routes.txt`, `shapes.txt` i `trips.txt`:

```bash
python3 -c 'import csv,io,re,zipfile; from collections import Counter; z=zipfile.ZipFile("data/gtfs/20261215_20261223.zip"); rd=lambda n: list(csv.DictReader(io.TextIOWrapper(z.open(n),encoding="utf-8-sig"))); routes=rd("routes.txt"); trips=rd("trips.txt"); print("route_type:", Counter(r["route_type"] for r in routes)); print("empty_color:", sum(not r["route_color"].strip() for r in routes)); print("unique_trips:", len({t["trip_id"] for t in trips}), "/", len(trips)); print("prefix_match:", sum(t["trip_id"].startswith(t["service_id"]+"_") for t in trips)); print("empty_shape:", sum(not t["shape_id"].strip() for t in trips))'
```

---

## 5. Weryfikacja pułapek z sekcji 5 backlogu

| Nr  | Pułapka                                                                                     | Status na archiwum `20261215_20261223.zip`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `getGTFSFile` bez parametru zwraca najnowsze archiwum `[SPRAWDŹ]`                           | **Nieustalone** dla wywołania bez parametru (zostawiono `[SPRAWDŹ]`). Potwierdzono na pobranym pliku: `calendar.txt` i `feed_info.txt` mają zgodny zakres `20261215`–`20261223`, a `calendar_dates.txt` ma 0 wierszy.                                                                                                                                                                                                                                                                                                              |
| 2   | `trip_id` z GTFS-RT pasują tylko do archiwum z danego dnia                                  | **Nieustalone** na statycznym archiwum (dotyczy danych na żywo GTFS-RT).                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 3   | `trip_updates.pb`: jeden wpis z `stop_sequence` i `arrival.delay` bez `stop_id` `[SPRAWDŹ]` | **Nieustalone** na statycznym archiwum (dotyczy danych na żywo GTFS-RT; zostawiono `[SPRAWDŹ]`).                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 4   | Pojazd na pętli: `stop_sequence = 0` i ujemne opóźnienie `[SPRAWDŹ]`                        | **Nieustalone** na statycznym archiwum (dotyczy danych na żywo GTFS-RT; zostawiono `[SPRAWDŹ]`). W samym `stop_times.txt` potwierdzono, że `stop_sequence` jest indeksowane od `0` (dla 50 352 kursów min=0; dla 922 kursów min>0, zawsze ciągłe bez luk).                                                                                                                                                                                                                                                                         |
| 5   | Godziny > `24:00:00`                                                                        | **Potwierdzone.** Maksymalna godzina w `stop_times.txt`: **`30:32:00`** (`arrival_time` i `departure_time`, 109 920 s). Wierszy z czasem `>= 24:00:00`: **34 668**. Kursów z czasem `>= 24:00:00`: **1 036** łącznie (**200** w dniu `2026-12-16` i **200** w dniu `2026-12-15`).                                                                                                                                                                                                                                                  |
| 6   | Brak `transfers.txt`                                                                        | **Potwierdzone.** Pliku `transfers.txt` nie ma w archiwum.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 7   | Nieunikalne nazwy przystanków i grupowanie do 500 m                                         | **Potwierdzone.** `stops.txt` ma **3 357 słupków** i **1 637 unikalnych nazw** (brak kolumn `location_type` i `parent_station`). **4 nazwy** mają pary słupków oddalone o > 500 m (szczegóły poniżej).                                                                                                                                                                                                                                                                                                                             |
| 8   | `pickup_type` i `drop_off_type`                                                             | **Potwierdzone + istotne uzupełnienie.** Rozkład w `stop_times.txt`: `pickup_type`: `0` = 790 799, `3` = 354 782, `1` = 50 714; `drop_off_type`: `0` = 791 566, `3` = 354 782, `1` = 49 947. Wartość `3` (przystanki na żądanie, ~29,7% wierszy) **nie** oznacza zakazu wsiadania/wysiadania — zakazem jest wyłącznie `1`. Ponadto dla 560 kursów ostatni przystanek nie ma `pickup_type = 1` (164 ma `0`, 396 ma `3`), więc pomijanie ostatniego przystanku w tablicy odjazdów (T06) jest niezbędne niezależnie od `pickup_type`. |
| 9   | BOM i cudzysłowy                                                                            | **Potwierdzone.** Wszystkie 9 plików ma UTF-8 BOM i CRLF; 6 plików używa cudzysłowów, w tym z przecinkami wewnątrz pól (`stop_times.txt`: 41 329, `trips.txt`: 2 263, `routes.txt`: 33). `split(',')` zepsułoby import.                                                                                                                                                                                                                                                                                                            |

### Nazwy przystanków ze słupkami oddalonymi o > 500 m (pułapka 7)

Policzone odległością Haversine między wszystkimi parami słupków o identycznej `stop_name`:

1. `Bolesławiec/` — 2 słupki, maks. odległość **943,6 m**
2. `Mieczewo/Osada` — 2 słupki, maks. odległość **698,0 m**
3. `Biernatki/Laskowa` — 4 słupki, maks. odległość **679,4 m**
4. `Koninko/Węzeł` — 2 słupki, maks. odległość **607,4 m**

Polecenie:

```bash
python3 -c 'import csv,io,math,zipfile; from collections import defaultdict; z=zipfile.ZipFile("data/gtfs/20261215_20261223.zip"); by=defaultdict(list); [by[r["stop_name"]].append((float(r["stop_lat"]),float(r["stop_lon"]))) for r in csv.DictReader(io.TextIOWrapper(z.open("stops.txt"),encoding="utf-8-sig"))]; hav=lambda a,b: 2*6371000*math.asin(math.sqrt(math.sin(math.radians(b[0]-a[0])/2)**2+math.cos(math.radians(a[0]))*math.cos(math.radians(b[0]))*math.sin(math.radians(b[1]-a[1])/2)**2)); far=[(n,len(g),round(max(hav(g[i],g[j]) for i in range(len(g)) for j in range(i+1,len(g))),1)) for n,g in by.items() if len(g)>1]; print(sorted([x for x in far if x[2]>500], key=lambda x:-x[2]))'
```

---

## 6. Dokładne nazwy przystanków ze scenariusza demo (sekcja 7)

Wszystkie trzy nazwy użyte w sekcji 7 backlogu **występują dokładnie w tej formie** w `stops.txt` (sekcji 7 nie zmieniano — dobór par i ewentualne korekty robi T08):

| Nazwa w sekcji 7 | Dokładna `stop_name` w `stops.txt` | Liczba słupków | Przykładowe `stop_id` / `stop_code`                                                                               |
| ---------------- | ---------------------------------- | -------------: | ----------------------------------------------------------------------------------------------------------------- |
| Politechnika     | `Politechnika`                     |              2 | `163` (`PP71`), `164` (`PP72`)                                                                                    |
| Os. Sobieskiego  | `Os. Sobieskiego`                  |              6 | `380` (`SOB21`), `1663` (`SOB26`), `4096` (`SOB01`), `3` (`SOB41`), `2` (`SOB42`), `381` (`SOB30`)                |
| Rondo Kaponiera  | `Rondo Kaponiera`                  |             10 | `2974` (`RKAP01`), `802` (`RKAP06`), `1770` (`RKAP72`), `1768` (`RKAP73`), `3282` (`RKAP45`), `803` (`RKAP05`), … |

Dodatkowe zbliżone nazwy w `stops.txt`: `Os. Sobieskiego Komisariat` (2 słupki), `Os. Sobieskiego Szkoła` (1 słupek).
