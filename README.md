<h1 align="center">Afspraken van NewData</h1>

<p align="center">
  De gedeelde afspraken, regels en sjablonen voor alle repos van NewData-BV,<br>
  ook uitgelegd voor wie geen code schrijft.
</p>

<p align="center">
  <a href="CONTRIBUTING.md">Zo werken we</a> ·
  <a href="#documentatie">Documentatie</a> ·
  <a href="SECURITY.md">Beveiliging</a>
</p>

## Snel starten

Lees [Zo werken we bij NewData](CONTRIBUTING.md). Schrijf je geen code, dan is het deel "In het kort" genoeg.

## Dagelijks gebruik

Wijzig een gedeeld bestand alleen hier. Elke repo haalt daarna de nieuwe versie op.

| Opdracht | Wat het doet |
| --- | --- |
| `node --test scripts/*.test.mjs` | test de gedeelde scripts |
| `node scripts/repo-controle.mjs --org NewData-BV` | toont per repo wat afwijkt van de afspraken |

## Documentatie

| Je zoekt | Lees |
| --- | --- |
| Afspraken over issues, branches en pull requests | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Hoe je een beveiligingslek meldt | [SECURITY.md](SECURITY.md) |
| De regels voor code, testen en instructies | [.claude/rules](.claude/rules) |
| De formulieren voor een issue | [.github/ISSUE_TEMPLATE](.github/ISSUE_TEMPLATE) |

## Bijdragen

- **Fout of wens:** maak een issue in deze repo. Je hoeft geen code te kennen.
- **Code:** lees [Zo werken we bij NewData](CONTRIBUTING.md) voor je een branch maakt.
- **Beveiligingslek:** maak geen issue, maar volg het [beveiligingsbeleid](SECURITY.md).
