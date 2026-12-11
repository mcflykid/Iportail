import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { creerRouteur } from '../routeur.mjs';
import { ECRITURES, LECTURES, PRE } from '../contrat-routes.mjs';

function reponse() {
  return {
    entetes: {},
    setHeader(nom, valeur) { this.entetes[nom] = valeur; },
    writeHead(statut, entetes = {}) { this.statut = statut; Object.assign(this.entetes, entetes); },
    end(corps) { this.corps = corps; },
  };
}

function routeur(appeler, commandesActives = true) {
  return creerRouteur({ operations: { ecritures: 0 }, actions: {}, env: {}, dossierDonnees: '', versionPortail: '',
    commandesActives, servirCompte() {}, dateCertificats: async () => null, connecter: async () => 'socket',
    demanderInstallation() {}, qualifierEtat: value => value, appeler, relayerFichier() {}, nomEnvoi() {},
    relayerEnvoi() {}, transfertIndisponible() {} });
}

test('la recherche Cloud est validée et transmise au lecteur', async () => {
  let appel;
  const servir = routeur(async (...args) => { appel = args; return { statut: 200, donnees: { etat: 'disponible', fichiers: [] } }; });
  const req = { method: 'GET', headers: {} }, res = reponse();
  await servir(req, res, new URL('http://local/admin/api/prive/atelier3d/fichiers-cloud?page=2&dossier=racine&q=cube&tri=taille'));
  assert.equal(res.statut, 200);
  assert.equal(appel[1], '/fichiers-cloud?page=2&dossier=racine&q=cube&tri=taille');
});

test('GET sert le cache et POST déclenche une actualisation protégée', async () => {
  const url = new URL('http://local/admin/api/prive/atelier3d/fichiers-imprimante?source=interne&dossier=racine&q=cube&tri=nom');
  const get = reponse();
  let methodeLecteur;
  const servirAvecMethode = routeur(async (_socket, _path, _corps) => {
    methodeLecteur = _corps === undefined ? 'GET' : 'POST';
    return { statut: 200, donnees: { etat: 'disponible', entrees: [] } };
  });
  await servirAvecMethode({ method: 'GET', headers: {} }, get, url);
  assert.equal(get.statut, 200);
  assert.equal(methodeLecteur, 'GET');
  const post = reponse();
  const req = Object.assign(Readable.from([Buffer.from('{}')]), { method: 'POST', headers: {
    'content-length': '2', 'content-type': 'application/json' } });
  await servirAvecMethode(req, post, url);
  assert.equal(post.statut, 200);
  assert.equal(methodeLecteur, 'POST');
});

test('le Cloud sert son PNG et le stockage de l’imprimante garde son aperçu JSON', async () => {
  const ref = 'a'.repeat(32);
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
  for (const [action, donnees] of [
    ['fichiers-cloud/apercu?ref=' + ref, { png: image }],
    ['fichiers-imprimante/apercu?source=usb&ref=' + ref, { format: 'png', image }],
  ]) {
    const servir = routeur(async (_socket, chemin, corps, limite) => {
      assert.equal(chemin, '/' + action);
      assert.equal(corps, undefined);
      assert.equal(limite, 720 * 1024);
      return { statut: 200, donnees };
    });
    const res = reponse();
    await servir({ method: 'GET', headers: {} }, res, new URL(PRE + action, 'http://local'));
    assert.equal(res.statut, 200);
    assert.equal(res.entetes['Cache-Control'], 'private, no-store');
    if (donnees.png) {
      assert.equal(res.entetes['Content-Type'], 'image/png');
      assert.equal(res.entetes['X-Content-Type-Options'], 'nosniff');
      assert.deepEqual(res.corps, Buffer.from(image, 'base64'));
    } else {
      assert.equal(res.entetes['Content-Type'], 'application/json; charset=utf-8');
      assert.deepEqual(JSON.parse(res.corps), donnees);
    }
  }
});

test('sans activation du matériel, GET reste en cache et POST est refusé', async () => {
  const servir = routeur(async () => ({ statut: 200, donnees: { etat: 'disponible', entrees: [] } }), false);
  const url = new URL('http://local/admin/api/prive/atelier3d/fichiers-imprimante?source=usb&dossier=racine&q=&tri=nom');
  const get = reponse();
  await servir({ method: 'GET', headers: {} }, get, url);
  assert.equal(get.statut, 200);
  const texte = '{}';
  const req = Object.assign(Readable.from([Buffer.from(texte)]), { method: 'POST', headers: {
    'content-length': '2', 'content-type': 'application/json' } });
  const post = reponse();
  await servir(req, post, url);
  assert.equal(post.statut, 403);
});

test('la recherche Cloud refuse les clés inconnues avant le lecteur', async () => {
  const servir = routeur(async () => assert.fail('Le lecteur ne doit pas être appelé'));
  const res = reponse();
  await servir({ method: 'GET', headers: {} }, res,
    new URL('http://local/admin/api/prive/atelier3d/fichiers-cloud?page=2&dossier=racine&q=cube&tri=nom&extra=1'));
  assert.equal(res.statut, 400);
});

test('les bornes de date valides sont transmises à l’historique et les jours impossibles sont refusés', async () => {
  let chemin;
  const servir = routeur(async (_socket, valeur) => { chemin = valeur; return { statut: 200, donnees: { etat: 'disponible' } }; });
  const res = reponse();
  await servir({ method: 'GET', headers: {} }, res, new URL(
    'http://local/admin/api/prive/atelier3d/historique?page=1&imprimante=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&du=2026-02-01&au=2026-02-28'));
  assert.equal(res.statut, 200);
  assert.match(chemin, /du=2026-02-01&au=2026-02-28/);
  const invalide = reponse();
  await servir({ method: 'GET', headers: {} }, invalide, new URL(
    'http://local/admin/api/prive/atelier3d/historique?page=1&imprimante=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&du=2026-02-30&au=2026-03-01'));
  assert.equal(invalide.statut, 400);
});

test('une note d’historique requiert une référence et une note entière de 1 à 5', async () => {
  assert.equal(LECTURES.has(PRE + 'historique/note'), false);
  assert.equal(ECRITURES.has(PRE + 'historique/note'), true);
  let appel;
  const servir = routeur(async (_socket, chemin, corps) => {
    appel = { chemin, corps };
    return { statut: 200, donnees: { etat: 'disponible', note: corps.note } };
  });
  const poster = async corps => {
    const texte = JSON.stringify(corps);
    const req = Object.assign(Readable.from([Buffer.from(texte)]), { method: 'POST', headers: {
      'content-length': String(Buffer.byteLength(texte)), 'content-type': 'application/json' } });
    const res = reponse();
    await servir(req, res, new URL('http://local/admin/api/prive/atelier3d/historique/note'));
    return res;
  };
  assert.equal((await poster({ reference: 'a'.repeat(32), note: 6 })).statut, 400);
  const res = await poster({ reference: 'a'.repeat(32), note: 5 });
  assert.equal(res.statut, 200);
  assert.equal(appel.chemin, '/historique/note');
  assert.deepEqual(appel.corps, { reference: 'a'.repeat(32), note: 5 });
});

test('l’export CSV relit les agrégats de la période demandée et sert un fichier', async () => {
  let chemin;
  const servir = routeur(async (_socket, valeur) => {
    chemin = valeur;
    return { statut: 200, donnees: { etat: 'disponible', historique_complet: false, jours: [
      { jour: '2026-12-11', impressions: 0, minutes: null, durees_connues: 0 },
    ] } };
  });
  const res = reponse();
  await servir({ method: 'GET', headers: {} }, res, new URL(
    'http://local/admin/api/prive/atelier3d/tendances/export.csv?jours=7&imprimante=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
  assert.equal(chemin, '/tendances?jours=7&imprimante=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.match(res.entetes['Content-Type'], /^text\/csv/);
  assert.match(res.corps.toString(), /Historique partiel/);
  assert.match(res.corps.toString(), /"2026-12-11","0","","0"/);
});
