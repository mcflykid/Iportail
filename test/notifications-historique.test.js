// Historique des notifications : 7 jours exactement, tout est gardé, la sécurité ne s’efface pas à la main (issue #513).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import * as centre from '../server/supervision/centre-notifications.js';

const jour = Date.parse('2026-11-25T07:00:00+01:00');
const raid = (date, extra = {}) => ({ type: 'raid', variante: 'incident', gravite: 'critique', date, ...extra });
const refus = (date) => ({ type: 'refus', variante: 'incident', gravite: 'avertissement', date });

function avecDepot(action) {
  const db = new DatabaseSync(':memory:');
  try { return action(centre.creerCentreNotifications(db), db); } finally { db.close(); }
}

test('une notification reste 7 jours exactement', () => avecDepot((depot) => {
  assert.equal(centre.RETENTION_CENTRE, 7 * 86_400_000);
  depot.ajouter(raid(jour));
  assert.equal(depot.lire(jour + centre.RETENTION_CENTRE - 1).length, 1);
  assert.equal(depot.lire(jour + centre.RETENTION_CENTRE).length, 0);
}));

test('la base garde plus de 200 notifications, jusqu’au plafond disque', () => avecDepot((depot, db) => {
  assert.equal(centre.PLAFOND_CENTRE, 10_000);
  for (let i = 0; i < 250; i++) depot.ajouter(raid(jour + i));
  assert.equal(db.prepare('SELECT count(*) AS n FROM centre_notifications').get().n, 250);
  // Le volet ne lit que les 200 plus récentes.
  assert.equal(depot.lire(jour + 250).length, 200);
}));

test('une notification coupée est gardée mais masquée du volet', () => avecDepot((depot, db) => {
  const visible = depot.ajouter(raid(jour));
  const masquee = depot.ajouter(raid(jour + 1, { masquee: true }));
  assert.deepEqual(depot.lire(jour + 2).map((e) => e.id), [visible]);
  assert.equal(db.prepare('SELECT masquee FROM centre_notifications WHERE id=?').get(masquee).masquee, 1);
}));

test('les alertes de sécurité ne s’effacent pas à la main', () => avecDepot((depot) => {
  const securite = depot.ajouter(refus(jour));
  const ordinaire = depot.ajouter(raid(jour + 1));
  depot.effacerSelection([securite, ordinaire]);
  assert.deepEqual(depot.lire(jour + 2).map((e) => e.id), [securite]);
  const autre = depot.ajouter(raid(jour + 3));
  depot.effacer(autre);   // « Tout effacer » : tout jusqu’à cet identifiant
  assert.deepEqual(depot.lire(jour + 4).map((e) => e.id), [securite]);
  // Seule la purge des 7 jours les retire.
  assert.equal(depot.lire(jour + centre.RETENTION_CENTRE).length, 0);
}));

test('une base existante gagne la colonne des entrées masquées sans perte', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE centre_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, variante TEXT NOT NULL,
      gravite TEXT NOT NULL, date INTEGER NOT NULL, banniere INTEGER NOT NULL, lu INTEGER NOT NULL DEFAULT 0, nom_appareil TEXT
    ) STRICT;
    CREATE TRIGGER centre_notifications_borner AFTER INSERT ON centre_notifications BEGIN
      DELETE FROM centre_notifications WHERE id IN (SELECT id FROM centre_notifications ORDER BY date DESC, id DESC LIMIT -1 OFFSET 200);
    END;
    INSERT INTO centre_notifications (type, variante, gravite, date, banniere) VALUES ('raid', 'incident', 'critique', ${jour}, 0);`);
    const depot = centre.creerCentreNotifications(db);
    assert.equal(depot.lire(jour + 1).length, 1);
    for (let i = 0; i < 210; i++) depot.ajouter(raid(jour + 2 + i));
    assert.equal(db.prepare('SELECT count(*) AS n FROM centre_notifications').get().n, 211);
  } finally { db.close(); }
});

async function application(t, options = {}) {
  const { creerApplication } = await import('../server/index.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-historique-notifications-'));
  const app = creerApplication({ dossierDonnees: dossier, env: {}, journal() {}, ...options });
  app.dossierTest = dossier;
  t.after(async () => {
    await app.supervision?.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  return app;
}

// Le parseur et le routeur HTTP de production sont utilisés sur un flux local en mémoire.
async function requete(serveur, chemin, { cookie, methode } = {}) {
  const octets = [];
  const socket = new Duplex({ read() {}, write(chunk, _encodage, suivant) { octets.push(chunk); suivant(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  const entetes = [`${methode ?? 'GET'} ${chemin} HTTP/1.1`, 'Host: localhost', 'Connection: close', 'Content-Length: 0'];
  if (cookie) entetes.push('Cookie: ' + cookie);
  socket.push(Buffer.from(entetes.join('\r\n') + '\r\n\r\n'));
  await fin;
  socket.destroy();
  const [brut, texte] = Buffer.concat(octets).toString('utf8').split('\r\n\r\n');
  return { statut: Number(brut.split(' ')[1]), entetes: brut, texte, json: texte ? JSON.parse(texte) : null };
}

test('une alerte coupée dans Réglages entre dans l’historique, masquée du volet', async (t) => {
  let date = Date.parse('2026-11-25T10:00:00+01:00'), incident = false;
  const app = await application(t, {
    env: { SUPERVISION_ACTIVE: '1' },
    horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ cpu: 50, memoire: 40, raidDegrades: Number(incident) }),
  });
  const d = structuredClone(app.stockage.lire());
  d.reglages.alertesPortail.autoriser = false;
  assert.equal(app.stockage.ecrire(d).ok, true);
  app.supervision.demarrer();
  await app.supervision.relever();
  incident = true;
  for (let i = 0; i < 2; i++) { date += 300_000; await app.supervision.relever(); }
  assert.deepEqual(app.supervision.lireCentre().entrees, []);
  const db = new DatabaseSync(join(app.dossierTest, 'supervision.sqlite'), { readOnly: true });
  try {
    const lignes = db.prepare('SELECT type, masquee FROM centre_notifications').all();
    assert.deepEqual(lignes.map((l) => ({ ...l })), [{ type: 'raid', masquee: 1 }]);
  } finally { db.close(); }
});

test('le compte des non lues ne donne qu’un entier, avec une vraie session', async (t) => {
  const app = await application(t);
  const route = '/admin/api/prive/notifications/non-lues';
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  assert.equal((await requete(app.publique, route)).statut, 404);
  const anonyme = await requete(app.admin, route);
  assert.equal(anonyme.statut, 401);
  assert.match(anonyme.entetes, /cache-control: no-store/i);
  const db = new DatabaseSync(join(app.dossierTest, 'supervision.sqlite'));
  try {
    const depot = centre.creerCentreNotifications(db);
    const maintenant = Date.now();
    const lue = depot.ajouter(raid(maintenant - 2));
    depot.marquer(lue);
    depot.ajouter(raid(maintenant - 1));
    depot.ajouter(raid(maintenant, { masquee: true }));
  } finally { db.close(); }
  const reponse = await requete(app.admin, route, { cookie });
  assert.equal(reponse.statut, 200);
  assert.match(reponse.entetes, /cache-control: no-store/i);
  assert.deepEqual(reponse.json, { nonLues: 1 });
  // Une écriture sans jeton CSRF est refusée avant même la route.
  assert.equal((await requete(app.admin, route, { cookie, methode: 'POST' })).statut, 403);
});

test('le mode local sans mot de passe ne dispense pas de session pour le compte', async (t) => {
  const app = await application(t, { env: { AUTH_DESACTIVEE: '1' } });
  assert.equal((await requete(app.admin, '/admin/api/etat')).json.sansAuth, true);
  assert.equal((await requete(app.admin, '/admin/api/prive/notifications/non-lues')).statut, 401);
});
