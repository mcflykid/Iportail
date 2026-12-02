// Recette locale avec une installation Playwright existante, hors du portail.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSondesServices } from '../server/prive/sources/supervision-services.js';
import { creerSuiviServices, PAS_SERVICES } from '../server/supervision/services.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Fiche de service', { playwright: true });

const { webkit, expect } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'fiche-service-'));
const images = await mkdtemp(join(tmpdir(), 'fiche-service-captures-'));
const env = { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '1', SUPERVISION_SERVICES: '["plex"]',
  PLEX_URL: 'https://plex.example' };
const utilisateur = 'recette-service', motDePasse = randomBytes(24).toString('hex');
const widget = 'carte-service-fixture';
const libelle = 'Lectures du cinéma fictif';
let navigateur, application, code;

try {
  const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  d.reglages.apparence = 'automatique';
  d.reglages.apparenceAuto = { mode: 'systeme' };
  d.reglages.accessibilite = { tailleTexte: 140 };
  // Les connexions entre configurations ne doivent pas chasser l’incident de l’aperçu des trois dernières alertes.
  d.reglages.alertesPortail = { sources: { securite: { autoriser: false } } };
  d.widgets[widget] = { type: 'lecture', label: libelle, config: {} };
  d.pages = [{ id: 'recette-service', prive: false, elements: [{ id: widget, type: 'widget', col: 0, lig: 0, w: 4, h: 2 }] }];
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
  let date = Math.floor(Date.now() / PAS_SERVICES) * PAS_SERVICES - 2 * PAS_SERVICES;
  let statut = 200;
  const appelerHttp = async (url, options) => new Response(null, {
    status: new URL(url).hostname === 'plex.example' && options?.method === 'HEAD' ? statut : 404,
  });
  const suivi = creerSuiviServices({ fichier: join(dossier, 'supervision.sqlite'), horloge: () => date,
    sondes: creerSondesServices({ env, appeler: appelerHttp }), lireSauvegardes: async () => ({}) });
  await suivi.relever();
  const succes = date;
  date += PAS_SERVICES;
  statut = 403;
  await suivi.relever();
  const debutIncident = date;
  date += PAS_SERVICES;
  await suivi.relever();
  application = creerApplication({ dossierDonnees: dossier, env, appelerHttp, horlogeSupervision: () => date,
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
  });
  assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  navigateur = await webkit.launch();
  for (const [width, height] of [[1440, 900], [900, 1180], [390, 844]]) for (const colorScheme of ['light', 'dark']) {
    const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: width < 600 });
    try {
      const page = await contexte.newPage();
      const verifierActualisation = width === 390 && colorScheme === 'dark';
      if (verifierActualisation) await page.clock.install();
      const erreurs = [];
      page.on('pageerror', (erreur) => erreurs.push(erreur.message));
      // Chaque contexte simule un nouvel appareil. Le journal est couvert par sa propre recette.
      await page.route(origine + '/admin/api/prive/securite/nouveautes', (r) => r.fulfill({ json: { lignes: [] } }));
      await page.goto(origine);
      const connexion = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })).status, { utilisateur, motDePasse });
      assert.equal(connexion, 200);
      await page.reload();
      await expect(page.locator('body')).toHaveClass(/session-ouverte/);
      const carte = page.locator('#pages [data-type="widget"][data-id="' + widget + '"]');
      await expect(carte).toBeVisible();
      const commande = page.getByRole('menuitem', { name: 'État du service' });
      if (width < 600) {
        const { x, y, width: largeur, height: hauteur } = await carte.boundingBox();
        const geste = { pointerType: 'touch', isPrimary: true, clientX: x + largeur / 2, clientY: y + hauteur / 2 };
        await carte.dispatchEvent('pointerdown', geste);
        await expect(commande).toBeVisible();
        await carte.dispatchEvent('pointerup', geste);
      } else { await carte.focus(); await page.keyboard.press('Shift+F10'); }
      await expect(commande).toBeInViewport();
      if (width < 600) await commande.tap();
      else { await commande.focus(); await page.keyboard.press('Enter'); }
      const fiche = page.getByRole('dialog', { name: 'État du service' });
      await expect(fiche.getByRole('heading', { name: 'État du service' })).toBeFocused();
      await expect(fiche.getByRole('heading', { name: 'Plex' })).toBeVisible();
      await expect(fiche.getByText('Refusé', { exact: true })).toBeVisible();
      await expect(fiche.getByText(libelle, { exact: true })).toBeVisible();
      await expect(fiche.locator('time').first()).toHaveAttribute('datetime', new Date(succes).toISOString());
      await expect(fiche.locator('time').last()).toHaveAttribute('datetime', new Date(date).toISOString());
      assert.equal(await fiche.evaluate((e) => getComputedStyle(e).colorScheme), colorScheme);
      assert.ok(await fiche.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      await page.screenshot({ animations: 'disabled', path: join(images, width + 'x' + height + '-' + colorScheme + '.png') });
      if (verifierActualisation) {
        date += PAS_SERVICES;
        statut = 200;
        await suivi.relever();
        await page.clock.fastForward(61_000);
        await expect(fiche.getByText('Disponible', { exact: true })).toBeVisible();
        await expect(fiche.locator('time').first()).toHaveAttribute('datetime', new Date(date).toISOString());
      }
      await page.keyboard.press('Escape');
      await expect(fiche).toHaveCount(0);
      await expect(carte).toBeFocused();
      if (verifierActualisation) {
        await page.locator('#bouton-notifications').click();
        const centre = page.locator('#centre-notifications');
        const alerte = centre.locator('[data-notification][aria-haspopup="dialog"]').first();
        await alerte.tap();
        const historique = fiche.getByRole('heading', { name: 'Incident', exact: true }).locator('..');
        await expect(historique.locator('time').first()).toHaveAttribute('datetime', new Date(debutIncident).toISOString());
        await expect(historique.getByText('Non confirmée')).toBeVisible();
        date += PAS_SERVICES;
        await suivi.relever();
        await page.clock.fastForward(61_000);
        await expect(historique.locator('time').last()).toHaveAttribute('datetime', new Date(date).toISOString());
        assert.ok(await fiche.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
        await page.screenshot({ animations: 'disabled', path: join(images, 'incident-telephone.png') });
      }
      assert.deepEqual(erreurs, []);
      console.log(width + '×' + height + ' ' + colorScheme + ' OK');
    } finally { await contexte.close(); }
  }
  console.log('Captures : ' + images);
} finally {
  await navigateur?.close();
  if (application?.admin.listening) {
    const fin = once(application.admin, 'close');
    application.admin.closeAllConnections();
    application.admin.close();
    await fin;
  }
  await application?.supervision.arreter();
  await rm(dossier, { recursive: true, force: true });
}
