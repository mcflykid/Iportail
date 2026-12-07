import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Icônes natives', { playwright: true });

// Lancer depuis la racine du dépôt avec PLAYWRIGHT_MODULE si Playwright est installé hors du dépôt.
const { chromium, webkit } = PLAYWRIGHT;

const root = process.cwd();
const travail = await mkdtemp(join(tmpdir(), 'iportail-recette-icones-'));
const { creerApplication } = await import(pathToFileURL(join(root, 'test/serveur-fixture.mjs')));
const journaux = [];
const app = creerApplication({ dossierDonnees: travail, role: 'prive', env: { EXIGER_2FA: '0' }, journal: (msg) => journaux.push(msg) });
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
const statut = await auth.json();
const installation = await post('prive/catalogue-apps/guide/installer', {}, { cookie, 'x-csrf': statut.csrf });
assert.equal(installation.status, 200);

async function chargement(page, selecteur, suffixe) {
  await page.waitForFunction(([sel, fin]) => [...document.querySelectorAll(sel)].some(img =>
    img.complete && img.naturalWidth > 0 && new URL(img.src).pathname.endsWith(fin)
    && /^\?v=[0-9a-f]{16}$/.test(new URL(img.src).search)), [selecteur, suffixe]);
}

const paires = [
  ['apps/guide', 'apps/kavita'], ['systeme/fichiers', 'filebrowser.svg'],
  ['systeme/maison', 'apps/homeassistant'], ['apps/playstation', 'apps/xbox'],
  ['apps/serveur', 'apps/synology'],
];
const { mesurerSilhouettes } = await import(pathToFileURL(join(root, 'outils/icones/reconnaissance.mjs')));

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
            page.setDefaultTimeout(9500);
            await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
              feuille => feuille.getByRole('button', { name: 'J’ai vu' }).click());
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
            if (touch) {
              await ouverture.tap();
            } else {
              // Déclenche le traitement de la feuille avant le raccourci clavier, sans clic.
              await ouverture.click({ trial: true });
              await ouverture.focus();
              await page.keyboard.press('/');
            }
            const recherche = page.getByRole('dialog', { name: 'Recherche rapide' });
            await recherche.locator('input').fill('Guide');
            await chargement(page, '.recherche-resultats [data-icone-systeme="guide"]', 'guide' + suffixe);
            await page.keyboard.press('Escape');
            await recherche.waitFor({ state: 'hidden' });
            if (!touch) assert.equal(await ouverture.evaluate(e => document.activeElement === e), true);
            await page.locator('#dock [data-systeme="reglages"]').click();
            await page.locator('#reglages [data-destination="apps"]').first().click();
            await page.locator('#reglages .cat-ligne').first().waitFor();
            await chargement(page, '#reglages .cat-ligne [data-icone-systeme="guide"]', 'guide' + suffixe);
            if (ecran === 'bureau') {
              const comparaisons = await mesurerSilhouettes(page, sombre, paires);
              for (const { a, b, union, distance } of comparaisons) {
                assert.ok(union > 42 && distance > .28, `${a} / ${b} en gris à 29 px : ${union}, ${distance}`);
              }
              console.log('  Silhouettes 29 px', JSON.stringify(comparaisons));
              const resultat = await page.evaluate(async () => {
                const version = new URL(document.querySelector('script[type="module"][src^="/app/main.js"]').src).search;
                const { iconeSysteme } = await import('/app/affichage.js' + version);
                const { definirRegion } = await import('/app/region.js' + version);
                definirRegion({ region: { locale: 'fr-FR', fuseau: 'America/New_York' } });
                const avant = iconeSysteme('calendrier').querySelector('.cal-icone b').textContent;
                definirRegion({ region: { locale: 'fr-FR', fuseau: 'Europe/Paris' } });
                const apres = iconeSysteme('calendrier').querySelector('.cal-icone b').textContent;
                return [avant, apres];
              });
              assert.deepEqual(resultat, ['30', '1']);
              await page.route(/guide(?:-sombre)?-180\.png\?[^#]*&recette=repli$/, route => route.abort());
              const repli = await page.evaluate(async () => {
                const version = new URL(document.querySelector('script[type="module"][src^="/app/main.js"]').src).search;
                const { iconeSysteme } = await import('/app/affichage.js' + version);
                const guide = iconeSysteme('guide');
                document.body.append(guide);
                const image = guide.querySelector('img');
                const url = new URL(image.src);
                url.searchParams.set('recette', 'repli');
                image.src = url.href;
                await image.decode().catch(() => undefined);
                return getComputedStyle(guide.querySelector('svg')).display;
              });
              assert.notEqual(repli, 'none');
            }
            console.log(`${moteur.name()} · ${ecran} · ${colorScheme} · accueil, Dock, bibliothèque, recherche, catalogue`);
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
