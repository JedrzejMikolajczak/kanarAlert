---
name: mobile-expo
description: Zasady aplikacji mobilnej KanarAlert - Expo Go, expo-router, TanStack Query, mapa, lokalizacja, dostępność. Użyj przy zmianach w apps/mobile.
---

# Aplikacja mobilna

Wygląd i teksty: sekcje 3 i 6 backlogu. Makiety z zespołu, jeśli są w repo, mają pierwszeństwo.

- **Expo Go:** pakiety natywne tylko przez `npx expo install`. Nic, co wymaga własnej kompilacji. Wersji SDK nie zmieniaj.
- **Podział:** `app/` zawiera cienkie ekrany, logika jest w `src/features/<nazwa>`, wspólne komponenty w `src/components`.
- **Dane:** wyłącznie przez klienta API z walidacją Zod i TanStack Query. Ekran ma działać także na mockach.
- **Stany:** ładowanie, pusto, błąd z „Spróbuj ponownie”, brak sieci. „Brak wyników” to nie błąd.
- **Czas:** „za 3 min” licz z przesunięcia `serverTime`, nie z zegara telefonu.
- **Polling:** tylko na widocznym ekranie i przy aktywnej aplikacji. Nie resetuje mapy ani otwartej karty.
- **Lokalizacja:** odmowa niczego nie blokuje. Współrzędne tylko w treści `POST`.
- **Podwójne dotknięcie:** blokuj wysyłkę od pierwszego dotknięcia, a nie dopiero po odpowiedzi serwera.
- **Dostępność:** pola min. 48 px, `accessibilityLabel` i `accessibilityRole`, kontrast AA, kategoria zawsze z ikoną i etykietą.
- **Teksty:** z `packages/shared/src/texts.ts`, po polsku.

## Sprawdzenie
Logikę i hooki testuj w Vitest. Uruchom też `npx expo-doctor` i `npx expo export`, żeby wykryć błędy pakowania. Zachowania na telefonie, którego nie masz, wpisz w raporcie jako „Niesprawdzone” z krokami dla człowieka.
