// Recette manuelle avec une installation Playwright déjà présente hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { demoEnedis } from '../server/prive/sources/enedis.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { lireEntetes } from './entetes-http.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Variantes des widgets', { playwright: true });

const { chromium, expect } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-106-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-106-captures-'));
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
async function verifierRedimensionnement(page) {
  await page.locator('#points button').first().click();
  await page.locator('#cadenas').click();
  const barre = page.locator('#barre');
  await barre.getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
  const annuler = barre.getByRole('button', { name: 'Annuler la dernière modification' });
  const retablir = barre.getByRole('button', { name: 'Rétablir la modification annulée' });
  await expect(annuler).toBeDisabled();
  await expect(retablir).toBeDisabled();
  const monde = page.locator('#pages [data-id="monde"]');
  const carte = monde.locator('.horloge-villes');
  const format = (taille) => expect(carte).toHaveAttribute('data-format', taille);
  await format('compact');
  await monde.click({ button: 'right' });
  const menu = page.locator('.menu-contextuel:not([hidden])');
  const moyen = menu.getByRole('button', { name: 'Taille Moyen' });
  const grand = menu.getByRole('button', { name: 'Taille Grand' });
  await expect(moyen).toHaveAttribute('aria-pressed', 'true');
  await moyen.press('ArrowRight');
  await expect(grand).toBeFocused();
  await grand.press('Enter');
  await format('grand');
  await page.keyboard.press('Meta+z');
  await format('compact');
  await page.keyboard.press('Meta+Shift+z');
  await format('grand');
  const coin = await monde.locator('.redim-widget').boundingBox();
  const boite = await monde.boundingBox();
  assert.ok(coin && boite);
  const x = coin.x + coin.width / 2, y = coin.y + coin.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - boite.height / 2, { steps: 4 });
  await expect(page.locator('.redim-apercu .horloge-villes')).toHaveAttribute('data-format', 'compact');
  await page.mouse.up();
  await format('compact');
  await annuler.click();
  await format('grand');
  const tactile = await page.context().newCDPSession(page);
  try {
    await tactile.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const toucher = (type, touchPoints) => tactile.send('Input.dispatchTouchEvent', { type, touchPoints });
    await toucher('touchStart', [{ x, y }]);
    await toucher('touchMove', [{ x, y: y - boite.height / 2 }]);
    await toucher('touchEnd', []);
    await format('compact');
  } finally { await tactile.detach(); }
  for (const bouton of [annuler, retablir, barre.getByRole('button', { name: 'Terminé' })]) {
    const ecarts = await bouton.evaluate((n) => {
      const b = n.getBoundingClientRect(), i = n.querySelector('svg').getBoundingClientRect();
      return [Math.abs(b.left + b.width / 2 - i.left - i.width / 2),
        Math.abs(b.top + b.height / 2 - i.top - i.height / 2)];
    });
    assert.ok(ecarts.every((ecart) => ecart <= 1), JSON.stringify(ecarts));
  }
  await barre.getByRole('button', { name: 'Terminé' }).click();
  await expect(barre).toHaveCount(0);
  return page.evaluate(async () => (await (await fetch('/admin/api/disposition')).json()).rev);
}

const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.accessibilite = { animations: true };
d.reglages.aujourdhui = [];
d.widgets = {};
d.piles = {};
d.pages = [
  { id: 'public-106', elements: [] },
  { id: 'prive-106', prive: true, elements: [] },
  { id: 'prive-107', prive: true, elements: [] },
  { id: 'prive-electricite', prive: true, elements: [] },
];
function placer(p, id, type, config, col, lig, w, h, label = id) {
  d.widgets[id] = { label, type, config };
  d.pages[p].elements.push({ type: 'widget', id, col, lig, w, h });
}
placer(0, 'ville', 'horloge', { variante: 'ville', fuseau: 'Asia/Tokyo' }, 0, 0, 2, 2);
placer(0, 'monde', 'horloge', { variante: 'mondiale', fuseaux: ['Europe/Paris', 'Asia/Tokyo', 'America/New_York', 'Europe/London'] }, 2, 0, 4, 2);
placer(0, 'historique', 'horloge', { style: 'numerique', fuseau: 'UTC' }, 6, 0, 2, 2);
placer(1, 'playstation', 'prive-appareil', { appareil: 'playstation' }, 0, 0, 4, 2, 'PlayStation');
placer(1, 'xbox', 'prive-appareil', { appareil: 'xbox' }, 4, 0, 4, 4, 'Xbox');
placer(1, 'tv', 'prive-appareil', { appareil: 'appletv' }, 4, 4, 4, 2, 'Apple TV');
placer(2, 'freebox-petit', 'prive-appareil', { appareil: 'freebox' }, 0, 0, 2, 2, 'Freebox');
placer(2, 'freebox-moyen', 'prive-appareil', { appareil: 'freebox' }, 2, 0, 4, 2, 'Freebox');
placer(2, 'freebox-grand', 'prive-appareil', { appareil: 'freebox' }, 0, 2, 4, 4, 'Freebox');
placer(2, 'xbox-vertical', 'prive-appareil', { appareil: 'xbox' }, 6, 1, 4, 6, 'Xbox');
placer(3, 'puissance', 'prive-appareil', { appareil: 'enedis', variante: 'enedis-courbe' }, 0, 0, 4, 2, 'Électricité');
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
const sources = creerSourcesPrivees({ env: {} });
const lire = sources.lire;
sources.lire = async (type, id) => {
  if (type === 'enedis') return { ...demoEnedis(Date.parse('2026-03-20T12:00:00Z')), demo: false };
  if (type === 'serveur' && id === 'freebox') {
    return { demo: false, nom: 'Freebox témoin', mesures: [
      { libelle: 'Débit ↓', valeur: 3_750_000, unite: 'o/s' },
      { libelle: 'Débit ↑', valeur: 44_000, unite: 'o/s' },
    ], complements: { fibre: { signal: true } } };
  }
  if (type === 'service' && id === 'freebox') {
    const fin = Date.now();
    return { demo: false, valeurs: [
      { libelle: 'État', valeur: 'En ligne' },
      { libelle: 'Débit ↓', valeur: 3_750_000, unite: 'o/s' },
      { libelle: 'Débit ↑', valeur: 44_000, unite: 'o/s' },
      { libelle: 'Manqués', valeur: 2 },
      { libelle: 'Depuis', valeur: 3720 },
      { libelle: 'Appareils actifs', valeur: [{ nom: 'Tablette', descendant: 900_000 }, { nom: 'Portable' }] },
      { libelle: 'Historique des débits', valeur: Array.from({ length: 61 }, (_, i) => ({
        date: fin - (60 - i) * 60_000, valeurs: [3_750_000 + 1_600_000 * Math.sin(i), 44_000 + 20_000 * Math.cos(i)],
      })) },
    ] };
  }
  const valeur = await lire(type, id);
  if (type !== 'service' || !['playstation', 'xbox'].includes(id)) return valeur;
  return { ...valeur, pochetteId: valeur.imageId, minutesAujourdhui: 66, minutesParJour: [44, 0, 82, 28, 40, 95, 66],
    jeuxRecents: [{ titre: 'Course de démonstration', minutes: 95 },
      { titre: 'Circuit nocturne', minutes: 52 }, { titre: 'Rallye d’hiver', minutes: 32 }] };
};
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees: sources, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);

let sansPort = false;
application.admin.listen(0, '127.0.0.1');
try { await once(application.admin, 'listening'); }
catch (erreur) {
  if (erreur.code !== 'EPERM') throw erreur;
  sansPort = true;
  console.log('Écoute locale refusée. Recette avec le serveur HTTP en mémoire.');
}
const origine = 'http://127.0.0.1:' + (application.admin.address()?.port ?? 8081);
try {
  for (const [width, height] of [[1920, 1080], [1080, 1920]]) {
    for (const colorScheme of ['light', 'dark']) {
      const nom = width + 'x' + height + '-' + colorScheme;
      const navigateur = await chromium.launch({ args: sansPort ? ['--single-process', '--no-zygote'] : [] });
      const erreurs = [];
      try {
        const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
        page.setDefaultTimeout(8000);
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', (r) => r.request().url().startsWith(origine + '/') ? sansPort ? repondreSansPort(r) : r.continue() : r.abort());
        await page.route('**/api/meteo', route => route.fulfill({ json: {
          ville: 'Ville témoin', temperature: 17, min: 12, max: 21, code: 1, jour: true,
          heures: Array.from({ length: 4 }, (_, i) => ({ h: 12 + i, temperature: 17 + i, code: 1 })),
          jours: Array.from({ length: 5 }, (_, i) => ({ date: '2026-03-1' + i, min: 12 + i, max: 20 + i, code: 1 })),
        } }));
        await page.goto(origine);
        const statut = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        })).status, { utilisateur, motDePasse });
        assert.equal(statut, 200);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.goto(origine);
        await expect(page.locator('body')).toHaveClass(/session-ouverte/);
        const nouveautes = page.locator('dialog.nouveautes-feuille[open]');
        await nouveautes.waitFor({ state: 'visible', timeout: 2000 }).catch(() => {});
        if (await nouveautes.count()) {
          await nouveautes.getByRole('button', { name: 'J’ai vu' }).click();
          await expect(nouveautes).toHaveCount(0);
        }
        assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');
        await expect(page.locator('.horloge-villes[data-variante="mondiale"] time')).toHaveCount(4);
        await expect(page.locator('.horloge-villes[data-variante="ville"] h3')).toHaveText('Tokyo');
        await expect(page.locator('[data-id="historique"].horloge')).toBeVisible();
        await page.locator('#points button').nth(1).click();
        const consoleMoyen = page.locator('[data-id="playstation"].appareil-multimedia');
        assert.equal(await consoleMoyen.evaluate((e) => getComputedStyle(e).backgroundColor),
          await page.locator('[data-id="xbox"]').evaluate((e) => getComputedStyle(e).backgroundColor),
          'PlayStation et Xbox utilisent le même verre que les autres widgets');
        await expect(consoleMoyen.locator('.appareil-profil')).toContainText('Joueur de démo');
        await expect(consoleMoyen.locator('.console-infos')).toContainText('Aujourd’hui');
        await expect(consoleMoyen.locator('.appareil-details time').first()).toHaveAttribute('aria-label', /Dernière connexion/);
        await expect(consoleMoyen.locator('header h3')).toHaveText('PlayStation');
        const iconePlayStation = await consoleMoyen.locator('header h3').evaluate((e) => {
          const icone = getComputedStyle(e, '::before');
          return { largeur: icone.width, hauteur: icone.height, image: icone.backgroundImage };
        });
        assert.ok(Math.abs(parseFloat(iconePlayStation.largeur) - 18) < .1
          && Math.abs(parseFloat(iconePlayStation.hauteur) - 18) < .1 && iconePlayStation.image !== 'none',
          'le titre conserve le nom accessible avec l’icône couleur de PlayStation: ' + JSON.stringify(iconePlayStation));
        await expect(page.locator('[data-id="xbox"] .appareil-historique')).toBeVisible();
        await expect(page.locator('[data-id="tv"] .appareil-titre')).toHaveText('Vidéo de démonstration');
        for (const carte of [consoleMoyen]) {
          const mesure = await carte.evaluate((e) => ({
            titre: getComputedStyle(e.querySelector('h3')).fontSize,
            icone: (() => {
              const style = getComputedStyle(e.querySelector('h3'), '::before');
              return { largeur: style.width, hauteur: style.height, image: style.backgroundImage };
            })(),
            contenu: e.querySelector('.appareil-corps').getBoundingClientRect().bottom,
            limite: e.getBoundingClientRect().bottom,
          }));
          assert.ok(parseFloat(mesure.titre) >= 11 && parseFloat(mesure.titre) <= 15);
          assert.ok(Math.abs(parseFloat(mesure.icone.largeur) - 18) < .1
            && Math.abs(parseFloat(mesure.icone.hauteur) - 18) < .1, JSON.stringify(mesure.icone));
          assert.notEqual(mesure.icone.image, 'none');
          assert.ok(mesure.contenu <= mesure.limite, JSON.stringify(mesure));
        }
        await page.screenshot({ animations: 'disabled', path: join(images, nom + '-appareils.png') });

        await page.locator('#points button').nth(2).click();
        const petitFree = page.locator('[data-id="freebox-petit"]');
        const moyenFree = page.locator('[data-id="freebox-moyen"]');
        const grandFree = page.locator('[data-id="freebox-grand"]');
        await expect(petitFree.locator('.freebox-debits b')).toHaveCount(2);
        assert.equal(await grandFree.evaluate((e) => getComputedStyle(e).backgroundColor),
          await page.locator('[data-id="xbox"]').evaluate((e) => getComputedStyle(e).backgroundColor),
          'Freebox conserve le verre commun aux widgets');
        await expect(petitFree.locator('.freebox-infos')).toHaveCount(0);
        await expect(moyenFree.locator('.freebox-courbe h4')).toHaveText('Débits · 5 min');
        await expect(moyenFree.locator('.freebox-infos')).toContainText('1 h 02');
        await expect(grandFree.locator('.freebox-courbe h4')).toHaveText('Débits · 1 h');
        await expect(grandFree.locator('.freebox-hotes li')).toHaveCount(2);
        await expect(grandFree.locator('.freebox-hotes li').last()).toHaveText('Portable');
        await expect(grandFree.locator('.freebox-infos')).toContainText('Appels manqués');
        await expect(page.locator('[data-id="xbox-vertical"][data-format="vertical"]')).toBeVisible();
        for (const carte of [petitFree, moyenFree, grandFree]) {
          const debordements = await carte.evaluate((e) => {
            const bas = e.getBoundingClientRect().bottom;
            return [...e.querySelectorAll('header, .freebox-debits, .freebox-infos, .freebox-courbe, .freebox-hotes')]
              .filter(n => n.getBoundingClientRect().bottom > bas + 1)
              .map(n => [n.className || n.tagName, n.getBoundingClientRect().bottom - bas]);
          });
          assert.deepEqual(debordements, [], nom + ' · ' + await carte.getAttribute('data-id'));
          assert.ok(await carte.locator('.freebox-debits :is(b, span)').evaluateAll((valeurs) =>
            valeurs.every((e) => e.scrollWidth <= e.clientWidth + 1)));
        }
        await page.screenshot({ animations: 'disabled', path: join(images, nom + '-freebox.png') });
        await page.locator('#cadenas').click();
        await page.locator('#barre').getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
        await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
        const galeriePrivee = page.locator('#panneau');
        await galeriePrivee.getByRole('button', { name: /^Freebox :/ }).click();
        const apercuActif = galeriePrivee.locator('.galerie-slide[aria-hidden="false"]');
        await expect(apercuActif.locator('.galerie-nom')).toHaveText('Débits Freebox');
        await galeriePrivee.getByRole('button', { name: 'Widget suivant' }).click();
        await expect(apercuActif.locator('.galerie-nom')).toHaveText('Débits');
        await expect(apercuActif.locator('.galerie-widget-apercu > *')).toHaveCount(1);
        await galeriePrivee.getByRole('button', { name: 'Taille Moyen' }).click();
        const miniDebits = apercuActif.locator('.galerie-widget-apercu .viz-duo .viz-courbe');
        await expect(miniDebits).toHaveCount(2);
        assert.match(await miniDebits.nth(0).getAttribute('aria-label'), /Descendant/);
        assert.match(await miniDebits.nth(1).getAttribute('aria-label'), /Montant/);
        await galeriePrivee.getByRole('button', { name: 'Taille Grand' }).click();
        await expect(apercuActif.locator('.serveur-courbe h4')).toHaveText('Trafic · 1 h');
        for (const [groupe, titre, taille] of [['Synology', 'Résumé'], ['Imprimante', 'Imprimante'],
          ['PlayStation', 'PlayStation'], ['Xbox', 'Xbox', 'Énorme']]) {
          await galeriePrivee.getByRole('button', { name: new RegExp('^' + groupe + ' :') }).click();
          await expect(apercuActif.locator('.galerie-widget-apercu > *')).toHaveCount(1);
          await expect(apercuActif.locator('.galerie-nom')).toHaveText(titre);
          if (groupe === 'PlayStation') await expect(apercuActif.locator('.appareil-multimedia')).toHaveAttribute('data-format', 'moyen');
          if (taille) {
            await galeriePrivee.getByRole('button', { name: 'Taille Moyen', exact: true }).click();
            await expect(apercuActif.locator('.appareil-multimedia')).toHaveAttribute('data-format', 'moyen');
            await galeriePrivee.getByRole('button', { name: 'Taille ' + taille, exact: true }).click();
            await expect(apercuActif.locator('.appareil-multimedia')).toHaveAttribute('data-format', 'vertical');
            await page.screenshot({ animations: 'disabled', path: join(images, nom + '-' + groupe + '.png') });
          }
        }
        await galeriePrivee.getByRole('button', { name: 'Fermer', exact: true }).click();
        await page.locator('#barre').getByRole('button', { name: 'Terminé' }).click();
        await page.locator('#points button').first().click();
        await page.locator('#cadenas').click();
        await page.locator('#barre').getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
        await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
        const galerie = page.locator('#panneau');
        const actif = galerie.locator('.galerie-slide[aria-hidden="false"]');
        await expect(galerie.getByRole('button', { name: /^Appareils :/ })).toHaveCount(0);
        await expect(galerie.getByRole('button', { name: /^Freebox :/ })).toHaveCount(1);
        await expect(galerie.getByRole('button', { name: /^PlayStation :/ })).toHaveCount(1);
        await galerie.getByRole('button', { name: /Météo :/ }).click();
        await expect(actif.locator('.meteo')).toHaveAttribute('data-variante', 'actuelle');
        await galerie.getByRole('button', { name: 'Widget suivant' }).click();
        await expect(actif.locator('.m-heure')).toHaveCount(4);
        await galerie.getByRole('button', { name: 'Widget suivant' }).click();
        await expect(actif.locator('.m-jour')).toHaveCount(5);
        await galerie.getByRole('button', { name: /Disques :/ }).click();
        await expect(actif.locator('.galerie-nom')).toHaveText('Disques du serveur');
        await galerie.getByRole('button', { name: 'Widget suivant' }).click();   // variante SMART (#753)
        await expect(actif.locator('.galerie-nom')).toHaveText('Santé des disques');
        await galerie.getByRole('button', { name: /Horloge :/ }).click();
        for (const variante of ['Horloge', 'Horloge mondiale']) {
          await expect(actif.locator('.galerie-nom')).toHaveText(variante);
          if (variante !== 'Horloge mondiale') await galerie.getByRole('button', { name: 'Widget suivant' }).click();
        }
        await galerie.getByRole('button', { name: 'Taille Grand' }).click();
        await expect(actif.locator('.horloge-villes')).toHaveAttribute('data-format', 'grand');
        await page.screenshot({ animations: 'disabled', path: join(images, nom + '-galerie.png') });
        await galerie.getByRole('button', { name: 'Ajouter le widget' }).click();
        await expect(galerie.getByText('Ajouté à la page.')).toBeVisible();
        await galerie.getByRole('button', { name: 'Fermer', exact: true }).click();
        await expect(galerie).not.toBeVisible();
        await page.locator('[data-id="ville"]').press('Enter');
        await expect(galerie.getByRole('heading', { name: 'Modifier le widget', exact: true })).toBeVisible();
        await galerie.getByRole('button', { name: /Fuseau horaire/ }).click();
        const fuseaux = page.getByRole('dialog', { name: 'Fuseau horaire' });
        await fuseaux.getByRole('searchbox').fill('Toronto');
        await fuseaux.getByRole('button', { name: /America\/Toronto/ }).click();
        await galerie.getByRole('button', { name: 'Appliquer' }).click();
        await expect(page.locator('[data-id="ville"] h3')).toHaveText('Toronto');
        await page.locator('#barre').getByRole('button', { name: 'Terminé' }).click();
        await expect(page.locator('#barre')).toHaveCount(0);
        await page.locator('#points button').nth(3).click();
        await page.locator('#cadenas').click();
        await page.locator('#barre').getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
        await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
        await galerie.getByRole('button', { name: /^Électricité :/ }).click();
        for (const [titre, unite] of [['Puissance', /en kW\b/], ['Heure par heure', /en kWh/]]) {
          await galerie.getByRole('button', { name: 'Widget suivant' }).click();
          await expect(actif.locator('.galerie-nom')).toHaveText(titre);
          await expect(actif.locator('.galerie-description')).toHaveText(unite);
        }
        await galerie.getByRole('button', { name: 'Taille Grand', exact: true }).click();
        await expect(actif.locator('.enedis-heures-jour rect')).toHaveCount(24);
        await galerie.getByRole('button', { name: 'Ajouter le widget' }).click();
        await galerie.getByRole('button', { name: 'Fermer', exact: true }).click();
        await page.locator('#barre').getByRole('button', { name: 'Terminé' }).click();
        await page.reload();
        await page.locator('#points button').nth(3).click();
        await expect(page.locator('.widget-enedis[data-variante="enedis-heures"][data-format="grand"] .enedis-heures-jour rect')).toHaveCount(24);
        await expect(page.locator('[data-id="puissance"] .enedis-mesures')).toContainText('kW');
        const enregistree = await page.evaluate(async () => (await fetch('/admin/api/disposition')).json());
        const monde = Object.entries(enregistree.widgets).find(([id, w]) => id !== 'monde' && w.config.variante === 'mondiale');
        assert.deepEqual(monde?.[1].config.fuseaux, ['Europe/Paris', 'America/New_York', 'Asia/Tokyo']);
        assert.equal(enregistree.widgets.ville.config.fuseau, 'America/Toronto');
        const revision = width === 1920 && colorScheme === 'light' ? await verifierRedimensionnement(page) : enregistree.rev;
        assert.deepEqual(erreurs, []);
        console.log(nom + ' OK');
        // La prochaine session repart de la disposition initiale via les mêmes routes d’administration.
        const remis = await page.evaluate(async (data) => {
          const session = await (await fetch('/admin/api/etat')).json();
          return (await fetch('/admin/api/disposition', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-csrf': session.csrf }, body: JSON.stringify(data) })).status;
        }, { ...d, rev: revision });
        assert.equal(remis, 200);
      } catch (erreur) {
        if (erreurs.length) console.error(erreurs);
        throw erreur;
      } finally { await navigateur.close(); }
    }
  }
  console.log('Captures : ' + images);
} finally {
  application.admin.close();
  application.admin.closeAllConnections();
}
