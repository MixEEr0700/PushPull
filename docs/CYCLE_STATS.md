# Statystyki progresji według cykli treningowych

**Status:** wdrożone w gałęzi `feat/cycle-stats` (obliczenia pochodne, bez migracji bazy danych).

## Cel i zakres

Rozbudowa istniejącej sekcji statystyk (`Dane → Statystyki`) o widok **Cykle** (domyślny) z przełącznikiem **Cykle / Tygodnie**. Dotychczasowe statystyki tygodniowe ISO pozostają w pełni zachowane pod zakładką **Tygodnie**.

## Metodologia identyfikacji cykli

Obliczenia realizuje funkcja [`cycleStats`](../model/plan-overview.mjs) wyłącznie na podstawie zapisanych danych treningowych — bez modyfikowania historii, identyfikatorów sesji/serii, snapshotów ani mechanizmu rotacji.

1. **Izolacja i kolejność:** uwzględniane są tylko zakończone sesje (`status === 'done'`) należące do wybranego planu (`sessionPlanId`), z poprawną datą `YYYY-MM-DD` niepóźniejszą niż bieżący dzień (`Europe/Warsaw`). Sesje są sortowane chronologicznie rosnąco (odwrotność `calendarOrder`).
2. **Kolejność rotacji:** dla standardowego planu (oraz historii źródłowej/nieprzypisanej) oczekiwany cykl obejmuje `PUSH A → PULL A → PUSH B → PULL B`. Dla wersji planów z jawną listą jednostek używana jest kolejność `units` z planu.
3. **Brak mechanicznego grupowania po 4:**
   - **Cykl pełny:** rozpoczyna się od pierwszej jednostki rotacji (`PUSH A`) i kończy po skompletowaniu wszystkich unikalnych jednostek rotacji. Nie zależy od tygodni kalendarzowych, miesięcy ani lat.
   - **Cykl nieukończony (bieżący lub historyczny):** wyświetlany osobno na pomarańczowo (np. `2/4 treningi`). Nigdy nie jest uwzględniany w porównaniach zakończonych cykli ani w sumach ukończonych cykli.
   - **Historia rozpoczęta od środka cyklu:** początkowy fragment (np. `PUSH B → PULL B`) jest oznaczany jako nieukończony (`2/4 treningi`, „Start w środku cyklu”) i wykluczany z porównań. Kolejny pełny cykl rozpoczynający się od `PUSH A` jest traktowany jako **Cykl bazowy** (`Cykl 1`).
   - **Ręczny wybór kolejności:** ukończenie wszystkich 4 unikalnych jednostek w zmienionej kolejności (np. `PUSH A → PUSH B → PULL A → PULL B`) zamyka cykl z jawną adnotacją „Zmieniona kolejność”.
   - **Powtórzone sesje:**
     - powtórzenie jednostki startowej (`PUSH A`) w trakcie nieukończonego cyklu zamyka wcześniejszy fragment jako nieukończony i rozpoczyna nowy cykl;
     - powtórzenie innej jednostki wewnątrz otwartego cyklu (np. `PULL A` wykonane dwukrotnie) oznacza cykl jako nieporównywalny (`powtórzony typ sesji`) — bez mylących wartości procentowych.
4. **Porównywalność i progres procentowy:**
   - Pierwszy pełny cykl jest bazowy (bez procentowego progresu).
   - Kolejne pełne cykle są porównywane wyłącznie z poprzednim pełnym cyklem (niezależnie od liczby dni trwania i ewentualnych fragmentów nieukończonych pomiędzy nimi).
   - Zmiana planu izoluje historię poprzez `sessionPlanId`. Zmiana ćwiczeń lub planowanej liczby serii pomiędzy kolejnymi pełnymi cyklami (porównanie `structureSignature` ze snapshotów) oznacza cykl jako nieporównywalny.
   - Brak pełnych wyników (`missing`) lub zerowy tonaż cyklu bazowego (`zero-base`) nie generują mylących wartości procentowych (`—` / `Brak bazy (0 kg)`).
5. **Wskaźniki:** zachowane są tonaż, progres procentowy, tonaż na serię, liczba serii, liczba powtórzeń (te same reguły obciążenia zewnętrznego co w `weeklyStats`: L/P, `both`, dropsety jako jedna seria, back-offy, `bodyweight-extra`, `sled`), a dodatkowo zakres dat cyklu, czas trwania w dniach i liczba wykonanych treningów.

## Testy

- Testy jednostkowe: `node --test tests/cycle-stats.test.mjs tests/plan-overview.test.mjs`
- Testy mobilne PWA (Playwright, Pixel 7): `PYTHONPATH=tests python3 -m unittest test_cycle_progress test_weekly_progress -v`
- Weryfikacja spójności wydania i `sw.js`: `python3 scripts/build_release.py --check`

Wszystkie testy wykorzystują wyłącznie dane syntetyczne i weryfikują brak mutacji danych źródłowych.
