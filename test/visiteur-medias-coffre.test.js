// Accueil visiteur en rôle `tout` : les accès Plex, Kavita et Radarr vivent dans le coffre (#802).
// Un visiteur voit les vraies affiches des widgets posés sur une page publique, sans jeton ni adresse interne.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerCoffre } from '../server/prive/coffre.js';
import { VARIABLES_COFFRE } from '../server/prive/coffre-portable.js';
import { creerApplication } from './serveur-fixture.mjs';

const JETON_PLEX = 'jeton-plex-fictif-0123456789';
const CLE_KAVITA = 'cle-kavita-fictive-0123456789';
const CLE_RADARR = 'cle-radarr-fictive-0123456789';
const CLE_TAUTULLI = 'cle-tautulli-fictive-0123456789';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const dansTroisJours = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

// Faux Plex, Kavita et Radarr en boucle locale : réponses fictives, jetons vérifiés.
async function servicesFictifs(t) {
  const serveur = createServer((req, res) => {
    const url = new URL(req.url, 'http://local');
    const json = (corps) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(corps)); };
    const image = () => { res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length }); res.end(PNG); };
    if (url.pathname.startsWith('/plex/') && req.headers['x-plex-token'] !== JETON_PLEX) return res.writeHead(401).end();
    if (url.pathname.startsWith('/kavita/') && req.headers['x-api-key'] !== CLE_KAVITA) return res.writeHead(401).end();
    if (url.pathname === '/plex/library/recentlyAdded') {
      return json({ MediaContainer: { size: 1, Metadata: [{ type: 'movie', title: 'Film fictif', year: 2026, thumb: '/library/metadata/101/thumb/1' }] } });
    }
    if (url.pathname === '/plex/photo/:/transcode' && url.searchParams.get('url')?.startsWith('/library/metadata/101/thumb')) return image();
    if (url.pathname === '/plex/status/sessions') return json({ MediaContainer: { size: 0 } });
    if (url.pathname === '/tautulli/api/v2/' && req.headers['x-api-key'] === CLE_TAUTULLI && url.searchParams.get('cmd') === 'get_history') {
      const ligne = { media_type: 'movie', title: 'Film fictif', year: 2026, rating_key: 101, date: Math.floor(Date.now() / 1000) - 60, duration: 3600 };
      return json({ response: { result: 'success', data: { recordsFiltered: 1, data: [ligne] } } });
    }
    if (url.pathname === '/kavita/api/Series/on-deck') return json([{ id: 7, name: 'Livre fictif', hasCoverImage: true }]);
    if (url.pathname === '/kavita/api/Series/metadata') return json({ writers: [{ name: 'Autrice fictive' }] });
    if (url.pathname === '/kavita/api/Image/series-cover' && url.searchParams.get('seriesId') === '7') return image();
    if (url.pathname === '/radarr/api/v3/calendar' && req.headers['x-api-key'] === CLE_RADARR) {
      return json([{ title: 'Sortie fictive', inCinemas: dansTroisJours + 'T00:00:00Z' }]);
    }
    res.writeHead(404).end();
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(() => new Promise(resolve => { serveur.close(resolve); serveur.closeAllConnections(); }));
  return 'http://127.0.0.1:' + serveur.address().port;
}

async function montage(t, acces) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-visiteur-medias-'));
  // Adresses et jetons enregistrés seulement dans le coffre, comme après une saisie dans Réglages ; le conteneur
  // ne déclare que les origines autorisées (contrôle des destinations du coffre).
  creerCoffre({ dossier, env: {}, variablesAutorisees: VARIABLES_COFFRE }).ecrireLot(Object.entries(acces));
  const origine = new URL(acces.PLEX_URL).origin;
  const env = { PLEX_URL_ORIGINES: origine, KAVITA_URL_ORIGINES: origine, RADARR_URL_ORIGINES: origine, TAUTULLI_URL_ORIGINES: origine };
  const app = creerApplication({ role: 'tout', dossierDonnees: dossier, env, journal() {} });
  const ecouter = serveur => new Promise(resolve => serveur.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + serveur.address().port)));
  const publique = await ecouter(app.publique), admin = await ecouter(app.admin);
  t.after(async () => {
    for (const serveur of [app.publique, app.admin]) await new Promise(resolve => { serveur.close(resolve); serveur.closeAllConnections(); });
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  });
  const cookie = () => app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  return { app, publique, admin, cookie };
}

const accesFictifs = racine => ({
  PLEX_URL: racine + '/plex', PLEX_TOKEN: JETON_PLEX,
  KAVITA_URL: racine + '/kavita', KAVITA_KEY: CLE_KAVITA,
  RADARR_URL: racine + '/radarr', RADARR_API_KEY: CLE_RADARR,
  TAUTULLI_URL: racine + '/tautulli', TAUTULLI_API_KEY: CLE_TAUTULLI,
});

function sansSecret(texte, racine) {
  for (const secret of [JETON_PLEX, CLE_KAVITA, CLE_RADARR, CLE_TAUTULLI, racine, '127.0.0.1', '/library/metadata', 'series-cover']) {
    assert.ok(!texte.includes(secret), 'fuite dans la réponse publique : ' + secret);
  }
}

test('visiteur sans session : vraies cartes et vraies affiches des widgets publics, sans jeton ni adresse', async t => {
  const racine = await servicesFictifs(t);
  const { publique, admin, cookie } = await montage(t, accesFictifs(racine));
  for (const [sorte, titre, sousTitre] of [['recents', 'Film fictif', '2026'], ['livres', 'Livre fictif', 'Autrice fictive']]) {
    for (const entetes of [{}, { cookie: cookie() }]) {
      const reponse = await fetch(publique + '/api/medias/' + sorte, { headers: entetes });
      assert.equal(reponse.status, 200);
      const texte = await reponse.text();
      sansSecret(texte, racine);
      const liste = JSON.parse(texte);
      assert.equal(liste.demo, false, 'jamais « Démonstration » sur une source configurée');
      assert.deepEqual(liste.elements.map(({ titre: t, sousTitre: s }) => [t, s]), [[titre, sousTitre]]);
      assert.match(liste.elements[0].imageId, /^[a-f0-9]{24}$/);
      const affiche = await fetch(publique + '/api/image/' + liste.elements[0].imageId, { headers: entetes });
      assert.equal(affiche.status, 200);
      assert.equal(affiche.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await affiche.arrayBuffer()), PNG);
    }
  }
  const sorties = await fetch(publique + '/api/widget/sorties');
  assert.equal(sorties.status, 200);
  const texteSorties = await sorties.text();
  sansSecret(texteSorties, racine);
  assert.equal(JSON.parse(texteSorties).demo, false);
  assert.deepEqual(JSON.parse(texteSorties).elements.map(e => e.titre), ['Sortie fictive']);
  // Identifiant d'affiche inconnu ou mal formé : aucune URL libre.
  assert.equal((await fetch(publique + '/api/image/' + 'a'.repeat(24))).status, 404);
  assert.equal((await fetch(publique + '/api/image/' + encodeURIComponent(racine + '/plex/photo'))).status, 404);
  // Le rôle public reste en lecture seule et les routes privées exigent une vraie session.
  assert.equal((await fetch(publique + '/api/medias/recents', { method: 'POST' })).status, 405);
  assert.equal((await fetch(admin + '/admin/api/prive/medias/recents')).status, 401);
  const prive = await fetch(admin + '/admin/api/prive/medias/recents', { headers: { cookie: cookie() } });
  assert.equal(prive.status, 200);
  assert.equal((await prive.json()).elements[0].titre, 'Film fictif');
});

test('widget retiré des pages publiques : le visiteur ne lit plus la source du coffre ni ses affiches', async t => {
  const racine = await servicesFictifs(t);
  const { app, publique } = await montage(t, accesFictifs(racine));
  const avant = await (await fetch(publique + '/api/medias/recents')).json();
  const imageId = avant.elements[0].imageId;
  const disposition = structuredClone(app.stockage.lire());
  for (const page of disposition.pages) {
    if (!page.prive) page.elements = page.elements.filter(it => !(it.type === 'widget' && it.id === 'recents'));
  }
  const ecriture = app.stockage.ecrire(disposition);
  assert.ok(ecriture.ok, ecriture.erreurs?.join(', '));
  const apres = await (await fetch(publique + '/api/medias/recents')).json();
  assert.ok(!apres.elements.some(e => e.titre === 'Film fictif'));
  assert.equal((await fetch(publique + '/api/image/' + imageId)).status, 404);
  // Kavita reste posé en public et continue d'être servi.
  assert.equal((await (await fetch(publique + '/api/medias/livres')).json()).demo, false);
});

test('source du coffre injoignable : état honnête (503), jamais de démonstration', async t => {
  const racine = await servicesFictifs(t);
  const { publique } = await montage(t, { ...accesFictifs(racine), KAVITA_URL: racine + '/absent', PLEX_TOKEN: 'jeton-refuse-fictif' });
  for (const sorte of ['recents', 'livres']) {
    const reponse = await fetch(publique + '/api/medias/' + sorte);
    assert.equal(reponse.status, 503, sorte);
    sansSecret(await reponse.text(), racine);
  }
});

test('visiteur : Activité Plex, Classement et Historique lisent Plex et Tautulli du coffre, jamais la démonstration', async t => {
  const racine = await servicesFictifs(t);
  const { publique } = await montage(t, accesFictifs(racine));
  const lire = async chemin => {
    const reponse = await fetch(publique + chemin);
    assert.equal(reponse.status, 200, chemin);
    const texte = await reponse.text();
    sansSecret(texte, racine);
    return JSON.parse(texte);
  };
  const lecture = await lire('/api/widget/lecture');
  assert.equal(lecture.demo, false);
  assert.deepEqual(lecture.lectures, []);
  const historique = await lire('/api/widget/historique');
  assert.equal(historique.demo, false);
  assert.equal(historique.total, 1);
  const classement = await lire('/api/widget/classement');
  assert.equal(classement.demo, false);
  assert.deepEqual(classement.elements.map(e => e.titre), ['Film fictif']);
  assert.match(classement.elements[0].imageId, /^[a-f0-9]{24}$/);
  const vignette = await fetch(publique + '/api/image/' + classement.elements[0].imageId);
  assert.equal(vignette.status, 200);
  assert.deepEqual(Buffer.from(await vignette.arrayBuffer()), PNG);
});
