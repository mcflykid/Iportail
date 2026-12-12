import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { conteneursAttendus, valider } from '../server/disposition.js';
import { ACCES } from '../server/prive/acces.js';
import { creerBoutique } from '../server/prive/boutique.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_DISPOSITION } from '../server/prive/disposition-coffre.js';
import { CLE_CONNECTEURS } from '../server/prive/coffre-connecteurs.js';
import { definitions } from '../server/catalogue/definitions.js';
import { iconesDock } from '../web/public/accueil-modele.js';

test('la Boutique conserve la fiche Gluetun après le retrait du widget VPN', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-boutique-vpn-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const boutique = creerBoutique({ dossier, env: {}, coffre: { lire() {} }, acces: { etat: () => ({}) } });
  const catalogue = await boutique.lister();
  assert.equal(catalogue.some(({ id }) => id === 'vpn'), false);
  assert.equal(catalogue.some(({ id }) => id === 'gluetun'), true);
  await assert.rejects(boutique.fiche('vpn'), { statut: 404 });
  const gluetun = await boutique.fiche('gluetun');
  assert.equal(gluetun.nom, 'Gluetun');
  assert.deepEqual(gluetun.tailles, [[2, 2], [4, 2]]);
});

test('le dock garde cinq apps puis Réglages ; l’ancien identifiant « boutique » est ignoré', () => {
  assert.deepEqual(iconesDock(['a', 'b', 'c', 'd', 'e', 'f', 'reglages']), ['a', 'b', 'c', 'd', 'e', 'reglages']);
  assert.deepEqual(iconesDock(['a', 'boutique', 'reglages']), ['a', 'reglages']);
});

test('une disposition déjà enregistrée conserve son widget et son app liés à un service retiré', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-service-retire-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const services = ['bazarr', 'homebridge', 'navidrome', 'readarr', 'speedtest'];
  const fichier = join(dossier, 'disposition.json');
  const apps = Object.fromEntries(services.map((id) => [id, {
    label: id, href: 'https://exemple.test/', icone: '/assets/icons/portail.png',
  }]));
  const widgets = Object.fromEntries(services.map((id) => [`widget-${id}`, {
    type: 'prive-catalogue', label: id, config: { service: id, app: id },
  }]));
  const elements = services.flatMap((id, i) => [
    { type: 'app', id, col: 3 * (i % 3), lig: 2 * Math.floor(i / 3), w: 1, h: 1 },
    { type: 'widget', id: `widget-${id}`, col: 3 * (i % 3) + 1, lig: 2 * Math.floor(i / 3), w: 2, h: 2 },
  ]);
  // appStorePropose : l’App Store a déjà été proposé ; ce test ne porte que sur les services retirés.
  const disposition = JSON.stringify({ version: 3, rev: 1, reglages: { widgetsCloudPlaces: true, appStorePropose: true }, apps, widgets,
    pages: [{ id: 'publique', label: 'Publique', elements: [] },
      { id: 'privee', label: 'Privée', prive: true, elements }], dock: [] });
  await writeFile(fichier, disposition);

  // Des fiches importées et des accès chiffrés existaient avant le retrait.
  await mkdir(join(dossier, 'catalogue'));
  const modele = definitions.find(({ id }) => id === 'sonarr');
  const env = { DEV: '1' };
  const coffre = creerCoffre({ dossier, env });
  const variables = services.map((id) => `BOUTIQUE_${createHash('sha256').update(id).digest('hex').slice(0, 20).toUpperCase()}_TOKEN`);
  coffre.ecrireLot(variables.map((nom) => [nom, JSON.stringify({ url: 'http://127.0.0.1:1234', cle: 'acces-factice' })]));
  const { ecrireCatalogueCoffre, MIGRATION_HP } = await import('../server/prive/catalogue-coffre.js');
  ecrireCatalogueCoffre(coffre, dossier, { version: 1, rev: 1, installes: ['hp'], desactives: [], migrations: [MIGRATION_HP] });
  coffre.ecrire('PLEX_TOKEN', 'lecture-fictive');
  for (const id of [...services, 'freshrss']) {
    await writeFile(join(dossier, 'catalogue', id + '.json'), JSON.stringify({ ...modele, id, nom: id }));
  }

  const application = creerApplication({ dossierDonnees: dossier, env, journal() {} });
  t.after(() => application.supervision.arreter());
  const lue = application.stockage.lire();
  for (const id of services) {
    assert.deepEqual(lue.apps[id], apps[id]);
    assert.deepEqual(lue.widgets[`widget-${id}`], widgets[`widget-${id}`]);
  }
  assert.deepEqual(lue.pages[1].elements, elements);
  assert.deepEqual(valider(lue), { ok: true, disposition: lue });

  const lectures = [];
  const boutique = creerBoutique({ dossier, env, coffre: {
    lire(nom) { lectures.push(nom); return coffre.lire(nom); },
  } });
  const catalogue = await boutique.lister();
  assert.equal(catalogue.filter(({ declaratif }) => declaratif).length, 6);
  assert.ok(catalogue.every(({ id }) => !services.includes(id) && id !== 'freshrss'));
  assert.deepEqual(catalogue.find(({ id }) => id === 'prive-actualites')?.tailles, [[4, 2], [4, 4]]);
  await assert.rejects(boutique.fiche('freshrss'), { statut: 404 });
  for (const id of services) {
    assert.deepEqual(await boutique.lire(id), {
      demo: false, etat: 'retire', valeurs: [{ libelle: 'État', valeur: 'Service retiré du catalogue' }],
    });
    await assert.rejects(boutique.lire(id, { legacy: true }), { statut: 404 });
    await assert.rejects(boutique.fiche(id), { statut: 404 });
    await assert.rejects(boutique.tester(id, {}), { statut: 404 });
    await assert.rejects(boutique.modifierAcces(id, {}), { statut: 404 });
  }
  assert.ok(lectures.every(nom => nom === CLE_CONNECTEURS));
  await assert.rejects(boutique.lire('inexistant'), { statut: 404 });
  const relu = creerCoffre({ dossier, env, lectureStricte: true });
  assert.equal(Buffer.from(relu.lire(CLE_DISPOSITION), 'base64').toString(), disposition);
  assert.equal(relu.lire('PLEX_TOKEN'), 'lecture-fictive');
});

test('les anciennes références aux services de la tâche 114 gardent des widgets Docker sans API', async (t) => {
  const services = ['transmission', 'beszelagent', 'scrutiny', 'lidarr', 'immich', 'jellyfin', 'komga', 'grafana'];
  const widgets = Object.fromEntries(services.flatMap((service) => [
    [service, { type: 'prive-catalogue', label: service, config: { service, conteneur: service + '-catalogue', app: service, mesures: 'service' } }],
    ['docker-' + service, { type: 'prive-conteneur', label: service, config: {
      service, conteneur: service + '-docker', reseau: 'debit', app: 'autre',
    } }],
  ]));
  const raccourci = { label: 'Raccourci', href: 'https://exemple.test/', icone: '/assets/icons/plex.svg' };
  const apps = { autre: raccourci, lidarr: raccourci };
  widgets.torrent = { type: 'prive-catalogue', label: 'Torrents', config: {
    service: 'transmission', conteneur: 'torrents', icone: '/assets/icons/plex.svg', mesures: 'conteneur',
  } };
  widgets.agent = { type: 'prive-service', label: 'Agent', config: { service: 'beszelagent' } };
  widgets.comptes = { type: 'prive-catalogue', label: 'Comptes', config: { service: 'immich' } };
  const elements = services.map((id, i) => ({ type: 'widget', id, col: 4 * (i % 3), lig: 4 * Math.floor(i / 3), w: 4, h: 4 }));
  // Disposition déjà convertie à la grille moyenne (marqueur) : les widgets hors gabarit suivent la migration avant la validation d’une écriture.
  // appStorePropose : l’App Store a déjà été proposé ; ce test ne porte que sur les références de la tâche 114.
  const brut = { version: 3, rev: 1, reglages: { grilleMoyenne: true, widgetsCloudPlaces: true, appStorePropose: true }, apps, widgets, dock: ['lidarr'],
    piles: { medias: { widgets: ['comptes', 'torrent'] } },
    pages: [{ id: 'publique', elements: [] }, { id: 'privee', prive: true, elements: [
      ...elements, { type: 'pile', id: 'medias', col: 8, lig: 8, w: 4, h: 2 },
    ] }],
  };
  const resultat = valider(brut, { lectureHistorique: true });
  assert.equal(resultat.ok, true, JSON.stringify(resultat));
  assert.deepEqual(resultat.disposition.pages.slice(1).map(({ id, prive, elements }) => ({ id, prive, elements })), [
    { id: 'privee', prive: true, elements: [...elements.slice(0, 6),
      { type: 'widget', id: 'torrent', col: 12, lig: 6, w: 2, h: 2 }] },
    { id: 'privee-suite', prive: true, elements: elements.slice(6).map(e => ({ ...e, lig: 0 })) },
  ]);
  assert.equal(resultat.disposition.widgets.comptes, undefined);
  assert.ok(!conteneursAttendus(resultat.disposition).includes('immich'));
  for (const service of services) {
    assert.deepEqual(resultat.disposition.widgets[service], { type: 'prive-conteneur', label: service,
      config: { conteneur: service + '-catalogue', app: 'aucune' } });
    assert.deepEqual(resultat.disposition.widgets['docker-' + service], { type: 'prive-conteneur', label: service,
      config: { conteneur: service + '-docker', reseau: 'debit', app: 'autre' } });
  }
  assert.deepEqual(resultat.disposition.widgets.torrent, { type: 'prive-conteneur', label: 'Torrents',
    config: { conteneur: 'torrents', mesures: 'conteneur' } });
  assert.deepEqual(resultat.disposition.widgets.agent, { type: 'prive-conteneur', label: 'Agent',
    config: { conteneur: 'beszelagent' } });
  assert.deepEqual(resultat.disposition.apps.lidarr, raccourci);
  assert.deepEqual(resultat.avertissements, ['Page 2 : torrent passe de 4 × 2 (format retiré) à 2 × 2.']);
  assert.deepEqual(valider(resultat.disposition), { ok: true, disposition: resultat.disposition });

  const dossier = await mkdtemp(join(tmpdir(), 'nexus-retrait-114-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'disposition.json');
  await writeFile(fichier, JSON.stringify(brut));
  const application = creerApplication({ dossierDonnees: dossier, env: { DEV: '1' }, journal() {} });
  t.after(() => application.supervision.arreter());
  assert.deepEqual(application.stockage.lire(), resultat.disposition);
  const relu = creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.deepEqual(JSON.parse(Buffer.from(relu.lire(CLE_DISPOSITION), 'base64')), brut);

  const boutique = creerBoutique({ dossier, coffre: { lire() { return undefined; } } });
  const catalogue = await boutique.lister();
  assert.ok(catalogue.some(({ id }) => id === 'beszel'));
  for (const id of [...services, 'freshrss']) {
    assert.equal(catalogue.some((service) => service.id === id), false);
    await assert.rejects(boutique.fiche(id), { statut: 404 });
  }
});

test('boutique HTTP : tout est déjà fait (ni import ni création), clé préservée, lecture réservée', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-boutique-'));
  const appels = [];
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1' },
    sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {}, transportBoutique: {
      lireJson: async (url, opt) => {
        appels.push([url, opt.headers]);
        return { totalRecords: 4, records: [{ title: 'Élément fictif', status: 'downloading' }], length: 12 };
      },
    } });
  const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
  const [admin, publicUrl] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) =>
    new Promise((r) => { s.close(r); s.closeAllConnections(); }))); await rm(dossier, { recursive: true, force: true }); });
  const route = '/admin/api/prive/boutique/';
  const lire = (chemin) => fetch(admin + route + chemin);
  const poste = (chemin, corps, csrf = 'essai') => fetch(admin + route + chemin, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF': csrf }, body: JSON.stringify(corps) });

  assert.equal((await fetch(publicUrl + route + 'liste')).status, 404);
  // Plus d'import de définition, plus d'import d'app, plus d'export : tout passe par le catalogue fourni.
  assert.equal((await poste('import', { definition: {} })).status, 404);
  assert.equal((await poste('app', { adresse: 'http://fictif.test' })).status, 404);
  assert.equal((await lire('export/sonarr')).status, 404);
  const inventaire = await lire('liste');
  assert.equal(inventaire.status, 200);
  const { services } = await inventaire.json();
  assert.ok(services.some(({ id, exempleListe }) => id === 'sonarr' && exempleListe.champs.length > 0));
  assert.equal(services.filter(({ declaratif }) => declaratif).length, 6);
  assert.ok(services.some(({ id }) => id === 'beszel'));
  assert.ok(services.every(({ id }) => id !== 'beszelagent'));
  // Les widgets d'un même service sont regroupés sous ce service.
  assert.deepEqual(services.filter((s) => s.groupe === 'plex').map((s) => s.id).sort(), ['lecture', 'media-classement', 'media-historique', 'media-recents']);
  assert.equal((await poste('acces/sonarr', { champs: { url: 'http://169.254.169.254/', cle: 'factice' } }, 'invalide')).status, 403);
  assert.equal((await poste('acces/sonarr', { champs: { url: 'http://169.254.169.254/', cle: 'factice' } })).status, 400);
  assert.equal((await poste('acces/sonarr', { champs: { url: 'http://sonarr:8989', cle: 'secret-de-test' } })).status, 200);
  const fiche = await lire('fiche/sonarr');
  assert.equal(fiche.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await fiche.text(), /secret-de-test/);
  assert.equal((await poste('test/sonarr', { champs: {} })).status, 200);
  const service = await (await lire('service/sonarr')).json();
  assert.equal(service.demo, false);
  assert.ok(appels.some(([url, entetes]) => url.startsWith('http://sonarr:8989/') && (entetes['X-Api-Key'] ?? entetes['x-api-key']) === 'secret-de-test'));
});

test('accès des services : tous les champs déclarés s’enregistrent (Xbox, PlayStation, Apple TV, Freebox…), le reste reste refusé', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-acces-'));
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {} });
  const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
  const admin = await ecouter(app.admin);
  t.after(async () => { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); }))); await rm(dossier, { recursive: true, force: true }); });
  const poste = (service, champs) => fetch(`${admin}/admin/api/prive/boutique/acces/${service}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': 'essai' }, body: JSON.stringify({ champs }) });
  // Le choix « Source » (natif / Home Assistant) n'existe plus depuis le 26/11/2026 : tout est natif.
  for (const [service, champs] of [['xbox', { client: '00000000-0000-0000-0000-000000000000' }], ['appletv', { hote: 'salon.local' }], ['playstation', { cle: 'A'.repeat(64) }]]) {
    const r = await poste(service, champs);
    assert.equal(r.status, 200, service + ' ' + JSON.stringify(Object.keys(champs)));
  }
  // La valeur est bien rangée au coffre (jamais renvoyée en clair pour un secret).
  const fiche = await (await fetch(`${admin}/admin/api/prive/boutique/fiche/xbox`)).json();
  assert.equal(fiche.acces.find((a) => a.id === 'client').etat, 'coffre');
  assert.equal(fiche.acces.some((a) => a.id === 'source'), false);
  const psn = await (await fetch(`${admin}/admin/api/prive/boutique/fiche/playstation`)).json();
  assert.doesNotMatch(JSON.stringify(psn), /A{64}/);
  // Un choix invalide, un champ inconnu et un service inconnu restent refusés.
  assert.equal((await poste('xbox', { source: 'passerelle' })).status, 400);
  assert.equal((await poste('xbox', { inconnu: 'x' })).status, 400);
  assert.equal((await poste('inexistant', { source: 'natif' })).status, 404);
});

test('coffre : accepte TOUTES les variables d’accès déclarées par le portail (garde-fou contre un nouveau nom de variable)', async (t) => {
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const { readFileSync } = await import('node:fs');
  const { VARIABLES_COFFRE } = await import('../server/prive/coffre-portable.js');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-coffre-acces-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const variables = Object.values(ACCES).flat().map((c) => c.variable);
  const avec = creerCoffre({ dossier, env: {}, journal() {}, variablesAutorisees: VARIABLES_COFFRE });
  assert.deepEqual(variables.filter((v) => !avec.nomValide(v)), []);
  // Sans la liste, plusieurs seraient refusées : c'est le défaut qui bloquait « Obtenir » sur Xbox.
  const sans = creerCoffre({ dossier, env: {}, journal() {} });
  assert.ok(variables.some((v) => !sans.nomValide(v)));
  // Et le serveur transmet bien cette liste au coffre.
  assert.match(readFileSync(new URL('../server/application/assemblage.js', import.meta.url), 'utf8'), /variablesAutorisees: portabiliteCoffre\.VARIABLES_COFFRE/);
  // Une variable quelconque n'est pas acceptée pour autant.
  assert.equal(avec.nomValide('PATH'), false); assert.equal(avec.nomValide('XBOX_QUELQUE_CHOSE'), false);
});

test('une ancienne base Home Assistant ne masque plus les accès natifs dans la fiche', async (t) => {
  async function fiche(env) {
    const dossier = await mkdtemp(join(tmpdir(), 'nexus-passerelle-'));
    const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1', ...env }, sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {} });
    const admin = await new Promise((r) => app.admin.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + app.admin.address().port)));
    try { return await (await fetch(`${admin}/admin/api/prive/boutique/fiche/xbox`)).json(); }
    finally { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); }))); await rm(dossier, { recursive: true, force: true }); }
  }
  assert.equal((await fiche({})).passerelle, false);
  assert.equal((await fiche({ HOME_ASSISTANT_DB: '/lecture/ha.db' })).passerelle, false);
  assert.equal((await fiche({ HOME_ASSISTANT_DB: '/lecture/ha.db', HOME_ASSISTANT_DESACTIVE: '1' })).passerelle, false);
});
