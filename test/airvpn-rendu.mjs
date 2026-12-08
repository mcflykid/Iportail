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
          let releveCompte = donnees.sessionSuivie.releve;
          let total = 0, totalAdresses = 0;
          await page.route(url => url.pathname === prive + 'etat', async route => {
            total++;
            const demandeAdresses = new URL(route.request().url()).searchParams.get('adresses') === '1';
            if (demandeAdresses) totalAdresses++;
            else await attendreReponse;
            const json = sansAppareil ? { ...donnees, appareilSuivi: null, sessionSuivie: null }
              : { ...donnees, sessionSuivie: { ...donnees.sessionSuivie, releve: releveCompte,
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
          await fenetre.getByRole('heading', { name: /Gluetun · Routeur Exemple/i }).waitFor();
          await fenetre.getByText('42424', { exact: true }).waitFor();
          await fenetre.getByText('Autres appareils · 5', { exact: true }).waitFor();
          await fenetre.getByText('Ville de test · 🇳🇱 Pays-Bas', { exact: true }).waitFor();
          await fenetre.getByText(/20 Ko\/s · 64 Mo/).waitFor();
          // Barre d’app commune : titre centré, espace client et actualisation en icônes (#528).
          const barreApp = fenetre.locator('.airvpn-barre.barre-app');
          await barreApp.getByRole('heading', { name: 'AirVPN', exact: true }).waitFor();
          assert.equal(await barreApp.getByRole('link', { name: 'Ouvrir l’espace client AirVPN dans un nouvel onglet', exact: true }).count(), 1);
          assert.equal(await barreApp.getByRole('button', { name: 'Actualiser AirVPN', exact: true }).count(), 1);
          const iconeFenetre = barreApp.locator('.barre-app-titre img');
          await verifierIcone(iconeFenetre, theme);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}x${height}-${theme}-fenetre.png`) });
          if (comparer && width === 1440) {
            const autreTheme = theme === 'dark' ? 'light' : 'dark';
            const style = autreTheme === 'dark' ? 'sombre' : 'clair';
            await page.evaluate(style => { document.body.dataset.icones = style; }, style);
            await verifierIcone(iconeFenetre, autreTheme);
            await page.evaluate(() => { document.body.dataset.icones = 'automatique'; });
            await verifierIcone(iconeFenetre, theme);
          }
          // États forme + mot (socle), plus de pastille « ● » seule.
          assert.equal(await fenetre.locator('.viz-etat', { hasText: 'VPN actif' }).locator('.viz-forme').innerText(), '✓');
          assert.equal(await fenetre.locator('[data-ton]').count(), 0, 'anciennes pastilles');
          // Visualisations : une mini-courbe par sens de débit, une barre de charge par serveur affiché.
          const courbeReception = fenetre.getByRole('img', { name: /^Débit reçu : 15 Ko\/s/ });
          const courbeEnvoi = fenetre.getByRole('img', { name: /^Débit envoyé : 20 Ko\/s/ });
          await courbeReception.waitFor();
          await courbeEnvoi.waitFor();
          assert.equal(await courbeReception.getAttribute('data-max'), '20000');
          assert.equal(await courbeEnvoi.getAttribute('data-max'), '20000');
          assert.equal(await fenetre.getByRole('meter').count(), noms.length);
          // Toutes les sessions sont visibles, sans menu de choix.
          assert.equal(await fenetre.getByRole('combobox').count(), 0);
          for (const nom of noms.slice(1)) await fenetre.getByText('Appareil ' + nom, { exact: true }).waitFor();
          assert.equal(totalAdresses, 0);
          assert.doesNotMatch(await fenetre.innerText(), /203\.0\.113\.42|2001:db8::10|fd00::2/);
          const afficherIp = fenetre.getByRole('button', { name: 'Afficher l’adresse', exact: true });
          await afficherIp.click();
          await fenetre.getByText(adresses.sortie, { exact: true }).waitFor();
          await fenetre.getByRole('button', { name: 'Masquer l’adresse', exact: true }).click();
          assert.equal(await fenetre.getByText(adresses.sortie, { exact: true }).count(), 0);
          // Les adresses VPN et IPv6 restent masquées tant qu’on ne les dévoile pas, comme l’IP de sortie.
          const afficherAdresses = fenetre.getByRole('button', { name: 'Afficher les adresses', exact: true });
          await afficherAdresses.waitFor();
          assert.equal(totalAdresses, 1);
          assert.doesNotMatch(await fenetre.innerText(), /198\.51\.100\.2|2001:db8::10|fd00::2/);
          await afficherAdresses.click();
          await fenetre.getByText(adresses.vpn6, { exact: true }).waitFor();
          await fenetre.getByText(adresses.sortie6, { exact: true }).waitFor();
          assert.equal(totalAdresses, 2);
          await fenetre.getByRole('button', { name: 'Masquer les adresses', exact: true }).click();
          await fenetre.getByText(adresses.vpn6, { exact: true }).waitFor({ state: 'detached' });
          await fenetre.getByRole('button', { name: 'Afficher les adresses', exact: true }).click();
          await fenetre.getByText(adresses.vpn6, { exact: true }).waitFor();
          const lien = fenetre.getByRole('link', { name: /espace client/ });
          assert.equal(await lien.getAttribute('href'), prive + 'client');
          assert.equal(await lien.getAttribute('target'), '_blank');
          const versClient = await contexte.request.get(origine + prive + 'client', { maxRedirects: 0 });
          assert.equal(versClient.status(), 302);
          assert.equal(versClient.headers().location, 'https://airvpn.org/client/');
          await page.waitForFunction(() => {
            const d = document.querySelector('.airvpn-fenetre');
            return getComputedStyle(d).display === 'flex' && d.querySelector('img')?.naturalWidth > 0;
          });
          const dimensions = await fenetre.evaluate(d => ({
            x: d.scrollWidth - d.clientWidth,
            y: Math.max(d.scrollHeight - d.clientHeight, ...[...d.querySelectorAll('*')].filter(n => getComputedStyle(n).overflowY !== 'visible')
              .map(n => n.scrollHeight - n.clientHeight)),
            cible: Math.round(d.querySelector('.airvpn-barre a').getBoundingClientRect().height),
          }));
          const format = moteur + ' ' + width + '×' + height + ' ' + theme;
          assert.ok(dimensions.x <= 1, format + ' : débordement horizontal ' + dimensions.x);
          if (!mobile) assert.ok(dimensions.y <= 1, format + ' : débordement vertical ' + dimensions.y);
          assert.ok(dimensions.cible >= 43, format + ' : cible insuffisante ' + dimensions.cible);
          await fenetre.getByRole('button', { name: 'Masquer les adresses', exact: true }).click();
          await fenetre.getByText(adresses.vpn6, { exact: true }).waitFor({ state: 'detached' });
          if (width === 1133 && theme === 'light') {
            releveCompte += 10 * 60_000;
            let repondre;
            attendreReponse = new Promise(resolve => { repondre = resolve; });
            const actualiser = fenetre.getByRole('button', { name: 'Actualiser AirVPN' });
            await actualiser.focus();
            try {
              await actualiser.press('Enter');
              await fenetre.locator('.airvpn-contenu[aria-busy="true"]').waitFor();
              await afficherIp.focus();
              assert.equal(await afficherIp.evaluate(n => n === document.activeElement), true);
            } finally {
              repondre();
              attendreReponse = undefined;
            }
            await fenetre.locator('.airvpn-contenu[aria-busy="false"]').waitFor();
            assert.equal(await afficherIp.evaluate(n => n === document.activeElement), true, 'focus après réponse différée');
            const courbe = fenetre.getByRole('img', { name: /^Débit reçu :/ });
            const abscisses = await courbe.locator('circle').evaluateAll(points => points.map(point => Number(point.getAttribute('cx'))));
            assert.equal(abscisses.length, 2, 'les deux relevés isolés restent visibles');
            assert.ok(Math.abs((abscisses[1] - abscisses[0]) - (20 * 420 / 119)) < 0.1, 'écart de dix minutes sur la courbe');
            panne = true;
            await fenetre.getByRole('button', { name: 'Actualiser AirVPN' }).tap();
            await fenetre.getByRole('alert').getByText(/données VPN sont indisponibles/).waitFor();
            panne = false;
            // L’erreur propose « Réessayer » au même endroit que le contenu (docs/direction-artistique.md, principe 4).
            await fenetre.getByRole('button', { name: 'Réessayer', exact: true }).tap();
            await fenetre.getByText('42424', { exact: true }).waitFor();
            assert.ok(total >= 3);
            // Sans appareil épinglé ni session identifiée, le titre ne garde que « Connexion Gluetun ».
            sansAppareil = true;
            await fenetre.getByRole('button', { name: 'Actualiser AirVPN' }).tap();
            await fenetre.getByRole('heading', { name: 'Connexion Gluetun', exact: true }).waitFor();
            await fenetre.getByText('Aucune session identifiée', { exact: true }).waitFor();
            sansAppareil = false;
            await fenetre.getByRole('button', { name: 'Actualiser AirVPN' }).tap();
            await fenetre.getByRole('heading', { name: /Gluetun · Routeur Exemple/i }).waitFor();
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
    console.log(moteur + ' : 10 vues, contrôle des icônes, dimensions, tactile, clavier et retour de focus.');
  }
} finally {
  await navigateur?.close();
  if (app) {
    await app.arreterModules();
    await Promise.all([ferme(app.admin), ferme(app.publique)]);
  }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
