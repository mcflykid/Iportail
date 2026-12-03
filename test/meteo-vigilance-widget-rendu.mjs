// Recette navigateur : vigilance uniquement simulée, aucune requête Météo-France.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Vigilance Météo', { playwright: true });

const { chromium, expect } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'iportail-meteo-widget-'));
const brut = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const alerte = { code: 1, niveau: 'jaune', phenomene: 'Vent' };
const mesures = { ville: 'Paris', temperature: 18, code: 2, jour: true, min: 12, max: 21,
  heures: [18, 19, 20, 21].map((temperature, i) => ({ h: i + 14, code: 2, temperature })),
  jours: Array.from({ length: 5 }, (_, i) => ({ date: new Date(Date.now() + i * 86400000).toISOString().slice(0, 10),
    code: 2, min: 12 + i, max: 21 + i })), vigilance: [alerte], vigilanceLieu: 'Paris' };
brut.widgets = Object.fromEntries([
  ['meteo-petit', { variante: 'actuelle' }],
  ['meteo-moyen', { variante: 'heures' }],
  ['meteo-grand', { variante: 'jours' }],
].map(([id, config]) => [id, { type: 'meteo', label: 'Météo · Paris', config: { ville: 'Paris', lat: 48.8566, lon: 2.3522, ...config } }]));
brut.pages = [{ id: 'accueil', elements: [
  { type: 'widget', id: 'meteo-petit', col: 0, lig: 0, w: 2, h: 2 },
  { type: 'widget', id: 'meteo-moyen', col: 2, lig: 0, w: 4, h: 2 },
  { type: 'widget', id: 'meteo-grand', col: 6, lig: 0, w: 4, h: 4 },
] }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(brut));
let application, navigateur;
try {
  application = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' } });
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = `http://127.0.0.1:${application.admin.address().port}`;
  navigateur = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined, args: ['--no-sandbox'] });
  const page = await navigateur.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  const erreurs = [];
  page.on('pageerror', (erreur) => erreurs.push(erreur.message));
  await page.route('**/api/meteo', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mesures) }));
  await page.goto(origine);
  for (const id of ['meteo-petit', 'meteo-moyen', 'meteo-grand']) {
    const tuile = page.locator(`[data-id="${id}"]`);
    await expect(tuile).toBeVisible();
    await expect(tuile.locator('.m-vigilance')).toHaveCount(0);
    await expect(tuile).not.toHaveClass(/avec-vigilance/);
    await expect(tuile.locator('.m-temp')).toHaveText('18°');
  }
  await page.locator('[data-id="meteo-petit"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.meteo-detail .meteo-vigilance')).toContainText('Vent');
  assert.deepEqual(erreurs, []);
  console.log('Météo widget : formats petit/moyen/grand sans bandeau ; détail conserve l’alerte ; console propre.');
} finally {
  await navigateur?.close();
  application?.admin.close();
  application?.fermer?.();
  await rm(dossier, { recursive: true, force: true });
}
