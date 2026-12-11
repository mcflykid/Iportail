// Recette navigateur de l’app Musique (#704), sur un faux serveur Plex (sons et jaquettes fictifs générés) :
// PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [MOTEURS=chromium|webkit] [CAPTURES=/dossier/hors/depot] node modules/musique/tests/lecteur-rendu.mjs
// Parcours : artistes → albums → titres → lecture, pause, reprise, piste active et progression ; bibliothèque vide ;
// interruption puis « Reprendre » ; écoute d’un visiteur sans compte, permise sans réglage ; clavier (bureau) et toucher (téléphone, iPad) ; clair et sombre ; Chromium et WebKit.
// Toujours muette : sons fictifs silencieux et lecteurs en sourdine.
// Le jeton Plex ne doit apparaître dans aucune réponse reçue par le navigateur ni dans la page.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
import { demarrerPlexFictif, JETON } from './plex-fictif.mjs';

const { playwright: PLAYWRIGHT } = await exigerNavigateur('Musique', { playwright: true });
const { chromium, webkit, expect } = PLAYWRIGHT;
const captures = process.env.CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const ECRANS = [
  { nom: 'telephone', viewport: { width: 390, height: 844 }, toucher: true },
  { nom: 'ipad-portrait', viewport: { width: 834, height: 1194 }, toucher: true },
  { nom: 'ipad', viewport: { width: 1194, height: 834 }, toucher: true },
  { nom: 'bureau', viewport: { width: 1440, height: 900 }, toucher: false },
];

// Cibles visibles de moins de 44 px (curseur de position excepté : il occupe toute la largeur).
const petites = (fenetre) => fenetre.locator(':is(.mus-entete, .mus-corps) :is(button, input[type="search"]):visible').evaluateAll((noeuds) => noeuds.map((n) => {
  const { width, height } = n.getBoundingClientRect();
  return { cible: n.getAttribute('aria-label') ?? n.textContent.trim(), width: Math.round(width), height: Math.round(height) };
}).filter(({ width, height }) => width < 44 || height < 44));

// Page de recette : muette, erreurs et fuites du jeton relevées.
async function preparer(contexte, erreurs, fuites) {
  const page = await contexte.newPage();
  // Aucun son sur le poste : tout lecteur créé par la page est muet (les sons fictifs sont déjà silencieux).
  await page.addInitScript(() => {
    const jouer = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() { this.muted = true; this.volume = 0; return jouer.call(this); };
  });
  page.on('pageerror', (erreur) => erreurs.push(erreur.stack ?? erreur.message));
  page.on('response', async (reponse) => {
    const entetes = JSON.stringify(reponse.headers());
    if (entetes.includes(JETON) || reponse.url().includes(JETON)) fuites.push(reponse.url());
    if (/json|javascript|html|css/.test(reponse.headers()['content-type'] ?? '')) {
      const texte = await reponse.text().catch(() => '');
      if (texte.includes(JETON)) fuites.push(reponse.url());
    }
  });
  return page;
}

// Voie commune d’ouverture des apps (mêmes contrôles d’accès que l’accueil), répétée tant que le portail charge.
async function ouvrirMusique(page) {
  const fenetre = page.locator('.musique-fenetre[open]');
  await expect(async () => {
    await page.evaluate(() => dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'musique' } })));
    await expect(fenetre).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  return fenetre;
}

// Widget (#887) : derniers albums au repos, ouverture d’un album, puis commandes pendant l’écoute.
async function widget({ navigateur, ecran, theme, origine, etiquette }) {
  const session = application.auth.creerSession();
  const contexte = await navigateur.newContext({ viewport: ecran.viewport, colorScheme: theme, hasTouch: ecran.toucher, reducedMotion: 'reduce' });
  try {
    await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
    await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
    const erreurs = [], fuites = [];
    const page = await preparer(contexte, erreurs, fuites);
    const activer = (cible) => ecran.toucher ? cible.tap() : cible.click();
    const photo = async (nom) => { if (captures) await page.screenshot({ path: join(captures, `${navigateur.browserType().name()}-${ecran.nom}-${theme}-${nom}.png`) }); };
    await page.goto(origine + '/admin/');
    const carte = (taille) => page.locator(`#pages .carte[data-systeme="musique"][data-format="${taille}"]`);
    const [grand, moyen, petit] = ['grand', 'moyen', 'petit'].map(carte);
    const audio = page.locator('audio.mus-audio');
    const fenetre = page.locator('.musique-fenetre[open]');
    // Aucun élément visible ne sort de sa carte.
    const debordements = async () => (await Promise.all([grand, moyen, petit].map((c) => c.evaluate((n) => {
      const cadre = n.getBoundingClientRect();
      return [...n.querySelectorAll('*')].filter((e) => e.checkVisibility() && !e.closest('svg') && getComputedStyle(e, '::after').content === 'none')
        .filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.bottom > cadre.bottom + 1 || r.right > cadre.right + 1 || r.left < cadre.left - 1); })
        .map((e) => n.dataset.format + ' ' + (e.getAttribute('class') ?? e.tagName));
    })))).flat().slice(0, 6);

    await expect(grand.locator('.piste figure')).toHaveCount(3, { timeout: 20_000 });
    await expect(moyen.locator('.piste figure')).toHaveCount(3);
    await expect(petit.locator('.piste figure')).toHaveCount(1);
    await expect(grand.locator('img').first()).toHaveJSProperty('naturalWidth', 64);
    const premierAlbum = await petit.locator('.piste figcaption strong').textContent();
    await activer(petit.getByRole('button', { name: 'Albums suivants' }));
    await expect(petit.locator('.piste figcaption strong')).not.toHaveText(premierAlbum);
    await expect(petit.locator('.piste img')).toHaveJSProperty('naturalWidth', 64);
    await expect(fenetre).toHaveCount(0);
    await photo('7-widget-repos');
    assert.deepEqual(await debordements(), [], `${etiquette} : le widget au repos déborde`);

    // Toucher une pochette (ou Entrée) ouvre l’album dans l’app.
    const tuile = grand.getByRole('button', { name: /Ouvrir l’album Nuit de démonstration/ });
    if (ecran.toucher) await activer(tuile); else await tuile.press('Enter');
    await expect(fenetre.locator('.mus-album[data-album][aria-pressed="true"]')).toContainText('Nuit de démonstration');
    await expect(fenetre.locator('.mus-titres')).toContainText('Coda imaginaire');
    await page.keyboard.press('Escape');
    await expect(fenetre).toHaveCount(0);

    // « Lecture aléatoire » : la musique démarre sans ouvrir l’app, les trois tailles montrent le titre en cours.
    const hasard = grand.getByRole('button', { name: 'Lecture aléatoire' });
    if (ecran.toucher) await activer(hasard); else await hasard.press('Enter');
    await expect.poll(() => audio.evaluate((a) => !a.paused && a.currentTime > 0.3), {
      timeout: 15_000, message: `${etiquette} : le flux public du widget doit avancer`,
    }).toBe(true);
    await expect(fenetre).toHaveCount(0);
    for (const c of [grand, moyen, petit]) await expect(c.locator('.mus-w-lecture')).toBeVisible();
    const enCours = await grand.locator('.mus-w-titre').textContent();
    await expect(moyen.locator('.mus-w-titre')).toHaveText(enCours);
    const melange = grand.getByRole('button', { name: 'Aléatoire activé' });
    await expect(melange).toHaveAttribute('aria-pressed', 'true');
    await expect(petit.locator('.mus-w-precedent, .mus-w-suivant').locator('visible=true')).toHaveCount(0);
    await photo('8-widget-lecture');
    assert.deepEqual(await debordements(), [], `${etiquette} : le widget en lecture déborde`);
    const pause = moyen.getByRole('button', { name: 'Pause' });
    if (ecran.toucher) await activer(pause); else await pause.press('Enter');
    await expect.poll(() => audio.evaluate((a) => a.paused)).toBe(true);
    await expect(petit.getByRole('button', { name: 'Lecture' })).toBeVisible();
    await activer(petit.getByRole('button', { name: 'Lecture' }));
    await expect.poll(() => audio.evaluate((a) => !a.paused)).toBe(true);
    const avant = await audio.evaluate((a) => a.currentSrc);
    // En aléatoire, le titre tiré en premier a toujours un suivant.
    await activer(moyen.getByRole('button', { name: 'Titre suivant' }));
    await expect.poll(() => audio.evaluate((a) => a.currentSrc)).not.toBe(avant);
    await expect(fenetre).toHaveCount(0);
    // Aléatoire désactivé depuis le widget (après « Suivant » : dans l’ordre d’origine, le titre en cours peut être le dernier).
    await activer(melange);
    await expect(grand.getByRole('button', { name: 'Aléatoire', exact: true })).toHaveAttribute('aria-pressed', 'false');
    // Cette page publique lance un flux visiteur, même en session. Le verrou ne coupe que les flux privés.
    await page.evaluate(() => dispatchEvent(new Event('fermer-editeur-verrou')));
    await expect(grand.locator('.mus-w-lecture')).toBeVisible();
    await expect.poll(() => audio.evaluate(a => new URL(a.currentSrc).pathname)).toMatch(/^\/api\/musique\/titres\//);
    // Une écoute ouverte depuis l’app en session reste invisible dans ces mêmes widgets, puis s’arrête au verrou.
    await ouvrirMusique(page);
    await activer(fenetre.getByRole('button', { name: 'Les Lucioles Fictives' }));
    await activer(fenetre.locator('.mus-titres [data-titre="301"]'));
    await expect.poll(() => audio.evaluate(a => !a.paused && a.currentSrc.includes('/admin/api/prive/musique/'))).toBe(true);
    await page.keyboard.press('Escape');
    for (const carte of [petit, moyen, grand]) {
      await expect(carte.locator('.mus-w-lecture')).toBeHidden();
      await expect(carte.locator('.mus-w-titre')).toBeEmpty();
    }
    await page.evaluate(() => dispatchEvent(new Event('fermer-editeur-verrou')));
    await expect.poll(() => audio.evaluate(a => a.paused && !a.getAttribute('src'))).toBe(true);
    await expect(grand.locator('.mus-w-lecture')).toBeHidden();
    await expect(grand.locator('.piste figure').first()).toBeVisible();
    assert.deepEqual(erreurs, [], `${etiquette} : erreurs de page (widget)`);
    assert.deepEqual(fuites, [], `${etiquette} : jeton reçu par le navigateur (widget)`);
  } finally { await contexte.close(); }
}

const plex = await demarrerPlexFictif();
const dossier = await mkdtemp(join(tmpdir(), 'iportail-musique-rendu-'));
const env = { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0', PLEX_URL: plex.url, PLEX_TOKEN: JETON };
let code;
// Disposition d’une nouvelle installation (l’icône Musique doit figurer sur l’accueil visiteur), plus le widget en trois tailles.
const disposition = JSON.parse(await readFile(fileURLToPath(new URL('../../../data/disposition.defaut.json', import.meta.url)), 'utf8'));
const WIDGETS = [['grand', 4, 4, 0, 2], ['moyen', 4, 2, 4, 2], ['petit', 2, 2, 8, 2]];
for (const [taille, w, h, col, lig] of WIDGETS) {
  disposition.widgets['musique-' + taille] = { type: 'musique', label: 'Musique', config: {} };
  disposition.pages[0].elements.push({ type: 'widget', id: 'musique-' + taille, col, lig, w, h });
}
const fichierDefaut = join(dossier, 'disposition-recette.json');
await writeFile(fichierDefaut, JSON.stringify(disposition));
const application = creerApplication({ dossierDonnees: dossier, env, modulesActifs: ['musique'], fichierDefaut,
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
// WebKit/GStreamer sous Linux omet Range au démarrage et identifie ses requêtes audio par Icy-MetaData.
// Le banc fournit cette première plage au vrai relais public, qui continue de refuser les GET sans plage en production.
if (process.platform === 'linux') application.admin.prependListener('request', (req) => {
  if (req.method === 'GET' && req.headers['icy-metadata'] === '1' && /^\/api\/musique\/titres\/[A-Za-z0-9_-]{22}\/flux$/.test(req.url)) {
    req.headers.range ??= 'bytes=0-';
  }
});
const resultats = [];
try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  const moteurs = process.env.MOTEURS === 'chromium' ? [chromium] : process.env.MOTEURS === 'webkit' ? [webkit] : [chromium, webkit];
  for (const moteur of moteurs) {
    // Un seul navigateur à la fois (poste partagé).
    const navigateur = await moteur.launch();
    try {
      for (const ecran of ECRANS) {
        for (const theme of ['light', 'dark']) {
          const etiquette = `${moteur.name()} ${ecran.nom} ${theme}`;
          const session = application.auth.creerSession();
          const contexte = await navigateur.newContext({ viewport: ecran.viewport, colorScheme: theme, hasTouch: ecran.toucher, reducedMotion: 'reduce' });
          try {
            await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
            const erreurs = [];
            const fuites = [];
            let sonore = false;
            const page = await preparer(contexte, erreurs, fuites);
            const activer = (cible) => ecran.toucher ? cible.tap() : cible.click();
            const photoDe = async (cible, etape) => { if (captures) await cible.screenshot({ path: join(captures, `${moteur.name()}-${ecran.nom}-${theme}-${etape}.png`) }); };
            const photo = (etape) => photoDe(page, etape);

            await page.goto(origine + '/admin/');
            await expect(page.locator('body.sombre')).toHaveCount(theme === 'dark' ? 1 : 0);
            const fenetre = page.locator('.musique-fenetre[open]');
            const ouvrir = () => ouvrirMusique(page);

            // 1. Bibliothèque vide : un message clair, aucune erreur.
            plex.vider(true);
            await ouvrir();
            await expect(fenetre.getByText('Aucun artiste dans la bibliothèque musicale.')).toBeVisible();
            await photo('0-vide');
            plex.vider(false);
            // « Actualiser » relit la bibliothèque sans fermer l’app.
            await activer(fenetre.getByRole('button', { name: 'Actualiser Musique' }));
            await expect(fenetre.locator('.mus-artistes > li > button')).toHaveCount(3);
            await page.keyboard.press('Escape');
            await expect(fenetre).toHaveCount(0);

            // 2. Artistes → albums → titres.
            await ouvrir();
            const artiste = fenetre.getByRole('button', { name: 'Les Lucioles Fictives' });
            await expect(artiste).toBeVisible();
            await expect(fenetre.locator('.mus-artistes > li > button')).toHaveCount(3);
            await expect(fenetre.locator('.mus-artistes')).not.toContainText('null');
            await photo('1-artistes');
            if (ecran.toucher) {
              // Recherche sans accent, au toucher.
              await fenetre.getByRole('searchbox', { name: 'Rechercher un artiste' }).fill('temoin');
              await expect(fenetre.locator('.mus-artistes > li > button')).toHaveCount(1);
              await fenetre.getByRole('searchbox', { name: 'Rechercher un artiste' }).fill('');
              await activer(artiste);
            } else {
              // Clavier : champ de recherche, flèches dans la liste, Entrée.
              await fenetre.getByRole('searchbox', { name: 'Rechercher un artiste' }).focus();
              // WebKit sur macOS : Tab saute les boutons (réglage Safari par défaut), Option+Tab les parcourt.
              await page.keyboard.press(moteur === webkit ? 'Alt+Tab' : 'Tab');
              await expect(fenetre.getByRole('button', { name: 'Ensemble Témoin' })).toBeFocused();
              await page.keyboard.press('ArrowDown');
              await expect(artiste).toBeFocused();
              await page.keyboard.press('Enter');
            }
            await expect(fenetre.getByRole('heading', { name: 'Les Lucioles Fictives' })).toBeVisible();
            await expect(fenetre.locator('.mus-album')).toHaveCount(2);
            const titres = fenetre.locator('.mus-titres button');
            await expect(titres).toHaveCount(3);
            await expect(fenetre.locator('.mus-album img').first()).toHaveJSProperty('complete', true);
            if (ecran.nom === 'telephone') await expect(fenetre.locator('.mus-laterale')).toBeHidden();
            await photo('2-album');

            // 3. Lecture : piste active, progression, pause, reprise.
            const premier = fenetre.locator('.mus-titres [data-titre="301"]');
            if (ecran.toucher) await activer(premier);
            else { await titres.first().focus(); await page.keyboard.press('Enter'); }
            // Le lecteur vit au niveau de la page (hors de la fenêtre) : la musique continue quand l’app est fermée.
            const audio = page.locator('audio.mus-audio');
            await expect.poll(() => audio.evaluate((a) => !a.paused && a.currentTime > 0.6), { timeout: 15_000 }).toBe(true);
            sonore ||= await audio.evaluate((a) => !a.muted || a.volume > 0);
            await expect(premier).toHaveAttribute('aria-current', 'true');
            await expect(premier).toHaveAccessibleName(/Premier signal.*en lecture/);
            await expect(fenetre.locator('.mus-album[data-album="201"] .mus-badge')).toBeVisible();
            await expect(fenetre.locator('.mus-lecteur-titre')).toHaveText('Premier signal');
            const curseur = fenetre.getByRole('slider', { name: 'Position dans le titre' });
            await expect(curseur).toBeEnabled();
            await expect.poll(async () => Number(await curseur.inputValue())).toBeGreaterThan(0);
            await expect(curseur).toHaveAttribute('aria-valuetext', /sur 6 secondes/);
            await photo('3-lecture');
            const bouton = fenetre.locator('.mus-commande-principale');
            await activer(bouton);
            await expect(bouton).toHaveAccessibleName('Lecture');
            await expect(premier).toHaveAccessibleName(/en pause/);
            const position = await audio.evaluate((a) => a.currentTime);
            await page.waitForTimeout(400);
            assert.equal(await audio.evaluate((a) => a.currentTime), position, `${etiquette} : la pause arrête la lecture`);
            await activer(bouton);
            await expect(bouton).toHaveAccessibleName('Pause');
            await expect.poll(() => audio.evaluate((a) => a.currentTime), { timeout: 10_000 }).toBeGreaterThan(position + 0.2);
            if (!ecran.toucher) {
              // Clavier : Espace hors d’un bouton met en pause ; Suivant passe au titre 2.
              await fenetre.locator('.mus-contenu').focus();
              await page.keyboard.press('Space');
              await expect(bouton).toHaveAccessibleName('Lecture');
              await fenetre.getByRole('button', { name: 'Titre suivant' }).press('Enter');
              await expect(fenetre.locator('.mus-titres [data-titre="302"]')).toHaveAttribute('aria-current', 'true');
            }

            // 4. Interruption : le flux tombe, « Reprendre la lecture » relance au même endroit.
            const flux = '**/admin/api/prive/musique/titres/303/flux';
            await page.route(flux, (route) => route.abort('connectionreset'));
            await activer(fenetre.locator('.mus-titres [data-titre="303"]'));
            const reprendre = fenetre.getByRole('button', { name: 'Reprendre la lecture' });
            await expect(reprendre).toBeVisible({ timeout: 15_000 });
            await expect(fenetre.locator('.mus-alerte')).toHaveText(/^Lecture interrompue/);
            await photo('4-interruption');
            await page.unroute(flux);
            await activer(reprendre);
            await expect(reprendre).toBeHidden();
            await expect.poll(() => audio.evaluate((a) => !a.paused && a.currentTime > 0.3), { timeout: 15_000 }).toBe(true);
            await expect(fenetre.locator('.mus-titres [data-titre="303"]')).toHaveAttribute('aria-current', 'true');

            // 5. Compact : retour nommé vers les artistes, focus rendu à l’artiste choisi.
            if (ecran.nom === 'telephone') {
              await activer(fenetre.locator('.mus-retour').and(fenetre.getByRole('button', { name: 'Retour aux artistes', exact: true })));
              await expect(artiste).toBeVisible();
              await expect(fenetre.locator('.mus-lecteur')).toBeVisible();
            }

            // 5 bis. Aléatoire et répétition dans le lecteur : état annoncé, le titre joué continue (#887).
            const joue = await audio.evaluate((a) => a.currentSrc);
            const melange = fenetre.getByRole('button', { name: 'Lecture aléatoire' });
            if (ecran.toucher) await activer(melange); else await melange.press('Enter');
            await expect(melange).toHaveAttribute('aria-pressed', 'true');
            assert.equal(await audio.evaluate((a) => a.currentSrc), joue, `${etiquette} : l’aléatoire ne coupe pas le titre`);
            await activer(fenetre.getByRole('button', { name: 'Répétition désactivée' }));
            await activer(fenetre.getByRole('button', { name: 'Répéter tout' }));
            await expect(fenetre.getByRole('button', { name: 'Répéter ce titre' })).toHaveAttribute('aria-pressed', 'true');
            await photo('4b-modes');
            await activer(fenetre.getByRole('button', { name: 'Répéter ce titre' }));
            await activer(melange);
            await expect(melange).toHaveAttribute('aria-pressed', 'false');
            // Album : « Aléatoire » puis « Lecture » dans l’ordre.
            if (ecran.nom === 'telephone') await activer(artiste);
            await activer(fenetre.getByRole('button', { name: 'Lire l’album en aléatoire' }));
            await expect(melange).toHaveAttribute('aria-pressed', 'true');
            await activer(fenetre.getByRole('button', { name: 'Lire l’album', exact: true }));
            await expect(melange).toHaveAttribute('aria-pressed', 'false');
            await expect(premier).toHaveAttribute('aria-current', 'true');
            if (ecran.nom === 'telephone') await activer(fenetre.locator('.mus-retour').and(fenetre.getByRole('button', { name: 'Retour aux artistes', exact: true })));

            // 5 ter. Vue Titres : toute la bibliothèque, recherche, tri, « Tout lire », « Aléatoire ».
            const segmentTitres = fenetre.getByRole('button', { name: 'Titres', exact: true });
            if (ecran.toucher) await activer(segmentTitres); else await segmentTitres.press('Enter');
            const rangees = fenetre.locator('.mus-rangee');
            await expect(rangees).toHaveCount(6);
            await expect(fenetre.locator('.mus-compte')).toHaveText('6 titres');
            await expect(fenetre.locator('.mus-laterale')).toBeHidden();
            // Les pochettes arrivent vraiment : lignes de la liste et lecteur.
            await expect(fenetre.locator('.mus-rangee img').first()).toHaveJSProperty('naturalWidth', 64);
            await expect(fenetre.locator('.mus-lecteur img')).toHaveJSProperty('naturalWidth', 64);
            await photo('5-titres');
            const chercher = fenetre.getByRole('searchbox', { name: 'Rechercher un titre' });
            await chercher.fill('echo');
            await expect(rangees).toHaveCount(1);
            await expect(rangees.first()).toContainText('Écho fictif');
            await chercher.fill('introuvable');
            await expect(fenetre.getByText('Aucun titre ne correspond. Essayez un autre mot.')).toBeVisible();
            // Liste raccourcie côté serveur (page vide avant le total annoncé) : la vue cesse de redemander la suite.
            const routeTitres = '**/admin/api/prive/musique/titres?**';
            let demandes = 0;
            await page.route(routeTitres, (route) => { demandes++; return route.fulfill({ json: { titres: [], total: 10, tronque: false } }); });
            await chercher.fill('absent');
            await expect.poll(() => demandes).toBeGreaterThan(0);
            await page.waitForTimeout(600);
            assert.equal(demandes, 1, `${etiquette} : la suite d’une liste vide est redemandée sans fin`);
            await page.unroute(routeTitres);
            await chercher.fill('');
            await expect(rangees).toHaveCount(6);
            const tri = fenetre.getByRole('combobox', { name: 'Trier les titres par' });
            await tri.selectOption('ajout');
            await expect(rangees.first()).toContainText('Piste réservée');
            await tri.selectOption('nom');
            await expect(rangees.first()).toContainText('Coda imaginaire');
            const dernier = fenetre.locator('.mus-rangee[data-titre="302"]');
            if (ecran.toucher) await activer(dernier); else { await dernier.focus(); await page.keyboard.press('Enter'); }
            await expect(dernier).toHaveAttribute('aria-current', 'true');
            await expect(fenetre.locator('.mus-lecteur-titre')).toHaveText('Écho fictif');
            await activer(fenetre.getByRole('button', { name: 'Tout lire' }));
            await expect(fenetre.locator('.mus-rangee[data-titre="305"]')).toHaveAttribute('aria-current', 'true');
            await activer(fenetre.locator('.mus-vue-titres').getByRole('button', { name: 'Aléatoire' }));
            await expect(melange).toHaveAttribute('aria-pressed', 'true');
            await expect.poll(() => audio.evaluate((a) => !a.paused)).toBe(true);
            // Après un nouveau tri (lignes reconstruites), toutes les pochettes arrivent aussi.
            await expect.poll(() => fenetre.locator('.mus-rangee img').evaluateAll((images) => images.filter((i) => i.naturalWidth === 64).length)).toBe(6);
            await photo('6-titres-aleatoire');
            if (ecran.toucher) assert.deepEqual(await petites(fenetre), [], `${etiquette} : cibles tactiles de la vue Titres`);
            const debordeTitres = await fenetre.evaluate((f) => [...f.querySelectorAll('*')].filter((n) => n.checkVisibility?.() !== false
              && n.getBoundingClientRect().right > f.getBoundingClientRect().right + 1).map((n) => n.className).slice(0, 5));
            assert.deepEqual(debordeTitres, [], `${etiquette} : débordement dans la vue Titres`);
            await activer(melange);
            await activer(fenetre.getByRole('button', { name: 'Artistes', exact: true }).first());
            await expect(fenetre.locator('.mus-vue-titres')).toBeHidden();

            // 6. Écoute publique, permise sans réglage : l’administrateur n’a plus de panneau « Écoute publique » et un visiteur
            //    sans compte écoute aussitôt toutes les bibliothèques musicales, depuis l’icône de l’accueil.
            await expect(fenetre.getByRole('button', { name: 'Écoute publique' })).toHaveCount(0);
            const visiteur = await navigateur.newContext({ viewport: ecran.viewport, colorScheme: theme, hasTouch: ecran.toucher, reducedMotion: 'reduce' });
            try {
              await visiteur.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
              const pageVisiteur = await preparer(visiteur, erreurs, fuites);
              await pageVisiteur.goto(origine + '/');
              // L’icône Musique figure sur l’accueil visiteur par défaut et ouvre l’app.
              const icone = pageVisiteur.locator('#pages [data-type="systeme"][data-id="musique"]');
              await expect(icone).toBeVisible({ timeout: 20_000 });
              await photoDe(pageVisiteur, 'visiteur-0-accueil');
              await activer(icone.locator('a, button').first().or(icone).first());
              const vue = pageVisiteur.locator('.musique-fenetre[open]');
              await expect(vue).toBeVisible();
              await expect(vue.getByRole('button', { name: 'Écoute publique' })).toHaveCount(0);
              await expect(vue.locator('.mus-artistes > li > button')).toHaveCount(3);
              await expect(vue.locator('.mus-vitrine')).toHaveCount(0);
              await activer(vue.getByRole('button', { name: 'Les Lucioles Fictives' }));
              await expect(vue.locator('.mus-titres button')).toHaveCount(3);
              await activer(vue.locator('.mus-titres button').first());
              const audioVisiteur = pageVisiteur.locator('audio.mus-audio');
              await expect.poll(() => audioVisiteur.evaluate((a) => !a.paused && a.currentTime > 0.4), { timeout: 15_000 }).toBe(true);
              sonore ||= await audioVisiteur.evaluate((a) => !a.muted || a.volume > 0);
              assert.match(await audioVisiteur.evaluate((a) => a.currentSrc), /\/api\/musique\/titres\/[A-Za-z0-9_-]{22}\/flux$/);
              await expect(vue.locator('.mus-lecteur-titre')).toHaveText('Premier signal');
              await photoDe(pageVisiteur, 'visiteur-1-lecture');
              if (ecran.toucher) assert.deepEqual(await petites(vue), [], `${etiquette} : cibles tactiles du visiteur`);
              const debordeVisiteur = await vue.evaluate((f) => [...f.querySelectorAll('*')].filter((n) => n.checkVisibility?.() !== false
                && n.getBoundingClientRect().right > f.getBoundingClientRect().right + 1).map((n) => n.className).slice(0, 5));
              assert.deepEqual(debordeVisiteur, [], `${etiquette} : débordement chez le visiteur`);
              await pageVisiteur.keyboard.press('Escape');
              await expect(vue).toHaveCount(0);
              // App fermée : la musique continue, et un événement de session du portail ne coupe pas l’écoute du visiteur.
              const avantVisiteur = await audioVisiteur.evaluate((a) => a.currentTime);
              await pageVisiteur.evaluate(() => { dispatchEvent(new Event('session-expiree')); dispatchEvent(new Event('fermer-editeur-verrou')); });
              await expect.poll(() => audioVisiteur.evaluate((a) => !a.paused && a.currentTime), { timeout: 10_000 }).toBeGreaterThan(avantVisiteur + 0.3);
              assert.ok(!(await pageVisiteur.content()).includes(JETON), `${etiquette} : jeton dans la page du visiteur`);
            } finally { await visiteur.close(); }

            // Présentation : rien ne déborde, cibles d’au moins 44 px, aucune erreur ni fuite du jeton.
            const debordement = await fenetre.evaluate((f) => [...f.querySelectorAll('*')].filter((n) => n.checkVisibility?.() !== false
              && n.getBoundingClientRect().right > f.getBoundingClientRect().right + 1).map((n) => n.className).slice(0, 5));
            assert.deepEqual(debordement, [], `${etiquette} : débordement horizontal`);
            if (ecran.toucher) assert.deepEqual(await petites(fenetre), [], `${etiquette} : cibles tactiles trop petites`);
            assert.ok(!(await page.content()).includes(JETON), `${etiquette} : jeton dans la page`);

            // Fermeture de l’app : la musique continue ; à la réouverture, le lecteur montre le titre en cours et la pause
            // fonctionne. Puis le verrouillage (ou la déconnexion, selon l’écran) arrête l’écoute connectée.
            // Les sons fictifs durent 6 s : on repart du premier titre de l’album pour avoir 18 s de lecture devant soi.
            if (ecran.nom === 'telephone') await activer(artiste);
            await activer(fenetre.getByRole('button', { name: 'Lire l’album', exact: true }));
            await expect.poll(() => audio.evaluate((a) => !a.paused && a.currentSrc.includes('/titres/301/'))).toBe(true);
            await page.keyboard.press('Escape');
            await expect(fenetre).toHaveCount(0);
            const avant = await audio.evaluate((a) => a.currentTime);
            await expect.poll(() => audio.evaluate((a) => !a.paused && a.currentTime), { timeout: 10_000 }).toBeGreaterThan(avant + 0.3);
            const enCours = await audio.evaluate((a) => a.currentSrc.match(/titres\/(\d+)\/flux/)?.[1]);
            await ouvrir();
            await expect(fenetre.locator('.mus-lecteur-titre')).not.toHaveText('Aucune lecture');
            await activer(fenetre.getByRole('button', { name: 'Pause' }));
            await expect.poll(() => audio.evaluate((a) => a.paused)).toBe(true);
            assert.equal(await audio.evaluate((a) => a.currentSrc.match(/titres\/(\d+)\/flux/)?.[1]), enCours, `${etiquette} : même titre après réouverture`);
            await activer(fenetre.getByRole('button', { name: 'Lecture', exact: true }));
            await expect.poll(() => audio.evaluate((a) => !a.paused)).toBe(true);
            await page.keyboard.press('Escape');
            await expect(fenetre).toHaveCount(0);
            // Verrouillage (téléphone, iPad), expiration (iPad portrait) ou vraie déconnexion (bureau), comme Réglages.
            if (ecran.nom === 'bureau') {
              // L’arrêt est immédiat : il ne dépend pas d’une requête refusée plus tard.
              const arreteAussitot = await page.evaluate(async () => {
                // Même module que le portail : le serveur versionne les adresses (« ?v=… »).
                const version = new URL(document.querySelector('script[src*="/app/main.js"]').src).search;
                const { api, setCsrf } = await import('/app/connexion.js' + version);
                await api('deconnexion', { method: 'POST', corps: {} });
                setCsrf(null);
                const lecteurAudio = document.querySelector('audio.mus-audio');
                return lecteurAudio.paused && !lecteurAudio.getAttribute('src');
              });
              assert.equal(arreteAussitot, true, `${etiquette} : la déconnexion n’arrête pas aussitôt l’écoute connectée`);
            } else await page.evaluate((nom) => dispatchEvent(new Event(nom)), ecran.nom === 'ipad-portrait' ? 'session-expiree' : 'fermer-editeur-verrou');
            await expect.poll(() => audio.evaluate((a) => a.paused && !a.getAttribute('src'))).toBe(true);
            assert.equal(sonore, false, `${etiquette} : un lecteur a joué sans sourdine`);
            assert.deepEqual(erreurs, [], `${etiquette} : erreurs de page`);
            assert.deepEqual(fuites, [], `${etiquette} : jeton reçu par le navigateur`);
            await widget({ navigateur, moteur, ecran, theme, origine, etiquette });
            resultats.push(`réussie · ${etiquette}`);
          } finally { await contexte.close(); }
        }
      }
    } finally { await navigateur.close(); }
  }
  // Le jeton n’a jamais voyagé dans une URL vers Plex.
  assert.ok(plex.requetes.every((r) => !r.chemin.includes(JETON) && r.jeton === JETON));
  process.stdout.write(resultats.join('\n') + '\nRecette Musique réussie (' + resultats.length + ' parcours).\n');
} finally {
  application.admin.closeAllConnections?.();
  await new Promise((fin) => application.admin.close(fin));
  await application.arreterModules?.();
  await plex.arreter();
  await rm(dossier, { recursive: true, force: true });
}
