# Zo werken we bij NewData

Deze afspraken gelden voor elke repo van NewData-BV. Een repo heeft in `CLAUDE.md` alleen regels die alleen voor die repo gelden. Wil je iets aan deze afspraken veranderen, open dan een PR op deze repo.

## Issues
- Maak een issue met een formulier: Fout melden, Taak of Wens. Via `gh` zet je zelf het type (`Bug`, `Task` of `Feature`) en het project `NewData-BV/2`, net als het formulier.
- De titel zegt in gewone woorden wat er mis is of wat er moet komen.
- De tekst heeft deze koppen, in deze volgorde: `## Uitkomst` (één zin, wat de gebruiker merkt), `## Probleem`, `## Na te doen` (alleen bij een fout: genummerde stappen met `**Verwacht:**` en `**Werkelijk:**`), `## Wat de code nu doet` (feiten met `bestand:regel`), `## Klaar als` (punten die je kunt testen, met `- [ ]`), en alleen met inhoud `## Buiten scope` en `## Verwijzingen`.
- Type, labels, milestone, prioriteit, grootte, status en toegewezene staan in hun veld op GitHub, niet in de tekst.

## Branches
- Werk nooit direct op `main`. Elke wijziging gaat via een branch en een PR.
- Een branch heet `<type>/<issuenummer>-<korte-naam>` in kleine letters, zoals `feat/458-stello-overzicht`.

## Worktrees
- Een worktree staat in `.claude/worktrees/<branch>`, zoals `claude --worktree` hem maakt. Die map staat in `.gitignore`.
- Na de merge haal je de worktree en de branch weg: `git worktree remove`, `git branch -D` en `git fetch --prune`.

## Commits en PR-titels
- Een commit en een PR-titel volgen Conventional Commits: `<type>(<module>): <wat verandert>`.
- Type is `feat`, `fix`, `refactor`, `test`, `docs`, `ci` of `chore`.
- Het onderwerp is Nederlands, in kleine letters, hoogstens 72 tekens, en zegt wat er voor de gebruiker verandert.
- De PR-titel wordt de squashcommit op `main`.

## Pull requests
- Een PR lost één ding op en noemt zijn issue met `Closes #<nummer>`.
- De tekst volgt de PR-template: Waarom, Wat verandert, Keuzes, Controle.
- Een PR krijgt dezelfde labels, milestone en project als zijn issue, en de auteur als toegewezene.
- Op het bord `NewData-BV/2` vul je bij issue en PR Status, Size en Estimate in, en Iteration als er een lopende is. Een concept-PR staat op In progress.
- Laat een milestone alleen leeg als geen enkele past, en zeg dat in de PR.
- Controleer met `gh pr view <nummer> --json labels,milestone,projectItems,assignees,reviewRequests` en het item op het bord dat geen veld leeg is.
- Een PR opent als concept (`gh pr create --draft`) en gaat pas op klaar als hij gemerged mag worden.
