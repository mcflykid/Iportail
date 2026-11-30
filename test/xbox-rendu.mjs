// Recette manuelle de l'app Xbox : captures par état, taille et thème (données fictives).
// Utilisation : PLAYWRIGHT_MODULE=… CHROMIUM_BIN=… SORTIE=<dossier> node test/xbox-rendu.mjs [prefixe] [etat,…]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { ErreurSessionXbox } from '../server/prive/sources/xbox-native.js';

if (!process.env.PLAYWRIGHT_MODULE) process.exit(0);
const pw = await import(process.env.PLAYWRIGHT_MODULE);
const { chromium, webkit } = pw.chromium ? pw : pw.default;
const sortie = process.env.SORTIE ?? join(tmpdir(), 'xbox-captures');
await mkdir(sortie, { recursive: true });
const prefixe = process.argv[2] ?? 'apres';
const etatsDemandes = process.argv[3]?.split(',');
const dossier = await mkdtemp(join(tmpdir(), 'xbox-donnees-'));
const utilisateur = 'recette-xbox';
const motDePasse = randomBytes(24).toString('hex');
let application, code, etat = 'complet';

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
  socket.push(Buffer.from([requete.method() + ' ' + url.pathname + url.search + ' HTTP/1.1',
    ...champs.map(([n, v]) => n + ': ' + v), '', ''].join('\r\n')));
  if (corps.length) socket.push(corps);
  await fin; socket.destroy();
  const brut = Buffer.concat(reponse);
  const separation = brut.indexOf('\r\n\r\n');
  const lignes = brut.subarray(0, separation).toString('latin1').split('\r\n');
  const ligne = lignes.shift();
  const headers = {};
  for (const l of lignes) {
    const i = l.indexOf(':'), nom = l.slice(0, i).toLowerCase(), v = l.slice(i + 1).trim();
    headers[nom] = nom === 'set-cookie' && headers[nom] ? headers[nom] + '\n' + v : v;
  }
  const donnees = brut.subarray(separation + 4);
  const body = headers['transfer-encoding'] === 'chunked' ? dechunk(donnees) : donnees;
  delete headers['transfer-encoding']; delete headers.connection;
  await route.fulfill({ status: Number(ligne.split(' ')[1]), headers, body });
}

const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.aujourdhui = [];
d.widgets = {}; d.piles = {};
d.pages = [{ id: 'public-128', elements: [] }];
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));

// Images fictives : un petit SVG embarqué n'est pas possible (types limités) ; l'identifiant d'image reste celui de la démo.
const sources = creerSourcesPrivees({ env: {} });
const lire = sources.lire;
const date = '2026-11-29T21:12:00Z';
const jeux = (imageId) => [
  { titre: 'Circuit nocturne', imageId, score: 440, date: '2026-11-29T20:10:00Z' },
  { titre: 'Rallye du soir', imageId, score: 0, date: '2026-11-27T18:00:00Z' },
  { titre: 'Une très longue aventure nocturne au bord de l’océan', imageId, score: 1210 },
];
const succes = (imageId) => [
  { titre: 'Premier podium', imageId, date, score: 10 },
  { titre: 'La dernière ligne droite et un titre assez long', imageId, date: '2026-11-28T09:00:00Z', score: 25 },
  { titre: 'Roi de la piste', imageId, date: '2026-11-20T09:00:00Z' },
];
const ETATS = {
  'en-jeu': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', pochetteId: b.imageId, valeurs: [
    ['Gamerscore', 50880], ['Statut', 'En jeu'], ['En cours', 'Circuit nocturne'], ['Amis', 12], ['Abonnés', 18], ['Abonnem.', 9],
    ['Offre Xbox', 'Gold'], ['Game Pass', 'Actif'], ['Jeux récents', jeux(b.imageId)], ['Réalisations récentes', succes(b.imageId)]] }),
  'en-ligne': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', pochetteId: undefined, valeurs: [
    ['Gamerscore', 50880], ['Statut', 'En ligne'], ['Amis', 12], ['Abonnés', 18], ['Abonnem.', 9], ['Game Pass', 'Inactif'],
    ['Jeux récents', jeux(b.imageId)], ['Réalisations récentes', succes(b.imageId)]] }),
  absent: (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Gamerscore', 50880], ['Statut', 'Absent'], ['Amis', 12], ['Jeux récents', jeux(b.imageId)]] }),
  'hors-ligne': (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Gamerscore', 50880], ['Statut', 'Hors ligne'], ['Dern. conn', date], ['Amis', 3], ['Abonnés', 1], ['Abonnem.', 0],
    ['Offre Xbox', 'Gold'], ['Game Pass', 'Inactif'], ['Jeux récents', jeux(b.imageId)], ['Réalisations récentes', succes(b.imageId)]] }),
  partiel: (b) => ({ ...b, demo: false, pseudo: 'PortailDemo', valeurs: [
    ['Statut', 'Hors ligne'], ['Gamerscore', 50880], ['Profil relevé', '2026-11-29T18:30:00Z'], ['Présence relevée', '2026-11-29T18:30:00Z']] }),
  'sans-image': (b) => ({ ...b, demo: false, imageId: undefined, pochetteId: undefined, pseudo: 'PortailDemo', valeurs: [
    ['Gamerscore', 50880], ['Statut', 'En jeu'], ['En cours', 'Circuit nocturne'],
    ['Jeux récents', jeux(undefined)], ['Réalisations récentes', succes(undefined)]] }),
  'a-relier': (b) => b,
  expiree: () => { throw new ErreurSessionXbox(); },
  erreur: () => { throw new Error('panne'); },
};
sources.lire = async (type, nom) => {
  const base = await lire(type, nom);
  if (type !== 'service' || nom !== 'xbox') return base;
  const r = ETATS[etat](base);
  return Array.isArray(r.valeurs?.[0]) ? { ...r, valeurs: r.valeurs.map(([libelle, valeur]) => ({ libelle, valeur })) } : r;
};
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees: sources, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);

// Parcours scriptés (clavier, focus, détail, retour, liaison) : INTERACTIONS=1.
async function parcours(page, label) {
  const ouvrir = (nomEtat) => { etat = nomEtat; return page.evaluate(async () => {
    document.querySelectorAll('dialog[open]').forEach((x) => x.close());
    const { ouvrirApp } = await import('/app/modules/xbox/xbox.js');
    await ouvrirApp({ autorise: () => true });
  }); };
  const verifier = (condition, message) => { if (!condition) { console.log('ECHEC', label, message); process.exitCode = 1; } else console.log('ok', label, message); };
  // Régression : l’animation d’entrée ne doit pas élargir la zone défilante.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => document.body.classList.remove('reduire-animations'));
  await ouvrir('en-jeu'); await page.waitForSelector('.xbox-ligne');
  const surplus = await page.evaluate(() => { const c = document.querySelector('.xbox-corps'); return c.scrollWidth - c.clientWidth; });
  verifier(surplus <= 0, 'aucun débordement horizontal pendant l’animation (' + surplus + ' px)');
  await page.waitForTimeout(400);
  const noms = await page.evaluate(() => [...document.querySelectorAll('dialog.xbox-fenetre button, dialog.xbox-fenetre a')].filter((n) => n.offsetParent).map((n) => (n.getAttribute('aria-label') || n.textContent).trim()));
  verifier(!noms.some((n) => /^(×|Fermer)/.test(n)), 'aucune croix de sortie dans l’app (' + noms.length + ' commandes)');
  const petites = await page.evaluate(() => [...document.querySelectorAll('dialog.xbox-fenetre button, dialog.xbox-fenetre a')].filter((n) => n.offsetParent).filter((n) => { const r = n.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map((n) => n.className));
  verifier(petites.length === 0, 'cibles tactiles ≥ 44 px ' + petites.join(','));
  // Tab atteint le bouton d’actualisation puis les lignes, dans l’ordre visuel.
  await page.locator('.xbox-ligne').first().focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.xbox-detail');
  verifier(await page.locator('.xbox-retour').isVisible(), 'bouton ‹ visible dans le détail');
  verifier((await page.locator('.xbox-titre').textContent()) === 'Jeu', 'titre du détail');
  verifier(await page.locator('.xbox-detail-titre').textContent() === 'Circuit nocturne', 'détail du jeu choisi');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForSelector('.xbox-accueil');
  verifier(await page.evaluate(() => document.activeElement?.dataset?.cle === 'j0'), 'focus rendu à la ligne d’origine (clavier)');
  await page.locator('[data-cle="s1"]').click();
  await page.waitForSelector('.xbox-detail[data-type="succes"]');
  await page.locator('.xbox-retour').click();
  await page.waitForSelector('.xbox-accueil');
  verifier(await page.evaluate(() => document.activeElement?.dataset?.cle === 's1'), 'focus rendu à la ligne d’origine (clic)');
  // Liaison : sans application configurée, puis avec code Microsoft fictif.
  await ouvrir('a-relier'); await page.waitForSelector('.xbox-etat-vide');
  await page.getByRole('button', { name: 'Relier mon compte' }).click();
  await page.waitForSelector('.xbox-note[data-ton="attention"]');
  verifier(/n’est pas encore configurée/.test(await page.locator('.xbox-note').textContent()), 'application Xbox absente expliquée');
  let appels = 0;
  await page.route('**/admin/api/prive/boutique/fiche/xbox', (r) => r.fulfill({ json: { acces: [{ id: 'client', renseigne: true }] } }));
  await page.route('**/admin/api/prive/xbox/autoriser', (r) => {
    appels++;
    if (appels < 3) return r.fulfill({ json: { etat: 'attente', code: 'ABCD-1234', verification: 'https://www.microsoft.com/link' } });
    etat = 'en-jeu';
    return r.fulfill({ json: { etat: 'accorde' } });
  });
  await page.getByRole('button', { name: 'Relier mon compte' }).click();
  await page.waitForSelector('.xbox-code-valeur');
  verifier((await page.locator('.xbox-code-valeur').textContent()) === 'ABCD-1234', 'code de liaison affiché');
  verifier((await page.locator('.xbox-code a').getAttribute('href')) === 'https://www.microsoft.com/link', 'lien Microsoft');
  // Régression : « Actualiser » pendant l’attente du code ne doit pas arrêter le suivi.
  await page.evaluate(() => { navigator.clipboard.writeText = async () => {}; });
  await page.getByRole('button', { name: 'Copier le code' }).click();
  verifier(await page.getByRole('button', { name: 'Code copié' }).count() === 1, 'copie du code confirmée');
  // Régression : le suivi de la liaison redessine l’écran sans perdre le focus clavier ni la confirmation de copie.
  await page.locator('.xbox-code a').focus();
  const avantSuivi = appels;
  await page.waitForFunction(() => true);
  const debut = Date.now();
  while (appels === avantSuivi && Date.now() - debut < 9000) await page.waitForTimeout(250);
  verifier(appels > avantSuivi, 'le suivi de la liaison a eu lieu');
  await page.waitForTimeout(300);
  verifier(await page.evaluate(() => document.activeElement?.dataset?.cle === 'lien-microsoft'), 'le focus reste sur « Ouvrir la page Microsoft » après le suivi');
  verifier(await page.getByRole('button', { name: 'Code copié' }).count() === 1, 'la confirmation de copie survit au suivi');
  await page.locator('.xbox-etat-vide').getByRole('button', { name: 'Actualiser' }).click();
  await page.waitForSelector('.xbox-accueil', { timeout: 20000 });
  verifier(await page.locator('.xbox-gamertag').textContent() === 'PortailDemo', 'profil affiché après liaison accordée');
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((x) => x.close()));
}
const origine = 'http://127.0.0.1:8081';
const TAILLES = [['iphone', 430, 932, true], ['ipad', 1024, 1366, true], ['ipad-paysage', 1366, 1024, true], ['bureau', 1440, 900, false]];
const noms = etatsDemandes ?? Object.keys(ETATS);
const moteurs = process.env.MOTEUR === 'webkit' ? [['webkit', webkit]] : [['chromium', chromium]];
try {
  for (const [nomMoteur, moteur] of moteurs) {
    const navigateur = await moteur.launch({ executablePath: nomMoteur === 'chromium' ? process.env.CHROMIUM_BIN || undefined : undefined });
    for (const [taille, width, height, tactile] of TAILLES) for (const colorScheme of ['light', 'dark']) {
      const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: tactile });
      page.setDefaultTimeout(8000);
      const erreurs = []; const errs = () => erreurs.join('|');
      page.on('pageerror', (e) => { erreurs.push(e.message); console.log('PAGEERROR', e.message); });
      await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? repondreSansPort(route) : route.abort());
      await page.goto(origine);
      const statutConnexion = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).status, { utilisateur, motDePasse });
      assert.equal(statutConnexion, 200);
      await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
      await page.reload();
      await page.waitForTimeout(1500); 
      if (process.env.INTERACTIONS) { await parcours(page, nomMoteur + '/' + taille + '/' + colorScheme); await page.close(); continue; }
      for (const nomEtat of noms) {
        etat = nomEtat;
        await page.evaluate(async () => {
          const { ouvrirApp } = await import('/app/modules/xbox/xbox.js');
          await ouvrirApp({ autorise: () => true });
        });
        await page.waitForTimeout(700);
        console.log('SCROLL', taille, colorScheme, nomEtat, await page.evaluate(() => { const c = document.querySelector('.xbox-corps'); return c ? c.scrollWidth + '/' + c.clientWidth + ' ' + [...c.querySelectorAll('*')].filter((n) => n.getBoundingClientRect().right > c.getBoundingClientRect().right + 0.5).slice(0,3).map((n) => n.className + ':' + Math.round(n.getBoundingClientRect().right - c.getBoundingClientRect().right)).join(',') : ''; }));
        const debordement = await page.evaluate(() => {
          const f = document.querySelector('dialog[data-app-source="xbox"][open], dialog.xbox-fenetre[open]');
          if (!f) return 'fenetre absente';
          return [...f.querySelectorAll('*')].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'visible'
            && n.clientWidth > 0).slice(0, 3).map((n) => n.className || n.tagName).join(',');
        });
        if (process.env.INSPECTER) console.log(await page.evaluate((sel) => document.elementsFromPoint(...sel).slice(0, 6).map((n) => n.tagName + '.' + n.className + ' ' + getComputedStyle(n).outline + ' | ' + getComputedStyle(n).border + ' bs:' + getComputedStyle(n).boxShadow), JSON.parse(process.env.INSPECTER)));
        const fichier = join(sortie, [prefixe, nomMoteur === 'webkit' ? 'webkit' : null, nomEtat, taille, colorScheme === 'dark' ? 'sombre' : 'clair'].filter(Boolean).join('-') + '.png');
        await page.screenshot({ path: fichier });
        if (debordement) console.log('DEBORDEMENT', nomEtat, taille, colorScheme, debordement);
        await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((x) => x.close()));
        await page.waitForTimeout(150);
      }
      if (erreurs.length) console.log('ERREURS', taille, colorScheme, erreurs);
      await page.close();
    }
    await navigateur.close();
  }
} catch (e) { console.error(e); process.exitCode = 1; } finally { process.exit(process.exitCode ?? 0); }
