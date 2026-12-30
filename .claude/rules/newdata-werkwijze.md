# Zo werken we in elke repo

De bron van dit bestand is `NewData-BV/.github`. Wijzig hem daar met een PR, niet hier.

- Lees voor je een branch, worktree, commit, PR of issue maakt de afspraken met `curl -fsSL https://raw.githubusercontent.com/NewData-BV/.github/HEAD/CONTRIBUTING.md` en volg ze.
- Een waarde staat op één plek; elders lees je hem of leid je hem af. Welke plek staat onder "Eén plek per waarde" in die afspraken.
- Zoek voor je iets verwijdert, samenvoegt of hernoemt met `rg -i` op naam en onderwerp in de besluiten, specs en open issues van de repo. Noemen die het of twijfel je, dan blijft het staan.
- Een besluit verwijder of herschrijf je niet. Leg een andere keuze vast waar de repo keuzes bewaart, met het besluit dat zij vervangt; mag de status van het oude daar wijzigen, zet die op vervangen. `node scripts/newdata-test.mjs` keurt een verdwenen of herschreven besluit af; draai hem ook als je alleen een besluitbestand wijzigt.
- Zet nieuwe code en bestanden waar `CLAUDE.md`, `.claude/rules/` of de docs van de repo het zeggen, anders bij hetzelfde onderwerp, met de naamvorm van die map.
- README en docs volgen "README en docs" in die afspraken.

## Code

- Geen commentaar in code, ook geen samenvatting boven eigen functies. Uitleg staat in een naam, type, test of commit; verrast de code, hernoem of splits hem dan. Wel toegestaan: shebang; licentiekop; onderdrukking van een foute of alleen-stijl lintregel; meerregelige `/**`-documentatie van een openbare API; een link die een nog geldende grens van een extern systeem uitlegt; een directive of versiepin die een tool leest.
- Check: `node scripts/newdata-test.mjs controle` keurt nieuw commentaar af. Wat er nog staat, telt `bekend.<pad>.commentaar` in `newdata-test.json`; dat getal daalt alleen. Code van derden en gegenereerde bestanden staan in `commentaarNegeer`.
- Los een melding van lint, compiler of typecheck op bij de oorzaak; zet hem niet uit.
- Controleer invoer van buiten (bestand, API, formulier, database van een ander) één keer, bij het inlezen. Wat niet klopt of niet te lezen is, geeft een fout die de waarde noemt, nooit stil `NaN`, `null`, 0 of leeg. Daarna vertrouwt de code het type en controleert niet opnieuw.
- Zit dezelfde fout ook op een andere plek, herstel hem daar in dezelfde wijziging. Een ander probleem meld je alleen.
- Namen voluit, in het domeinwoord en de taal van de bestaande code. Eén letter alleen als loopindex.
- Houd een functie die je schrijft of wijzigt op een cyclomatische complexiteit van hoogstens 25 en hoogstens 4 niveaus nesting.
- Zoek eerst of een functie, type of onderdeel al bestaat, en gebruik of breid dat uit in plaats van een kopie te maken.
- Een klasse, module of onderdeel heeft één taak. Een interface, generic of gedeelde functie komt er pas als hij nu dubbel werk weghaalt of een grens tussen onderdelen bewaakt; noemt de repo een minimum aantal gebruikers, dan mag je tot dat aantal kopiëren.
