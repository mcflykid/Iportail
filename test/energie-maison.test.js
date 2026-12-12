import test from 'node:test';
import assert from 'node:assert/strict';
import { creerEnergieMaison } from '../server/prive/sources/energie-maison.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const min = 60_000;
const debut = Date.parse('2026-11-24T00:00:00+01:00');

test('les relevés survivent au redémarrage et ne prolongent pas une panne', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-test-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let maintenant = debut;
  let etat = 'on';
  const options = { dossier, env: {}, horloge: () => maintenant,
    lireLampes: async () => [{ id: 'aidot:identifiant-fictif', nom: 'Lampe', etat, luminosite: 100 }] };
  let source = creerEnergieMaison(options);
  for (let i = 0; i <= 5; i++) {
    maintenant = debut + i * min;
    etat = i === 5 ? 'off' : 'on';
    await source.relever();
  }
  assert.equal(source.lire().lampes[0].jours.at(-1).wh, 0.75);
  assert.equal(source.lire().dateDernierReleve, debut + 5 * min, 'la date vient de la dernière mesure du capteur');
  maintenant += 8 * min;
  source = creerEnergieMaison(options);
  await source.relever();
  const { lampes } = source.lire();
  assert.equal(lampes[0].jours.at(-1).minutes, 5);
  assert.equal(lampes[0].jours.at(-1).wh, 0.75);
  assert.doesNotMatch(JSON.stringify(lampes), /identifiant-fictif/);
  assert.doesNotMatch(await readFile(join(dossier, 'maison', 'allumage.json'), 'utf8'), /identifiant-fictif/);
});

test('un état AiDot non confirmé sans mesure énergétique ne rafraîchit pas la date du relevé', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-sans-mesure-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const maintenant = debut + min;
  const source = creerEnergieMaison({ dossier, env: {}, horloge: () => maintenant,
    lireLampes: async () => [{ id: 'aidot:factice', aidot: 'aidot:factice', nom: 'Lampe', etat: 'indisponible',
      observeLe: maintenant, etatConfirme: () => 'indisponible' }] });
  await source.relever();
  assert.equal(source.lire().dateDernierReleve, null);
});

test('un capteur énergie fournit une date même si l’état de la lampe est inconnu', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-mesure-capteur-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const maintenant = debut + min;
  const source = creerEnergieMaison({ dossier, env: {}, horloge: () => maintenant,
    lireLampes: async () => [{ id: 'prise:factice', nom: 'Prise', etat: 'indisponible',
      capteur: { cle: 'puissance-factice', type: 'w', valeur: 42 } }] });
  await source.relever();
  assert.equal(source.lire().dateDernierReleve, maintenant);
});

test('la veille pendant une journée de 24 heures produit 12 Wh', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-veille-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let maintenant = debut;
  const source = creerEnergieMaison({ dossier, env: {}, horloge: () => maintenant,
    lireLampes: async () => [{ id: 'lampe', nom: 'Lampe', etat: 'off' }] });
  for (let i = 0; i <= 1440; i++) {
    maintenant = debut + i * min;
    await source.relever();
  }
  const [jour] = source.lire().lampes[0].jours;
  assert.equal(jour.minutes, 0);
  assert.ok(Math.abs(jour.wh - 12) < 1e-9);
});

test('une durée traversant minuit est répartie entre les jours civils', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-minuit-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let maintenant = debut - min;
  const source = creerEnergieMaison({ dossier, env: {}, horloge: () => maintenant,
    lireLampes: async () => [{ id: 'lampe', nom: 'Lampe', etat: 'on', luminosite: 50 }] });
  await source.relever();
  maintenant = debut + min;
  await source.relever();
  assert.deepEqual(source.lire().lampes[0].jours, [
    { date: '2026-11-23', minutes: 1, wh: 0.075, estimee: true },
    { date: '2026-11-24', minutes: 1, wh: 0.075, estimee: true },
  ]);
});

test('les anciens registres Home Assistant n’alimentent plus l’énergie après désinstallation', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { writeFile } = await import('node:fs/promises');
  const dossier = await mkdtemp(join(tmpdir(), 'maison-ha-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const registre = join(dossier, 'registre.json'), fichierSqlite = join(dossier, 'historique.sqlite');
  const entites = [
    { entity_id: 'light.lampe_fictive', device_id: 'lampe-privee' },
    { entity_id: 'sensor.compteur_fictif', device_id: 'lampe-privee', original_device_class: 'energy' },
    { entity_id: 'sensor.linky_fictif', original_device_class: 'energy' },
  ];
  await writeFile(registre, JSON.stringify({ data: { entities: entites } }));
  const db = new DatabaseSync(fichierSqlite);
  db.exec(`
    CREATE TABLE states_meta(metadata_id INTEGER PRIMARY KEY, entity_id TEXT);
    CREATE TABLE state_attributes(attributes_id INTEGER PRIMARY KEY, shared_attrs TEXT);
    CREATE TABLE states(state_id INTEGER PRIMARY KEY, metadata_id INTEGER, attributes_id INTEGER, state TEXT, last_updated_ts REAL);
  `);
  entites.forEach((e, i) => db.prepare('INSERT INTO states_meta VALUES (?, ?)').run(i + 1, e.entity_id));
  db.prepare('INSERT INTO state_attributes VALUES (?, ?)').run(1, JSON.stringify({ brightness: 127.5 }));
  db.prepare('INSERT INTO state_attributes VALUES (?, ?)').run(2, JSON.stringify({ unit_of_measurement: 'kWh', state_class: 'total_increasing' }));
  const inserer = (id, attrs, valeur, t) => db.prepare('INSERT INTO states(metadata_id, attributes_id, state, last_updated_ts) VALUES (?, ?, ?, ?)').run(id, attrs, valeur, t / 1000);
  inserer(1, 1, 'on', debut);
  inserer(2, 2, '1', debut);
  inserer(3, 2, '200', debut);
  inserer(2, 2, '1.002', debut + 5 * min);
  inserer(3, 2, '200.25', debut + 5 * min);
  let tActuel = debut + 5 * min;
  const source = creerEnergieMaison({ dossier,
    env: { HOME_ASSISTANT_DB: fichierSqlite, HOME_ASSISTANT_ENTITY_REGISTRY: registre },
    horloge: () => tActuel,
    lireLampes: async () => [{ id: 'aidot:identifiant-fictif', ha: 'light.lampe_fictive', nom: 'Lampe', etat: 'off' }] });
  await source.relever();
  assert.equal(source.lire().maison, null);
  assert.equal(source.lire().lampes[0].jours.length, 0);
  tActuel += min;
  inserer(2, 2, '1.003', tActuel);
  await source.relever();
  db.close();
  const resultat = source.lire();
  assert.ok(Math.abs(resultat.lampes[0].jours.at(-1).wh - 0.008333333333333333) < 1e-9);
  assert.equal(resultat.maison, null);
  assert.doesNotMatch(JSON.stringify(resultat), /fictif|lampe-privee/);
});

test('un ancien historique maison du portail reste visible en repli sans Linky et sans lecteur configuré', async (t) => {
  const { mkdir, writeFile, stat, utimes } = await import('node:fs/promises');
  const dossier = await mkdtemp(join(tmpdir(), 'maison-historique-local-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const repertoire = join(dossier, 'maison'), fichier = join(repertoire, 'allumage.json');
  await mkdir(repertoire, { recursive: true });
  const ancien = { version: 1, amorce: true, lampes: {}, maison: { jours: {
    '2026-11-20': { minutes: null, wh: 1250, estimee: false },
    '2026-11-21': { minutes: null, wh: 980, estimee: true },
  } } };
  await writeFile(fichier, JSON.stringify(ancien));
  const dateFixe = new Date('2026-11-24T10:00:00Z');
  await utimes(fichier, dateFixe, dateFixe);
  const source = creerEnergieMaison({ dossier, env: {}, horloge: () => debut,
    configuree: () => false, lireLampes: async () => assert.fail('Aucune lecture d’appareil attendue') });
  t.after(() => source.arreter());
  await source.demarrer();
  const maison = source.lire().maison;
  assert.deepEqual(maison, { watts: null, source: 'historique', jours: [
    { date: '2026-11-20', minutes: null, wh: 1250, estimee: false },
    { date: '2026-11-21', minutes: null, wh: 980, estimee: true },
  ] });
  assert.equal((await stat(fichier)).mtimeMs, dateFixe.getTime());
  assert.deepEqual(JSON.parse(await readFile(fichier, 'utf8')).maison.jours, ancien.maison.jours);
});

test('la migration conserve les widgets existants et réserve tarif et consommation au privé', async () => {
  const { default: modele } = await import('./exemples/catalogue.json', { with: { type: 'json' } });
  const { valider, projectionPublique } = await import('../server/disposition.js');
  const d = structuredClone(modele);
  assert.equal(valider(d).disposition.reglages.maison.tarifKwh, null);
  d.reglages.maison = { tarifKwh: 0.25 };
  d.widgets['suivi-elec'] = { type: 'prive-consommation', label: 'Consommation', config: {} };
  d.pages.push({ id: 'page-tache-81', prive: true, elements: [{ type: 'widget', id: 'suivi-elec', col: 0, lig: 0, w: 2, h: 2 }] });
  const v = valider(d);
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  assert.equal(v.disposition.reglages.maison.tarifKwh, 0.25);
  assert.equal(projectionPublique(v.disposition).reglages.maison, undefined);
  assert.equal(projectionPublique(v.disposition).widgets['suivi-elec'], undefined);
  d.pages.at(-1).prive = false;
  const publique = valider(d);
  assert.equal(publique.ok, true, JSON.stringify(publique.erreurs));
  assert.equal(Object.values(projectionPublique(publique.disposition).widgets).some((w) => w.type === 'vitrine'), true);
});

test('le routeur refuse la lecture anonyme et publique et fournit les données privées sans cache', async (t) => {
  const { creerApplication } = await import('../server/index.js');
  const { Readable } = await import('node:stream');
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'maison-http-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const observation = Date.now() - min;
  const app = creerApplication({ dossierDonnees, env: {}, journal() {}, sourcesPrivees: {
    energieMaison: { lire: () => ({ aujourdhui: '2026-11-24', dateDernierReleve: observation, lampes: [], maison: null }) },
    lire: async (source) => {
      if (source === 'commande-lumiere') return { ok: true };
      return { demo: false, elements: [{ id: 'aidot:identifiant-fictif', nom: 'Chevet', etat: 'on',
        interne: 'informations-internes', observeLe: observation, expireLe: observation + 15_000 }] };
    },
  } });
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  async function demander(serveur, url, avecSession, corps) {
    const headers = avecSession ? { cookie } : {};
    if (corps) Object.assign(headers, { host: 'localhost', origin: 'http://localhost',
      'content-type': 'application/json', 'x-csrf': app.auth.session({ headers }).csrf });
    const req = Object.assign(Readable.from(corps ? [Buffer.from(JSON.stringify(corps))] : []),
      { url, method: corps ? 'POST' : 'GET', headers, socket: { remoteAddress: '127.0.0.1' } });
    const res = {
      setHeader() {},
      writeHead(statut, entetes) { Object.assign(this, { statut, entetes, headersSent: true }); },
      end(texte) { this.texte = texte; },
    };
    await serveur.listeners('request')[0](req, res);
    return res;
  }
  const chemin = '/admin/api/prive/maison/energie';
  for (const route of [chemin, '/admin/api/prive/enedis']) {
    assert.equal((await demander(app.publique, route, false)).statut, 404);
    assert.equal((await demander(app.publique, route, true)).statut, 404);
    assert.equal((await demander(app.admin, route, false)).statut, 401);
  }
  const reponse = await demander(app.admin, chemin, true);
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['Cache-Control'], 'no-store');
  assert.equal(JSON.parse(reponse.texte).tarifKwh, null);
  assert.equal(JSON.parse(reponse.texte).dateDernierReleve, observation);
  assert.equal(reponse.entetes['X-Releve-Age'], undefined, 'la date métier ne dépend pas d’un faux en-tête de fraîcheur');
  const lumieres = await demander(app.admin, '/admin/api/prive/lumieres', true);
  assert.equal(lumieres.statut, 200);
  const [lampe] = JSON.parse(lumieres.texte).elements;
  assert.match(lampe.id, /^[a-f0-9]{24}$/);
  assert.equal(lampe.etat, 'indisponible');
  assert.equal(lampe.observeLe, observation);
  assert.doesNotMatch(lumieres.texte.toString(), /identifiant-fictif|informations-internes|expireLe/);
  const commande = await demander(app.admin, '/admin/api/prive/lumieres/commande', true, { id: lampe.id, action: 'eteindre' });
  assert.equal(commande.statut, 200);
  const confirmation = JSON.parse(commande.texte);
  assert.equal(confirmation.ok, true);
  assert.ok(confirmation.termineLe > observation);
  // Refus de la commande : visiteur, absence de session, autre origine, jeton anti-CSRF absent ou faux.
  const ordre = async (serveur, entetes) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ id: lampe.id, action: 'allumer' }))]), {
      url: '/admin/api/prive/lumieres/commande', method: 'POST', socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', 'content-type': 'application/json', ...entetes },
    });
    const res = { setHeader() {}, writeHead(statut) { Object.assign(this, { statut, headersSent: true }); }, end() {} };
    await serveur.listeners('request')[0](req, res);
    return res.statut;
  };
  const bonnes = { cookie, origin: 'http://localhost', 'x-csrf': session.csrf ?? app.auth.session({ headers: { cookie } }).csrf };
  assert.equal(await ordre(app.publique, bonnes), 405);
  assert.equal(await ordre(app.admin, { origin: bonnes.origin }), 401);
  assert.equal(await ordre(app.admin, { ...bonnes, origin: 'http://ailleurs.test' }), 403);
  assert.equal(await ordre(app.admin, { ...bonnes, 'x-csrf': 'faux' }), 403);
  assert.equal(await ordre(app.admin, { cookie, origin: bonnes.origin }), 403);
  assert.equal(await ordre(app.admin, bonnes), 200);
});

test('allumage.json écarte un relevé AiDot devenu périmé pendant la collecte et interrompt le cumul', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'maison-aidot-confirmation-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  let maintenant = debut, etat = 'on', ancienneLecture = false;
  const source = creerEnergieMaison({ dossier, env: {}, horloge: () => maintenant,
    lirePuissances: async () => { if (ancienneLecture) etat = 'indisponible'; return new Map(); },
    lireLampes: async () => [{ id: 'aidot:lampe', aidot: 'aidot:lampe', nom: 'Lampe',
      etat, luminosite: 100, observeLe: maintenant, etatConfirme: () => etat }] });
  await source.relever();
  maintenant += min;
  await source.relever();
  maintenant += min;
  ancienneLecture = true;
  await source.relever();
  const fichier = JSON.parse(await readFile(join(dossier, 'maison', 'allumage.json'), 'utf8'));
  const [lampe] = Object.values(fichier.lampes);
  assert.equal(lampe.dernier.etat, undefined);
  assert.equal(source.lire().lampes[0].jours[0].minutes, 1);
  maintenant += min;
  ancienneLecture = false;
  etat = 'off';
  await source.relever();
  assert.equal(source.lire().lampes[0].jours[0].minutes, 1);
});

test('Consommation revient au catalogue avec une prise mesurée, y compris à zéro', async (t) => {
  const { creerBoutique } = await import('../server/prive/boutique.js');
  const { joursEnergie, mesuresConsommation } = await import('../web/public/maison-energie.js');
  const { installerDom } = await import('./dom-minimal.mjs');
  const { fabriquerWidget } = await import('../web/public/widgets.js');
  const { relireSource } = await import('../web/public/rafraichissement.js');
  const { creerGroupeMinuteurs } = await import('../web/public/dom.js');
  const fetchInitial = globalThis.fetch;
  installerDom();
  const creer = document.createElement;
  document.createElement = (balise) => Object.assign(creer(balise), {
    isConnected: true, classList: { add() {}, contains() { return false; } }, style: { setProperty() {} }, matches: () => false,
  });
  document.body = document.createElement('body');
  const minuteurs = creerGroupeMinuteurs();
  t.after(() => { minuteurs.arreter(); globalThis.fetch = fetchInitial; delete globalThis.document; });
  const dossier = await mkdtemp(join(tmpdir(), 'maison-consommation-catalogue-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const date = '2026-11-24';
  const donnees = { aujourdhui: date, lampes: [{ prise: false, jours: [{ date, minutes: 45, wh: 20, estimee: true }] }] };
  const boutique = creerBoutique({ dossier, privees: { energieMaison: { lire: () => donnees } } });
  const propose = async () => (await boutique.lister()).some(({ id }) => id === 'prive-consommation');
  let lectures = 0;
  globalThis.fetch = async (chemin) => {
    assert.equal(chemin, '/admin/api/prive/maison/energie');
    lectures++;
    return Response.json(donnees);
  };
  const carte = minuteurs.construire(() => fabriquerWidget({ type: 'prive-consommation', label: 'Consommation', config: {} }, { w: 4, h: 2 }));
  const attendre = async (condition) => {
    for (let i = 0; i < 100 && !condition(); i++) await new Promise((ok) => setTimeout(ok, 10));
    assert.ok(condition());
  };
  await attendre(() => lectures === 1);
  assert.equal(carte.hidden, true);
  assert.equal(await propose(), false);
  assert.deepEqual(mesuresConsommation(donnees), []);
  assert.deepEqual(joursEnergie(donnees, 'jour', donnees.lampes), [{ date, minutes: 45, wh: null }]);
  donnees.lampes.push({ prise: true, jours: [{ date, wh: 0 }] });
  assert.equal(await propose(), true);
  assert.deepEqual(mesuresConsommation(donnees), [['Prises', { date, wh: 0 }]]);
  assert.equal(relireSource('/admin/api/prive/maison/energie'), true);
  await attendre(() => carte.hidden === false);
  assert.match(carte.textContent, /Prises0 Wh/);
  donnees.lampes.pop();
  donnees.maison = { jours: [{ date: '2026-11-23', wh: 24_800 }] };
  assert.equal(await propose(), true);
  assert.deepEqual(mesuresConsommation(donnees), [['Maison', { date: '2026-11-23', wh: 24_800 }]]);
});
