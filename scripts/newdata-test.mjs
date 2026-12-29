#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIGURATIE = 'newdata-test.json';
const MAX_KLASSEN = 150;
const MAX_TEKENS_FILTER = 20_000;
const MAX_FOUTREGELS = 38;
const REGELS_NA_FOUT = 8;
const MAX_WACHT_SECONDEN = 0.05;
const GEBRUIK = 'gebruik: newdata-test.mjs [geraakt | plan | alles | controle] [--basis <ref>] [--laag <naam,naam>]';
const GEDEELDE_KOPIEEN = ['scripts/newdata-test.mjs', '.claude/skills/newdata-stresstest/SKILL.md', '.claude/rules/newdata-*.md'];
const OPDRACHTEN = ['geraakt', 'plan', 'alles', 'controle'];
const SOORTEN = {
  dotnet: { verplicht: ['bestanden', 'project'], mag: ['altijd', 'bouwvlaggen', 'configuratie', 'draaiAlles'] },
  node: { verplicht: ['bestanden'], mag: ['map'] },
  vitest: { verplicht: ['bestanden'], mag: ['map'] },
  playwright: { verplicht: ['bestanden'], mag: ['map', 'schermen', 'draai'] },
  commando: { verplicht: ['als', 'draai'], mag: ['bestanden'] },
};
const LIJSTEN = new Set(['bestanden', 'altijd', 'bouwvlaggen', 'als']);
const BEKENDE_SOORTEN = ['alleen', 'overgeslagen', 'vasteWachttijd', 'tijdmeting', 'broncode'];
const COMMENTAAR = 'commentaar';

const JS_BESTAND = /\.[cm]?[jt]sx?$/;
const JS_TEST = /\.(?:test\.(?:mjs|js|ts|tsx)|spec\.(?:ts|tsx|js))$/;
const PY_TEST = /(?:^|\/)test_[^/]*\.py$/;
const CODE = /\.(?:cs|[cm]?[jt]sx?|py|sh|ps1|sql|astro|vue|svelte)$/;
const SCHERM = /\.(?:tsx|jsx|css|scss|astro|vue|svelte|html)$/;
const VITEST_BRON = /\.(?:[cm]?[jt]sx?|json|css|vue|svelte)$/;
const JS_UITGANGEN = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json'];

export class Instelfout extends Error {}

export function globNaarPatroon(glob) {
  let patroon = '';
  let accolades = 0;
  for (let plek = 0; plek < glob.length; plek++) {
    const teken = glob[plek];
    if (glob.startsWith('**/', plek)) {
      patroon += '(?:.*/)?';
      plek += 2;
    } else if (glob.startsWith('**', plek)) {
      patroon += '.*';
      plek += 1;
    } else if (teken === '*') patroon += '[^/]*';
    else if (teken === '?') patroon += '[^/]';
    else if (teken === '{') {
      patroon += '(?:';
      accolades++;
    } else if (teken === '}' && accolades) {
      patroon += ')';
      accolades--;
    } else if (teken === ',' && accolades) patroon += '|';
    else patroon += teken.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&');
  }
  if (accolades) throw new Instelfout(`accolade niet gesloten in ${glob}`);
  return new RegExp(`^${patroon}$`);
}

const patronen = new Map();

export function past(pad, globs = []) {
  let gevonden = false;
  for (const glob of globs) {
    const isUitzondering = glob.startsWith('!');
    if (!patronen.has(glob)) patronen.set(glob, globNaarPatroon(isUitzondering ? glob.slice(1) : glob));
    if (patronen.get(glob).test(pad)) gevonden = !isUitzondering;
  }
  return gevonden;
}

function isLijst(waarde) {
  return Array.isArray(waarde) && waarde.every((deel) => typeof deel === 'string' && deel !== '');
}

function isTabel(waarde) {
  return typeof waarde === 'object' && waarde !== null && !Array.isArray(waarde);
}

function toetsVelden(waar, waarde, verplicht, mag) {
  if (!isTabel(waarde)) throw new Instelfout(`${waar} moet een object zijn`);
  const ontbreekt = verplicht.filter((veld) => waarde[veld] === undefined);
  if (ontbreekt.length) throw new Instelfout(`${waar} mist ${ontbreekt.join(', ')}`);
  const onbekend = Object.keys(waarde).filter((veld) => !verplicht.includes(veld) && !mag.includes(veld));
  if (onbekend.length) throw new Instelfout(`${waar} heeft een onbekend veld: ${onbekend.join(', ')}`);
}

function toetsLaag(laag) {
  const waar = `laag ${laag?.naam ?? '?'}`;
  const soort = Object.hasOwn(SOORTEN, laag?.soort ?? '') ? SOORTEN[laag.soort] : undefined;
  if (!soort) throw new Instelfout(`${waar} heeft geen geldige soort; kies ${Object.keys(SOORTEN).join(', ')}`);
  toetsVelden(waar, laag, ['naam', 'soort', ...soort.verplicht], ['inAlles', 'statisch', ...soort.mag]);
  for (const [veld, waarde] of Object.entries(laag)) {
    if (veld === 'inAlles' || veld === 'statisch') {
      if (typeof waarde !== 'boolean') throw new Instelfout(`${waar}: ${veld} moet true of false zijn`);
    } else if (veld === 'schermen') {
      if (!isTabel(waarde) || !Object.values(waarde).every(isLijst)) throw new Instelfout(`${waar}: schermen moet per glob een lijst met specs hebben`);
    } else if (LIJSTEN.has(veld)) {
      if (!isLijst(waarde)) throw new Instelfout(`${waar}: ${veld} moet een lijst met tekst zijn`);
    } else if (typeof waarde !== 'string' || waarde === '') throw new Instelfout(`${waar}: ${veld} moet tekst zijn`);
  }
}

export function leesConfiguratie(tekst) {
  let configuratie;
  try {
    configuratie = JSON.parse(tekst);
  } catch (fout) {
    throw new Instelfout(`${CONFIGURATIE} is geen geldige JSON: ${fout.message}`);
  }
  toetsVelden(CONFIGURATIE, configuratie, ['basis', 'lagen'], ['negeer', 'centraal', 'bekend', 'commentaarNegeer']);
  const { basis, lagen, negeer = [], centraal = [], bekend = {}, commentaarNegeer = [] } = configuratie;
  if (typeof basis !== 'string' || basis === '') throw new Instelfout('basis moet tekst zijn');
  if (!isLijst(negeer)) throw new Instelfout('negeer moet een lijst met tekst zijn');
  if (!isLijst(commentaarNegeer)) throw new Instelfout('commentaarNegeer moet een lijst met tekst zijn');
  if (!Array.isArray(lagen)) throw new Instelfout('lagen moet een lijst zijn');
  lagen.forEach(toetsLaag);
  const namen = lagen.map((laag) => laag.naam);
  const dubbel = namen.find((naam, plek) => namen.indexOf(naam) !== plek);
  if (dubbel) throw new Instelfout(`laag ${dubbel} staat er twee keer`);
  if (!Array.isArray(centraal)) throw new Instelfout('centraal moet een lijst zijn');
  for (const regel of centraal) {
    toetsVelden('centraal', regel, ['als', 'lagen'], []);
    if (!isLijst(regel.als) || !isLijst(regel.lagen)) throw new Instelfout('centraal: als en lagen moeten een lijst met tekst zijn');
    const onbekend = regel.lagen.find((naam) => !namen.includes(naam));
    if (onbekend) throw new Instelfout(`centraal noemt een onbekende laag: ${onbekend}`);
  }
  if (!isTabel(bekend)) throw new Instelfout('bekend moet een object zijn');
  for (const [pad, aantallen] of Object.entries(bekend)) {
    toetsVelden(`bekend ${pad}`, aantallen, [], [...BEKENDE_SOORTEN, COMMENTAAR]);
    if (!Object.values(aantallen).every((aantal) => Number.isInteger(aantal) && aantal >= 0)) throw new Instelfout(`bekend ${pad}: een aantal moet een geheel getal zijn`);
  }
  const globs = [negeer, commentaarNegeer, ...centraal.map((regel) => regel.als), ...lagen.flatMap((laag) => [laag.bestanden, laag.als, laag.altijd, Object.keys(laag.schermen ?? {})])];
  globs.forEach((lijst) => past('', lijst));
  return { basis, lagen, negeer, centraal, bekend, commentaarNegeer };
}

function git(wortel, argumenten, { magMislukken = false } = {}) {
  const uitkomst = spawnSync('git', argumenten, { cwd: wortel, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (uitkomst.error) throw new Instelfout(`git startte niet: ${uitkomst.error.message}`);
  if (uitkomst.status === 0) return uitkomst.stdout;
  if (magMislukken) return undefined;
  throw new Instelfout(`git ${argumenten.join(' ')} mislukt: ${uitkomst.stderr.trim()}`);
}

function paden(uitvoer) {
  return uitvoer.split('\0').filter(Boolean);
}

export function openRepo(map) {
  const wortel = git(map, ['rev-parse', '--show-toplevel']).trim();
  const teksten = new Map();
  const isBestand = (pad) => statSync(join(wortel, pad), { throwIfNoEntry: false })?.isFile() ?? false;
  const bestanden = [...new Set(paden(git(wortel, ['ls-files', '-co', '--exclude-standard', '-z'])))].filter(isBestand).sort();
  return {
    wortel,
    bestanden,
    bestaat: new Set(bestanden),
    lees(pad) {
      if (!teksten.has(pad)) teksten.set(pad, readFileSync(join(wortel, pad), 'utf8'));
      return teksten.get(pad);
    },
  };
}

export function zoekWijzigingen(repo, basis) {
  const afsplitsing = git(repo.wortel, ['merge-base', basis, 'HEAD'], { magMislukken: true })?.trim();
  if (!afsplitsing) throw new Instelfout(`geen gezamenlijke commit met ${basis}; haal hem op met git fetch`);
  const gevolgd = paden(git(repo.wortel, ['diff', '--name-only', '--no-renames', '-z', afsplitsing]));
  const nieuw = paden(git(repo.wortel, ['ls-files', '-o', '--exclude-standard', '-z']));
  return { afsplitsing, gewijzigd: [...new Set([...gevolgd, ...nieuw])].sort() };
}

const BESLUITBESTAND = /(^|\/)(besluiten|decisions)\/.*\.md$|(^|\/)[^/]*(besluiten|decisions)[^/]*\.md$/i;
const STATUSREGEL = /^\W*status\**\s*:\W*[\p{L}\p{N}]/iu;
const STATUSKOP = /^#{1,6}\s+status\W*$/i;
const TUSSENKOP = /^#{1,6}\s/;
const LIJSTPUNT = /^([-*+]|\d+\.)\s/;
const TABELSCHEIDING = /^\|[\s:|-]+$/;
const SCHEIDINGSLIJN = /^-{3,}$/;
const CITAATTEKEN = /^(>\s?)+/;

const BESTANDSVERWIJZING = /(?<![\p{L}\p{N}_./-])(?:(?:src|tests|apps|deploy|docs|scripts|tools|e2e|library|\.claude|\.github)\/[\p{L}\p{N}_./-]+|[\p{L}\p{N}_./-]+\.(?:cs|tsx?|mjs|json|md|ya?ml|py|sh|ps1)\b|[\p{L}\p{N}_./-]*\/[\p{L}\p{N}_./-]+\.js\b)(?::\d+(?:-\d+)?)?/gu;

function vergelijkbareTekst(tekst) {
  return tekst.replace(BESTANDSVERWIJZING, '§').replace(/\s+/g, ' ').trim();
}

function tabelcellen(regel) {
  return regel.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(vergelijkbareTekst);
}

function kolomnamen(regel) {
  const aantal = new Map();
  return tabelcellen(regel).map((cel) => {
    const naam = cel.toLowerCase().replaceAll('*', '');
    aantal.set(naam, (aantal.get(naam) ?? 0) + 1);
    return aantal.get(naam) === 1 ? naam : `${naam} ${aantal.get(naam)}`;
  });
}

function leesBlokken(regels) {
  const blokken = [];
  const inKoptekst = regels[0]?.tekst === '---' ? regels.findIndex(({ tekst }, plek) => plek > 0 && tekst === '---') : -1;
  let blok;
  let onderStatuskop = false;
  regels.forEach(({ regel, tekst }, plek) => {
    if (tekst === '' || tekst.startsWith('|') || SCHEIDINGSLIJN.test(tekst)) {
      blok = undefined;
      if (tekst !== '') onderStatuskop = false;
      return;
    }
    const isKop = TUSSENKOP.test(tekst);
    const isStatus = STATUSREGEL.test(tekst) || (onderStatuskop && !isKop);
    onderStatuskop = STATUSKOP.test(tekst);
    if (blok && !isKop && !isStatus && !LIJSTPUNT.test(tekst)) {
      blok.tekst += ` ${tekst}`;
      return;
    }
    blok = { regel, tekst, isKop, isStatus };
    blokken.push(blok);
    if (isKop || isStatus || plek < inKoptekst) blok = undefined;
  });
  return blokken.map((gelezen) => ({ ...gelezen, inhoud: gelezen.isStatus ? 'status' : vergelijkbareTekst(gelezen.tekst) }));
}

function leesRijen(regels) {
  const rijen = [];
  let kolommen;
  for (const { regel, tekst } of regels) {
    if (!tekst.startsWith('|')) kolommen = undefined;
    else if (!TABELSCHEIDING.test(tekst)) {
      kolommen ??= kolomnamen(tekst);
      rijen.push({ regel, tekst, cellen: new Map(tabelcellen(tekst).map((cel, plek) => [kolommen[plek], cel])) });
    }
  }
  return rijen;
}

function leesBesluittekst(tekst) {
  const regels = tekst.split('\n').map((ruw, plek) => ({ regel: plek + 1, tekst: ruw.trim().replace(CITAATTEKEN, '') }));
  return { blokken: leesBlokken(regels), rijen: leesRijen(regels) };
}

function zonderTegenhanger(oud, nieuw, vergelijkingen) {
  const vrij = [...nieuw];
  return vergelijkingen.reduce((over, isGelijk) => over.filter((item) => {
    const plek = vrij.findIndex((kandidaat) => isGelijk(item, kandidaat));
    if (plek >= 0) vrij.splice(plek, 1);
    return plek < 0;
  }), oud);
}

const isZelfdeBlok = (oud, nieuw) => oud.isKop === nieuw.isKop && oud.inhoud === nieuw.inhoud;
const isAangevuldBlok = (oud, nieuw) => !oud.isKop && !oud.isStatus && nieuw.inhoud.startsWith(`${oud.inhoud} `);
const isZelfdeRij = (oud, nieuw) => [...oud.cellen].every(([kolom, cel]) => cel === nieuw.cellen.get(kolom));
const isRijMetAndereStatus = (oud, nieuw) => [...oud.cellen].every(([kolom, cel]) => cel === nieuw.cellen.get(kolom) || (kolom === 'status' && Boolean(nieuw.cellen.get(kolom))));

function zoekGewijzigdeBesluittekst(oudeTekst, nieuweTekst) {
  const oud = leesBesluittekst(oudeTekst);
  const nieuw = leesBesluittekst(nieuweTekst);
  return [
    ...zonderTegenhanger(oud.blokken, nieuw.blokken, [isZelfdeBlok, isAangevuldBlok]),
    ...zonderTegenhanger(oud.rijen, nieuw.rijen, [isZelfdeRij, isRijMetAndereStatus]),
  ];
}

export function zoekVerdwenenBesluiten(repo, afsplitsing) {
  const inBasis = paden(git(repo.wortel, ['ls-tree', '-r', '--name-only', '-z', afsplitsing])).filter((pad) => BESLUITBESTAND.test(pad) && !pad.startsWith('changelog.d/'));
  const huidige = new Set(repo.bestanden.filter((pad) => BESLUITBESTAND.test(pad)).map(repo.lees));
  return inBasis.flatMap((pad) => {
    const oud = git(repo.wortel, ['show', `${afsplitsing}:${pad}`]);
    if (huidige.has(oud)) return [];
    if (!repo.bestaat.has(pad)) return [{ bestand: pad, regel: 1, fout: 'besluitbestand is verwijderd; een besluit blijft staan' }];
    return zoekGewijzigdeBesluittekst(oud, repo.lees(pad))
      .map(({ regel, tekst }) => ({ bestand: pad, regel, fout: `besluit is verwijderd of herschreven; laat de tekst staan en zet de status op vervangen: ${tekst.slice(0, 80)}` }));
  });
}

const CSHARP_TEKST = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|("{3,})[\s\S]*?\1|(?:@\$?|\$@)"(?:[^"]|"")*"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'/g;
const CSHARP_TYPE = /\b(?:class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+(?!where\b|class\b|struct\b)([\p{L}_][\p{L}\p{N}_]*)/u;
const CSHARP_DEEL = new RegExp(`(?<ruimte>\\bnamespace\\s+[\\w.]+)|(?<teken>[{};])|${CSHARP_TYPE.source}`, 'gu');
const WOORD = /[\p{L}_][\p{L}\p{N}_]*/gu;
const AFGELEID_ATTRIBUUT = /\bclass\s+(\w+)[^{;]*?:\s*(?:\w+\.)*\w*(?:Fact|Theory)(?:Attribute)?\b/g;

function zonderTekst(csharp) {
  return csharp.replace(CSHARP_TEKST, (stuk) => stuk.replace(/[^\n]/g, ' '));
}

export function leesTypes(csharp) {
  const tekst = zonderTekst(csharp);
  const namen = new Set();
  const buitenste = [];
  const stapel = [];
  let wachtend;
  for (const deel of tekst.matchAll(CSHARP_DEEL)) {
    const { ruimte, teken } = deel.groups;
    const naam = deel[3];
    if (ruimte) wachtend = { soort: 'ruimte' };
    else if (naam) {
      namen.add(naam);
      wachtend = { soort: 'type' };
      if (!stapel.some((open) => open.soort === 'type')) {
        wachtend.type = { naam, start: deel.index, einde: tekst.length, kop: '' };
        buitenste.push(wachtend.type);
      }
    } else if (teken === '{') {
      if (wachtend?.type) wachtend.type.kop = tekst.slice(wachtend.type.start, deel.index);
      stapel.push(wachtend ?? { soort: 'blok' });
      wachtend = undefined;
    } else if (teken === '}') {
      const dicht = stapel.pop();
      if (dicht?.type) dicht.type.einde = deel.index;
    } else {
      if (wachtend?.type) {
        wachtend.type.einde = deel.index;
        wachtend.type.kop = tekst.slice(wachtend.type.start, deel.index);
      }
      wachtend = undefined;
    }
  }
  return { tekst, namen, buitenste, heeftNaamruimte: /\bnamespace\s/.test(tekst) };
}

export function zoekAfgeleideAttributen(teksten) {
  const namen = new Set();
  for (const tekst of teksten) for (const [, naam] of tekst.matchAll(AFGELEID_ATTRIBUUT)) namen.add(naam.replace(/Attribute$/, ''));
  return namen;
}

function testAttribuut(afgeleid) {
  const namen = ['\\w*(?:Fact|Theory)', ...afgeleid].join('|');
  return new RegExp(`(?:^|[{};\\]])[ \\t]*\\[\\s*(?:[^\\]\\n]*,[ \\t]*)?(?:\\w+\\.)*(?:${namen})(?:Attribute)?\\s*(?=[(\\],])`, 'gm');
}

function woordenVan(tekst) {
  return new Set(tekst.match(WOORD) ?? []);
}

export function maakTestindex(repo, laag) {
  const bestanden = repo.bestanden.filter((pad) => pad.endsWith('.cs') && past(pad, laag.bestanden));
  const attribuut = testAttribuut(zoekAfgeleideAttributen(bestanden.map(repo.lees)));
  const gelezen = bestanden.map((pad) => ({ pad, ...leesTypes(repo.lees(pad)) }));
  const klassen = new Map();
  const voegToe = (type, bestand) => klassen.set(type.naam, { heeftNaamruimte: bestand.heeftNaamruimte });
  for (const bestand of gelezen) {
    for (const { index } of bestand.tekst.matchAll(attribuut)) {
      const type = bestand.buitenste.find((kandidaat) => index >= kandidaat.start && index <= kandidaat.einde);
      if (type) voegToe(type, bestand);
    }
  }
  const erft = (type, namen) => [...woordenVan(type.kop)].some((woord) => woord !== type.naam && namen.has(woord));
  const koppen = gelezen.flatMap((bestand) => bestand.buitenste.map((type) => ({ type, bestand })));
  for (let aantal = -1; aantal !== klassen.size;) {
    aantal = klassen.size;
    for (const { type, bestand } of koppen) if (!klassen.has(type.naam) && erft(type, klassen)) voegToe(type, bestand);
  }
  const testklassen = (bestand) => bestand.buitenste.map((type) => type.naam).filter((naam) => klassen.has(naam));
  return {
    klassen,
    bestanden: gelezen.map((bestand) => ({ pad: bestand.pad, klassen: testklassen(bestand), woorden: woordenVan(repo.lees(bestand.pad)) })).filter((bestand) => bestand.klassen.length),
    metErfgenamen(namen) {
      const alle = new Set(namen);
      for (let aantal = -1; aantal !== alle.size;) {
        aantal = alle.size;
        for (const { type } of koppen) if (klassen.has(type.naam) && erft(type, alle)) alle.add(type.naam);
      }
      return alle;
    },
  };
}

function typenamenVan(repo, afsplitsing, pad) {
  const oud = git(repo.wortel, ['show', `${afsplitsing}:${pad}`], { magMislukken: true }) ?? '';
  const nieuw = repo.bestaat.has(pad) ? repo.lees(pad) : '';
  return new Set([...leesTypes(oud).namen, ...leesTypes(nieuw).namen]);
}

export function kiesTestbestanden(repo, index, afsplitsing, pad) {
  if (!pad.endsWith('.cs') || `/${pad}`.includes('/Migrations/')) return [];
  const namen = [...typenamenVan(repo, afsplitsing, pad)];
  return index.bestanden.filter((bestand) => bestand.pad === pad || namen.some((naam) => bestand.woorden.has(naam)));
}

function projectmap(project) {
  return /\.\w*(?:proj|slnx?)$/.test(project) ? posix.dirname(project) : project.replace(/\/$/, '');
}

function kiesDotnet(repo, laag, { afsplitsing, gewijzigd }) {
  const altijd = gewijzigd.filter((pad) => past(pad, laag.altijd));
  if (altijd.length) return { heel: `${altijd[0]} valt onder altijd`, gedekt: [] };
  const map = `${projectmap(laag.project)}/`;
  const project = gewijzigd.find((pad) => pad.startsWith(map) && pad.endsWith('proj'));
  if (project) return { heel: `${project} is gewijzigd`, gedekt: [project] };
  const kandidaten = gewijzigd.filter((pad) => pad.endsWith('.cs') || pad.startsWith(map));
  if (!kandidaten.length) return { gekozen: [], gedekt: [] };
  const index = maakTestindex(repo, laag);
  const namen = new Set();
  const gedekt = [];
  for (const pad of kandidaten) {
    const bestandsnaam = posix.basename(pad);
    const gekozen = pad.endsWith('.cs') ? kiesTestbestanden(repo, index, afsplitsing, pad) : index.bestanden.filter((bestand) => repo.lees(bestand.pad).includes(bestandsnaam));
    if (gekozen.length) gedekt.push(pad);
    gekozen.forEach((bestand) => bestand.klassen.forEach((naam) => namen.add(naam)));
  }
  const klassen = [...index.metErfgenamen(namen)].sort();
  if (klassen.length > MAX_KLASSEN) return { heel: `${klassen.length} klassen geraakt`, gedekt };
  const filter = klassen.map((naam) => klasseFilter(naam, index.klassen.get(naam).heeftNaamruimte)).join('|');
  if (filter.length > MAX_TEKENS_FILTER) return { heel: `${klassen.length} klassen geraakt`, gedekt };
  return { gekozen: klassen, gedekt, filter };
}

export function klasseFilter(naam, heeftNaamruimte) {
  const begin = heeftNaamruimte ? '.' : '';
  return `FullyQualifiedName~${begin}${naam}.|FullyQualifiedName~${begin}${naam}+`;
}

function verwijzingen(tekst) {
  const gevonden = new Set();
  for (const patroon of [/'([^'\s$]{1,200})'/g, /"([^"\s$]{1,200})"/g, /`([^`\s$]{1,200})`/g]) {
    for (const [, waarde] of tekst.matchAll(patroon)) if (/[./]/.test(waarde)) gevonden.add(waarde.replace(/\?.*$/, ''));
  }
  return gevonden;
}

function mogelijkePaden(pad) {
  const zonderUitgang = pad.replace(/\.[cm]?jsx?$/, '');
  const alsTypescript = zonderUitgang === pad ? [] : ['.ts', '.tsx', '.mts'].map((uitgang) => zonderUitgang + uitgang);
  return [pad, ...alsTypescript, ...JS_UITGANGEN.map((uitgang) => pad + uitgang), ...JS_UITGANGEN.map((uitgang) => `${pad}/index${uitgang}`)];
}

export function maakImportgraaf(repo, gewijzigd) {
  const alle = new Set([...repo.bestanden, ...gewijzigd]);
  const opNaam = Map.groupBy(alle, (pad) => posix.basename(pad));
  const gebruikers = new Map();
  const losseVerwijzingen = [];
  const verbind = (doel, gebruiker) => {
    if (doel === gebruiker) return;
    if (!gebruikers.has(doel)) gebruikers.set(doel, new Set());
    gebruikers.get(doel).add(gebruiker);
  };
  for (const pad of repo.bestanden.filter((bestand) => JS_BESTAND.test(bestand))) {
    const map = posix.dirname(pad);
    for (const verwijzing of verwijzingen(repo.lees(pad))) {
      const naastElkaar = posix.join(map, verwijzing);
      if (/^\.\.?(?:\/|$)/.test(verwijzing)) {
        const doel = mogelijkePaden(naastElkaar).find((kandidaat) => alle.has(kandidaat));
        if (doel) verbind(doel, pad);
        continue;
      }
      losseVerwijzingen.push({ verwijzing, pad });
      if (!JS_TEST.test(pad)) continue;
      const zelfdeNaam = opNaam.get(verwijzing) ?? [];
      const doel = [naastElkaar, verwijzing].find((kandidaat) => alle.has(kandidaat)) ?? (zelfdeNaam.length === 1 ? zelfdeNaam[0] : undefined);
      if (doel) verbind(doel, pad);
    }
  }
  return {
    gebruikersVan(pad) {
      const bereikt = new Set([pad]);
      for (const huidig of bereikt) for (const gebruiker of gebruikers.get(huidig) ?? []) bereikt.add(gebruiker);
      return bereikt;
    },
    losseGebruikersVan(pad) {
      const zonderUitgang = pad.replace(/(?:\/index)?\.[^/.]+$/, '');
      const einde = `/${posix.basename(zonderUitgang)}`;
      const direct = losseVerwijzingen.filter(({ verwijzing }) => verwijzing.replace(/\.[cm]?[jt]sx?$/, '').endsWith(einde)).map((los) => los.pad);
      return new Set([...(gebruikers.get(pad) ?? []), ...direct]);
    },
  };
}

function testbestandenVan(repo, laag) {
  return repo.bestanden.filter((pad) => JS_TEST.test(pad) && past(pad, laag.bestanden));
}

function kiesViaImports(repo, laag, wijzigingen) {
  const tests = new Set(testbestandenVan(repo, laag));
  const gekozen = new Set();
  const gedekt = [];
  for (const pad of wijzigingen.gewijzigd) {
    const geraakt = [...wijzigingen.graaf().gebruikersVan(pad)].filter((bestand) => tests.has(bestand));
    if (geraakt.length) gedekt.push(pad);
    geraakt.forEach((bestand) => gekozen.add(bestand));
  }
  return { gekozen: [...gekozen].sort(), gedekt };
}

function inMap(pad, map = '.') {
  const begin = posix.normalize(map).replace(/\/$/, '');
  return begin === '.' || pad.startsWith(`${begin}/`);
}

function kiesVitest(repo, laag, wijzigingen) {
  const bronnen = wijzigingen.gewijzigd.filter((pad) => inMap(pad, laag.map) && VITEST_BRON.test(pad));
  const gekozen = new Set();
  for (const pad of bronnen) {
    if (repo.bestaat.has(pad)) gekozen.add(pad);
    else for (const gebruiker of wijzigingen.graaf().losseGebruikersVan(pad)) if (inMap(gebruiker, laag.map)) gekozen.add(gebruiker);
  }
  const lijst = [...gekozen].sort();
  return { gekozen: lijst, gedekt: bronnen, heeftTestGewijzigd: lijst.some((pad) => JS_TEST.test(pad) && past(pad, laag.bestanden)) };
}

function specsOpNaam(tests, naam) {
  return tests.filter((pad) => pad === naam || pad.endsWith(`/${naam}`));
}

function kiesPlaywright(repo, laag, wijzigingen) {
  const { gekozen, gedekt } = kiesViaImports(repo, laag, wijzigingen);
  const tests = testbestandenVan(repo, laag);
  const alle = new Set(gekozen);
  const zonderRegel = [];
  for (const pad of wijzigingen.gewijzigd.filter((bestand) => inMap(bestand, laag.map))) {
    const regels = Object.entries(laag.schermen ?? {}).filter(([glob]) => past(pad, [glob]));
    const specs = regels.flatMap(([, namen]) => namen.flatMap((naam) => specsOpNaam(tests, naam)));
    if (specs.length) gedekt.push(pad);
    specs.forEach((spec) => alle.add(spec));
    if (!regels.length && SCHERM.test(pad) && !JS_TEST.test(pad) && !past(pad, laag.bestanden)) zonderRegel.push(pad);
  }
  const melding = zonderRegel.length ? `${laag.naam}: geen regel in schermen voor ${opsomming(zonderRegel)}` : undefined;
  return { gekozen: [...alle].sort(), gedekt, melding };
}

function kiesCommando(repo, laag, { gewijzigd }) {
  const gekozen = gewijzigd.filter((pad) => past(pad, laag.als) || past(pad, laag.bestanden));
  return { gekozen, gedekt: gekozen };
}

const KIEZERS = { dotnet: kiesDotnet, node: kiesViaImports, vitest: kiesVitest, playwright: kiesPlaywright, commando: kiesCommando };

function opsomming(lijst, hoogstens = 5) {
  const rest = lijst.length - hoogstens;
  return lijst.slice(0, hoogstens).join(', ') + (rest > 0 ? ` en nog ${rest}` : '');
}

export function kies(repo, configuratie, { afsplitsing, gewijzigd: alle }) {
  const gewijzigd = alle.filter((pad) => !past(pad, configuratie.negeer));
  let graaf;
  const wijzigingen = { afsplitsing, gewijzigd, graaf: () => (graaf ??= maakImportgraaf(repo, gewijzigd)) };
  const gedekt = new Set();
  const meldingen = [];
  const centraal = new Map();
  for (const regel of configuratie.centraal) {
    for (const pad of gewijzigd.filter((bestand) => past(bestand, regel.als))) {
      gedekt.add(pad);
      regel.lagen.forEach((naam) => centraal.has(naam) || centraal.set(naam, pad));
    }
  }
  const keuzes = configuratie.lagen.map((laag) => {
    if (centraal.has(laag.naam)) return { laag, heel: `${centraal.get(laag.naam)} is centraal` };
    const keuze = KIEZERS[laag.soort](repo, laag, wijzigingen);
    keuze.gedekt.forEach((pad) => gedekt.add(pad));
    if (keuze.melding) meldingen.push(keuze.melding);
    return { laag, ...keuze };
  }).filter((keuze) => keuze.heel || keuze.gekozen.length);
  const heleLagen = keuzes.filter((keuze) => keuze.heel).map((keuze) => keuze.laag);
  const draaitAl = (pad) => gedekt.has(pad) || heleLagen.some((laag) => past(pad, laag.bestanden) || past(pad, laag.als));
  const ongedekt = gewijzigd.filter((pad) => CODE.test(pad) && !past(pad, GEDEELDE_KOPIEEN) && !draaitAl(pad));
  if (ongedekt.length) meldingen.push(`geen gerichte test gevonden voor ${opsomming(ongedekt)}`);
  return { gewijzigd, keuzes, meldingen };
}

export function splitsOpdracht(tekst) {
  const delen = [];
  for (const [stuk] of tekst.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)) delen.push(stuk.replace(/"([^"]*)"|'([^']*)'/g, (_, dubbel, enkel) => dubbel ?? enkel));
  return delen;
}

function npx(argumenten) {
  return process.platform === 'win32' ? ['cmd', '/d', '/s', '/c', 'npx', '--no-install', ...argumenten] : ['npx', '--no-install', ...argumenten];
}

function vanuit(map = '.') {
  return (pad) => posix.relative(posix.normalize(map), pad);
}

function letterlijk(pad) {
  return pad.replace(/[\\^$*+?()[\]{}|]/g, '\\$&');
}

export function maakOpdracht(repo, keuze, afsplitsing) {
  const { laag, heel } = keuze;
  const gekozen = heel ? undefined : keuze.gekozen;
  if (laag.soort === 'dotnet') {
    if (heel && laag.draaiAlles) return { shell: laag.draaiAlles };
    const configuratie = laag.configuratie ? ['-c', laag.configuratie] : [];
    return { delen: ['dotnet', 'test', laag.project, '--no-build', '--nologo', ...configuratie, ...(heel ? [] : ['--filter', keuze.filter])] };
  }
  if (laag.soort === 'commando') return { shell: laag.draai.replaceAll('{basis}', () => afsplitsing()) };
  const map = laag.map;
  if (laag.soort === 'node') {
    const tests = gekozen ?? testbestandenVan(repo, laag);
    return { delen: [process.execPath, '--test', '--test-reporter=spec', ...tests.map(vanuit(map))], map, isLeeg: tests.length === 0 };
  }
  if (laag.soort === 'vitest') return { delen: npx(gekozen ? ['vitest', 'related', '--run', '--passWithNoTests', ...gekozen.map(vanuit(map))] : ['vitest', 'run']), map };
  const specs = (gekozen ?? []).map(vanuit(map)).map(letterlijk);
  if (laag.draai) return { delen: [...splitsOpdracht(laag.draai), ...specs] };
  return { delen: npx(['playwright', 'test', ...specs]), map };
}

function bouwOpdracht(laag, metVlaggen) {
  const configuratie = laag.configuratie ? ['-c', laag.configuratie] : [];
  return { delen: ['dotnet', 'build', laag.project, '--nologo', '-v', 'q', ...configuratie, ...(metVlaggen ? laag.bouwvlaggen ?? [] : [])] };
}

function toonOpdracht({ delen, shell, map }) {
  const tekst = shell ?? delen.map((deel) => (deel === process.execPath ? 'node' : /[\s|&;<>()$`\\"'*?[\]{}]/.test(deel) ? `'${deel}'` : deel)).join(' ');
  return map && map !== '.' ? `(in ${map}) ${tekst}` : tekst;
}

function omgeving() {
  const waarden = { ...process.env, NO_COLOR: '1', DOTNET_CLI_UI_LANGUAGE: 'en', PLAYWRIGHT_HTML_OPEN: 'never' };
  delete waarden.FORCE_COLOR;
  delete waarden.NODE_TEST_CONTEXT;
  return waarden;
}

function voerUit(repo, opdracht, log) {
  const uitvoer = openSync(log, 'w');
  const start = Date.now();
  const opties = { cwd: join(repo.wortel, opdracht.map ?? '.'), env: omgeving(), stdio: ['ignore', uitvoer, uitvoer] };
  let uitkomst;
  try {
    uitkomst = opdracht.shell ? spawnSync(opdracht.shell, { ...opties, shell: true }) : spawnSync(opdracht.delen[0], opdracht.delen.slice(1), opties);
  } finally {
    closeSync(uitvoer);
  }
  const tekst = readFileSync(log, 'utf8').replace(/\u001b\[[\d;]*[A-Za-z]/g, '').replaceAll('\r\n', '\n');
  const startfout = uitkomst.error ? `startte niet: ${uitkomst.error.message}\n` : '';
  return { isGoed: uitkomst.status === 0, reden: uitkomst.error ? 'startte niet' : uitkomst.signal ? `gestopt door ${uitkomst.signal}` : `exit ${uitkomst.status}`, tekst: startfout + tekst, seconden: Math.round((Date.now() - start) / 1000) };
}

function som(tekst, patroon) {
  return [...tekst.matchAll(patroon)].reduce((totaal, [, aantal]) => totaal + Number(aantal), 0);
}

const TELLERS = {
  dotnet: { herken: /\bTotal: +\d+|^\s*total: \d+/m, totaal: /(?:\bTotal: +|^\s*total: )(\d+)/gm, overgeslagen: /(?:\bSkipped: +|^\s*skipped: )(\d+)/gm },
  node: { herken: /^(?:ℹ|#) tests \d+/m, totaal: /^(?:ℹ|#) tests (\d+)/gm, overgeslagen: /^(?:ℹ|#) skipped (\d+)/gm },
  vitest: { herken: /^\s*Tests +.*\(\d+\)/m, totaal: /^\s*Tests +.*\((\d+)\)/gm, overgeslagen: /^\s*Tests +.*?(\d+) skipped/gm },
  playwright: { herken: /^\s+\d+ (?:passed|failed|flaky|skipped)\b/m, totaal: /^\s+(\d+) (?:passed|failed|flaky|skipped)\b/gm, overgeslagen: /^\s+(\d+) skipped\b/gm },
  python: { herken: /^Ran \d+ tests? in /m, totaal: /^Ran (\d+) tests? in /gm, overgeslagen: /\bskipped=(\d+)/g },
};

export function telTests(soort, tekst) {
  const tellers = (TELLERS[soort] ? [TELLERS[soort]] : Object.values(TELLERS)).filter((teller) => teller.herken.test(tekst));
  if (!tellers.length) return undefined;
  const totaal = tellers.reduce((aantal, teller) => aantal + som(tekst, teller.totaal), 0);
  const overgeslagen = tellers.reduce((aantal, teller) => aantal + som(tekst, teller.overgeslagen), 0);
  return { gedraaid: Math.max(0, totaal - overgeslagen), overgeslagen };
}

const FOUTREGEL = /^\s*(?:Failed |✖|×|✘|FAIL\b|not ok|\d+\) |ERROR\b|Traceback)|\berror(?: [A-Z]+\d+)?:|\b\w*Error\b.*:|startte niet:/;

export function foutregels(tekst) {
  const samenvatting = tekst.lastIndexOf('✖ failing tests:');
  const regels = (samenvatting < 0 ? tekst : tekst.slice(samenvatting)).split('\n').filter((regel) => regel.trim());
  const gekozen = new Set();
  regels.forEach((regel, plek) => {
    if (!FOUTREGEL.test(regel)) return;
    for (let volgende = plek; volgende < Math.min(regels.length, plek + REGELS_NA_FOUT); volgende++) gekozen.add(volgende);
  });
  const uitgelicht = [...gekozen].sort((links, rechts) => links - rechts).map((plek) => regels[plek]);
  return (uitgelicht.length ? [...new Set(uitgelicht)].slice(0, MAX_FOUTREGELS) : regels.slice(-MAX_FOUTREGELS)).map((regel) => regel.slice(0, 300));
}

function beoordeel(keuze, opdracht, uitslag) {
  const { laag } = keuze;
  const eigenCommando = Boolean(opdracht.shell);
  const telling = telTests(eigenCommando ? undefined : laag.soort, uitslag.tekst);
  const aantal = telling ? `${telling.gedraaid} tests${telling.overgeslagen ? `, ${telling.overgeslagen} overgeslagen` : ''}` : 'aantal tests onbekend';
  if (!uitslag.isGoed) return { fout: uitslag.reden, aantal };
  const magLeeg = laag.soort === 'vitest' && !keuze.heel && !keuze.heeftTestGewijzigd;
  if (magLeeg && !telling?.gedraaid) return { aantal: 'geen test gevonden bij de gewijzigde bestanden' };
  const moetTellen = !eigenCommando && laag.soort !== 'playwright';
  const hoortTestsTeDraaien = laag.soort !== 'commando' || laag.bestanden;
  if ((telling ?? { gedraaid: moetTellen ? 0 : 1 }).gedraaid === 0 && hoortTestsTeDraaien) return { fout: 'er draaide geen enkele test', aantal };
  return { aantal: telling || moetTellen ? aantal : 'klaar' };
}

function draai(repo, keuzes, { isGeraakt, afsplitsing, meld }) {
  const map = mkdtempSync(join(tmpdir(), 'newdata-test-'));
  const metVlaggen = isGeraakt && !process.env.CI;
  const gebouwd = new Map();
  let isRood = false;
  const meldRood = (naam, reden, tekst, log) => {
    isRood = true;
    meld([`${naam}: ROOD, ${reden}`, ...foutregels(tekst), `volledig log: ${log}`].join('\n'));
  };
  keuzes.forEach((keuze, plek) => {
    const { laag } = keuze;
    const log = join(map, `${plek + 1}-${laag.naam.replace(/[^\w-]/g, '_')}.log`);
    if (laag.soort === 'dotnet') {
      const bouwen = bouwOpdracht(laag, metVlaggen);
      const sleutel = JSON.stringify([laag.project, laag.configuratie]);
      if (!gebouwd.has(sleutel)) {
        const bouwlog = log.replace(/\.log$/, '-bouwen.log');
        gebouwd.set(sleutel, { ...voerUit(repo, bouwen, bouwlog), log: bouwlog });
      }
      const bouw = gebouwd.get(sleutel);
      if (!bouw.isGoed) return meldRood(laag.naam, `bouwen mislukt, ${bouw.reden}, ${bouw.seconden} s`, bouw.tekst, bouw.log);
    }
    const opdracht = maakOpdracht(repo, keuze, afsplitsing);
    if (opdracht.isLeeg) return meldRood(laag.naam, 'geen testbestanden onder deze laag', '', CONFIGURATIE);
    const uitslag = voerUit(repo, opdracht, log);
    const { fout, aantal } = beoordeel(keuze, opdracht, uitslag);
    if (fout) meldRood(laag.naam, `${fout}, ${aantal}, ${uitslag.seconden} s`, uitslag.tekst, log);
    else meld(`${laag.naam}: ${aantal}, ${uitslag.seconden} s`);
  });
  if (!isRood) rmSync(map, { recursive: true, force: true });
  return isRood ? 1 : 0;
}

function regelnummer(tekst, plek) {
  return tekst.slice(0, plek).split('\n').length;
}

export function leesArgumenten(tekst, vanaf) {
  const einde = tekst.indexOf('\n', vanaf);
  const open = tekst.indexOf('(', vanaf);
  if (open < 0 || (einde >= 0 && open > einde)) return tekst.slice(vanaf, einde < 0 ? undefined : einde);
  let haakjes = 0;
  let accolades = 0;
  let uit = '';
  for (let plek = open; plek < Math.min(tekst.length, open + 5000); plek++) {
    const teken = tekst[plek];
    if (teken === '"' || teken === "'" || teken === '`') {
      const begin = plek;
      for (plek++; plek < tekst.length && tekst[plek] !== teken && (teken === '`' || tekst[plek] !== '\n'); plek++) if (tekst[plek] === '\\') plek++;
      if (!accolades) uit += tekst.slice(begin, plek + 1);
      continue;
    }
    if (teken === '{') accolades++;
    if (!accolades) uit += teken;
    if (teken === '}') accolades--;
    if (teken === '(') haakjes++;
    if (teken === ')' && --haakjes === 0) break;
  }
  return uit;
}

const JS_BEGIN = '(?<![\\w.$])(?:test|it|describe|suite|context)';
const VERBODEN = {
  js: {
    alleen: [new RegExp(`${JS_BEGIN}(?:\\.\\w+)*\\.only\\b`, 'g'), new RegExp(`${JS_BEGIN}\\([^\\n]*\\bonly:\\s*true\\b`, 'g')],
    overgeslagen: [new RegExp(`${JS_BEGIN}(?:\\.\\w+)*\\.(?:skip|fixme|skipIf|runIf)\\b`, 'g'), /(?<![\w.$])x(?:it|test|describe)(?=\()/g, /(?<![\w.$])t\.skip(?=\()/g],
    vasteWachttijd: [/\bwaitForTimeout\s*\(/g],
  },
  cs: {
    overgeslagen: [/\bSkip\.(?:If|IfNot)\s*(?=\()/g, /\bAssert\.Skip\w*\s*(?=\()/g],
    vasteWachttijd: [/\bThread\.Sleep\s*\(/g],
  },
  py: {
    overgeslagen: [/@(?:unittest\.)?skip(?:If|Unless)?\b/g, /\bself\.skipTest\b/g, /@pytest\.mark\.skip(?:if)?\b/g, /\bpytest\.skip\b/g],
    vasteWachttijd: [/\btime\.sleep\s*\(\s*(?<seconden>[^)]*)\)/g],
  },
};
const JS_SKIP_OPTIE = new RegExp(`${JS_BEGIN}\\([^\\n]*\\{[^}\\n]*\\bskip:\\s*(?!false\\b|undefined\\b)[^\\n]*`, 'g');
const CS_ATTRIBUUT = /\[\s*(?:[\w.]+\s*,\s*)*\w+\s*(?=\([^\]]*\bSkip\s*=)/g;
const ISSUE = /#\d+\b/;

const KLOK = String.raw`(?:Date\.now\(\)|performance\.now\(\)|process\.hrtime(?:\.bigint)?\(\)|time\.(?:monotonic|perf_counter|time)(?:_ns)?\(\)|DateTime(?:Offset)?\.(?:Utc)?Now|Stopwatch\.GetTimestamp\(\))`;
const NAAM = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const TOETS = /\b(?:assert\w*|expect\w*|Should\w*)\b|\bAssert\./;
const VERGELIJKING = /\s[<>]=?\s/;
const VANGNET = /^\s*(?:\}\s*)?(?:while|for|if|elif|else if|do)\b|\bwhile\s*\(/;

function namenUit(tekst, patroon) {
  return [...tekst.matchAll(patroon)].map(([, naam]) => naam.replaceAll('$', '\\$'));
}

function keuzeUit(namen) {
  return namen.length ? `(?<![\\p{L}\\p{N}_$])(?:${[...new Set(namen)].join('|')})(?![\\p{L}\\p{N}_$])` : '(?!)';
}

function heleOpdracht(regels, begin) {
  let tekst = regels[begin];
  const open = () => (tekst.match(/\(/g)?.length ?? 0) - (tekst.match(/\)/g)?.length ?? 0);
  let laatste = begin;
  while (open() > 0 && laatste + 1 < regels.length && laatste < begin + 6) tekst += ` ${regels[++laatste].trim()}`;
  return open() > 0 ? { tekst: regels[begin], laatste: begin } : { tekst, laatste };
}

function peiltVoorwaarde(kop) {
  const delen = kop.slice(1, -1).split(';');
  if (delen.length !== 3) return false;
  const [voorwaarde, stap] = [delen[1].trim(), delen[2]];
  const teller = stap.match(WOORD)?.[0];
  return /&&|\|\|/.test(voorwaarde) || !teller || !woordenVan(voorwaarde).has(teller);
}

function isPeillus(tekst) {
  if (/^\s*(?:while|do)\b/.test(tekst)) return true;
  const lus = tekst.match(/^\s*for\s*(?:await\s*)?(?=\()/);
  return Boolean(lus) && peiltVoorwaarde(leesArgumenten(tekst, lus[0].length));
}

function staatInWachtlus(regels, plek) {
  let inspringing = regels[plek].search(/\S/);
  for (let eerder = plek - 1; eerder >= 0 && inspringing > 0; eerder--) {
    const diepte = regels[eerder].search(/\S/);
    if (diepte < 0 || diepte >= inspringing) continue;
    if (isPeillus(regels.slice(eerder, eerder + 10).join('\n'))) return true;
    if (!/^\s*[{)]/.test(regels[eerder])) inspringing = diepte;
  }
  return false;
}

const GETAL = String.raw`(?<getal>\d[\d_]*(?:\.\d+)?)`;
const JS_TIMERBELOFTE = new RegExp(String.raw`\bnew\s+Promise\s*(?:<[^>]*>)?\s*\(\s*\(?\s*(?<klaar>[\w$]+)[^)=]*\)?\s*=>\s*\{?\s*(?:(?:window|globalThis)\.)?setTimeout\s*\(\s*(?:\k<klaar>|\(\)\s*=>\s*\k<klaar>\([^)]*\))\s*,\s*${GETAL}\s*\)`, 'g');
const JS_TIMERIMPORT = /(?:import\s+(?<import>[^;'"]+?)\s+from\s*|(?:const|let|var)\s+(?<const>[^;=]+?)\s*=\s*(?:await\s+import|require)\s*\(\s*)['"](?:node:)?timers\/promises['"]/g;
const CS_WACHT = new RegExp(String.raw`\bawait\s+Task\.Delay\(\s*${GETAL}\s*\)`, 'g');
const CS_WACHT_TIJDSDUUR = new RegExp(String.raw`\bTask\.Delay\(\s*TimeSpan\.From(?<eenheid>Milliseconds|Seconds|Minutes|Hours|Days)\(\s*${GETAL}\s*\)\s*\)`, 'g');
const SECONDEN_PER_EENHEID = { Milliseconds: 0.001, Seconds: 1, Minutes: 60, Hours: 3600, Days: 86_400 };
const WEDLOOP = /(?:\bPromise\.race|\bTask\.WhenAny)\s*\([^;]*$/;

function timernamen(tekst) {
  return [...tekst.matchAll(JS_TIMERIMPORT)].flatMap(({ groups }) => {
    const invoer = groups.import ?? groups.const;
    const los = invoer.match(/\{[^}]*\bsetTimeout\b(?:\s*(?:as|:)\s*([\w$]+))?/);
    if (los) return [los[1] ?? 'setTimeout'];
    const geheel = invoer.match(/^(?:\*\s*as\s+)?([\w$]+)$/);
    return geheel ? [`${geheel[1]}.setTimeout`] : [];
  });
}

function zoekTimerwachten(taal, tekst, timers) {
  const patronen = taal === 'cs' ? [CS_WACHT, CS_WACHT_TIJDSDUUR] : [];
  if (taal === 'js') {
    const namen = timers.map((naam) => naam.replace(/[.$]/g, '\\$&'));
    patronen.push(JS_TIMERBELOFTE, ...namen.map((naam) => new RegExp(String.raw`(?<![\w.$])${naam}\s*\(\s*${GETAL}\s*[,)]`, 'g')));
  }
  const regels = tekst.split('\n');
  return patronen.flatMap((patroon) => [...tekst.matchAll(patroon)]).filter(({ index, groups }) => {
    const seconden = Number(groups.getal.replaceAll('_', '')) * SECONDEN_PER_EENHEID[groups.eenheid ?? 'Milliseconds'];
    if (seconden <= MAX_WACHT_SECONDEN || WEDLOOP.test(tekst.slice(Math.max(0, index - 300), index))) return false;
    const ervoor = tekst.slice(tekst.lastIndexOf('\n', index - 1) + 1, index);
    const inPeillus = [...ervoor.matchAll(/\b(?:while|for|do)\b/g)].some((lus) => isPeillus(ervoor.slice(lus.index)));
    return !inPeillus && !staatInWachtlus(regels, regelnummer(tekst, index) - 1);
  }).map(({ index }) => regelnummer(tekst, index));
}

export function zoekTijdmetingen(tekst) {
  const begin = keuzeUit(namenUit(tekst, new RegExp(`(${NAAM})\\s*=\\s*${KLOK}\\s*(?:/\\s*[\\d_]+\\s*)?(?:;|,|$)`, 'gmu')));
  const uiterste = keuzeUit(namenUit(tekst, new RegExp(`(${NAAM})\\s*=\\s*${KLOK}\\s*\\+`, 'gmu')));
  const verstreken = [`(?:${KLOK}|${begin})\\s*-\\s*${begin}`, String.raw`process\.hrtime\(\s*[^)\s][^)]*\)`, String.raw`Stopwatch\.GetElapsedTime\(`];
  if (/\bStopwatch\b/.test(tekst)) verstreken.push(String.raw`\.Elapsed(?:Milliseconds|Ticks)?\b`);
  const duur = verstreken.join('|');
  const duurnamen = keuzeUit(namenUit(tekst, new RegExp(`(${NAAM})\\s*[:=](?!=)\\s*[^\\n;,<>]*?(?:${duur})`, 'gmu')));
  const meting = new RegExp(`${duur}|${duurnamen}`, 'u');
  const eindtijd = new RegExp(`${KLOK}.*${uiterste}|${uiterste}.*${KLOK}`, 'u');
  const regels = tekst.split('\n');
  const gevonden = [];
  let gedekt = -1;
  regels.forEach((regel, plek) => {
    if (plek <= gedekt) return;
    const isToets = TOETS.test(regel);
    if (!isToets && (VANGNET.test(regel) || !VERGELIJKING.test(regel))) return;
    const { tekst: opdracht, laatste } = isToets ? heleOpdracht(regels, plek) : { tekst: regel, laatste: plek };
    if (!meting.test(opdracht) && !(isToets && eindtijd.test(opdracht))) return;
    gedekt = laatste;
    if (!staatInWachtlus(regels, plek)) gevonden.push(plek + 1);
  });
  return gevonden;
}

const JS_COMMENTAAR = /\/\/[^\n]*|\/\*[\s\S]*?\*\//y;
const JS_TEKST = /(['"])(?:\\[\s\S]|(?!\1)[^\\\n])*\1/y;
const JS_REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;
const JS_SJABLOON = /(?:\\[\s\S]|\$(?!\{)|[^\\`$])*/y;
const VOOR_REGEX = /(?:^|[(,=:[&|?{;]|(?<![\w$)\]])!|=>|\breturn)\s*$/;
const WOORD_VOOR_TEKST = /(?<!\b(?:return|typeof|case|in|of|from|import|else|default|yield|await))(?<=\p{L})$/u;
const PY_TEKST = /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[\s\S])*\1|(['"])(?:\\[\s\S]|(?!\2)[^\\\n])*\2/g;

function wis(stuk) {
  return stuk.replace(/[^\n]/g, ' ');
}

function wisBinnenin(stuk) {
  return stuk[0] + wis(stuk.slice(1, -1)) + stuk.at(-1);
}

function zonderJsTekst(tekst, meldCommentaar) {
  let uit = '';
  const accolades = [];
  const lees = (patroon) => {
    patroon.lastIndex = uit.length;
    return patroon.exec(tekst)?.[0];
  };
  const leesSjabloon = () => {
    uit += wis(lees(JS_SJABLOON));
    if (tekst[uit.length] === '`') uit += '`';
    else if (uit.length < tekst.length) {
      uit += '${';
      accolades.push(0);
    }
  };
  while (uit.length < tekst.length) {
    const teken = tekst[uit.length];
    const commentaar = teken === '/' ? lees(JS_COMMENTAAR) : undefined;
    const regex = teken === '/' && !commentaar && VOOR_REGEX.test(uit.slice(-20)) ? lees(JS_REGEX) : undefined;
    const letterlijk = (teken === '"' || teken === "'") && !WOORD_VOOR_TEKST.test(uit.slice(-12)) ? lees(JS_TEKST) : undefined;
    if (commentaar) {
      meldCommentaar?.(uit.length, commentaar);
      uit += wis(commentaar);
    } else if (regex ?? letterlijk) uit += wisBinnenin(regex ?? letterlijk);
    else {
      uit += teken;
      if (teken === '`') leesSjabloon();
      else if (teken === '{' && accolades.length) accolades[accolades.length - 1]++;
      else if (teken === '}' && accolades.length && accolades[accolades.length - 1]-- === 0) {
        accolades.pop();
        leesSjabloon();
      }
    }
  }
  return uit;
}

const ALLEEN_CODE = {
  js: zonderJsTekst,
  cs: zonderTekst,
  py: (tekst) => tekst.replace(PY_TEKST, (stuk) => (stuk[0] === '#' ? wis(stuk) : wisBinnenin(stuk))),
};

function taalVan(pad) {
  if (JS_BESTAND.test(pad)) return 'js';
  if (pad.endsWith('.cs')) return 'cs';
  return pad.endsWith('.py') ? 'py' : undefined;
}

const BRONCODE = /(?:\.(?:cs|tsx?|mjs|jsx?|py|css|html|sh|ya?ml|sql)|(?:^|[\\/])(?:Dockerfile|Caddyfile))$/;
const BOUWMAP = /(?:^|[\\/])(?:dist|build|out|bin)(?:[\\/]|$)/i;
const TIJDELIJKE_MAP = /mkdtemp|tmpdir|GetTempPath|GetTempFileName|CreateTempSubdirectory|tempfile|TemporaryDirectory|tmp_path/;
const WORTELNAAM = /root|wortel|repo|base|basis|cwd|solution/i;
const PADFUNCTIE = /^(?:(?:path|posix|os\.path|Path)\.)?(?:join|resolve|normalize|dirname|abspath|Combine|Join|GetFullPath|GetDirectoryName)$|^(?:url\.)?(?:URL|fileURLToPath|pathToFileURL)$|^(?:pathlib\.)?Path$/;
const SLEUTELWOORD = /^(?:new|await|return|string|const)$/;
const UITDRUKKING = /\s*(?:(?:[$@rfbu]{0,2})(?<tekst>"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`)|(?<lid>\??\.\s*[\p{L}_$][\p{L}\p{N}_$]*)|(?<naam>[\p{L}_$][\p{L}\p{N}_$]*(?:\??\.[\p{L}_$][\p{L}\p{N}_$]*)*)|(?<teken>=>|[\s\S]))/uy;
const LEESACTIE = {
  js: /(?<![\w$])readFile(?:Sync)?\s*\(/g,
  cs: /\bFile\.Read(?:AllText|AllLines|Lines)(?:Async)?\s*\(/g,
  py: /(?<![\w.])open\s*\(|\.read_text\s*\(/g,
};
const SCHRIJFACTIE = {
  js: /(?<![\w$])(?:(?<kopie>copyFile|cp|rename)|(?:write|append)File)(?:Sync)?\s*\(/g,
  cs: /\bFile\.(?:(?<kopie>Copy|Move)|(?:Write|Append)All\w+|Create\w*|OpenWrite)\s*\(/g,
  py: /(?<![\w.])open\s*\(|\.write_text\s*\(|\bshutil\.(?<kopie>copy\w*|move)\s*\(/g,
};

const UITVOERING = /(?<![\w$])(?:runIn\w*Context|Script|Function|eval|(?<!\.)exec|evaluate|setContent|add(?:Script|Style)Tag|addInitScript|writeFile(?:Sync)?|WriteAllText(?:Async)?|write_text)\s*\(/g;

function leesUitdrukking(tekst, vanaf) {
  const delen = [];
  let plek = vanaf;
  let isBekend = true;
  for (;;) {
    UITDRUKKING.lastIndex = plek;
    const treffer = UITDRUKKING.exec(tekst);
    if (!treffer) return { delen, plek, isBekend };
    const { tekst: letterlijk, lid, naam, teken } = treffer.groups;
    if (/^\s*\n/.test(treffer[0]) && delen.length && !lid && !/[+/]/.test(teken ?? '')) return { delen, plek, isBekend };
    if (/[;,)\]}]/.test(teken ?? '')) return { delen, plek, isBekend };
    plek = UITDRUKKING.lastIndex;
    if (letterlijk) delen.push({ tekst: letterlijk.slice(1, -1) });
    else if (teken === '=>' || teken === '{' || teken === '?') return { delen, plek, isBekend: false };
    else if (teken === '(' || teken === '[' || naam || lid) {
      const isAanroep = teken === '(' || teken === '[' || /^\s*\(/.test(tekst.slice(plek));
      if (!isAanroep) {
        if (naam && !SLEUTELWOORD.test(naam) && naam !== 'import.meta.url') delen.push({ naam });
        continue;
      }
      if (naam || lid) plek = tekst.indexOf('(', plek) + 1;
      const argumenten = leesUitdrukkingen(tekst, plek);
      plek = argumenten.plek;
      if (!argumenten.isBekend) isBekend = false;
      const isUrl = /URL$/.test(naam ?? '');
      if (!naam && !lid || SLEUTELWOORD.test(naam ?? '') || PADFUNCTIE.test(naam ?? '')) delen.push(...(isUrl ? argumenten.lijst.slice(0, 1) : argumenten.lijst).flat());
      else if (argumenten.lijst.flat().length) isBekend = false;
      else if (naam) delen.push({ aanroep: naam });
    }
  }
}

function leesUitdrukkingen(tekst, vanaf) {
  const lijst = [];
  let plek = vanaf;
  let isBekend = true;
  for (;;) {
    const deel = leesUitdrukking(tekst, plek);
    lijst.push(deel.delen);
    if (!deel.isBekend) isBekend = false;
    UITDRUKKING.lastIndex = deel.plek;
    const teken = UITDRUKKING.exec(tekst)?.groups.teken;
    if (teken === ',') plek = UITDRUKKING.lastIndex;
    else return { lijst, isBekend: isBekend && /[)\]]/.test(teken ?? ''), plek: teken ? UITDRUKKING.lastIndex : tekst.length };
  }
}

function heelWoord(naam) {
  return `(?<![\\p{L}\\p{N}_$.])${naam.replaceAll('$', '\\$')}(?![\\p{L}\\p{N}_$])`;
}

function isParameter(code, naam) {
  const woord = heelWoord(naam);
  return new RegExp(`${woord}\\s*=>|\\([^()=]*${woord}[^()]*\\)\\s*(?::\\s*[^={]+)?(?:=>|\\{)|\\b(?:const|let|var|foreach\\s*\\(\\s*[\\w<>\\[\\]]+|for)\\s+${woord}\\s+(?:of|in)\\b|\\bstring\\s+${woord}\\s*[,)]|\\b(?:def|lambda)\\b[^\\n:]*${woord}|\\bfunction\\b[^(\\n]*\\([^)]*${woord}`, 'u').test(code);
}

function zoekWaarde(code, naam, gebruik) {
  const gevonden = [...code.matchAll(new RegExp(`${heelWoord(naam)}\\s*=(?!=)>?`, 'gu'))];
  if (gevonden.length === 1) return gevonden[0].index + gevonden[0][0].length;
  const inspringing = (plek) => code.slice(code.lastIndexOf('\n', plek - 1) + 1).search(/\S/);
  const zichtbaar = gevonden.filter(({ index }) => index < gebruik && !code.slice(index, gebruik).split('\n').slice(1, -1).some((regel) => regel.trim() && regel.search(/\S/) < inspringing(index)));
  const laatste = zichtbaar.at(-1);
  return laatste ? laatste.index + laatste[0].length : undefined;
}

function zoekPad(tekst, code, delen, gebruik, diepte = 0) {
  const pad = { teksten: [], isZeker: true, laatste: undefined };
  for (const deel of delen) {
    pad.laatste = deel.tekst;
    if (deel.tekst !== undefined) {
      pad.teksten.push(deel.tekst);
      continue;
    }
    const [naam, ...leden] = (deel.naam ?? deel.aanroep).split(/\??\./);
    if (deel.aanroep) {
      const eigen = code.search(new RegExp(`${heelWoord(naam)}\\s*(?:=\\s*)?(?:async\\s*)?\\([^)]*\\)\\s*(?::\\s*\\w+\\s*)?(?:=>|\\{)`, 'u'));
      if (!WORTELNAAM.test(deel.aanroep) || (eigen >= 0 && TIJDELIJKE_MAP.test(code.slice(eigen, eigen + 600)))) pad.isZeker = false;
      continue;
    }
    if (TIJDELIJKE_MAP.test(naam) || /^(?:self|this)$/.test(naam) || isParameter(code, naam)) return { ...pad, isZeker: false };
    if (BOUWMAP.test(naam)) pad.teksten.push(naam);
    const waarde = diepte < 5 ? zoekWaarde(code, naam, gebruik) : undefined;
    if (waarde === undefined) continue;
    const uitdrukking = leesUitdrukking(tekst, waarde);
    if (!uitdrukking.isBekend || TIJDELIJKE_MAP.test(tekst.slice(waarde, uitdrukking.plek))) return { ...pad, isZeker: false };
    const dieper = zoekPad(tekst, code, uitdrukking.delen, waarde, diepte + 1);
    pad.teksten.push(...dieper.teksten);
    if (!dieper.isZeker) pad.isZeker = false;
    if (!leden.length) pad.laatste = dieper.laatste;
  }
  return pad;
}

function leesOntvanger(tekst, code, punt) {
  let begin = punt;
  let haakjes = 0;
  while (begin > 0 && (haakjes > 0 || /[\w.)]/.test(code[begin - 1]))) {
    begin--;
    if (code[begin] === ')') haakjes++;
    if (code[begin] === '(') haakjes--;
    if (code[begin] === '(' && haakjes < 0) return [];
  }
  return leesUitdrukking(tekst.slice(0, punt), begin).delen;
}

function zoekBestandsacties(tekst, code, patroon) {
  return [...code.matchAll(patroon)].map((treffer) => {
    const isOntvanger = treffer[0].startsWith('.');
    const { lijst, isBekend } = leesUitdrukkingen(tekst, treffer.index + treffer[0].length);
    const delen = isOntvanger ? leesOntvanger(tekst, code, treffer.index) : lijst[treffer.groups?.kopie ? 1 : 0] ?? [];
    const isSchrijfstand = !isOntvanger && lijst.slice(1).flat().some((deel) => /^[wax]b?\+?$|^r\+/.test(deel.tekst ?? ''));
    return { index: treffer.index, delen, isBekend, isSchrijfstand, naam: treffer[0] };
  });
}

function wordtUitgevoerd(code, index) {
  const [, naam] = code.slice(code.lastIndexOf('\n', index - 1) + 1, index).match(/([\p{L}_$][\p{L}\p{N}_$]*)\s*=\s*(?:await\s+)?(?:[\w$]+\.)*$/u) ?? [];
  if (!naam) return false;
  return [...code.matchAll(UITVOERING)].some((treffer) => treffer.index > index && new RegExp(heelWoord(naam), 'u').test(leesArgumenten(code, treffer.index + treffer[0].length - 1)));
}

function zoekGelezenBroncode(taal, tekst, code) {
  const isGewoneOpen = (actie) => actie.naam.startsWith('open') && !actie.isSchrijfstand;
  const geschreven = new Set(zoekBestandsacties(tekst, code, SCHRIJFACTIE[taal]).filter((actie) => !isGewoneOpen(actie)).flatMap((actie) => actie.delen.map((deel) => deel.naam).filter(Boolean)));
  return zoekBestandsacties(tekst, code, LEESACTIE[taal]).filter((actie) => {
    if (!actie.isBekend || actie.isSchrijfstand || actie.delen.some((deel) => geschreven.has(deel.naam)) || wordtUitgevoerd(code, actie.index)) return false;
    const pad = zoekPad(tekst, code, actie.delen, actie.index);
    return pad.isZeker && BRONCODE.test(pad.laatste ?? '') && !pad.teksten.some((deel) => BOUWMAP.test(deel));
  }).map(({ index }) => regelnummer(tekst, index));
}

export function zoekOvertredingen(pad, tekst) {
  const taal = taalVan(pad);
  const gevonden = Object.fromEntries(BEKENDE_SOORTEN.map((soort) => [soort, []]));
  if (!taal) return gevonden;
  const code = ALLEEN_CODE[taal](tekst);
  for (const [soort, lijst] of Object.entries(VERBODEN[taal])) {
    for (const treffer of lijst.flatMap((patroon) => [...code.matchAll(patroon)])) {
      if (soort === 'overgeslagen' && ISSUE.test(leesArgumenten(tekst, treffer.index + treffer[0].length))) continue;
      const seconden = Number(treffer.groups?.seconden || NaN);
      if (soort === 'vasteWachttijd' && seconden <= MAX_WACHT_SECONDEN) continue;
      gevonden[soort].push(regelnummer(tekst, treffer.index));
    }
  }
  if (taal === 'js') for (const treffer of code.matchAll(JS_SKIP_OPTIE)) if (!ISSUE.test(tekst.slice(treffer.index, treffer.index + treffer[0].length))) gevonden.overgeslagen.push(regelnummer(tekst, treffer.index));
  if (taal === 'cs') {
    for (const treffer of code.matchAll(CS_ATTRIBUUT)) {
      const argumenten = leesArgumenten(tekst, treffer.index + treffer[0].length);
      if (/\bSkip\s*=/.test(argumenten) && !ISSUE.test(argumenten)) gevonden.overgeslagen.push(regelnummer(tekst, treffer.index));
    }
  }
  gevonden.vasteWachttijd.push(...zoekTimerwachten(taal, code, timernamen(tekst)));
  gevonden.tijdmeting = zoekTijdmetingen(code);
  gevonden.broncode = zoekGelezenBroncode(taal, tekst, code);
  for (const soort of BEKENDE_SOORTEN) gevonden[soort] = [...gevonden[soort]].sort((links, rechts) => links - rechts);
  return gevonden;
}

const UITLEG = {
  alleen: 'draait alleen deze test; haal only weg',
  overgeslagen: 'overgeslagen zonder open issue; zet #<nummer> in de reden',
  vasteWachttijd: 'vaste wachttijd; wacht op een gebeurtenis',
  tijdmeting: 'toetst een verstreken tijd; toets de oorzaak, zoals het aantal verzoeken',
  broncode: 'leest broncode als tekst; voer de code uit en toets wat hij doet',
};

function vasteMap(glob) {
  const delen = glob.replace(/^!/, '').split('/');
  const eersteJoker = delen.findIndex((deel) => /[*?{]/.test(deel));
  return (eersteJoker < 0 ? delen : delen.slice(0, eersteJoker)).join('/');
}

function regelInConfiguratie(tekst, waarde) {
  const plek = tekst.indexOf(JSON.stringify(waarde));
  return plek < 0 ? 1 : regelnummer(tekst, plek);
}

function controleerVerwijzingen(repo, configuratie, tekst) {
  const genoemd = configuratie.lagen.flatMap((laag) => [
    ...[laag.project, laag.map].filter(Boolean).map((pad) => ({ laag, waarde: pad, pad })),
    ...[...(laag.bestanden ?? []), ...(laag.als ?? []), ...(laag.altijd ?? []), ...Object.keys(laag.schermen ?? {})].map((glob) => ({ laag, waarde: glob, pad: vasteMap(glob) })),
  ]);
  genoemd.push(...configuratie.centraal.flatMap((regel) => regel.als.map((glob) => ({ laag: { naam: 'centraal' }, waarde: glob, pad: vasteMap(glob) }))));
  const fouten = genoemd.filter(({ pad }) => pad && !existsSync(join(repo.wortel, pad)))
    .map(({ laag, waarde }) => ({ bestand: CONFIGURATIE, regel: regelInConfiguratie(tekst, waarde), fout: `${laag.naam} verwijst naar ${waarde}, maar dat bestaat niet` }));
  for (const laag of configuratie.lagen.filter((kandidaat) => kandidaat.schermen)) {
    const tests = testbestandenVan(repo, laag);
    for (const naam of new Set(Object.values(laag.schermen).flat())) {
      if (!specsOpNaam(tests, naam).length) fouten.push({ bestand: CONFIGURATIE, regel: regelInConfiguratie(tekst, naam), fout: `${laag.naam} verwijst naar spec ${naam}, maar die bestaat niet` });
    }
  }
  return fouten;
}

export function controleer(repo, configuratie, tekst) {
  const fouten = controleerVerwijzingen(repo, configuratie, tekst);
  const kandidaten = repo.bestanden.filter((pad) => !past(pad, configuratie.negeer));
  const csharp = kandidaten.filter((pad) => pad.endsWith('.cs'));
  const attribuut = testAttribuut(zoekAfgeleideAttributen(csharp.map(repo.lees)));
  const isTest = (pad) => JS_TEST.test(pad) || PY_TEST.test(pad) || (pad.endsWith('.cs') && zonderTekst(repo.lees(pad)).search(attribuut) >= 0);
  const tests = new Set(kandidaten.filter(isTest));
  const inLaag = new Set(kandidaten.filter((pad) => configuratie.lagen.some((laag) => past(pad, laag.bestanden))));
  for (const pad of tests) if (!inLaag.has(pad)) fouten.push({ bestand: pad, regel: 1, fout: `testbestand valt onder geen enkele laag in ${CONFIGURATIE}` });
  const bekeken = [...new Set([...tests, ...inLaag])].sort();
  const isStatisch = (pad) => configuratie.lagen.some((laag) => laag.statisch && past(pad, laag.bestanden));
  for (const pad of bekeken) {
    const overtredingen = zoekOvertredingen(pad, repo.lees(pad));
    if (!tests.has(pad) || isStatisch(pad)) overtredingen.broncode = [];
    for (const soort of BEKENDE_SOORTEN) {
      const regels = overtredingen[soort];
      const bekend = configuratie.bekend[pad]?.[soort] ?? 0;
      if (regels.length > bekend) for (const regel of regels) fouten.push({ bestand: pad, regel, fout: UITLEG[soort] + (bekend ? ` (${regels.length} gevonden, ${bekend} bekend)` : '') });
      if (regels.length < bekend) fouten.push({ bestand: CONFIGURATIE, regel: regelInConfiguratie(tekst, pad), fout: `bekend ${pad}: verlaag ${soort} van ${bekend} naar ${regels.length}` });
    }
  }
  const metTestsoort = Object.keys(configuratie.bekend).filter((pad) => BEKENDE_SOORTEN.some((soort) => configuratie.bekend[pad][soort] !== undefined));
  for (const pad of metTestsoort) if (!bekeken.includes(pad)) fouten.push({ bestand: CONFIGURATIE, regel: regelInConfiguratie(tekst, pad), fout: `bekend noemt ${pad}, maar dat is geen testbestand; haal de regel weg` });
  return { fouten, aantal: tests.size };
}

const GEEN_EIGEN_CODE = ['**/vendor/**', '**/node_modules/**', '**/{Migrations,migrations,fixtures}/**', '**/*.{Designer,g}.cs', '**/*.min.{js,css}'];
const GEGENEREERD = /<auto-generated|@generated|\bDO NOT EDIT\b/;
const BESTAND_MET_API = /\.(?:[cm]?[jt]sx?|cs)$/;
const API_DOCUMENTATIE = /^\/\*\*[^\n]*\n/;
const ACTIEPIN = /\buses:\s*\S+@[0-9a-f]{40}\s*$/;
const TOEGESTAAN_COMMENTAAR = [
  /https?:\/\/\S/,
  /SPDX-License-Identifier|\bcopyright\b|@license|@preserve|^\/\*!/i,
  /eslint-(?:disable|enable)|stylelint-(?:disable|enable)|prettier-ignore|@ts-(?:expect-error|ignore|nocheck|check)|\bnoqa\b|type:\s*ignore|pylint:|\bshellcheck\s+(?:disable|source|shell|enable)=|\bhadolint\s+(?:ignore|shell|global)\b|\bzizmor:\s*ignore\[|\btrivy:ignore\b|\bgitleaks:allow\b|(?:istanbul|c8) ignore|ReSharper (?:disable|restore)/,
  /^\/\/\/\s*<(?:reference|auto-generated)|@vite-ignore|webpack[A-Z]\w*:|[#@]__(?:PURE|NO_SIDE_EFFECTS)__|[#@] source(?:Mapping)?URL=|^\/\*\*\s*@type\s*\{/,
  /^#\s*(?:(?:syntax|escape)=|yaml-language-server:|renovate:|-\*-.*coding)|^#requires\b|^#\s*v\d[\w.-]*\s*$/i,
  /^<!--\s*Generator:/,
  /^\/\*\s*lang=|^#\s*impeccable-/,
];

const CSS_DEEL = /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|url\(\s*[^'"\s)][^)]*\)|(?<commentaar>\/\*[\s\S]*?\*\/)/g;
const SCSS_DEEL = /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|url\(\s*[^'"\s)][^)]*\)|(?<commentaar>\/\*[\s\S]*?\*\/|\/\/[^\n]*)/g;
const SQL_DEEL = /'(?:''|[^'])*'|"[^"]*"|(\$\w*\$)[\s\S]*?\1|(?<commentaar>--[^\n]*|\/\*[\s\S]*?\*\/)/g;
const SHELL_TEKST = String.raw`"(?:\\[\s\S]|[^"\\])*"`;
const SHELL_HAAKJES = String.raw`\((?:\\[\s\S]|'[^']*'|${SHELL_TEKST}|[^()"'\\])*\)`;
const SHELL_OPDRACHT = String.raw`\$\((?:\\[\s\S]|'[^']*'|${SHELL_TEKST}|${SHELL_HAAKJES}|[^()"'\\])*\)`;
const SHELL_TEKST_MET_OPDRACHT = String.raw`"(?:\\[\s\S]|${SHELL_OPDRACHT}|\$(?!\()|[^"\\$])*"`;
const SHELL_HEREDOC = String.raw`<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n(?:[\s\S]*?\n)??[ \t]*\2(?![\w-])`;
const SHELL_DEEL = new RegExp(String.raw`\\[\s\S]|'[^']*'|${SHELL_TEKST_MET_OPDRACHT}|${SHELL_TEKST}|${SHELL_HEREDOC}|(?<=^|[\s;&|()])(?<commentaar>#[^\n]*)`, 'gm');
const POWERSHELL_DEEL = /@"\r?\n[\s\S]*?\n"@|@'\r?\n[\s\S]*?\n'@|'(?:''|[^'])*'|"(?:`[\s\S]|""|[^"`])*"|`[\s\S]|(?<commentaar><#[\s\S]*?#>|#[^\n]*)/g;
const YAML_DEEL = /(?<=^|[\s[{,:])(?:'(?:''|[^'])*'|"(?:\\.|[^"\\])*")|(?<=^|\s)(?<commentaar>#.*)/g;
const OPMAAK_DEEL = /(?<commentaar><!--[\s\S]*?-->)/g;
const REGEL_HEKJE = /^[ \t]*(?<commentaar>#.*)/gm;
const REGEL_HEKJE_OF_PUNTKOMMA = /^[ \t]*(?<commentaar>[#;].*)/gm;
const BATCH_DEEL = /^[ \t]*@?(?<commentaar>(?:rem(?=\s|$)|::).*)/gim;
const YAML_BLOK = /^(\s*(?:-\s+(?=[\w.-]+:))?)(?:-\s+)?(?:([\w.-]+):\s*)?[|>][-+0-9]*\s*(?:#.*)?$/;

function zoekMet(patroon, tekst, vanaf = 0) {
  return [...tekst.matchAll(patroon)].filter((treffer) => treffer.groups.commentaar)
    .map((treffer) => ({ plek: vanaf + treffer.index + treffer[0].length - treffer.groups.commentaar.length, stuk: treffer.groups.commentaar }));
}

function zoekJsCommentaar(tekst, vanaf = 0) {
  const gevonden = [];
  zonderJsTekst(tekst, (plek, stuk) => {
    if (tekst[plek - 1] !== ':') gevonden.push({ plek: vanaf + plek, stuk });
  });
  return gevonden;
}

function zoekCsharpCommentaar(tekst) {
  return [...tekst.matchAll(CSHARP_TEKST)].filter(([stuk]) => stuk.startsWith('/')).map((treffer) => ({ plek: treffer.index, stuk: treffer[0] }));
}

function zoekPythonCommentaar(tekst) {
  return [...tekst.matchAll(PY_TEKST)].filter(([stuk]) => stuk.startsWith('#')).map((treffer) => ({ plek: treffer.index, stuk: treffer[0] }));
}

function leesYamlBlok(regels, begin, inspring) {
  let eind = begin;
  while (eind < regels.length && (regels[eind].trim() === '' || regels[eind].search(/\S/) > inspring)) eind++;
  return eind;
}

function zoekYamlCommentaar(tekst) {
  const regels = tekst.split('\n');
  const gevonden = [];
  let plek = 0;
  for (let nummer = 0; nummer < regels.length;) {
    const regel = regels[nummer];
    gevonden.push(...zoekMet(YAML_DEEL, regel, plek));
    plek += regel.length + 1;
    nummer++;
    const blok = regel.match(YAML_BLOK);
    if (!blok) continue;
    const eind = leesYamlBlok(regels, nummer, blok[1].length);
    const inhoud = regels.slice(nummer, eind).join('\n');
    if (blok[2] === 'run') gevonden.push(...zoekMet(SHELL_DEEL, inhoud, plek));
    if (blok[2] === 'script') gevonden.push(...zoekJsCommentaar(inhoud, plek));
    plek += inhoud.length + (eind > nummer ? 1 : 0);
    nummer = eind;
  }
  return gevonden;
}

function zoekHtmlCommentaar(tekst) {
  const binnen = [...tekst.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi)].flatMap((treffer) => {
    const vanaf = treffer.index + treffer[0].indexOf('>') + 1;
    return treffer[1].toLowerCase() === 'script' ? zoekJsCommentaar(treffer[2], vanaf) : zoekMet(CSS_DEEL, treffer[2], vanaf);
  });
  const opmaak = tekst.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(?=<\/\2>)/gi, (_, open, naam, inhoud) => open + wis(inhoud));
  return [...zoekMet(OPMAAK_DEEL, opmaak), ...binnen];
}

const metPatroon = (patroon) => (tekst) => zoekMet(patroon, tekst);

const COMMENTAARZOEKERS = [
  [/\.[cm]?[jt]sx?$/, zoekJsCommentaar],
  [/\.(?:astro|vue|svelte)$/, (tekst) => [...zoekJsCommentaar(tekst), ...zoekMet(OPMAAK_DEEL, tekst)]],
  [/\.cs$/, zoekCsharpCommentaar],
  [/\.py$/, zoekPythonCommentaar],
  [/\.css$/, metPatroon(CSS_DEEL)],
  [/\.scss$/, metPatroon(SCSS_DEEL)],
  [/\.sql$/, metPatroon(SQL_DEEL)],
  [/\.sh$/, metPatroon(SHELL_DEEL)],
  [/\.ps1$/, metPatroon(POWERSHELL_DEEL)],
  [/\.(?:bat|cmd)$/, metPatroon(BATCH_DEEL)],
  [/\.ya?ml$/, zoekYamlCommentaar],
  [/\.html?$/, zoekHtmlCommentaar],
  [/\.(?:xml|svg|csproj|props|targets|config|plist|slnx)$/, metPatroon(OPMAAK_DEEL)],
  [/\.(?:toml|conf)$/, metPatroon(YAML_DEEL)],
  [/\.(?:ini|service|timer)$/, metPatroon(REGEL_HEKJE_OF_PUNTKOMMA)],
  [/(?:^|\/)(?:Makefile|Dockerfile[^/]*|Caddyfile[^/]*|\.env[^/]*|\.gitignore|\.gitattributes|\.dockerignore|\.editorconfig|[^/]*\.(?:env|example))$/, metPatroon(REGEL_HEKJE)],
];

export function zoekCommentaar(pad, tekst) {
  const [, zoek] = COMMENTAARZOEKERS.find(([patroon]) => patroon.test(pad)) ?? [];
  if (!zoek || GEGENEREERD.test(tekst.slice(0, 500))) return [];
  return zoek(tekst)
    .filter(({ plek, stuk }) => !(plek === 0 && stuk.startsWith('#!')) && !(BESTAND_MET_API.test(pad) && API_DOCUMENTATIE.test(stuk)) && !ACTIEPIN.test(tekst.slice(tekst.lastIndexOf('\n', plek) + 1, plek)) && !TOEGESTAAN_COMMENTAAR.some((patroon) => patroon.test(stuk)))
    .map(({ plek }) => regelnummer(tekst, plek))
    .sort((links, rechts) => links - rechts);
}

export function controleerCommentaar(repo, configuratie, tekst, paden = repo.bestanden) {
  const uitgezonderd = [...GEEN_EIGEN_CODE, ...(configuratie.commentaarNegeer ?? [])];
  const bekeken = paden.filter((pad) => repo.bestaat.has(pad) && !past(pad, uitgezonderd));
  const fouten = bekeken.flatMap((pad) => {
    const regels = zoekCommentaar(pad, repo.lees(pad));
    const bekend = configuratie.bekend?.[pad]?.commentaar ?? 0;
    if (regels.length < bekend) return [{ bestand: CONFIGURATIE, regel: regelInConfiguratie(tekst, pad), fout: `bekend ${pad}: verlaag commentaar van ${bekend} naar ${regels.length}` }];
    if (regels.length === bekend) return [];
    const toelichting = `commentaar; haal het weg en zet uitleg in een naam, test of README${bekend ? ` (${regels.length} gevonden, ${bekend} bekend)` : ''}`;
    return regels.map((regel) => ({ bestand: pad, regel, fout: toelichting }));
  });
  if (paden !== repo.bestanden) return fouten;
  const verdwenen = Object.entries(configuratie.bekend ?? {}).filter(([pad, aantallen]) => aantallen.commentaar !== undefined && !bekeken.includes(pad));
  return [...fouten, ...verdwenen.map(([pad]) => ({ bestand: CONFIGURATIE, regel: regelInConfiguratie(tekst, pad), fout: `bekend noemt ${pad}, maar dat bestand wordt niet gecontroleerd; haal de regel weg` }))];
}

function leesInvoer(argumenten) {
  const invoer = { opdracht: undefined, basis: undefined, lagen: undefined };
  for (let plek = 0; plek < argumenten.length; plek++) {
    const argument = argumenten[plek];
    if (argument === '--basis' || argument === '--laag') {
      const waarde = argumenten[++plek];
      if (!waarde || waarde.startsWith('--')) throw new Instelfout(`${argument} mist een waarde; ${GEBRUIK}`);
      if (argument === '--basis') invoer.basis = waarde;
      else invoer.lagen = waarde.split(',');
    } else if (!invoer.opdracht && OPDRACHTEN.includes(argument)) invoer.opdracht = argument;
    else throw new Instelfout(`${argument} is onbekend; ${GEBRUIK}`);
  }
  return { ...invoer, opdracht: invoer.opdracht ?? 'geraakt' };
}

function toonPlan(repo, keuzes, afsplitsing, meld) {
  const metVlaggen = !process.env.CI;
  for (const keuze of keuzes) {
    const { laag } = keuze;
    meld(`${laag.naam}: ${keuze.heel ? `hele laag, want ${keuze.heel}` : `${keuze.gekozen.length} ${{ dotnet: 'klassen', node: 'testbestanden', playwright: 'specs' }[laag.soort] ?? 'gewijzigde bestanden'}`}`);
    if (!keuze.heel) keuze.gekozen.forEach((gekozen) => meld(`  ${gekozen}`));
    if (laag.soort === 'dotnet') meld(`  > ${toonOpdracht(bouwOpdracht(laag, metVlaggen))}`);
    meld(`  > ${toonOpdracht(maakOpdracht(repo, keuze, afsplitsing))}`);
  }
}

export function hoofd(argumenten, map, meld) {
  const { opdracht, basis, lagen } = leesInvoer(argumenten);
  const repo = openRepo(map);
  const pad = join(repo.wortel, CONFIGURATIE);
  if (!existsSync(pad)) throw new Instelfout(`${CONFIGURATIE} ontbreekt in ${repo.wortel}`);
  const tekst = readFileSync(pad, 'utf8');
  const configuratie = leesConfiguratie(tekst);
  const onbekend = lagen?.find((naam) => !configuratie.lagen.some((laag) => laag.naam === naam));
  if (onbekend !== undefined) throw new Instelfout(`laag ${onbekend} staat niet in ${CONFIGURATIE}`);
  const isGevraagd = (laag) => !lagen || lagen.includes(laag.naam);
  if (opdracht === 'controle') {
    const { fouten, aantal } = controleer(repo, configuratie, tekst);
    fouten.push(...controleerCommentaar(repo, configuratie, tekst));
    fouten.push(...zoekVerdwenenBesluiten(repo, zoekWijzigingen(repo, basis ?? configuratie.basis).afsplitsing));
    fouten.forEach(({ bestand, regel, fout }) => meld(`${bestand}:${regel} ${fout}`));
    if (!fouten.length) meld(`controle: ok, ${aantal} testbestanden in ${configuratie.lagen.length} lagen`);
    return fouten.length ? 1 : 0;
  }
  if (opdracht === 'alles') {
    const keuzes = configuratie.lagen.filter((laag) => isGevraagd(laag) && (laag.inAlles !== false || lagen)).map((laag) => ({ laag, heel: 'alles' }));
    if (!keuzes.length) throw new Instelfout('alles heeft geen lagen om te draaien');
    return draai(repo, keuzes, { isGeraakt: false, afsplitsing: () => zoekWijzigingen(repo, basis ?? configuratie.basis).afsplitsing, meld });
  }
  const wijzigingen = zoekWijzigingen(repo, basis ?? configuratie.basis);
  const { gewijzigd, keuzes, meldingen } = kies(repo, configuratie, wijzigingen);
  meldingen.forEach((melding) => meld(`LET OP: ${melding}`));
  const afgekeurd = [...zoekVerdwenenBesluiten(repo, wijzigingen.afsplitsing), ...controleerCommentaar(repo, configuratie, tekst, wijzigingen.gewijzigd)];
  if (afgekeurd.length) {
    afgekeurd.forEach(({ bestand, regel, fout }) => meld(`${bestand}:${regel} ${fout}`));
    return 1;
  }
  const gevraagd = keuzes.filter((keuze) => isGevraagd(keuze.laag));
  if (!gevraagd.length) {
    meld(gewijzigd.length ? `geen tests geraakt door ${gewijzigd.length} gewijzigde bestanden` : 'geen tests nodig: niets gewijzigd buiten negeer');
    return 0;
  }
  const afsplitsing = () => wijzigingen.afsplitsing;
  if (opdracht === 'plan') {
    toonPlan(repo, gevraagd, afsplitsing, meld);
    return 0;
  }
  return draai(repo, gevraagd, { isGeraakt: true, afsplitsing, meld });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = hoofd(process.argv.slice(2), process.cwd(), console.log);
  } catch (fout) {
    if (!(fout instanceof Instelfout)) throw fout;
    console.error(`newdata-test: ${fout.message}`);
    process.exitCode = 2;
  }
}
