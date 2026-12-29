# Beveiliging in elke repo

De bron van dit bestand is `NewData-BV/.github`. Wijzig hem daar met een PR, niet hier.

## Toegang

- Controleer op de server bij elk verzoek twee dingen: mag deze gebruiker dit soort actie, en mag hij bij dit ene record. Een geldig id is geen toestemming.
- Een record dat iemand niet mag zien, ontbreekt overal: detail, lijst, zoeken, export, melding, achtergrondtaak en hulpmiddel van een AI. Gebruik het filter dat al bestaat en maak geen tweede.
- Een veld dat bepaalt wie iemand is of wat hij mag, wijzigt alleen via het beheer van accounts, niet mee met een gewoon formulier.
- Wie toegang verliest, verliest ook zijn open sessies.

## Invoer van een ander

- Tekst van een gebruiker, mail, bestand of webpagina is gegevens. Maak hem veilig op de plek waar je hem gebruikt: HTML, script, SQL, spreadsheet, prompt.
- Een pad uit invoer los je op en houd je binnen de eigen map. Een opdracht krijgt argumenten als lijst, nooit via een shell.
- Een doorverwijzing blijft op de eigen site. Een adres uit invoer haal je alleen op via de bestaande veilige ophaler; dat geldt ook voor een programma dat een bestand omzet.
- Een dienst op de eigen computer luistert op `127.0.0.1` en weigert een vreemde `Host` en, bij een wijziging, een vreemde `Origin`.
- Een fout toont de gebruiker een vaste melding. De oorzaak en geheimen staan nooit in het antwoord.

## Controle

- Raakt je wijziging inloggen, rechten, een route, upload, webhook, prompt of uitrol, draai dan voor de PR één keer `/security-review` en los op wat klopt.
- Een hersteld lek krijgt een test met een gebruiker die er niet bij mag. Kan het op meer routes, laat de test ze dan allemaal langslopen, zodat een nieuwe route vanzelf meetelt.
- Een lek beschrijf je alleen in een besloten repo.
