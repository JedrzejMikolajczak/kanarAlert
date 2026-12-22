---
name: poprawki
description: Obsługuje uwagi reviewera i konflikty z main zapisane w .agent/feedback.md. Użyj, gdy dostajesz informację, że zmiany zostały odrzucone.
---

# Poprawki po review

1. Przeczytaj całe `.agent/feedback.md`.
2. Każdą uwagę najpierw odtwórz, potem napraw przyczynę. Jeśli dotyczy błędu, dodaj test.
3. Nie dokładaj zmian, o które nikt nie prosił.
4. Uważasz uwagę za błędną? Nie ignoruj jej: podaj w raporcie dowód (polecenie i wynik).
5. Użyj skilla `weryfikacja`, a potem zapisz `.agent/report.md` od nowa. Dodaj sekcję `Odpowiedź na uwagi:` z jedną linią na każdą z nich.

Reviewer zapisuje Twoją pracę lokalnym commitem `wip` na Twojej gałęzi, więc `git diff` może być pusty. Całość zadania pokazuje `git diff origin/main`.

## Konflikt z main
Merge jest już rozpoczęty, a znaczniki `<<<<<<<` są w plikach.
- Zachowaj sens obu stron. Zmiany z `main` są już zaakceptowane, więc ich nie usuwaj.
- `package-lock.json`: rozwiąż najpierw `package.json`, potem `git checkout --theirs package-lock.json` i `npm install`.
- Usuń wszystkie znaczniki. Nie rób `git commit` ani `git merge --abort`: merge dokończy reviewer.
