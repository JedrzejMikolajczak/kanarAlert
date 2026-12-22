---
name: zadanie
description: Procedura wykonania jednego zadania Txx z backlogu KanarAlert, od przeczytania wymagań do raportu. Użyj zawsze, gdy dostajesz zadanie do zaimplementowania.
---

# Wykonanie zadania

1. **Przeczytaj** `AGENTS.md`, `backlog.md` (sekcje 0–7, swoje zadanie, sekcja 11) i kod, na którym się opierasz.
2. **Zaplanuj:** wypisz punkty „Gotowe, gdy” i przy każdym polecenie lub test, który go sprawdzi.
3. **Implementuj** tylko pliki z pola „Pliki”. Jeśli musisz ruszyć inny, zrób najmniejszą zmianę i opisz ją w raporcie.
4. **Testy** pisz razem z kodem. Dla błędu najpierw test, który go pokazuje.
5. **Sprawdź** całość skillem `weryfikacja`.
6. **Zapisz raport** i zakończ pracę.

Do obszaru zadania użyj też skilla: `backend-api`, `gtfs-planer` albo `mobile-expo`.

## Brakuje informacji
- Decyzję łatwo odwrócić: wybierz prostszy wariant i zapisz go w raporcie.
- Trudno ją odwrócić, zmienia zakres albo brakuje pliku czy dostępu: zakończ raportem `STATUS: BLOCKED` z jednym konkretnym pytaniem. Nie wymyślaj danych.

## Raport: `.agent/report.md`
Pierwsza linia musi brzmieć dokładnie `STATUS: READY` albo `STATUS: BLOCKED`. Reviewer startuje po tym pliku, więc zapisz go na samym końcu.

```
STATUS: READY

Zrobione: …
Sprawdzone:
- <punkt „Gotowe, gdy”> | <polecenie> | <faktyczny wynik>
Niesprawdzone: … (albo „brak”)
Odstępstwa od planu: … (albo „brak”)
Następny agent musi wiedzieć: …
```

`READY` tylko wtedy, gdy `npm run check` przechodzi. Punkt wymagający telefonu lub człowieka wpisz w „Niesprawdzone”.
