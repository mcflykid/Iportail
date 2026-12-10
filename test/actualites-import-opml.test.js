import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { creerMoteur, telechargerFlux } from '../modules/actualites/serveur/index.js';
import { creerCoffre } from '../server/prive/coffre.js';

const route = '/admin/api/prive/actualites/import-opml/';
const limite = 512 * 1024;
const opml = (lignes) => '<opml><body>' + lignes + '</body></opml>';
const flux = (titre, url) => `<outline text="${titre}" xmlUrl="${url}"/>`;

async function http(serveur, chemin, { session, origine = 'http://localhost', csrf = session?.csrf,
  corps = '', type = 'application/xml', morcele = false, methode = 'POST' } = {}) {
  const reponse = [];
  const socket = new Duplex({ read() {}, write(bloc, _, finir) { reponse.push(bloc); finir(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  const octets = Buffer.from(corps);
  const cible = chemin.startsWith('/') ? chemin : route + chemin;
  const entetes = [`${methode} ${cible} HTTP/1.1`, 'Host: localhost', 'Connection: close',
    'Content-Type: ' + type, morcele ? 'Transfer-Encoding: chunked' : 'Content-Length: ' + octets.length];
  if (origine) entetes.push('Origin: ' + origine);
  if (csrf) entetes.push('X-CSRF: ' + csrf);
  if (session) entetes.push('Cookie: ' + session.cookie);
  socket.push(Buffer.from(entetes.join('\r\n') + '\r\n\r\n'));
  if (morcele) socket.push(Buffer.from(octets.length.toString(16) + '\r\n'));
  if (octets.length) socket.push(octets);
  if (morcele) socket.push(Buffer.from('\r\n0\r\n\r\n'));
  await fin;
  socket.destroy();
  const brut = Buffer.concat(reponse).toString('utf8');
  const i = brut.indexOf('\r\n\r\n');
  return { statut: Number(brut.split(' ')[1]), entetes: brut.slice(0, i), texte: brut.slice(i + 4) };
}

function installer(t, actualites = {}, env = {}) {
  const dossier = mkdtempSync(join(tmpdir(), 'actualites-import-'));
  const app = creerApplication({ modulesActifs: ['actualites'], dossierDonnees: dossier, env: { DEV: '1', ...env }, journal() {}, actualites });
  t.after(async () => { await app.supervision.arreter(); rmSync(dossier, { recursive: true, force: true }); });
  function connecter() {
    const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
    return { cookie, csrf: app.auth.session({ headers: { cookie } }).csrf };
  }
  return { dossier, app, connecter };
}

test('la route OPML refuse accès local sans session, origine incorrecte, corps excessif et XML hors limites', async (t) => {
  const { app, connecter } = installer(t, {}, { AUTH_DESACTIVEE: '1' });
  const session = connecter();
  const document = opml(flux('Journal', 'https://journal.example/rss'));
  const apercu = (options) => http(app.admin, 'apercu', { session, corps: document, ...options });
  assert.equal((await apercu({ session: null, csrf: 'essai' })).statut, 401);
  assert.equal((await apercu({ csrf: null })).statut, 403);
  for (const origine of [null, 'https://localhost', 'http://autre.example']) {
    assert.equal((await apercu({ origine })).statut, 403);
  }
  assert.equal((await http(app.publique, 'apercu', { session, methode: 'GET' })).statut, 404);
  assert.equal((await http(app.publique, 'apercu', { session, corps: document })).statut, 405);
  assert.equal((await apercu({ type: 'application/json' })).statut, 400);
  assert.equal((await apercu({ corps: ' '.repeat(limite + 1) })).statut, 413);
  assert.equal((await apercu({ corps: ' '.repeat(limite + 1), morcele: true })).statut, 413);
  assert.equal((await apercu({ corps: document.padEnd(limite) })).statut, 200);
  for (const corps of [Buffer.from([0xc3, 0x28]), '<opml><body></opml>',
    '<!DOCTYPE opml [<!ENTITY externe SYSTEM "https://exemple.example/donnees">]>' + document,
    opml(flux('&inconnue;', 'https://journal.example/rss')),
    opml('<outline text="Sous-dossier">'.repeat(40) + '</outline>'.repeat(40)),
    opml(flux('Répété', 'https://journal.example/rss').repeat(101)),
    opml(flux('Local', 'https://192.168.10.11/rss'))]) {
    const r = await apercu({ corps });
    assert.equal(r.statut, 400, r.texte);
    assert.doesNotMatch(r.texte, /192\.168|exemple\.example|inconnue/);
  }
});

test('l’aperçu est hors réseau et la confirmation de lot est privée, expirante et sans doublon', async (t) => {
  let date = Date.now();
  const hostnames = [], requetes = [];
  const options = { horloge: () => date, telecharger: (url, cache, { annulation }) => telechargerFlux(url, cache, {
    annulation,
    resoudre: async (hote) => {
      hostnames.push(hote);
      return [{ address: hote === 'intranet.example' ? '192.168.10.11' : '93.184.216.34', family: 4 }];
    },
    requete: async (destination) => {
      requetes.push(destination.hostname);
      return { statut: 200, texte: '<rss><channel><title>Sujet fictif</title></channel></rss>' };
    },
  }) };
  const { app, connecter, dossier } = installer(t, options);
  const session = connecter(), autre = connecter();
  const moteurHistorique = creerMoteur({ dossier, ...options });
  const url = 'https://journal.example/rss?edition=exemple';
  const urlNouvelle = 'https://article.example/rss?token=valeur-exemple';
  moteurHistorique.abonner([{ url, titre: 'Original', categorie: 'Rubrique initiale' }]);
  const moteur = () => creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }), ...options });
  const corps = opml('<outline text="Culture &amp; société">' + flux('Déjà présent', url) +
    flux('Nouveau valeur-exemple ' + urlNouvelle, urlNouvelle) + flux('Copie', urlNouvelle + '#copie') +
    flux('Hôte à vérifier par le collecteur', 'https://intranet.example/rss') + '</outline>');
  const apercu = () => http(app.admin, 'apercu', { session, corps });
  const confirmer = (lot, options = {}) => http(app.admin, 'confirmer',
    { session, corps: JSON.stringify({ lot }), type: 'application/json', ...options });
  const r = await apercu();
  assert.equal(r.statut, 200);
  assert.match(r.entetes, /cache-control: private, no-store/i);
  assert.doesNotMatch(r.texte, /https:\/\/|edition=exemple|intranet\.example|valeur-exemple/);
  const premier = JSON.parse(r.texte);
  assert.deepEqual(premier.sources.map(({ titre, categorie, doublon }) => [titre, categorie, doublon]), [
    ['Déjà présent', 'Culture & société', true], ['Nouveau', 'Culture & société', false],
    ['Hôte à vérifier par le collecteur', 'Culture & société', false],
  ]);
  assert.equal(premier.doublonsDocument, 1);
  assert.deepEqual(hostnames, []);
  assert.equal(moteur().reglages().sources.length, 1);
  assert.equal((await confirmer(premier.lot, { session: autre })).statut, 400);
  assert.equal((await confirmer(premier.lot, { csrf: null })).statut, 403);
  assert.equal((await confirmer(premier.lot, { origine: null })).statut, 403);
  assert.equal((await confirmer(premier.lot, { corps: JSON.stringify({ lot: premier.lot, url }) })).statut, 400);
  date += 10 * 60_000;
  assert.equal((await confirmer(premier.lot)).statut, 400);
  const { lot } = JSON.parse((await apercu()).texte);
  const resultat = await confirmer(lot);
  assert.equal(resultat.statut, 200);
  assert.deepEqual(JSON.parse(resultat.texte), { ajoutes: 2 });
  assert.equal(moteur().reglages().sources.length, 3);
  assert.equal(moteur().reglages().sources.find((s) => s.url === url).titre, 'Original');
  assert.equal(moteur().reglages().sources.find((s) => s.url === urlNouvelle).titre, 'Nouveau');
  assert.equal(moteur().reglages().sources.find((s) => s.url === url).visible, true);
  assert.ok(moteur().reglages().sources.filter((s) => s.url !== url).every((s) => !s.visible));
  assert.equal((await confirmer(lot)).statut, 400);
  assert.deepEqual(hostnames, []);
  await moteur().collecter();
  assert.ok(hostnames.includes('intranet.example'));
  assert.ok(!requetes.includes('intranet.example'));
  assert.ok(moteur().reglages().sources.find((s) => s.titre === 'Hôte à vérifier par le collecteur').echec);
});

test('la confirmation vérifie les places disponibles et applique le lot dans une transaction', async (t) => {
  const { app, connecter, dossier } = installer(t);
  const session = connecter();
  const moteur = creerMoteur({ dossier });
  moteur.abonner(Array.from({ length: 99 }, (_, i) => ({
    url: `https://source-${i}.example/rss`, titre: `Flux ${i}`, categorie: '',
  })));
  const corps = opml(flux('Premier', 'https://premier.example/rss') + flux('Second', 'https://second.example/rss'));
  const { lot } = JSON.parse((await http(app.admin, 'apercu', { session, corps })).texte);
  const confirmer = () => http(app.admin, 'confirmer', { session, type: 'application/json', corps: JSON.stringify({ lot }) });
  assert.equal((await confirmer()).statut, 409);
  const relire = () => creerMoteur({ dossier, coffre: creerCoffre({ dossier, env: {} }) }).reglages().sources;
  assert.equal(relire().length, 99);
  const retire = await http(app.admin, '/admin/api/prive/actualites/sources/' + relire()[0].id + '/supprimer',
    { session, corps: '{}', type: 'application/json' });
  assert.equal(retire.statut, 200);
  assert.deepEqual(JSON.parse((await confirmer()).texte), { ajoutes: 2 });
  assert.equal(relire().length, 100);
});
