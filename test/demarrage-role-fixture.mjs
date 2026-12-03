import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import fichiers, { mkdtemp, rm } from 'node:fs/promises';
import { Server } from 'node:http';
import https from 'node:https';
import { Session } from 'node:inspector/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

function simulerDsm(env, appels, motDePasse) {
  const sid = 'session-fictive-dsm';
  dns.lookup = async hote => {
    assert.equal(hote, new URL(env.SYNOLOGY_URL).hostname);
    return [{ address: '192.168.10.11', family: 4 }];
  };
  // Intercepter le transport natif dans ce processus isolé pour exercer le vrai lecteur DSM.
  https.request = (url, options, rappel) => {
    assert.equal(url.origin, env.SYNOLOGY_URL);
    options.lookup(url.hostname, { all: true }, (e, adresses) => {
      assert.equal(e, null);
      assert.deepEqual(adresses, [{ address: '192.168.10.11', family: 4 }]);
    });
    const requete = new PassThrough();
    requete.end = (corps) => {
      appels.push(url.pathname);
      let data;
      if (url.pathname === '/webapi/auth.cgi') {
        assert.equal(options.method, 'POST');
        const connexion = new URLSearchParams(corps);
        assert.equal(connexion.get('method'), 'login');
        assert.equal(connexion.get('account'), 'compte-fictif-dsm');
        assert.equal(connexion.get('passwd'), motDePasse);
        data = { sid };
      } else {
        assert.equal(url.pathname + url.search, '/webapi/entry.cgi?api=SYNO.Storage.CGI.Storage&version=1&method=load_info');
        assert.equal(options.method, 'GET');
        assert.equal(options.headers.Cookie, 'id=' + sid);
        data = { disks: [
          { id: 'sata1', model: 'Disque fictif', status: 'normal', temp: 36, serial: 'numero-interne' },
          { id: 'sata2', model: 'NAS 192.0.2.7', status: 'warning', temp: 41 },
          { id: 'sata3', model: motDePasse, status: 'normal', temp: 32 },
          { id: 'sata4', model: sid, status: 'normal', temp: 34 },
        ] };
      }
      const reponse = new PassThrough();
      reponse.statusCode = 200;
      reponse.headers = { 'content-type': 'application/json' };
      setImmediate(() => { rappel(reponse); reponse.end(JSON.stringify({ success: true, data })); });
    };
    return requete;
  };
  syncBuiltinESMExports();
}

const racine = new URL('../', import.meta.url).href;
const scripts = new Set();
const inspection = new Session();
inspection.connect();
inspection.on('Debugger.scriptParsed', ({ params: { url } }) => {
  if (!url.startsWith(racine)) return;
  const nom = url.slice(racine.length);
  if (/^(?:server|modules|web)\//.test(nom)) scripts.add(nom);
});
await inspection.post('Debugger.enable');

function lireSur(serveur) {
  const { port } = serveur.address();
  return (chemin, options) => fetch('http://127.0.0.1:' + port + chemin, options);
}

async function recetterPublic(serveur, appels, lecturesSecrets) {
  const auDemarrage = [...scripts].sort();
  const lire = lireSur(serveur);
  const disposition = await lire('/api/disposition');
  assert.equal(disposition.status, 200);
  assert.equal((await disposition.json()).apps.plex.label, 'Plex fictif');
  const lecture = await lire('/api/widget/lecture');
  assert.equal(lecture.status, 200);
  assert.equal((await lecture.json()).demo, true);
  for (const chemin of ['/admin/api/etat', '/admin/api/prive/serveur/synology', '/app/modules/hp/hp.js', '/api/widget/disques/inconnu', '/api/vitrine/000000000000000000000000']) {
    const refus = await lire(chemin);
    assert.equal(refus.status, 404, chemin);
    await refus.body.cancel();
  }
  const cheminBaies = '/api/widget/disques/synology';
  const ecriture = await lire(cheminBaies, { method: 'PUT' });
  assert.equal(ecriture.status, 405);
  assert.equal(ecriture.headers.get('allow'), 'GET, HEAD');
  await ecriture.body.cancel();
  const avantSynology = { scripts: [...scripts].sort(), appels: [...appels], lecturesSecrets: [...lecturesSecrets] };
  const attendu = { demo: false, nom: 'Synology', baies: [
    { numero: 1, etat: 'ok', nom: 'Disque fictif', temperature: 36 },
    { numero: 2, etat: 'attention', nom: null, temperature: 41 },
    { numero: 3, etat: 'ok', nom: null, temperature: 32 },
    { numero: 4, etat: 'ok', nom: null, temperature: 34 },
  ] };
  for (let lecture = 0; lecture < 2; lecture++) {
    const baies = await lire(cheminBaies);
    assert.equal(baies.status, 200);
    assert.equal(baies.headers.get('cache-control'), 'private, max-age=15');
    assert.deepEqual(await baies.json(), attendu);
  }
  assert.deepEqual(appels, ['/webapi/auth.cgi', '/webapi/entry.cgi'], 'le second GET réutilise le relevé');
  assert.deepEqual(lecturesSecrets.toSorted(), ['compte-dsm', 'mot-dsm']);
  console.log('GRAPHE ' + JSON.stringify({ auDemarrage, avantSynology, scripts: [...scripts].sort() }));
}

function instrumenterPublic(env) {
  const appels = [], lecturesSecrets = [];
  const lireFichier = fichiers.readFile;
  fichiers.readFile = (chemin, ...options) => {
    if (chemin === env.SYNOLOGY_USERNAME_FILE) lecturesSecrets.push('compte-dsm');
    if (chemin === env.SYNOLOGY_PASSWORD_FILE) lecturesSecrets.push('mot-dsm');
    return lireFichier(chemin, ...options);
  };
  simulerDsm(env, appels, 'mot-fictif-dsm'); // Synchronise aussi les exports ESM de fs/promises.

  const ecouter = Server.prototype.listen;
  Server.prototype.listen = function (...options) {
    assert.deepEqual(options.slice(0, 2), [0, '127.0.0.1']);
    this.once('listening', () => {
      recetterPublic(this, appels, lecturesSecrets).then(() => {
        inspection.disconnect();
        process.kill(process.pid, 'SIGTERM');
      }).catch((erreur) => {
        console.error(erreur);
        process.exit(1);
      });
    });
    return ecouter.apply(this, options);
  };
}

async function recetterPrive(role) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-demarrage-'));
  const appels = [];
  const donnees = { mesure: 'fictive' };
  const env = { ROLE: role, DEV: '1' };
  const options = {};
  if (role === 'prive') {
    env.AUTH_DESACTIVEE = '1';
    options.sourcesPrivees = {
      async lire(nom) { appels.push(nom); return donnees; },
      demarrerEnedis() { appels.push('démarrage'); },
      arreterEnedis() { appels.push('arrêt'); },
    };
  }
  let serveur, serveurPublic;
  try {
    const { creerApplication } = await import('./serveur-fixture.mjs');
    const application = creerApplication({ dossierDonnees, env, journal() {}, ...options });
    if (role === 'tout') {
      serveurPublic = application.publique;
      serveurPublic.listen(0, '127.0.0.1');
      await once(serveurPublic, 'listening');
      const lirePublic = lireSur(serveurPublic);
      const disposition = await lirePublic('/api/disposition');
      assert.equal(disposition.status, 200);
      await disposition.body.cancel();
      const admin = await lirePublic('/admin/api/etat');
      assert.equal(admin.status, 404);
      await admin.body.cancel();
    } else {
      assert.equal(application.publique, null);
    }
    serveur = application.admin;
    serveur.listen(0, '127.0.0.1');
    await once(serveur, 'listening');
    const auDemarrage = [...scripts].sort();
    const lire = lireSur(serveur);

    if (role === 'prive') {
      const privee = await lire('/admin/api/prive/enedis');
      assert.equal(privee.status, 200);
      assert.deepEqual(await privee.json(), donnees);
    } else {
      const disposition = await lire('/api/disposition');
      assert.equal(disposition.status, 200);
      await disposition.body.cancel();
      const ecriture = await lire('/admin/api/disposition', { method: 'PUT' });
      assert.equal(ecriture.status, 401);
      await ecriture.body.cancel();
    }

    await new Promise((resoudre, rejeter) => serveur.close(err => err ? rejeter(err) : resoudre()));
    if (role === 'prive') assert.deepEqual(appels, ['démarrage', 'enedis', 'arrêt']);
    await application.supervision?.arreter();
    await application.arreterModules();
    console.log('GRAPHE ' + JSON.stringify({ auDemarrage }));
  } finally {
    inspection.disconnect();
    if (serveurPublic?.listening) await new Promise(resoudre => serveurPublic.close(resoudre));
    if (serveur?.listening) await new Promise(resoudre => serveur.close(resoudre));
    await rm(dossierDonnees, { recursive: true, force: true });
  }
}

if (process.env.ROLE === 'public') instrumenterPublic(process.env);
else await recetterPrive(process.env.ROLE);
