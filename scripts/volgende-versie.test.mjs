import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HIER, 'volgende-versie.mjs');

const VORIGE_WEEK = '2026-01-07T12:00:00Z';
const MAANDAG = '2026-01-12T12:00:00Z';

function gitOp(moment, map, ...args) {
  const uitkomst = spawnSync('git', args, { cwd: map, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: moment, GIT_AUTHOR_DATE: moment } });
  assert.equal(uitkomst.status, 0, uitkomst.stderr);
  return uitkomst.stdout.trim();
}

const git = (map, ...args) => gitOp(MAANDAG, map, ...args);

function repoMet(onderwerpen, { begintag = 'v1.11.0', begonnenOp = VORIGE_WEEK } = {}) {
  const map = mkdtempSync(join(tmpdir(), 'volgende-versie-'));
  git(map, 'init', '-q', '-b', 'main');
  git(map, 'config', 'user.name', 'Jane Doe');
  git(map, 'config', 'user.email', 'user@example.com');
  gitOp(begonnenOp, map, 'commit', '-q', '--allow-empty', '-m', 'feat: begin');
  if (begintag) git(map, 'tag', begintag);
  for (const onderwerp of onderwerpen) git(map, 'commit', '-q', '--allow-empty', '-m', onderwerp);
  return map;
}

function draai(map, ...args) {
  const uitkomst = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: map, encoding: 'utf8' });
  return { code: uitkomst.status, uit: uitkomst.stdout.trim(), fout: uitkomst.stderr.trim() };
}

test('een fix na v1.11.0 geeft 1.11.1', () => {
  assert.deepEqual(draai(repoMet(['fix(site): kaartkop past']), '--repo', 'NewData-BV/proef'), { code: 0, uit: '1.11.1', fout: '' });
});

test('een feat geeft 1.12.0, ook naast een fix', () => {
  assert.equal(draai(repoMet(['fix: a', 'feat(site): wijnpagina']), '--repo', 'NewData-BV/proef').uit, '1.12.0');
});

test('een tweede feat in dezelfde week verhoogt alleen het laatste getal', () => {
  const map = repoMet(['feat: eerste']);
  git(map, 'tag', 'v1.12.0');
  gitOp('2026-01-18T22:30:00Z', map, 'commit', '-q', '--allow-empty', '-m', 'feat: tweede');
  assert.equal(draai(map, '--repo', 'proef').uit, '1.12.1');
});

test('ook na een reparatie blijft het middelste getal die week staan, en de week erna gaat het weer omhoog', () => {
  const map = repoMet(['feat: eerste']);
  git(map, 'tag', 'v1.12.0');
  git(map, 'commit', '-q', '--allow-empty', '-m', 'fix: a');
  git(map, 'tag', 'v1.12.1');
  git(map, 'commit', '-q', '--allow-empty', '-m', 'feat: tweede');
  assert.equal(draai(map, '--repo', 'proef').uit, '1.12.2');
  gitOp('2026-01-18T23:30:00Z', map, 'commit', '-q', '--allow-empty', '-m', 'fix: maandag in Nederland');
  assert.equal(draai(map, '--repo', 'proef').uit, '1.13.0');
});

for (const [naam, berichten] of [
  ['een uitroepteken', ['-m', 'feat!: nieuw adres']],
  ['BREAKING CHANGE in de tekst', ['-m', 'fix: x', '-m', 'BREAKING CHANGE: oud adres weg']],
]) {
  test(`${naam} verhoogt het eerste getal nooit vanzelf en meldt dat de eigenaar de tag zet`, () => {
    const map = repoMet([]);
    git(map, 'commit', '-q', '--allow-empty', ...berichten);
    const uitkomst = draai(map, '--repo', 'proef');
    assert.equal(uitkomst.uit, '1.12.0');
    assert.match(uitkomst.fout, /eigenaar zelf een tag zet, zoals v2\.0\.0/);
  });
}

test('na een eerste getal dat de eigenaar zette, telt het script daar verder', () => {
  const map = repoMet(['feat!: grote verandering']);
  git(map, 'tag', 'v2.0.0');
  git(map, 'commit', '-q', '--allow-empty', '-m', 'feat: extra');
  assert.equal(draai(map, '--repo', 'proef').uit, '2.0.1');
});

test('alleen docs, chore, ci, test en merges geeft leeg', () => {
  const uitkomst = draai(repoMet(['docs: uitleg', 'chore: opruimen', 'ci: workflow', 'test: meer', "Merge branch 'x'"]), '--repo', 'NewData-BV/proef');
  assert.deepEqual(uitkomst, { code: 0, uit: '', fout: '' });
});

test('een HEAD die al een versietag draagt geeft leeg', () => {
  const map = repoMet(['feat: klaar']);
  git(map, 'tag', 'v1.12.0');
  assert.deepEqual(draai(map, '--repo', 'NewData-BV/proef'), { code: 0, uit: '', fout: '' });
});

test('zonder versietag stopt het met een fout die de repo noemt', () => {
  const uitkomst = draai(repoMet(['fix: a'], { begintag: null }), '--repo', 'NewData-BV/proef');
  assert.equal(uitkomst.code, 1);
  assert.equal(uitkomst.uit, '');
  assert.match(uitkomst.fout, /NewData-BV\/proef heeft nog geen versietag/);
});

test('de notities noemen alleen wat een gebruiker merkt en verwijzen naar alle wijzigingen', () => {
  const map = repoMet(['fix: kaartkop past', 'docs: uitleg', 'feat: wijnpagina', 'refactor: kleiner', 'perf: sneller laden', 'fix!: ander adres']);
  git(map, 'tag', 'v1.12.0');
  assert.equal(
    draai(map, '--notities', 'v1.12.0', '--repo', 'NewData-BV/proef').uit,
    '### Let op\n\n- ander adres\n\n### Nieuw\n\n- wijnpagina\n\n### Gewijzigd\n\n- sneller laden\n\n### Opgelost\n\n- kaartkop past\n\n**Alle wijzigingen**: https://github.com/NewData-BV/proef/compare/v1.11.0...v1.12.0',
  );
});

test('een versie met alleen onderhoud zegt dat er niets merkbaar verandert', () => {
  const map = repoMet(['refactor: kleiner', 'build(deps): pakket bijwerken']);
  git(map, 'tag', 'v1.11.1');
  assert.equal(draai(map, '--notities', 'v1.11.1').uit, 'Onderhoud, zonder merkbare wijziging.');
});

test('de eerste versie heeft geen vorige om mee te vergelijken', () => {
  assert.equal(draai(repoMet([]), '--notities', 'v1.11.0', '--repo', 'NewData-BV/proef').uit, '### Nieuw\n\n- begin');
});

test('het script draait ook als het via een symlinkpad wordt aangeroepen', () => {
  const map = mkdtempSync(join(tmpdir(), 'symlink-'));
  const link = join(map, 'scripts');
  symlinkSync(HIER, link);
  const uitkomst = spawnSync(process.execPath, [join(link, 'volgende-versie.mjs'), '--repo', 'proef'], { cwd: repoMet([], { begintag: '' }), encoding: 'utf8' });
  rmSync(map, { recursive: true, force: true });
  assert.equal(uitkomst.stdout.trim(), '');
  assert.equal(uitkomst.status, 1);
});

test('alleen tags vX.Y.Z tellen, geen voorlopige versie', () => {
  const map = repoMet(['feat: voorproef']);
  git(map, 'tag', 'v2.0.0-rc.1');
  git(map, 'commit', '-q', '--allow-empty', '-m', 'fix: kleine reparatie');
  assert.deepEqual(draai(map, '--repo', 'proef'), { code: 0, uit: '1.12.0', fout: '' });
});

test('een hogere tag op een andere branch telt niet mee', () => {
  const map = repoMet([]);
  git(map, 'switch', '-q', '-c', 'zijtak');
  git(map, 'commit', '-q', '--allow-empty', '-m', 'feat!: andere lijn');
  git(map, 'tag', 'v5.0.0');
  git(map, 'switch', '-q', 'main');
  git(map, 'commit', '-q', '--allow-empty', '-m', 'fix: kleine reparatie');
  assert.deepEqual(draai(map, '--repo', 'proef'), { code: 0, uit: '1.11.1', fout: '' });
});
