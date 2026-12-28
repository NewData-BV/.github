---
name: newdata-stresstest
description: Probeert de lokale app stuk te maken als ongeduldige, slordige of onbevoegde gebruiker en onder belasting. Alleen op verzoek van de gebruiker, na een grote wijziging of voor een uitrol.
disable-model-invocation: true
---

# Stresstest

De bron van dit bestand is `NewData-BV/.github`. Wijzig hem daar met een PR, niet hier.

Test alleen de lokale app met synthetische data, nooit productie. Controleer het adres voor elke stap; is het niet lokaal, stop dan.

## Stappen

1. Lees de diff of het onderdeel dat de gebruiker noemt. Schrijf hoogstens 10 risico's op, het grootste eerst.
2. Start hoogstens 3 agents (Sonnet) in één bericht. Geef elk de risico's, het lokale adres, een eigen testaccount en één rol:
   - Ongeduldige gebruiker: dubbel klikken, terugknop, twee tabbladen, herladen tijdens opslaan.
   - Foute invoer: leeg, te lang, vreemde tekens, verlopen sessie.
   - Verkeerde rechten: gegevens van een ander opvragen en wijzigen via de API.
3. Laat elke agent alleen melden: de stappen, wat hij verwachtte, wat er gebeurde en het bewijs.
4. Meet de belasting daarna, niet tijdens stap 2. Schrijf in de tijdelijke map een script met `fetch` dat 1, 10 en 50 verzoeken tegelijk doet. Meld per stand p95 en het aantal fouten, met het aantal verzoeken erbij.
5. Herhaal elke melding zelf twee keer. Lukt dat niet, dan telt hij niet.
6. Maak van elke bevestigde fout een vaste test op de laagst mogelijke laag, volgens `.claude/rules/newdata-testen.md`. Die test faalt eerst, daarna komt de reparatie.

## Valkuilen

- p95 is alleen een getal om te melden. Het wordt nooit een grens in een vaste test, want de drukte op het apparaat bepaalt de uitslag.
- Een foutmelding die de invoer netjes weigert, is geen fout.
- Een script voor belasting blijft niet in de repo staan.

## Klaar

Geef één tabel: risico, uitkomst, bewijs en de test die erbij kwam. Noem ook de risico's die je niet kon toetsen.
