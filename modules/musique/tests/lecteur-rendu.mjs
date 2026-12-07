// Recette navigateur de l’app Musique (#704), sur un faux serveur Plex (sons et jaquettes fictifs générés) :
// PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [MOTEURS=chromium|webkit] [CAPTURES=/dossier/hors/depot] node modules/musique/tests/lecteur-rendu.mjs
// Parcours : artistes → albums → titres → lecture, pause, reprise, piste active et progression ; bibliothèque vide ;
// interruption puis « Reprendre » ; écoute publique (vitrine tant qu’elle est fermée, puis écoute d’un visiteur sans compte
// après activation dans le panneau) ; clavier (bureau) et toucher (téléphone, iPad) ; clair et sombre ; Chromium et WebKit.
// Toujours muette : sons fictifs silencieux et lecteurs en sourdine.
// Le jeton Plex ne doit apparaître dans aucune réponse reçue par le navigateur ni dans la page.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const plex = await demarrerPlexFictif();
const dossier = await mkdtemp(join(tmpdir(), 'iportail-musique-rendu-'));
const env = { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0', PLEX_URL: plex.url, PLEX_TOKEN: JETON };
let code;
const application = creerApplication({ dossierDonnees: dossier, env, modulesActifs: ['musique'],
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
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
            const premier = fenetre.locator('[data-titre="301"]');
            if (ecran.toucher) await activer(premier);
            else { await titres.first().focus(); await page.keyboard.press('Enter'); }
            const audio = fenetre.locator('audio');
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
              await expect(fenetre.locator('[data-titre="302"]')).toHaveAttribute('aria-current', 'true');
            }

            // 4. Interruption : le flux tombe, « Reprendre la lecture » relance au même endroit.
            const flux = '**/admin/api/prive/musique/titres/303/flux';
            await page.route(flux, (route) => route.abort('connectionreset'));
            await activer(fenetre.locator('[data-titre="303"]'));
            const reprendre = fenetre.getByRole('button', { name: 'Reprendre la lecture' });
            await expect(reprendre).toBeVisible({ timeout: 15_000 });
            await expect(fenetre.locator('.mus-alerte')).toHaveText(/^Lecture interrompue/);
            await photo('4-interruption');
            await page.unroute(flux);
            await activer(reprendre);
            await expect(reprendre).toBeHidden();
            await expect.poll(() => audio.evaluate((a) => !a.paused && a.currentTime > 0.3), { timeout: 15_000 }).toBe(true);
            await expect(fenetre.locator('[data-titre="303"]')).toHaveAttribute('aria-current', 'true');

            // 5. Compact : retour nommé vers les artistes, focus rendu à l’artiste choisi.
            if (ecran.nom === 'telephone') {
              await activer(fenetre.getByRole('button', { name: 'Artistes', exact: true }));
              await expect(artiste).toBeVisible();
              await expect(fenetre.locator('.mus-lecteur')).toBeVisible();
            }

            // 6. Écoute publique. Fermée par défaut : un visiteur sans compte ne voit que la vitrine.
            const visiteur = await navigateur.newContext({ viewport: ecran.viewport, colorScheme: theme, hasTouch: ecran.toucher, reducedMotion: 'reduce' });
            try {
              await visiteur.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
              const pageVisiteur = await preparer(visiteur, erreurs, fuites);
              await pageVisiteur.goto(origine + '/');
              const vitrine = await ouvrirMusique(pageVisiteur);
              await expect(vitrine.getByText('L’écoute sans connexion n’est pas ouverte sur ce portail.', { exact: false })).toBeVisible();
              await expect(vitrine.locator('.mus-artistes button')).toHaveCount(0);
              await expect(vitrine.getByRole('button', { name: 'Écoute publique' })).toHaveCount(0);
              await photoDe(pageVisiteur, 'visiteur-0-vitrine');

              // L’administrateur ouvre la bibliothèque partagée dans le panneau « Écoute publique ».
              const reglerEcoute = async (ouverte) => {
                await activer(fenetre.getByRole('button', { name: 'Écoute publique' }));
                await expect(fenetre.getByRole('heading', { name: 'Écoute publique' })).toBeFocused();
                const autoriser = fenetre.getByRole('checkbox', { name: 'Autoriser l’écoute sans connexion' });
                const partagee = fenetre.getByRole('checkbox', { name: 'Musique partagée' });
                await expect(fenetre.getByRole('checkbox', { name: 'Musique réservée' })).not.toBeChecked();
                if (ouverte) { await autoriser.check(); await partagee.check(); } else await autoriser.uncheck();
                if (ouverte) await photo('5-ecoute-publique');
                await activer(fenetre.getByRole('button', { name: 'Enregistrer' }));
                await expect(fenetre.locator('.mus-retour-action')).toHaveText(ouverte ? 'Écoute sans connexion autorisée.' : 'Écoute sans connexion désactivée.');
                if (ouverte) {
                  const deborde = await fenetre.evaluate((f) => [...f.querySelectorAll('*')].filter((n) => n.checkVisibility?.() !== false
                    && n.getBoundingClientRect().right > f.getBoundingClientRect().right + 1).map((n) => n.className).slice(0, 5));
                  assert.deepEqual(deborde, [], `${etiquette} : débordement du panneau`);
                }
                await activer(fenetre.getByRole('button', { name: 'Retour', exact: true }));
                await expect(fenetre.getByRole('heading', { name: 'Écoute publique' })).toHaveCount(0);
              };
              await reglerEcoute(true);

              // Le visiteur actualise : seule la bibliothèque partagée apparaît, et il écoute un titre.
              await activer(vitrine.getByRole('button', { name: 'Actualiser Musique' }));
              await expect(vitrine.locator('.mus-artistes > li > button')).toHaveCount(2);
              await expect(vitrine.locator('.mus-artistes')).not.toContainText('Voix Réservée');
              await activer(vitrine.getByRole('button', { name: 'Les Lucioles Fictives' }));
              await expect(vitrine.locator('.mus-titres button')).toHaveCount(3);
              await activer(vitrine.locator('.mus-titres button').first());
              const audioVisiteur = vitrine.locator('audio');
              await expect.poll(() => audioVisiteur.evaluate((a) => !a.paused && a.currentTime > 0.4), { timeout: 15_000 }).toBe(true);
              sonore ||= await audioVisiteur.evaluate((a) => !a.muted || a.volume > 0);
              assert.match(await audioVisiteur.evaluate((a) => a.currentSrc), /\/api\/musique\/titres\/[A-Za-z0-9_-]{22}\/flux$/);
              await expect(vitrine.locator('.mus-lecteur-titre')).toHaveText('Premier signal');
              await photoDe(pageVisiteur, 'visiteur-1-lecture');
              if (ecran.toucher) assert.deepEqual(await petites(vitrine), [], `${etiquette} : cibles tactiles du visiteur`);

              // Fermer l’écoute rend aussitôt la vitrine au visiteur (état remis pour le parcours suivant).
              await reglerEcoute(false);
              await pageVisiteur.keyboard.press('Escape');
              await expect(vitrine).toHaveCount(0);
              const fermee = await ouvrirMusique(pageVisiteur);
              await expect(fermee.getByText('L’écoute sans connexion n’est pas ouverte sur ce portail.', { exact: false })).toBeVisible();
              assert.ok(!(await pageVisiteur.content()).includes(JETON), `${etiquette} : jeton dans la page du visiteur`);
            } finally { await visiteur.close(); }

            // Présentation : rien ne déborde, cibles d’au moins 44 px, aucune erreur ni fuite du jeton.
            const debordement = await fenetre.evaluate((f) => [...f.querySelectorAll('*')].filter((n) => n.checkVisibility?.() !== false
              && n.getBoundingClientRect().right > f.getBoundingClientRect().right + 1).map((n) => n.className).slice(0, 5));
            assert.deepEqual(debordement, [], `${etiquette} : débordement horizontal`);
            if (ecran.toucher) assert.deepEqual(await petites(fenetre), [], `${etiquette} : cibles tactiles trop petites`);
            assert.ok(!(await page.content()).includes(JETON), `${etiquette} : jeton dans la page`);

            // Fermeture : le son s’arrête, le focus revient sur la page.
            await page.keyboard.press('Escape');
            await expect(fenetre).toHaveCount(0);
            assert.equal(await page.locator('audio').count(), 0);
            assert.equal(sonore, false, `${etiquette} : un lecteur a joué sans sourdine`);
            assert.deepEqual(erreurs, [], `${etiquette} : erreurs de page`);
            assert.deepEqual(fuites, [], `${etiquette} : jeton reçu par le navigateur`);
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
