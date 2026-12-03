import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import { projectionPublique, valider } from '../server/disposition.js';
import * as centre from '../server/supervision/centre-notifications.js';
import { formaterDateNotification } from '../web/public/notifications-filtre.js';

const disposition = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
const nuit = Date.parse('2026-11-24T22:00:00+01:00');
const jour = Date.parse('2026-11-25T07:00:00+01:00');



test('le repère d’un événement affiche l’heure de Paris et une date courte lisible', () => {
  assert.equal(formaterDateNotification(Date.parse('2026-11-27T13:30:00Z')), '27 nov., 14:30');
  assert.equal(formaterDateNotification(Number.NaN), '');
});

test('la migration garde le salon et les choix Discord indépendants des anciennes familles', () => {
  const d = disposition();
  d.reglages.supervision = { raid: { active: true, alias: 'urgent' }, memoire: { active: false, alias: 'normal' } };
  d.reglages.notifications = { connexion: true, echecs: false };
  const v = valider(d);
  assert.equal(v.ok, true);
  const r = v.disposition.reglages;
  assert.deepEqual(r.notifications, d.reglages.notifications);
  assert.equal(centre.choixNotification(r, 'raid', { urgent: {} }).alias, 'urgent');
  assert.equal(centre.choixNotification(r, 'memoire', { normal: {} }).alias, null);
  assert.equal(projectionPublique(v.disposition).reglages.alertesPortail, undefined);
  d.reglages.alertesPortail = { sources: { serveur: { alias: 'https://example.test/webhook' } } };
  assert.equal(valider(d).ok, false);
});

test('le silence de Paris commence à 22 h, finit à 7 h et épargne les alertes critiques', () => {
  const r = disposition().reglages;
  r.alertesPortail = { silence: { actif: true, debut: '22:00', fin: '07:00' } };
  assert.equal(centre.enSilence(r, nuit - 1), false);
  assert.equal(centre.enSilence(r, nuit), true);
  assert.equal(centre.enSilence(r, jour - 1), true);
  assert.equal(centre.enSilence(r, jour), false);
  assert.equal(centre.enSilence(r, nuit, 'critique'), false);
  const delai = { type: 'memoire', gravite: 'avertissement', date: nuit - 1000, banniere: true };
  assert.equal(centre.presenterNotifications([delai], r, nuit)[0].banniere, false);
});

test('chaque application choisit séparément son centre, ses bannières et sa pastille', () => {
  const r = { alertesPortail: { applications: { synology: { centre: false, banniere: false, pastille: true } } } };
  const entree = (type) => ({ type, gravite: 'info', date: jour, banniere: true });
  const persistance = centre.choixNotification(r, 'synology', {}, { date: jour });
  assert.equal(persistance.pastille, true);
  assert.equal(persistance.centre, false);
  const [synology, freebox] = centre.presenterNotifications([entree('synology'), entree('freebox')], r, jour);
  assert.deepEqual([synology.app, synology.centre, synology.banniere], ['synology', false, false]);
  assert.deepEqual([freebox.app, freebox.centre, freebox.banniere], ['freebox', true, true]);
  const d = disposition();
  d.reglages.alertesPortail = r.alertesPortail;
  const resultat = valider(d);
  assert.equal(resultat.ok, true);
  assert.deepEqual(resultat.disposition.reglages.alertesPortail.applications, r.alertesPortail.applications);
  assert.equal(projectionPublique(resultat.disposition).reglages.alertesPortail, undefined);
});

test('les anciennes préférences Kobra et atelier sont ignorées sans invalider la disposition', () => {
  const d = disposition();
  d.reglages.alertesPortail = {
    sources: { kobra: { autoriser: false, alias: 'anycubic-alertes' }, atelier3d: { autoriser: false } },
    themes: { anycubic: { autoriser: false, discord: false, alias: 'anycubic-alertes' } },
    applications: { kobra: { autoriser: false, centre: false, banniere: false, pastille: false },
      atelier3d: { autoriser: false, centre: false, banniere: false, pastille: false } },
  };
  const resultat = valider(d);
  assert.equal(resultat.ok, true, JSON.stringify(resultat.erreurs));
  assert.equal(Object.hasOwn(resultat.disposition.reglages.alertesPortail.sources, 'kobra'), false);
  assert.equal(Object.hasOwn(resultat.disposition.reglages.alertesPortail.themes, 'anycubic'), false);
  assert.equal(Object.hasOwn(resultat.disposition.reglages.alertesPortail.applications, 'kobra'), false);
});

test('le centre borne les entrées, ne stocke que des codes connus et permet de lire ou effacer', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const depot = centre.creerCentreNotifications(db);
    assert.equal(depot.ajouter({ type: 'http://test.invalid/secret', date: jour }), null);
    for (let i = 0; i < 201; i++) depot.ajouter({ type: 'raid', variante: 'incident', gravite: 'critique', date: jour + i, texte: 'http://test.invalid/secret' });
    const liste = depot.lire(jour + 201);
    assert.equal(liste.length, 200);
    assert.equal(liste[0].date, jour + 200);
    assert.doesNotMatch(JSON.stringify(liste), /test\.invalid|secret/);
    depot.marquer(liste[0].id);
    assert.equal(depot.lire(jour + 201)[0].lu, true);
    depot.effacer(liste[0].id - 1);
    assert.equal(depot.lire(jour + 201).length, 1);
    assert.equal(depot.lire(jour + 31 * 86_400_000).length, 0);
  } finally { db.close(); }
});

test('l’effacement ciblé garde les notifications intercalées et les nouvelles arrivées', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const depot = centre.creerCentreNotifications(db);
    const [ancien, aGarder, recent, nouveau] = ['raid', 'vpn', 'memoire', 'raid'].map((type, i) =>
      depot.ajouter({ type, variante: 'incident', gravite: 'critique', date: jour + i }));
    depot.effacerSelection([ancien, recent]);
    assert.deepEqual(depot.lire(jour + 4).map((e) => e.id), [nouveau, aGarder]);
    depot.effacerSelection([ancien, recent]);
    assert.deepEqual(depot.lire(jour + 4).map((e) => e.id), [nouveau, aGarder]);
  } finally { db.close(); }
});

test('l’écoute publique et la session manquante refusent le centre, les écritures vérifient le CSRF', { timeout: 3000 }, async (t) => {
  const app = await application(t);
  const route = '/admin/api/prive/notifications/centre';
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const get = () => requete(app.admin, route, { cookie });
  const post = (action, corps, jeton = csrf) => requete(app.admin, route + '/' + action, { cookie, csrf: jeton, corps });

  assert.equal((await requete(app.publique, route)).statut, 404);
  const anonyme = await requete(app.admin, route);
  assert.equal(anonyme.statut, 401);
  assert.match(anonyme.entetes, /cache-control: no-store/i);
  assert.equal((await post('lire', { id: 1 }, 'incorrect')).statut, 403);
  // L'envoi de test a été retiré (second ménage du 26 novembre 2026) : l'adresse n'existe plus.
  assert.equal((await post('test', { source: 'securite' })).statut, 404);
  assert.deepEqual((await get()).json.entrees, []);
  const db = new DatabaseSync(join(app.dossierTest, 'supervision.sqlite'));
  let id;
  try { id = centre.creerCentreNotifications(db).ajouter({ type: 'raid', variante: 'incident', gravite: 'critique', date: Date.now() }); } finally { db.close(); }
  const lecture = await get();
  assert.match(lecture.entetes, /cache-control: no-store/i);
  const [entree] = lecture.json.entrees;
  assert.equal(entree.id, id);
  assert.equal(entree.lu, false);
  assert.equal((await post('lire', { id: '<script>' })).statut, 400);
  assert.equal((await post('lire', { id: entree.id }, 'incorrect')).statut, 403);
  assert.equal((await post('lire', { id: entree.id })).statut, 200);
  assert.equal((await get()).json.entrees[0].lu, true);
  assert.equal((await post('effacer', { id: entree.id }, 'incorrect')).statut, 403);
  assert.equal((await post('effacer', { ids: [entree.id] }, 'incorrect')).statut, 403);
  for (const ids of [[], [0], ['1'], Array(201).fill(1)]) assert.equal((await post('effacer', { ids })).statut, 400);
  assert.equal((await post('lire', { ids: [entree.id] })).statut, 400);
  assert.equal((await post('effacer', { ids: [entree.id + 1] })).statut, 200);
  assert.equal((await get()).json.entrees.length, 1);
  assert.equal((await post('effacer', { ids: [entree.id] })).statut, 200);
  assert.deepEqual((await get()).json.entrees, []);
});

test('une nuit de supervision conserve les alertes ordinaires au centre et envoie les critiques', async (t) => {
  let date = nuit, incident = false;
  const envoyes = [];
  const app = await application(t, {
    env: { SUPERVISION_ACTIVE: '1', SUPERVISION_WEBHOOK_FICTIF: 'https://discord.com/api/webhooks/123456789012345678/test_jeton_factice_long' },
    horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ cpu: 50, memoire: incident ? 83 : 40, raidDegrades: Number(incident) }),
    appelerSupervision: async (_adresse, options) => {
      envoyes.push(JSON.parse(options.body).content);
      return Response.json({ id: 'confirmation-factice' });
    },
  });
  const d = structuredClone(app.stockage.lire());
  d.reglages.alertesPortail.silence.actif = true;
  for (const id of ['raid', 'memoire']) d.reglages.supervision[id] = { active: true, alias: 'fictif' };
  assert.equal(app.stockage.ecrire(d).ok, true);
  app.supervision.demarrer();
  await app.supervision.relever();
  assert.ok(!app.supervision.notifications().sources.some((s) => s.id === 'appareils'), 'aucun appareil sans source');
  incident = true;
  for (let i = 0; i < 2; i++) {
    date += 300_000;
    await app.supervision.relever();
  }
  const parType = Object.fromEntries(app.supervision.lireCentre().entrees.map((e) => [e.type, e]));
  assert.equal(parType.raid.banniere, true);
  assert.equal(parType.memoire.banniere, false);
  assert.equal(envoyes.length, 1);
  assert.match(envoyes[0], /RAID/);
  assert.doesNotMatch(JSON.stringify(parType), /discord\.com|jeton|fictif/);
});

test('le mode local sans mot de passe ne dispense pas de session pour le centre', async (t) => {
  const app = await application(t, { env: { AUTH_DESACTIVEE: '1' } });
  const prefixe = '/admin/api';
  assert.equal((await requete(app.admin, prefixe + '/etat')).json.sansAuth, true);
  assert.equal((await requete(app.admin, prefixe + '/prive/notifications/centre')).statut, 401);
});

test('les bilans gardent leurs deux salons historiques et apparaissent chacun une seule fois au centre', async (t) => {
  let date = Date.parse('2026-11-25T08:00:00+01:00');
  const matin = 'https://discord.com/api/webhooks/123456789012345678/test_jeton_factice_matin';
  const soir = 'https://discord.com/api/webhooks/123456789012345679/test_jeton_factice_soir';
  const envois = [];
  const app = await application(t, {
    env: { SUPERVISION_ACTIVE: '1', SUPERVISION_WEBHOOK_MATIN: matin, SUPERVISION_WEBHOOK_SOIR: soir },
    horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ cpu: 25, memoire: 45 }),
    appelerSupervision: async (adresse, options) => {
      const contenu = JSON.parse(options.body instanceof FormData ? options.body.get('payload_json') : options.body).content;
      envois.push({ adresse, contenu, image: options.body instanceof FormData });
      return Response.json({ id: 'confirmation-factice' });
    },
  });
  const d = structuredClone(app.stockage.lire());
  d.reglages.supervision.bilan08 = { active: true, alias: 'matin' };
  d.reglages.supervision.bilan21 = { active: true, alias: 'soir' };
  assert.equal(app.stockage.ecrire(d).ok, true);
  app.supervision.demarrer();
  await app.supervision.relever();
  date += 300_000;
  await app.supervision.relever();
  date = Date.parse('2026-11-25T21:00:00+01:00');
  await app.supervision.relever();
  assert.deepEqual(envois.map((e) => e.adresse), [matin + '?wait=true', soir + '?wait=true']);
  assert.match(envois[0].contenu, /08:00/);
  assert.match(envois[1].contenu, /21:00/);
  assert.ok(envois.every((e) => e.image));
  assert.deepEqual(app.supervision.lireCentre().entrees.map((e) => e.type), ['bilan21', 'bilan08']);
});

test('une imprimante configurée alimente la source Appareils, la pastille et le test Discord', async (t) => {
  let date = jour, etat = 'idle';
  const envoyes = [];
  const app = await application(t, {
    env: { SUPERVISION_ACTIVE: '1', IMPRIMANTE_URL: 'http://192.0.2.40:631',
      SUPERVISION_WEBHOOK_FICTIF: 'https://discord.com/api/webhooks/123456789012345678/test_jeton_factice_long' },
    horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40 }),
    sourcesPrivees: { lireEtatNatif: (id) => id === 'imprimante' ? etat : null },
    appelerSupervision: async (_adresse, options) => {
      envoyes.push(JSON.parse(options.body).content);
      return Response.json({ id: 'confirmation-factice' });
    },
  });
  const d = structuredClone(app.stockage.lire());
  Object.assign(d.reglages.alertesPortail.sources.appareils, { discord: true, alias: 'fictif', gravite: 'avertissement' });
  assert.equal(app.stockage.ecrire(d).ok, true);
  app.supervision.demarrer();
  await app.supervision.relever();
  const appareils = app.supervision.notifications().sources.find((s) => s.id === 'appareils');
  assert.deepEqual(appareils.types.map((type) => type.id), ['imprimante']);

  etat = 'off';
  for (let i = 0; i < 2; i++) {
    date += 300_000;
    await app.supervision.relever();
  }
  const [alerte] = app.supervision.lireCentre().entrees;
  assert.equal(alerte.app, 'hp');
  assert.equal(alerte.gravite, 'avertissement');
  assert.equal(alerte.banniere, true);
  assert.doesNotMatch(JSON.stringify(alerte), /192\.0\.2\.40|fictif/);
  assert.equal(envoyes.length, 1);
  assert.match(envoyes[0], /imprimante/i);
});

test('les options Discord de sécurité migrent sans copier les adresses dans le centre', async (t) => {
  const envoyes = [];
  const app = await application(t, { notifieur: { disponible: true, envoyer: (texte) => { envoyes.push(texte); } } });
  const adresse = '192.0.2.17';
  app.supervision.notifierConnexion('refus', adresse);
  assert.equal(envoyes.length, 0);
  const d = structuredClone(app.stockage.lire());
  d.reglages.notifications = { connexion: false, echecs: true };
  assert.equal(app.stockage.ecrire(d).ok, true);
  app.supervision.notifierConnexion('ok', adresse);
  app.supervision.notifierConnexion('refus', adresse);
  assert.equal(envoyes.length, 1);
  assert.match(envoyes[0], /Connexion refusée/);
  assert.doesNotMatch(JSON.stringify(app.supervision.lireCentre()), /192\.0\.2\.17/);
});

async function application(t, options = {}) {
  const { creerApplication } = await import('../server/index.js');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-centre-notifications-'));
  const app = creerApplication({ dossierDonnees: dossier, env: {}, journal() {}, ...options });
  app.dossierTest = dossier;
  t.after(async () => {
    await app.supervision?.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  return app;
}

// Le parseur et le routeur HTTP de production sont utilisés sur un flux local en mémoire.
async function requete(serveur, chemin, { cookie, csrf, corps } = {}) {
  const octets = [];
  const socket = new Duplex({ read() {}, write(chunk, _encodage, suivant) { octets.push(chunk); suivant(); } });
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
  return { statut: Number(brut.split(' ')[1]), entetes: brut, texte, json: JSON.parse(texte) };
}

test('la météo publie seulement la vigilance de Paris et le centre reste privé', async (t) => {
  const date = Date.parse('2026-11-24T10:00:00Z');
  const jeton = 'jeton-vigilance-fictif';
  const appels = [];
  const appelerHttp = async (url, options) => {
    if (url.startsWith('https://api.open-meteo.com/')) return new Response(null, { status: 503 });
    appels.push(options.headers.Authorization);
    return Response.json({ product: { periods: [{
      echeance: 'J', begin_validity_time: '2026-11-24T05:00:00Z', end_validity_time: '2026-11-24T23:00:00Z',
      timelaps: { domain_ids: [{ domain_id: '75', phenomenon_items: [{ phenomenon_id: '1', phenomenon_max_color_id: 3 }],
        interne: jeton }] },
    }] } });
  };
  const env = { METEO_FRANCE_VIGILANCE_TOKEN: jeton, DEV: '1' };
  const app = await application(t, { env, appelerHttp, horlogeSupervision: () => date });
  app.admin.emit('listening');
  t.after(() => app.admin.emit('close'));
  const meteo = await requete(app.publique, '/api/meteo');
  assert.equal(meteo.statut, 200);
  assert.deepEqual(meteo.json, { ville: 'Paris', temperature: null, vigilanceLieu: 'Paris', vigilanceDepartement: '75', vigilance: [{ code: 1, niveau: 'orange', phenomene: 'Vent' }] });
  assert.doesNotMatch(meteo.texte, /vigilance-fictif|interne/);
  assert.deepEqual(appels, ['Bearer ' + jeton]);

  const route = '/admin/api/prive/notifications/centre';
  assert.equal((await requete(app.publique, route)).statut, 404);
  assert.equal((await requete(app.admin, route)).statut, 401);
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const prive = await requete(app.admin, route, { cookie });
  assert.deepEqual(prive.json.entrees.map(({ type }) => type), ['vigilance']);

  const publicSeul = await application(t, { env, role: 'public', appelerHttp, horlogeSupervision: () => date });
  assert.equal((await requete(publicSeul.publique, '/api/meteo')).statut, 503);
  assert.equal(appels.length, 1);
});

test('les salons Serveur et NAS sont privés, vérifiés avant enregistrement et disponibles sans redémarrer', async (t) => {
  const adresse = 'https://discord.com/api/webhooks/123456789012345678/' + 'F'.repeat(40);
  const erreur = adresse.replace('5678/', '5679/');
  const appels = [];
  const app = await application(t, {
    env: { SUPERVISION_WEBHOOK_JOURNAUX_SYNOLOGY: adresse },
    appelerSupervision: async (url, options) => {
      appels.push(options.method);
      if (url.includes('5679/')) return new Response(null, { status: 404 });
      return Response.json({ token: 'masque-par-le-serveur' });
    },
  });
  const route = '/admin/api/prive/notifications/discord';
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const get = () => requete(app.admin, route, { cookie });
  const post = (id, corps, jeton = csrf) => requete(app.admin, route + '/' + id, { cookie, csrf: jeton, corps });
  assert.equal((await requete(app.publique, route)).statut, 404);
  assert.equal((await requete(app.admin, route)).statut, 401);
  assert.equal((await post('nexus-logs', { adresse }, 'invalide')).statut, 403);
  const initial = await get();
  assert.deepEqual(initial.json.groupes.map(({ salons }) => salons.map(({ etat }) => etat)),
    [['absent', 'absent'], ['absent', 'ok']]);
  assert.equal((await post('nexus-logs', { adresse, nom: 'Journal Serveur' })).statut, 200);
  assert.equal((await post('nexus-logs', { adresse: erreur })).statut, 422);
  assert.equal((await post('nexus-logs', { adresse: 'https://discord.com.example.test/' })).statut, 400);
  const final = await get();
  assert.deepEqual(final.json.groupes[0].salons[1], { id: 'nexus-logs', canal: 'logs', nom: 'Journal Serveur', etat: 'ok', suffixe: '5678' });
  assert.doesNotMatch(final.texte, /discord\.com|FFFF|masque-par-le-serveur/);
  assert.match(final.entetes, /cache-control: no-store/i);
  assert.ok(appels.every((methode) => methode === 'GET'));
  assert.equal((await post('nexus-logs/test', {})).statut, 200);
  assert.equal(appels.at(-1), 'POST');
  assert.equal((await post('nexus-logs/test', {})).statut, 429);
  assert.equal((await post('synology-logs', { supprimer: true })).statut, 200);
  assert.equal((await get()).json.groupes[1].salons[1].etat, 'absent');
});

test('un incident et son rétablissement atteignent chacun le salon Serveur prévu', async (t) => {
  const prefixe = 'https://discord.com/api/webhooks/1234567890123456';
  const adresse = (id) => prefixe + id + '/' + 'F'.repeat(40);
  let date = Date.parse('2026-11-25T10:00:00+01:00'), incident = false;
  const envois = [];
  const app = await application(t, {
    env: { SUPERVISION_ACTIVE: '1', SUPERVISION_WEBHOOK_NEXUS: adresse('11'), SUPERVISION_WEBHOOK_NEXUS_LOGS: adresse('12') },
    horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ raidDegrades: Number(incident) }),
    appelerSupervision: async (url) => { envois.push(url); return Response.json({}); },
  });
  app.supervision.demarrer();
  await app.supervision.relever();
  for (const etat of [true, false]) {
    incident = etat;
    for (let i = 0; i < 2; i++) { date += 300_000; await app.supervision.relever(); }
  }
  assert.deepEqual(envois, [adresse('11') + '?wait=true', adresse('12') + '?wait=true']);
});

test('la date d’une notification suit le fuseau du portail autour de minuit', async () => {
  const { definirRegion } = await import('../web/public/region.js');
  const instant = Date.parse('2026-11-30T23:30:00Z');
  try {
    definirRegion({ region: { fuseau: 'America/New_York' } });
    assert.equal(formaterDateNotification(instant), '30 nov., 18:30');
  } finally {
    definirRegion({});
  }
  assert.equal(formaterDateNotification(instant), '1 déc., 00:30');
});
