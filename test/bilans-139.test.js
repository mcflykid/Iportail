// Tâche 139 : heures de bilan réglables, bilans vides non envoyés, journal d'activité regroupé, rendu PNG borné.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import { valider } from '../server/disposition.js';
import { ecartBilansValide } from '../server/supervision/centre-notifications.js';
import { ligneJournal, TYPES_JOURNAL } from '../server/supervision/journal.js';
import { rapportPngDonnees } from '../server/supervision/rapport-png.js';

const disposition = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
const adresse = (suffixe) => 'https://discord.com/api/webhooks/1234567890123456' + suffixe + '/' + 'C'.repeat(40);
const NEXUS = adresse('31'), NAS = adresse('32'), IMPRIMANTE = adresse('33');
const paris = (texte) => Date.parse(texte + '+01:00');
const PAS = 300_000;

async function application(t, options = {}) {
  const { creerApplication } = await import('../server/index.js');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-bilans-139-'));
  const app = creerApplication({ dossierDonnees: dossier, journal() {}, ...options, env: {
    SUPERVISION_ACTIVE: '1', SUPERVISION_WEBHOOK_NEXUS_LOGS: NEXUS, SUPERVISION_WEBHOOK_JOURNAUX_SYNOLOGY: NAS,
    SUPERVISION_WEBHOOK_ANYCUBIC_LOGS: IMPRIMANTE, ...options.env,
  } });
  t.after(async () => {
    await app.supervision?.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  return app;
}

// Transport simulé : rien ne part vers un vrai Discord.
function transport() {
  const envois = [];
  return {
    envois,
    appeler: async (url, { body }) => {
      const formulaire = body instanceof FormData;
      const contenu = JSON.parse(formulaire ? body.get('payload_json') : body).content;
      const image = formulaire ? Buffer.from(await body.get('files[0]').arrayBuffer()) : null;
      envois.push({ salon: url.replace(/\?.*$/, ''), contenu, image });
      return Response.json({ id: 'confirmation-factice' });
    },
  };
}

function reglages(app, modifier) {
  const d = structuredClone(app.stockage.lire());
  modifier(d.reglages.alertesPortail);
  const v = app.stockage.ecrire(d);
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
}

async function requete(serveur, chemin, { cookie, csrf, corps } = {}) {
  const octets = [];
  const socket = new Duplex({ read() {}, write(chunk, _e, suivant) { octets.push(chunk); suivant(); } });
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
  return { statut: Number(brut.split(' ')[1]), entetes: brut, texte, json: texte ? JSON.parse(texte) : null };
}

test('les heures de bilan : HH:MM au pas de 5 minutes, au moins une heure d’écart, deux bilans au plus', () => {
  const essai = (bilans, journal) => {
    const d = disposition();
    d.reglages.alertesPortail = { bilans, ...(journal ? { journal } : {}) };
    return valider(d);
  };
  const defaut = essai(undefined);
  assert.equal(defaut.ok, true);
  assert.deepEqual(defaut.disposition.reglages.alertesPortail.bilans, {
    matin: { actif: true, heure: '08:00' }, soir: { actif: true, heure: '21:00' }, respecterSilence: false,
  });
  assert.equal(defaut.disposition.reglages.alertesPortail.journal.actif, true);
  assert.equal(essai({ matin: { actif: true, heure: '07:35' }, soir: { actif: false, heure: '22:50' } }).ok, true);
  for (const mauvais of [
    { matin: { heure: '8:00' } }, { matin: { heure: '08:07' } }, { matin: { heure: '24:00' } }, { soir: { heure: '21:60' } },
    { matin: { heure: '08:00' }, soir: { heure: '08:55' } }, { matin: { heure: '23:30' }, soir: { heure: '00:20' } },
    { midi: { heure: '12:00' } }, { matin: { heure: '08:00', commande: 'x' } }, { matin: { actif: 'oui' } },
    { respecterSilence: 1 }, [], 'texte',
  ]) assert.equal(essai(mauvais).ok, false, JSON.stringify(mauvais));
  assert.equal(essai(undefined, { actif: 'oui' }).ok, false);
  assert.equal(essai(undefined, { actif: false, extra: 1 }).ok, false);
  assert.equal(ecartBilansValide('08:00', '09:00'), true);
  assert.equal(ecartBilansValide('08:00', '08:55'), false);
  assert.equal(ecartBilansValide('23:30', '00:15'), false);
});

test('la table du journal est fermée, sobre et ne laisse passer ni adresse, ni identité, ni secret', () => {
  for (const [type, { libelle, emoji }] of Object.entries(TYPES_JOURNAL)) {
    assert.match(libelle, /^[A-ZÉ]/, type);
    assert.ok([...emoji.replace(/️/g, '')].length === 1, 'un seul pictogramme : ' + type);
  }
  assert.equal(ligneJournal('type-inconnu'), null);
  assert.equal(ligneJournal('conteneur-demarre', { nom: 'sonarr' }).texte, '🔄 Serveur · Conteneur « sonarr » démarré');
  for (const nom of ['192.168.1.20', 'http://x.invalid', 'a@example.org', '../secret', '', 'x'.repeat(80), null]) {
    assert.equal(ligneJournal('conteneur-demarre', { nom }), null, String(nom));
  }
  assert.match(ligneJournal('impression-terminee', { minutes: 130 }).texte, /Impression terminée \(2 h 10\)/);
  assert.doesNotMatch(ligneJournal('impression-terminee', { minutes: -3 }).texte, /\(/);
});

test('le bilan part à l’heure réglée, et un changement d’heure s’applique à chaud', async (t) => {
  const { envois, appeler } = transport();
  let date = paris('2026-11-25T07:20:00');
  const app = await application(t, { horlogeSupervision: () => date, appelerSupervision: appeler,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40, nas_volume: 25, t_synology: 38 }) });
  reglages(app, (r) => { r.bilans = { matin: { actif: true, heure: '07:30' }, soir: { actif: false, heure: '21:00' } }; });
  app.supervision.demarrer();
  const avancer = async (jusqua) => { while (date < jusqua) { date += PAS; await app.supervision.relever(); } };
  await app.supervision.relever();
  await avancer(paris('2026-11-25T07:25:00'));
  assert.equal(envois.filter((e) => e.salon === NEXUS).length, 0, 'pas avant 07:30');
  await avancer(paris('2026-11-25T07:30:00'));
  const bilans = envois.filter((e) => e.salon === NEXUS && e.contenu.startsWith('Bilan Iportail'));
  assert.equal(bilans.length, 1);
  assert.match(bilans[0].contenu, /2026-11-25 07:30/);
  assert.ok(bilans[0].image && bilans[0].image.length > 5000 && bilans[0].image.length <= 2 * 1024 * 1024);
  assert.deepEqual([...bilans[0].image.subarray(1, 4)], [80, 78, 71]);
  assert.match(envois.find((e) => e.salon === NAS).contenu, /^Bilan DS1813\+ · 2026-11-25 07:30\nVolume · 25 %/);
  // Même jour : l’heure change, le bilan du matin ne repart pas.
  reglages(app, (r) => { r.bilans.matin.heure = '07:40'; });
  await avancer(paris('2026-11-25T07:50:00'));
  assert.equal(envois.filter((e) => e.contenu.startsWith('Bilan Iportail')).length, 1);
  // Lendemain : la nouvelle heure est respectée, le soir est éteint.
  date = paris('2026-11-26T07:35:00');
  await app.supervision.relever();
  assert.equal(envois.filter((e) => e.contenu.startsWith('Bilan Iportail')).length, 1, 'pas avant 07:40');
  await avancer(paris('2026-11-26T07:40:00'));
  assert.equal(envois.filter((e) => e.contenu.startsWith('Bilan Iportail')).length, 2);
  date = paris('2026-11-26T21:00:00');
  await app.supervision.relever();
  assert.equal(envois.filter((e) => e.contenu.startsWith('Bilan Iportail')).length, 2, 'bilan du soir éteint');
  assert.ok(envois.every((e) => !/discord|C{20}/.test(e.contenu)));
});

test('un bilan vide n’est jamais envoyé : NAS et imprimante se taisent sans mesure', async (t) => {
  const { envois, appeler } = transport();
  const app = await application(t, { horlogeSupervision: () => paris('2026-11-25T21:00:00'), appelerSupervision: appeler,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40 }) });
  app.supervision.demarrer();
  await app.supervision.relever();
  assert.deepEqual(envois.map((e) => e.salon), [NEXUS]);
  assert.match(envois[0].contenu, /^Bilan Iportail/);
});

test('le bilan de l’imprimante 3D et celui du NAS portent leur image et leurs lignes utiles', async (t) => {
  const { envois, appeler } = transport();
  const app = await application(t, { horlogeSupervision: () => paris('2026-11-25T21:00:00'), appelerSupervision: appeler,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40, nas_volume: 62, nas_raid: 0, nas_count: 8, nas_maj: 1, nas_smb: 1,
      kobra_buse: 24, kobra_plateau: 22, ace_humidite: 31 }) });
  app.supervision.demarrer();
  await app.supervision.relever();
  const nas = envois.find((e) => e.salon === NAS), imprimante = envois.find((e) => e.salon === IMPRIMANTE);
  assert.match(nas.contenu, /Stockage · sain/);
  assert.match(nas.contenu, /DSM · mise à jour disponible/);
  assert.match(imprimante.contenu, /^Bilan Anycubic Kobra S1 · 2026-11-25 21:00\nBuse · 24 °C/);
  for (const e of [nas, imprimante]) assert.ok(e.image && e.image.length <= 262144, 'image dans la file');
});

test('sans salon #logs, le bilan reste consultable dans le Centre sans erreur', async (t) => {
  const { envois, appeler } = transport();
  const app = await application(t, { horlogeSupervision: () => paris('2026-11-25T08:00:00'), appelerSupervision: appeler,
    env: { SUPERVISION_WEBHOOK_NEXUS_LOGS: '', SUPERVISION_WEBHOOK_JOURNAUX_SYNOLOGY: '', SUPERVISION_WEBHOOK_ANYCUBIC_LOGS: '' },
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40 }) });
  app.supervision.demarrer();
  await app.supervision.relever();
  assert.equal(envois.length, 0);
  assert.deepEqual(app.supervision.lireCentre().entrees.map((e) => e.type), ['bilan08']);
  assert.equal((await app.supervision.bilanMaintenant('matin')).discord, false);
});

test('le journal regroupe les lignes : un message par groupe toutes les 10 minutes, sans IP ni identité', async (t) => {
  const { envois, appeler } = transport();
  let date = paris('2026-11-25T10:00:00');
  let etatImprimante = 'idle', lectures = 0, conteneurs = [['sonarr', 'running'], ['radarr', 'running']];
  const app = await application(t, { horlogeSupervision: () => date, appelerSupervision: appeler,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40 }),
    sourcesPrivees: {
      lireKobraNatif: async () => ({ etats: { kobra: etatImprimante, ace: 'off' }, mesures: {}, kobra: [] }),
      lireInventaireSupervision: async () => ({ conteneurs: conteneurs.map(([nom, etat]) => ({ nom, etat, sante: 'none' })) }),
    },
    sources: { lireLecturePrivee: async () => ({ demo: false, lectures: Array.from({ length: lectures }, () => ({ etat: 'lecture', titre: 'Titre Secret', sousTitre: 'Utilisateur Prive' })) }) },
    env: { KOBRA_ADRESSE_LAN: 'http://192.0.2.50', DOCKER_SOCKET: '/var/run/docker-factice.sock' } });
  const d = structuredClone(app.stockage.lire());
  d.reglages.notifications = { connexion: true, echecs: true };
  assert.equal(app.stockage.ecrire(d).ok, true);
  app.supervision.demarrer();
  const tic = async (minutes = 5) => { date += minutes * 60_000; await app.supervision.relever(); };
  const lignes = () => envois.filter((e) => e.contenu.startsWith('Journal d’activité'));
  await app.supervision.relever();                               // état de départ : aucune ligne
  etatImprimante = 'printing'; lectures = 1;
  conteneurs = [['sonarr', 'exited'], ['radarr', 'running']];
  app.supervision.notifierConnexion('ok', '203.0.113.9');
  await tic();
  const premier = lignes().filter((e) => e.salon === NEXUS);
  assert.equal(premier.length, 1, 'un message de lot');
  assert.match(premier[0].contenu, /Connexion administrateur réussie/);
  assert.match(premier[0].contenu, /Plex · Lecture démarrée/);
  assert.match(premier[0].contenu, /Conteneur « sonarr » arrêté/);
  assert.match(premier[0].contenu, /^\d{2}:\d{2} · /m);
  assert.match(lignes().find((e) => e.salon === IMPRIMANTE).contenu, /Impression démarrée/);
  // Pas plus d’un message toutes les 10 minutes.
  conteneurs = [['sonarr', 'running'], ['radarr', 'running']];
  await tic();
  assert.equal(lignes().filter((e) => e.salon === NEXUS).length, 1, 'retenu avant 10 minutes');
  await tic(10);
  const suite = lignes().filter((e) => e.salon === NEXUS);
  assert.equal(suite.length, 2);
  assert.match(suite[1].contenu, /Conteneur « sonarr » démarré/);
  etatImprimante = 'finished';
  await tic(); await tic(10);
  assert.match(lignes().filter((e) => e.salon === IMPRIMANTE).at(-1).contenu, /Impression terminée \(\d+ min\)/);
  const tout = JSON.stringify(envois.map((e) => e.contenu));
  assert.doesNotMatch(tout, /203\.0\.113|192\.0\.2|Titre Secret|Utilisateur Prive|discord|https?:/);
});

test('le journal respecte le silence programmé et peut être éteint ; les bilans l’ignorent par défaut', async (t) => {
  const { envois, appeler } = transport();
  let date = paris('2026-11-25T22:30:00');
  const app = await application(t, { horlogeSupervision: () => date, appelerSupervision: appeler,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40 }) });
  reglages(app, (r) => {
    r.silence = { actif: true, debut: '22:00', fin: '07:00' };
    r.bilans = { matin: { actif: true, heure: '08:00' }, soir: { actif: true, heure: '22:30' } };
  });
  app.supervision.demarrer();
  await app.supervision.relever();
  assert.equal(envois.filter((e) => e.contenu.startsWith('Bilan Iportail')).length, 1, 'le bilan passe malgré le silence');
  app.supervision.notifierConnexion('ok', '127.0.0.1');
  date += 20 * 60_000;
  await app.supervision.relever();
  assert.equal(envois.filter((e) => e.contenu.startsWith('Journal')).length, 0, 'le journal attend la fin du silence');
  // Avec l’option « respecter », le bilan se tait aussi.
  reglages(app, (r) => { r.bilans.respecterSilence = true; r.bilans.soir.heure = '23:30'; });
  date = paris('2026-11-25T23:30:00');
  await app.supervision.relever();
  assert.equal(envois.filter((e) => e.contenu.startsWith('Bilan Iportail')).length, 1);
  // Journal éteint : plus aucune ligne.
  reglages(app, (r) => { r.silence.actif = false; r.journal = { actif: false }; });
  date += 3_600_000;
  await app.supervision.relever();
  assert.equal(envois.filter((e) => e.contenu.startsWith('Journal')).length, 0);
});

test('la route « Envoyer un bilan maintenant » exige session et CSRF et limite à un par minute', async (t) => {
  const { envois, appeler } = transport();
  let date = paris('2026-11-25T14:00:00');
  const app = await application(t, { horlogeSupervision: () => date, appelerSupervision: appeler,
    mesurerSupervision: async () => ({ cpu: 30, memoire: 40 }) });
  app.supervision.demarrer();
  await app.supervision.relever();
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const route = '/admin/api/prive/notifications/bilan/';
  assert.equal((await requete(app.publique, route + 'matin')).statut, 404);
  assert.equal((await requete(app.admin, route + 'matin', { corps: {} })).statut, 401);
  assert.equal((await requete(app.admin, route + 'matin', { cookie, csrf: 'faux', corps: {} })).statut, 403);
  assert.equal((await requete(app.admin, route + 'midi', { cookie, csrf, corps: {} })).statut, 404);
  assert.equal((await requete(app.admin, route + 'matin', { cookie })).statut, 405);
  const reponse = await requete(app.admin, route + 'matin', { cookie, csrf, corps: {} });
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.json.discord, true);
  assert.equal((await requete(app.admin, route + 'matin', { cookie, csrf, corps: {} })).statut, 429);
  assert.equal((await requete(app.admin, route + 'soir', { cookie, csrf, corps: {} })).statut, 200);
  const manuels = envois.filter((e) => e.salon === NEXUS && e.contenu.startsWith('Bilan Iportail'));
  assert.equal(manuels.length, 2);
  assert.match(manuels[0].contenu, /2026-11-25 14:00/);
  assert.ok(manuels.every((e) => e.image));
  date += 61_000;
  assert.equal((await requete(app.admin, route + 'matin', { cookie, csrf, corps: {} })).statut, 200);
  assert.doesNotMatch(JSON.stringify(reponse.json), /discord\.com|webhook|C{20}/);
});

test('les rendus PNG des trois groupes restent bornés (≤ 2 Mo) et déterministes', () => {
  const historique = Array.from({ length: 288 }, (_, i) => ({
    date: Date.UTC(2026, 10, 24, 7) + i * PAS, cpu: 20 + i % 30, memoire: 50 + i % 10, temperature: 45 + i % 6, charge1: 0.5,
    kobra_buse: 190 + i % 40, kobra_plateau: 55 + i % 5, ace_humidite: 28, ace_temperature: 31, nas_t_1: 36 + i % 4, nas_volume: 62,
    volume_systeme: 58, volume_data: 82, raidDegrades: 0, t_sda: 38 + i % 5,
  }));
  const base = { date: historique.at(-1).date, heure: '08:00', moment: 'matin', heureBilan: 8, historique };
  const rendus = [
    rapportPngDonnees({ ...base, disques: [{ dev: 'sda', nom: 'IronWolf 8 To', temperature: 52, seuil: 55 }],
      volumes: [{ nom: 'Data', pourcentage: 82 }], docker: { actifs: 30, enDefaut: 2 }, alertes: 1 }, 'nexus'),
    rapportPngDonnees({ ...base, nasDisques: [{ nom: 'Baie 1', cle: 'nas_t_1', temperature: 37, seuil: 55 }], nasRaid: 0, smb: true, dsmDisponible: true }, 'synology'),
    rapportPngDonnees({ ...base, etat: 'printing', avancement: 42, restant: 75, ace: { humidite: 55, temperature: 31, sechage: false },
      impressions: [{ date: base.date - 3_600_000, etat: 'terminee', minutes: 130 }, { date: base.date - 7_200_000, etat: 'arretee', minutes: 12 }] }, 'anycubic'),
  ];
  for (const image of rendus) {
    assert.ok(image.length > 5000 && image.length <= 262144, 'taille ' + image.length);
    assert.equal(image.readUInt32BE(16), 1080);
    assert.ok(image.readUInt32BE(20) <= 2400);
  }
  assert.deepEqual(rapportPngDonnees({ ...base, etat: 'idle' }, 'anycubic'), rapportPngDonnees({ ...base, etat: 'idle' }, 'anycubic'));
});

test('une sauvegarde plus récente ajoute une ligne au journal, jamais au tout premier relevé', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { creerSuiviServices } = await import('../server/supervision/services.js');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-sauvegarde-139-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 25, 10);
  let sauvegarde = date - 3_600_000;
  const suivi = () => creerSuiviServices({ fichier, horloge: () => date, sondes: () => [],
    lireSauvegardes: async () => ({ portail: [{ id: 'portail', date: sauvegarde }] }) });
  const lignes = () => {
    const db = new DatabaseSync(fichier);
    try {
      db.exec('CREATE TABLE IF NOT EXISTS journal_activite (id INTEGER PRIMARY KEY AUTOINCREMENT, date INTEGER NOT NULL, groupe TEXT NOT NULL, type TEXT NOT NULL, texte TEXT NOT NULL, envoye INTEGER, valeur INTEGER)');
      return db.prepare('SELECT texte FROM journal_activite').all().map((l) => l.texte);
    } finally { db.close(); }
  };
  await suivi().relever();
  assert.deepEqual(lignes(), []);
  date += 24 * 3_600_000;
  sauvegarde = date - 600_000;
  await suivi().relever();
  assert.deepEqual(lignes(), ['💾 Sauvegarde du portail terminée']);
});
