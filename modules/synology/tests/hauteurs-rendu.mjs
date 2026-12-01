// Portail complet, session et relevés fictifs. La copie de disposition est facultative.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { trouverChromium } from '../../../outils/banc/chromium.mjs';

if (!process.env.PLAYWRIGHT_MODULE) {
  console.log('PLAYWRIGHT_MODULE requis pour la recette Synology.');
  process.exit(1);
}
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE);
const moteur = process.env.SYNOLOGY_MOTEUR === 'webkit' ? webkit : chromium;
const l = (libelle, valeur, unite) => ({ libelle, valeur, unite });
const groupeDense = (titre, libelle, nombre) => ({
  titre, mesures: Array.from({ length: nombre }, (_, i) => l(libelle + ' ' + (i + 1), 100 + i)),
});
const donnees = {
  nom: 'Synology DS1813+', demo: false, disquesDisponibles: true,
  mesures: [l('Processeur', 24, '%'), l('Charge 5m', .4), l('RAM', 61, '%'),
    l('Temp. NAS', 43, '°C'), l('Démarrage', Date.UTC(2026, 11, 1), 'date'), l('En service', 90000, 's'), l('RAID', 'Normal')],
  sections: [groupeDense('Système', 'Relevé système', 11), groupeDense('Services', 'Service fictif', 20),
    groupeDense('Réseau Bond 1', 'Relevé réseau', 24), { titre: 'Réseau Ethernet', mesures: [l('Réception', 800, 'o/s'), l('Émission', 600, 'o/s')] },
    ...Array.from({ length: 3 }, (_, i) => ({ titre: 'Volume ' + (i + 1), mesures: [l('RAID', 'RAID 6'), l('Reconstr.', 'Inactif')] }))],
  volumes: Array.from({ length: 3 }, (_, i) => ({ position: i + 1, etat: 'Normal', utilise: 4e12, libre: 4e12, total: 8e12 })),
  disques: Array.from({ length: 8 }, (_, i) => ({ position: i + 1, modele: 'Disque de recette ' + (i + 1),
    temperature: 35 + i, etat: i === 6 ? 'attention' : 'ok',
    smart: { etat: 'ok', heures: 1200 + i, secteursRealloues: i, vieRestante: 98 - i } })),
};
const dossier = await mkdtemp(join(tmpdir(), 'iportail-synology-hauteurs-'));
const captures = process.env.SYNOLOGY_CAPTURE_DIR;
let app, navigateur;
try {
  if (captures) await mkdir(captures, { recursive: true });
  if (process.env.SYNOLOGY_DISPOSITION) await copyFile(process.env.SYNOLOGY_DISPOSITION, join(dossier, 'disposition.json'));
  let code;
  app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: { DEV: '1', EXIGER_2FA: '0' },
    journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
  assert.ok((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await moteur.launch(moteur === chromium ? { executablePath: await trouverChromium() } : {});
  const ecarts = [];
  for (const [width, height] of [[1280, 720], [1024, 768], [744, 1133]]) {
    for (const colorScheme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 1280, reducedMotion: 'reduce' });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine, httpOnly: true }]);
        await contexte.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin !== origine) return route.abort();
          if (url.pathname === '/admin/api/prive/serveur/synology') return route.fulfill({ json: donnees });
          return route.continue();
        });
        const page = await contexte.newPage();
        await page.goto(origine + '/');
        await page.locator('body.pret').waitFor();
        await page.evaluate(async (sombre) => {
          document.body.classList.toggle('sombre', sombre);
          const { ouvrirSynology } = await import('/app/modules/synology/synology.js');
          await ouvrirSynology({ nom: 'Synology DS1813+', autorise: () => true });
        }, colorScheme === 'dark');
        const fenetre = page.locator('.synology-fenetre');
        const panneau = fenetre.locator('.synology-contenu');
        await panneau.locator('.synology-chassis').waitFor();
        await page.waitForFunction(() => !document.querySelector('.synology-fenetre.ouverture-en-attente'));
        const format = `${width}x${height}-${colorScheme}`;
        const verifierHauteur = async (onglet) => {
          const dimensions = await panneau.evaluate(n => {
            const grille = n.firstElementChild.getBoundingClientRect();
            const cadre = n.getBoundingClientRect();
            const accueil = n.closest('dialog').querySelector('.trait-accueil');
            const limite = accueil ? Math.min(cadre.bottom, accueil.getBoundingClientRect().top) : cadre.bottom;
            return { contenu: n.scrollHeight, visible: n.clientHeight, bas: grille.bottom, limite };
          });
          if (dimensions.contenu > dimensions.visible || dimensions.bas > dimensions.limite + 1) ecarts.push({ format, onglet, ...dimensions });
        };
        for (const onglet of ['Aperçu', 'Système', 'Services', 'Réseau', 'Disques', 'Volumes']) {
          const bouton = fenetre.getByRole('tab', { name: onglet, exact: true });
          if (width < 1280) await bouton.tap(); else await bouton.click();
          await verifierHauteur(onglet);
          if (onglet === 'Disques') {
            const baies = await panneau.locator('.synology-disque strong').allTextContents();
            const visibles = await panneau.locator('.synology-disque').evaluateAll(cartes => cartes.every(carte => {
              const rect = carte.getBoundingClientRect(), cadre = carte.closest('main').getBoundingClientRect();
              return rect.width > 0 && rect.height > 0 && rect.top >= cadre.top && rect.bottom <= cadre.bottom;
            }));
            if (baies.join(',') !== donnees.disques.map(d => 'Baie ' + d.position).join(',') || !visibles)
              ecarts.push({ format, onglet, baies, visibles });
          }
          if (captures) await page.screenshot({ path: join(captures, `${format}-${onglet}.png`) });
          if (onglet === 'Disques' && await panneau.locator('button.synology-disque').count() === 8) {
            const baie = panneau.getByRole('button', { name: /^Baie 7 / });
            if (width < 1280) await baie.tap(); else await baie.press('Enter');
            const detail = page.getByRole('dialog', { name: 'Baie 7', exact: true });
            await detail.getByText('Secteurs réalloués').waitFor();
            const cadre = await detail.boundingBox();
            assert.ok(cadre.x >= 0 && cadre.y >= 0 && cadre.x + cadre.width <= width && cadre.y + cadre.height <= height);
            if (width < 1280) await page.touchscreen.tap(width - 6, height - 6); else await page.keyboard.press('Escape');
            await detail.waitFor({ state: 'detached' });
            await page.waitForFunction(() => document.activeElement?.matches('button.synology-disque'));
            assert.ok(await baie.evaluate(n => n === document.activeElement));
          }
          const nombre = { Système: 18, Services: 20, Réseau: 26, Volumes: 3 }[onglet];
          if (!nombre) continue;
          const lignes = panneau.locator(onglet === 'Volumes' ? '.synology-volume h3' : 'dt');
          const vues = await lignes.allTextContents();
          const suivant = panneau.getByRole('button', { name: 'Suivant' });
          for (let i = 1; i < nombre && await suivant.isEnabled(); i++) {
            if (width < 1280) await suivant.tap(); else await suivant.click();
            await verifierHauteur(onglet);
            vues.push(...await lignes.allTextContents());
          }
          assert.equal(new Set(vues).size, nombre, 'Toutes les mesures sont consultables · ' + onglet);
        }
      } finally { await contexte.close(); }
    }
  }
  assert.deepEqual(ecarts, [], 'Les six onglets tiennent dans la fenêtre et les huit baies sont visibles ensemble');
  console.log('Synology : six onglets sans défilement et huit baies visibles, trois formats et deux thèmes.');
} finally {
  await navigateur?.close();
  app?.admin.closeAllConnections();
  if (app?.admin.listening) await new Promise(resolve => app.admin.close(resolve));
  await app?.arreterModules();
  await rm(dossier, { recursive: true, force: true });
}
