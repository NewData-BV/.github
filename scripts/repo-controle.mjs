#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CENTRALE_REPOS = new Set(['.github', '.github-private']);
const GEDEELDE_LABELS = ['accessibility', 'dependencies', 'security'];
const INSTELLINGEN = '.claude/settings.json';
const WERKSTROMEN = '.github/workflows';
const REGELS = '.claude/rules';
const GEDEELDE_REGEL = /^newdata-[\w-]+\.md$/;
const GEDEELDE_BESTANDEN = ['scripts/newdata-test.mjs', '.claude/skills/newdata-stresstest/SKILL.md'];
const OPTIONELE_BESTANDEN = ['scripts/cloud-voorbereiden.sh'];
const ALLE_GEDEELDE_BESTANDEN = [...GEDEELDE_BESTANDEN, ...OPTIONELE_BESTANDEN];
const TESTREGELS = `${REGELS}/newdata-testen.md`;
const TESTCONFIGURATIE = 'newdata-test.json';
const REGELCHECK = `${WERKSTROMEN}/regels.yml`;
const TESTKOP = /^#{1,6}\s+testen\s*:?\s*#*\s*$/i;
const HOOFDINSTRUCTIE = 'CLAUDE.md';
const MAX_BYTES_HOOFDINSTRUCTIE = 10_000;
const LEESMIJ = 'README.md';
const DOCUMENTENLIJST = 'docs/README.md';
const LEESMIJKOPPEN = ['Snel starten', 'Dagelijks gebruik', 'Documentatie', 'Bijdragen'];
const BRONMAP = dirname(dirname(fileURLToPath(import.meta.url)));
const VERSIESTAP = 'NewData-BV/.github/.github/workflows/versie.yml@';
const GEDEELDE_REPO = 'NewData-BV/.github';
const VERSIEPIN = /NewData-BV\/\.github\/(\.github\/workflows\/(?:versie|vrijgeven)\.yml)@([0-9a-f]{40})/;
const VERSIESCRIPT = 'scripts/volgende-versie.mjs';
const VERSIEBESTANDEN = [VERSIESCRIPT, `${WERKSTROMEN}/versie.yml`, `${WERKSTROMEN}/vrijgeven.yml`];
const CONCEPTFILTER = 'github.event.pull_request.draft == false';
const REGELCHECK_VOORWAARDE = `vars.CI_OVERSLAAN != 'true' && ${CONCEPTFILTER}`;
const ALLEEN_NACHTRUN = /^    if: (?:\$\{\{ )?github\.event_name == 'schedule'(?: &&| \}\}|$)/m;
const PUSH_NAAR_MAIN = /git push\b.*\b(?:HEAD:)?(?:refs\/heads\/)?main\b/;
const KALE_PUSH = /\bgit push(?:\s+-[-\w=]+)*(?:\s+\w+)?\s*(?:$|&&|;|\|\|)/;

function regelVan(tekst, patroon) {
  const plek = tekst.split('\n').findIndex((regel) => patroon.test(regel));
  return plek < 0 ? 1 : plek + 1;
}

function controleerInstellingen(tekst) {
  if (tekst === undefined) return [{ bestand: INSTELLINGEN, regel: 1, fout: 'ontbreekt; attributie moet uit staan' }];
  let instellingen;
  try {
    instellingen = JSON.parse(tekst);
  } catch (fout) {
    return [{ bestand: INSTELLINGEN, regel: 1, fout: `is geen geldige JSON: ${fout.message}` }];
  }
  const attributie = instellingen.attribution ?? {};
  if (attributie.commit === '' && attributie.pr === '' && attributie.sessionUrl === false) return [];
  return [{ bestand: INSTELLINGEN, regel: regelVan(tekst, /"attribution"/), fout: 'attributie staat niet uit; zet "attribution": {"commit": "", "pr": "", "sessionUrl": false}' }];
}

function leesSleutels(regels, start) {
  const sleutels = [];
  let inspringing;
  for (let plek = start + 1; plek < regels.length && !/^\S/.test(regels[plek]); plek++) {
    if (!regels[plek].trim()) continue;
    inspringing ??= regels[plek].match(/^\s*/)[0];
    const kop = regels[plek].startsWith(inspringing) && regels[plek].slice(inspringing.length).match(/^(?:-\s+)?([\w-]+)\s*(?::|$)/);
    if (kop) sleutels.push({ naam: kop[1], regel: plek + 1, blok: '' });
    else if (sleutels.length) sleutels[sleutels.length - 1].blok += `${regels[plek]}\n`;
  }
  return sleutels;
}

export function leesTriggers(tekst) {
  const regels = tekst.split('\n');
  const start = regels.findIndex((regel) => /^(?:on|"on"|'on'):/.test(regel));
  if (start < 0) return [];
  const inline = regels[start].replace(/^[^:]+:\s*/, '').trim();
  if (inline) {
    return inline.replace(/[[\]]/g, '').split(',').map((naam) => naam.trim()).filter(Boolean)
      .map((naam) => ({ naam, regel: start + 1, blok: '' }));
  }
  return leesSleutels(regels, start);
}

function leesJobs(tekst) {
  const regels = tekst.split('\n');
  const start = regels.findIndex((regel) => /^jobs:/.test(regel));
  return start < 0 ? [] : leesSleutels(regels, start);
}

function isPushOpBranch(trigger) {
  const heeftBranches = /^\s+branches(?:-ignore)?:/m.test(trigger.blok);
  const heeftTags = /^\s+tags(?:-ignore)?:/m.test(trigger.blok);
  return heeftBranches || !heeftTags;
}

function controleerWerkstroom(pad, tekst) {
  const fouten = [];
  const isRelease = tekst.includes(VERSIESTAP);
  const regels = tekst.split('\n');
  regels.forEach((regel, plek) => {
    if (PUSH_NAAR_MAIN.test(regel) || KALE_PUSH.test(regel)) fouten.push({ bestand: pad, regel: plek + 1, fout: 'duwt naar main; de ruleset eist een PR, zet alleen een tag via versie.yml' });
  });
  const triggers = leesTriggers(tekst);
  const pullRequest = triggers.find((trigger) => trigger.naam === 'pull_request' || trigger.naam === 'pull_request_target');
  if (pullRequest && pad !== REGELCHECK) {
    for (const job of leesJobs(tekst).filter((job) => !job.blok.includes(CONCEPTFILTER) && !ALLEEN_NACHTRUN.test(job.blok))) {
      fouten.push({ bestand: pad, regel: job.regel, fout: `CI draait ook op een concept-PR in job ${job.naam}; zet if: ${CONCEPTFILTER}` });
    }
  }
  const push = triggers.find((trigger) => trigger.naam === 'push');
  if (push && !isRelease && isPushOpBranch(push)) {
    fouten.push({ bestand: pad, regel: push.regel, fout: 'CI draait op een push naar een branch; alleen een PR die klaar staat start CI' });
  }
  return fouten;
}

function controleerRegelcheck(tekst) {
  return leesJobs(tekst)
    .filter((job) => /^ {4}if: (?:\$\{\{ )?(.*?)(?: \}\})?[ \t\r]*$/m.exec(job.blok)?.[1] !== REGELCHECK_VOORWAARDE)
    .map((job) => ({ bestand: REGELCHECK, regel: job.regel, fout: `job ${job.naam} van de regelcheck mist zijn voorwaarde; zet if: ${REGELCHECK_VOORWAARDE}` }));
}

export function controleer(naam, bestanden) {
  const fouten = controleerInstellingen(bestanden[INSTELLINGEN]);
  const werkstromen = Object.keys(bestanden).filter((pad) => pad.startsWith(`${WERKSTROMEN}/`)).sort();
  for (const pad of werkstromen) fouten.push(...controleerWerkstroom(pad, bestanden[pad]));
  if (bestanden[REGELCHECK] !== undefined) fouten.push(...controleerRegelcheck(bestanden[REGELCHECK]));
  const heeftRelease = werkstromen.some((pad) => bestanden[pad].includes(VERSIESTAP));
  if (!CENTRALE_REPOS.has(naam) && !heeftRelease) {
    fouten.push({ bestand: WERKSTROMEN, regel: 1, fout: `geen release via ${VERSIESTAP}<sha>` });
  }
  return fouten;
}

function zonderRegeleinden(tekst) {
  return tekst.replaceAll('\r\n', '\n');
}

function isGedeeldeRegel(pad) {
  return posix.dirname(pad) === REGELS && GEDEELDE_REGEL.test(posix.basename(pad));
}

export function controleerGedeeldeBestanden(naam, bestanden, bron) {
  const fouten = [];
  for (const pad of Object.keys(bron).sort()) {
    const ophalen = `haal hem op met: mkdir -p ${posix.dirname(pad)} && gh api repos/NewData-BV/.github/contents/${pad} -H 'Accept: application/vnd.github.raw' > ${pad}`;
    if (bestanden[pad] === undefined) {
      if (!CENTRALE_REPOS.has(naam) && !OPTIONELE_BESTANDEN.includes(pad)) fouten.push({ bestand: pad, regel: 1, fout: `ontbreekt; ${ophalen}` });
    } else if (zonderRegeleinden(bestanden[pad]) !== zonderRegeleinden(bron[pad])) fouten.push({ bestand: pad, regel: 1, fout: `wijkt af van NewData-BV/.github; ${ophalen}` });
  }
  for (const pad of Object.keys(bestanden).filter((pad) => isGedeeldeRegel(pad) && !(pad in bron)).sort()) {
    fouten.push({ bestand: pad, regel: 1, fout: 'staat niet meer in NewData-BV/.github; verwijder hem' });
  }
  return fouten;
}

export function controleerTestafspraken(naam, bestanden) {
  const fouten = [];
  if (!CENTRALE_REPOS.has(naam)) {
    if (bestanden[TESTCONFIGURATIE] === undefined) fouten.push({ bestand: TESTCONFIGURATIE, regel: 1, fout: 'ontbreekt; leg de testlagen van deze repo vast' });
    if (bestanden[REGELCHECK] === undefined) fouten.push({ bestand: REGELCHECK, regel: 1, fout: 'ontbreekt; neem hem over uit een andere repo' });
  }
  const instructies = Object.keys(bestanden).filter((pad) => pad === HOOFDINSTRUCTIE || (pad.startsWith(`${REGELS}/`) && pad !== TESTREGELS)).sort();
  for (const pad of instructies) {
    zonderRegeleinden(bestanden[pad]).split('\n').forEach((regel, plek) => {
      if (TESTKOP.test(regel)) fouten.push({ bestand: pad, regel: plek + 1, fout: `heeft eigen testregels; die staan alleen in ${TESTREGELS}` });
    });
  }
  return fouten;
}

export function controleerHoofdinstructie(tekst) {
  if (tekst === undefined) return [{ bestand: HOOFDINSTRUCTIE, regel: 1, fout: 'ontbreekt' }];
  const fouten = [];
  const omvang = Buffer.byteLength(tekst);
  if (omvang > MAX_BYTES_HOOFDINSTRUCTIE) {
    fouten.push({ bestand: HOOFDINSTRUCTIE, regel: 1, fout: `is ${omvang} bytes, hoogstens ${MAX_BYTES_HOOFDINSTRUCTIE}; verplaats een deel naar ${REGELS}/ met paths: of naar een skill` });
  }
  tekst.split('\n').forEach((regel, plek) => {
    if (/^@\S+\s*$/.test(regel)) fouten.push({ bestand: HOOFDINSTRUCTIE, regel: plek + 1, fout: `laadt ${regel.trim().slice(1)} in elke sessie mee; noem het pad en wanneer je het leest` });
  });
  return fouten;
}

export function controleerDocumentatie(naam, bestanden) {
  if (CENTRALE_REPOS.has(naam)) return [];
  const fouten = [LEESMIJ, DOCUMENTENLIJST].filter((pad) => bestanden[pad] === undefined)
    .map((pad) => ({ bestand: pad, regel: 1, fout: 'ontbreekt; zie "README en docs" in CONTRIBUTING.md van NewData-BV/.github' }));
  if (bestanden[LEESMIJ] === undefined) return fouten;
  const regels = zonderRegeleinden(bestanden[LEESMIJ]).split('\n').map((regel) => regel.trimEnd());
  let vorige = -1;
  for (const kop of LEESMIJKOPPEN) {
    const plek = regels.indexOf(`## ${kop}`);
    if (plek < 0) fouten.push({ bestand: LEESMIJ, regel: 1, fout: `mist de kop "## ${kop}"` });
    else if (plek < vorige) fouten.push({ bestand: LEESMIJ, regel: plek + 1, fout: `kop "## ${kop}" staat te vroeg; de volgorde is ${LEESMIJKOPPEN.join(', ')}` });
    vorige = Math.max(vorige, plek);
  }
  return fouten;
}

export function controleerVersiepin(bestanden, bron, leesOpCommit) {
  const fouten = [];
  for (const pad of Object.keys(bestanden).filter((pad) => pad.startsWith(`${WERKSTROMEN}/`)).sort()) {
    zonderRegeleinden(bestanden[pad]).split('\n').forEach((regel, plek) => {
      const [, werkstroom, commit] = VERSIEPIN.exec(regel) ?? [];
      if (!werkstroom || [werkstroom, VERSIESCRIPT].every((gedeeld) => leesOpCommit(gedeeld, commit) === zonderRegeleinden(bron[gedeeld]))) return;
      fouten.push({ bestand: pad, regel: plek + 1, fout: `gebruikt een oude ${posix.basename(werkstroom)}; zet de pin op: gh api repos/${GEDEELDE_REPO}/commits/main --jq .sha` });
    });
  }
  return fouten;
}

export function controleerLabels(labels) {
  return GEDEELDE_LABELS.filter((label) => !labels.includes(label))
    .map((label) => ({ bestand: 'labels', regel: 1, fout: `label ${label} ontbreekt` }));
}

function leesPaden(map, paden) {
  return Object.fromEntries(paden.filter((pad) => existsSync(join(map, pad))).map((pad) => [pad, readFileSync(join(map, pad), 'utf8')]));
}

function leesRegels(map) {
  if (!existsSync(join(map, REGELS))) return {};
  const regels = readdirSync(join(map, REGELS), { recursive: true }).map((naam) => `${REGELS}/${naam.replaceAll('\\', '/')}`).filter((pad) => pad.endsWith('.md'));
  return leesPaden(map, regels);
}

export function leesBron(map) {
  const regels = Object.entries(leesRegels(map)).filter(([pad]) => isGedeeldeRegel(pad));
  if (regels.length === 0) throw new Error(`geen gedeelde regels in ${join(map, REGELS)}`);
  const bestanden = leesPaden(map, ALLE_GEDEELDE_BESTANDEN);
  const ontbreekt = ALLE_GEDEELDE_BESTANDEN.find((pad) => bestanden[pad] === undefined);
  if (ontbreekt) throw new Error(`${ontbreekt} ontbreekt in ${map}`);
  return { ...Object.fromEntries(regels), ...bestanden };
}

export function leesMap(map) {
  const bestanden = { ...leesPaden(map, [INSTELLINGEN, HOOFDINSTRUCTIE, TESTCONFIGURATIE, LEESMIJ, DOCUMENTENLIJST, ...ALLE_GEDEELDE_BESTANDEN]), ...leesRegels(map) };
  const werkstromen = join(map, WERKSTROMEN);
  if (!existsSync(werkstromen)) return bestanden;
  return { ...bestanden, ...leesPaden(map, readdirSync(werkstromen).filter((naam) => /\.ya?ml$/.test(naam)).map((naam) => `${WERKSTROMEN}/${naam}`)) };
}

function gh(args) {
  const uitkomst = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (uitkomst.error) throw new Error(`gh ${args.join(' ')} startte niet: ${uitkomst.error.message}`);
  if (uitkomst.status === 0) return uitkomst.stdout;
  if (/HTTP 404/.test(uitkomst.stderr)) return undefined;
  throw new Error(`gh ${args.join(' ')} gaf ${uitkomst.status}: ${uitkomst.stderr.trim()}`);
}

function leesRuw(repo, pad) {
  return gh(['api', `repos/${repo}/contents/${pad}`, '-H', 'Accept: application/vnd.github.raw']);
}

function leesVermeld(repo, pad) {
  const tekst = leesRuw(repo, pad);
  if (tekst === undefined) throw new Error(`${repo}: ${pad} stond in de lijst maar gaf 404`);
  return [pad, tekst];
}

function leesGitHubWerkstromen(repo) {
  const lijst = gh(['api', `repos/${repo}/contents/${WERKSTROMEN}`, '--jq', '.[] | select(.type == "file") | .name']) ?? '';
  return Object.fromEntries(lijst.split('\n').filter((naam) => /\.ya?ml$/.test(naam)).map((naam) => leesVermeld(repo, `${WERKSTROMEN}/${naam}`)));
}

function leesGitHubRegels(repo, map = REGELS) {
  const lijst = gh(['api', `repos/${repo}/contents/${map}`, '--jq', '.[] | [.type, .path] | @tsv']) ?? '';
  const delen = lijst.split('\n').filter(Boolean).map((regel) => regel.split('\t'));
  const regels = delen.filter(([soort, pad]) => soort === 'file' && pad.endsWith('.md')).map(([, pad]) => leesVermeld(repo, pad));
  return Object.assign(Object.fromEntries(regels), ...delen.filter(([soort]) => soort === 'dir').map(([, pad]) => leesGitHubRegels(repo, pad)));
}

export function leesGitHub(repo) {
  const los = [INSTELLINGEN, HOOFDINSTRUCTIE, TESTCONFIGURATIE, LEESMIJ, DOCUMENTENLIJST, ...ALLE_GEDEELDE_BESTANDEN].map((pad) => [pad, leesRuw(repo, pad)]).filter(([, tekst]) => tekst !== undefined);
  return { ...Object.fromEntries(los), ...leesGitHubWerkstromen(repo), ...leesGitHubRegels(repo) };
}

function leesOpCommitVanGitHub() {
  const gelezen = new Map();
  return (pad, commit) => {
    const adres = `${pad}?ref=${commit}`;
    if (!gelezen.has(adres)) gelezen.set(adres, leesRuw(GEDEELDE_REPO, adres));
    return gelezen.get(adres);
  };
}

function leesLabels(repo) {
  const labels = gh(['api', '--paginate', `repos/${repo}/labels`, '--jq', '.[].name']);
  if (labels === undefined) throw new Error(`${repo}: labels gaven 404`);
  return labels.split('\n').filter(Boolean);
}

function reposVan(org) {
  return gh(['api', '--paginate', `orgs/${org}/repos`, '--jq', '.[] | select(.archived | not) | .full_name']).split('\n').filter(Boolean).sort();
}

export function formatteer(naam, fouten) {
  if (fouten.length === 0) return `${naam}: ok`;
  return `${naam}: ${fouten.map(({ bestand, regel, fout }) => `${bestand}:${regel} ${fout}`).join('; ')}`;
}

function waarde(argumenten, naam) {
  const plek = argumenten.indexOf(naam);
  if (plek < 0) return undefined;
  const gevonden = argumenten[plek + 1];
  if (!gevonden || gevonden.startsWith('--')) throw new Error(`${naam} mist een waarde`);
  return gevonden;
}

function doelen(argumenten) {
  const map = waarde(argumenten, '--map');
  if (map) return [{ naam: waarde(argumenten, '--naam') ?? basename(resolve(map)), lees: () => leesMap(map) }];
  const repo = waarde(argumenten, '--repo');
  if (repo) return [{ naam: repo.split('/').pop(), lees: () => leesGitHub(repo), labels: () => leesLabels(repo) }];
  const org = waarde(argumenten, '--org');
  if (org) return reposVan(org).map((volledig) => ({ naam: volledig.split('/').pop(), lees: () => leesGitHub(volledig), labels: () => leesLabels(volledig) }));
  throw new Error('gebruik: repo-controle.mjs --map <pad> [--naam <naam>] | --repo <eigenaar/naam> | --org <org>');
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    let isRood = false;
    const bron = leesBron(BRONMAP);
    const versiebron = leesPaden(BRONMAP, VERSIEBESTANDEN);
    const leesOpCommit = leesOpCommitVanGitHub();
    for (const { naam, lees, labels } of doelen(process.argv.slice(2))) {
      const bestanden = lees();
      const fouten = [...controleer(naam, bestanden), ...controleerHoofdinstructie(bestanden[HOOFDINSTRUCTIE]), ...controleerGedeeldeBestanden(naam, bestanden, bron), ...controleerTestafspraken(naam, bestanden), ...controleerDocumentatie(naam, bestanden), ...(labels ? [...controleerLabels(labels()), ...controleerVersiepin(bestanden, versiebron, leesOpCommit)] : [])];
      if (fouten.length) isRood = true;
      console.log(formatteer(naam, fouten));
    }
    if (isRood) process.exit(1);
  } catch (fout) {
    console.error(`repo-controle: ${fout.message}`);
    process.exit(2);
  }
}
