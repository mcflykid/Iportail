// Recette manuelle avec une installation Playwright déjà présente hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { DatabaseSync } from 'node:sqlite';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
import { lireEntetes } from './entetes-http.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Centre de notifications', { playwright: true });

const { chromium } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-129-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-129-captures-'));
const utilisateur = 'recette-widgets';
const motDePasse = randomBytes(24).toString('hex');
const maintenant = Date.parse('2026-11-24T17:15:00Z');
let application, code, barriere, simulerErreur;
const centre = '/admin/api/prive/notifications/centre';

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
  // Seuls le délai et la panne sont simulés. Les autres réponses passent par le vrai routeur.
  if (url.pathname === centre && requete.method() === 'GET') {
    if (barriere) await barriere;
    if (simulerErreur) return route.fulfill({ status: 503, json: {} });
  }
  const socket = new Duplex({ read() {}, write(bloc, _, fin) { reponse.push(bloc); fin(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  (url.port === '8080' ? application.publique : application.admin).emit('connection', socket);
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
d.pages = [{ id: 'accueil', elements: [{ type: 'systeme', id: 'reglages', col: 0, lig: 0, w: 1, h: 1 },
  { type: 'app', id: 'plex', col: 1, lig: 0, w: 1, h: 1 }] }, { id: 'prive-129', prive: true, elements: [] }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
application = creerApplication({
  dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' }, horlogeSupervision: () => maintenant,
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
const depot = creerCentreNotifications(db);
const origine = 'http://127.0.0.1:8081';
const ajouter = (type, date, gravite = 'avertissement') => depot.ajouter({ type, variante: 'incident', date, gravite, banniere: true });
try {
  for (const [width, height, colorScheme] of [
    [1920, 1080, 'light'], [1920, 1080, 'dark'],
    [1080, 1920, 'light'], [1080, 1920, 'dark'],
    [430, 932, 'light'], [430, 932, 'dark'],
  ]) {
    const nom = width + 'x' + height + '-' + colorScheme;
    const navigateur = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() });
    try {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width === 430 });
      const page = await contexte.newPage();
      await page.clock.setFixedTime(new Date(maintenant));
      const erreurs = [];
      page.on('pageerror', (e) => erreurs.push(e.message));
      page.setDefaultTimeout(8000);
      await contexte.route('https://plex.example.org/', (r) => r.fulfill({ body: 'Plex de recette' }));
      await contexte.route('**/*', (r) => {
        if (r.request().url().startsWith(origine + '/')) return repondreSansPort(r);
        if (r.request().url() === 'https://plex.example.org/') return r.fallback();
        return r.abort();
      });
      await page.goto(origine);
      const statut = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })).status, { utilisateur, motDePasse });
      assert.equal(statut, 200);
      db.exec('DELETE FROM centre_notifications');
      const ancien = ajouter('service-plex', maintenant - 26 * 3_600_000);
      ajouter('sauvegarde-portail', maintenant - 3 * 86_400_000);
      // Aperçu des trois dernières non lues : Synology et la pile Plex d’abord ; chaque effacement fait remonter la suivante.
      const sonarr = ajouter('service-sonarr', maintenant - 38 * 60_000);
      const raid = ajouter('raid', maintenant - 18 * 60_000, 'critique');
      const plex1 = ajouter('service-plex', maintenant - 11 * 60_000);
      const plex2 = ajouter('service-plex', maintenant - 10 * 60_000);
      const syno = ajouter('synology', maintenant - 8 * 60_000);
      let relacher;
      barriere = new Promise((resolve) => { relacher = resolve; });
      await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
      await page.goto(origine);
      const dialogue = page.locator('#centre-notifications');
      const carte = (id) => dialogue.locator('[data-notification="' + id + '"]');
      const afficher = async () => {
        // Le centre s'ouvre par le bouton date et heure de la barre d'état (étape 2 ; plus de tuile dans le Centre de contrôle).
        await page.locator('#bouton-notifications').click();
        await dialogue.waitFor();
      };
      const capturer = (suffixe = '') => page.screenshot({ animations: 'disabled', path: join(images, nom + suffixe + '.png') });
      // Feuille « Depuis votre dernière visite » (journal, #532) ouverte après la connexion : on la referme d’abord.
      const nouveautes = page.locator('dialog.nouveautes-feuille[open]');
      if (await nouveautes.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
        await nouveautes.getByRole('button', { name: 'J’ai vu' }).click();
        await nouveautes.waitFor({ state: 'detached' });
      }
      await afficher();
      await page.getByText('Chargement…', { exact: true }).waitFor();
      if (nom === '430x932-light') await capturer('-chargement');
      relacher();
      barriere = null;
      await carte(plex2).waitFor();
      assert.equal(await carte(plex1).count(), 0);
      assert.equal(await carte(raid).count(), 0, 'au-delà des trois dernières non lues');
      assert.equal(await dialogue.getByRole('heading', { name: 'Plus tôt' }).count(), 0);
      await dialogue.getByText('3 dernières sur 7 non lues', { exact: true }).waitFor();
      assert.equal(await dialogue.getByRole('button', { name: 'Tout effacer' }).count(), 0);
      await dialogue.getByRole('button', { name: 'Tout afficher dans Notifications' }).waitFor();
      assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');
      assert.equal(await dialogue.evaluate((n) => getComputedStyle(n).animationDuration), '0.28s');
      const mesures = await dialogue.evaluate((el) => {
        const c = el.querySelector('.notifications-contenu').getBoundingClientRect();
        const h = el.querySelector('.notifications-heure').getBoundingClientRect();
        return { x: c.x, width: c.width, heure: h.width, deborde: el.scrollWidth > el.clientWidth };
      });
      assert.ok(!mesures.deborde && mesures.heure > 150);
      if (width === 430) assert.equal(mesures.x, 12);
      await capturer();
      await carte(plex2).click();
      await carte(plex1).waitFor();
      if (nom === '1080x1920-dark') await capturer('-deplie');
      await dialogue.getByRole('button', { name: 'Afficher moins' }).click();
      assert.equal(await carte(plex1).count(), 0);
      await carte(plex2).click();
      const armer = dialogue.getByRole('button', { name: 'Préparer l’effacement de Plex' });
      await armer.click();
      assert.equal(await carte(plex1).count(), 1);
      await dialogue.locator('.notification-confirmer').click();
      await carte(plex2).waitFor({ state: 'detached' });
      await carte(raid).waitFor();
      await carte(sonarr).waitFor();

      // Glissement souris et contact tactile avec les événements natifs de Chromium.
      await carte(syno).scrollIntoViewIfNeeded();
      const r = await carte(syno).boundingBox();
      const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
      if (width === 430) {
        const cdp = await contexte.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 95, y }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      } else {
        await page.mouse.move(x, y); await page.mouse.down();
        await page.mouse.move(x - 95, y, { steps: 9 }); await page.mouse.up();
      }
      const supprimer = dialogue.locator('#notification-effacer-' + syno);
      await supprimer.waitFor();
      if (nom === '430x932-dark') await capturer('-balayage');
      await supprimer.click();
      await carte(syno).waitFor({ state: 'detached' });

      await carte(raid).focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await carte(sonarr).evaluate((n) => n === document.activeElement), true);
      await page.keyboard.press('Delete');
      await carte(sonarr).waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
      await dialogue.waitFor({ state: 'hidden' });

      if (nom === '1920x1080-light') {
        await afficher();
        await carte(ancien).focus();
        const ouverture = contexte.waitForEvent('page');
        await page.keyboard.press('Enter');
        const app = await ouverture;
        await app.waitForURL('https://plex.example.org/');
        await app.close();
        await dialogue.waitFor({ state: 'hidden' });
        assert.equal(depot.lire(maintenant).find((e) => e.id === ancien).lu, true);
      }

      const idBanniere = ajouter('service-plex', maintenant);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // provoque la relecture du centre
      await page.locator('.notification-banniere').waitFor();
      if (nom === '1920x1080-dark') {
        await capturer('-banniere');
        const idRemplacement = depot.ajouter({ type: 'service-plex', variante: 'test', date: maintenant, gravite: 'info', banniere: true });
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await page.locator('.notification-banniere').getByText('Notification de test.').waitFor();
        assert.equal(await page.locator('.notification-banniere').count(), 1);
        const ouverture = contexte.waitForEvent('page');
        await page.locator('.notification-banniere .notification-annonce').click();
        const app = await ouverture;
        await app.waitForURL('https://plex.example.org/');
        await app.close();
        assert.equal(await page.locator('.notification-banniere').count(), 0);
      } else {
        await page.getByRole('button', { name: 'Fermer la bannière' }).click();
      }

      await afficher();
      if (width === 430) {
        await page.evaluate(() => {
          document.body.classList.add('transparence-reduite', 'reduire-animations');
          document.body.style.setProperty('--echelle-texte', '1.6');
        });
        assert.equal(await dialogue.evaluate((n) => getComputedStyle(n).animationName), 'none');
        assert.equal(await dialogue.locator('.notification-devant').first().evaluate((n) => getComputedStyle(n).backdropFilter), 'none');
        assert.equal(await dialogue.evaluate((n) => n.scrollWidth <= n.clientWidth), true);
        assert.equal(await dialogue.evaluate((n) => getComputedStyle(n).fontSize), '25.6px');
        await capturer('-accessibilite');
      }
      // L’aperçu ne propose plus « Tout effacer » : l’état vide vient de notifications toutes lues.
      db.exec('UPDATE centre_notifications SET lu=1');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await dialogue.getByText('Aucune nouvelle notification.', { exact: true }).waitFor();
      if (nom === '430x932-light') await capturer('-vide');
      await page.keyboard.press('Escape');
      simulerErreur = true;
      await afficher();
      await dialogue.getByText('Le Centre est momentanément indisponible.').waitFor();
      if (nom === '430x932-light') await capturer('-erreur');
      simulerErreur = false;
      await dialogue.getByRole('button', { name: 'Réessayer' }).click();
      await dialogue.getByText('Aucune nouvelle notification.', { exact: true }).waitFor();
      assert.deepEqual(erreurs, []);
      console.log(nom, mesures);
    } finally { await navigateur.close(); }
  }
} finally {
  db.close();
  await application.supervision.arreter();
  await rm(dossier, { recursive: true, force: true });
}
console.log('Captures ' + images);
