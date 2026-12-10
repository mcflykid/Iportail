// Alerte immédiate : nouvel appareil, échecs rapprochés, alertes de sécurité réduites. Données fictives uniquement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerCycleSupervision, creerNotifieur } from '../server/notifications.js';
import { detailValide, texteNotification, SOURCES_NOTIFICATIONS } from '../server/supervision/centre-notifications.js';
import { detailConnexion, reductionsAlertesSecurite } from '../server/prive/alertes-securite.js';
import { creerApplication } from './serveur-fixture.mjs';

const UTILISATEUR = 'administrateur-fictif';
const MOT_DE_PASSE = 'mot-de-passe-fictif-alerte';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) Version/18.2 Mobile Safari/604.1';

test('Le détail d’une connexion est fermé : appareil, navigateur, lieu et méthode, jamais une adresse', () => {
  const detail = detailConnexion({ appareil: 'iPad', navigateur: 'Safari 18', ville: 'Lyon', region: '', pays: 'FR', origine: 'tunnel', ip: '203.0.113.7' }, 'double');
  assert.equal(detail, 'iPad|Safari 18|Lyon, FR|double');
  assert.equal(detailValide('connexion', detail), true);
  assert.equal(detailConnexion({ appareil: 'Mac', navigateur: 'Inconnu', origine: 'local', ip: '10.20.30.4' }, 'mot-de-passe'), 'Mac|Inconnu|Réseau local|mot-de-passe');
  for (const refuse of ['iPad|Safari 18|203.0.113.7|double', 'Grille-pain|Safari 18|Lyon|double', 'iPad|<b>|Lyon|double',
    'iPad|Safari 18|Lyon|jeton', 'iPad|Safari 18|Lyon', 'iPad|Safari 18|a@b.example|double'])
    assert.equal(detailValide('connexion', refuse), false, refuse);
  const texte = texteNotification('connexion-nouvel-appareil', 'incident', 'avertissement', detail);
  assert.match(texte, /nouvel appareil : iPad, Safari 18 · Lyon, France · double authentification/);
  assert.ok(SOURCES_NOTIFICATIONS.securite.types.includes('connexion-nouvel-appareil'));
  assert.ok(SOURCES_NOTIFICATIONS.securite.types.includes('echecs-rapproches'));
  assert.ok(SOURCES_NOTIFICATIONS.securite.types.includes('alertes-reduites'));
});

test('Les réductions d’alertes de sécurité sont reconnues, les autres changements ignorés', () => {
  const base = { notifications: { connexion: true, echecs: true }, alertesPortail: { autoriser: true, centre: true, bannieres: true, discord: true,
    silence: { actif: false }, sources: { securite: { autoriser: true, banniere: true, pastille: true } }, themes: {} } };
  const avec = (modifier) => { const r = structuredClone(base); modifier(r); return r; };
  assert.deepEqual(reductionsAlertesSecurite(base, base), []);
  assert.deepEqual(reductionsAlertesSecurite(base, avec(r => { r.alertesPortail.discord = false; })), ['discord']);
  assert.deepEqual(reductionsAlertesSecurite(base, avec(r => { r.alertesPortail.silence.actif = true; })), ['silence']);
  assert.deepEqual(reductionsAlertesSecurite(base, avec(r => { r.alertesPortail.themes.securite = { autoriser: true, discord: false }; })), ['securite-discord']);
  assert.deepEqual(reductionsAlertesSecurite(base, avec(r => { r.alertesPortail.sources.securite.banniere = false; r.notifications.echecs = false; })),
    ['securite-centre', 'echecs-discord']);
  assert.deepEqual(reductionsAlertesSecurite(avec(r => { r.alertesPortail.discord = false; }), base), [], 'rétablir n’est pas réduire');
  assert.deepEqual(reductionsAlertesSecurite(base, avec(r => { r.alertesPortail.sources.meteo = { autoriser: false }; })), [], 'autre source');
});

test('Chaque baisse est signalée même quand un autre réglage de sécurité est déjà coupé', () => {
  const avant = { alertesPortail: { sources: { securite: { banniere: false } },
    themes: { securite: { autoriser: true } }, applications: { reglages: { banniere: false } } } };
  const apres = structuredClone(avant);
  apres.alertesPortail.themes.securite.autoriser = false;
  assert.deepEqual(reductionsAlertesSecurite(avant, apres), ['securite']);
  apres.alertesPortail.sources.securite.pastille = false;
  apres.alertesPortail.applications.reglages.centre = false;
  assert.deepEqual(reductionsAlertesSecurite(avant, apres), ['securite', 'securite-centre', 'app-reglages']);

  const graves = structuredClone(avant);
  graves.alertesPortail.themes.securite.gravite = 'critique';
  assert.deepEqual(reductionsAlertesSecurite(avant, graves), ['securite-gravite']);
  assert.deepEqual(reductionsAlertesSecurite(graves, avant), []);
});

test('Le cycle envoie l’alerte au centre et sur Discord par défaut, une fois par minute et par type', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'alerte-cycle-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  let date = Date.parse('2026-11-30T20:00:00Z');
  const messages = [];
  const cycle = creerCycleSupervision({
    env: {}, dossierDonnees, destinations: {}, journal() {}, horloge: () => date,
    // Alertes historiques coupées : les nouvelles alertes de sécurité restent actives par défaut.
    lireConfiguration: () => ({ notifications: { connexion: false, echecs: false } }),
    notifieur: { disponible: true, envoyer: (message) => messages.push(message) },
  });
  const detail = 'Ordinateur Windows|Chrome 131|Rotterdam, NL|double';
  cycle.alerterSecurite('connexion-nouvel-appareil', detail);
  cycle.alerterSecurite('connexion-nouvel-appareil', detail);
  assert.equal(messages.length, 1, 'limite d’une minute');
  assert.match(messages[0], /nouvel appareil : Ordinateur Windows, Chrome 131 · Rotterdam, Pays-Bas · double authentification/);
  date += 61_000;
  cycle.alerterSecurite('echecs-rapproches', '5');
  assert.equal(messages.length, 2);
  assert.match(messages[1], /5 échecs de connexion/);
  const entrees = cycle.lireCentre().entrees.filter(e => ['connexion-nouvel-appareil', 'echecs-rapproches'].includes(e.type));
  assert.equal(entrees.length, 3, 'le centre garde chaque alerte');
  assert.ok(entrees.every(e => e.gravite !== 'info'));
  cycle.modifierCentre('effacer', Math.max(...entrees.map(e => e.id)));
  assert.equal(cycle.lireCentre().entrees.filter(e => e.type === 'echecs-rapproches').length, 1, 'non effaçable à la main');
});

async function demarrer(t, env = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'alerte-routes-'));
  let code;
  const envoyes = [];
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { EXIGER_2FA: '0', ...env },
    notifieur: { disponible: true, envoyer: (message) => envoyes.push(message) },
    journal(message) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1]; } });
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    app.admin.closeAllConnections();
    await new Promise(resolve => app.admin.close(resolve));
    await app.supervision?.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  assert.equal((await app.auth.installer(code, MOT_DE_PASSE, UTILISATEUR)).ok, true);
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const connecter = async (cookie = '', motDePasse = MOT_DE_PASSE) => {
    const r = await fetch(origine + '/admin/api/connexion', { method: 'POST', headers: { origin: origine, 'Content-Type': 'application/json',
      'user-agent': IPAD, ...(cookie && { cookie }) }, body: JSON.stringify({ utilisateur: UTILISATEUR, motDePasse }) });
    const poses = r.headers.getSetCookie();
    return { statut: r.status, attente: r.headers.get('Retry-After'), session: poses[0]?.split(';')[0], repere: poses.find(c => c.startsWith('iportail_repere='))?.split(';')[0] || cookie,
      csrf: r.ok ? (await r.json()).csrf : null };
  };
  const centre = () => app.supervision.lireCentre().entrees.map(e => e.type);
  return { app, dossier, origine, envoyes, connecter, centre };
}

test('Une connexion depuis un appareil inconnu alerte tout de suite ; le même appareil ensuite, non', async t => {
  const { connecter, centre, envoyes } = await demarrer(t);
  const premiere = await connecter();
  assert.equal(premiere.statut, 200);
  assert.ok(centre().includes('connexion-nouvel-appareil'));
  assert.match(envoyes.at(-1), /nouvel appareil : iPad, Safari 18 · Réseau local · mot de passe/);
  assert.doesNotMatch(envoyes.join('\n'), /127\.0\.0\.1|administrateur-fictif/);
  await connecter(premiere.repere);
  assert.equal(centre().filter(type => type === 'connexion-nouvel-appareil').length, 1, 'appareil connu : pas de nouvelle alerte');
});

test('Cinq échecs rapprochés déclenchent une seule alerte critique', async t => {
  const { connecter, centre } = await demarrer(t);
  for (let i = 0; i < 6; i++) await connecter('', 'mot-de-passe-incorrect-fictif');
  assert.equal(centre().filter(type => type === 'echecs-rapproches').length, 1);
});

test('Les refus de routine laissent passer une alerte immédiate vers le webhook général', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'alerte-quota-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const messages = [];
  const notifieur = creerNotifieur({
    env: { DISCORD_WEBHOOK: 'https://discord.com/api/webhooks/12345/jeton-fictif-pour-les-tests' },
    appeler: async (_url, options) => { messages.push(JSON.parse(options.body).content); return { ok: true }; },
  });
  const cycle = creerCycleSupervision({ env: {}, dossierDonnees, destinations: {}, notifieur, journal() {},
    lireConfiguration: () => ({ notifications: { echecs: true } }) });
  for (let i = 0; i < 3; i++) cycle.notifierConnexion('refus', null);
  assert.equal(messages.length, 2);
  cycle.alerterSecurite('echecs-rapproches', '5');
  cycle.alerterSecurite('echecs-rapproches', '6');
  assert.equal(messages.length, 3);
  assert.match(messages[2], /5 échecs de connexion/);
});

test('Les réponses 429 du calcul d’authentification contribuent à l’alerte critique', { timeout: 5000 }, async t => {
  const { app, connecter, centre, envoyes } = await demarrer(t);
  const placesOccupees = Promise.withResolvers();
  const liberer = Promise.withResolvers();
  let calculs = 0;
  t.mock.method(app.auth, 'verifier', () => {
    if (++calculs === 2) placesOccupees.resolve();
    return liberer.promise;
  });
  const connexions = [connecter(), connecter()];
  try {
    await placesOccupees.promise;
    for (let i = 0; i < 5; i++) {
      const { statut, attente } = await connecter();
      assert.equal(statut, 429);
      if (i < 3) assert.equal(attente, '5', 'la limitation vient des deux calculs en cours');
    }
    assert.equal(centre().filter(type => type === 'echecs-rapproches').length, 1);
    assert.match(envoyes.at(-1), /5 échecs de connexion/);
  } finally {
    liberer.resolve(true);
    await Promise.all(connexions);
  }
});

test('Réduire les alertes de sécurité alerte sur l’ancien canal avant d’agir et entre dans le journal', async t => {
  const { app, dossier, origine, connecter, envoyes } = await demarrer(t);
  const { session, repere, csrf } = await connecter();
  const cookie = [session, repere].join('; ');
  const disposition = await fetch(origine + '/admin/api/disposition', { headers: { cookie } }).then(r => r.json());
  const d = structuredClone(app.stockage.lire());
  d.rev = disposition.rev;
  d.reglages.alertesPortail = { ...d.reglages.alertesPortail, centre: false, discord: false };
  const avant = envoyes.length;
  const r = await fetch(origine + '/admin/api/disposition', { method: 'PUT', headers: { origin: origine, cookie, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(d) });
  assert.equal(r.status, 200);
  assert.equal(envoyes.length, avant + 1, 'l’alerte est partie par Discord, encore actif avant l’enregistrement');
  assert.match(envoyes.at(-1), /Alertes de sécurité réduites : Centre coupé, Discord coupé/);
  const base = new DatabaseSync(join(dossier, 'supervision.sqlite'), { readOnly: true });
  try {
    const ligne = base.prepare("SELECT masquee FROM centre_notifications WHERE type = 'alertes-reduites'").get();
    assert.equal(ligne?.masquee, 0, 'ajoutée au centre avec l’ancien réglage (Centre encore actif)');
  } finally { base.close(); }
  const journal = await fetch(origine + '/admin/api/prive/journal-connexions?type=reglage', { headers: { cookie } }).then(r => r.json());
  assert.equal(journal.totaux.reglage, 1);
  assert.match(journal.lignes[0].entree, /Centre coupé, Discord coupé/);
  // Rétablir n’alerte pas.
  const suivante = structuredClone(app.stockage.lire());
  suivante.reglages.alertesPortail = { ...suivante.reglages.alertesPortail, centre: true, discord: true };
  const nombre = envoyes.length;
  assert.equal((await fetch(origine + '/admin/api/disposition', { method: 'PUT', headers: { origin: origine, cookie, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(suivante) })).status, 200);
  assert.equal(envoyes.length, nombre);
});

test('Une base du journal verrouillée ne fait jamais échouer une connexion valide (appareil traité comme nouveau)', async t => {
  const { dossier, connecter, centre } = await demarrer(t);
  await connecter();                                   // crée la base du journal
  await new Promise(resolve => setTimeout(resolve, 50));
  const lecteur = new DatabaseSync(join(dossier, 'journal-connexions.sqlite'));
  lecteur.exec('BEGIN EXCLUSIVE');                    // verrou plus long que le délai d’attente du journal
  try {
    const avant = centre().filter(type => type === 'connexion-nouvel-appareil').length;
    const reponse = await connecter();
    assert.equal(reponse.statut, 200, 'la connexion aboutit malgré la base verrouillée');
    assert.ok(reponse.session, 'le cookie de session est bien envoyé');
    assert.equal(centre().filter(type => type === 'connexion-nouvel-appareil').length, avant + 1, 'choix prudent : alerte envoyée');
  } finally { lecteur.exec('ROLLBACK'); lecteur.close(); }
});

test('Aucune alerte envoyée hors du portail ne contient d’adresse IP ni de compte : seulement appareil, lieu et méthode', async t => {
  const { app, connecter, envoyes } = await demarrer(t);
  const d = structuredClone(app.stockage.lire());
  d.reglages.notifications = { connexion: true, echecs: true };
  assert.equal(app.stockage.ecrire(d).ok, true);
  await connecter('', 'mot-de-passe-incorrect-fictif');
  await connecter();
  const refus = envoyes.find(m => /Connexion refusée/.test(m));
  const reussie = envoyes.find(m => /Connexion réussie/.test(m));
  assert.match(refus, /Connexion refusée · iPad, Safari 18 · Réseau local · mot de passe/);
  assert.match(reussie, /Connexion réussie · iPad, Safari 18 · Réseau local/);
  for (const message of envoyes) {
    assert.doesNotMatch(message, /\b\d{1,3}(?:\.\d{1,3}){3}\b|::1|administrateur-fictif|iportail_repere|nexus_/, message);
  }
});

test('Garde-fou : aucun message envoyé hors du portail n’interpole une adresse IP', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const fichier of ['server/admin/routes-securite.js', 'server/notifications.js']) {
    const code = await readFile(new URL('../' + fichier, import.meta.url), 'utf8');
    const envois = code.split('\n').filter(ligne => /envoyer\(|const message = `/.test(ligne));
    assert.ok(envois.length > 0, fichier);
    for (const ligne of envois) assert.doesNotMatch(ligne, /\$\{\s*(?:ip|ipComplete|adresse)\s*\}/, fichier + ' : ' + ligne.trim());
  }
});
