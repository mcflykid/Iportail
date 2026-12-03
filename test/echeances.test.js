import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { Duplex } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSondesEcheances } from '../server/prive/sources/echeances.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerEcheances } from '../server/supervision/echeances.js';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { sonderCertificatDsm } from '../server/prive/sources/synology-native.js';
import { creerPlayStationNative } from '../server/prive/sources/playstation-native.js';

const JOUR = 86_400_000;
const FIN = Date.UTC(2027, 1, 15);
const SECRET = 'secret-fictif-confidentiel';

function montage(t, options = {}) {
  const dossier = mkdtempSync(join(process.cwd(), '.echeances-test-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'supervision.sqlite');
  let maintenant = FIN - 31 * JOUR;
  const ouvrir = () => creerEcheances({ fichier, horloge: () => maintenant, ...options });
  return {
    ouvrir, date: (jours) => { maintenant = FIN - jours * JOUR; },
    centre() {
      const db = new DatabaseSync(fichier);
      try { return creerCentreNotifications(db).lire(maintenant); }
      finally { db.close(); }
    },
  };
}

test('paliers DSM sans répétition après redémarrage ou vérifications simultanées', async (t) => {
  let appels = 0;
  const m = montage(t, { sondes: () => ({ 'dsm-certificat': async () => { appels++; return { date: FIN }; } }) });
  const registre = m.ouvrir();
  assert.deepEqual(registre.lire().acces.map((a) => a.id), ['dsm-certificat']);
  assert.equal(appels, 0);
  for (const [jours, etat] of [[31, 'ok'], [30, 'bientot'], [10, 'bientot'], [3, 'bientot'], [0, 'expire'], [-1, 'expire']]) {
    m.date(jours);
    const instance = m.ouvrir();
    const a = instance.verifier();
    assert.equal(a, instance.verifier());
    const entree = (await a).acces[0];
    assert.equal(entree.etat, etat);
    if (etat === 'ok') assert.equal(entree.action, 'Aucune action.');
    assert.equal(instance.lire().acces[0].echeance, new Date(FIN).toISOString());
    await m.ouvrir().verifier();
    // Historique de 7 jours exactement (#513) : à J-3, les paliers de 30 et 10 jours sont déjà purgés.
    if (jours === 3) assert.deepEqual(m.centre().map((a) => a.gravite), ['avertissement']);
  }
  assert.equal(appels, 12);
  const alertes = m.centre(); // Seuls l’expiration (J0) et le palier de 3 jours restent dans les 7 jours.
  assert.deepEqual(alertes.map((a) => a.gravite), ['critique', 'avertissement']);
  assert.match(alertes[0].texte, /expiré/);
});

test('planification quotidienne persistante et refus sans détail', async (t) => {
  let appels = 0;
  const journaux = [];
  const m = montage(t, { sondes: () => ({ plex: async () => {
    appels++;
    throw Object.assign(new Error(SECRET), { statutHttp: 403 });
  }, playstation: async () => ({ date: FIN }) }), journal: (v) => journaux.push(v) });
  const registre = m.ouvrir();
  m.date(11);
  await registre.verifierSiDu();
  await m.ouvrir().verifierSiDu();
  assert.equal(appels, 1);
  assert.equal(registre.lire().acces.find((a) => a.id === 'playstation').etat, 'ok');
  m.date(10);
  await registre.verifierSiDu();
  assert.equal(appels, 2);
  assert.equal(registre.lire().acces.find((a) => a.id === 'playstation').etat, 'bientot');
  assert.match(registre.lire().acces.find((a) => a.id === 'plex').action, /Accès refusé/);
  assert.equal(m.centre().filter((a) => a.type === 'echeance-plex').length, 1);
  assert.doesNotMatch(JSON.stringify([registre.lire(), m.centre(), journaux]), new RegExp(SECRET));
});

test('la sonde DSM lit le certificat sans aucun échange HTTP et détecte une nouvelle empreinte', async () => {
  const empreinte = 'ab'.repeat(32);
  const autre = Array(32).fill('CD').join(':');
  let ferme = false;
  const resultat = await sonderCertificatDsm('https://dsm.example:5001', empreinte, (options) => {
    assert.equal(options.host, 'dsm.example');
    assert.equal(options.port, 5001);
    assert.equal(options.servername, 'dsm.example');
    assert.equal(options.rejectUnauthorized, false);
    const socket = new EventEmitter();
    socket.getPeerCertificate = () => ({ fingerprint256: autre, valid_to: new Date(FIN).toUTCString() });
    socket.destroy = () => { ferme = true; };
    queueMicrotask(() => socket.emit('secureConnect'));
    return socket;
  });
  assert.deepEqual(resultat, { date: FIN, incident: 'empreinte' });
  assert.equal(ferme, true);
});

test('PlayStation lit la durée du rafraîchissement sans publier les jetons ni appeler le profil', async () => {
  const lire = creerPlayStationNative({ PSN_CLIENT_ID: 'client-test', PSN_CLIENT_SECRET: SECRET, PSN_REFRESH_TOKEN: 'refresh-test' },
    null, async (url) => {
      assert.ok(url.pathname.endsWith('/token'));
      return Response.json({ access_token: 'access-test', refresh_token_expires_in: 864000, expires_in: 3600 });
    }, () => FIN);
  assert.deepEqual(await lire.verifierAcces(), { ok: true, date: FIN + 10 * JOUR });
});

test('empreinte changée, refus Freebox, Xbox non autorisée et sondes HTTP restent génériques', async (t) => {
  const env = {
    FREEBOX_URL: 'http://freebox.example', FREEBOX_APP_TOKEN: SECRET,
    XBOX_CLIENT_ID: 'application-test', HUE_URL: 'https://hue.example', HUE_APP_KEY: SECRET,
    PLEX_URL: 'http://plex.example', PLEX_TOKEN: SECRET, TAUTULLI_URL: 'http://tautulli.example',
  };
  let statut = 403, empreinte = 'empreinte';
  const appels = [];
  const appeler = async (url, options) => {
    appels.push(url.hostname);
    assert.ok(['manual', 'error'].includes(options.redirect));
    assert.ok(options.signal instanceof AbortSignal);
    if (url.hostname === 'freebox.example') {
      return url.pathname.endsWith('/session/')
        ? Response.json({ success: false, error_code: 'invalid_password', detail: SECRET })
        : Response.json({ success: true, result: { challenge: 'challenge-test' } });
    }
    if (url.hostname === 'plex.example') {
      assert.equal(options.headers['X-Plex-Token'], SECRET);
      return statut === 200 ? Response.json({ MediaContainer: { size: 0 } }) : new Response(SECRET, { status: statut });
    }
    return new Response(SECRET, { status: 401 });
  };
  const privees = creerSourcesPrivees({ env, appelerHttp: appeler, journal() {} });
  const lireSondes = creerSondesEcheances({ env, privees, appeler });
  const m = montage(t, { sondes: () => ({ ...lireSondes(), 'dsm-certificat': async () => ({ date: FIN, incident: empreinte }) }) });
  assert.deepEqual(Object.keys(lireSondes()).sort(), ['freebox', 'hue', 'plex', 'xbox']);
  const r = m.ouvrir();
  m.date(40);
  const { acces } = await r.verifier();
  assert.ok(acces.every((a) => a.etat === 'expire'));
  assert.match(acces.find((a) => a.id === 'freebox').action, /Autoriser.*box/);
  assert.match(m.centre().find((a) => a.type === 'echeance-dsm-certificat').texte, /confirmer la nouvelle empreinte/);
  assert.equal(m.centre().length, 5);
  assert.doesNotMatch(JSON.stringify([acces, m.centre()]), new RegExp(SECRET));
  await r.verifier();
  assert.equal(m.centre().length, 5);
  statut = 503;
  assert.equal((await r.verifier()).acces.find((a) => a.id === 'plex').etat, 'inconnu');
  assert.equal(m.centre().length, 5);
  statut = 200;
  assert.equal((await r.verifier()).acces.find((a) => a.id === 'plex').etat, 'ok');
  assert.ok(appels.includes('freebox.example'));
  empreinte = null;
  assert.equal((await r.verifier()).acces.find((a) => a.id === 'dsm-certificat').etat, 'ok');
  empreinte = 'empreinte';
  await r.verifier();
  assert.equal(m.centre().filter((a) => a.type === 'echeance-dsm-certificat').length, 2);
});

async function requete(serveur, chemin, { cookie, csrf, corps } = {}) {
  const octets = [];
  const socket = new Duplex({ read() {}, write(chunk, _encodage, suite) { octets.push(chunk); suite(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  const contenu = corps === undefined ? '' : JSON.stringify(corps);
  const entetes = [`${corps === undefined ? 'GET' : 'POST'} ${chemin} HTTP/1.1`, 'Host: localhost', 'Connection: close'];
  if (cookie) entetes.push('Cookie: ' + cookie);
  if (csrf) entetes.push('X-CSRF: ' + csrf);
  if (corps !== undefined) entetes.push('Content-Type: application/json', 'Content-Length: ' + Buffer.byteLength(contenu));
  socket.push(Buffer.from(entetes.join('\r\n') + '\r\n\r\n' + contenu));
  await fin;
  socket.destroy();
  const [brut, texte] = Buffer.concat(octets).toString('utf8').split('\r\n\r\n');
  return { statut: Number(brut.split(' ')[1]), entetes: brut, texte };
}

test('routes réservées à une vraie session, CSRF sur les écritures et aucune sonde à la consultation', async (t) => {
  const dossierDonnees = mkdtempSync(join(process.cwd(), '.echeances-http-'));
  t.after(() => rmSync(dossierDonnees, { recursive: true, force: true }));
  const journaux = [];
  let appels = 0;
  const app = creerApplication({ role: 'tout', dossierDonnees, env: { DEV: '1', AUTH_DESACTIVEE: '1' },
    journal: (v) => journaux.push(v), horlogeSupervision: () => FIN,
    sondesEcheances: () => ({ plex: async () => { appels++; throw Object.assign(new Error(SECRET), { statutHttp: 401 }); } }),
  });
  const chemin = '/admin/api/prive/echeances';
  assert.equal((await requete(app.publique, chemin)).statut, 404);
  assert.equal((await requete(app.admin, chemin)).statut, 401);
  const s = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + s.jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const vue = await requete(app.admin, chemin, { cookie });
  assert.equal(vue.statut, 200);
  assert.match(vue.entetes, /Cache-Control: no-store/i);
  assert.equal(appels, 0);
  assert.equal((await requete(app.admin, chemin + '/verifier', { cookie, corps: {} })).statut, 403);
  assert.equal(appels, 0);
  const rep = await requete(app.admin, chemin + '/verifier', { cookie, csrf, corps: {} });
  assert.equal(rep.statut, 200);
  assert.equal(appels, 1);
  assert.equal((await requete(app.admin, chemin + '/dates', { cookie, csrf, corps: { domaine: '2027-02-27' } })).statut, 404);   // la saisie de dates a été supprimée
  assert.deepEqual(app.supervision.lireCentre().entrees.map((e) => e.type), ['echeance-plex']);
  assert.doesNotMatch(JSON.stringify([rep, app.supervision.lireCentre(), journaux]), new RegExp(SECRET));
});
