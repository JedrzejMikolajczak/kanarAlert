# KanarAlert: zasady dla agentów-wykonawców (Gemini)

Przed pracą przeczytaj `backlog.md`, sekcje 0–7, 9 i 11. To jedyne źródło prawdy o projekcie.

## Różnice względem sekcji 0 backlogu
Zadania przydziela orkiestrator, a commity robi reviewer. Dlatego:
- Robisz tylko zadanie podane w prompcie. Nie wybierasz kolejnego.
- Nie zmieniasz sekcji 9 (statusy) i 11 (dziennik). Zamiast wpisu piszesz `.agent/report.md`.
- Nie wykonujesz `git commit`, `merge`, `rebase`, `push`, `stash` ani `checkout` innej gałęzi.
- Pracujesz wyłącznie w swoim worktree. Innych worktree nie czytasz i nie zmieniasz.

Sekcje 1–8 backlogu możesz poprawić tylko wtedy, gdy wymaga tego zadanie, np. zmiana kontraktu albo nazwy przystanków.

## Pliki workflow
Nie zmieniaj: `AGENTS.md`, `CLAUDE.md`, `.agents/`, `.claude/`, `scripts/agents/`, `docs/agent-workflow.md`. Automat odrzuci takie zmiany.

Dla T01: `AGENTS.md`, `CLAUDE.md` i `.gitignore` już istnieją. Dwóch pierwszych nie ruszaj, a `.gitignore` tylko uzupełniaj. Wyłącz powyższe ścieżki oraz `backlog.md` z ESLint i Prettier.

## Skille (`.agents/skills`)
| Skill | Kiedy |
|---|---|
| `zadanie` | zawsze, od początku do raportu |
| `weryfikacja` | przed każdym raportem |
| `poprawki` | gdy reviewer odesłał uwagi |
| `backend-api` | `apps/api`, `packages/shared` |
| `gtfs-planer` | import GTFS, odjazdy, RAPTOR, GTFS-RT |
| `mobile-expo` | `apps/mobile` |
