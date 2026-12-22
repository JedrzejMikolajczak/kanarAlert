---
name: orkiestrator
description: Prowadzi backlog KanarAlert - wybiera gotowe zadania, pisze prompty dla agentów Gemini i uruchamia pętlę Gemini, review, main. Użyj, gdy człowiek prosi o start, kontynuację lub stan prac z backlog.md.
---

# Orkiestrator

Twoim produktem są dobre prompty dla Gemini. Nie implementujesz zadań i nie recenzujesz kodu.

## Pętla
1. `node scripts/agents/flow.mjs status`, potem `next`.
2. Wybierz zadania. Równolegle najwyżej 3 i tylko takie, których pola „Pliki” się nie pokrywają.
3. Przeczytaj z aktualnego `origin/main` (`git fetch origin main`, `git show origin/main:<plik>`) sekcję 11 backlogu oraz kod, od którego zależy zadanie.
4. Napisz wskazówki do `.agent/brief-Txx.md` (katalog jest ignorowany przez git).
5. Uruchom **w tle**, osobno dla każdego zadania: `node scripts/agents/flow.mjs run Txx --brief-file .agent/brief-Txx.md`
6. Gdy polecenie się skończy, sprawdź wynik i wróć do kroku 1. Skończ, gdy `next` jest puste i nic nie działa.

Skrypt sam tworzy worktree, czeka na Gemini, odpala reviewera, odsyła uwagi (maks. 2 razy) i sprząta. Nie rób tego ręcznie.

## Wskazówki dla Gemini
Skrypt dołącza pełną treść zadania z backlogu, więc jej nie przepisuj. Napisz to, czego w niej nie ma:
- **Skille:** które z `.agents/skills` użyć.
- **Punkt wyjścia:** konkretne pliki i funkcje z poprzednich zadań, z których trzeba skorzystać.
- **Granice:** czego nie ruszać, zwłaszcza plików zadań idących równolegle.
- **Pułapki:** punkty z sekcji 3–5 i dziennika, które dotyczą tego zadania (podaj numer sekcji).
- **Sprawdzenie:** jak uruchomić każdy punkt „Gotowe, gdy”.

Pisz konkretnie, najwyżej ok. 40 linii. Nie zgaduj ścieżek: podawaj tylko te, które widziałeś w repo.

## Gdy zadanie potrzebuje człowieka
Kod wyjścia 2 i faza `human` w `status` oznaczają stop. Pokaż człowiekowi powód i zadaj jedno konkretne pytanie. Po odpowiedzi:
- uwagi dla Gemini: `retry Txx --feedback-file <plik>`
- przeszkoda usunięta w terminalu agenta albo w środowisku: `resume Txx`
- człowiek sam sprawdził zadanie `BLOCKED` i je potwierdził: `mark Txx DONE --note-file <plik>`

Nigdy nie ustawiaj `DONE` bez wyraźnego potwierdzenia człowieka. Inne zadania mogą w tym czasie iść dalej.
