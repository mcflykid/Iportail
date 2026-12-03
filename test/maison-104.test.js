import { chargerInterface } from './charger-interface.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerActivite } from '../server/prive/sources/activite.js';
import { identifiantMaison } from '../server/prive/sources/energie-maison.js';
import { creerJournalMaison } from '../server/prive/sources/activite-maison.js';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { creerLampesMaison, creerEnergieMaisonRecette, observerLampesMaison } from './exemples/maison-recette.mjs';
const { grouperEvenementsMaison } = await chargerInterface('maison', 'maison-activite.js');
import { capacitesAiDot } from '../server/prive/sources/aidot-capacites.js';
import { installerAppuiLong } from '../web/public/maison-lampe.js';

test('les capacités de lampe sont définies par les attributs natifs AiDot', () => {
  assert.deepEqual(capacitesAiDot({ product: { dimmable: true, rgb: true, tunable: true } }).capacites,
    { luminosite: true, blanc: true, couleur: true });
  assert.deepEqual(capacitesAiDot({}, { OnOff: 0 }).capacites,
    { luminosite: false, blanc: false, couleur: false });
  assert.deepEqual(capacitesAiDot({}, { Dimming: 0, RGBW: 0, CCT: 2200 }).capacites,
    { luminosite: true, blanc: true, couleur: true });
});

test('journal Maison : transitions réelles, ordre, rétention et projection sans identifiants', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const journal = creerJournalMaison(db);
    const date = Date.UTC(2026, 10, 24);
    const lampe = { id: 'light.identifiant-interne', nom: 'Lampadaire', etat: 'off' };
    journal.lampes([lampe], date - 60_000);
    assert.deepEqual(journal.lire(date), []);
    journal.lampes([{ ...lampe, etat: 'on' }], date);
    journal.lampes([lampe], date - 1000);
    journal.lampes([{ ...lampe, etat: 'on' }], date + 1);
    assert.deepEqual(journal.lire(date + 1), [
      { quand: new Date(date).toISOString(), categorie: 'lumieres', texte: 'Lampadaire : allumage' },
    ]);
    for (let i = 1; i <= 505; i++) journal.camera('Chambre', date + i);
    assert.equal(journal.lire(date + 505).length, 500);
    assert.equal(journal.lire(date + 505)[0].texte, 'Caméra Chambre : direct ouvert');
    assert.deepEqual(journal.lire(date + 505 + 15 * 86_400_000), []);
    assert.equal(db.prepare('SELECT count(*) AS total FROM maison_evenements').get().total, 0);
  } finally { db.close(); }
});

test('le regroupement utilise minuit à Paris et le filtre de catégorie', () => {
  const maintenant = Date.parse('2026-11-24T00:30:00Z');
  const evenements = [
    { quand: '2026-11-22T21:00:00Z', categorie: 'lumieres' },
    { quand: '2026-11-23T22:59:00Z', categorie: 'cameras' },
    { quand: '2026-11-23T23:00:00Z', categorie: 'lumieres' },
  ];
  assert.deepEqual(grouperEvenementsMaison(evenements, 'tout', maintenant).map((g) => g.titre),
    ['Aujourd’hui', 'Hier', 'dimanche 22 novembre']);
  assert.deepEqual(grouperEvenementsMaison(evenements, 'cameras', maintenant).map((g) => g.titre), ['Hier']);
});

test('appui long simulé, annulation lors du déplacement et suppression du clic court', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const bouton = new EventTarget();
  bouton.isConnected = true;
  bouton.setAttribute = () => {};
  let ouvertures = 0;
  installerAppuiLong(bouton, () => ouvertures++);
  const envoyer = (type, attrs) => {
    const e = Object.assign(new Event(type, { cancelable: true }), attrs);
    bouton.dispatchEvent(e);
    return e;
  };
  const point = { pointerId: 1, isPrimary: true, button: 0, clientX: 20, clientY: 20 };
  envoyer('pointerdown', point);
  t.mock.timers.tick(550);
  envoyer('pointerup', point);
  assert.equal(ouvertures, 1);
  assert.equal(envoyer('click', { detail: 1 }).defaultPrevented, true);
  envoyer('pointerdown', point);
  envoyer('pointermove', { ...point, clientX: 55 });
  t.mock.timers.tick(550);
  assert.equal(ouvertures, 1);
  envoyer('keydown', { key: 'Enter' });
  t.mock.timers.tick(550);
  envoyer('keyup', { key: 'Enter' });
  assert.equal(ouvertures, 2);
  envoyer('contextmenu', { button: 2 });
  assert.equal(ouvertures, 3);
});

test('la collecte reprend le dernier état d’allumage et n’invente pas sa date de changement', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-104-activite-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'maison'));
  const date = Date.UTC(2026, 10, 24);
  const id = 'aidot:lampe-recette';
  await writeFile(join(dossier, 'maison', 'allumage.json'), JSON.stringify({ version: 1, lampes: {
    [identifiantMaison(id)]: { id: identifiantMaison(id), dernier: { t: date - 5000, etat: 'off' } },
  } }));
  const activite = creerActivite({ env: {}, fichierSupervision: join(dossier, 'supervision.sqlite'), horloge: () => date });
  try {
    const lireSource = async () => null;
    lireSource.lireTableaux = async () => ({ lampes: [{ id, nom: 'Lampadaire', etat: 'on' }], dateLampes: date });
    await activite.relever(lireSource, date);
    assert.deepEqual(activite.lireMaison(), [
      { quand: new Date(date).toISOString(), categorie: 'lumieres', texte: 'Lampadaire : allumage' },
    ]);
  } finally { activite.fermer(); }
});

test('Cet appareil : identités séparées, provenance et purge dans le journal Maison existant', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE maison_evenements (
      id INTEGER PRIMARY KEY, date INTEGER NOT NULL, categorie TEXT NOT NULL, texte TEXT NOT NULL
    ) STRICT`);
    const date = Date.UTC(2026, 11, 1, 10);
    db.prepare('INSERT INTO maison_evenements VALUES (1, ?, ?, ?)').run(date, 'lumieres', 'Lampe : ancienne ligne');
    const journal = creerJournalMaison(db);
    const a = { id: 'hue:lampe-fictive-a', nom: 'Lampe', etat: 'off' };
    const b = { id: 'hue:lampe-fictive-b', nom: 'Lampe', etat: 'off' };
    const cle = identifiantMaison(a.id);
    journal.lampes([a, b], date);
    journal.lampes([{ ...a, etat: 'on' }, { ...b, etat: 'on' }], date + 1_000);
    journal.lampes([{ ...a, etat: 'indisponible' }], date + 2_000);
    journal.lampes([{ ...a, nom: 'Renommée', etat: 'off' }], date + 3_000);
    assert.deepEqual(journal.lireAppareil(date + 3_000, cle).map(({ texte, qualite }) => [texte, qualite]), [
      ['Renommée : extinction', 'estime'], ['Lampe : indisponible', 'absent'], ['Lampe : allumage', 'mesure'],
    ]);
    assert.deepEqual(journal.lireAppareil(date + 3_000, identifiantMaison(b.id)).map(({ qualite }) => qualite), ['mesure']);
    assert.equal(journal.lire(date + 3_000).at(-1).texte, 'Lampe : ancienne ligne');
    const futur = date + 15 * 86_400_000;
    assert.deepEqual(journal.lireAppareil(futur, cle), []);
    for (let i = 1; i <= 505; i++) journal.camera('Pièce fictive', date + 3_000 + i);
    assert.equal(db.prepare('SELECT count(*) AS total FROM maison_evenements').get().total, 500);
    assert.deepEqual(journal.lireAppareil(date + 4_000, cle), []);
    journal.lampes([a], futur);
    assert.equal(db.prepare('SELECT count(*) AS total FROM maison_evenements').get().total, 0);
  } finally { db.close(); }
});


test('route Cet appareil : vraie session, identifiant exact et réponse privée non cachée', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-164-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const activite = creerActivite({ fichierSupervision: join(dossier, 'supervision.sqlite'), env: {} });
  const date = Date.now() - 3_000;
  activite.releverTableaux({ appareils: { appletv: 'off', xbox: 'offline' } }, date);
  activite.releverTableaux({ appareils: { appletv: 'on', xbox: 'online' } }, date + 1_000);
  activite.releverTableaux({ appareils: { appletv: null } }, date + 2_000);
  activite.fermer();
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {} });
  t.after(() => { app.admin.close(); app.publique.close(); });
  const chemin = '/admin/api/prive/maison/activite';
  assert.equal((await viaMemoire(app.admin, chemin + '?appareil=appletv')).statut, 401);
  const session = app.auth.creerSession();
  const entetes = { headers: { cookie: app.auth.nomCookie + '=' + session.jeton } };
  assert.equal((await viaMemoire(app.publique, chemin + '?appareil=appletv', entetes)).statut, 404);
  for (const q of ['appareil=', 'appareil=Apple+TV', 'appareil=appletv&appareil=xbox', 'appareil=appletv&limite=99999']) {
    assert.equal((await viaMemoire(app.admin, chemin + '?' + q, entetes)).statut, 400);
  }
  const reponse = await viaMemoire(app.admin, chemin + '?appareil=appletv', entetes);
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(reponse.corps).evenements.map(({ texte, qualite }) => [texte, qualite]), [
    ['Apple TV : inconnu', 'absent'], ['Apple TV : allumé', 'mesure'],
  ]);
});

test('la Veilleuse de la recette partage le même identifiant dans les lumières, l’énergie et le journal', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-recette-identite-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const lampes = creerLampesMaison();
  const [veilleuse] = lampes;
  const date = Date.now() - 3_000;
  const activite = creerActivite({ fichierSupervision: join(dossier, 'supervision.sqlite'), env: {} });
  try {
    const lireSource = async () => null;
    lireSource.lireTableaux = async () => ({ dateLampes: date, lampes });
    await activite.relever(lireSource, date);
    lireSource.lireTableaux = async () => ({
      dateLampes: date + 1_000, lampes: [{ ...veilleuse, etat: 'on' }, lampes[1]],
    });
    await activite.relever(lireSource, date + 1_000);
  } finally { activite.fermer(); }

  const app = creerApplication({
    dossierDonnees: dossier, env: { DEV: '1' }, journal() {},
    sourcesPrivees: {
      energieMaison: creerEnergieMaisonRecette(identifiantMaison(veilleuse.id)),
      async lire(nom) {
        assert.equal(nom, 'lumieres');
        return { elements: observerLampesMaison(lampes) };
      },
    },
  });
  t.after(() => { app.admin.close(); app.publique.close(); });
  const session = app.auth.creerSession();
  const options = { headers: { cookie: app.auth.nomCookie + '=' + session.jeton } };
  async function lire(chemin) {
    const reponse = await viaMemoire(app.admin, '/admin/api/prive/' + chemin, options);
    assert.equal(reponse.statut, 200, chemin);
    return JSON.parse(reponse.corps);
  }

  const { elements } = await lire('lumieres');
  const lampe = elements.find(({ nom }) => nom === veilleuse.nom);
  assert.match(lampe.id, /^[a-f0-9]{24}$/);
  assert.ok(lampe.observeLe > date + 1_000, 'la lecture fournit une observation fraîche');
  const energie = await lire('maison/energie');
  assert.equal(energie.lampes[0].id, lampe.id);
  const historique = await lire('maison/activite?appareil=' + lampe.id);
  assert.deepEqual(historique.evenements.map(({ texte, qualite }) => [texte, qualite]), [
    ['Veilleuse : allumage', 'mesure'],
  ]);
});
