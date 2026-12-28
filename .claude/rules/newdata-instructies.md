---
paths:
  - "**/CLAUDE.md"
  - "**/AGENTS.md"
  - "**/.claude/**"
---

# Instructies voor Claude schrijven

De bron van dit bestand is `NewData-BV/.github`. Wijzig hem daar met een PR, niet hier.

## Wat erin komt

- Een regel staat er alleen als Claude het zonder die regel fout doet of niet kan weten. Twijfel je, geef dan de opdracht drie keer zonder de regel; gaat het goed, laat hem weg.
- Schrijf niet op wat de code, `package.json` of een lintregel al laat zien. Geen logboek, stand van zaken, telling of datum.
- Eén regel is één opdracht met het exacte commando, pad of de exacte waarde. Een reden staat er alleen bij als de regel zonder reden vreemd lijkt.
- Gaat iets voor de tweede keer mis, maak dan eerst een test, lintregel of hook. De tekst wordt dan `Check: <commando>` of vervalt.
- Haal een regel weg zodra zijn check, bestand of reden weg is.

## Waar het staat

| Wat | Waar |
| --- | --- |
| Geldt voor elke repo | `CONTRIBUTING.md` of `.claude/rules/newdata-*.md` in `NewData-BV/.github` |
| Geldt in één repo, bij elke taak | `CLAUDE.md`, hoogstens 10.000 bytes en zonder `@import` |
| Geldt voor een deel van een repo | `.claude/rules/<deel>.md` met `paths:` |
| Een procedure met stappen | een skill |
| Mag nooit misgaan | een hook, `deny` of CI |
| Naslag of geschiedenis | `docs/`, met in `CLAUDE.md` alleen wanneer je het leest |

Een feit staat op één plek; elders staat een verwijzing.

## Skill, agent en geheugen

- De `description` van een skill zegt wat hij doet en daarna bij welke vraag je hem gebruikt. In `SKILL.md` staan de stappen, de bekende valkuilen en het bewijs dat het klaar is; lange naslag staat in een los bestand ernaast.
- Een skill die iets uitbrengt, verstuurt of verwijdert, krijgt `disable-model-invocation: true`.
- Een agent is er alleen voor werk dat veel leest en weinig teruggeeft. Geef hem alleen de tools die hij nodig heeft, een vaste korte uitvoer en het goedkoopste model dat het goed doet.
- In het geheugen komt alleen wat een persoon besliste of wat niet uit de repo blijkt. Geldt het voor het hele team, zet het dan in een regel.
