#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ZONDER_RELEASE = new Set(['.github', '.github-private']);
const GEDEELDE_LABELS = ['accessibility', 'dependencies', 'security'];
const INSTELLINGEN = '.claude/settings.json';
const WERKSTROMEN = '.github/workflows';
const REGELS = '.claude/rules';
const GEDEELDE_REGEL = /^newdata-[\w-]+\.md$/;
const HOOFDINSTRUCTIE = 'CLAUDE.md';
const MAX_BYTES_HOOFDINSTRUCTIE = 10_000;
const BRONMAP = dirname(dirname(fileURLToPath(import.meta.url)));
const VERSIESTAP = 'NewData-BV/.github/.github/workflows/versie.yml@';
const CONCEPTFILTER = 'github.event.pull_request.draft == false';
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
  if (pullRequest) {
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

export function controleer(naam, bestanden) {
  const fouten = controleerInstellingen(bestanden[INSTELLINGEN]);
  const werkstromen = Object.keys(bestanden).filter((pad) => pad.startsWith(`${WERKSTROMEN}/`)).sort();
  for (const pad of werkstromen) fouten.push(...controleerWerkstroom(pad, bestanden[pad]));
  const heeftRelease = werkstromen.some((pad) => bestanden[pad].includes(VERSIESTAP));
  if (!ZONDER_RELEASE.has(naam) && !heeftRelease) {
    fouten.push({ bestand: WERKSTROMEN, regel: 1, fout: `geen release via ${VERSIESTAP}<sha>` });
  }
  return fouten;
}

function zonderRegeleinden(tekst) {
  return tekst.replaceAll('\r\n', '\n');
}

export function controleerGedeeldeRegels(bestanden, bron) {
  const fouten = [];
  for (const pad of Object.keys(bron).sort()) {
    const ophalen = `haal hem op met: gh api repos/NewData-BV/.github/contents/${pad} -H 'Accept: application/vnd.github.raw' > ${pad}`;
    if (bestanden[pad] === undefined) fouten.push({ bestand: pad, regel: 1, fout: `ontbreekt; ${ophalen}` });
    else if (zonderRegeleinden(bestanden[pad]) !== zonderRegeleinden(bron[pad])) fouten.push({ bestand: pad, regel: 1, fout: `wijkt af van NewData-BV/.github; ${ophalen}` });
  }
  for (const pad of Object.keys(bestanden).filter((pad) => pad.startsWith(`${REGELS}/`) && !(pad in bron)).sort()) {
    fouten.push({ bestand: pad, regel: 1, fout: 'staat niet meer in NewData-BV/.github; verwijder hem' });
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

export function controleerLabels(labels) {
  return GEDEELDE_LABELS.filter((label) => !labels.includes(label))
    .map((label) => ({ bestand: 'labels', regel: 1, fout: `label ${label} ontbreekt` }));
}

export function leesGedeeldeRegels(map) {
  const regels = join(map, REGELS);
  if (!existsSync(regels)) return {};
  return Object.fromEntries(readdirSync(regels).filter((naam) => GEDEELDE_REGEL.test(naam))
    .map((naam) => [`${REGELS}/${naam}`, readFileSync(join(regels, naam), 'utf8')]));
}

export function leesMap(map) {
  const bestanden = {};
  const instellingen = join(map, INSTELLINGEN);
  if (existsSync(instellingen)) bestanden[INSTELLINGEN] = readFileSync(instellingen, 'utf8');
  const hoofdinstructie = join(map, HOOFDINSTRUCTIE);
  if (existsSync(hoofdinstructie)) bestanden[HOOFDINSTRUCTIE] = readFileSync(hoofdinstructie, 'utf8');
  Object.assign(bestanden, leesGedeeldeRegels(map));
  const werkstromen = join(map, WERKSTROMEN);
  if (!existsSync(werkstromen)) return bestanden;
  for (const naam of readdirSync(werkstromen)) {
    if (/\.ya?ml$/.test(naam)) bestanden[`${WERKSTROMEN}/${naam}`] = readFileSync(join(werkstromen, naam), 'utf8');
  }
  return bestanden;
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

function leesGitHubMap(repo, map, patroon) {
  const lijst = gh(['api', `repos/${repo}/contents/${map}`, '--jq', '.[] | select(.type == "file") | .name']);
  return Object.fromEntries((lijst ?? '').split('\n').filter((naam) => patroon.test(naam)).map((naam) => {
    const pad = `${map}/${naam}`;
    const tekst = leesRuw(repo, pad);
    if (tekst === undefined) throw new Error(`${repo}: ${pad} stond in de lijst maar gaf 404`);
    return [pad, tekst];
  }));
}

export function leesGitHub(repo) {
  const bestanden = {};
  const instellingen = leesRuw(repo, INSTELLINGEN);
  if (instellingen !== undefined) bestanden[INSTELLINGEN] = instellingen;
  const hoofdinstructie = leesRuw(repo, HOOFDINSTRUCTIE);
  if (hoofdinstructie !== undefined) bestanden[HOOFDINSTRUCTIE] = hoofdinstructie;
  Object.assign(bestanden, leesGitHubMap(repo, WERKSTROMEN, /\.ya?ml$/), leesGitHubMap(repo, REGELS, GEDEELDE_REGEL));
  return bestanden;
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
    const bron = leesGedeeldeRegels(BRONMAP);
    if (Object.keys(bron).length === 0) throw new Error(`geen gedeelde regels in ${join(BRONMAP, REGELS)}`);
    for (const { naam, lees, labels } of doelen(process.argv.slice(2))) {
      const bestanden = lees();
      const fouten = [...controleer(naam, bestanden), ...controleerHoofdinstructie(bestanden[HOOFDINSTRUCTIE]), ...controleerGedeeldeRegels(bestanden, bron), ...(labels ? controleerLabels(labels()) : [])];
      if (fouten.length) isRood = true;
      console.log(formatteer(naam, fouten));
    }
    if (isRood) process.exit(1);
  } catch (fout) {
    console.error(`repo-controle: ${fout.message}`);
    process.exit(2);
  }
}
