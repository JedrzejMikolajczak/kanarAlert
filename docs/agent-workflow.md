# Workflow agentów

```
Claude orkiestrator ──brief──► Gemini (worktree txx-gemini) ──raport──► Claude reviewer (worktree review-txx)
        ▲                              ▲                                      │
        │                              └────────── uwagi, maks. 2 razy ───────┤
        └── kolejne zadanie ◄── commit „Txx: …” i push na main ◄── testy OK ──┘
```

Pętlą steruje `scripts/agents/flow.mjs`. Stan jest w `.git/agent-flow/`: wspólny dla worktree, poza repo.

## Przygotowanie (raz)
1. Zainstaluj i zaloguj: Paradev z poleceniem `paradev`, Claude Code, Antigravity CLI (`agy`), Node LTS.
2. Dodaj to repo jako projekt w Paradev i sprawdź preset: `paradev agents list --local`. Domyślnie workflow używa `agy` i `claude`.
3. Sprawdź, czy `git push` działa w terminalu bez pytania o hasło.

## Start
Otwórz w Paradev workspace z agentem Claude i napisz:

> Użyj skilla orkiestrator. Prowadź backlog.

Pierwsze idzie T01, potem T02 i T03 równolegle. Człowiek jest potrzebny, gdy zadanie ma status `BLOCKED` albo fazę `human`.

## Zasady
- Na `main` trafia jeden commit na zadanie i jedno zadanie naraz. Przed pushem skrypt sam uruchamia `npm ci` i `npm run check` na połączeniu z aktualnym `main`. Nigdy nie używa `--force`.
- Zadanie z dopiskiem „pełny test: Txx” startuje dopiero, gdy te zadania są `DONE`. Jest mniej równoległości niż przy mockach, ale nic nie wraca do ponownego sprawdzenia.
- Zadanie w toku ma w backlogu nadal `TODO`. Bieżący stan pokazuje `status`.
- Kod z niesprawdzonym punktem sprzętowym trafia na `main` ze statusem `BLOCKED`. Po teście na telefonie człowiek prosi orkiestratora o zmianę na `DONE`.
- Worktree to nie sandbox. Agent ma dostęp do plików i sieci Twojego konta.

## Ustawienia
| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `FLOW_PROJECT` | projekt bieżącego workspace | id projektu z `paradev projects list`; ustaw poza Paradev |
| `FLOW_WORKER_AGENT` | `agy` | preset lub UUID wykonawcy |
| `FLOW_REVIEWER_AGENT` | `claude` | preset lub UUID reviewera |
| `FLOW_MAX_PARALLEL` | `3` | zadania naraz |
| `FLOW_WAIT_S` | `7200` | limit jednej tury agenta w sekundach |

Wszystkie polecenia: `node scripts/agents/flow.mjs help`
