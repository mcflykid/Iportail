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
let meteoDemo = false;
let meteoDemoLue = false;
const meteoFixture = {
  ville: 'Paris', temperature: 17, code: 1, jour: true, min: 12, max: 19,
  heures: [], jours: [],
};
const disquesFixture = {
  demo: false, nom: 'Serveur de test',
  baies: Array.from({ length: 8 }, (_, index) => ({
    numero: index + 1, etat: index === 7 ? 'erreur' : 'ok',
    nom: `Disque fictif ${index + 1}`, temperature: 35,
  })),
};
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

  await page.route('**/api/meteo', route => {
    hits.push('meteo');
    if (meteoDemo) {
      meteoDemoLue = true;
      return route.fulfill({ json: { ...meteoFixture, ville: 'Source de démonstration', temperature: 99, demo: true } });
    }
    return route.fulfill({ json: meteoFixture });
  });
  await page.route('**/admin/api/prive/widget/disques/nexus*', route => {
    hits.push('disques-nexus');
    return route.fulfill({ json: disquesFixture });
  });
  await page.route('**/admin/api/prive/serveur/synology', route => {
    hits.push('synology-resume');
    return route.fulfill({ json: { demo: false, mesures: [{ libelle: 'Processeur', valeur: 37, unite: '%' }] } });
  });
  await page.route('**/admin/api/prive/serveur/synology/baies', route => {
    hits.push('synology-baies');
    return route.fulfill({ json: { nom: 'NAS de test', demo: false, disques: [
      { position: 2, etat: 'attention', modele: 'Disque témoin', temperature: 36 },
    ] } });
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
  await panneau.getByRole('button', { name: /^Météo :/ }).click();
  const slideMeteo = panneau.locator('.galerie-slide[aria-hidden="false"]');
  await slideMeteo.locator('.m-temp').filter({ hasText: '17°' }).waitFor();
  assert.ok(hits.includes('meteo'), 'la Météo de la galerie lit une réponse identifiable de sa source');
  assert.equal(await slideMeteo.locator('.m-ville-nom').innerText(), 'Paris');
  await panneau.getByRole('button', { name: /^Disques :/ }).click();
  const slideDisques = panneau.locator('.galerie-slide[aria-hidden="false"]');
  await slideDisques.locator('.baies .baie').nth(7).waitFor();
  assert.equal(await slideDisques.locator('.baies .baie').count(), 8, 'les huit baies sont rendues');
  assert.match(await slideDisques.locator('.baies .baie').nth(7).getAttribute('aria-label'), /Erreur/,
    'la baie fictive en panne reste identifiable au clavier');
  assert.ok(hits.includes('disques-nexus'), 'les baies du widget Disques proviennent de sa route privée avec des données fictives');

  await panneau.getByRole('button', { name: 'Widget suivant' }).click();
  await slideDisques.getByText('Disques Synology', { exact: true }).first().waitFor();
  const baiesNas = slideDisques.locator('.synology-baies');
  await baiesNas.locator('.baie.attention').waitFor();
  assert.ok(hits.includes('synology-baies'));
  assert.equal(await baiesNas.locator('.baie.vide').count(), 7);
  assert.match(await baiesNas.locator('.baie.attention').getAttribute('aria-label'), /Disque témoin/);
  assert.match(await baiesNas.locator('.baie.attention').getAttribute('aria-label'), /36 °C/);

  await panneau.getByRole('button', { name: /^Synology :/ }).click();
  const resumeNas = slideDisques.locator('[data-variante="synology-resume"]');
  await resumeNas.locator('dd').filter({ hasText: /37\s*%/ }).waitFor();
  assert.ok(hits.includes('synology-resume'), 'le résumé du NAS affiche les mesures de sa propre route');

  await panneau.getByRole('button', { name: 'Fermer' }).click();
  meteoDemo = true;
  await page.evaluate(async () => {
    await Promise.all((await navigator.serviceWorker.getRegistrations()).map(registration => registration.unregister()));
    await Promise.all((await caches.keys()).map(key => caches.delete(key)));
  });
  await page.reload();
  await page.locator('body.session-ouverte').waitFor();
  await page.locator('#points button.point:not(.nouvelle)').nth(2).click();
  await page.locator('#cadenas').click();
  await page.locator('.menu-pinceau').click();
  await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
  await panneau.getByRole('button', { name: /^Météo :/ }).click();
  const slideMeteoDemo = panneau.locator('.galerie-slide[aria-hidden="false"]');
  await slideMeteoDemo.locator('[role=status]').filter({ hasText: /^Indisponible$/ }).waitFor();
  assert.ok(meteoDemoLue, 'la fixture de démonstration a bien été demandée');
  assert.doesNotMatch(await slideMeteoDemo.innerText(), /Source de démonstration|99°/,
    'la Météo de démonstration est écartée sans exposer de fausses valeurs');
  meteoDemo = false;

  const lignesActuelles = panneau.locator('.galerie-ligne');
  const nomsActuels = await lignesActuelles.allTextContents();
  const autreGroupe = nomsActuels.findIndex(nom => !nom.includes('Conteneurs'));
  assert.notEqual(autreGroupe, -1, 'un autre groupe permet de vérifier le nettoyage');
  const lecturesAvantChangement = hits.filter(hit => hit === 'conteneurs-resume').length;
  await lignesActuelles.nth(autreGroupe).click();
  await page.waitForTimeout(5_200);
  assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, lecturesAvantChangement,
    'changer de groupe arrête toute nouvelle lecture de l’aperçu conteneurs');

  const groupeConteneurs = nomsActuels.findIndex(nom => nom.includes('Conteneurs'));
  await lignesActuelles.nth(groupeConteneurs).click();
  await panneau.locator('.galerie-piste').evaluate(element => element.scrollTo({ left: element.clientWidth, behavior: 'instant' }));
  await panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-widget-apercu')
    .getByText('13 / 13', { exact: true }).waitFor({ timeout: 7_000 });
  const lecturesAvantFermeture = hits.filter(hit => hit === 'conteneurs-resume').length;
  await panneau.getByRole('button', { name: 'Fermer' }).click();
  await page.waitForTimeout(5_200);
  assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, lecturesAvantFermeture,
    'fermer le panneau arrête les lectures de l’aperçu');
  assert.deepEqual(erreurs, [], 'aucune erreur navigateur');

  assert.equal((await fetch(publique + '/admin/api/prive/conteneurs-resume')).status, 404,
    'le rôle public ne reçoit pas les données privées de conteneurs');
  console.log('OK · galerie Conteneurs, Xbox, Météo, Disques et Synology; données locales identifiables, démo/panne indisponibles, route privée absente du rôle public.');
} finally {
  await navigateur.close();
  await Promise.all([new Promise(resolve => application.admin.close(resolve)), new Promise(resolve => application.publique.close(resolve))]);
  await rm(dossier, { recursive: true, force: true });
}
