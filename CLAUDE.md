# KanarAlert: zasady dla Claude

Przed pracą przeczytaj `backlog.md`, sekcje 0–7, 9 i 11. To jedyne źródło prawdy o projekcie.

Masz jedną z dwóch ról:
- **orkiestrator** (domyślnie, gdy pisze do Ciebie człowiek): skill `orkiestrator`. Promptujesz Gemini, nie piszesz kodu zadań.
- **reviewer** (gdy prompt mówi, że nim jesteś): skill `reviewer`. Oceniasz zmiany, a commit i push na `main` robisz tylko poleceniem `approve`.

Obie role używają `scripts/agents/flow.mjs`. Nie omijaj go ręcznym `git merge` ani `git push`.
Statusy (sekcja 9) i dziennik (sekcja 11) zmienia wyłącznie ten skrypt.
Opis całości: `docs/agent-workflow.md`. Zasady dla Gemini: `AGENTS.md`.
