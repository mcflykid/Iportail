import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { migrerVolume } from '../server/stockage/migration-volume.js';
import { restaurerVolume, sauvegarderVolume } from '../server/stockage/sauvegarde-volume.js';
import { ouvrirStockage } from '../server/supervision/stockage.js';
import { creerApplication } from './serveur-fixture.mjs';
import { creerAuth, totpCode } from '../server/auth.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_COMPTE_ADMIN, migrerCompteAdmin } from '../server/prive/compte-coffre.js';
import { creerJournalConnexions, decrireConnexion } from '../server/prive/journal-connexions.js';

const image = 'sha256:' + 'a'.repeat(64);
const jeu = JSON.parse(readFileSync(new URL('./exemples/migration-donnees/ancien-volume.json', import.meta.url)));
const catalogue = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));

function installation(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'iportail-migration-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const volume = join(parent, 'donnees');
  const archives = join(parent, 'archives');
  const cle = join(parent, 'cle-archive');
  mkdirSync(volume, { mode: 0o700 });
  mkdirSync(archives, { mode: 0o700 });
  writeFileSync(cle, randomBytes(32), { mode: 0o600 });
  const archive = join(archives, 'original.ipbk');
  return { parent, archive, cle, volume, image };
}

function ecrire(volume, nom, contenu) {
  const fichier = join(volume, nom);
  mkdirSync(dirname(fichier), { recursive: true, mode: 0o700 });
  writeFileSync(fichier, JSON.stringify(contenu), { mode: 0o600 });
}

test('après le rangement v1 et le transfert du compte, le TOTP actualise le journal actif', async t => {
  const options = installation(t);
  const { volume } = options;
  const maintenant = Date.now();
  t.mock.method(Date, 'now', () => maintenant);
  const messages = [];
  const compte = creerAuth({ dossierDonnees: volume, journal: message => messages.push(message) });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(messages[0])?.[1];
  const motDePasse = 'Mot de passe fictif pour la migration';
  const utilisateur = 'compte-fictif';
  const pas = Math.floor(maintenant / 30_000);
  const { totp } = await compte.installer(code, motDePasse, utilisateur);
  assert.ok((await compte.confirmerInstallation(code, totpCode(totp.secret, pas - 1))).ok);

  const v0 = cheminsDonnees(volume);
  const ancienneDate = maintenant - 3_600_000;
  const historique = creerJournalConnexions(v0.journalConnexions, { horloge: () => ancienneDate });
  historique.noter('connexion', decrireConnexion({ headers: {}, socket: { remoteAddress: '192.0.2.14' } }, {}),
    utilisateur, '', 'double');
  historique.fermer();
  assert.equal(await migrerVolume(options), true);
  const v1 = cheminsDonnees(volume);
  assert.notEqual(v1.journalConnexions, v0.journalConnexions);
  const ouvrirCoffre = () => creerCoffre({ dossier: volume, env: {}, lectureStricte: true });
  assert.equal(migrerCompteAdmin(volume, ouvrirCoffre), true);
  assert.ok(ouvrirCoffre().lire(CLE_COMPTE_ADMIN));
  assert.equal(existsSync(v1.auth), false);

  const app = creerApplication({ dossierDonnees: volume, role: 'prive',
    env: { IPORTAIL_RANGEMENT: 'v1' }, journal() {} });
  try {
    await new Promise((resolve, reject) => app.admin.once('error', reject).listen(0, '127.0.0.1', resolve));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    const route = origine + '/admin/api/prive/journal-connexions?type=connexion';
    assert.equal((await fetch(route)).status, 401);
    const connecter = code2fa => fetch(origine + '/admin/api/connexion', { method: 'POST',
      headers: { origin: origine, 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilisateur, motDePasse, code2fa }),
    });
    assert.equal((await connecter()).status, 401);
    const connexion = await connecter(totpCode(totp.secret, pas));
    assert.equal(connexion.status, 200);
    const cookie = connexion.headers.getSetCookie().find(c => c.startsWith(app.auth.nomCookie + '=')).split(';')[0];
    const reponse = await fetch(route, { headers: { cookie } });
    assert.equal(reponse.status, 200);
    const { lignes, bilan } = await reponse.json();
    assert.equal(bilan.heures24.connexions, 2);
    assert.equal(bilan.jours7.connexions, 2);
    assert.equal(bilan.derniereConnexion, lignes[0].date);
    assert.equal(lignes[0].methode, 'double');
    assert.equal(lignes[1].date, ancienneDate);
    for (const [fichier, total] of [[v0.journalConnexions, 1], [v1.journalConnexions, 2]]) {
      const base = new DatabaseSync(fichier, { readOnly: true });
      try {
        assert.equal(base.prepare("SELECT sum(nombre) AS total FROM connexions WHERE evenement = 'connexion'").get().total, total);
      } finally { base.close(); }
    }
  } finally {
    app.admin.closeAllConnections();
    await new Promise(resolve => app.admin.close(resolve));
    await app.arreterModules();
  }
});

test('après le rangement v1, une session antérieure reste valide sans fausse réussite et la connexion suivante est comptée', async t => {
  const options = installation(t);
  const { volume } = options;
  const maintenant = Date.now();
  t.mock.method(Date, 'now', () => maintenant);
  const messages = [];
  const compte = creerAuth({ dossierDonnees: volume, journal: message => messages.push(message) });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(messages[0])?.[1];
  const motDePasse = 'Mot de passe fictif pour la session reprise';
  const utilisateur = 'compte-fictif';
  const pas = Math.floor(maintenant / 30_000);
  const { totp } = await compte.installer(code, motDePasse, utilisateur);
  assert.ok((await compte.confirmerInstallation(code, totpCode(totp.secret, pas - 1))).ok);

  // Session ouverte avant la migration, puis réussite historique : c’est l’état du volume au moment du passage en v1.
  const sessionAnterieure = compte.creerSession();
  const v0 = cheminsDonnees(volume);
  const ancienneDate = maintenant - 2 * 3_600_000;
  const historique = creerJournalConnexions(v0.journalConnexions, { horloge: () => ancienneDate });
  historique.noter('connexion', decrireConnexion({ headers: {}, socket: { remoteAddress: '192.0.2.14' } }, {}),
    utilisateur, '', 'double');
  historique.fermer();
  assert.equal(await migrerVolume(options), true);
  const v1 = cheminsDonnees(volume);
  assert.equal(migrerCompteAdmin(volume, () => creerCoffre({ dossier: volume, env: {}, lectureStricte: true })), true);

  const app = creerApplication({ dossierDonnees: volume, role: 'prive',
    env: { IPORTAIL_RANGEMENT: 'v1' }, journal() {} });
  try {
    await new Promise((resolve, reject) => app.admin.once('error', reject).listen(0, '127.0.0.1', resolve));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    const route = origine + '/admin/api/prive/journal-connexions?jours=1';
    const cookieAnterieur = app.auth.nomCookie + '=' + sessionAnterieure.jeton;
    const lireJournal = cookie => fetch(route, { headers: { cookie } }).then(r => r.json());

    // Le navigateur rouvre le portail avec son cookie d’avant la migration : la session est conservée.
    const accueil = await fetch(origine + '/', { headers: { cookie: cookieAnterieur, accept: 'text/html' } });
    assert.equal(accueil.status, 200);
    const reprise = await lireJournal(cookieAnterieur);
    assert.equal(reprise.sessionsOuvertes, 1);
    assert.equal(reprise.bilan.heures24.connexions, 1, 'aucune réussite ne doit être inventée');
    assert.equal(reprise.totaux.visite, 1);
    assert.equal(reprise.lignes.find(ligne => ligne.evenement === 'visite').compte, utilisateur);
    assert.equal(reprise.sessionDepuis, maintenant);

    // Une vraie connexion derrière la même origine ajoute exactement une réussite et une session.
    const connexion = await fetch(origine + '/admin/api/connexion', { method: 'POST',
      headers: { origin: origine, 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilisateur, motDePasse, code2fa: totpCode(totp.secret, pas) }),
    });
    assert.equal(connexion.status, 200);
    assert.equal(connexion.headers.getSetCookie().some(c => c.startsWith(app.auth.nomCookie + '=')), true);
    const apres = await lireJournal(cookieAnterieur);
    assert.equal(apres.bilan.heures24.connexions, 2);
    assert.equal(apres.bilan.jours7.connexions, 2);
    assert.equal(apres.sessionsOuvertes, 2);
    assert.equal(apres.sessionDepuis, maintenant, 'la session courante reste celle du cookie utilisé');
    assert.equal(apres.lignes.find(ligne => ligne.evenement === 'connexion').compte, utilisateur);

    const sessions = JSON.parse(readFileSync(v1.sessions, 'utf8'));
    assert.equal(Object.keys(sessions).length, 2);
    const base = new DatabaseSync(v1.journalConnexions, { readOnly: true });
    try {
      assert.equal(base.prepare("SELECT sum(nombre) AS total FROM connexions WHERE evenement = 'connexion'").get().total, 2);
    } finally { base.close(); }
  } finally {
    app.admin.closeAllConnections();
    await new Promise(resolve => app.admin.close(resolve));
    await app.arreterModules();
  }
});

test('la publication bascule les lecteurs et une restauration retrouve le rangement d’origine', async t => {
  const options = installation(t);
  const { volume, parent } = options;
  for (const [nom, contenu] of Object.entries(jeu)) ecrire(volume, nom, contenu);
  const d = catalogue();
  d.rev = 12;
  ecrire(volume, 'disposition.json', d);
  const ancienneBase = cheminsDonnees(volume).supervision;
  ouvrirStockage(ancienneBase).fermer();
  const base = new DatabaseSync(ancienneBase);
  base.exec(readFileSync(new URL('./exemples/migration-donnees/historique.sql', import.meta.url), 'utf8'));
  const journaux = [];
  const avant = creerApplication({ role: 'public', dossierDonnees: volume, env: {}, journal: ligne => journaux.push(ligne) });
  avant.publique.listen(0, '127.0.0.1');
  await once(avant.publique, 'listening');
  t.after(() => { avant.publique.close(); avant.publique.closeAllConnections(); });
  const adresse = 'http://127.0.0.1:' + avant.publique.address().port;
  const lirePublique = chemin => fetch(adresse + chemin).then(r => r.json());
  assert.equal((await lirePublique('/api/disposition')).rev, 12);
  assert.equal((await lirePublique('/api/mentions-legales')).conditions.title, jeu['mentions-legales.json'].conditions.title);
  try { await migrerVolume(options); } finally { base.close(); }
  const chemins = cheminsDonnees(volume);
  assert.match(chemins.disposition, /\/v1\/[^/]+\/reglages\/disposition\.json$/);
  assert.equal(statSync(chemins.disposition).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(chemins.disposition)).mode & 0o777, 0o700);
  writeFileSync(chemins.disposition, 'DONNEE_FICTIVE', { mode: 0o600 });
  const invalide = await fetch(adresse + '/api/disposition');
  assert.equal(invalide.status, 500);
  await invalide.body.cancel();
  assert.ok(journaux.every(ligne => !ligne.includes('DONNEE_FICTIVE')));
  d.rev = 13;
  ecrire(dirname(chemins.disposition), 'disposition.json', d);
  assert.equal((await lirePublique('/api/disposition')).rev, 13);
  assert.equal(JSON.parse(readFileSync(chemins.catalogueModules)).rev, 12);
  const historique = ouvrirStockage(chemins.supervision);
  try { assert.deepEqual(historique.historique(0), [{ date: 1735689600000, cpu: 42 }]); }
  finally { historique.fermer(); }
  const apresBascule = { ...options, archive: join(parent, 'archives', 'apres.ipbk') };
  await sauvegarderVolume(apresBascule);
  const autre = join(parent, 'apres');
  await restaurerVolume({ ...apresBascule, volume: autre });
  assert.equal(JSON.parse(readFileSync(cheminsDonnees(autre).disposition)).rev, 13);
  assert.equal(JSON.parse(readFileSync(join(volume, 'disposition.json'))).rev, 12);
  const retour = join(parent, 'retour');
  await restaurerVolume({ ...options, volume: retour });
  assert.equal(cheminsDonnees(retour).disposition, join(retour, 'disposition.json'));
  assert.equal(JSON.parse(readFileSync(join(retour, 'disposition.json'))).rev, 12);
  assert.equal(existsSync(join(retour, 'stockage.json')), false);
});

test('une interruption avant le marqueur garde la lecture historique et permet de refaire la copie', async t => {
  const options = installation(t);
  const { parent, volume } = options;
  ecrire(volume, 'disposition.json', catalogue());
  await assert.rejects(migrerVolume({ ...options, avantPublication() { throw new Error('interruption fictive'); } }), /interruption fictive/);
  assert.equal(cheminsDonnees(volume).disposition, join(volume, 'disposition.json'));
  await migrerVolume({ ...options, archive: join(parent, 'archives', 'nouvelle.ipbk') });
  assert.notEqual(cheminsDonnees(volume).disposition, join(volume, 'disposition.json'));
});

test('un volume neuf migré démarre en unique et une relance ne publie pas une seconde version', async t => {
  const options = installation(t);
  assert.equal(await migrerVolume(options), true);
  assert.equal(await migrerVolume(options), false);
  const app = creerApplication({ role: 'unique', dossierDonnees: options.volume, env: {}, journal() {} });
  try {
    assert.ok(app.admin);
    assert.ok(app.auth);
    assert.ok(existsSync(cheminsDonnees(options.volume).coffreCle));
  } finally { await app.arreterModules(); }
});

test('la migration refuse les écrivains compatibles et les versions illisibles', async t => {
  const { reserverVolume } = await import('../server/stockage/verrou-volume.js');
  const options = installation(t);
  const verrou = reserverVolume(options.volume);
  try {
    await assert.rejects(migrerVolume(options), /Volume utilisé/);
    assert.equal(existsSync(options.archive), false);
  } finally { verrou.close(); }
  ecrire(options.volume, 'stockage.json', { version: 99 });
  assert.throws(() => creerApplication({ role: 'public', dossierDonnees: options.volume, env: {} }), /Version de stockage/);
  await assert.rejects(migrerVolume(options), /Version de stockage/);
});

test('une disposition corrompue reste dans le volume historique sans publier de marqueur', async t => {
  const options = installation(t);
  const fichier = join(options.volume, 'disposition.json');
  writeFileSync(fichier, '{', { mode: 0o600 });
  await assert.rejects(migrerVolume(options), /Disposition source invalide/);
  assert.equal(existsSync(join(options.volume, 'stockage.json')), false);
  assert.equal(readFileSync(fichier, 'utf8'), '{');
});
