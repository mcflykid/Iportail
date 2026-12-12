// Régression ciblée de la galerie Ajouter un widget : sources fictives locales uniquement.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifierGeometrieWidgets } from './widgets-galerie-geometrie.mjs';
import { creerReponsesWidgetsEditoriaux } from './exemples/widgets-sources-editoriales.mjs';
import { creerApplication } from './serveur-fixture.mjs';

import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';
import { CADENCES, minimumSource } from '../web/public/cadences-sources.js';

const editoriauxSeuls = process.env.IPORTAIL_WIDGETS_EDITORIAUX === '1';
const aChaud = process.env.IPORTAIL_WIDGETS_A_CHAUD === '1';
const geometrie = !aChaud && (editoriauxSeuls || process.env.IPORTAIL_GEOMETRIE_WIDGETS === '1');
const phases = editoriauxSeuls ? ['disponible', 'panne', 'reprise'] : ['disponible'];
const phaseDemandee = process.env.IPORTAIL_WIDGETS_PHASE;
assert.ok(!phaseDemandee || geometrie && phases.includes(phaseDemandee), 'phase de recette autorisée');
const phasesAExecuter = phaseDemandee ? [phaseDemandee] : phases;
const { playwright } = await exigerNavigateur('Données de la galerie', { playwright: true });
const nomMoteur = process.env.PLAYWRIGHT_BROWSER ?? process.env.IPORTAIL_MOTEUR_NAVI ?? 'chromium';
const moteur = playwright[nomMoteur];
assert.ok(moteur, 'le moteur Playwright demandé existe');
const dossier = await mkdtemp(join(tmpdir(), 'iportail-galerie-conteneurs-'));
const motDePasse = 'mot-de-passe-fixture';
let codeInstallation;
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
if (aChaud) {
  disposition.widgets = {
    recents: disposition.widgets.recents,
    'actualites-fixture': { type: 'actualites', label: 'Actualités', config: {} },
  };
  disposition.pages = [
    { id: 'page-1', elements: [] },
    { id: 'page-2', prive: true, elements: [
      { type: 'widget', id: 'recents', col: 0, lig: 0, w: 4, h: 4 },
      { type: 'widget', id: 'actualites-fixture', col: 4, lig: 0, w: 4, h: 4 },
    ] },
  ];
}
if (geometrie) {
  const pageActualites = disposition.pages.find(page => page.id === 'page-3');
  const lig = Math.max(0, ...pageActualites.elements.map(element => element.lig + (element.h ?? 1)));
  disposition.widgets['actualites-fixture'] = { type: 'actualites', label: 'Actualités', config: {} };
  pageActualites.elements.push({ type: 'widget', id: 'actualites-fixture', col: 0, lig, w: 4, h: 4 });
  disposition.widgets['stats-disques-fixture'] = { type: 'prive-stats-disques', label: 'Disque', config: { fenetre: '24h' } };
  disposition.pages.find(page => page.id === 'page-8').elements.push(
    { type: 'widget', id: 'stats-disques-fixture', col: 4, lig: 4, w: 4, h: 6 },
  );
}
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

const servicesPrioritaires = geometrie
  ? ['posterizarr', 'profilarr-parser', 'imagemaid', 'flaresolverr', 'prowlarr', 'seerr', 'radarr'] : [];
const elements = Array.from({ length: 13 }, (_, i) => ({
  nom: servicesPrioritaires[i - 1] ?? `fixture-conteneur-${i + 1}`, etat: 'running', sante: 'sain',
  cpu: 12 + i, memoire: 20_000_000, age: 3600, redemarrages: 0,
}));
const listeConteneurs = [...elements.slice(0, 10), ...['sonarr', 'radarr', 'qbittorrent'].map(nom => ({
  ...elements[0], nom, cpu: 47,
}))];
const valeursQbit = [{ libelle: 'Débit descendant', valeur: 734, unite: 'kB/s' }];
const hits = [];
let meteoDemo = false;
let meteoDemoLue = false;
const meteoFixture = {
  ville: 'Paris', temperature: 17, code: 1, jour: true, min: 12, max: 19,
  heures: Array.from({ length: 6 }, (_, index) => ({ h: 12 + index, code: 1, temperature: 17 + index })),
  jours: Array.from({ length: 5 }, (_, index) => ({
    date: `2026-12-0${index + 1}`, code: 1, min: 12, max: 19 + index,
  })),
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
  const viewport = {
    width: Number(process.env.IPORTAIL_LARGEUR ?? 1280),
    height: Number(process.env.IPORTAIL_HAUTEUR ?? 900),
  };
  const colorScheme = process.env.IPORTAIL_THEME ?? 'light';
  const page = await navigateur.newPage({ viewport, colorScheme,
    reducedMotion: geometrie || aChaud ? 'reduce' : 'no-preference',
    serviceWorkers: geometrie || aChaud ? 'block' : 'allow',
  });
  if (aChaud) await page.clock.install({ time: new Date('2026-12-04T12:00:00Z') });
  const reponse = (route, json) => route.fulfill({
    json, headers: { 'X-Releve-Age': '300', 'X-Releve-Cycle': '600' },
  });
  const sourcesNonSimulees = new Set();
  let phase = phasesAExecuter[0];
  const requetesEditoriales = new Map();
  const historique = [];
  let maintenant = aChaud ? Date.parse('2026-12-04T12:00:00Z') : Date.now();
  const preparerReponsesEditoriales = () => creerReponsesWidgetsEditoriaux({
    maintenant, panne: phase === 'panne', reprise: phase === 'reprise' || phase === 'ancien',
  });
  let reponsesEditoriales = preparerReponsesEditoriales();
  if (geometrie || aChaud) {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origine) return route.abort();
      const reponseEditoriale = reponsesEditoriales(url, route.request().method());
      if (reponseEditoriale) {
        requetesEditoriales.set(url.pathname, reponseEditoriale.status);
        const age = aChaud ? (phase === 'ancien' ? '330' : '180') : '300';
        const cycle = aChaud ? '120' : '600';
        if (aChaud) historique.push({ chemin: url.pathname, statut: reponseEditoriale.status,
          age: reponseEditoriale.status === 200 ? Number(age) : null });
        return route.fulfill({
          ...reponseEditoriale,
          headers: reponseEditoriale.status === 200
            ? { ...reponseEditoriale.headers, 'X-Releve-Age': age, 'X-Releve-Cycle': cycle }
            : reponseEditoriale.headers,
        });
      }
      if (route.request().method() === 'GET' && /^(?:\/admin\/api\/prive\/|\/api\/(?:meteo|medias|widget|vitrine|sorties|actualites)(?:\/|$))/.test(url.pathname)) {
        sourcesNonSimulees.add(url.pathname);
        return route.fulfill({ status: 503, json: { erreur: 'Source non simulée' } });
      }
      return route.continue();
    });
  }
  if (geometrie && !editoriauxSeuls) {
    for (const [ressource, nom, unite, valeurs] of [
      ['cpu', 'CPU', '%', [21, 63]],
      ['disques', 'Disque témoin', 'o/s', [640_000, 2_500_000]],
    ]) {
      await page.route(url => url.origin === origine && url.pathname === `/admin/api/prive/supervision/${ressource}`
        && url.searchParams.get('fenetre') === '24h', route => {
        hits.push(`supervision-${ressource}`);
        const fin = Date.now() - 300_000;
        return reponse(route, {
          nomServeur: 'Hôte de test', dateDernierReleve: fin,
          series: [{ nom, unite }],
          points: valeurs.map((valeur, index) => ({ date: fin + (index - 1) * 300_000, valeurs: [valeur] })),
        });
      });
    }
  }
  page.setDefaultTimeout(7_000);
  const erreurs = [];
  page.on('pageerror', erreur => erreurs.push(erreur.message));
  await page.route('**/admin/api/prive/conteneurs', route => {
    hits.push('conteneurs');
    return reponse(route, { elements: listeConteneurs, demo: false });
  });
  // Relevé suivant différé (#685) : l’aperçu garde le dernier relevé jusqu’à l’arrivée du nouveau.
  let resumeDiffere = null;
  // Cycle réel de la santé des conteneurs dans le navigateur : la plus longue des deux bornes partagées.
  const cadenceSante = Math.max(minimumSource('/admin/api/prive/conteneurs-resume'), CADENCES.rapide);
  let derniereLectureSante = 0;
  const datesSante = [];
  await page.route('**/admin/api/prive/conteneurs-resume', async route => {
    hits.push('conteneurs-resume');
    datesSante.push(Date.now());
    derniereLectureSante = Date.now();
    if (resumeDiffere) {
      const { attente, recue, elements: suivants } = resumeDiffere;
      recue.resolve();
      await attente;
      return reponse(route, { elements: suivants, nomServeur: 'Hôte de santé fictif' });
    }
    return reponse(route, { elements, nomServeur: 'Hôte de santé fictif' });
  });
  await page.route('**/admin/api/prive/service/qbittorrent', route =>
    route.fulfill({ json: { demo: false, valeurs: valeursQbit, torrents: [] } }));

  await page.route('**/api/meteo', route => {
    hits.push('meteo');
    if (meteoDemo) {
      meteoDemoLue = true;
      return route.fulfill({ json: { ...meteoFixture, ville: 'Source de démonstration', temperature: 99, demo: true } });
    }
    return reponse(route, meteoFixture);
  });
  await page.route('**/admin/api/prive/widget/disques/nexus*', route => {
    hits.push('disques-nexus');
    return reponse(route, disquesFixture);
  });
  await page.route('**/admin/api/prive/serveur/synology', route => {
    hits.push('synology-resume');
    return reponse(route, { demo: false, mesures: [{ libelle: 'Processeur', valeur: 37, unite: '%' }] });
  });
  await page.route('**/admin/api/prive/serveur/synology/baies', route => {
    hits.push('synology-baies');
    return reponse(route, { nom: 'NAS de test', demo: false, disques: [
      { position: 2, etat: 'attention', modele: 'Disque témoin', temperature: 36 },
    ] });
  });
  await page.route('**/admin/api/prive/service/xbox', route => {
    hits.push('xbox');
    return reponse(route, { demo: false, pseudo: 'Profil de la source', valeurs: [{ libelle: 'Gamerscore', valeur: 731 }] });
  });
  await page.route('**/admin/api/prive/service/playstation', route => route.fulfill({ json: {
    demo: true, pseudo: 'Profil inventé par la source', valeurs: [{ libelle: 'Statut', valeur: 'En ligne' }],
  } }));
  // Machine lente (CI Linux) : IPORTAIL_RALENTI=4 ralentit le processeur de Chromium d'un facteur 4.
  if (process.env.IPORTAIL_RALENTI && nomMoteur === 'chromium') {
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.IPORTAIL_RALENTI) });
  }
  await page.goto(origine);
  await page.evaluate(async motDePasse => {
    await fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilisateur: 'fixture-conteneurs', motDePasse }) });
    sessionStorage.setItem('nexus-privees', '1');
  }, motDePasse);
  async function chargerAccueil(charger) {
    const inventaire = geometrie ? page.waitForResponse(reponse => {
      return new URL(reponse.url()).pathname === '/admin/api/prive/conteneurs' && reponse.ok();
    }, { timeout: 15_000 }).then(reponse => reponse.finished(), erreur => erreur) : null;
    await charger();
    await page.locator('body.session-ouverte').waitFor();
    return { inventaire };
  }
  let { inventaire } = await chargerAccueil(() => page.goto(origine));
  if (aChaud) {
    const section = page.locator('#pages [data-page-id="page-2"].privee');
    const cible = await section.getAttribute('data-p');
    await page.locator(`#points [data-page-cible="${cible}"]`).click();
    const placement = id => section.locator(`.carte[data-id="${id}"]`);
    const actualites = placement('actualites-fixture');
    const plex = placement('recents');
    const article = actualites.locator('.actu-titre').first();
    const ajout = plex.locator('.piste figcaption strong').first();
    const erreurActualites = actualites.getByText('Actualités indisponibles', { exact: true });
    const erreurPlex = plex.getByText('Indisponible pour le moment', { exact: true });
    const pied = (carte, contenu) => carte.locator(':scope > .widget-releve').filter({ hasText: contenu });
    const avancer = async (suivante, delai) => {
      phase = suivante;
      reponsesEditoriales = preparerReponsesEditoriales();
      await page.clock.fastForward(delai);
    };

    await article.filter({ hasText: /^Éclairage des quais/ }).waitFor();
    await ajout.filter({ hasText: /^Échos du littoral/ }).waitFor();
    await pied(actualites, /^3 min$/).waitFor({ state: 'attached' });
    assert.equal(await pied(actualites, /^3 min$/).isVisible(), false, 'Actualités masque son pied de collecte');
    await pied(plex, /^3 min$/).waitFor();
    // Actualités borne le cycle commun de la recette à 120 s. Un échec double le délai de reprise.
    await avancer('panne', 121_000);
    await erreurActualites.waitFor();
    await erreurPlex.waitFor();
    assert.equal(await article.count(), 0, 'Actualités retire les articles après un 503 terminal');
    await ajout.filter({ hasText: /^Échos du littoral/ }).waitFor();
    await pied(plex, /^Indisponible$/).waitFor();
    await avancer('reprise', 241_000);
    await article.filter({ hasText: /^Retour de collecte · Éclairage des quais/ }).waitFor();
    await ajout.filter({ hasText: /^Retour de collecte · Échos du littoral/ }).waitFor();
    await erreurActualites.waitFor({ state: 'hidden' });
    await erreurPlex.waitFor({ state: 'hidden' });
    await pied(actualites, /^3 min$/).waitFor({ state: 'attached' });
    assert.equal(await pied(actualites, /^3 min$/).isVisible(), false, 'Actualités masque son pied de collecte');
    await pied(plex, /^3 min$/).waitFor();
    await avancer('ancien', 121_000);
    await pied(actualites, /^6 min$/).waitFor({ state: 'attached' });
    assert.equal(await pied(actualites, /^6 min$/).isVisible(), false, 'Actualités masque son pied de collecte');
    await pied(plex, /^6 min$/).waitFor();
    assert.match(await pied(actualites, /^6 min$/).getAttribute('aria-label'), /6 min/);
    await article.filter({ hasText: /^Retour de collecte · Éclairage des quais/ }).waitFor();
    await ajout.filter({ hasText: /^Retour de collecte · Échos du littoral/ }).waitFor();
    assert.equal(await erreurActualites.isVisible(), false);
    assert.equal(await erreurPlex.isVisible(), false);
    for (const chemin of ['/admin/api/prive/actualites', '/admin/api/prive/medias/recents']) {
      assert.deepEqual(historique.filter(lecture => lecture.chemin === chemin).map(({ statut, age }) => [statut, age]),
        [[200, 180], [503, null], [200, 180], [200, 330]], chemin);
    }
    console.log(JSON.stringify({ nomMoteur, viewport, colorScheme, placements: 2, format: '4×4', historique }));
  } else if (geometrie) {
    const echecs = [];
    for (const etape of phasesAExecuter) {
      if (etape !== phase) {
        phase = etape;
        requetesEditoriales.clear();
        // Le rechargement élimine le cache en mémoire du portail entre les phases.
        maintenant = Date.now();
        reponsesEditoriales = preparerReponsesEditoriales();
        ({ inventaire } = await chargerAccueil(() => page.reload()));
      }
      try {
        await verifierGeometrieWidgets({ page, viewport, colorScheme, nomMoteur, hits, sourcesNonSimulees,
          inventaire, disposition, editoriauxSeuls, phase, requetesEditoriales, maintenant });
      } catch (erreur) {
        echecs.push(erreur);
        console.error(`Phase ${phase}`, erreur);
      }
    }
    assert.equal(echecs.length, 0, 'aucune phase de géométrie en échec');
  } else {
    await page.locator('#points button.point:not(.nouvelle)').nth(2).click();
    await page.locator('#cadenas').click();
    await page.locator('.menu-pinceau').waitFor({ state: 'visible' });
    await page.locator('.menu-pinceau').click();
    await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();

    const panneau = page.locator('#panneau');
    // Grande feuille (≥ 761 px) : liste et détail côte à côte. Sinon le détail remplace la liste, avec un bouton de retour.
    const lateral = viewport.width >= 761;
    const retourListe = panneau.getByRole('button', { name: 'Retour aux widgets', exact: true });
    const revenirALaListe = async () => { if (!lateral && await retourListe.count()) await retourListe.click(); };
    const ouvrirGroupe = async nom => {
      await revenirALaListe();
      await panneau.getByRole('button', { name: nom, exact: typeof nom === 'string' }).click();
    };
    await ouvrirGroupe('Conteneurs : 2 widgets');
    const slides = panneau.locator('.galerie-slide');
    assert.equal(await slides.count(), 5, 'la galerie expose un format Conteneurs et quatre formats Santé des conteneurs');
    const piste = panneau.locator('.galerie-piste');
    await piste.evaluate((element) => element.scrollTo({ left: element.clientWidth, behavior: 'instant' }));
    const actif = panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-widget-apercu');
    await actif.getByText('13 / 13', { exact: true }).waitFor({ timeout: 7_000 });
    assert.deepEqual(hits.filter(hit => hit === 'conteneurs-resume').length, 1,
      'la lecture partagée des quatre formats santé ne démarre qu’une fois');

    const choisirTaille = async (taille, attente, texte = false) => {
      await panneau.getByRole('button', { name: 'Taille ' + taille, exact: true }).click();
      // Le défilement du carrousel est animé : on attend la carte du format demandé, pas celle qui s’efface.
      await panneau.locator(`.galerie-slide[aria-hidden="false"][aria-label*="· ${taille} ·"]`).waitFor();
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
    // Balayage rapide des quatre formats, aller-retour : toujours la même lecture partagée, jamais de rafale.
    const balayer = async (pause = 0) => {
      const avant = datesSante.length;
      for (const taille of ['Petit', 'Moyen', 'Grand', 'Énorme', 'Grand', 'Moyen', 'Petit']) {
        await panneau.getByRole('button', { name: 'Taille ' + taille, exact: true }).click();
        if (pause) await page.waitForTimeout(pause);
      }
      await panneau.locator('.galerie-slide[aria-hidden="false"][aria-label*="· Petit ·"] .galerie-widget-apercu')
        .getByText('13 / 13', { exact: true }).waitFor();
      // Le relevé partagé expire à la cadence de la source : sur une machine lente, une lecture pendant le balayage est donc
      // légitime. Ce qui est interdit, c’est une lecture plus rapprochée que la cadence, soit une rafale due aux formats.
      const lectures = datesSante.slice(avant - 1);
      return lectures.slice(1).map((date, i) => date - lectures[i]);
    };
    const verifierSansRafale = ecarts => {
      if (ecarts.length) console.log('Relevés pendant le balayage (ms depuis le précédent, cadence ' + cadenceSante + ') :', ecarts);
      assert.ok(ecarts.every(ecart => ecart >= cadenceSante - 100),
        `balayer les formats ne relance aucune lecture plus rapprochée que la cadence : ${ecarts}`);
    };
    verifierSansRafale(await balayer());
    // Balayage lent (machine lente) : il dure plus que la cadence, donc le relevé expire et l’aperçu affiché le renouvelle.
    // Les lectures restent espacées d’au moins une cadence : une par cycle partagé, jamais une par format.
    const ecartsLent = await balayer(1_800);
    assert.ok(ecartsLent.length >= 1, 'un balayage plus long que la cadence renouvelle le relevé');
    verifierSansRafale(ecartsLent);
    // Quitter le groupe pendant qu’un défilement du carrousel est en attente : l’ancienne galerie ne doit pas effacer
    // l’aperçu de la suivante (événement de défilement traité après le changement de groupe, fréquent sur une machine lente).
    await panneau.locator('.galerie-piste').evaluate(piste => {
      piste.dispatchEvent(new Event('scroll'));
      document.querySelector('#panneau .ajout-retour')?.click();
      [...document.querySelectorAll('#panneau .galerie-ligne')].find(ligne => ligne.getAttribute('aria-label').startsWith('Xbox :')).click();
    });

    await actif.getByText('Profil de la source', { exact: true }).waitFor();
    assert.ok(hits.includes('xbox'), 'le profil Xbox provient de la route du compte');
    for (const taille of ['Moyen', 'Grand', 'Énorme']) {
      await choisirTaille(taille, '731', true);
      assert.doesNotMatch(await actif.innerText(), /démo|circuit nocturne/i);
    }
    await ouvrirGroupe(/^PlayStation :/);
    const slideConsole = panneau.locator('.galerie-slide[aria-hidden="false"]');
    await slideConsole.locator('[role=status]').filter({ hasText: /^Source non configurée$/ }).waitFor();
    assert.doesNotMatch(await slideConsole.innerText(), /inventé|joueur de démo|circuit nocturne/i,
      'la galerie écarte aussi une démonstration renvoyée par une API');
    await ouvrirGroupe(/^Météo :/);
    const slideMeteo = panneau.locator('.galerie-slide[aria-hidden="false"]');
    await slideMeteo.locator('.m-temp').filter({ hasText: '17°' }).waitFor();
    assert.ok(hits.includes('meteo'), 'la Météo de la galerie lit une réponse identifiable de sa source');
    assert.equal(await slideMeteo.locator('.m-ville-nom').innerText(), 'Paris');
    await ouvrirGroupe(/^Disques :/);
    const slideDisques = panneau.locator('.galerie-slide[aria-hidden="false"]');
    await slideDisques.locator('.baies .baie').nth(7).waitFor();
    assert.equal(await slideDisques.locator('.baies .baie').count(), 8, 'les huit baies sont rendues');
    assert.match(await slideDisques.locator('.baies .baie').nth(7).getAttribute('aria-label'), /Erreur/,
      'la baie fictive en panne reste identifiable au clavier');
    assert.ok(hits.includes('disques-nexus'), 'les baies du widget Disques proviennent de sa route privée avec des données fictives');

    // Depuis #712, la variante « Disques Synology » n’est plus proposée ici : le groupe Synology a son propre widget Disques.
    // Depuis #753, le groupe propose les disques du serveur puis la santé SMART, et rien d’autre.
    assert.deepEqual([...new Set(await panneau.locator('.galerie-slide .galerie-nom').allTextContents())], ['Serveur - État des disques', 'Santé des disques'],
      'le groupe Disques ne propose que les disques du serveur et leur santé SMART');
    assert.equal(await panneau.locator('.galerie-slide').filter({ hasText: 'Disques Synology' }).count(), 0);

    await ouvrirGroupe(/^Synology :/);
    const resumeNas = slideDisques.locator('[data-variante="synology-resume"]');
    await resumeNas.locator('dd').filter({ hasText: /37\s*%/ }).waitFor();
    assert.ok(hits.includes('synology-resume'), 'le résumé du NAS affiche les mesures de sa propre route');

    // Clavier et retour du focus. Téléphone : le retour rend le focus à la ligne du groupe quitté. Grande feuille : Entrée sur une ligne
    // change le détail sans quitter la ligne.
    if (lateral) {
      const ligneXbox = panneau.getByRole('button', { name: /^Xbox :/ });
      await ligneXbox.focus();
      await page.keyboard.press('Enter');
      await panneau.locator('.galerie-slide[aria-hidden="false"]').getByText('Profil de la source', { exact: true }).waitFor();
      assert.equal(await ligneXbox.getAttribute('aria-current'), 'true');
      assert.equal(await ligneXbox.evaluate(n => n === document.activeElement), true, 'la ligne choisie au clavier garde le focus');
    } else {
      await retourListe.waitFor();
      await retourListe.focus();
      await page.keyboard.press('Enter');
      const ligneSynology = panneau.getByRole('button', { name: /^Synology :/ });
      await ligneSynology.waitFor();
      assert.equal(await ligneSynology.evaluate(n => n === document.activeElement), true, 'le retour rend le focus au groupe quitté');
      await page.keyboard.press('Enter');
      await panneau.locator('.galerie-titre').waitFor();
      assert.equal(await panneau.locator('.galerie-titre').evaluate(n => n === document.activeElement), true, 'le détail reçoit le focus');
    }
    await panneau.getByRole('button', { name: 'Fermer' }).focus();
    await page.keyboard.press('Enter');
    await panneau.waitFor({ state: 'hidden' });
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'la fermeture au clavier ne laisse pas le focus sur la page vide');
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
    await ouvrirGroupe(/^Météo :/);
    const slideMeteoDemo = panneau.locator('.galerie-slide[aria-hidden="false"]');
    await slideMeteoDemo.locator('[role=status]').filter({ hasText: /^Source non configurée$/ }).waitFor();
    assert.ok(meteoDemoLue, 'la fixture de démonstration a bien été demandée');
    assert.doesNotMatch(await slideMeteoDemo.innerText(), /Source de démonstration|99°/,
      'la Météo de démonstration est écartée sans exposer de fausses valeurs');
    meteoDemo = false;

    // Échéance observable : un cycle complet s’est écoulé depuis la dernière lecture reçue par la source fictive,
    // et, pour vérifier une absence de lecture, depuis l’action elle-même.
    const attendreCycleSante = (depuis = 0) => page.waitForFunction(fin => Date.now() >= fin,
      Math.max(derniereLectureSante, depuis) + cadenceSante + 250, { timeout: cadenceSante * 2 + 1_000 });
    await revenirALaListe();
    const lignesActuelles = panneau.locator('.galerie-ligne');
    const nomsActuels = await lignesActuelles.allTextContents();
    const autreGroupe = nomsActuels.findIndex(nom => !nom.includes('Conteneurs'));
    assert.notEqual(autreGroupe, -1, 'un autre groupe permet de vérifier le nettoyage');
    const lecturesAvantChangement = hits.filter(hit => hit === 'conteneurs-resume').length;
    await lignesActuelles.nth(autreGroupe).click();
    await attendreCycleSante(Date.now());
    assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, lecturesAvantChangement,
      'changer de groupe arrête toute nouvelle lecture de l’aperçu conteneurs');

    const groupeConteneurs = nomsActuels.findIndex(nom => nom.includes('Conteneurs'));
    const apercuSante = panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-widget-apercu');
    const lecturesSante = () => hits.filter(hit => hit === 'conteneurs-resume').length;
    const ouvrirSantePetit = async () => {
      await revenirALaListe();
      await lignesActuelles.nth(groupeConteneurs).click();
      await panneau.locator('.galerie-piste').evaluate(element => element.scrollTo({ left: element.clientWidth, behavior: 'instant' }));
    };
    await ouvrirSantePetit();
    await apercuSante.getByText('13 / 13', { exact: true }).waitFor({ timeout: 7_000 });

    // #685 : au retour sur l’aperçu, le dernier relevé s’affiche aussitôt, pendant que le suivant est demandé à la source.
    await revenirALaListe();
    await lignesActuelles.nth(autreGroupe).click();
    // La source est due au retour : sans le correctif, l’aperçu attendrait la lecture différée sur « Chargement… ».
    await attendreCycleSante();
    const liberation = Promise.withResolvers(), recue = Promise.withResolvers();
    resumeDiffere = { attente: liberation.promise, recue,
      elements: elements.map((conteneur, index) => index === 4 ? { ...conteneur, etat: 'exited' } : conteneur) };
    try {
      const lecturesAvantRetour = lecturesSante();
      await ouvrirSantePetit();
      await apercuSante.getByText('13 / 13', { exact: true }).waitFor({ timeout: 2_000 });
      const delaiLecture = Promise.withResolvers();
      const garde = setTimeout(() => delaiLecture.reject(new Error('aucune lecture du relevé suivant')), cadenceSante * 2);
      try { await Promise.race([recue.promise, delaiLecture.promise]); } finally { clearTimeout(garde); }
      assert.equal(lecturesSante(), lecturesAvantRetour + 1, 'le retour sur l’aperçu demande un seul nouveau relevé');
      assert.equal(await apercuSante.getByText('13 / 13', { exact: true }).isVisible(), true,
        'le dernier relevé reste affiché pendant la lecture différée');
      assert.equal(await panneau.locator('.galerie-slide[aria-hidden="false"] .galerie-etat-source:not([hidden])').count(), 0);
      liberation.resolve();
      await apercuSante.getByText('12 / 13', { exact: true }).waitFor({ timeout: 7_000 });
    } finally {
      // Une assertion en échec ne doit pas laisser la source fictive suspendue pour la suite du fichier.
      liberation.resolve();
      resumeDiffere = null;
    }
    const lecturesAvantFermeture = hits.filter(hit => hit === 'conteneurs-resume').length;
    await panneau.getByRole('button', { name: 'Fermer' }).click();
    await attendreCycleSante(Date.now());
    assert.equal(hits.filter(hit => hit === 'conteneurs-resume').length, lecturesAvantFermeture,
      'fermer le panneau arrête les lectures de l’aperçu');

    const idPage = 'page-3-suite';
    const bureau = page.locator(`[data-page-id="${idPage}"]`);
    const ouvrirPage = async () => {
      const index = await bureau.getAttribute('data-p');
      await page.locator(`#points button[data-page-cible="${index}"]`).click();
    };
    await ouvrirPage();
    await page.locator('.menu-pinceau').click();
    await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
    const ajouter = async cartePlacee => {
      assert.equal(await cartePlacee.count(), 0, 'la carte est absente de la page avant l’ajout');
      await panneau.getByRole('button', { name: 'Ajouter le widget', exact: true }).click();
      // L’ajout d’un conteneur reconstruit la galerie et remplace son message de statut.
      await cartePlacee.waitFor({ state: 'attached' });
      const id = await cartePlacee.getAttribute('data-id');
      assert.ok(id, 'la carte placée a un identifiant dans la disposition');
      return id;
    };
    // Les cartes hors écran ne lisent leur source qu’une fois visibles (téléphone : la page est plus haute que l’écran).
    const releverSante = async carte => {
      await carte.waitFor({ state: 'attached' });
      await carte.evaluate(n => n.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await carte.getByText('Hôte de santé fictif - Conteneurs', { exact: true }).waitFor();
      const lignes = carte.locator('.sante-liste li');
      await lignes.first().getByText('fixture-conteneur-1 · Sain', { exact: true }).waitFor();
      await lignes.first().getByText('Âge : 1 h', { exact: true }).waitFor();
      await lignes.nth(12).waitFor();
      const releve = await lignes.allTextContents();
      assert.equal(releve.length, 13);
      return { titre: await carte.locator('h3').textContent(), releve };
    };
    const releverQbit = async carte => {
      await carte.waitFor({ state: 'attached' });
      await carte.evaluate(n => n.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const cpu = carte.locator('.mesures-conteneur .metrique-cpu');
      const debit = carte.locator('.liste-api .metrique');
      await cpu.getByText('47 %', { exact: true }).waitFor();
      await debit.getByText('734 Ko/s', { exact: true }).waitFor();
      assert.equal(await debit.locator('.lib').textContent(), 'Débit descendant');
      return {
        titre: await carte.locator('h3').textContent(),
        docker: await carte.locator('.mesures-conteneur .metrique').allTextContents(),
        service: await debit.allTextContents(),
      };
    };
    await ouvrirGroupe('Conteneurs : 2 widgets');
    await panneau.getByRole('button', { name: 'Widget suivant' }).click();
    await choisirTaille('Énorme', '.sante-liste li:nth-child(13)');
    const sante = await releverSante(actif.locator('.sante-conteneurs'));
    const idSante = await ajouter(bureau.locator('.sante-conteneurs[data-type="widget"]'));

    await ouvrirGroupe(/^qBittorrent :/);
    await choisirTaille('Grand', '.liste-api');
    const qbit = await releverQbit(actif.locator('.conteneur'));
    const idQbit = await ajouter(bureau.locator('.conteneur[data-type="widget"][data-id^="ctr-qbittorrent"]'));
    await panneau.getByRole('button', { name: 'Fermer', exact: true }).click();

    const sauvegarde = page.waitForResponse(r =>
      r.url() === origine + '/admin/api/disposition' && r.request().method() === 'PUT');
    await page.locator('#barre').getByRole('button', { name: 'Terminé', exact: true }).click();
    const reponse = await sauvegarde;
    assert.equal(reponse.status(), 200, 'la disposition est enregistrée par le parcours ordinaire');
    const enregistree = await reponse.json();
    const placements = enregistree.pages.find(p => p.id === idPage).elements.filter(e => e.type === 'widget');
    const santePlacee = placements.find(e => e.id === idSante);
    const qbitPlace = placements.find(e => e.id === idQbit);
    assert.deepEqual([santePlacee?.w, santePlacee?.h], [4, 6]);
    assert.deepEqual([qbitPlace?.w, qbitPlace?.h], [4, 4]);
    assert.equal(enregistree.widgets[idSante].type, 'prive-conteneurs-sante');
    assert.equal(enregistree.widgets[idQbit].type, 'prive-conteneur');
    assert.equal(enregistree.widgets[idQbit].config.conteneur, 'qbittorrent');
    assert.equal(enregistree.widgets[idQbit].config.service, 'qbittorrent');

    await page.locator('#barre').waitFor({ state: 'detached' });
    await page.reload();
    await page.locator('body.session-ouverte').waitFor();
    await ouvrirPage();
    const surBureau = id => bureau.locator(`[data-id="${id}"]`);
    assert.deepEqual(await releverSante(surBureau(idSante)), sante, 'la Santé placée affiche le même relevé');
    assert.deepEqual(await releverQbit(surBureau(idQbit)), qbit, 'le conteneur placé affiche les mêmes mesures Docker et API');
  }
  assert.deepEqual(erreurs, [], 'aucune erreur navigateur');

  assert.equal((await fetch(publique + '/admin/api/prive/conteneurs-resume')).status, 404,
    'le rôle public ne reçoit pas les données privées de conteneurs');
  if (!geometrie && !aChaud) console.log('OK · sources de la galerie et parité après placement et rechargement pour Santé des conteneurs et qBittorrent.');
} finally {
  await navigateur.close();
  await Promise.all([new Promise(resolve => application.admin.close(resolve)), new Promise(resolve => application.publique.close(resolve))]);
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
