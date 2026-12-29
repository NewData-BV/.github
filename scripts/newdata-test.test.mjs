import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { controleerCommentaar, foutregels, klasseFilter, leesTypes, openRepo, past, splitsOpdracht, telTests, zoekCommentaar, zoekOvertredingen } from './newdata-test.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'newdata-test.mjs');
const TESTKLASSE = (naam, lijf) => `namespace Winkel.Tests;\n\npublic class ${naam}\n{\n    [Fact]\n    public void Klopt() { ${lijf} }\n}\n`;

const DOTNET = {
  configuratie: {
    centraal: [{ als: ['Directory.*.props'], lagen: ['unit'] }],
    lagen: [{ naam: 'unit', soort: 'dotnet', project: 'tests/Unit', bestanden: ['tests/Unit/**/*.cs'], bouwvlaggen: ['-p:Snel=true'] }],
  },
  bestanden: {
    'Directory.Build.props': '<Project />\n',
    'src/Korting.cs': 'namespace Winkel;\n\npublic record Korting(int Procent);\n',
    'src/Btw.cs': 'namespace Winkel;\n\npublic static class Btw { }\n',
    'src/Los.cs': 'namespace Winkel;\n\npublic class Los { }\n',
    'tests/Unit/Unit.csproj': '<Project />\n',
    'tests/Unit/KortingTests.cs': TESTKLASSE('KortingTests', 'new Korting(5);'),
    'tests/Unit/BtwTests.cs': TESTKLASSE('BtwTests', 'Btw.Reken();'),
  },
};

const NODE = {
  configuratie: {
    centraal: [{ als: ['package.json'], lagen: ['web'] }],
    lagen: [{ naam: 'web', soort: 'node', map: 'web', bestanden: ['web/src/**/*.test.mjs'] }],
  },
  bestanden: {
    'package.json': '{}\n',
    'web/src/prijs.mjs': 'export const prijs = 5;\n',
    'web/src/mand.mjs': "export { prijs } from './prijs.mjs';\n",
    'web/src/los.mjs': 'export const los = 1;\n',
    'web/src/mand.test.mjs': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { prijs } from './mand.mjs';\ntest('prijs', () => assert.equal(prijs, 5));\n",
    'web/src/naam.test.mjs': "import { test } from 'node:test';\ntest('naam', () => {});\n",
  },
};

const VITEST = {
  configuratie: {
    centraal: [{ als: ['web/vitest.config.ts'], lagen: ['schermtests'] }],
    lagen: [{ naam: 'schermtests', soort: 'vitest', map: 'web', bestanden: ['web/src/**/*.test.tsx'] }],
  },
  bestanden: {
    'web/vitest.config.ts': 'export default {};\n',
    'web/src/knop.tsx': 'export const Knop = 1;\n',
    'web/src/knop.test.tsx': "import { Knop } from '@/knop';\n",
    'server/los.mjs': 'export {};\n',
  },
};

const PLAYWRIGHT = {
  configuratie: {
    centraal: [{ als: ['web/playwright.config.ts'], lagen: ['schermen'] }],
    lagen: [{ naam: 'schermen', soort: 'playwright', map: 'web', bestanden: ['web/e2e/**/*.spec.ts'], inAlles: false, schermen: { 'web/src/start/**': ['start.spec.ts'], 'web/src/stil/**': [] } }],
  },
  bestanden: {
    'web/playwright.config.ts': 'export default {};\n',
    'web/src/start/Start.tsx': 'export const Start = 1;\n',
    'web/src/stil/Stil.tsx': 'export const Stil = 1;\n',
    'web/src/nieuw/Nieuw.tsx': 'export const Nieuw = 1;\n',
    'web/e2e/hulp.ts': 'export const hulp = 1;\n',
    'web/e2e/start.spec.ts': 'export {};\n',
    'web/e2e/[id].spec.ts': "import { hulp } from './hulp';\n",
  },
};

const COMMANDO = {
  configuratie: {
    centraal: [{ als: ['versies.json'], lagen: ['python'] }],
    lagen: [{ naam: 'python', soort: 'commando', als: ['server/**'], bestanden: ['tests/test_*.py'], draai: 'echo "Ran 3 tests in 0.1s" {basis}' }],
  },
  bestanden: { 'versies.json': '{}\n', 'server/app.py': 'app = 1\n', 'tests/test_app.py': 'import app\n', 'los.py': 'los = 1\n' },
};

function git(map, ...argumenten) {
  const uitkomst = spawnSync('git', ['-c', 'user.name=Jane Doe', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...argumenten], { cwd: map, encoding: 'utf8' });
  assert.equal(uitkomst.status, 0, uitkomst.stderr);
  return uitkomst.stdout.trim();
}

function schrijf(map, bestanden) {
  for (const [pad, tekst] of Object.entries(bestanden)) {
    mkdirSync(dirname(join(map, pad)), { recursive: true });
    writeFileSync(join(map, pad), tekst);
  }
}

function legVast(map) {
  git(map, 'add', '-A');
  git(map, 'commit', '-qm', 'stand');
}

function metRepo({ configuratie, bestanden }, doe) {
  const map = mkdtempSync(join(tmpdir(), 'newdata-test-toets-'));
  const repo = join(map, 'repo');
  try {
    schrijf(repo, { ...bestanden, 'newdata-test.json': JSON.stringify({ basis: 'main', negeer: ['**/*.md', 'newdata-test.json'], ...configuratie }, null, 2) });
    git(repo, 'init', '-q', '-b', 'main');
    legVast(repo);
    git(repo, 'switch', '-qc', 'werk');
    const run = (argumenten = [], omgeving = {}) => {
      const uitkomst = spawnSync(process.execPath, [SCRIPT, ...argumenten], { cwd: repo, encoding: 'utf8', env: { ...process.env, CI: '', PATH: `${join(map, 'bin')}${delimiter}${process.env.PATH}`, ...omgeving } });
      return { code: uitkomst.status, uit: uitkomst.stdout.trim(), fout: uitkomst.stderr.trim() };
    };
    const namaak = (naam, script) => {
      schrijf(map, { [`bin/${naam}`]: `#!/bin/sh\necho "$@" >> "${join(map, 'aanroepen')}"\n${script}\n` });
      chmodSync(join(map, 'bin', naam), 0o755);
    };
    const aanroepen = () => (existsSync(join(map, 'aanroepen')) ? readFileSync(join(map, 'aanroepen'), 'utf8').trim().split('\n') : []);
    return doe({ repo, run, namaak, aanroepen, wijzig: (nieuw) => schrijf(repo, nieuw), verwijder: (pad) => rmSync(join(repo, pad)) });
  } finally {
    rmSync(map, { recursive: true, force: true });
  }
}

function planNa(geval, pasAan) {
  return metRepo(geval, (hulp) => {
    pasAan(hulp);
    const { code, uit, fout } = hulp.run(['plan']);
    assert.equal(code, 0, fout);
    return uit;
  });
}

test('dotnet kiest de testklasse die een gewijzigd type noemt', () => {
  const uit = planNa(DOTNET, ({ wijzig }) => wijzig({ 'src/Korting.cs': 'namespace Winkel;\n\npublic record Korting(decimal Procent);\n' }));
  assert.match(uit, /^unit: 1 klassen\n {2}KortingTests\n/);
  assert.match(uit, /dotnet build tests\/Unit --nologo -v q -p:Snel=true\n/);
  assert.match(uit, /dotnet test tests\/Unit --no-build --nologo --filter 'FullyQualifiedName~\.KortingTests\.\|FullyQualifiedName~\.KortingTests\+'$/);
});

test('dotnet zonder treffer meldt het gewijzigde bestand', () => {
  const uit = planNa(DOTNET, ({ wijzig }) => wijzig({ 'src/Los.cs': 'namespace Winkel;\n\npublic class Los { int waarde; }\n' }));
  assert.equal(uit, 'LET OP: geen gerichte test gevonden voor src/Los.cs\ngeen tests geraakt door 1 gewijzigde bestanden');
});

test('dotnet draait de hele laag bij een centraal bestand', () => {
  const uit = planNa(DOTNET, ({ wijzig }) => wijzig({ 'Directory.Build.props': '<Project></Project>\n' }));
  assert.match(uit, /^unit: hele laag, want Directory\.Build\.props is centraal/);
  assert.doesNotMatch(uit, /--filter/);
});

test('dotnet leest de namen van een verwijderd en een hernoemd bestand uit de basis', () => {
  assert.match(planNa(DOTNET, ({ verwijder }) => verwijder('src/Btw.cs')), /^unit: 1 klassen\n {2}BtwTests\n/);
  assert.match(planNa(DOTNET, ({ repo }) => {
    git(repo, 'mv', 'src/Btw.cs', 'src/Belasting.cs');
    legVast(repo);
  }), /^unit: 1 klassen\n {2}BtwTests\n/);
});

test('dotnet neemt partial, geneste, geërfde en eigen attributen mee, maar geen migratie', () => {
  const extra = {
    'tests/Unit/Delen.cs': 'namespace Winkel.Tests;\npublic partial class DelenTests { [Fact] public void Een() { } }\n',
    'tests/Unit/Delen.Twee.cs': 'namespace Winkel.Tests;\npublic partial class DelenTests { object x = new Korting(1); }\n',
    'tests/Unit/Nest.cs': 'namespace Winkel.Tests\n{\n  public class NestTests\n  {\n    public class Binnen { [Theory] public void Een() { new Korting(2); } }\n  }\n}\n',
    'tests/Unit/Basis.cs': 'namespace Winkel.Tests;\npublic abstract class BasisToets { [Fact] public void Een() { new Korting(3); } }\n',
    'tests/Unit/Kind.cs': 'namespace Winkel.Tests;\npublic class KindTests : BasisToets { }\n',
    'tests/Unit/Mac.cs': 'namespace Winkel.Tests;\npublic sealed class AlleenOpMacAttribute : FactAttribute { }\npublic class MacTests { [AlleenOpMac] public void Een() { new Korting(4); } }\n',
    'src/Migrations/Korting.cs': 'public class KortingTests { }\n',
  };
  const geval = { ...DOTNET, bestanden: { ...DOTNET.bestanden, ...extra } };
  const uit = planNa(geval, ({ wijzig }) => wijzig({ 'src/Korting.cs': 'namespace Winkel;\npublic record Korting(long Procent);\n' }));
  assert.deepEqual(uit.match(/^ {2}\w+$/gm).map((regel) => regel.trim()), ['BasisToets', 'DelenTests', 'KindTests', 'KortingTests', 'MacTests', 'NestTests']);
  assert.match(planNa(geval, ({ wijzig }) => wijzig({ 'src/Migrations/Korting.cs': 'public class KortingTests { int x; }\n' })), /geen tests geraakt/);
});

test('dotnet draait de hele laag bij meer dan 150 klassen of een glob onder altijd', () => {
  const veel = Object.fromEntries(Array.from({ length: 151 }, (_, plek) => [`tests/Unit/T${plek}.cs`, TESTKLASSE(`T${plek}`, 'new Korting(1);')]));
  const pasAan = ({ wijzig }) => wijzig({ 'src/Korting.cs': 'public record Korting(long Procent);\n' });
  assert.match(planNa({ ...DOTNET, bestanden: { ...DOTNET.bestanden, ...veel } }, pasAan), /^unit: hele laag, want 152 klassen geraakt/);
  const altijd = { ...DOTNET, configuratie: { lagen: [{ ...DOTNET.configuratie.lagen[0], altijd: ['src/**'], draaiAlles: 'npm run alles' }] } };
  assert.match(planNa(altijd, pasAan), /^LET OP: .*\nunit: hele laag, want src\/Korting\.cs valt onder altijd\n.*build.*\n {2}> npm run alles$/);
});

test('node volgt imports terug naar de test', () => {
  const uit = planNa(NODE, ({ wijzig }) => wijzig({ 'web/src/prijs.mjs': 'export const prijs = 6;\n' }));
  assert.equal(uit, 'web: 1 testbestanden\n  web/src/mand.test.mjs\n  > (in web) node --test --test-reporter=spec src/mand.test.mjs');
});

test('node zonder treffer meldt het gewijzigde bestand', () => {
  assert.match(planNa(NODE, ({ wijzig }) => wijzig({ 'web/src/los.mjs': 'export const los = 2;\n' })), /^LET OP: geen gerichte test gevonden voor web\/src\/los\.mjs\n/);
});

test('node draait de hele laag bij een centraal bestand', () => {
  assert.match(planNa(NODE, ({ wijzig }) => wijzig({ 'package.json': '{ }\n' })), /hele laag, want package\.json is centraal\n.*src\/mand\.test\.mjs src\/naam\.test\.mjs$/);
});

test('node vindt de test van een verwijderd bestand en een script dat alleen bij naam genoemd wordt', () => {
  assert.match(planNa(NODE, ({ verwijder }) => verwijder('web/src/prijs.mjs')), /^web: 1 testbestanden\n {2}web\/src\/mand\.test\.mjs/);
  const opNaam = { ...NODE, bestanden: { ...NODE.bestanden, 'web/src/start.test.mjs': "spawnSync('node', [join(HIER, 'los.mjs')]);\n" } };
  assert.match(planNa(opNaam, ({ wijzig }) => wijzig({ 'web/src/los.mjs': 'export const los = 2;\n' })), /^web: 1 testbestanden\n {2}web\/src\/start\.test\.mjs/);
});

test('vitest krijgt de gewijzigde bestanden onder zijn map', () => {
  const uit = planNa(VITEST, ({ wijzig }) => wijzig({ 'web/src/knop.tsx': 'export const Knop = 2;\n' }));
  assert.match(uit, /\(in web\) npx --no-install vitest related --run --passWithNoTests src\/knop\.tsx$/);
});

test('vitest zonder treffer draait niet', () => {
  assert.match(planNa(VITEST, ({ wijzig }) => wijzig({ 'server/los.mjs': 'export const x = 1;\n' })), /geen tests geraakt/);
});

test('vitest draait de hele laag bij een centraal bestand', () => {
  assert.match(planNa(VITEST, ({ wijzig }) => wijzig({ 'web/vitest.config.ts': 'export default { };\n' })), /npx --no-install vitest run$/);
});

test('vitest krijgt bij een verwijderd bestand de bestanden die het gebruikten', () => {
  assert.match(planNa(VITEST, ({ verwijder }) => verwijder('web/src/knop.tsx')), /--passWithNoTests src\/knop\.test\.tsx$/);
});

test('playwright kiest specs via schermen en via hun hulpbestand', () => {
  const uit = planNa(PLAYWRIGHT, ({ wijzig }) => wijzig({ 'web/src/start/Start.tsx': 'export const Start = 2;\n' }));
  assert.equal(uit, 'schermen: 1 specs\n  web/e2e/start.spec.ts\n  > (in web) npx --no-install playwright test e2e/start.spec.ts');
  const hulp = planNa(PLAYWRIGHT, ({ wijzig }) => wijzig({ 'web/e2e/hulp.ts': 'export const hulp = 2;\n' }));
  assert.match(hulp, /playwright test 'e2e\/\\\[id\\\]\.spec\.ts'$/);
});

test('playwright zonder treffer meldt een scherm dat geen regel heeft', () => {
  assert.match(planNa(PLAYWRIGHT, ({ wijzig }) => wijzig({ 'web/src/nieuw/Nieuw.tsx': 'export const Nieuw = 2;\n' })), /^LET OP: schermen: geen regel in schermen voor web\/src\/nieuw\/Nieuw\.tsx\n/);
  assert.doesNotMatch(planNa(PLAYWRIGHT, ({ wijzig }) => wijzig({ 'web/src/stil/Stil.tsx': 'export const Stil = 2;\n' })), /geen regel in schermen/);
});

test('playwright draait de hele laag bij een centraal bestand', () => {
  assert.match(planNa(PLAYWRIGHT, ({ wijzig }) => wijzig({ 'web/playwright.config.ts': 'export default { };\n' })), /npx --no-install playwright test$/);
});

test('playwright kiest bij een verwijderd scherm de spec en slaat een verwijderde spec over', () => {
  assert.match(planNa(PLAYWRIGHT, ({ verwijder }) => verwijder('web/src/start/Start.tsx')), /^schermen: 1 specs\n {2}web\/e2e\/start\.spec\.ts/);
  assert.match(planNa(PLAYWRIGHT, ({ verwijder }) => verwijder('web/e2e/start.spec.ts')), /geen tests geraakt/);
});

test('commando draait bij een bestand onder als of bestanden en vult de basis in', () => {
  for (const pad of ['server/app.py', 'tests/test_app.py']) {
    assert.match(planNa(COMMANDO, ({ wijzig }) => wijzig({ [pad]: 'x = 2\n' })), /^python: 1 gewijzigde bestanden\n.*\n {2}> echo "Ran 3 tests in 0\.1s" [0-9a-f]{40}$/);
  }
});

test('commando zonder treffer draait niet, een centraal of verwijderd bestand wel', () => {
  assert.match(planNa(COMMANDO, ({ wijzig }) => wijzig({ 'los.py': 'los = 2\n' })), /^LET OP: geen gerichte test gevonden voor los\.py\n/);
  assert.match(planNa(COMMANDO, ({ wijzig }) => wijzig({ 'versies.json': '{ }\n' })), /^python: hele laag, want versies\.json is centraal/);
  assert.match(planNa(COMMANDO, ({ verwijder }) => verwijder('server/app.py')), /^python: 1 gewijzigde bestanden/);
});

test('een bestand onder een laag die al volledig draait, geeft geen melding', () => {
  const uit = planNa(NODE, ({ wijzig }) => wijzig({ 'package.json': '{ }\n', 'web/src/nieuw.test.mjs': '\n' }));
  assert.match(uit, /^web: hele laag, want package\.json is centraal/);
  const los = planNa(NODE, ({ wijzig }) => wijzig({ 'package.json': '{ }\n', 'web/src/los.mjs': 'export const los = 2;\n' }));
  assert.match(los, /^LET OP: geen gerichte test gevonden voor web\/src\/los\.mjs\nweb: hele laag/);
});

test('een gedeelde kopie geeft geen melding', () => {
  const uit = planNa(NODE, ({ wijzig }) => wijzig({ 'scripts/newdata-test.mjs': 'export {};\n', '.claude/skills/newdata-stresstest/SKILL.md': 'x\n', '.claude/rules/newdata-testen.md': 'x\n' }));
  assert.doesNotMatch(uit, /LET OP/);
});

test('een genegeerd bestand kiest niets', () => {
  assert.equal(planNa(NODE, ({ wijzig }) => wijzig({ 'web/src/uitleg.md': 'x\n' })), 'geen tests nodig: niets gewijzigd buiten negeer');
});

test('--basis HEAD^1 op een mergecommit ziet alleen de wijziging van de PR', () => metRepo(NODE, ({ repo, run, wijzig }) => {
  wijzig({ 'web/src/prijs.mjs': 'export const prijs = 5.0;\n' });
  legVast(repo);
  git(repo, 'switch', '-q', 'main');
  wijzig({ 'web/src/naam.test.mjs': '\n' });
  legVast(repo);
  git(repo, 'merge', '-q', '--no-ff', '-m', 'samen', 'werk');
  const { uit } = run(['plan', '--basis', 'HEAD^1']);
  assert.match(uit, /^web: 1 testbestanden\n {2}web\/src\/mand\.test\.mjs\n/);
}));

test('de logmap is weg na een groene run en blijft na een rode', () => metRepo(NODE, ({ repo, run, wijzig }) => {
  const tijdelijk = join(repo, '..', 'tijdelijk');
  mkdirSync(tijdelijk);
  const logmappen = () => readdirSync(tijdelijk).filter((naam) => /^newdata-test-/.test(naam));
  const omgeving = { TMPDIR: tijdelijk, TMP: tijdelijk, TEMP: tijdelijk };
  wijzig({ 'web/src/mand.mjs': "export { prijs } from './prijs.mjs';\n\n" });
  const groen = run([], omgeving);
  assert.equal(groen.code, 0, groen.uit + groen.fout);
  assert.deepEqual(logmappen(), []);
  wijzig({ 'web/src/prijs.mjs': 'export const prijs = 7;\n' });
  assert.equal(run([], omgeving).code, 1);
  assert.equal(logmappen().length, 1);
}));

test('groen geeft één regel, rood toont de fout en het pad van het log', () => metRepo(NODE, ({ run, wijzig }) => {
  wijzig({ 'web/src/mand.mjs': "export { prijs } from './prijs.mjs';\n\n" });
  const groen = run();
  assert.equal(groen.code, 0, groen.uit + groen.fout);
  assert.match(groen.uit, /^web: 1 tests, \d+ s$/);
  wijzig({ 'web/src/prijs.mjs': 'export const prijs = 7;\n' });
  const { code, uit } = run();
  assert.equal(code, 1);
  assert.match(uit, /^web: ROOD, exit 1, 1 tests, \d+ s\n/);
  assert.match(uit, /7 !== 5/);
  const log = uit.match(/volledig log: (.+)$/)[1];
  assert.match(readFileSync(log, 'utf8'), /7 !== 5/);
  assert.ok(uit.split('\n').length <= 40);
}));

test('dotnet bouwt elk project één keer en na een rode laag gaan de andere door', () => {
  const laag = (naam, project) => ({ naam, soort: 'dotnet', project, bestanden: [`${project}/${naam}/**/*.cs`], bouwvlaggen: ['-p:Snel=true'], configuratie: 'Release' });
  const geval = {
    configuratie: { lagen: [laag('a', 'tests'), laag('b', 'tests'), { naam: 'c', soort: 'commando', als: ['src/**'], draai: 'echo klaar' }] },
    bestanden: { 'src/Btw.cs': 'class Btw { }\n', 'tests/a/A.cs': TESTKLASSE('ATests', 'Btw.X();'), 'tests/b/B.cs': TESTKLASSE('BTests', 'Btw.X();') },
  };
  metRepo(geval, ({ run, namaak, aanroepen, wijzig }) => {
    namaak('dotnet', 'case "$*" in *ATests*) echo "  Failed Winkel.ATests.Klopt [1 ms]"; echo "Failed! - Failed: 1, Passed: 0, Skipped: 0, Total: 1"; exit 1;; test*) echo "Passed! - Failed: 0, Passed: 2, Skipped: 1, Total: 3";; esac');
    wijzig({ 'src/Btw.cs': 'class Btw { int x; }\n' });
    const { code, uit } = run();
    assert.equal(code, 1);
    assert.match(uit, /^a: ROOD, exit 1, 1 tests, \d+ s\n {2}Failed Winkel\.ATests\.Klopt/);
    assert.match(uit, /\nb: 2 tests, 1 overgeslagen, \d+ s\nc: klaar, \d+ s$/);
    assert.deepEqual(aanroepen().map((regel) => regel.replace(/ --filter.*/, '')), ['build tests --nologo -v q -c Release -p:Snel=true', 'test tests --no-build --nologo -c Release', 'test tests --no-build --nologo -c Release']);
  });
});

test('bouwvlaggen gelden niet bij alles en niet in CI', () => metRepo(DOTNET, ({ run, namaak, aanroepen, wijzig }) => {
  namaak('dotnet', 'case "$1" in test) echo "Total: 1";; esac');
  wijzig({ 'src/Btw.cs': 'class Btw { int x; }\n' });
  assert.equal(run(['alles']).code, 0);
  assert.equal(run([], { CI: 'true' }).code, 0);
  assert.equal(aanroepen().filter((regel) => regel.startsWith('build')).length, 2);
  assert.ok(!aanroepen().some((regel) => regel.includes('Snel')));
}));

test('een laag die tests koos maar er geen draaide, is rood', () => metRepo(DOTNET, ({ run, namaak, wijzig }) => {
  namaak('dotnet', 'echo "No test matches the given testcase filter"');
  wijzig({ 'src/Btw.cs': 'class Btw { int x; }\n' });
  const { code, uit } = run();
  assert.equal(code, 1);
  assert.match(uit, /^unit: ROOD, er draaide geen enkele test/);
}));

test('vitest zonder gevonden test is een zichtbare melding', () => metRepo(VITEST, ({ run, namaak, wijzig }) => {
  namaak('npx', 'echo "No test files found, exiting with code 0"');
  wijzig({ 'web/src/knop.tsx': 'export const Knop = 2;\n' });
  assert.match(run().uit, /^schermtests: geen test gevonden bij de gewijzigde bestanden/);
  wijzig({ 'web/src/knop.test.tsx': "import { Knop } from '@/knop';\n\n" });
  assert.equal(run().code, 1);
}));

test('playwright met een eigen startcommando krijgt de specs erachter', () => {
  const [laag] = PLAYWRIGHT.configuratie.lagen;
  metRepo({ ...PLAYWRIGHT, configuratie: { lagen: [{ ...laag, draai: 'startspec --config "web/een map.ts"' }] } }, ({ run, namaak, aanroepen, wijzig }) => {
    namaak('startspec', 'echo "  4 passed (2s)"');
    wijzig({ 'web/e2e/start.spec.ts': 'export { };\n' });
    assert.match(run().uit, /^schermen: 4 tests, \d+ s$/);
    assert.deepEqual(aanroepen(), ['--config web/een map.ts e2e/start.spec.ts']);
  });
});

test('alles slaat een laag met inAlles false over, --laag kiest er een', () => {
  const lagen = [{ naam: 'een', soort: 'commando', als: ['a/**'], draai: 'echo een' }, { naam: 'twee', soort: 'commando', als: ['a/**'], draai: 'echo twee', inAlles: false }];
  metRepo({ configuratie: { lagen }, bestanden: { 'a/x.py': 'x\n' } }, ({ run }) => {
    assert.match(run(['alles']).uit, /^een: klaar, \d+ s$/);
    assert.match(run(['alles', '--laag', 'twee']).uit, /^twee: klaar, \d+ s$/);
    assert.equal(run(['--laag', 'drie']).code, 2);
  });
});

test('een kapotte configuratie, een onbekend argument of een onbekende basis geeft afsluitcode 2', () => metRepo(NODE, ({ run, wijzig }) => {
  assert.equal(run(['alles', '--fout']).code, 2);
  assert.match(run(['plan', '--basis', 'bestaat-niet']).fout, /geen gezamenlijke commit met bestaat-niet/);
  const lagen = [{ naam: 'web', soort: 'node', bestanden: ['web/**'] }];
  const gevallen = [
    ['{', /geen geldige JSON/],
    [JSON.stringify({ basis: 'main' }), /mist lagen/],
    [JSON.stringify({ basis: 'main', lagen: [{ naam: 'x', soort: 'constructor' }] }), /geen geldige soort/],
    [JSON.stringify({ basis: 'main', lagen: [{ ...lagen[0], bestandn: [] }] }), /onbekend veld: bestandn/],
    [JSON.stringify({ basis: 'main', lagen: [{ naam: 'x', soort: 'commando', als: ['a'] }] }), /mist draai/],
    [JSON.stringify({ basis: 'main', lagen, centraal: [{ als: ['a'], lagen: ['weg'] }] }), /onbekende laag: weg/],
    [JSON.stringify({ basis: 'main', lagen, bekend: { a: { alleen: '1' } } }), /geheel getal/],
  ];
  for (const [tekst, verwacht] of gevallen) {
    wijzig({ 'newdata-test.json': tekst });
    const { code, fout } = run(['controle']);
    assert.equal(code, 2);
    assert.match(fout, verwacht);
  }
}));

test('controle keurt een test buiten elke laag en een verwijzing naar niets af', () => {
  const lagen = [{ naam: 'web', soort: 'node', bestanden: ['web/**/*.test.mjs', 'weg/**'] }];
  const bestanden = { 'web/a.test.mjs': '\n', 'los/b.spec.ts': '\n', 'los/test_c.py': '\n', 'los/D.cs': TESTKLASSE('D', ''), 'los/Gewoon.cs': 'class Gewoon { string x = "[Fact]"; }\n', '.gitignore': 'dist/\n', 'dist/e.test.mjs': '\n' };
  metRepo({ configuratie: { lagen }, bestanden }, ({ repo, run }) => {
    const { code, uit } = run(['controle']);
    assert.equal(code, 1);
    assert.deepEqual(uit.split('\n').map((regel) => regel.split(' ')[0]), ['newdata-test.json:13', 'los/D.cs:1', 'los/b.spec.ts:1', 'los/test_c.py:1']);
    renameSync(join(repo, 'los'), join(repo, 'dist', 'los'));
    mkdirSync(join(repo, 'weg'));
    assert.deepEqual(run(['controle']), { code: 0, uit: 'controle: ok, 1 testbestanden in 1 lagen', fout: '' });
  });
});

test('controle laat een bekend aantal toe, maar geen hoger of lager aantal', () => {
  const geval = (aantal) => ({
    configuratie: { lagen: [{ naam: 'e2e', soort: 'playwright', bestanden: ['e2e/**'] }], bekend: { 'e2e/a.spec.ts': { vasteWachttijd: aantal } } },
    bestanden: { 'e2e/a.spec.ts': 'await page.waitForTimeout(10);\nawait page.waitForTimeout(20);\n' },
  });
  const uitslag = (aantal) => metRepo(geval(aantal), ({ run }) => run(['controle']));
  assert.equal(uitslag(2).code, 0);
  assert.match(uitslag(1).uit, /^e2e\/a\.spec\.ts:1 vaste wachttijd.*\(2 gevonden, 1 bekend\)\ne2e\/a\.spec\.ts:2 /);
  assert.match(uitslag(3).uit, /verlaag vasteWachttijd van 3 naar 2/);
});

test('overslaan, alleen en vaste wachttijd worden per taal herkend', () => {
  const tel = (pad, tekst) => Object.fromEntries(Object.entries(zoekOvertredingen(pad, tekst)).filter(([, regels]) => regels.length));
  assert.deepEqual(tel('a.test.ts', "test.only('a', () => {});\ndescribe.only('b', () => {});\ntest('c', { only: true }, () => {});\n"), { alleen: [1, 2, 3] });
  assert.deepEqual(tel('a.test.ts', "it.skip('a', () => { kleur('#123'); });\ntest.skip('b #12', () => {});\ntest.skip(\n  !klaar,\n  'wacht op #34',\n);\ntest.skip(!klaar, 'geen data');\ntest('c', { skip: 'stuk' }, () => {});\n"), { overgeslagen: [1, 7, 8] });
  assert.deepEqual(tel('A.cs', '[Fact(Skip = "stuk")]\n[Theory(DisplayName = "x", Skip = "zie #12")]\n[Fact(\n  Skip = Reden)]\nThread.Sleep(5);\n'), { overgeslagen: [1, 3], vasteWachttijd: [5] });
  assert.deepEqual(tel('test_a.py', '@unittest.skip("stuk")\n@unittest.skipIf(x, "zie #12")\ntime.sleep(0.05)\ntime.sleep(0.1)\ntime.sleep(PAUZE)\n'), { overgeslagen: [1], vasteWachttijd: [4, 5] });
});

test('een verboden patroon in tekst of commentaar telt niet, in code ernaast wel', () => {
  const alle = (pad, regels) => Object.values(zoekOvertredingen(pad, regels.join('\n'))).flat();
  assert.deepEqual(alle('a.test.ts', [
    'controleer({ "a.spec.ts": "await page.waitForTimeout(10);\\n" });',
    "const invoer = 'test.only(\\'a\\')';",
    'const blok = `',
    'it.skip("a", () => {});',
    '`;',
    "// it's test.only('a')",
    'const quote = /["\'`]/;',
    'const tekst = `a ${await page.waitForTimeout(10)} test.only( ${`x`} b`;',
    "test.skip('stuk', () => {});",
    "test.skip('stuk #12', () => {});",
  ]), [9, 8]);
  assert.deepEqual(alle('A.cs', [
    'var invoer = "Thread.Sleep(500);";',
    'var ruw = """',
    '[Fact(Skip = "stuk")]',
    'await Task.Delay(500);',
    '""";',
    'var pad = @"c:\\"; Thread.Sleep(500);',
    '[Fact(Skip = "zie #12")]',
  ]), [6]);
  assert.deepEqual(alle('test_a.py', [
    "invoer = 'time.sleep(5)'",
    'blok = """',
    '@unittest.skip("stuk")',
    '"""',
    "# it's time.sleep(5)",
    'time.sleep(5)',
    '@unittest.skip("zie #12")',
  ]), [6]);
});

const wachttijden = (pad, regels) => zoekOvertredingen(pad, regels.join('\n')).vasteWachttijd;

test('wachten via een timer telt als vaste wachttijd boven 0,05 seconde', () => {
  assert.deepEqual(wachttijden('a.test.ts', [
    'await new Promise((klaar) => setTimeout(klaar, 51));',
    'await new Promise<void>(klaar => { setTimeout(() => klaar(), 1_500); });',
    'await new Promise((klaar) => setTimeout(klaar, 50));',
    'setTimeout(() => stop(), 5000);',
    'await new Promise((klaar) => setTimeout(klaar, duur));',
    'await Promise.race([klus, new Promise((klaar) => setTimeout(klaar, 5000))]);',
  ]), [1, 2]);
  assert.deepEqual(wachttijden('A.cs', [
    'await Task.Delay(500);',
    'await Task.Delay(TimeSpan.FromSeconds(0.5));',
    'await Task.Delay(50);',
    'await Task.Delay(TimeSpan.FromMilliseconds(50));',
  ]), [1, 2]);
});

test('setTimeout uit timers/promises wordt onder elke naam herkend', () => {
  for (const [invoer, aanroep] of [
    ["import { setTimeout } from 'node:timers/promises';", 'setTimeout'],
    ["import { setInterval, setTimeout as wacht } from 'timers/promises';", 'wacht'],
    ["import * as timers from 'node:timers/promises';", 'timers.setTimeout'],
    ["const { setTimeout: wacht } = require('timers/promises');", 'wacht'],
  ]) assert.deepEqual(wachttijden('a.test.mjs', ["import a from './a.mjs';", invoer, `await ${aanroep}(200);`, `await ${aanroep}(20);`]), [3], invoer);
  assert.deepEqual(wachttijden('a.test.mjs', ['await wacht(200);']), []);
});

test('Task.Delay met een token of in een wedloop is geen vaste wachttijd', () => {
  assert.deepEqual(wachttijden('A.cs', [
    'await Task.Delay(500, token);',
    'await Task.Delay(TimeSpan.FromMinutes(5), token);',
    'await Task.WhenAny(klus, Task.Delay(TimeSpan.FromSeconds(20)));',
  ]), []);
});

test('een wachtstap in een peillus mag, in een lus die alleen telt niet', () => {
  assert.deepEqual(wachttijden('a.test.mjs', [
    'while (!klaar()) {',
    '  await new Promise((door) => setTimeout(door, 100));',
    '}',
    'for (let poging = 0; poging < 9 && !klaar(); poging += 1) await new Promise((door) => setTimeout(door, 100));',
    'for (let ronde = 0; ronde < 9; ronde += 1) await new Promise((door) => setTimeout(door, 100));',
    "test('wacht while bezig', async () => {",
    '  await new Promise((door) => setTimeout(door, 100));',
    '});',
  ]), [5, 7]);
  assert.deepEqual(wachttijden('A.cs', [
    'for (var poging = 0; poging < 9 && !Klaar(); poging++)',
    '{',
    '    await Task.Delay(100);',
    '}',
    'while (true)',
    '{',
    '    try { return Open(); }',
    '    catch (IOException)',
    '    {',
    '        await Task.Delay(100);',
    '    }',
    '}',
    'foreach (var rij in rijen)',
    '{',
    '    await Task.Delay(100);',
    '}',
    'for (var ronde = 0; ronde < 9; ronde++)',
    '{',
    '    await Task.Delay(100);',
    '}',
  ]), [15, 19]);
});

test('een toets op verstreken tijd wordt herkend, ook via een variabele', () => {
  const regels = (pad, tekst) => zoekOvertredingen(pad, tekst).tijdmeting;
  assert.deepEqual(regels('a.test.mjs', 'const begin = performance.now();\nconst duur = performance.now() - begin;\nconsole.log(duur);\nassert.ok(duur < 200);\n'), [4]);
  assert.deepEqual(regels('a.test.mjs', 'const begin = Date.now();\nexpect(\n  Date.now() - begin,\n).toBeLessThan(50);\nreturn { ms: Date.now() - begin };\nconst snel = antwoord.ms < 9;\n'), [2, 6]);
  assert.deepEqual(regels('A.cs', 'var klok = Stopwatch.StartNew();\nklok.Elapsed.Should().BeLessThan(grens);\nvar ms = klok.ElapsedMilliseconds;\nAssert.True(ms < 5);\n'), [2, 4]);
  assert.deepEqual(regels('test_a.py', 'begin = time.monotonic()\nself.assertLess(time.monotonic() - begin, 1.5)\n'), [2]);
});

test('een vangnet, een tijdstip als gegeven en een nepklok zijn geen tijdmeting', () => {
  const regels = (pad, tekst) => zoekOvertredingen(pad, tekst).tijdmeting;
  assert.deepEqual(regels('a.test.mjs', 'const einde = Date.now() + 5000;\nwhile (!klaar && Date.now() < einde) await stap();\nif (Date.now() > einde) throw new Error("te laat");\nconst nu = Date.now();\nassert.equal(stuur({ op: Math.floor(Date.now() / 1000) - 301 }).status, 401);\nexpect(rij.op).toBe(nu);\n'), []);
  assert.deepEqual(regels('test_a.py', 'def wacht():\n    einde = time.monotonic() + 5\n    while not klaar():\n        self.assertLess(time.monotonic(), einde)\n        stap()\n'), []);
  assert.deepEqual(regels('A.cs', 'var nu = DateTimeOffset.UtcNow;\nvar rij = new Rij(nu.AddDays(-3));\nrij.Op.Should().BeBefore(nu);\n'), []);
});

const gelezen = (pad, regels) => zoekOvertredingen(pad, regels.join('\n')).broncode;

test('een test die broncode als tekst leest, wordt per leesfunctie gemeld', () => {
  assert.deepEqual(gelezen('a.test.mjs', [
    "const stijl = readFileSync('src/knop.css', 'utf8');",
    "const bron = await readFile(new URL('../src/knop.tsx', import.meta.url), 'utf8');",
    "const image = fs.readFileSync(join(map, 'Dockerfile'), 'utf8');",
    "const feiten = JSON.parse(readFileSync('src/feiten.json', 'utf8'));",
    "const lijst = readFileSync('src/lijst.txt', 'utf8');",
  ]), [1, 2, 3]);
  assert.deepEqual(gelezen('A.cs', [
    'var ci = File.ReadAllText(Path.Combine(RepoRoot(), ".github", "workflows", "ci.yml")).Replace("a", "b");',
    'var regels = File.ReadAllLines("src/Prijs.cs");',
    'foreach (var regel in File.ReadLines("deploy/Caddyfile")) { }',
    'var tekst = await File.ReadAllTextAsync("docs/uitleg.md");',
  ]), [1, 2, 3]);
  assert.deepEqual(gelezen('test_a.py', [
    "script = Path('deploy/start.sh').read_text()",
    "script = (ROOT / 'deploy' / 'stop.sh').read_text(encoding='utf-8')",
    "with open(os.path.join(ROOT, 'app.py'), encoding='utf-8') as bestand:",
    "with open('data/app.json') as bestand:",
  ]), [1, 2, 3]);
});

test('het pad mag via constanten lopen, maar een onbekend pad geeft geen melding', () => {
  assert.deepEqual(gelezen('a.test.mjs', [
    'const HIER = dirname(fileURLToPath(import.meta.url));',
    "const SCRIPT = join(HIER, 'start.sh');",
    "const tekst = readFileSync(SCRIPT, 'utf8');",
    "const lees = (pad) => readFileSync(join(HIER, pad), 'utf8');",
    "for (const naam of ['a.ts']) readFileSync(naam, 'utf8');",
    "readFileSync(kies('a.ts'), 'utf8');",
    "readFileSync(onbekend, 'utf8');",
  ]), [3]);
  assert.deepEqual(gelezen('A.cs', [
    'private const string Werkstroom = ".github/workflows/ci.yml";',
    'string Lees() => File.ReadAllText(Werkstroom);',
    'string Lees(string pad) => File.ReadAllText(pad);',
  ]), [2]);
  assert.deepEqual(gelezen('a.test.mjs', [
    "test('a', () => {",
    "  const pad = 'src/a.ts';",
    '});',
    "test('b', () => {",
    "  const pad = 'data/a.json';",
    "  readFileSync(pad, 'utf8');",
    '});',
  ]), []);
});

test('een bestand dat de test schreef, uit een tijdelijke map of uit een bouwmap mag gelezen worden', () => {
  assert.deepEqual(gelezen('a.test.mjs', [
    "const doel = 'werk/uit.mjs';",
    "writeFileSync(doel, 'x');",
    "readFileSync(doel, 'utf8');",
    "const map = mkdtempSync(join(tmpdir(), 'toets-'));",
    "readFileSync(join(map, 'uit.mjs'), 'utf8');",
    "const DIST = join(HIER, 'dist');",
    "readFileSync(join(DIST, 'index.html'), 'utf8');",
    "readFileSync('web/build/app.js', 'utf8');",
    "readFileSync('out/app.js', 'utf8');",
    "readFileSync('distributie/app.js', 'utf8');",
  ]), [10]);
  assert.deepEqual(gelezen('A.cs', [
    'File.WriteAllText(uitvoer, "x");',
    'File.ReadAllText(uitvoer + ".cs");',
    'var map = Directory.CreateTempSubdirectory();',
    'File.ReadAllText(Path.Combine(map.FullName, "uit.sh"));',
    'File.ReadAllText(Path.Combine("bin", "uit.sh"));',
  ]), []);
  assert.deepEqual(gelezen('test_a.py', [
    "with open(doel, 'w') as bestand:",
    "with open(doel + '.py') as bestand:",
    "(tmp_path / 'uit.py').read_text()",
    "with open('uit.py', 'w') as bestand:",
  ]), []);
});

test('broncode die de test daarna uitvoert, wordt niet gemeld', () => {
  assert.deepEqual(gelezen('a.test.mjs', [
    'const schrijf = (pad, ander) => writeFileSync(pad, ander);',
    "const script = readFileSync('src/site.js', 'utf8');",
    'runInNewContext(script, { document });',
    "const ander = readFileSync('src/ander.js', 'utf8');",
    'assert.ok(/x/.exec(ander));',
  ]), [4]);
});

test('controle meldt gelezen broncode, behalve in een statische laag, en laat bekend alleen dalen', () => {
  const inhoud = "readFileSync('src/a.css', 'utf8');\n";
  const uitslag = (statisch, bekend) => metRepo({
    configuratie: { lagen: [{ naam: 'web', soort: 'node', bestanden: ['web/**'], statisch }], bekend },
    bestanden: { 'web/a.test.mjs': inhoud, 'web/hulp.mjs': inhoud },
  }, ({ run }) => run(['controle']));
  const metAantal = (broncode) => ({ 'web/a.test.mjs': { broncode } });
  assert.match(uitslag(false, {}).uit, /^web\/a\.test\.mjs:1 leest broncode als tekst;[^\n]*$/);
  assert.equal(uitslag(true, {}).code, 0);
  assert.equal(uitslag(false, metAantal(1)).code, 0);
  assert.match(uitslag(false, metAantal(2)).uit, /verlaag broncode van 2 naar 1/);
  assert.match(uitslag(true, metAantal(1)).uit, /verlaag broncode van 1 naar 0/);
  assert.match(uitslag('ja', {}).fout, /statisch moet true of false zijn/);
});

test('globs volgen mappen, accolades, letterlijke haken en uitzonderingen', () => {
  assert.ok(past('a.md', ['**/*.md']) && past('a/b/c.md', ['**/*.md']) && past('web/src/a.ts', ['web/**']));
  assert.ok(!past('src/Directory.Build.props', ['Directory.*.props']));
  assert.ok(past('web/[id]/x.ts', ['web/[id]/*.{ts,tsx}']) && !past('web/i/x.ts', ['web/[id]/*.ts']));
  assert.ok(!past('docs/keuzes/a.md', ['docs/**', '!docs/keuzes/**']) && past('docs/a.md', ['docs/**', '!docs/keuzes/**']));
});

test('typen in tekst en commentaar tellen niet, geneste typen wel', () => {
  const { namen, buitenste } = leesTypes('namespace A;\n// class Weg\npublic record struct Prijs<T>(int X) where T : class;\nclass Doos { enum Kleur { Rood } string s = "class Nep {"; }\n');
  assert.deepEqual([...namen], ['Prijs', 'Doos', 'Kleur']);
  assert.deepEqual(buitenste.map((type) => type.naam), ['Prijs', 'Doos']);
});

test('het filter pakt geen klasse met hetzelfde begin of einde', () => {
  const treft = (naam) => klasseFilter('Prijs', true).split('|').some((deel) => naam.includes(deel.split('~')[1]));
  assert.deepEqual(['A.Prijs.Een', 'A.Prijs+Binnen.Een', 'A.PrijsTests.Een', 'A.NieuwePrijs.Een'].map(treft), [true, true, false, false]);
});

test('opdrachten, tellingen en fouten worden goed gelezen', () => {
  assert.deepEqual(splitsOpdracht('npm run "een map" -- --config=\'a b\''), ['npm', 'run', 'een map', '--', '--config=a b']);
  assert.deepEqual(telTests('vitest', ' Test Files  1 passed (1)\n      Tests  1 failed | 3 passed | 2 skipped (6)\n'), { gedraaid: 4, overgeslagen: 2 });
  assert.deepEqual(telTests('playwright', '  1 flaky\n  2 skipped\n  3 passed (4s)\n'), { gedraaid: 4, overgeslagen: 2 });
  assert.deepEqual(telTests(undefined, 'Ran 5 tests in 0.1s\n\nOK (skipped=2)\n'), { gedraaid: 3, overgeslagen: 2 });
  assert.equal(telTests(undefined, 'klaar\n'), undefined);
  assert.equal(foutregels(Array.from({ length: 90 }, (_, plek) => `Failed test ${plek}`).join('\n')).length, 38);
});

test('een besluit dat verdwijnt of herschreven wordt kleurt rood, een andere status, regelafbreking of verwijzing niet', () => {
  const besluiten = [
    '---', 'status: open', 'eigenaar: beheer', '---', '# Keuzes', '', 'Status: vastgesteld', 'Alles draait op Next.js.', '',
    '- Releases heten naar hun versie, zie `src/Oud.cs:12` en `src/Modules/Oud`.',
    '- Status van een offerte zet alleen een mens.', '- Geen mail.', '- Geen mail. Ook niet bij testen.', '',
    '> Een citaat over', '> twee regels.', 'De grens ligt tussen server/client.', '', '## Status', 'Voorstel', '',
    '## Besluit', 'Wij slaan elk bestand op in de eigen database,', 'want dat vervangen we later.', '',
    '| Nr | Titel | Status |', '| --- | --- | --- |', '| 0001 | Razor | Vastgesteld |', '| 0001 | Razor | Vervangen |', '',
    '| Vraag | Antwoord | Reden |', '|---|---|---|', '| Kleur | Blauw | Eigen huisstijl |', '',
  ].join('\n');
  const uitslag = (nieuw) => metRepo({
    configuratie: { basis: 'main', lagen: [{ naam: 'unit', soort: 'node', bestanden: ['*.test.mjs'] }] },
    bestanden: { 'docs/plans/keuzes-decisions.md': besluiten },
  }, ({ run, wijzig, verwijder }) => {
    if (nieuw === undefined) verwijder('docs/plans/keuzes-decisions.md');
    else wijzig({ 'docs/plans/keuzes-decisions.md': nieuw });
    return run(['controle']);
  });
  const goed = besluiten.replace('src/Oud.cs:12', 'src/Nieuw.cs').replace('src/Modules/Oud', 'src/Modules/Nieuw/Map')
    .replace('status: open', 'status: klaar').replace('Voorstel', 'Aanvaard').replace('over\n> twee', '\n> over twee')
    .replace('| Vraag | Antwoord |', '| Vraag | Datum | Antwoord |').replace('| Kleur | Blauw |', '| Kleur | Mei | Blauw |').replace('Status: vastgesteld', 'Status: vervangen door 0002')
    .replace('| Vastgesteld |', '| Vervangen door 0002 |').replace('database,\nwant', 'database, want') + '\nEen nieuwe alinea.\n';
  assert.equal(uitslag(goed).code, 0, uitslag(goed).uit);
  const fouten = {
    'bestand weg': undefined,
    'punt herschreven': besluiten.replace('hun versie', 'hun onderwerp'),
    'alinea herschreven': besluiten.replace('eigen database', 'cloud'),
    'tweede regel van een alinea weg': besluiten.replace('want dat vervangen we later.\n', ''),
    'rij weg': besluiten.replace('| 0001 | Razor | Vastgesteld |\n', ''),
    'derde kolom herschreven': besluiten.replace('Eigen huisstijl', 'HERSCHREVEN'),
    'regel onder de status herschreven': besluiten.replace('Next.js', 'Nuxt.js'),
    'punt dat met status begint weg': besluiten.replace('- Status van een offerte zet alleen een mens.\n', ''),
    'punt weg dat in een ander punt staat': besluiten.replace('- Geen mail.\n', ''),
    'begrip met een schuine streep herschreven': besluiten.replace('server/client', 'server/database'),
    'kop weg': besluiten.replace('## Besluit\n', ''),
    'statusregel weg': besluiten.replace('Status: vastgesteld\n', ''),
    'status leeggemaakt': besluiten.replace('| Vastgesteld |', '|  |'),
  };
  for (const [soort, tekst] of Object.entries(fouten)) {
    const { code, uit } = uitslag(tekst);
    assert.equal(code, 1, `${soort}: ${uit}`);
    assert.match(uit, /docs\/plans\/keuzes-decisions\.md:\d+ besluit/, soort);
  }
});

const GEVALLEN_MET_COMMENTAAR = [
  ['a.mjs', 'const a = 1; // uitleg\n/* blok */\n', [1, 2]],
  ['a.tsx', 'const a = <p>{/* uitleg */}zie https://example.com</p>;\n', [1]],
  ['a.cs', 'var a = "// geen";\n/// <summary>uitleg</summary>\n', [2]],
  ['a.py', 'a = "# geen"\n# uitleg\n', [2]],
  ['a.css', 'a { background: url(//host/x.png); }\n/* uitleg */\n', [2]],
  ['a.sql', "select '--geen';\n-- uitleg\n", [2]],
  ['a.sh', '#!/bin/sh\necho "# geen" ${#a}\ncat <<EOF\n# geen\nEOF\necho # uitleg\n', [6]],
  ['b.sh', 'echo "$(echo "a # geen")" # echt\necho "$(tel "$(lees "b # geen")")"\n# echt\n', [1, 3]],
  ['c.sh', '# shellcheck is hier niet nodig\n# shellcheck disable=SC2034\na=1\n', [1]],
  ['c.yml', 'a: 1 # zizmor vindt dit goed\nb: 2 # zizmor: ignore[dangerous-triggers]\n', [1]],
  ['b.cs', '/** uitleg */\n/**\n * Openbare API.\n */\npublic class A;\n', [1]],
  ['a.ps1', '$a = "# geen"\n<# uitleg #>\n', [2]],
  ['a.yml', 'a: "# geen" # uitleg\nrun: |\n  # uitleg\n  echo "# geen"\nb: |\n  # tekst, geen commentaar\n', [1, 3]],
  ['a.html', '<p></p>\n<!-- uitleg -->\n<script>\n// uitleg\n</script>\n', [2, 4]],
  ['b.ts', 'const q = x! / 100; // echt\n', [1]],
  ['b.tsx', "<p>Don't</p> {/* echt */} <p>can't</p>\n", [1]],
  ['b.yml', '- name: |\n    x\n  with: y # echt\n', [3]],
  ['a.toml', 'a = "#" # echt\n', [1]],
  ['b.sql', '/**\n * uitleg\n */\nselect 1;\n', [1]],
  ['.env.example', '# uitleg\nA=1 # waarde\n', [1]],
  ['Dockerfile', '# syntax=docker/dockerfile:1\n# uitleg\nFROM node\n', [2]],
];

test('commentaar wordt in elke taal gevonden, maar niet in tekst', () => {
  for (const [pad, tekst, regels] of GEVALLEN_MET_COMMENTAAR) assert.deepEqual(zoekCommentaar(pad, tekst), regels, pad);
});

test('toegestaan commentaar en gegenereerde bestanden geven geen melding', () => {
  const toegestaan = '// eslint-disable-next-line no-empty\n// SPDX-License-Identifier: MIT\n// grens van de dienst: https://example.com/limits\n/**\n * Openbare API.\n */\n';
  assert.deepEqual(zoekCommentaar('a.ts', toegestaan), []);
  assert.deepEqual(zoekCommentaar('a.yml', '  - uses: actions/checkout@abc # v4.2.2\n'), []);
  assert.deepEqual(zoekCommentaar('Dockerfile', '# trivy:ignore:DS002\n# hadolint ignore=DL3008\nFROM node\n'), []);
  assert.deepEqual(zoekCommentaar('a.py', 'a = 1  # gitleaks:allow\n'), []);
  assert.deepEqual(zoekCommentaar('a.cs', '// <auto-generated />\n// meer\n'), []);
  assert.deepEqual(zoekCommentaar('a.yml', `uses: a/b@${'0'.repeat(40)} # main\n`), []);
  assert.deepEqual(zoekCommentaar('a.html', '<script>\nconst a = `<!-- tekst -->`;\n</script>\n'), []);
});

test('een wijziging met nieuw commentaar faalt, en een bekend aantal mag alleen dalen', () => {
  metRepo(NODE, ({ run, wijzig }) => {
    wijzig({ 'web/src/los.mjs': '// uitleg\nexport const los = 2;\n' });
    const geraakt = run(['plan']);
    assert.equal(geraakt.code, 1, geraakt.fout);
    assert.match(geraakt.uit, /web\/src\/los\.mjs:1 commentaar/);
  });
  const metBekend = (aantal) => metRepo({ ...NODE, configuratie: { ...NODE.configuratie, bekend: { 'web/src/los.mjs': { commentaar: aantal } } }, bestanden: { ...NODE.bestanden, 'web/src/los.mjs': '// uitleg\nexport const los = 1;\n' } }, ({ run }) => run(['controle']));
  assert.equal(metBekend(1).code, 0);
  assert.match(metBekend(2).uit, /verlaag commentaar van 2 naar 1/);
  assert.match(metBekend(0).uit, /web\/src\/los\.mjs:1 commentaar/);
});

test('de gedeelde scripts hebben zelf geen commentaar', () => {
  const repo = openRepo(dirname(SCRIPT));
  assert.deepEqual(controleerCommentaar(repo, {}, ''), []);
});
