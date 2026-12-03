// Régression ciblée de la galerie Ajouter un widget : sources fictives locales uniquement.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Données de la galerie', { playwright: true });
const nomMoteur = process.env.PLAYWRIGHT_BROWSER ?? process.env.IPORTAIL_MOTEUR_NAVI ?? 'chromium';
const moteur = playwright[nomMoteur];
assert.ok(moteur, 'le moteur Playwright demandé existe');
const dossier = await mkdtemp(join(tmpdir(), 'iportail-galerie-conteneurs-'));
const motDePasse = 'mot-de-passe-fixture';
let codeInstallation;
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

const application = creerApplication({
  dossierDonnees: dossier,
  env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) {
    codeInstallation ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1];
  },
});
const ok = await application.auth.installer(codeInstallation, motDePasse, 'fixture-conteneurs');
assert.ok(ok.ok, 'la session de fixture est installée localement');

async function ecouter(serveur) {
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return `http://127.0.0.1:${serveur.address().port}`;
}

const elements = Array.from({ length: 13 }, (_, i) => ({
  nom: `fixture-conteneur-${i + 1}`, etat: 'running', sante: 'sain',
  cpu: 12 + i, memoire: 20_000_000, age: 3600, redemarrages: 0,
}));
const hits = [];
const [origine, publique] = await Promise.all([ecouter(application.admin), ecouter(application.publique)]);
const navigateur = await moteur.launch(nomMoteur === 'chromium' ? { headless: true, args: argumentsChromium() } : { headless: true });
try {
  const page = await navigateur.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(7_000);
  const erreurs = [];
  page.on('pageerror', erreur => erreurs.push(erreur.message));
  await page.route('**/admin/api/prive/conteneurs', route => {
    hits.push('conteneurs');
    return route.fulfill({ json: { elements, demo: false } });
  });
  await page.route('**/admin/api/prive/conteneurs-resume', route => {
    hits.push('conteneurs-resume');
    return route.fulfill({ json: { elements } });
  });

  await page.route('**/admin/api/prive/service/xbox', route => {
    hits.push('xbox');
    return route.fulfill({ json: { demo: false, pseudo: 'Profil de la source', valeurs: [{ libelle: 'Gamerscore', valeur: 731 }] } });
  });
  await page.route('**/admin/api/prive/service/playstation', route => route.fulfill({ json: {
    demo: true, pseudo: 'Profil inventé par la source', valeurs: [{ libelle: 'Statut', valeur: 'En ligne' }],
  } }));
  await page.goto(origine);
  await page.evaluate(async motDePasse => {
    await fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilisateur: 'fixture-conteneurs', motDePasse }) });
    sessionStorage.setItem('nexus-privees', '1');
  }, motDePasse);
  await page.goto(origine);
  await page.locator('body.session-ouverte').waitFor();
  await page.locator('#points button.point:not(.nouvelle)').nth(2).click();
  await page.locator('#cadenas').click();
  await page.locator('.menu-pinceau').waitFor({ state: 'visible' });
  await page.locator('.menu-pinceau').click();
  await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();

  const panneau = page.locator('#panneau');
  await panneau.getByRole('button', { name: 'Conteneurs : 2 widgets', exact: true }).click();
  const slides = panneau.locator('.galerie-slide');
  assert.equal(await slides.count(), 5, 'la galerie expose un format Conteneurs et quatre formats Santé des conteneurs');
  const piste = panneau.locator('.galerie-piste');
  await piste.evaluate((element) => element.scrollTo({ left: element.clientWidth, behavior: 'instant' }));
  const actif = panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-widget-apercu');
  await actif.getByText('13 / 13', { exact: true }).waitFor({ timeout: 7_000 });
  assert.deepEqual(hits.filter(hit => hit === 'conteneurs-resume').length, 1,
    'la lecture partagée des quatre formats santé ne démarre qu’une fois');

  const choisirTaille = async (taille, attente, texte = false) => {
    await panneau.getByRole('button', { name: taille, exact: true }).click();
    const slide = panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-widget-apercu');
    await (texte ? slide.getByText(attente, { exact: true }) : slide.locator(attente)).waitFor({ timeout: 7_000 });
  };
  await choisirTaille('Moyen', 'Tout est en service', true);
  await choisirTaille('Grand', '.sante-liste li:nth-child(13)');
  await assert.equal(await panneau.locator('.galerie-slide[aria-hidden="false"] .sante-liste li').count(), 13);
  await choisirTaille('Énorme', '.sante-liste li:nth-child(13)');
  await assert.equal(await panneau.locator('.galerie-slide[aria-hidden="false"] .sante-liste li').count(), 13);
  assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, 1,
    'les changements de taille réutilisent le relevé récent');

  const lignes = panneau.locator('.galerie-ligne');
  const noms = await lignes.allTextContents();
  await panneau.getByRole('button', { name: /^Xbox :/ }).click();
  await actif.getByText('Profil de la source', { exact: true }).waitFor();
  assert.ok(hits.includes('xbox'), 'le profil Xbox provient de la route du compte');
  for (const taille of ['Moyen', 'Grand', 'Énorme']) {
    await choisirTaille(taille, '731', true);
    assert.doesNotMatch(await actif.innerText(), /démo|circuit nocturne/i);
  }
  await panneau.getByRole('button', { name: /^PlayStation :/ }).click();
  const slideConsole = panneau.locator('.galerie-slide[aria-hidden="false"]');
  await slideConsole.locator('[role=status]').filter({ hasText: /^Indisponible$/ }).waitFor();
  assert.doesNotMatch(await slideConsole.innerText(), /inventé|joueur de démo|circuit nocturne/i,
    'la galerie écarte aussi une démonstration renvoyée par une API');
  const autreGroupe = noms.findIndex(nom => !nom.includes('Conteneurs'));
  assert.notEqual(autreGroupe, -1, 'un autre groupe permet de vérifier le nettoyage');
  await lignes.nth(autreGroupe).click();
  await page.waitForTimeout(5_200);
  assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, 1,
    'changer de groupe arrête toute nouvelle lecture de l’aperçu conteneurs');

  const groupeConteneurs = noms.findIndex(nom => nom.includes('Conteneurs'));
  await lignes.nth(groupeConteneurs).click();
  await panneau.locator('.galerie-piste').evaluate(element => element.scrollTo({ left: element.clientWidth, behavior: 'instant' }));
  await panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-widget-apercu')
    .getByText('13 / 13', { exact: true }).waitFor({ timeout: 7_000 });
  await panneau.getByRole('button', { name: 'Fermer' }).click();
  const lecturesAvantFermeture = hits.filter(hit => hit === 'conteneurs-resume').length;
  await page.waitForTimeout(5_200);
  assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, lecturesAvantFermeture,
    'fermer le panneau arrête les lectures de l’aperçu');
  assert.deepEqual(erreurs, [], 'aucune erreur navigateur');

  assert.equal((await fetch(publique + '/admin/api/prive/conteneurs-resume')).status, 404,
    'le rôle public ne reçoit pas les données privées de conteneurs');
  console.log('OK · aperçu Santé des conteneurs rendu avec 13 mesures fictives; route privée absente du rôle public.');
} finally {
  await navigateur.close();
  await Promise.all([new Promise(resolve => application.admin.close(resolve)), new Promise(resolve => application.publique.close(resolve))]);
  await rm(dossier, { recursive: true, force: true });
}
