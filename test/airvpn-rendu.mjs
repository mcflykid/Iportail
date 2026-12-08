import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('AirVPN', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'iportail-airvpn-rendu-'));
let app, navigateur;
const prive = '/admin/api/prive/airvpn/';
const ancienLogo = '/app/modules/airvpn/airvpn-logo.png';
const cheminIcone = theme => `/assets/icons-v2/apps/airvpn${theme === 'dark' ? '-sombre' : ''}-180.png`;
const captures = process.env.AIRVPN_CAPTURES;
const comparer = !process.env.AIRVPN_DISPOSITION_TEST;
const disposition = {
  version: 3, rev: 1, reglages: { langue: 'fr', apparence: 'automatique', apparenceAuto: { mode: 'systeme' } },
  apps: {}, dossiers: {}, widgets: {}, piles: {}, dock: [], profils: [],
  pages: [{ id: 'public', elements: [] }, { id: 'comparaison', prive: true,
    elements: ['airvpn', 'fichiers', 'serveur'].map((id, col) => ({ type: 'systeme', id, col, lig: 0, w: 1, h: 1 })),
  }],
};

async function verifierIcone(image, theme) {
  await image.waitFor();
  const ressource = await image.evaluate(async img => {
    await img.decode();
    return { chemin: new URL(img.currentSrc).pathname, largeur: img.naturalWidth, visible: img.getBoundingClientRect().width > 0 };
  });
  assert.deepEqual(ressource, { chemin: cheminIcone(theme), largeur: 180, visible: true });
}
const ouvrir = serveur => new Promise(ok => serveur.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + serveur.address().port)));
const ferme = serveur => new Promise(ok => { serveur.close(ok); serveur.closeAllConnections(); });
const noms = ['Serveur Démo', 'Exemple A', 'Exemple B', 'Exemple C', 'Exemple D', 'Exemple E'];
const adresses = { sortie: '203.0.113.42', sortie6: '2001:db8::10', vpn4: '198.51.100.2', vpn6: 'fd00::2' };
const donnees = {
  appareilSuivi: 'Routeur Exemple',
  gluetun: { etat: 'actif', ipDisponible: true, port: 42424 },
  compte: { etat: 'disponible', actif: true, expiration: 1_810_000_000, joursRestants: 100 },
  sessionSuivie: { appareil: 'Routeur Exemple', serveur: noms[0], ville: 'Ville de test', pays: 'NL', depuis: Math.floor(Date.now() / 1000) - 4132,
    envoyes: 64_000_000, recus: 2_100_000_000, debitEnvoi: 20_000, debitReception: 15_000, releve: Date.now(), capacite: 2000, adressesDisponibles: true },
  sessions: noms.slice(1).map((serveur, i) => ({ appareil: 'Appareil ' + serveur, serveur, pays: 'FR',
    depuis: Math.floor(Date.now() / 1000) - 4132 - i * 120, envoyes: i * 32_000, recus: 2_100_000_000 })),
  serveurs: noms.map(nom => ({ nom, charge: 38, etat: 'ok' })),
  // Une heure gardée par le serveur : trou au début (collecte récente), puis un relevé par minute.
  releves: {
    reception: [...Array(20).fill(null), ...Array.from({ length: 40 }, (_, i) => 15_000 - (39 - i) * 150)],
    envoi: [...Array(20).fill(null), ...Array.from({ length: 40 }, (_, i) => 20_000 - (39 - i) * 200)],
    charge: [...Array(20).fill(null), ...Array.from({ length: 40 }, (_, i) => 38 - ((39 - i) % 8))],
  },
  choixAppareil: 'sortie',
  releve: Date.now(),
};

try {
  // La recette représente une installation existante où AirVPN est active.
  const fichierDisposition = cheminsDonnees(dossier).disposition;
  await mkdir(dirname(fichierDisposition), { recursive: true });
  if (process.env.AIRVPN_DISPOSITION_TEST) await copyFile(process.env.AIRVPN_DISPOSITION_TEST, fichierDisposition);
  else await writeFile(fichierDisposition, JSON.stringify(disposition));
  if (captures) await mkdir(captures, { recursive: true });
  app = creerApplication({ role: 'tout', dossierDonnees: dossier, env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  const origine = await ouvrir(app.admin);
  const publique = await ouvrir(app.publique);
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  for (const route of [prive + 'etat', prive + 'client', ancienLogo]) {
    assert.equal((await fetch(origine + route, { redirect: 'manual' })).status, 401, `Administration sans session : ${route}`);
    assert.equal((await fetch(publique + route, { headers: { cookie }, redirect: 'manual' })).status, 404, `Public avec session : ${route}`);
  }
  assert.equal((await fetch(origine + ancienLogo, { headers: { cookie } })).headers.get('content-type'), 'image/png');

  for (const theme of ['light', 'dark']) {
    assert.equal((await fetch(origine + cheminIcone(theme))).headers.get('content-type'), 'image/png');
  }

  for (const [moteur, lanceur] of Object.entries({ chromium, webkit })) {
    navigateur = await lanceur.launch();
    for (const [width, height] of [[390, 844], [744, 1133], [1133, 744], [1366, 1024], [1440, 900]]) {
      for (const theme of ['light', 'dark']) {
        const mobile = width === 390;
        const contexte = await navigateur.newContext({ baseURL: origine, viewport: { width, height }, hasTouch: width < 1400, colorScheme: theme });
        try {
          await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
          const page = await contexte.newPage();
          const erreurs = [];
          page.on('pageerror', erreur => erreurs.push(erreur.message));
          let panne = false, sansAppareil = false, attendreReponse;
          let total = 0, totalAdresses = 0;
          await page.route(url => url.pathname === prive + 'etat', async route => {
            total++;
            const demandeAdresses = new URL(route.request().url()).searchParams.get('adresses') === '1';
            if (demandeAdresses) totalAdresses++;
            else await attendreReponse;
            const json = sansAppareil ? { ...donnees, appareilSuivi: null, sessionSuivie: null }
              : { ...donnees, sessionSuivie: { ...donnees.sessionSuivie,
                ...(demandeAdresses && { adresses }) } };
            await route.fulfill(panne ? { status: 503, json: {} } : { json });
          });
          if (comparer) {
            // Le modèle enregistré réserve le Dock aux raccourcis d’apps. Injecter uniquement
            // le placement fictif pour exercer le rendu natif du Dock en plus de celui de l’Accueil.
            await page.route(origine + '/admin/api/disposition', async route => {
              const response = await route.fetch();
              assert.ok(response.ok());
              const json = await response.json();
              json.dock.unshift('airvpn');
              await route.fulfill({ response, json });
            });
          }
          await page.goto(origine + '/');
          await page.waitForFunction(() => document.body.classList.contains('pret') && document.body.classList.contains('session-ouverte'));
          let lanceurPortail;
          if (comparer) {
            const point = page.locator('#points button.point.prive');
            if (await point.getAttribute('aria-current') !== 'page') await point.click();
            await page.locator('#points button.point.prive[aria-current="page"]').waitFor();
            lanceurPortail = page.locator('#pages [data-page-id="comparaison"] [data-systeme="airvpn"]');
            const accueil = lanceurPortail.locator('img');
            const dock = page.locator('#dock [data-systeme="airvpn"] img');
            await verifierIcone(accueil, theme);
            await verifierIcone(dock, theme);
            if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}x${height}-${theme}-accueil-dock.png`) });

            const lanceurBoutique = page.locator('#dock [data-systeme="appstore"]');
            await lanceurBoutique.press('Enter');
            const boutique = page.locator('.appstore-fenetre[open]');
            await boutique.getByRole('heading', { name: 'Découvrir', level: 2, exact: true }).waitFor();
            await boutique.getByRole('navigation', { name: 'Rubriques de l’App Store' })
              .getByRole('button', { name: 'Installées', exact: true }).press('Enter');
            await boutique.getByRole('heading', { name: 'Installées', level: 2, exact: true }).waitFor();
            const carte = boutique.locator('.appstore-app[data-app="airvpn"]');
            await carte.scrollIntoViewIfNeeded();
            await verifierIcone(carte.locator('img'), theme);
            if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}x${height}-${theme}-catalogue.png`) });
            await page.keyboard.press('Escape');
            await boutique.waitFor({ state: 'hidden' });
            await lanceurBoutique.and(page.locator(':focus')).waitFor({ state: 'attached' });
            await lanceurPortail.focus();
            await lanceurPortail.click();
          } else {
            await page.evaluate(theme => {
              document.body.dataset.icones = theme === 'dark' ? 'sombre' : 'clair';
              const lancer = document.createElement('button');
              lancer.type = 'button';
              lancer.id = 'airvpn-recette-lancer';
              lancer.dataset.systeme = 'airvpn';
              lancer.textContent = 'Lancer AirVPN';
              document.querySelector('#pages').append(lancer);
              lancer.focus();
              lancer.click();
            }, theme);
            lanceurPortail = page.locator('#airvpn-recette-lancer');
          }
          const fenetre = page.getByRole('dialog', { name: 'AirVPN', exact: true });
          const format = moteur + ' ' + width + '×' + height + ' ' + theme;
          const onglet = nom => fenetre.getByRole('tab', { name: nom, exact: true });
          // Ligne d’état d’abord : VPN actif, pays et serveur ; durée et port redirigé en détail.
          await fenetre.getByText('VPN actif · Pays-Bas · Serveur Démo', { exact: true }).waitFor();
          // L’ouverture anime la fenêtre depuis son icône : les mesures attendent la fin de l’animation.
          // La transition depuis l’icône anime la racine du document : on attend sa fin, puis deux images.
          await page.waitForFunction(() => !document.documentElement.classList.contains('transition-app'));
          await page.evaluate(async () => {
            await Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          });
          await fenetre.getByText(/^Depuis 1 h \d+ min · port redirigé 42424/).waitFor();
          assert.equal(await onglet('Connexion').getAttribute('aria-selected'), 'true');
          assert.equal(await onglet('Connexion').evaluate(n => n === document.activeElement), true, format + ' : focus d’ouverture');
          // Barre d’app : retour, titre et logo, onglets flottants, actualisation ronde (cibles de 44 px).
          const barreApp = fenetre.locator('.airvpn-barre.barre-app');
          await barreApp.getByRole('heading', { name: 'AirVPN', exact: true }).waitFor();
          assert.equal(await barreApp.getByRole('button', { name: 'Actualiser AirVPN', exact: true }).count(), 1);
          const iconeFenetre = barreApp.locator('.airvpn-titre img');
          await verifierIcone(iconeFenetre, theme);
          if (comparer && width === 1440) {
            const autreTheme = theme === 'dark' ? 'light' : 'dark';
            const style = autreTheme === 'dark' ? 'sombre' : 'clair';
            await page.evaluate(style => { document.body.dataset.icones = style; }, style);
            await verifierIcone(iconeFenetre, autreTheme);
            await page.evaluate(() => { document.body.dataset.icones = 'automatique'; });
            await verifierIcone(iconeFenetre, theme);
          }
          // Trois courbes d’une heure, servies par le serveur : reçu, envoyé, charge du serveur.
          const courbeReception = fenetre.getByRole('img', { name: /^Débit reçu sur une heure : 15 Ko\/s/ });
          const courbeEnvoi = fenetre.getByRole('img', { name: /^Débit envoyé sur une heure : 20 Ko\/s/ });
          const courbeCharge = fenetre.getByRole('img', { name: /^Charge du serveur sur une heure : 38 %/ });
          for (const courbe of [courbeReception, courbeEnvoi, courbeCharge]) await courbe.waitFor();
          assert.equal(await courbeCharge.getAttribute('data-max'), '100');
          assert.equal(await courbeReception.locator('path.viz-trait').count(), 1, 'une heure continue, sans point isolé');
          await fenetre.getByText('2 000 Mbit/s', { exact: true }).waitFor();
          await fenetre.getByText('↓ 2,1 Go · ↑ 64 Mo', { exact: true }).waitFor();
          await fenetre.getByText('100 jours restants', { exact: true }).waitFor();
          assert.equal(await fenetre.locator('[data-ton]').count(), 0, 'anciennes pastilles');
          assert.equal(totalAdresses, 0);
          assert.doesNotMatch(await fenetre.innerText(), /203\.0\.113\.42|2001:db8::10|198\.51\.100\.2|fd00::2/);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}x${height}-${theme}-connexion.png`) });
          // Pas de défilement : ni la fenêtre ni le panneau ne débordent (sauf le téléphone, dont le panneau défile).
          const mesurer = () => fenetre.evaluate(d => ({
            x: Math.max(d.scrollWidth - d.clientWidth, ...[...d.querySelectorAll('.airvpn-panneau, .airvpn-panneau *')]
              .map(n => Math.round(n.getBoundingClientRect().right - d.getBoundingClientRect().right))),
            // Le texte réservé aux lecteurs d’écran (.sr-only) est rogné exprès : il ne compte pas.
            y: Math.max(d.scrollHeight - d.clientHeight, ...[...d.querySelectorAll('*:not(.sr-only)')].filter(n => getComputedStyle(n).overflowY !== 'visible')
              .map(n => n.scrollHeight - n.clientHeight)),
            cibles: Math.min(...[...d.querySelectorAll(':is(.airvpn-barre, .airvpn-panneau) :is(button, a)')].filter(n => n.getClientRects().length)
              .map(n => Math.round(n.getBoundingClientRect().height))),
          }));
          const verifierEcran = async rubrique => {
            const mesure = await mesurer();
            assert.ok(mesure.x <= 1, format + ' ' + rubrique + ' : débordement horizontal ' + mesure.x);
            if (!mobile) assert.ok(mesure.y <= 1, format + ' ' + rubrique + ' : débordement vertical ' + mesure.y);
            assert.ok(mesure.cibles >= 43, format + ' ' + rubrique + ' : cible insuffisante ' + mesure.cibles);
          };
          await verifierEcran('Connexion');

          // Clavier : les flèches changent de rubrique et la sélection suit le focus.
          await onglet('Connexion').focus();
          await page.keyboard.press('ArrowRight');
          assert.equal(await onglet('Appareils').getAttribute('aria-selected'), 'true');
          assert.equal(await onglet('Appareils').evaluate(n => n === document.activeElement), true);
          assert.equal(await fenetre.getByRole('tabpanel').getAttribute('aria-labelledby'), 'airvpn-onglet-appareils');
          for (const nom of noms.slice(1)) await fenetre.getByText('Appareil ' + nom, { exact: true }).waitFor();
          assert.equal(await fenetre.getByRole('meter').count(), noms.length - 1);
          assert.equal(await fenetre.getByRole('combobox').count(), 0);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}x${height}-${theme}-appareils.png`) });
          await verifierEcran('Appareils');
          await page.keyboard.press('End');
          assert.equal(await onglet('Avancé').getAttribute('aria-selected'), 'true');
          await page.keyboard.press('ArrowRight');
          assert.equal(await onglet('Connexion').getAttribute('aria-selected'), 'true');
          await onglet('Avancé').click();

          // Avancé : Gluetun, API, appareil suivi ; les quatre adresses masquées jusqu’au geste.
          await fenetre.getByText('Seule : rien n’est piloté', { exact: true }).waitFor();
          await fenetre.getByText('même IP de sortie que Gluetun', { exact: true }).waitFor();
          await fenetre.getByText('Dans le coffre', { exact: true }).waitFor();
          assert.equal(await fenetre.getByText('••••••••', { exact: true }).count(), 4);
          assert.equal(totalAdresses, 0);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}x${height}-${theme}-avance.png`) });
          await verifierEcran('Avancé');
          const afficherAdresses = fenetre.getByRole('button', { name: 'Afficher les adresses', exact: true });
          assert.equal(await afficherAdresses.getAttribute('aria-expanded'), 'false');
          await afficherAdresses.click();
          for (const valeur of Object.values(adresses)) await fenetre.getByText(valeur, { exact: true }).waitFor();
          assert.equal(totalAdresses, 1);
          await verifierEcran('Avancé dévoilé');
          await fenetre.getByRole('button', { name: 'Masquer les adresses', exact: true }).click();
          await fenetre.getByText(adresses.vpn6, { exact: true }).waitFor({ state: 'detached' });
          assert.equal(await fenetre.getByText('••••••••', { exact: true }).count(), 4);
          const lien = fenetre.getByRole('link', { name: /Ouvrir/ });
          assert.equal(await lien.getAttribute('href'), prive + 'client');
          assert.equal(await lien.getAttribute('target'), '_blank');
          const versClient = await contexte.request.get(origine + prive + 'client', { maxRedirects: 0 });
          assert.equal(versClient.status(), 302);
          assert.equal(versClient.headers().location, 'https://airvpn.org/client/');
          if (width === 1133 && theme === 'light') {
            // Une actualisation manuelle garde le focus sur le bouton d’adresses quand il y était.
            let repondre;
            attendreReponse = new Promise(resolve => { repondre = resolve; });
            const actualiser = fenetre.getByRole('button', { name: 'Actualiser AirVPN' });
            const bouton = fenetre.getByRole('button', { name: 'Afficher les adresses', exact: true });
            await actualiser.focus();
            try {
              await actualiser.press('Enter');
              await fenetre.locator('.airvpn-panneau[aria-busy="true"]').waitFor();
              await bouton.focus();
            } finally {
              repondre();
              attendreReponse = undefined;
            }
            await fenetre.locator('.airvpn-panneau[aria-busy="false"]').waitFor();
            assert.equal(await bouton.evaluate(n => n === document.activeElement), true, 'focus après réponse différée');
            panne = true;
            await actualiser.tap();
            await fenetre.getByRole('alert').getByText(/données VPN sont indisponibles/).waitFor();
            panne = false;
            // L’erreur propose « Réessayer » au même endroit que le contenu (docs/direction-artistique.md, principe 4).
            await fenetre.getByRole('button', { name: 'Réessayer', exact: true }).tap();
            await fenetre.getByText('Seule : rien n’est piloté', { exact: true }).waitFor();
            assert.ok(total >= 3);
            // Sans session identifiée, la ligne d’état reste vraie (VPN actif) et les courbes s’expliquent.
            sansAppareil = true;
            await onglet('Connexion').tap();
            await actualiser.tap();
            await fenetre.getByText('VPN actif', { exact: true }).waitFor();
            await fenetre.getByText(/Aucune session AirVPN suivie/).waitFor();
            sansAppareil = false;
            await actualiser.tap();
            await fenetre.getByText('VPN actif · Pays-Bas · Serveur Démo', { exact: true }).waitFor();
          }
          // En plein écran, la croix laisse place au geste du portail (comme Synology et Freebox) : Échap ferme partout.
          const croix = fenetre.getByRole('button', { name: 'Fermer AirVPN', exact: true });
          assert.equal(await croix.count(), await fenetre.evaluate(d => d.classList.contains('app-plein-ecran')) ? 0 : 1, format + ' : croix');
          await page.keyboard.press('Escape');
          await fenetre.waitFor({ state: 'hidden' });
          assert.equal(await lanceurPortail.evaluate(n => n === document.activeElement), true, format + ' : retour du focus');
          assert.deepEqual(erreurs, [], format + ' : erreurs console');
        } finally { await contexte.close(); }
      }
    }
    await navigateur.close();
    navigateur = undefined;
    console.log(moteur + ' : 10 formats × 3 onglets, icônes, dimensions, tactile, clavier, adresses masquées et retour de focus.');
  }
} finally {
  await navigateur?.close();
  if (app) {
    await app.arreterModules();
    await Promise.all([ferme(app.admin), ferme(app.publique)]);
  }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
