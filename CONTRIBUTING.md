# Zo werken we bij NewData

## In het kort
Voor wie geen code schrijft is dit genoeg:

| Woord | Wat het is |
| --- | --- |
| Repo | De map met alles van één product, zoals de website. |
| Issue | Een kaartje met één klus, wens of fout. |
| Branch | Een kopie waarin iemand een wijziging maakt, zonder dat de echte versie verandert. |
| Commit | Eén opgeslagen stap in zo'n kopie. |
| Pull request (PR) | Het voorstel om die wijziging over te nemen. |
| Worktree | Een aparte werkmap, zodat twee klussen elkaar niet raken. |

Wil je iets melden? Kies in de repo voor Issues, dan New issue, en vul het formulier in. Lees van een issue alleen de titel, `Uitkomst` en `Probleem`; de rest is voor wie het bouwt.

Deze afspraken gelden voor elke repo van NewData-BV. Een repo heeft in `CLAUDE.md` alleen regels die alleen voor die repo gelden. Wil je iets aan deze afspraken veranderen, open dan een PR op deze repo.

## Issues
- Maak een issue met een formulier: Fout melden, Taak of Wens. Via `gh` zet je zelf het type (`Bug`, `Task` of `Feature`) en het project `NewData-BV/2`, net als het formulier.
- Zoek eerst of er al een issue over bestaat, ook bij de gesloten. Zo ja, vul dat aan.
- Een issue gaat over één klus. Is het te groot voor één PR, maak dan een hoofdissue met sub-issues. Het hoofdissue herhaalt de punten van de sub-issues niet.
- De titel zegt in hoogstens 72 tekens wat de gebruiker merkt.
- Titel, `Uitkomst` en `Probleem` begrijpt iemand zonder kennis van IT: korte zinnen, geen bestandsnaam, code of afkorting. Leg een vakwoord of eigen naam bij het eerste gebruik uit, zoals "S-tello (het takenbord)". Technische feiten staan alleen onder `Wat de code nu doet` en `Klaar als`.
- De tekst heeft deze koppen, in deze volgorde: `## Uitkomst` (één zin, wat de gebruiker merkt), `## Probleem`, `## Na te doen` (alleen bij een fout: genummerde stappen met `**Verwacht:**` en `**Werkelijk:**`), `## Wat de code nu doet` (feiten met `bestand:regel`), `## Klaar als` (punten die je kunt testen, met `- [ ]`), en alleen met inhoud `## Buiten scope` en `## Verwijzingen`.
- Vul bij een issue drie velden in: Priority, Estimate (uren) en milestone (het onderdeel van het product). Ze staan in hun veld op GitHub, niet in de tekst.
- Iteration vul je pas in als je het werk in een sprint plant. Size, Start date en Target date vul je niet in.
- Een label is alleen nodig als het iets zegt wat type en milestone niet zeggen. Elke repo heeft `accessibility`, `dependencies` en `security`; `scripts/repo-controle.mjs` controleert dat.

## Branches
- Werk nooit direct op de standaardbranch (meestal `main`). Elke wijziging gaat via een branch en een PR.
- Een branch heet `<type>/<issuenummer>-<korte-naam>` in kleine letters, zoals `feat/458-stello-overzicht`.

## Worktrees
- Een worktree staat in `.claude/worktrees/<naam>`. Die map staat in `.gitignore`.
- `claude --worktree <naam>` noemt de branch `worktree-<naam>`. Hernoem hem voor je pusht: `git branch -m <type>/<issuenummer>-<korte-naam>`.
- Na de merge haal je de worktree en de branch weg: `git worktree remove`, `git branch -D` en `git fetch --prune`.

## Commits en PR-titels
- Een commit en een PR-titel volgen Conventional Commits: `<type>(<module>): <wat verandert>`.
- Type is `feat`, `fix`, `refactor`, `test`, `docs`, `ci` of `chore`.
- Het onderwerp is Nederlands, in kleine letters, hoogstens 72 tekens, en zegt wat er voor de gebruiker verandert.
- De PR-titel wordt de squashcommit op de standaardbranch.
- Een commit, PR-tekst en squashbericht hebben geen `Co-authored-by` van Claude en geen "Generated with/by Claude Code". Staat het er toch, haal het weg voor je commit of merget.

## Pull requests
- Een PR lost één ding op en noemt zijn issue met `Closes #<nummer>`.
- De tekst volgt de PR-template: Waarom, Wat verandert, Keuzes, Controle.
- Een PR krijgt de milestone van zijn issue en de auteur als toegewezene. Priority, Estimate en Iteration staan alleen op het issue.
- Staat de PR op het bord `NewData-BV/2`, dan staat een concept op In progress.
- Een PR opent als concept (`gh pr create --draft`) en gaat pas op klaar als hij gemerged mag worden.

## Release en CI
- Een release is alleen een tag op de nieuwste standaardbranch, gezet door `.github/workflows/versie.yml` uit deze repo. Er gaat geen versiecommit naar de standaardbranch en er is geen releasebranch of bot. De versie volgt uit de Conventional Commits sinds de vorige tag; alleen `docs`, `chore`, `ci` of `test` geeft geen versie.
- Zo tellen de drie getallen, bewaakt door `scripts/volgende-versie.mjs`:
  - **Eerste getal**: alleen bij een grote, brekende verandering en na een uitdrukkelijk ja van de eigenaar. Dat gaat nooit vanzelf, ook niet met `!` of `BREAKING CHANGE`: de eigenaar zet dan zelf de tag, zoals `v2.0.0`.
  - **Middelste getal**: hooguit één keer per week, bij de eerste `feat` of brekende wijziging van die week.
  - **Laatste getal**: elke andere versie.
  - Voorbeeld: [GitLab](https://docs.gitlab.com/policy/maintenance/) verhoogt het eerste getal één keer per jaar en het middelste één keer per maand, en [React](https://react.dev/community/versioning-policy) houdt het eerste getal zo zeldzaam mogelijk. Wij brengen per week uit, dus is de week onze maat.
- Een GitHub Release heet alleen naar zijn versie, zoals `v1.4.2`. De notities noemen kort wat een gebruiker merkt, onder Let op, Nieuw, Gewijzigd en Opgelost, met een link naar alle wijzigingen. De tekst komt uit de PR-titels: schrijf die dus voor een gebruiker.
- Een programma dat zijn versie toont, krijgt die bij het bouwen uit de tag. Het nummer in een projectbestand houd je niet met de hand bij.
- Verandert de gedeelde versiestap, zet dan in elke repo de pin in `release.yml` op de nieuwste commit van deze repo. `scripts/repo-controle.mjs` meldt met `--org` welke pin achterloopt.
- CI draait alleen op een PR die klaar staat: elke job heeft `if: github.event.pull_request.draft == false`, met `cancel-in-progress` per PR. In `regels.yml` komt `vars.CI_OVERSLAAN != 'true' &&` vóór die voorwaarde.
- Er draait geen CI op een push naar de standaardbranch. De gedeelde versiestap zet alleen een tag en test niet; de tests draaien op de PR en in de nachtronde.
- `.claude/settings.json` zet de attributie uit: `"attribution": {"commit": "", "pr": "", "sessionUrl": false}`.
- Controle voor alle repos: `node scripts/repo-controle.mjs --org NewData-BV` in deze repo; per repo staat er `ok` of de fout met bestand en regel.

## Eén plek per waarde
| Soort waarde | Enige plek |
| --- | --- |
| Geheim, adres of verschil per omgeving | Omgevingsvariabele, één keer ingelezen in een getypt optieobject. Bestaande namen blijven |
| Door een beheerder te wijzigen | De bestaande instellingen in de app, met de standaardwaarde bij de module die hem bezit |
| Vaste bedrijfsregel, zoals een termijn | Constante met een naam in het domeinwoord, in het domein van de module |
| Status, soort of code die de API kent | Enum in de backend; de frontend gebruikt het type uit het API-contract |
| Waarde die de server kent en het scherm toont | Uit het API-antwoord, niet nagebouwd |
| Tijdzone | Eén constante per taal per repo |
| Kleur, maat, afstand | Bestaande CSS-tokens |
| Pakketversie | Het versiebestand van de pakketbeheerder of het Dockerfile |
| Prijs, telefoon, feit op de website | Eén gegevensbestand met de feiten |
| Poort voor lokaal werk | Eén bestand per repo dat scripts en configuratie lezen |

Voeg alleen samen wat hetzelfde betekent, en verander daarbij de waarde niet. Een waarde die één keer voorkomt en geen bedrijfsregel, adres of geheim is, blijft waar hij staat.

## Werken op elk apparaat
| | Regel | Zwakke laptop (8 GB) | Sterke laptop (15 kernen, 24 GB) | Cloudsessie (4 vCPU, 16 GB) |
| --- | --- | --- | --- | --- |
| Bouwers tegelijk | kleinste van kernen / 4 en geheugen in GB / 8, naar beneden afgerond, 1 tot 4 | 1 | 3 | 1 |
| Delen van de integratietests | kleinste van Docker-CPU's / 1,5 (naar beneden) en Docker-geheugen in GB (afgerond), 1 tot 4 | 1 | 4 | 2 |

- Draai per machine hoogstens één ronde integratietests tegelijk.
- Is je machine te zwak, doe dezelfde taak dan in een cloudsessie op dezelfde branch. Wijs het issue eerst aan jezelf toe; twee sessies werken niet aan hetzelfde issue.
- Werken `gh pr` en `gh issue` niet in een cloudsessie, gebruik dan `gh api repos/NewData-BV/<repo>/pulls` en `/issues`.

## README en docs
Elke repo heeft dezelfde opbouw, zodat je overal weet waar je kijkt.

- `README.md` heeft bovenaan de naam, één zin over wat het is en links. Daarna deze koppen, in deze volgorde: `## Snel starten`, `## Dagelijks gebruik`, `## Techniek` (mag weg), `## Documentatie`, `## Bijdragen`.
- De README bevat alleen wat je nodig hebt om te beginnen. Langere uitleg staat in `docs/`.
- `docs/README.md` noemt alle documenten onder `Leren` (een eerste kennismaking), `Handleidingen` (stappen voor één taak), `Naslag` (feiten om op te zoeken) en `Achtergrond` (waarom iets zo is). Een lege groep laat je weg.
- Een verwijzing naar een bestand is een link. Een opdracht, poort of versie controleer je in de code voor je hem opschrijft.
- `scripts/repo-controle.mjs` controleert of beide bestanden er zijn en of de koppen kloppen.
- De opbouw volgt [Standard Readme](https://github.com/RichardLitt/standard-readme/blob/main/spec.md) en [Diátaxis](https://diataxis.fr/).

## Testen
- Wanneer je test, welke test je schrijft en hoe: `.claude/rules/newdata-testen.md`. Andere algemene testregels zijn er niet.
- `node scripts/newdata-test.mjs` draait de tests die je wijziging raakt. De lagen van een repo staan in `newdata-test.json`.

## Regels voor Claude Code
- De regels die in elke repo gelden, staan in `.claude/rules/newdata-*.md` in deze repo. Elke repo heeft er een exacte kopie van, zodat Claude Code ze vanzelf laadt.
- `scripts/newdata-test.mjs` en `.claude/skills/newdata-stresstest/SKILL.md` zijn net zo gedeeld: de bron staat hier, elke repo heeft een exacte kopie.
- `scripts/cloud-voorbereiden.sh` is ook gedeeld: elke .NET-repo heeft een exacte kopie, andere repos niet.
- Wijzig een gedeeld bestand alleen hier. De check `regels` op een PR in een andere repo meldt daarna wat afwijkt, met het commando dat de nieuwe versie ophaalt.
- Een nieuwe repo krijgt die bestanden en `.github/workflows/regels.yml` uit een andere repo, en een eigen `newdata-test.json`.
