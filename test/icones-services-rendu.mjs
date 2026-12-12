import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Icônes des services', { playwright: true });

// Lancer depuis la racine du dépôt avec PLAYWRIGHT_MODULE si Playwright est installé hors du dépôt.
const { chromium, webkit } = PLAYWRIGHT;

const root = process.cwd();
const travail = await mkdtemp(join(tmpdir(), 'iportail-recette-icones-'));
const { creerApplication } = await import(pathToFileURL(join(root, 'test/serveur-fixture.mjs')));
// Une installation neuve ne contient aucun lien vers un service externe.
const disposition = JSON.parse(await readFile(join(root, 'data/disposition.defaut.json'), 'utf8'));
const catalogue = JSON.parse(await readFile(join(root, 'test/exemples/catalogue.json'), 'utf8'));
for (const id of ['plex', 'seerr', 'qbittorrent']) disposition.apps[id] = catalogue.apps[id];
disposition.widgets['ctr-gluetun'] = catalogue.widgets['ctr-gluetun'];
disposition.pages[1].elements.push({ type: 'widget', id: 'ctr-gluetun', col: 0, lig: 1, w: 2, h: 2 });
disposition.dock.unshift('plex');
disposition.pages[0].elements.push({ type: 'app', id: 'qbittorrent', col: 2, lig: 0, w: 1, h: 1 });
disposition.pages[1].elements.push({ type: 'app', id: 'seerr', col: 3, lig: 0, w: 1, h: 1 });
await writeFile(join(travail, 'disposition.json'), JSON.stringify(disposition));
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
async function chargement(page, selecteur, suffixe) {
  await page.waitForFunction(([sel, fin]) => [...document.querySelectorAll(sel)].some(img =>
    img.complete && img.naturalWidth > 0 && new URL(img.src).pathname.endsWith(fin)
    && /^\?v=[0-9a-f]{16}$/.test(new URL(img.src).search)), [selecteur, suffixe]);
}

const paires = [
  ['apps/frigate', 'apps/seerr'], ['apps/plex', 'familles/serveur'],
  ['systeme/maison', 'familles/maison'],
  ['systeme/fichiers', 'apps/filebrowser'],
];
async function mesurerSilhouettes(page, sombre, paires) {
  return page.evaluate(async ({ sombre, paires }) => {
    const suffixe = sombre ? '-sombre-180.png' : '-180.png';
    const img = (chemin) => Object.assign(new Image(), { src: '/assets/icons-v2/' + chemin });
    const pixels = async (chemin) => {
      const image = img(chemin);
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 29, height: 29 });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 29, 29);
      const data = ctx.getImageData(0, 0, 29, 29).data;
      const gris = (i) => .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
      const forme = [];
      for (let y = 3; y < 26; y++) for (let x = 3; x < 26; x++) {
        const i = 4 * (y * 29 + x);
        forme.push(data[i + 3] > 127 && Math.abs(gris(i) - gris(4 * y * 29)) > 43);
      }
      return forme;
    };
    return Promise.all(paires.map(async ([a, b]) => {
      const [x, y] = await Promise.all([a, b].map(path => pixels(path.endsWith('.svg') ? path : path + suffixe)));
      const union = x.filter((v, i) => v || y[i]).length;
      const distance = x.filter((v, i) => v !== y[i]).length / union;
      return { a, b, union, distance };
    }));
  }, { sombre, paires });
}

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
            await page.route('**/admin/api/prive/conteneurs', route => route.fulfill({
              json: { elements: ['filebrowser', 'cloudflared', 'gluetun'].map(nom => ({ nom, etat: 'running' })) }
            }));
            await page.route('**/admin/api/prive/conteneurs-resume', route => route.fulfill({
              json: { elements: [{ nom: 'gluetun', etat: 'running' }] }
            }));
            await page.clock.setFixedTime(new Date('2026-12-01T04:30:00Z'));
            await page.goto(origine);
            await page.locator('body.session-ouverte').waitFor();
            await page.locator('#pages [data-systeme="calendrier"]').first().waitFor({ state: 'attached' });
            await chargement(page, '#pages .tuile img[data-icone-app]', 'qbittorrent' + suffixe);
            await chargement(page, '#dock .tuile img[data-icone-app]', 'plex' + suffixe);
            const bibliotheque = page.locator('.bibliotheque').first();
            await bibliotheque.evaluate(e => { const p = document.querySelector('#pages'); p.scrollLeft = p.clientWidth * Number(e.dataset.bibliotheque); });
            await chargement(page, '.bibliotheque .tuile img[data-icone-app]', 'plex' + suffixe);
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
            await recherche.locator('input').fill('Seerr');
            await chargement(page, '.recherche-resultats img[data-icone-app]', 'seerr' + suffixe);
            await page.keyboard.press('Escape');
            await recherche.waitFor({ state: 'hidden' });
            if (!touch) assert.equal(await ouverture.evaluate(e => document.activeElement === e), true);
            await page.locator('#cadenas').click();
            await page.locator('#barre').getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
            await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
            for (const [libelle, service] of [['File Browser', 'filebrowser'], ['Cloudflare', 'cloudflared']]) {
              await chargement(page, `.galerie-ligne[aria-label^="${libelle} :"] img`, `/apps/${service}${suffixe}`);
            }
            await page.locator('#panneau').getByRole('button', { name: 'Fermer', exact: true }).click();
            await page.locator('#barre').getByRole('button', { name: 'Terminé', exact: true }).click();
            await page.locator('#dock [data-systeme="reglages"]').click();
            await page.locator('#reglages [data-destination="apps"]').first().click();
            await page.locator('#reglages .cat-ligne').first().waitFor();
            const conteneurs = page.locator('#reglages [data-destination="conteneurs"]').first();
            if (!(await conteneurs.isVisible())) await page.locator('#reglages .ios-retour:visible').first().click();
            await conteneurs.click();
            await chargement(page, '#reglages img[data-icone-app]', 'gluetun' + suffixe);
            if (ecran === 'bureau') {
              const comparaisons = await mesurerSilhouettes(page, sombre, paires);
              for (const { a, b, union, distance } of comparaisons) {
                assert.ok(union > 42 && distance > .28, `${a} / ${b} en gris à 29 px : ${union}, ${distance}`);
              }
              console.log('  Silhouettes 29 px', JSON.stringify(comparaisons));
              await page.route(/seerr(?:-sombre)?-180\.png\?[^#]*&recette=repli$/, route => route.abort());
              await page.evaluate(async () => {
                const version = new URL(document.querySelector('script[type="module"][src^="/app/main.js"]').src).search;
                const { imageIconeApp } = await import('/app/icones-apps.js' + version);
                const image = imageIconeApp('/assets/icons/jellyseerr.svg', { id: 'repli-icone' }, { id: 'films' });
                const url = new URL(image.src);
                url.searchParams.set('recette', 'repli');
                image.src = url.href;
                document.body.append(image);
              });
              await chargement(page, '#repli-icone', sombre ? 'seerr-sombre.png' : 'seerr.png');
            }
            console.log(`${moteur.name()} · ${ecran} · ${colorScheme} · accueil, Dock, bibliothèque, recherche, galerie, catalogue, conteneurs`);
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
