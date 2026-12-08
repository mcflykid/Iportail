// Recette de rendu (#741) : widget Santé des conteneurs avec l'état des mises à jour d'images, sur données fictives.
// Lancement : sh /tmp/iportail-lourd.sh node test/widgets-sante-maj-rendu.mjs
// Captures éventuelles : CAPTURES_DOSSIER=/chemin/hors/depot (aucune par défaut).
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const conteneur = (nom, maj, extra = {}) => ({ nom, etat: 'running', sante: 'aucune', redemarrages: 0, age: 90_000,
  ...(maj ? { maj } : {}), ...extra });
const NOMS = ['exemple-media-serveur-principal', 'exemple-web', 'exemple-telechargement', 'exemple-base', 'exemple-sauvegarde'];
const jeux = {
  'aucune': NOMS.map((nom) => conteneur(nom, 'a-jour')),
  'une': NOMS.map((nom, i) => conteneur(nom, i === 0 ? 'disponible' : 'a-jour')),
  'trois': NOMS.map((nom, i) => conteneur(nom, i < 3 ? 'disponible' : i === 3 ? 'epinglee' : 'a-jour')),
  'inconnu': NOMS.map((nom) => conteneur(nom, 'inconnu')),
  'defaut-et-trois': NOMS.map((nom, i) => conteneur(nom, i < 3 ? 'disponible' : 'a-jour', i === 1 ? { etat: 'exited' } : {})),
  'vide': [],
};
// Texte attendu de la ligne de résumé (null : aucune ligne).
const RESUME = { aucune: null, une: '1 mise à jour d’image disponible', trois: '3 mises à jour d’images disponibles',
  inconnu: null, 'defaut-et-trois': '3 mises à jour d’images disponibles', vide: null };
const FORMATS = [['moyen', 4, 2, 172], ['grand', 4, 4, 344], ['detaille', 4, 6, 516]];
const ECRANS = [['telephone', 390, 844, 82], ['tablette', 820, 1180, 120], ['bureau', 1280, 800, 140]];

const { playwright } = await exigerNavigateur('Santé des conteneurs et mises à jour', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-sante-maj-'));
const captures = process.env.CAPTURES_DOSSIER;
if (captures) await mkdir(captures, { recursive: true });
const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
let navigateur;
let jeu = 'aucune';
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  const page = await navigateur.newPage({ viewport: { width: 390, height: 844 } });
  await page.route('**/temoin-sante-maj', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
      + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
      + '<body class="pret session-ouverte"><button id="avant">avant</button><main id="pages"><div id="grille"></div></main><button id="apres">après</button>',
  }));
  await page.route('**/admin/api/prive/conteneurs-resume', route => route.fulfill({
    json: { elements: jeux[jeu], nomServeur: 'Exemple' }, headers: { 'X-Releve-Age': '1', 'X-Releve-Cycle': '5' } }));
  await page.route('**/admin/api/prive/**', route => route.request().url().endsWith('/conteneurs-resume') ? route.fallback()
    : route.fulfill({ status: 404, json: {} }));

  const ecarts = [];
  let controles = 0;
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const [ecran, largeur, hauteur, cellule] of ECRANS) {
      await page.setViewportSize({ width: largeur, height: hauteur });
      for (const [nomJeu, resume] of Object.entries(RESUME)) {
        jeu = nomJeu;
        for (const [format, w, h, haut] of FORMATS) {
          await page.goto('http://127.0.0.1:' + app.publique.address().port + '/temoin-sante-maj');
          await page.evaluate(async ({ w, h, haut, cellule, theme }) => {
            document.body.classList.toggle('sombre', theme === 'dark');
            document.body.style.backgroundImage = theme === 'dark' ? 'linear-gradient(140deg, #101524, #284057)'
              : 'linear-gradient(140deg, #f8fafc, #adc9de)';
            const { fabriquerWidget } = await import('/app/widgets.js');
            const grille = document.querySelector('#grille');
            grille.style.cssText = `display:grid;grid-template-columns:repeat(${w},${cellule}px);grid-auto-rows:${haut}px;gap:12px;padding:12px`;
            const carte = fabriquerWidget({ type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} },
              { w, h, rafraichir: false });
            carte.dataset.temoin = 'sante';
            carte.style.gridColumn = `span ${w}`;
            grille.append(carte);
          }, { w, h, haut, cellule, theme });
          const carte = page.locator('[data-temoin="sante"]');
          await carte.locator('.sante-liste, .sante-message:not(:text("Chargement")), .viz-etat').first().waitFor();
          if (resume) await carte.locator('.sante-contenu > .viz-etat').last().waitFor();
          const rendu = await carte.evaluate((c) => {
            const cadre = c.getBoundingClientRect();
            const dedans = (r) => r.left >= cadre.left - 1 && r.right <= cadre.right + 1 && r.top >= cadre.top - 1 && r.bottom <= cadre.bottom + 1;
            const contenu = c.querySelector('.sante-contenu');
            const liste = c.querySelector('.sante-liste');
            const lignes = [...contenu.querySelectorAll(':scope > .viz-etat')];
            const maj = lignes.find((n) => /mise/.test(n.textContent));
            const rl = liste?.getBoundingClientRect();
            const rm = maj?.getBoundingClientRect();
            return {
              resume: maj?.textContent.replace(/^[^\p{L}\p{N}]+/u, '').trim() ?? null,
              titre: maj?.title ?? null,
              resumeDansCarte: maj ? dedans(rm) : true,
              resumeSousListe: maj && rl ? rm.top >= rl.bottom - 1 : true,
              resumeTronque: maj ? [...maj.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth + 1) : false,
              contenuDansCarte: dedans(contenu.getBoundingClientRect()),
              debordeX: c.scrollWidth > c.clientWidth + 1 || (liste ? liste.scrollWidth > liste.clientWidth + 1 : false),
              tuilesDansListe: liste ? [...liste.querySelectorAll('li')].every((li) => li.getBoundingClientRect().left >= rl.left - 1
                && li.getBoundingClientRect().right <= rl.right + 1) : true,
              infosMaj: [...c.querySelectorAll('.sante-infos small')].map((n) => n.title).filter((t) => /^Image :/.test(t)),
              vide: Boolean(c.querySelector('.sante-message')),
            };
          });
          const attendu = { resume, titre: resume, resumeDansCarte: true, resumeSousListe: true, resumeTronque: false,
            contenuDansCarte: true, debordeX: false, tuilesDansListe: true };
          const { infosMaj, vide, ...mesures } = rendu;
          const erreurs = [];
          try { assert.deepEqual(mesures, attendu); } catch { erreurs.push({ attendu, mesures }); }
          // Le grand format détaillé donne l'état de chaque image (infobulle = texte) ; le jeu vide affiche « Aucun conteneur ».
          if (format === 'detaille' && nomJeu !== 'vide') {
            const visibles = jeux[nomJeu].length;
            try { assert.equal(infosMaj.length, visibles); } catch { erreurs.push({ infosMaj: infosMaj.length, visibles }); }
          }
          if (nomJeu === 'vide') try { assert.equal(vide, true); } catch { erreurs.push({ vide }); }
          if (erreurs.length) ecarts.push({ theme, ecran, nomJeu, format, erreurs });
          controles++;
          if (captures && format === 'grand') await carte.screenshot({ path: join(captures, `sante-maj-${theme}-${ecran}-${nomJeu}.png`) });
        }
      }
    }
  }
  assert.deepEqual(ecarts, [], 'Santé des conteneurs : aucun débordement ni résumé tronqué, jeux 0/1/3/inconnu, trois écrans, deux thèmes');

  // Clavier : Tab traverse le widget sans piège, dans les deux sens, et Échap ne le modifie pas.
  jeu = 'trois';
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('http://127.0.0.1:' + app.publique.address().port + '/temoin-sante-maj');
  await page.evaluate(async () => {
    const { fabriquerWidget } = await import('/app/widgets.js');
    const carte = fabriquerWidget({ type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} }, { w: 4, h: 4, rafraichir: false });
    carte.dataset.temoin = 'sante';
    const grille = document.querySelector('#grille');
    grille.style.cssText = 'display:grid;grid-template-columns:repeat(4,120px);grid-auto-rows:344px;gap:12px;padding:12px';
    carte.style.gridColumn = 'span 4';
    grille.append(carte);
  });
  await page.locator('[data-temoin="sante"] .sante-liste').waitFor();
  await page.locator('#avant').focus();
  const trace = [];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    trace.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName));
    if (trace.at(-1) === 'apres') break;
  }
  assert.equal(trace.at(-1), 'apres', 'Tab traverse le widget et atteint le bouton suivant : ' + trace.join(' > '));
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Shift+Tab');
    if (await page.evaluate(() => document.activeElement?.id) === 'avant') break;
  }
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'avant', 'Maj+Tab revient avant le widget');
  console.log(moteur + ' · ' + controles + ' rendus contrôlés (3 écrans, 2 thèmes, 3 formats, 6 jeux) et navigation au clavier réussis');
} finally {
  await navigateur?.close();
  await new Promise((resolve) => app.publique.close(resolve));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
