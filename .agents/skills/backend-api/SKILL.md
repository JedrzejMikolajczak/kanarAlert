---
name: backend-api
description: Zasady kodu backendu KanarAlert - Fastify, Zod, SQLite, zegar demo, konta, zgłoszenia, prywatność. Użyj przy zmianach w apps/api i packages/shared.
---

# Backend i kontrakty

Źródłem są sekcje 3–5 backlogu. Tu jest tylko sposób pracy.

- **Kontrakt najpierw:** schemat Zod w `packages/shared/src/contracts.ts`, typ przez `z.infer`. Zmiana kontraktu obejmuje też sekcję 5 i dane mock.
- **Warstwy:** trasa waliduje i woła serwis. Reguły biznesowe to czyste funkcje, które dostają `now` jako argument.
- **Czas:** `clock.now()`. W bazie epoch w ms, w API ISO 8601 z przesunięciem. Wyjątek to ważność JWT.
- **SQLite:** zapytania parametryzowane. Odczyt i zależny od niego zapis (limit, głosy) w jednej transakcji. Migracji, która jest już na `main`, nie edytuj, dodaj nową.
- **Migracje równoległe:** nazwij plik `T<nr>_opis.sql` lub zgodnie z przyjętym wzorcem i sprawdź, czy kolejność nie zależy od cudzego zadania.
- **Błędy:** wyłącznie kody z tabeli w sekcji 5, tekst po polsku. Nie zwracaj śladów stosu.
- **Prywatność:** publiczny `Incident` buduj z jawnej listy pól, nie przez rozwinięcie wiersza z bazy.
- **Uprawnienia:** rola i blokada z bazy przy każdym żądaniu, nie z tokenu.

## Testy
Vitest i `app.inject()` na bazie tymczasowej, z ustawianym zegarem. Dla każdego endpointu: przypadek poprawny, błędne dane, brak uprawnień i zgodność odpowiedzi ze schematem. Granice (wygaśnięcie, 60 s, limit 5) testuj tuż przed, w punkcie i tuż po.
