---
name: weryfikacja
description: Sprawdza zadanie KanarAlert przed oddaniem - npm run check, punkty „Gotowe, gdy”, przegląd własnego diffu. Użyj przed zapisaniem .agent/report.md.
---

# Weryfikacja

1. `npm run check`. Ma przejść w całości, nie tylko w Twoim pakiecie, i nie może modyfikować plików.
2. Uruchom sprawdzenie **każdego** punktu „Gotowe, gdy” i zanotuj polecenie oraz faktyczny wynik. „Powinno działać” to nie wynik.
3. Przejrzyj `git status` i `git diff`. Usuń kod testowy, logi, nieużywane pliki i zmiany spoza zadania.
4. Przeszukaj zmiany:
   - `Date.now()` lub `new Date()` poza `clock.ts`,
   - sekrety, hasła, pliki `.env`,
   - e-mail lub id autora w publicznych odpowiedziach,
   - położenie użytkownika w URL, bazie lub logach.
5. Zmieniłeś zależności? `package-lock.json` musi być aktualny, a `npm ci` przechodzić.
6. Zatrzymaj serwery, które uruchomiłeś.

Test nie przechodzi: napraw przyczynę. Nie usuwaj, nie pomijaj (`skip`) i nie osłabiaj testów. Jeśli nie umiesz tego naprawić, zgłoś `STATUS: BLOCKED` z treścią błędu.

Inni agenci działają na tym samym komputerze. Przy zajętym porcie ustaw inny `PORT`, a w testach używaj portu 0 i osobnej bazy. Nie zabijaj cudzych procesów.
