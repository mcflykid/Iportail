import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  validerDefinition, creerCatalogue, creerMoteur, validerAdresse,
  requeteJson, requeteHtml, requeteImage,
} from '../server/catalogue/index.js';

const racine = () => mkdtemp(join(tmpdir(), 'catalogue-test-'));
const definition = (id = 'demo') => ({
  id, nom: 'Service de démonstration', categorie: 'Outils', icone: 'outil',
  description: 'Service de test.', adresseParDefaut: 'http://127.0.0.1:1234', port: 1234,
  acces: [{ id: 'cle', libelle: 'Clé API', secret: true, aide: 'Clé serveur.' }],
  connexion: { type: 'entete-cle', champ: 'cle', entete: 'X-Api-Key' },
  requetes: [{ id: 'stats', chemin: '/api/stats' }],
  champs: [
    { libelle: 'Films', requete: 'stats', chemin: 'total', format: 'nombre' },
    { libelle: 'Actifs', requete: 'stats', chemin: 'items', format: 'nombre', calcul: { type: 'longueur' } },
  ],
  tailles: ['petit', 'moyen'],
});

async function serveurReponse(reponse, { type = 'application/json', status = 200 } = {}) {
  const serveur = createServer((req, res) => {
    res.writeHead(status, { 'content-type': type });
    res.end(reponse);
  });
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  const adresse = `http://127.0.0.1:${serveur.address().port}`;
  return { serveur, adresse, fermer: () => new Promise((resolve) => serveur.close(resolve)) };
}

test('valide une définition stricte sans code exécutable', () => {
  assert.deepEqual(validerDefinition(definition()), definition());
  assert.throws(() => validerDefinition({ ...definition(), script: 'process.exit()' }), /définition/i);
  assert.throws(() => validerDefinition({ ...definition(), acces: [{ id: 'url', libelle: 'URL', secret: false, aide: 'Réservée.' }] }), /accès/i);
  assert.throws(() => validerDefinition({ ...definition(), champs: [{ libelle: 'x', requete: 'stats', chemin: 'x', format: 'texte', modele: '${process.env.SECRET}' }] }), /champ|définition/i);
  assert.throws(() => validerDefinition({ ...definition(), requetes: [{ id: 'stats', chemin: '/api', methode: 'POST' }] }), /GET/i);
  assert.throws(() => validerDefinition({ ...definition(), connexion: { type: 'entete-cle', champ: 'cle', entete: 'X-Forwarded-Host' } }), /en-tête/i);
  assert.throws(() => validerDefinition({ ...definition(), requetes: [{ id: 'stats', chemin: '/api?api%5Fkey=secret' }] }), /GET/i);
  assert.doesNotThrow(() => validerDefinition({ ...definition(), requetes: [{ id: 'stats', chemin: '/api/v3/queue?page=1&pageSize=10' }] }));
});

test('refuse les URL de métadonnées et toutes les formes link-local', () => {
  for (const adresse of [
    'http://169.254.169.254/latest/meta-data', 'http://169.254.12.3/',
    'http://[fe80::1]/', 'http://[::ffff:169.254.169.254]/',
    'http://metadata.google.internal/', 'http://metadata/',
  ]) assert.equal(validerAdresse(adresse), false, adresse);
  assert.equal(validerAdresse('http://127.0.0.1:7878'), true);
});

test('lit les définitions valides déposées dans le dossier du catalogue', async (t) => {
  const dossier = await racine(); t.after(() => rm(dossier, { recursive: true, force: true }));
  const catalogue = creerCatalogue({ dossier });
  await writeFile(join(dossier, 'demo.json'), JSON.stringify(definition()));
  assert.deepEqual(await catalogue.lister(), [{ id: 'demo', nom: 'Service de démonstration', categorie: 'Outils', icone: 'outil', description: 'Service de test.', tailles: ['petit', 'moyen'] }]);
  assert.deepEqual(await catalogue.lire('demo'), definition());
  assert.throws(() => validerDefinition({ ...definition(), chemin: '../../hors-catalogue' }));
});

test('lit les mesures déclaratives par GET et n’expose jamais les accès', async (t) => {
  const serveur = await serveurReponse(JSON.stringify({ total: 7, items: ['a', 'b', 'c'] }));
  t.after(serveur.fermer);
  const moteur = creerMoteur({ definitions: [definition()], resoudre: async () => [{ address: '127.0.0.1', family: 4 }] });
  const resultat = await moteur.lire('demo', { adresse: serveur.adresse, acces: { cle: 'secret-factice' } });
  assert.deepEqual(resultat, { valeurs: [['Films', 7], ['Actifs', 3]], demo: false });
});

test('applique les unités par défaut uniquement quand la définition n’en précise pas', async () => {
  const def = { ...definition(), champs: [
    { libelle: 'Charge', requete: 'stats', chemin: 'pourcentage', format: 'pourcentage' },
    { libelle: 'Disque', requete: 'stats', chemin: 'octets', format: 'octets' },
    { libelle: 'Débit', requete: 'stats', chemin: 'debit', format: 'octets/s' },
    { libelle: 'Durée', requete: 'stats', chemin: 'duree', format: 'duree', unite: 'min' },
  ] };
  const moteur = creerMoteur({ definitions: [def], lireJson: async () => ({ pourcentage: 25, octets: 1024, debit: 12, duree: 5 }) });
  assert.deepEqual(await moteur.lire('demo', { adresse: 'http://127.0.0.1:1234', acces: { cle: 'factice' } }), {
    valeurs: [['Charge', 25, '%'], ['Disque', 1024, 'o'], ['Débit', 12, 'o/s'], ['Durée', 5, 'min']], demo: false,
  });
});

test('le moteur refuse les redirections, types inattendus et réponses trop grandes', async (t) => {
  const redirect = await serveurReponse('', { status: 302 }); t.after(redirect.fermer);
  const moteur = creerMoteur({ definitions: [definition()], resoudre: async () => [{ address: '127.0.0.1', family: 4 }] });
  await assert.rejects(moteur.lire('demo', { adresse: redirect.adresse }), /service indisponible/i);
  const mauvaisType = await serveurReponse('<h1>non</h1>', { type: 'text/html' }); t.after(mauvaisType.fermer);
  await assert.rejects(moteur.lire('demo', { adresse: mauvaisType.adresse }), /service indisponible/i);
  const grand = await serveurReponse(JSON.stringify({ total: 1, items: ['x'.repeat(1024 * 1024)] })); t.after(grand.fermer);
  await assert.rejects(moteur.lire('demo', { adresse: grand.adresse }), /service indisponible/i);
});

test('fournit des définitions compatibles Sonarr et Radarr', async () => {
  const { definitions } = await import('../server/catalogue/definitions.js');
  for (const id of ['sonarr', 'radarr']) {
    const def = definitions.find((item) => item.id === id);
    assert.ok(def, `${id} doit avoir une définition`);
    assert.deepEqual(validerDefinition(def), def);
  }
  for (const def of definitions) assert.deepEqual(validerDefinition(def), def, `définition ${def.id}`);
});

test('borne les requêtes de préremplissage JSON et HTML à une origine autorisée', async (t) => {
  const json = await serveurReponse('{"nom":"OK"}'); t.after(json.fermer);
  assert.deepEqual(await requeteJson(json.adresse, { originesAutorisees: [json.adresse], resoudre: async () => [{ address: '127.0.0.1', family: 4 }] }), { nom: 'OK' });
  await assert.rejects(requeteJson(json.adresse, { originesAutorisees: ['http://example.org'] }), /origine/i);
  const html = await serveurReponse('<title>Portail</title>', { type: 'text/html; charset=utf-8' }); t.after(html.fermer);
  const resultat = await requeteHtml(html.adresse, { originesAutorisees: [html.adresse], resoudre: async () => [{ address: '127.0.0.1', family: 4 }] });
  assert.equal(resultat.texte, '<title>Portail</title>');
  assert.equal(resultat.titre, 'Portail');
});

test('transmet sans modification les paramètres GET fixes déclarés', async (t) => {
  let chemin;
  const serveur = createServer((req, res) => { chemin = req.url; res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"total":1,"items":[]}'); });
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => serveur.close(resolve)));
  const base = `http://127.0.0.1:${serveur.address().port}`;
  await requeteJson(`${base}/api/v3/queue?page=1&pageSize=1`, { originesAutorisees: [base] });
  assert.equal(chemin, '/api/v3/queue?page=1&pageSize=1');
});

test('épingle le DNS validé, refuse les réponses link-local et sert les images raster autorisées', async (t) => {
  const image = await serveurReponse('image-factice', { type: 'image/png' }); t.after(image.fermer);
  const resolu = async () => [{ address: '127.0.0.1', family: 4 }];
  const resultat = await requeteImage(image.adresse, { originesAutorisees: [image.adresse], resoudre: resolu });
  assert.equal(resultat.type, 'image/png');
  assert.equal(resultat.octets.toString(), 'image-factice');
  const domaine = `http://service.invalid:${new URL(image.adresse).port}`;
  const epinglée = await requeteImage(domaine, { originesAutorisees: [domaine], resoudre: resolu });
  assert.equal(epinglée.octets.toString(), 'image-factice');
  await assert.rejects(requeteImage(domaine, { originesAutorisees: [domaine], resoudre: async () => [{ address: '169.254.169.254', family: 4 }] }), /indisponible|refusée/i);
  await assert.rejects(requeteImage(image.adresse, { originesAutorisees: [image.adresse], resoudre: resolu, limite: 2 }), /refusée|indisponible/i);
});

test('envoie uniquement GET avec la clé dans l’en-tête déclaré', async (t) => {
  let recu;
  const serveur = createServer((req, res) => {
    recu = { methode: req.method, cle: req.headers['x-api-key'] };
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"total":4,"items":[]}');
  });
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => serveur.close(resolve)));
  const moteur = creerMoteur({ definitions: [definition()], resoudre: async () => [{ address: '127.0.0.1', family: 4 }] });
  await moteur.lire('demo', { adresse: `http://127.0.0.1:${serveur.address().port}`, acces: { cle: 'secret-factice' } });
  assert.deepEqual(recu, { methode: 'GET', cle: 'secret-factice' });
});

test('les définitions Sonarr et Radarr produisent des mesures avec leurs vraies formes de réponse', async () => {
  const { definitions } = await import('../server/catalogue/definitions.js');
  const sonarr = definitions.find((x) => x.id === 'sonarr');
  const radarr = definitions.find((x) => x.id === 'radarr');
  const appels = [];
  const lireJson = async (url) => {
    appels.push(url);
    if (url.includes('/wanted/')) return { totalRecords: 5 };
    if (url.includes('pageSize=10')) return { records: [{ title: 'Série factice', status: 'downloading' }] };
    if (url.includes('/queue')) return url.includes('status') ? { totalCount: 2 } : { totalRecords: 3 };
    if (url.includes('/series')) return [{}, {}];
    if (url.includes('/movie')) return [
      { hasFile: true, monitored: true, isAvailable: false },
      { hasFile: false, monitored: true, isAvailable: true },
      { hasFile: false, monitored: true, isAvailable: false },
      { hasFile: false, monitored: false, isAvailable: true },
    ];
    throw new Error('chemin inattendu');
  };
  const moteur = creerMoteur({ definitions, lireJson });
  assert.deepEqual(await moteur.lire('sonarr', { adresse: 'http://127.0.0.1:8989', acces: { cle: 'masqué' } }), {
    valeurs: [['Recherché', 5], ['En attente', 3], ['Séries', 2]],
    liste: { champs: [{ libelle: 'Élément', format: 'texte' }, { libelle: 'État', format: 'etat' }], elements: [['Série factice', 'downloading']] }, demo: false,
  });
  assert.deepEqual(await moteur.lire('radarr', { adresse: 'http://127.0.0.1:7878', acces: { cle: 'masqué' } }), {
    valeurs: [['Recherché', 1], ['Manquant', 2], ['En attente', 2], ['Films', 1]], demo: false,
  });
  assert.equal(appels.length, 6);
});

test('les valeurs textuelles qui contiennent un secret ne sortent jamais du moteur', async () => {
  const def = { ...definition(), champs: [{ libelle: 'Statut', requete: 'stats', chemin: 'message', format: 'texte' }] };
  const moteur = creerMoteur({ definitions: [def], lireJson: async () => ({ message: 'réponse secret-factice divulgué' }) });
  await assert.rejects(moteur.lire('demo', { adresse: 'http://127.0.0.1:1234', acces: { cle: 'secret-factice' } }),
    (erreur) => erreur.statut === 503 && !erreur.message.includes('secret-factice'));
});

test('projette une liste bornée aux champs déclarés, avec unités et sans secrets', async () => {
  const def = { ...definition(), tailles: ['grand'], liste: { requete: 'stats', chemin: 'items', limite: 2, champs: [
    { libelle: 'Nom', chemin: 'name', format: 'texte' },
    { libelle: 'Occupation', chemin: 'charge', format: 'pourcentage' },
  ] } };
  const moteur = creerMoteur({ definitions: [def], lireJson: async () => ({ total: 3, items: [
    { name: 'Entrée A', charge: 32.5, cle: 'factice' }, { name: 'Entrée B', charge: 50 }, { name: 'Entrée C', charge: 90 },
  ] }) });
  assert.deepEqual(await moteur.lire('demo', { adresse: 'http://127.0.0.1:1234', acces: { cle: 'secret-factice' } }), {
    valeurs: [['Films', 3], ['Actifs', 3]],
    liste: { champs: [{ libelle: 'Nom', format: 'texte' }, { libelle: 'Occupation', format: 'pourcentage', unite: '%' }], elements: [['Entrée A', 32.5], ['Entrée B', 50]] },
    demo: false,
  });
});

test('n’autorise le POST que pour la connexion de session déclarée et garde le cookie interne', async (t) => {
  const def = {
    ...definition('session-demo'),
    acces: [
      { id: 'utilisateur', libelle: 'Utilisateur', secret: false, aide: 'Compte de lecture.' },
      { id: 'motdepasse', libelle: 'Mot de passe', secret: true, aide: 'Mot de passe de lecture.' },
    ],
    connexion: { type: 'session-identifiants', champUtilisateur: 'utilisateur', champMotDePasse: 'motdepasse',
      nomChampUtilisateur: 'username', nomChampMotDePasse: 'password', cheminConnexion: '/auth/login', cookie: 'SID' },
  };
  const appels = [];
  const serveur = createServer((req, res) => {
    appels.push({ methode: req.method, chemin: req.url, cookie: req.headers.cookie });
    if (req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'SID=valeur-session-factice; HttpOnly; Path=/' }); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"total":8,"items":[]}');
  });
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => serveur.close(resolve)));
  const moteur = creerMoteur({ definitions: [def], resoudre: async () => [{ address: '127.0.0.1', family: 4 }] });
  await moteur.lire('session-demo', { adresse: `http://127.0.0.1:${serveur.address().port}`,
    acces: { utilisateur: 'lecteur', motdepasse: 'secret-factice' } });
  assert.deepEqual(appels, [
    { methode: 'POST', chemin: '/auth/login', cookie: undefined },
    { methode: 'GET', chemin: '/api/stats', cookie: 'SID=valeur-session-factice' },
  ]);
});

test('borne les segments configurés sans changer la destination ni exposer les autres champs', async () => {
  const def = { ...definition(), acces: [...definition().acces,
    { id: 'page', libelle: 'Page', secret: false, aide: 'Identifiant de page.' }],
    requetes: [{ id: 'stats', chemin: '/api/stats/{page}' }] };
  const appels = [];
  const moteur = creerMoteur({ definitions: [def], lireJson: async (url, options) => {
    appels.push(url);
    assert.deepEqual(options.originesAutorisees, ['http://127.0.0.1:1234']);
    return { total: 8, items: [], champPrive: 'secret-factice' };
  } });
  const lire = (page) => moteur.lire('demo', { adresse: 'http://127.0.0.1:1234',
    acces: { page, cle: 'secret-factice' } });
  assert.deepEqual(await lire('page-fictive'), { valeurs: [['Films', 8], ['Actifs', 0]], demo: false });
  await assert.rejects(lire('../autre'), { statut: 503 });
  assert.deepEqual(appels, ['http://127.0.0.1:1234/api/stats/page-fictive']);
});

test('refuse les en-têtes qui permettraient de changer la destination ou de transférer un cookie', async () => {
  await assert.rejects(requeteJson('http://127.0.0.1/', { originesAutorisees: ['http://127.0.0.1'], headers: { Host: '169.254.169.254' } }), /en-têtes/i);
  await assert.rejects(requeteJson('http://127.0.0.1/', { originesAutorisees: ['http://127.0.0.1'], headers: { Cookie: 'SID=secret' } }), /en-têtes/i);
  await assert.rejects(requeteJson('http://127.0.0.1/', { originesAutorisees: ['http://127.0.0.1'], headers: { 'X-Forwarded-SID': 'sid-factice' } }), /en-têtes/i);
  await assert.rejects(requeteJson('http://127.0.0.1/?auth=secret', { originesAutorisees: ['http://127.0.0.1'] }), /adresse/i);
});

test('le catalogue ignore les anciennes fiches des services retirés et refuse leur réimport', async (t) => {
  const dossier = await racine();
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const catalogue = creerMoteur({ dossierDefinitions: dossier }).catalogue;
  for (const id of ['homebridge', 'navidrome', 'readarr', 'speedtest', 'transmission', 'beszelagent', 'scrutiny',
    'lidarr', 'immich', 'jellyfin', 'komga', 'grafana', 'freshrss']) {
    const fiche = definition(id);
    await writeFile(join(dossier, `${id}.json`), JSON.stringify(fiche));
    assert.equal(await catalogue.lire(id), null);
    assert.throws(() => validerDefinition(fiche), /service retiré/i);
  }
  assert.equal((await catalogue.lister()).length, 6);
});

test('la vague P0 et P1 projette les réponses prévues sans publier les accès', async (t) => {
  const { definitions } = await import('../server/catalogue/definitions.js');
  const { creerLecteurService } = await import('../server/prive/sources/services.js');
  const fixtures = {
    'healthchecks': [[{"checks": [{"status": "up"}, {"status": "down"}, {"status": "paused"}]}], [3, 1, 1]],
    'prowlarr': [[{"indexers": [{"numberOfGrabs": 2, "numberOfQueries": 12, "numberOfFailedGrabs": 1, "numberOfFailedQueries": 3}, {"numberOfGrabs": 5, "numberOfQueries": 0, "numberOfFailedGrabs": 0, "numberOfFailedQueries": 0}]}], [7, 12, 1, 3]],
    'seerr': [[{"pending": 2, "approved": 5, "available": 8}], [2, 5, 8]],
    'posterizarr': [[{"stats": {"posters": 4, "seasons": 2}}], [4, 2]],
  };
  const dossier = await racine();
  t.after(() => rm(dossier, { recursive: true, force: true }));
  for (const [id, [reponses, attendues]] of Object.entries(fixtures)) {
    const definition = validerDefinition(definitions.find((d) => d.id === id));
    const moteur = creerMoteur({ dossierDefinitions: dossier, lireJson: async (url) => {
      const u = new URL(url);
      const i = definition.requetes.findIndex(({ chemin }) => u.pathname + u.search === chemin);
      assert.notEqual(i, -1, id);
      return reponses[i];
    } });
    const options = { adresse: 'http://127.0.0.1:1234', acces: { cle: 'cle-fictive', utilisateur: 'compte-fictif', 'mot-de-passe': 'mot-de-passe-fictif' } };
    const r = await moteur.lire(id, options).catch((erreur) => { throw new Error(id, { cause: erreur }); });
    assert.deepEqual(r.valeurs.map(([, valeur]) => valeur), attendues, id);
    if (['prowlarr', 'seerr', 'posterizarr'].includes(id)) {
      const prefixe = id.toUpperCase();
      const historique = creerLecteurService(id, {
        [prefixe + '_URL']: options.adresse,
        [prefixe + '_API_KEY']: 'cle-fictive',
      }, async () => Response.json(reponses[0]));
      assert.deepEqual(r.valeurs, await historique(), id + ' correspond au lecteur historique');
    }
    assert.doesNotMatch(JSON.stringify(r), /cle-fictive|mot-de-passe-fictif|jeton-factice/);
  }
});
