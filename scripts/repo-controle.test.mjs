import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { controleer, controleerDocumentatie, controleerGedeeldeBestanden, controleerHoofdinstructie, controleerLabels, controleerTestafspraken, controleerVersiepin } from './repo-controle.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HIER, 'repo-controle.mjs');
const FIXTURES = join(HIER, 'fixtures', 'repo-controle');
const INSTELLINGEN = '{"attribution": {"commit": "", "pr": "", "sessionUrl": false}}';
const RELEASE = 'on:\n  push:\n    branches: [main]\njobs:\n  versie:\n    uses: NewData-BV/.github/.github/workflows/versie.yml@0123456789abcdef0123456789abcdef01234567 # main\n';

const SCRIPTPAD = 'scripts/newdata-test.mjs';
const SKILLPAD = '.claude/skills/newdata-stresstest/SKILL.md';

function metInstructies(geval, doe) {
  const map = mkdtempSync(join(tmpdir(), 'repo-controle-'));
  const repo = join(map, geval);
  try {
    cpSync(join(FIXTURES, geval), repo, { recursive: true });
    cpSync(join(HIER, '..', '.claude', 'rules'), join(repo, '.claude', 'rules'), { recursive: true });
    for (const pad of [SCRIPTPAD, SKILLPAD]) cpSync(join(HIER, '..', pad), join(repo, pad));
    cpSync(join(FIXTURES, 'gedeeld'), repo, { recursive: true });
    writeFileSync(join(repo, 'CLAUDE.md'), '# Voorbeeld\n');
    return doe(repo);
  } finally {
    rmSync(map, { recursive: true, force: true });
  }
}

function controleerMap(geval, ...extra) {
  return controleerAangepast(geval, () => {}, ...extra);
}

function controleerAangepast(geval, pasAan, ...extra) {
  const uitkomst = metInstructies(geval, (repo) => {
    pasAan(repo);
    return spawnSync(process.execPath, [SCRIPT, '--map', repo, ...extra], { encoding: 'utf8' });
  });
  return { code: uitkomst.status, uit: uitkomst.stdout.trim() };
}

test('een repo met attributie uit, release via versie.yml en CI met conceptfilter is ok', () => {
  assert.deepEqual(controleerMap('goed'), { code: 0, uit: 'goed: ok' });
});

test('attributie die niet uit staat is een fout met bestand en regel', () => {
  const { code, uit } = controleerMap('zonder-attributie');
  assert.equal(code, 1);
  assert.match(uit, /^zonder-attributie: \.claude\/settings\.json:1 attributie staat niet uit/);
});

test('CI zonder conceptfilter is een fout op de regel van pull_request', () => {
  const { code, uit } = controleerMap('ci-zonder-concept');
  assert.equal(code, 1);
  assert.equal(uit, 'ci-zonder-concept: .github/workflows/ci.yml:7 CI draait ook op een concept-PR in job controles; zet if: github.event.pull_request.draft == false');
});

test('CI op een push naar main is een fout op de regel van push', () => {
  const { code, uit } = controleerMap('ci-op-push-main');
  assert.equal(code, 1);
  assert.equal(uit, 'ci-op-push-main: .github/workflows/ci.yml:5 CI draait op een push naar een branch; alleen een PR die klaar staat start CI');
});

test('een release die naar main duwt is een fout op de regel van de push', () => {
  const { code, uit } = controleerMap('release-naar-main');
  assert.equal(code, 1);
  assert.equal(uit, 'release-naar-main: .github/workflows/release.yml:13 duwt naar main; de ruleset eist een PR, zet alleen een tag via versie.yml');
});

test('een repo zonder release is een fout, behalve .github en .github-private', () => {
  assert.match(controleerMap('zonder-release').uit, /^zonder-release: \.github\/workflows:1 geen release via NewData-BV\/\.github\/\.github\/workflows\/versie\.yml@<sha>$/);
  assert.deepEqual(controleerMap('zonder-release', '--naam', '.github'), { code: 0, uit: '.github: ok' });
  assert.deepEqual(controleerMap('zonder-release', '--naam', '.github-private'), { code: 0, uit: '.github-private: ok' });
});

test('een kale push-trigger is CI op elke branch, een push op alleen tags niet', () => {
  const kaal = controleer('x', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/checks.yml': 'on:\n  push:\n  pull_request:\njobs:\n  een:\n    runs-on: ubuntu-latest\n' });
  assert.deepEqual(kaal.map(({ regel, fout }) => [regel, fout.split(';')[0]]), [[5, 'CI draait ook op een concept-PR in job een'], [2, 'CI draait op een push naar een branch']]);
  const tags = controleer('x', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/mac.yml': "on:\n  push:\n    tags:\n      - 'v*'\njobs: {}\n" });
  assert.deepEqual(tags, []);
});

test('een inline trigger [push, pull_request] geeft beide fouten', () => {
  const fouten = controleer('x', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/ci.yml': 'on: [push, pull_request]\njobs:\n  een:\n    runs-on: ubuntu-latest\n' });
  assert.equal(fouten.length, 2);
});

test('zonder --map, --repo of --org stopt het met afsluitcode 2', () => {
  const uitkomst = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(uitkomst.status, 2);
  assert.match(uitkomst.stderr, /^repo-controle: gebruik:/);
});

test('het script draait ook als het via een symlinkpad wordt aangeroepen', () => {
  const map = mkdtempSync(join(tmpdir(), 'symlink-'));
  const link = join(map, 'scripts');
  symlinkSync(HIER, link);
  const uitkomst = metInstructies('goed', (repo) => spawnSync(process.execPath, [join(link, 'repo-controle.mjs'), '--map', repo], { encoding: 'utf8' }));
  rmSync(map, { recursive: true, force: true });
  assert.deepEqual({ code: uitkomst.status, uit: uitkomst.stdout.trim() }, { code: 0, uit: 'goed: ok' });
});

test('een kale git push in een werkstroom duwt naar main', () => {
  const fouten = controleer('voorbeeld', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE + '      - run: git commit -am x && git push\n' });
  assert.deepEqual(fouten.map((fout) => fout.fout.split(';')[0]), ['duwt naar main']);
});

test('elke job van een PR-werkstroom heeft het conceptfilter nodig', () => {
  const ci = 'on:\n  pull_request:\njobs:\n  een:\n    if: github.event.pull_request.draft == false\n    runs-on: ubuntu-latest\n  twee:\n    runs-on: ubuntu-latest\n';
  const fouten = controleer('voorbeeld', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/ci.yml': ci });
  assert.deepEqual(fouten.map(({ bestand, regel }) => `${bestand}:${regel}`), ['.github/workflows/ci.yml:7']);
});

test('triggers met vier spaties inspringing of in lijstvorm worden ook gelezen', () => {
  const vierSpaties = 'on:\n    push:\n        branches: [main]\njobs:\n  een:\n    runs-on: ubuntu-latest\n';
  const lijst = 'on:\n  - push\njobs:\n  een:\n    runs-on: ubuntu-latest\n';
  for (const ci of [vierSpaties, lijst]) {
    const fouten = controleer('voorbeeld', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/ci.yml': ci });
    assert.deepEqual(fouten.map(({ bestand, regel }) => `${bestand}:${regel}`), ['.github/workflows/ci.yml:2']);
  }
});

test('een job die alleen op de nachtrun draait, heeft geen conceptfilter nodig', () => {
  const ci = "on:\n  pull_request:\n  schedule:\n    - cron: '0 2 * * *'\njobs:\n  nacht:\n    if: github.event_name == 'schedule'\n    runs-on: ubuntu-latest\n  nacht-en-meer:\n    if: ${{ github.event_name == 'schedule' && github.ref == 'refs/heads/main' }}\n    runs-on: ubuntu-latest\n";
  const fouten = controleer('voorbeeld', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/ci.yml': ci });
  assert.deepEqual(fouten, []);
});

test('een job die ook buiten de nachtrun kan draaien, heeft het conceptfilter wel nodig', () => {
  const ci = "on:\n  pull_request:\n  schedule:\n    - cron: '0 2 * * *'\njobs:\n  of:\n    if: github.event_name == 'schedule' || github.event_name == 'pull_request'\n    runs-on: ubuntu-latest\n  niet:\n    if: github.event_name != 'schedule'\n    runs-on: ubuntu-latest\n  stap:\n    runs-on: ubuntu-latest\n    steps:\n      - if: github.event_name == 'schedule'\n        run: echo nacht\n";
  const fouten = controleer('voorbeeld', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/ci.yml': ci });
  assert.deepEqual(fouten.map(({ regel, fout }) => [regel, fout.split(';')[0]]), [[6, 'CI draait ook op een concept-PR in job of'], [9, 'CI draait ook op een concept-PR in job niet'], [12, 'CI draait ook op een concept-PR in job stap']]);
});

test('een repo zonder een gedeeld label is een fout per ontbrekend label', () => {
  const fouten = controleerLabels(['accessibility', 'backend']);
  assert.deepEqual(fouten.map(({ fout }) => fout), ['label dependencies ontbreekt', 'label security ontbreekt']);
});

test('een repo met alle gedeelde labels en eigen labels is goed', () => {
  assert.deepEqual(controleerLabels(['accessibility', 'backend', 'dependencies', 'security']), []);
});

test('een gedeelde regel die ontbreekt of afwijkt, meldt het commando dat hem ophaalt', () => {
  const bron = { '.claude/rules/newdata-a.md': 'a\n', '.claude/rules/newdata-b.md': 'b\n' };
  const fouten = controleerGedeeldeBestanden('voorbeeld', { '.claude/rules/newdata-b.md': 'anders\n' }, bron);
  assert.deepEqual(fouten.map(({ bestand, fout }) => [bestand, fout.split(';')[0]]), [['.claude/rules/newdata-a.md', 'ontbreekt'], ['.claude/rules/newdata-b.md', 'wijkt af van NewData-BV/.github']]);
  assert.match(fouten[0].fout, /gh api repos\/NewData-BV\/\.github\/contents\/\.claude\/rules\/newdata-a\.md .* > \.claude\/rules\/newdata-a\.md$/);
});

test('een gelijke gedeelde regel is goed, ook met regeleinden van Windows', () => {
  const pad = '.claude/rules/newdata-a.md';
  assert.deepEqual(controleerGedeeldeBestanden('voorbeeld', { [pad]: 'a\r\nb\r\n' }, { [pad]: 'a\nb\n' }), []);
});

test('een gedeelde regel die uit de bron weg is, moet ook uit de repo weg', () => {
  const fouten = controleerGedeeldeBestanden('voorbeeld', { '.claude/rules/newdata-oud.md': 'x' }, {});
  assert.deepEqual(fouten.map(({ bestand }) => bestand), ['.claude/rules/newdata-oud.md']);
});

test('een CLAUDE.md die ontbreekt, te groot is of een bestand meelaadt, is een fout', () => {
  assert.deepEqual(controleerHoofdinstructie('# Kort\n\nMail naar user@example.com.\n'), []);
  assert.equal(controleerHoofdinstructie(undefined)[0].fout, 'ontbreekt');
  assert.match(controleerHoofdinstructie('x'.repeat(10_001))[0].fout, /^is 10001 bytes, hoogstens 10000;/);
  assert.deepEqual(controleerHoofdinstructie('# Kop\n\n@context.md\n').map(({ regel, fout }) => [regel, fout.split(' in elke')[0]]), [[3, 'laadt context.md']]);
});

test('een afwijkend testscript en een ontbrekende skill melden het commando dat ze ophaalt', () => {
  const { code, uit } = controleerAangepast('goed', (repo) => {
    writeFileSync(join(repo, SCRIPTPAD), 'anders\n');
    rmSync(join(repo, SKILLPAD));
  });
  assert.equal(code, 1);
  assert.match(uit, /scripts\/newdata-test\.mjs:1 wijkt af van NewData-BV\/\.github; .* > scripts\/newdata-test\.mjs$/);
  assert.match(uit, /SKILL\.md:1 ontbreekt; haal hem op met: mkdir -p \.claude\/skills\/newdata-stresstest && gh api .* > \.claude\/skills\/newdata-stresstest\/SKILL\.md/);
});

test('een repo zonder newdata-test.json, regels.yml en kopieën is een fout, behalve .github en .github-private', () => {
  const leeg = (repo) => ['newdata-test.json', '.github/workflows/regels.yml', '.claude/rules', SCRIPTPAD, SKILLPAD].forEach((pad) => rmSync(join(repo, pad), { recursive: true }));
  const { code, uit } = controleerAangepast('goed', leeg);
  assert.equal(code, 1);
  assert.match(uit, /newdata-test\.json:1 ontbreekt/);
  assert.match(uit, /\.github\/workflows\/regels\.yml:1 ontbreekt/);
  for (const naam of ['.github', '.github-private']) assert.deepEqual(controleerAangepast('goed', leeg, '--naam', naam), { code: 0, uit: `${naam}: ok` });
});

test('een kopie die er in een centrale repo wel staat, mag niet afwijken', () => {
  assert.equal(controleerGedeeldeBestanden('.github-private', { [SCRIPTPAD]: 'a' }, { [SCRIPTPAD]: 'b', [SKILLPAD]: 'c' }).length, 1);
});

test('een eigen kop Testen is een fout op elke kopdiepte, behalve in newdata-testen.md', () => {
  const { uit } = controleerAangepast('goed', (repo) => {
    mkdirSync(join(repo, '.claude', 'rules', 'diep'));
    writeFileSync(join(repo, 'CLAUDE.md'), '# Voorbeeld\n\n## Testen\n');
    writeFileSync(join(repo, '.claude', 'rules', 'diep', 'eigen.md'), '### testen\r\n');
  });
  assert.match(uit, /\.claude\/rules\/diep\/eigen\.md:1 heeft eigen testregels/);
  assert.match(uit, /CLAUDE\.md:3 heeft eigen testregels/);
  const kop = { 'CLAUDE.md': '## Testen van vacatures\n', '.claude/rules/newdata-testen.md': '## Testen\n' };
  assert.deepEqual(controleerTestafspraken('.github', kop), []);
});

test('het cloudscript wordt alleen vergeleken als een repo het heeft', () => {
  const pad = 'scripts/cloud-voorbereiden.sh';
  assert.deepEqual(controleerMap('goed'), { code: 0, uit: 'goed: ok' });
  const { code, uit } = controleerAangepast('goed', (repo) => writeFileSync(join(repo, pad), 'anders\n'));
  assert.equal(code, 1);
  assert.match(uit, /^goed: scripts\/cloud-voorbereiden\.sh:1 wijkt af van NewData-BV\/\.github/);
  assert.deepEqual(controleerAangepast('goed', (repo) => cpSync(join(HIER, 'cloud-voorbereiden.sh'), join(repo, pad))), { code: 0, uit: 'goed: ok' });
});

test('een regels.yml waarvan de job de voorwaarde mist, is een fout op de regel van de job', () => {
  const { code, uit } = controleerAangepast('goed', (repo) => cpSync(join(FIXTURES, 'regels-zonder-voorwaarde', 'regels.yml'), join(repo, '.github', 'workflows', 'regels.yml')));
  assert.equal(code, 1);
  assert.equal(uit, "goed: .github/workflows/regels.yml:7 job regels van de regelcheck mist zijn voorwaarde; zet if: vars.CI_OVERSLAAN != 'true' && github.event.pull_request.draft == false");
});

test('een job in regels.yml zonder if krijgt alleen het advies met de volledige voorwaarde', () => {
  const regelcheck = 'on:\n  pull_request:\njobs:\n  regels:\n    runs-on: ubuntu-latest\n';
  const fouten = controleer('voorbeeld', { '.claude/settings.json': INSTELLINGEN, '.github/workflows/release.yml': RELEASE, '.github/workflows/regels.yml': regelcheck });
  assert.deepEqual(fouten.map(({ regel, fout }) => [regel, fout]), [[4, "job regels van de regelcheck mist zijn voorwaarde; zet if: vars.CI_OVERSLAAN != 'true' && github.event.pull_request.draft == false"]]);
});

test('een repo zonder README en docs/README.md meldt beide bestanden', () => {
  assert.deepEqual(controleerDocumentatie('voorbeeld', {}).map(({ bestand }) => bestand), ['README.md', 'docs/README.md']);
});

test('een README met een ontbrekende kop en een verkeerde volgorde meldt beide fouten', () => {
  const { code, uit } = controleerAangepast('goed', (repo) => {
    writeFileSync(join(repo, 'README.md'), '# Voorbeeld\n\n## Documentatie\n\n## Snel starten\n\n## Bijdragen\n');
  });
  assert.equal(code, 1);
  assert.equal(uit, 'goed: README.md:1 mist de kop "## Dagelijks gebruik"; README.md:3 kop "## Documentatie" staat te vroeg; de volgorde is Snel starten, Dagelijks gebruik, Documentatie, Bijdragen');
});

test('de centrale repos hoeven geen docs/README.md te hebben', () => {
  assert.deepEqual(controleerDocumentatie('.github', {}), []);
});

test('een pin op een oude versiestap is een fout op die regel, een pin met dezelfde inhoud niet', () => {
  const oud = '0'.repeat(40);
  const nieuw = '1'.repeat(40);
  const bron = { 'scripts/volgende-versie.mjs': 'nieuw', '.github/workflows/versie.yml': 'v', '.github/workflows/vrijgeven.yml': 'w' };
  const leesOpCommit = (pad, commit) => (commit === oud && pad === 'scripts/volgende-versie.mjs' ? 'oud' : bron[pad]);
  const releaseMet = (versie, vrijgeven) => ({
    '.github/workflows/release.yml': `jobs:\n  versie:\n    uses: NewData-BV/.github/.github/workflows/versie.yml@${versie} # main\n  vrijgeven:\n    uses: NewData-BV/.github/.github/workflows/vrijgeven.yml@${vrijgeven} # main\n`,
  });
  assert.deepEqual(controleerVersiepin(releaseMet(nieuw, nieuw), bron, leesOpCommit), []);
  const fouten = controleerVersiepin(releaseMet(nieuw, oud), bron, leesOpCommit);
  assert.deepEqual(fouten.map(({ bestand, regel }) => ({ bestand, regel })), [{ bestand: '.github/workflows/release.yml', regel: 5 }]);
  assert.match(fouten[0].fout, /oude vrijgeven\.yml/);
});
