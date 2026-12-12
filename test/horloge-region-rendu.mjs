// Recette locale, avec le module Playwright disponible hors du dépôt.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Région de l’Horloge', { playwright: true });

const { expect, webkit } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'iportail-horloge-region-'));
const d = JSON.parse(await readFile(new URL('../data/disposition.defaut.json', import.meta.url)));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.region = { fuseau: 'Asia/Tokyo' };
d.widgets = {
  regionale: { type: 'horloge', label: 'Horloge régionale', config: { variante: 'numerique' } },
  explicite: { type: 'horloge', label: 'Horloge historique UTC', config: { style: 'numerique', fuseau: 'UTC' } },
  cadran: { type: 'horloge', label: 'Cadran régional', config: { style: 'analogique' } },
  monde: { type: 'horloge', label: 'Horloge mondiale', config: { variante: 'mondiale', fuseaux: ['Europe/Paris', 'Asia/Tokyo', 'America/New_York'] } },
};
d.pages = [{ id: 'essai', elements: Object.keys(d.widgets).map((id, index) =>
  ({ type: 'widget', id, col: index < 3 ? index * 2 : 0, lig: index < 3 ? 0 : 2, w: index < 3 ? 2 : 4, h: 2 })) }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {} });
let navigateur;
try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await webkit.launch();
  for (const [width, height] of [[390, 844], [820, 1180], [1280, 900]]) {
    for (const colorScheme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme,
        reducedMotion: 'reduce', hasTouch: width < 1000, isMobile: width < 600 });
      try {
        const page = await contexte.newPage();
        page.setDefaultTimeout(7000);
        const erreurs = [];
        page.on('pageerror', (erreur) => erreurs.push(erreur.message));
        await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
        await page.clock.setFixedTime(new Date('2026-11-30T15:05:00Z'));
        await page.goto(origine, { waitUntil: 'networkidle' });
        const widget = (id) => page.locator(`.carte[data-id="${id}"]`);
        await expect(widget('regionale').locator('.chiffre.h')).toHaveText('00');
        await expect(widget('regionale')).toHaveAttribute('aria-label', /mardi 1 décembre 2026/);
        await expect(widget('explicite').locator('.chiffre.h')).toHaveText('15');
        await expect(widget('cadran').locator('.cad-aig-h')).toHaveAttribute('transform', /^rotate\(2\.5\)$/);
        await expect(widget('monde').locator('time')).toHaveText(['16:05', '00:05', '10:05']);
        assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');
        for (const id of Object.keys(d.widgets)) {
          const r = await widget(id).boundingBox();
          assert.ok(r && r.width > 0 && r.height > 0 && r.x >= -1 && r.x + r.width <= width + 1, id);
        }

        const ouvrir = async (element) => width < 1000 ? element.tap() : element.click();
        await ouvrir(page.locator('#cadenas'));
        await ouvrir(page.getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }));
        await widget('regionale').press('Enter');
        const panneau = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Modifier le widget', exact: true }) });
        const bouton = panneau.getByRole('button', { name: /^Fuseau horaire/ });
        await expect(bouton).toHaveAccessibleName(/Fuseau du portail/);
        await ouvrir(bouton);
        const liste = page.getByRole('dialog', { name: 'Fuseau horaire' });
        await liste.getByRole('searchbox').fill('New York');
        await ouvrir(liste.getByRole('button', { name: /America\/New_York/ }));
        await expect(liste).toHaveCount(0);
        await expect(bouton).toBeFocused();
        await ouvrir(panneau.getByRole('button', { name: 'Appliquer' }));
        await expect(widget('regionale').locator('.chiffre.h')).toHaveText('10');

        // Le visiteur ne reçoit pas les coordonnées, mais son thème solaire doit suivre Toronto.
        const previsions = { fuseau: 'America/Toronto', jours: [{ date: '2026-11-30' }],
          details: { lever: '07:30', coucher: '16:44' } };
        await page.route(origine + '/api/meteo', (route) => route.fulfill({ json: previsions }));
        const appliquerSoleil = () => page.evaluate(async () => {
          const { appliquerApparence } = await import('/app/affichage.js');
          appliquerApparence('automatique', { mode: 'soleil' });
        });
        await page.clock.setFixedTime(new Date('2026-11-30T21:43:00Z'));
        await Promise.all([page.waitForResponse(origine + '/api/meteo'), appliquerSoleil()]);
        await expect(page.locator('body')).not.toHaveClass(/\bsombre\b/);
        await page.clock.setFixedTime(new Date('2026-11-30T23:01:00Z'));
        // À cette heure, les horaires du 30 sont encore valides à Toronto.
        await appliquerSoleil();
        await expect(page.locator('body')).toHaveClass(/\bsombre\b/);
        // Annuler le brouillon pour garder la même fixture au format suivant.
        assert.deepEqual(erreurs, []);
        console.log(`WebKit ${width}×${height} ${colorScheme} OK`);
      } finally {
        await contexte.close();
      }
    }
  }
} finally {
  await navigateur?.close();
  await new Promise((resolve) => app.admin.close(resolve));
  await rm(dossier, { recursive: true, force: true });
}
