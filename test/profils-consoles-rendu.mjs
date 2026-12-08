// Recette manuelle avec une installation Playwright déjà présente hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
import { lireEntetes } from './entetes-http.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Profils des consoles', { playwright: true });

const { chromium, expect } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-128-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-128-captures-'));
const utilisateur = 'recette-widgets';
const motDePasse = randomBytes(24).toString('hex');
let application, code;

function dechunk(octets) {
  const morceaux = [];
  let debut = 0;
  while (debut < octets.length) {
    const fin = octets.indexOf('\r\n', debut);
    const taille = Number.parseInt(octets.toString('ascii', debut, fin), 16);
    if (!taille) break;
    debut = fin + 2;
    morceaux.push(octets.subarray(debut, debut + taille));
    debut += taille + 2;
  }
  return Buffer.concat(morceaux);
}

async function repondreSansPort(route) {
  // Même serveur HTTP et mêmes cookies, avec le transport local remplacé par un flux mémoire.
  const requete = route.request();
  const entetes = await requete.allHeaders();
  const url = new URL(requete.url());
  const corps = requete.postDataBuffer() ?? Buffer.alloc(0);
  const reponse = [];
  const socket = new Duplex({ read() {}, write(bloc, _, fin) { reponse.push(bloc); fin(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  application.admin.emit('connection', socket);
  delete entetes['transfer-encoding'];
  const champs = Object.entries({ ...entetes, host: url.host, connection: 'close', 'content-length': corps.length });
  socket.push(Buffer.from([
    requete.method() + ' ' + url.pathname + url.search + ' HTTP/1.1',
    ...champs.map(([n, v]) => n + ': ' + v), '', '',
  ].join('\r\n')));
  if (corps.length) socket.push(corps);
  await fin;
  socket.destroy();
  const brut = Buffer.concat(reponse);
  const separation = brut.indexOf('\r\n\r\n');
  const [ligne, ...lignes] = brut.toString('latin1', 0, separation).split('\r\n');
  // Plusieurs Set-Cookie (session et appareil de confiance) : aucun n’est perdu.
  const headers = lireEntetes(lignes);
  const donnees = brut.subarray(separation + 4);
  const body = headers['transfer-encoding'] === 'chunked' ? dechunk(donnees) : donnees;
  delete headers['transfer-encoding'];
  delete headers.connection;
  await route.fulfill({ status: Number(ligne.split(' ')[1]), headers, body });
}
const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.aujourdhui = [];
d.widgets = {};
d.piles = {};
d.pages = [{ id: 'public-128', elements: [] }];
const appareils = [['playstation', 'PlayStation'], ['xbox', 'Xbox Series S']];
for (const [appareil, label] of appareils) {
  const page = { id: appareil, prive: true, elements: [] };
  for (const [taille, w, h, lig] of [['petit', 2, 2, 0], ['moyen', 4, 2, 2], ['grand', 4, 4, 4]]) {
    const id = appareil + '-' + taille;
    d.widgets[id] = { label, type: 'prive-appareil', config: { appareil } };
    page.elements.push({ type: 'widget', id, col: 0, lig, w, h });
  }
  d.pages.push(page);
}
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));

const sources = creerSourcesPrivees({ env: {} });
const lire = sources.lire;
sources.lire = async (type, nom) => {
  const base = await lire(type, nom);
  if (type !== 'service' || !appareils.some(([id]) => id === nom)) return base;

  const sony = nom === 'playstation';
  const date = sony ? '2026-06-15T17:47:00Z' : '2026-11-21T22:21:00Z';
  const jeux = [
    { titre: 'Circuit nocturne', imageId: base.imageId, ...(sony ? { minutes: 12030, progression: 25 } : { score: 440 }) },
    { titre: 'Rallye du soir', imageId: base.imageId, ...(sony ? { minutes: 95, progression: 0 } : { score: 0 }) },
    { titre: 'Une très longue aventure nocturne', imageId: base.imageId },
  ];
  return { ...base, demo: false, pseudo: 'PortailDemo', valeurs: Object.entries({
    Statut: 'Hors ligne', 'Dern. conn': date,
    ...(sony ? { Niveau: 309, Progression: 64, Platine: 2, Or: 184, Argent: 537, Bronze: 2320, Total: 3043, 'PS Plus': 'Actif' }
      : { Gamerscore: 50880, Amis: 3, Abonnés: 1, 'Abonnem.': 0, 'Offre Xbox': 'Gold', 'Game Pass': 'Inactif' }),
    'Jeux récents': jeux,
    'Réalisations récentes': [
      { titre: 'Premier podium', imageId: base.imageId, date, ...(sony ? {} : { score: 10 }) },
      { titre: 'La dernière ligne droite', imageId: base.imageId, date },
      { titre: 'Roi de la piste', imageId: base.imageId, date },
    ],
  }).map(([libelle, valeur]) => ({ libelle, valeur })) };
};
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees: sources, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
const origine = 'http://127.0.0.1:8081';
try {
  for (const [width, height] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    for (const colorScheme of ['light', 'dark']) {
      const navigateur = await chromium.launch({
        executablePath: process.env.CHROMIUM_BIN || undefined,
        args: argumentsChromium(),
      });
      try {
        const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
        await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
          (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
        page.setDefaultTimeout(6000);
        const erreurs = [], externes = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', (route) => {
          if (route.request().url().startsWith(origine + '/')) return repondreSansPort(route);
          externes.push(new URL(route.request().url()).hostname);
          return route.abort();
        });
        await page.goto(origine);
        const statutAnonyme = await page.evaluate(async () => (await fetch('/admin/api/prive/service/xbox')).status);
        assert.equal(statutAnonyme, 401);
        const connexion = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        })).status, { utilisateur, motDePasse });
        assert.equal(connexion, 200);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.reload();
        await expect(page.locator('body')).toHaveClass(/session-ouverte/);
        assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');

        for (const [index, [nom, label]] of appareils.entries()) {
          await page.locator('#points button').nth(index + 1).click();
          const sony = nom === 'playstation';
          const carte = (format) => page.locator('[data-id="' + nom + '-' + format + '"]');
          const petit = carte('petit'), moyen = carte('moyen'), grand = carte('grand');
          // Même matière que les autres widgets (docs/DECISIONS.md) : verre clair ou sombre, la marque reste en accents.
          await expect(moyen).toHaveCSS('background-color', colorScheme === 'dark' ? /^rgba?\(27, 29, 38/ : /^rgba?\(255, 255, 255/);
          // PlayStation n’existe plus qu’en moyen : les deux autres cartes de la disposition y sont ramenées par le serveur.
          await expect((sony ? moyen : petit).locator('h3')).toHaveText(label);
          await expect((sony ? moyen : petit).locator('.console-profil')).toHaveText('PortailDemoHors ligne');
          await expect((sony ? moyen : petit).locator('.console-score b')).toHaveText(sony ? '309' : /50\s880/);
          await expect(moyen.locator('.console-compteur b')).toHaveText(sony ? ['2', '184', '537', /2\s320/] : ['3', '1', '0']);
          await expect(moyen.locator('time').first()).toHaveText(sony ? /15\/06\/2026.*19:47/ : /21\/11\/2026.*23:21/);
          if (sony) {
            await expect(moyen.locator('progress')).toHaveAttribute('value', '64');
            await expect(moyen.locator('.console-trophee')).toHaveCount(4);
          } else await expect(moyen.locator('.console-infos')).toHaveText('Gold · Game Pass inactif');
          // Les trophées et réalisations récents ne tiennent qu’en 4 × 6 : le grand format garde la liste des jeux.
          if (!sony) {
            await expect(grand.locator('.console-liste')).toHaveCount(1);
            await expect(grand.locator('.console-liste li')).toHaveCount(3);
          }
          for (const widget of sony ? [moyen] : [petit, moyen, grand]) {
            const dimensions = await widget.evaluate((element) => {
              const bord = element.getBoundingClientRect();
              const debordements = [...element.querySelectorAll('.console-entete, .console-score, .console-compteurs, .console-dates, .console-infos, .console-liste')].filter((n) => {
                if (!n.getClientRects().length) return false;
                const rect = n.getBoundingClientRect();
                return rect.bottom > bord.bottom + 1 || rect.right > bord.right + 1;
              }).map((n) => n.className);
              const masques = [...element.querySelectorAll('.console-score b, .console-compteur span, .console-dates time')]
                .filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent);
              const chevauchements = [...element.querySelectorAll('.console-entree')].flatMap((n) => {
                const limites = n.closest('.console-liste').getBoundingClientRect();
                return [...n.children].filter((enfant) => enfant.getBoundingClientRect().right > limites.right + 1)
                  .map((enfant) => enfant.textContent);
              });
              const imagesInvalides = [...element.querySelectorAll('img')].some((img) => !/^\/admin\/api\/prive\/avatar\/[a-f0-9]{24}$/.test(img.getAttribute('src')));
              return { debordements, masques, chevauchements, imagesInvalides };
            });
            assert.deepEqual(dimensions, { debordements: [], masques: [], chevauchements: [], imagesInvalides: false },
              nom + ' ' + width + ' ' + JSON.stringify(await widget.boundingBox()));
          }
          if (!sony) await expect.poll(() => grand.locator('.console-miniature').evaluateAll((images) =>
            images.length >= 3 && images.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
          await page.screenshot({ animations: 'disabled', path: join(images, width + 'x' + height + '-' + colorScheme + '-' + nom + '.png') });
        }
        assert.deepEqual(erreurs, []);
        assert.deepEqual(externes, []);
        console.log(width + '×' + height + ' ' + colorScheme + ' OK');
      } finally { await navigateur.close(); }
    }
  }
  console.log('Captures : ' + images);
} finally {
  application.admin.close();
  application.admin.closeAllConnections();
}
