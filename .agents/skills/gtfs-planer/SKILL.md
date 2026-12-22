---
name: gtfs-planer
description: Praca na rozkładach ZTM Poznań - import GTFS, przystanki, odjazdy, planer RAPTOR, opóźnienia GTFS-RT. Użyj w zadaniach T03, T05-T08 i T13.
---

# GTFS i planer

Przeczytaj „Dane GTFS ZTM Poznań” w sekcji 5 backlogu i `docs/gtfs-notatki.md`, jeśli już istnieje. Notatki z prawdziwego pliku są ważniejsze niż punkty [SPRAWDŹ].

- **Dane:** tylko zamrożone archiwum z repo. Nigdy nie zmyślaj rozkładu. Mini-GTFS do testów trzymaj osobno i nazwij jasno.
- **Czas:** sekundy od „południe minus 12 h” dnia kursowania, także ponad 24 h. O 00:30 ważny jest też rozkład z wczoraj.
- **Kalendarz:** `calendar` razem z wyjątkami z `calendar_dates` (1 dodaje, 2 usuwa).
- **CSV:** parser strumieniowy, BOM, cudzysłowy. Import w jednej transakcji i powtarzalny.
- **Grupy przystanków:** nazwa i odległość do 500 m, id deterministyczne, niezależne od kolejności wierszy.

## RAPTOR
- W danej rundzie wsiadaj na podstawie wyników **poprzedniej** rundy, inaczej zgubisz limit przesiadek.
- Przejścia piesze licz po przejazdach rundy i nie łącz ich w łańcuch.
- Zapisuj poprzednika przy każdej poprawie, żeby dało się odtworzyć odcinki.
- Wzorzec to identyczna sekwencja przystanków i zasad wsiadania. Kursy w nim nie mogą się wyprzedzać.

## Testy
Wynik na mini-GTFS porównuj z przeszukiwaniem wyczerpującym dla losowych par z zapisanym ziarnem. Wydajność mierz na pełnych danych po rozgrzaniu i podaj w raporcie liczbę prób, medianę i maksimum.
