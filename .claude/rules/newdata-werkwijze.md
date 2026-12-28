# Zo werken we in elke repo

De bron van dit bestand is `NewData-BV/.github`. Wijzig hem daar met een PR, niet hier.

- Lees voor je een branch, worktree, commit, PR of issue maakt de afspraken met `gh api repos/NewData-BV/.github/contents/CONTRIBUTING.md -H 'Accept: application/vnd.github.raw'` en volg ze.

## Code

- Geen commentaar in code, ook geen JSDoc of samenvatting boven eigen functies. Uitleg staat in een naam, type, test of commit; verrast de code, hernoem of splits hem dan. Wel toegestaan: shebang, licentie, en een directive of versiepin die een tool leest.
- Los een melding van lint, compiler of typecheck op bij de oorzaak; zet hem niet uit.
- Controleer invoer van buiten (bestand, API, formulier, database van een ander) één keer, bij het inlezen. Wat niet klopt of niet te lezen is, geeft een fout die de waarde noemt, nooit stil `NaN`, `null`, 0 of leeg. Daarna vertrouwt de code het type en controleert niet opnieuw.
- Zit dezelfde fout ook op een andere plek, herstel hem daar in dezelfde wijziging. Een ander probleem meld je alleen.
- Namen voluit, in het domeinwoord en de taal van de bestaande code. Eén letter alleen als loopindex.
- Bestaand commentaar haal je alleen weg in regels die je toch wijzigt.
