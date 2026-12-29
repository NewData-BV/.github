# Testen in elke repo

De bron van dit bestand is `NewData-BV/.github`. Wijzig hem daar met een PR, niet hier. Een andere plek met algemene testregels is er niet; een repo legt alleen zijn lagen vast in `newdata-test.json`.

## Wanneer

- Tijdens het werk en voor een push: `node scripts/newdata-test.mjs`. Dat kiest de tests die je wijziging raakt. Kies zelf geen bredere set.
- `node scripts/newdata-test.mjs alles` draait alleen in de nachtronde of als iemand erom vraagt.
- Is een run groen en is er niets gewijzigd, draai hem dan niet opnieuw. Faalt er iets, draai alleen die test tot hij groen is.
- Alleen docs of regeltekst gewijzigd: geen tests. Zit er een besluitbestand bij, draai dan wel `node scripts/newdata-test.mjs`.
- UI gewijzigd: bekijk het scherm daarna één keer zelf in de browser.

## Welke test

- Regel of berekening zonder database: unittest.
- Endpoint, query, rechten, audit of koppeling: integratietest via de API op echte PostgreSQL. Vervang alleen systemen van een ander door een namaakversie.
- Kritieke gebruikersreis: e2e. Al het andere hoort een laag lager.
- Fout hersteld: eerst een test die faalt, dan de reparatie.
- Geen test voor code zonder logica, voor de binnenkant van een functie of voor iets dat een andere laag al dekt.

## Hoe

- Test wat een gebruiker of aanroeper merkt. Haal de verwachte uitkomst uit de eis, niet uit de code.
- Voer de code uit die je test. Broncode, een workflow of een script als tekst lezen bewijst geen gedrag: render het onderdeel, roep de API aan of draai het script met goede en foute invoer. Een regel over de hele codebase (nergens X) mag wel statisch, in een laag met "statisch": true en met een fout voorbeeld dat hij afkeurt.
- Elke test maakt zijn eigen gegevens en slaagt los en in elke volgorde.
- Wacht op een gebeurtenis, nooit een vaste tijd.
- Geen test op tijd of snelheid: geen grens in seconden of milliseconden en geen vergelijking van duur. De drukte op het apparaat bepaalt dan de uitslag. Toets de oorzaak, zoals het aantal query's of verzoeken; een ruime time-out als vangnet mag.
- Verwijder, verzwak of sla geen test over om groen te worden. Klopt de test niet, zeg dat dan met de reden.
- Een wisselvallige test herstel je meteen. Overslaan mag alleen met een open issuenummer in de reden.
- Laat werkers, kernen en time-outs op de standaard van de testrunner.

## Nieuwe testmethode

- Een nieuw soort test, runner of testmap begint als laag in `newdata-test.json`. Check: `node scripts/newdata-test.mjs controle`.
- Past hij niet in deze regels, wijzig dan eerst dit bestand in de bron.
