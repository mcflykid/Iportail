// Recette #848 : l'app Notifications et le centre de notifications en tablette portrait (768 et 834 px), en clair et en sombre.
// Données fictives. SORTIE (facultatif) : dossier où écrire les captures, hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Notifications GH-848', { playwright: true });
const sortie = process.env.SORTIE;
const dossier = await mkdtemp(join(tmpdir(), 'notifications-848-'));
let app;
try {
  let code;
  app = creerApplication({ dossierDonnees: dossier, role: 'prive', modulesActifs: ['notifications'],
    env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const session = app.auth.creerSession();
  const date = new Date().setUTCHours(12, 0, 0, 0) - 86_400_000;
  const texte = 'Texte fictif de la notification, assez long pour passer à la ligne sur un petit écran.';
  const entree = (id, titre, extra = {}) => ({ id, titre, date: date - id * 3_600_000, texte, type: 'conteneurs',
    source: 'conteneurs', nomSource: 'Conteneurs', gravite: 'info', lu: id % 2 === 0, ...extra });
  const entrees = [entree(3, 'Ancienne'), entree(2, 'Récente'),
    entree(1, 'Unique', { type: 'vpn', source: 'reseau', nomSource: 'Réseau' }),
    entree(4, 'Connexion refusée', { source: 'securite', nomSource: 'Sécurité', type: 'refus', securite: true }),
    entree(5, 'Sauvegarde terminée', { source: 'sauvegardes', nomSource: 'Sauvegardes', gravite: 'critique' })];
  const navigateur = await playwright.chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined, args: argumentsChromium() });
  try {
    for (const [width, height] of [[375, 812], [768, 1024], [834, 1194], [1024, 768], [1440, 900]]) {
      for (const colorScheme of ['light', 'dark']) {
        const ou = `${width}x${height} ${colorScheme}`;
        const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch: width < 1000, colorScheme });
        try {
          await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
          await contexte.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origine) return route.fulfill({ json: {} });
            if (url.pathname === '/admin/api/prive/notifications/historique') return route.fulfill({ json: { entrees, pauses: [] } });
            if (url.pathname === '/admin/api/prive/notifications/centre') return route.fulfill({ json: { entrees: entrees.map((e) => ({ ...e, lu: false })) } });
            return route.continue();
          });
          const page = await contexte.newPage();
          await page.goto(origine + '/');
          await page.locator('body.pret.session-ouverte').waitFor();
          await page.evaluate(() => document.querySelector('dialog.nouveautes-feuille[open]')?.close());
          await page.evaluate(async (sombre) => {
            document.body.classList.toggle('sombre', sombre);
            const { ouvrirApp } = await import('/app/modules/notifications/notifications.js');
            ouvrirApp();
          }, colorScheme === 'dark');
          const fenetre = page.locator('.notifications-fenetre[open]');
          await fenetre.locator('.notif-carte').first().waitFor();
          const m = await fenetre.evaluate((f) => {
            const liste = f.querySelector('.notif-liste');
            const cartes = [...f.querySelectorAll('.notif-carte')].map((c) => c.getBoundingClientRect());
            const corps = [...f.querySelectorAll('.notif-carte-corps')].map((c) => c.getBoundingClientRect().width);
            return { deborde: liste.scrollWidth > liste.clientWidth, fenetre: f.getBoundingClientRect().width,
              carte: Math.min(...cartes.map((c) => c.width)), corps: Math.min(...corps) };
          });
          assert.equal(m.deborde, false, `${ou} : pas de débordement horizontal`);
          assert.ok(m.corps >= 200, `${ou} : le texte d'une carte garde au moins 200 px (${m.corps})`);
          if (sortie) await page.screenshot({ path: join(sortie, `app-${width}-${colorScheme}.png`) });

          // Aperçu du centre (volet de l'écran verrouillé) : trois colonnes par carte (pictogramme, texte, repères).
          await fenetre.evaluate((f) => f.close());
          await page.locator('#bouton-notifications').click();
          const centre = page.locator('#centre-notifications[open]');
          await centre.locator('.notification-carte').first().waitFor();
          const c = await centre.evaluate((d) => {
            const cartes = [...d.querySelectorAll('.notification-carte')];
            const texte = (carte) => carte.querySelector('.notification-gauche').getBoundingClientRect().width;
            return { deborde: d.scrollWidth > d.clientWidth, texte: Math.min(...cartes.map(texte)),
              reperes: Math.max(...cartes.map((carte) => carte.querySelector('.notification-reperes')?.getBoundingClientRect().width ?? 0)) };
          });
          assert.equal(c.deborde, false, `${ou} : centre sans débordement`);
          assert.ok(c.texte >= 160, `${ou} : le texte d'une carte du centre garde au moins 160 px (${c.texte})`);
          if (sortie) await page.screenshot({ path: join(sortie, `centre-${width}-${colorScheme}.png`) });
        } finally { await contexte.close(); }
      }
    }
  } finally { await navigateur.close(); }
} finally {
  app?.admin.close();
  await rm(dossier, { recursive: true, force: true });
}
process.exit(0);
