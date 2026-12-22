# Zmyślony mini-GTFS do testów (T05, T06, T07)

Ten katalog zawiera wyłącznie **zmyślone** dane testowe (nie jest to prawdziwy rozkład ZTM Poznań).

Zawartość:

- 8 słupków (`S1`–`S8`), w tym:
  - `S1` i `S2`: ta sama nazwa `"Centrum, Peron A"` (z przecinkiem w cudzysłowie), odległość ~43 m → 1 grupa,
  - `S3` (`Rynek`) i `S4` (`Rynek Wschód`): odległość ~168 m → przesiadka z dojściem pieszym,
  - `S7` i `S8`: ta sama nazwa `"Mostowa"`, odległość ~1112 m (> 500 m) → 2 osobne grupy.
- 4 linie (`R1`/`1` tramwaj, `R2`/`2` tramwaj, `R3`/`103` autobus, `R4`/`201` autobus nocny).
- Kurs po północy na linii `201` z godzinami `24:50:00`, `25:10:00`, `25:25:00`.
- Przesiadka na tym samym słupku (`S3`: linia `1` → linia `2`) oraz z dojściem (`S3` → `S4`: linia `1` → linia `103`).
- Zakaz wsiadania (`pickup_type = 1`), przystanek na żądanie (`pickup_type = 3`) oraz puste wartości `pickup_type`/`drop_off_type` (= `0`).
- Kalendarz z wyjątkami w `calendar_dates.txt` (`1` = dodany `SVC_SPECIAL` w 2026-12-16, `2` = usunięty `SVC_WEEKDAY` w 2026-12-18).
- Wszystkie pliki `.txt` mają UTF-8 BOM i końce linii CRLF.
