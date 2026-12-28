import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'cloud-voorbereiden.sh');
const HULPMIDDELEN = ['bash', 'cat', 'chmod', 'dirname', 'find', 'grep', 'head', 'mkdir', 'mktemp', 'mv', 'rm', 'sed', 'sort', 'tail'];
const CSPROJ = (framework) => `<Project>\n  <PropertyGroup>\n    <TargetFramework>${framework}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`;
const INSTALLATIE = `echo "installatie $*" >> "$AANROEPEN"
[ -z "\${INSTALLATIE_FAALT:-}" ] || { echo "geen netwerk"; exit 1; }
versie=$2
while [ $# -gt 1 ]; do [ "$1" = --install-dir ] && map=$2; shift; done
mkdir -p "$map" && printf '#!/bin/sh\\ncat "%s/sdks"\\n' "$map" > "$map/dotnet" && chmod +x "$map/dotnet"
case "$versie" in *.*.*) echo "$versie [x]";; *) echo "$versie.100 [x]";; esac >> "$map/sdks"
`;

function zoekOpPad(naam) {
  return process.env.PATH.split(delimiter).map((map) => join(map, naam)).find(existsSync);
}

function metProject(bestanden, doe) {
  const map = realpathSync(mkdtempSync(join(tmpdir(), 'cloud-voorbereiden-')));
  const project = join(map, 'project');
  const bin = join(map, 'bin');
  const aanroepen = join(map, 'aanroepen');
  const sessie = join(map, 'sessie');
  try {
    for (const [pad, tekst] of Object.entries(bestanden)) {
      mkdirSync(dirname(join(project, pad)), { recursive: true });
      writeFileSync(join(project, pad), tekst);
    }
    mkdirSync(project, { recursive: true });
    mkdirSync(bin);
    for (const naam of HULPMIDDELEN) symlinkSync(zoekOpPad(naam), join(bin, naam));
    const namaak = (naam, script) => {
      writeFileSync(join(bin, naam), `#!/bin/sh\n${script}\n`);
      chmodSync(join(bin, naam), 0o755);
    };
    writeFileSync(join(map, 'installatie.sh'), INSTALLATIE);
    namaak('dotnet', '[ -z "${SDKS:-}" ] || echo "$SDKS"');
    namaak('npm', 'echo "npm $* in $PWD" >> "$AANROEPEN"\ncase "$PWD" in */kapot) echo "lock klopt niet"; exit 1;; esac');
    namaak('curl', `echo "curl $*" >> "$AANROEPEN"\nwhile [ $# -gt 1 ]; do [ "$1" = -o ] && doel=$2; shift; done\ncat "${join(map, 'installatie.sh')}" > "$doel"`);
    const draai = (omgeving = {}) => {
      rmSync(aanroepen, { force: true });
      const uitkomst = spawnSync(join(bin, 'bash'), [SCRIPT], { encoding: 'utf8', env: { PATH: bin, HOME: join(map, 'thuis'), TMPDIR: map, AANROEPEN: aanroepen, CLAUDE_PROJECT_DIR: project, CLAUDE_ENV_FILE: sessie, CLAUDE_CODE_REMOTE: 'true', ...omgeving } });
      const regels = existsSync(aanroepen) ? readFileSync(aanroepen, 'utf8').trim().split('\n') : [];
      return {
        code: uitkomst.status,
        uit: uitkomst.stdout.trim(),
        downloads: regels.filter((regel) => regel.startsWith('curl ')),
        installaties: regels.filter((regel) => regel.startsWith('installatie ')).map((regel) => regel.replace(/ --install-dir .*/, '')),
        npm: regels.filter((regel) => regel.startsWith('npm ')).map((regel) => regel.replace(project, '.')).sort(),
        docker: regels.filter((regel) => regel.startsWith('service ')),
      };
    };
    namaak('sleep', ':');
    return doe({ map, project, draai, namaak, sessie: () => (existsSync(sessie) ? readFileSync(sessie, 'utf8') : '') });
  } finally {
    rmSync(map, { recursive: true, force: true });
  }
}

const PROJECT = {
  'global.json': '{\n  "sdk": {\n    "version": "10.0.100"\n  }\n}\n',
  'src/App.csproj': CSPROJ('net8.0'),
  'package-lock.json': '{}\n',
  'web/package-lock.json': '{}\n',
  'web/node_modules/pakket/package-lock.json': '{}\n',
};

test('buiten de cloud doet het niets', () => metProject(PROJECT, ({ draai, sessie }) => {
  for (const waarde of ['', 'false']) {
    assert.deepEqual(draai({ CLAUDE_CODE_REMOTE: waarde }), { code: 0, uit: '', downloads: [], installaties: [], npm: [], docker: [] });
  }
  assert.equal(sessie(), '');
}));

test('installeert de SDK uit global.json, zet dotnet in de sessie en draait npm ci buiten node_modules', () => metProject(PROJECT, ({ map, draai, sessie }) => {
  const uitkomst = draai();
  assert.equal(uitkomst.code, 0);
  assert.equal(uitkomst.uit, '');
  assert.equal(uitkomst.downloads.length, 1);
  assert.match(uitkomst.downloads[0], / https:\/\/dot\.net\/v1\/dotnet-install\.sh /);
  assert.deepEqual(uitkomst.installaties, ['installatie --version 10.0.100']);
  assert.deepEqual(uitkomst.npm, ['npm ci in .', 'npm ci in ./web']);
  assert.deepEqual(draai().installaties, []);
  const dotnet = spawnSync(join(map, 'bin', 'bash'), ['-c', `. "${join(map, 'sessie')}" && command -v dotnet && echo "$DOTNET_ROOT"`], { encoding: 'utf8', env: { PATH: join(map, 'bin'), HOME: join(map, 'thuis') } });
  assert.equal(dotnet.stdout, `${join(map, 'thuis', '.dotnet', 'dotnet')}\n${join(map, 'thuis', '.dotnet')}\n`);
  assert.equal(sessie().trim().split('\n').length, 2);
}));

test('zonder global.json volgt de SDK uit elk TargetFramework', () => {
  const project = { 'a/A.csproj': CSPROJ('net9.0'), 'b/B.csproj': CSPROJ('net8.0-windows'), 'c/C.csproj': CSPROJ('netstandard2.0'), 'Directory.Build.props': CSPROJ('net9.0') };
  metProject(project, ({ draai }) => {
    const uitkomst = draai();
    assert.deepEqual(uitkomst.installaties, ['installatie --channel 8.0', 'installatie --channel 9.0']);
    assert.equal(uitkomst.downloads.length, 1);
  });
});

test('een SDK die er al is, wordt niet opnieuw opgehaald', () => {
  metProject(PROJECT, ({ draai }) => assert.deepEqual(draai({ SDKS: '10.0.100 [/sdk]' }).downloads, []));
  metProject({ 'A.csproj': CSPROJ('net8.0') }, ({ draai }) => assert.deepEqual(draai({ SDKS: '8.0.404 [/sdk]' }).downloads, []));
});

test('ontbreekt er één SDK, dan komen alle gevraagde SDKs in ~/.dotnet', () => metProject({ 'a/A.csproj': CSPROJ('net8.0'), 'b/B.csproj': CSPROJ('net9.0') }, ({ draai }) => {
  assert.deepEqual(draai({ SDKS: '8.0.404 [/sdk]' }).installaties, ['installatie --channel 8.0', 'installatie --channel 9.0']);
  assert.deepEqual(draai({ SDKS: '8.0.404 [/sdk]' }).installaties, []);
}));

test('npm ci draait alleen als node_modules ontbreekt of ouder is dan package-lock.json', () => {
  const project = { 'package-lock.json': '{}\n', 'node_modules/.package-lock.json': '{}\n', 'vers/package-lock.json': '{}\n' };
  metProject(project, ({ project: map, draai }) => {
    const zetTijd = (pad, seconden) => utimesSync(join(map, pad), seconden, seconden);
    zetTijd('package-lock.json', 1000);
    zetTijd('node_modules/.package-lock.json', 1000);
    assert.deepEqual(draai().npm, ['npm ci in ./vers']);
    zetTijd('package-lock.json', 2000);
    assert.deepEqual(draai().npm, ['npm ci in .', 'npm ci in ./vers']);
  });
});

test('een mislukte stap wordt gemeld en de andere stappen gaan door', () => metProject({ ...PROJECT, 'kapot/package-lock.json': '{}\n' }, ({ draai }) => {
  const uitkomst = draai({ INSTALLATIE_FAALT: '1' });
  assert.equal(uitkomst.code, 0);
  assert.match(uitkomst.uit, /^cloud-voorbereiden: mislukt: \.NET SDK 10\.0\.100 installeren\ngeen netwerk\ncloud-voorbereiden: mislukt: npm ci in \.\/kapot\nlock klopt niet$/);
  assert.deepEqual(uitkomst.npm, ['npm ci in .', 'npm ci in ./kapot', 'npm ci in ./web']);
}));

test('Docker start alleen als hij er is en niet draait, en meldt een daemon die niet opkomt', () => metProject({}, ({ map, draai, namaak }) => {
  const gestart = join(map, 'gestart');
  namaak('service', `echo "service $*" >> "$AANROEPEN"\n[ -n "\${BLIJFT_UIT:-}" ] || echo > "${gestart}"\nexit "\${SERVICE_CODE:-0}"`);
  assert.deepEqual(draai().docker, []);
  namaak('docker', `[ -n "\${DRAAIT:-}" ] || [ -f "${gestart}" ]`);
  assert.deepEqual(draai({ DRAAIT: '1' }).docker, []);
  const gelukt = draai();
  assert.deepEqual([gelukt.uit, gelukt.docker], ['', ['service docker start']]);
  rmSync(gestart);
  assert.equal(draai({ BLIJFT_UIT: '1' }).uit, 'cloud-voorbereiden: mislukt: Docker starten\nde daemon komt niet op');
  assert.equal(draai({ BLIJFT_UIT: '1', SERVICE_CODE: '1' }).uit, 'cloud-voorbereiden: mislukt: Docker starten');
}));
