import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Icônes de navigation', { playwright: true });

// Lancer depuis la racine du dépôt avec PLAYWRIGHT_MODULE si Playwright est installé hors du dépôt.
const { chromium, webkit } = PLAYWRIGHT;

const root = process.cwd();
const travail = await mkdtemp(join(tmpdir(), 'iportail-recette-icones-'));
const fichiers = join(travail, 'fichiers');
await mkdir(join(fichiers, 'Dossier fictif'), { recursive: true });
const { creerApplication } = await import(pathToFileURL(join(root, 'test/serveur-fixture.mjs')));
const journaux = [];
const app = creerApplication({ dossierDonnees: join(travail, 'donnees'), role: 'prive', env: { EXIGER_2FA: '0', FICHIERS_RACINE: fichiers }, journal: (msg) => journaux.push(msg) });
await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
const origine = 'http://127.0.0.1:' + app.admin.address().port;
const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
const compte = { utilisateur: 'proprietaire', motDePasse: 'mot-de-passe-fictif-29px' };
const post = (url, corps, headers = {}) => fetch(origine + '/admin/api/' + url, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: origine, ...headers }, body: JSON.stringify(corps)
});
if (code) assert.equal((await post('installer', { code, ...compte, confirmationMotDePasse: compte.motDePasse })).status, 200);
const auth = await post('connexion', compte);
assert.equal(auth.status, 200);
const cookie = auth.headers.get('set-cookie').split(';')[0];
const [nomCookie, valeurCookie] = cookie.split('=');
const { csrf } = await auth.json();
const style = await post('prive/fichiers/reglages', { style: { chemin: 'Dossier fictif', couleur: 'bleu', icone: 'etoile' } }, { cookie, 'x-csrf': csrf });
assert.equal(style.status, 200);

async function chargement(page, selecteur, suffixe) {
  await page.waitForFunction(([sel, fin]) => [...document.querySelectorAll(sel)].some(img =>
    img.complete && img.naturalWidth > 0 && new URL(img.src).pathname.endsWith(fin)
    && /^\?v=[0-9a-f]{16}$/.test(new URL(img.src).search)), [selecteur, suffixe]);
}

const paires = [
  ['familles/maison', 'systeme/maison'], ['familles/serveur', 'apps/serveur'],
  ['divers/tv', 'apps/appletv'], ['familles/medias', 'divers/tv'],
];
const { mesurerSilhouettes } = await import('../outils/icones/reconnaissance.mjs');

try {
  for (const moteur of [chromium, webkit]) {
    if (process.env.MOTEUR && process.env.MOTEUR !== moteur.name()) continue;
    const nav = await moteur.launch();
    try {
      for (const [ecran, width, height, touch] of [['téléphone', 390, 844, true], ['tablette', 820, 1180, true], ['bureau', 1366, 900, false]]) {
        if (process.env.ECRAN && process.env.ECRAN !== ecran) continue;
        for (const colorScheme of ['light', 'dark']) {
          const sombre = colorScheme === 'dark';
          const suffixe = sombre ? '-sombre-180.png' : '-180.png';
          const ctx = await nav.newContext({ viewport: { width, height }, hasTouch: touch, colorScheme, locale: 'fr-FR' });
          try {
            await ctx.addCookies([{ name: nomCookie, value: valeurCookie, url: origine }]);
            await ctx.route('**/*', route => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
            const page = await ctx.newPage();
            await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
              (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
            page.setDefaultTimeout(9500);
            await page.clock.setFixedTime(new Date('2026-12-01T04:30:00Z'));
            await page.goto(origine);
            await page.locator('#pages [data-systeme="calendrier"]').first().waitFor({ state: 'attached' });
            await chargement(page, '#pages .tuile-generee .image-systeme', suffixe);
            await chargement(page, '#dock .tuile-generee .image-systeme', suffixe);
            const bibliotheque = page.locator('.bibliotheque').first();
            await bibliotheque.evaluate(e => { const p = document.querySelector('#pages'); p.scrollLeft = p.clientWidth * Number(e.dataset.bibliotheque); });
            await chargement(page, '.bibliotheque .tuile-generee .image-systeme', suffixe);
            await page.locator('#pages').evaluate(p => { p.scrollLeft = 0; });
            const ouverture = page.locator('#ouvrir-recherche');
            await ouverture.waitFor({ state: 'visible' });
            if (touch) await ouverture.tap();
            else {
              await ouverture.focus();
              await page.waitForFunction(() => document.activeElement?.id === 'ouvrir-recherche');
              await page.keyboard.press('/');
            }
            const recherche = page.getByRole('dialog', { name: 'Recherche rapide' });
            await recherche.locator('input').fill('Réglages');
            await chargement(page, '.recherche-resultats [data-icone-systeme="reglages"]', 'reglages' + suffixe);
            await page.keyboard.press('Escape');
            await recherche.waitFor({ state: 'hidden' });
            if (!touch) await page.waitForFunction(() => document.activeElement?.id === 'ouvrir-recherche');
            await page.locator('#dock [data-systeme="reglages"]').click();
            await page.locator('#reglages [data-destination="apps"]').first().click();
            await page.locator('#reglages .cat-ligne').first().waitFor();
            await page.evaluate(async () => {
              const version = new URL(document.querySelector('script[type="module"][src^="/app/main.js"]').src).search;
              const css = document.createElement('link');
              css.rel = 'stylesheet';
              css.href = '/app/modules/fichiers/fichiers.css' + version;
              document.head.append(css);
              const { ouvrirFichiers } = await import('/app/modules/fichiers/fichiers.js' + version);
              await ouvrirFichiers();
            });
            await chargement(page, '.fi-dossier-charge > img', 'bleu' + suffixe);
            await page.locator('.fi-dossier-charge .fi-dossier-symbole').first().waitFor({ state: 'visible' });
            if (ecran === 'bureau') {
              const comparaisons = await mesurerSilhouettes(page, sombre, paires);
              for (const { a, b, union, distance } of comparaisons) {
                assert.ok(union > 42 && distance > .28, `${a} / ${b} en gris à 29 px : ${union}, ${distance}`);
              }
              console.log('  Silhouettes 29 px', JSON.stringify(comparaisons));
              await page.evaluate(ton => { document.body.dataset.icones = ton; }, sombre ? 'clair' : 'sombre');
              await chargement(page, '.fi-dossier-charge > img', sombre ? 'dossiers/bleu-180.png' : 'dossiers/bleu-sombre-180.png');
              const suffixeRepli = sombre ? '-180.png' : '-sombre-180.png';
              let pannes = 0;
              await page.route(url => url.pathname === '/assets/icons-v2/dossiers/rouge' + suffixeRepli, async route => {
                pannes++;
                await route.abort();
              });
              await page.evaluate(async () => {
                const version = new URL(document.querySelector('script[type="module"][src^="/app/main.js"]').src).search;
                const { imageIconeApp } = await import('/app/icones-apps.js' + version);
                document.body.append(imageIconeApp('/assets/icons-v2/dossiers/rouge.svg', { id: 'repli-dossier' }));
              });
              await chargement(page, '#repli-dossier', 'dossiers/rouge.svg');
              assert.equal(pannes, 1, 'le navigateur a demandé le PNG indisponible');
            }
            console.log(`${moteur.name()} · ${ecran} · ${colorScheme} · accueil, Dock, bibliothèque, recherche, catalogue, dossiers Fichiers`);
          } finally { await ctx.close(); }
        }
      }
    } finally { await nav.close(); }
  }
} finally {
  app.admin.closeAllConnections();
  await new Promise(ok => app.admin.close(ok));
  await rm(travail, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
