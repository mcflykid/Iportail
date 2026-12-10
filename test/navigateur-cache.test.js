import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

test('la détection exigée utilise les caches simulés de macOS et Linux, puis les chemins explicites', async t => {
  const maison = await mkdtemp(join(tmpdir(), 'cache-navigateur-'));
  t.after(() => rm(maison, { recursive: true, force: true }));
  // Isoler aussi la résolution des paquets locaux pour ne jamais charger le Playwright du poste.
  for (const nom of ['outils/navigateur.mjs', 'outils/banc/chromium.mjs', 'outils/banc/police-recette.mjs',
    'outils/banc/diagnostic-navigateur.mjs', 'server/journal-technique.js']) {
    const chemin = join(maison, nom);
    await mkdir(dirname(chemin), { recursive: true });
    await copyFile(new URL('../' + nom, import.meta.url), chemin);
  }
  async function installer(nom, contenu = '') {
    const chemin = join(maison, nom);
    await mkdir(dirname(chemin), { recursive: true });
    await writeFile(chemin, contenu, { mode: 0o700 });
    return chemin;
  }
  const moduleFictif = etiquette => `export const chromium = { etiquette: "${etiquette}", launch: options => options };`;
  const env = { ...process.env, HOME: maison, IPORTAIL_EXIGER_NAVIGATEUR: '1' };
  for (const nom of ['PLAYWRIGHT_MODULE', 'CHROMIUM_BIN', 'IPORTAIL_SANS_NAVIGATEUR']) delete env[nom];
  const sonde = await installer('sonde.mjs', `
    import assert from 'node:assert/strict';
    import { exigerNavigateur } from './outils/navigateur.mjs';
    const { chromium, playwright } = await exigerNavigateur('Cache simulé', { chromium: true, playwright: true });
    assert.equal(playwright.chromium.etiquette, process.argv[2]);
    const optionsFictives = playwright.chromium.launch;
    console.log(JSON.stringify([chromium, (await optionsFictives()).executablePath]));
  `);
  const sonder = (etiquette, variables = {}) => JSON.parse(execFileSync(process.execPath, [sonde, etiquette],
    { cwd: maison, env: { ...env, ...variables }, encoding: 'utf8', stdio: 'pipe' }));
  assert.throws(() => sonder('cache'), erreur => erreur.status === 1 && /Installer Playwright et Chromium/.test(erreur.stderr));
  await installer('.npm/_npx/fixture/node_modules/@playwright/test/index.mjs', moduleFictif('cache'));
  // Comme une vraie entrée npx créée pour Playwright : seule dépendance déclarée, propre au compte.
  await installer('.npm/_npx/fixture/package.json', JSON.stringify({ dependencies: { '@playwright/test': '1.0.0' } }));
  const explicite = await installer('explicite.mjs', moduleFictif('explicite'));
  for (const [cache, binaire] of [['.cache', 'chrome-linux64/chrome'],
    ['Library/Caches', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing']]) {
    const chemin = revision => join(cache, 'ms-playwright', 'chromium-' + revision, binaire);
    const ancien = await installer(chemin(999));
    const recent = await installer(chemin(1000));
    assert.deepEqual(sonder('cache'), [recent, recent]);
    assert.deepEqual(sonder('explicite', { PLAYWRIGHT_MODULE: explicite, CHROMIUM_BIN: ancien }), [ancien, ancien]);
    await rm(join(maison, cache), { recursive: true });
  }
});
