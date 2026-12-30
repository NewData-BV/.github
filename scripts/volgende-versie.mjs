#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GEEN_VERSIE = new Set(['docs', 'chore', 'ci', 'test']);
const KOP = /^(\w+)(?:\([^)]*\))?(!)?:\s+(.+)$/;
const VERSIETAGS = 'v[0-9]*.[0-9]*.[0-9]*';
const VERSIETAG = /^v\d+\.\d+\.\d+$/;
const DAG_MS = 86_400_000;
const DATUM_IN_AMSTERDAM = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' });

function git(map, args) {
  const uitkomst = spawnSync('git', args, { cwd: map, encoding: 'utf8' });
  if (uitkomst.error) throw new Error(`git ${args.join(' ')} startte niet in ${map}: ${uitkomst.error.message}`);
  if (uitkomst.status !== 0) throw new Error(`git ${args.join(' ')} gaf ${uitkomst.status} in ${map}: ${uitkomst.stderr.trim()}`);
  return uitkomst.stdout;
}

function leesCommits(map, bereik) {
  const log = git(map, ['log', '--reverse', '--format=%s%x00%b%x1e', bereik]);
  return log.split('\x1e').map((stuk) => stuk.replace(/^\n/, '')).filter((stuk) => stuk.trim() !== '').map((stuk) => {
    const [onderwerp, tekst = ''] = stuk.split('\x00');
    return { onderwerp: onderwerp.trim(), tekst };
  });
}

function indeel({ onderwerp, tekst }) {
  const kop = onderwerp.match(KOP);
  const type = kop ? kop[1].toLowerCase() : '';
  const isBreaking = Boolean(kop && kop[2]) || /^BREAKING[ -]CHANGE/m.test(tekst);
  const beschrijving = kop ? kop[3] : onderwerp;
  const isSamenvoeging = /^Merge /.test(onderwerp);
  const isVersiecommit = /^versie \d+\.\d+\.\d+/.test(onderwerp);
  const teltNiet = !isBreaking && (isSamenvoeging || isVersiecommit || GEEN_VERSIE.has(type));
  return { type, isBreaking, beschrijving, teltNiet };
}

function verhoog(tag, soort) {
  const [major, minor, patch] = tag.replace(/^v/, '').split('.').map(Number);
  if (soort === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function berekenVersie(tag, commits, { middelsteAlDezeWeek = false } = {}) {
  const mee = commits.map(indeel).filter((commit) => !commit.teltNiet);
  if (mee.length === 0) return '';
  const heeftIetsNieuws = mee.some((commit) => commit.isBreaking || commit.type === 'feat');
  return verhoog(tag, heeftIetsNieuws && !middelsteAlDezeWeek ? 'minor' : 'patch');
}

function maandagVan(map, ref) {
  const datum = DATUM_IN_AMSTERDAM.format(new Date(git(map, ['log', '-1', '--format=%cI', ref]).trim()));
  const dag = new Date(`${datum}T00:00:00Z`);
  return new Date(dag.getTime() - ((dag.getUTCDay() + 6) % 7) * DAG_MS).toISOString().slice(0, 10);
}

function isMiddelsteDezeWeekVerhoogd(map, tag) {
  const eersteVanReeks = tag.replace(/\d+$/, '0');
  const bestaat = git(map, ['tag', '--list', eersteVanReeks, '--merged', 'HEAD']).trim() !== '';
  return bestaat && maandagVan(map, eersteVanReeks) === maandagVan(map, 'HEAD');
}

export function maakNotities(tag, commits) {
  const mee = commits.map(indeel).filter((commit) => !commit.teltNiet);
  const titelCommit = mee.find((commit) => commit.type === 'feat') ?? mee.find((commit) => commit.type === 'fix') ?? mee[0];
  const groepen = [
    ['Toegevoegd', mee.filter((commit) => commit.type === 'feat')],
    ['Opgelost', mee.filter((commit) => commit.type === 'fix')],
    ['Gewijzigd', mee.filter((commit) => commit.type !== 'feat' && commit.type !== 'fix')],
  ];
  const regels = [];
  for (const [kopje, lijst] of groepen) {
    if (lijst.length === 0) continue;
    regels.push(`### ${kopje}`, '');
    for (const commit of lijst) regels.push(`- ${commit.isBreaking ? 'BREAKING: ' : ''}${commit.beschrijving}`);
    regels.push('');
  }
  return {
    titel: titelCommit ? `${tag} - ${titelCommit.beschrijving}` : tag,
    tekst: regels.length ? regels.join('\n') : `Geen wijzigingen met een versie sinds de vorige tag; zie de commits onder ${tag}.\n`,
  };
}

function hoogsteTag(map) {
  return git(map, ['tag', '--list', VERSIETAGS, '--merged', 'HEAD', '--sort=-v:refname']).split('\n').find((tag) => VERSIETAG.test(tag));
}

export function volgendeVersie(map, repo) {
  const tag = hoogsteTag(map);
  if (!tag) throw new Error(`${repo} heeft nog geen versietag: zet eerst een begintag op de standaardbranch, bijvoorbeeld git tag v0.1.0 && git push origin v0.1.0`);
  const commits = leesCommits(map, `${tag}..HEAD`);
  if (commits.map(indeel).some((commit) => commit.isBreaking)) {
    console.error(`volgende-versie: er is een brekende wijziging; het eerste getal gaat alleen omhoog als de eigenaar zelf een tag zet, zoals v${Number(tag.slice(1).split('.')[0]) + 1}.0.0`);
  }
  return berekenVersie(tag, commits, { middelsteAlDezeWeek: isMiddelsteDezeWeekVerhoogd(map, tag) });
}

export function notitiesVoor(map, tag) {
  const vorige = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', VERSIETAGS, `${tag}^`], { cwd: map, encoding: 'utf8' });
  const bereik = vorige.status === 0 ? `${vorige.stdout.trim()}..${tag}` : tag;
  return maakNotities(tag, leesCommits(map, bereik));
}

function waarde(argumenten, naam) {
  const plek = argumenten.indexOf(naam);
  if (plek < 0) return undefined;
  const gevonden = argumenten[plek + 1];
  if (!gevonden || gevonden.startsWith('--')) throw new Error(`${naam} mist een waarde`);
  return gevonden;
}

export function uitvoeren(argumenten) {
  const map = waarde(argumenten, '--map') ?? process.cwd();
  const notitieTag = waarde(argumenten, '--notities');
  const titelTag = waarde(argumenten, '--titel');
  if (notitieTag) return notitiesVoor(map, notitieTag).tekst;
  if (titelTag) return notitiesVoor(map, titelTag).titel;
  const repo = waarde(argumenten, '--repo');
  if (!repo) throw new Error('gebruik: volgende-versie.mjs --repo <eigenaar/naam> [--map <pad>] | --notities <tag> | --titel <tag>');
  return volgendeVersie(map, repo);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const uitkomst = uitvoeren(process.argv.slice(2));
    if (uitkomst) process.stdout.write(uitkomst.endsWith('\n') ? uitkomst : `${uitkomst}\n`);
  } catch (fout) {
    console.error(`volgende-versie: ${fout.message}`);
    process.exit(1);
  }
}
