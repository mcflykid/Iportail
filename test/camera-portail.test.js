import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { creerGo2rtcPortail, creerProcessusGo2rtc } from '../server/prive/sources/go2rtc-embarque.js';

const CAMERA = '/admin/api/prive/camera';
const RTSP = 'rtsp://identifiant-fictif:mot-fictif@camera.invalid/flux';

async function requete(serveur, chemin, { cookie, csrf, corps, origin, prefixe = CAMERA } = {}) {
  const req = Readable.from(corps === undefined ? [] : [Buffer.from(JSON.stringify(corps))]);
  Object.assign(req, { url: prefixe + chemin, method: corps === undefined ? 'GET' : 'POST',
    headers: { host: 'localhost', cookie, origin, 'x-csrf': csrf, 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' } });
  const morceaux = [];
  const res = new Writable({ write(bloc, _, fin) { morceaux.push(bloc); fin(); } });
  const enTetes = {};
  res.setHeader = (nom, valeur) => { enTetes[nom] = valeur; };
  res.writeHead = (statut, entetes) => Object.assign(res, { statut, entetes: { ...enTetes, ...entetes }, headersSent: true });
  const fin = once(res, 'finish');
  await serveur.listeners('request')[0](req, res);
  await fin;
  return { statut: res.statut, entetes: res.entetes, texte: Buffer.concat(morceaux).toString() };
}

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-camera-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

function session(app) {
  const { jeton } = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + jeton;
  return { cookie, jeton, csrf: app.auth.session({ headers: { cookie } }).csrf };
}

function fauxGo2rtc(evenements) {
  return ({ env, coffre, cameras }) => {
    const flux = cameras.filter((nom) => (coffre.lire('CAMERA_' + nom.toUpperCase() + '_RTSP') ?? env['CAMERA_' + nom.toUpperCase() + '_RTSP']));
    if (!flux.length) return null;
    return {
      cameras: flux, origine: 'http://127.0.0.1:1986',
      async demarrer() { evenements.push('démarré'); },
      async arreter() { await new Promise(setImmediate); evenements.push('arrêté'); },
      async demander(chemin) {
        const url = new URL(chemin, this.origine);
        if (url.pathname === '/api/stream.mp4' && url.searchParams.get('src') === 'entree')
          return new Response('inattendu', { headers: { 'content-type': 'text/html' } });
        const medias = {
          '/api/frame.jpeg': ['image/jpeg', 'image embarquée'],
          '/api/stream.mp4': ['video/mp4', 'mp4 simulé'],
          '/api/stream.m3u8': ['application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000,CODECS="avc1.64001F,mp4a.40.2"\nhls/playlist.m3u8?id=amont123'],
          '/api/hls/playlist.m3u8': ['application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:1\n#EXT-X-MAP:URI="init.mp4?id=amont123"\n#EXTINF:0.500,\nsegment.m4s?id=amont123&n=1'],
          '/api/hls/init.mp4': ['video/mp4', 'init'],
          '/api/hls/segment.m4s': ['video/iso.segment', 'segment'],
        };
        if (url.pathname.startsWith('/api/hls/')) assert.equal(url.searchParams.get('id'), 'amont123');
        const [type, octets] = medias[url.pathname];
        return new Response(octets, { headers: { 'content-type': type } });
      },
    };
  };
}

test('caméra embarquée : session, JPEG prioritaire, HLS et MP4 privés, remplacement et arrêt attendus', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const evenements = [], messages = [];
  const env = { ROLE: 'unique', GO2RTC_EMBARQUE: '1', CAMERA_CHAMBRE_RTSP: RTSP,
    CAMERA_ENTREE_RTSP: RTSP, CAMERA_ENTREE_URL: 'https://jpeg.invalid/apercu' };
  const app = creerApplication({ dossierDonnees, env, creerGo2rtc: fauxGo2rtc(evenements),
    sources: {}, journal: (m) => messages.push(m), appelerHttp: async (url) => {
      assert.equal(url.hostname, 'jpeg.invalid');
      return new Response('JPEG configuré', { headers: { 'content-type': 'image/jpeg' } });
    } });
  t.after(() => app.arreterCamera?.());
  app.admin.emit('listening');
  const alice = session(app), bob = session(app);
  const lire = (chemin, connexion = alice) => requete(app.admin, chemin, connexion);
  for (const chemin of ['', '/liste', '/flux', '/chambre/flux', '/hls/stream.m3u8', '/chambre/hls/stream.m3u8', '/chambre/hls/hls/segment.m4s?id=amont123']) {
    assert.equal((await lire(chemin, {})).statut, 401, chemin);
  }
  assert.deepEqual(evenements, ['démarré']);
  assert.deepEqual(JSON.parse((await lire('/liste')).texte), { cameras: ['chambre', 'entree'] });
  const apercu = await lire('');
  assert.equal(apercu.texte, 'image embarquée');
  assert.match(String(apercu.entetes['X-Releve-Age']), /^\d+(?:\.\d+)?$/, 'le JPEG donne l’âge réel de l’image');
  assert.equal((await lire('/entree')).texte, 'JPEG configuré');
  const mp4 = await lire('/chambre/flux');
  assert.equal(mp4.texte, 'mp4 simulé');
  assert.equal(mp4.entetes['Cache-Control'], 'no-store, private, no-transform');
  assert.equal(mp4.entetes['X-Accel-Buffering'], 'no');
  assert.equal(mp4.entetes['Content-Length'], undefined);
  assert.equal(mp4.entetes['Content-Encoding'], undefined);
  assert.equal((await lire('/entree/flux')).statut, 503);
  const manifeste = await lire('/hls/stream.m3u8');
  assert.equal(manifeste.statut, 200);
  assert.doesNotMatch(manifeste.texte, /amont123|127\.0\.0\.1/);
  const id = new URLSearchParams(manifeste.texte.trimEnd().split('?')[1]).get('id');
  assert.ok(id && id !== alice.jeton);
  const chemin = '/hls/hls/';
  assert.equal((await lire(chemin + 'playlist.m3u8?id=' + id, bob)).statut, 404);
  const media = await lire(chemin + 'playlist.m3u8?id=' + id);
  assert.equal(media.statut, 200);
  assert.ok(media.texte.includes('init.mp4?id=' + id + '"'));
  assert.equal((await lire(chemin + 'init.mp4?id=' + id)).texte, 'init');
  assert.equal((await lire(chemin + 'segment.m4s?id=' + id + '&n=1')).texte, 'segment');
  const manifesteNomme = await lire('/chambre/hls/stream.m3u8', bob);
  assert.equal(manifesteNomme.statut, 200);
  assert.ok(!manifesteNomme.texte.includes(id));

  const nouvelle = RTSP + '2';
  const sauver = (rtsp, connexion = alice) => requete(app.admin, '/chambre/rtsp', { ...connexion, corps: { rtsp } });
  assert.equal((await sauver(nouvelle, {})).statut, 401);
  assert.equal((await sauver(nouvelle, { cookie: alice.cookie })).statut, 403);
  assert.equal((await sauver('https://camera.invalid')).statut, 400);
  const resultat = await sauver(nouvelle);
  assert.equal(resultat.statut, 200);
  assert.deepEqual(evenements, ['démarré', 'arrêté', 'démarré']);
  assert.equal((await sauver(nouvelle)).statut, 200);
  assert.equal((await lire(chemin + 'segment.m4s?id=' + id + '&n=1')).statut, 404);
  const coffre = await readFile(join(dossierDonnees, 'coffre.json'), 'utf8');
  assert.doesNotMatch([coffre, resultat.texte, manifeste.texte, media.texte, ...messages].join(' '),
    /rtsp:\/\/|camera\.invalid|mot-fictif|identifiant-fictif|amont123/);
  app.auth.fermer(alice.jeton);
  assert.equal((await lire('/flux')).statut, 401);
  await app.arreterCamera();
  assert.deepEqual(evenements, ['démarré', 'arrêté', 'démarré', 'arrêté']);
  const relu = [];
  const reprise = creerApplication({ dossierDonnees, env, sources: {}, journal() {},
    creerGo2rtc(options) {
      if (options.coffre.lire('CAMERA_CHAMBRE_RTSP') !== nouvelle) assert.fail('le coffre ne contient pas le flux attendu');
      return fauxGo2rtc(relu)(options);
    } });
  t.after(() => reprise.arreterCamera());
  reprise.admin.emit('listening');
  await new Promise(setImmediate);
  assert.equal((await requete(reprise.admin, '', session(reprise))).statut, 200);
  assert.deepEqual(relu, ['démarré']);
});

test('la route admin peut modifier sur la même origine et supprimer le flux d’une caméra restaurée', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const env = { ROLE: 'unique', GO2RTC_EMBARQUE: '1' };
  const variable = 'CAMERA_GARAGE_RTSP';
  const chargerCoffre = () => creerCoffre({ dossier: dossierDonnees, env });
  chargerCoffre().importerLot([[variable, RTSP]], [{ variable, origine: 'rtsp://camera.invalid' }]);
  const app = creerApplication({ dossierDonnees, env, sources: {}, journal() {}, creerGo2rtc: fauxGo2rtc([]) });
  t.after(() => app.arreterCamera());
  app.admin.emit('listening');
  await new Promise(setImmediate);
  const connexion = session(app);
  const lireListe = async () => JSON.parse((await requete(app.admin, '/liste', connexion)).texte).cameras;
  const modifier = (rtsp) => requete(app.admin, '/garage/rtsp', { ...connexion, corps: { rtsp } });

  assert.ok((await lireListe()).includes('garage'));
  assert.equal((await modifier('rtsp://autre-camera.invalid/flux')).statut, 400);
  assert.equal(chargerCoffre().lire(variable), RTSP);
  const nouveauFlux = RTSP + '-bis';
  assert.equal((await modifier(nouveauFlux)).statut, 200);
  assert.equal(chargerCoffre().lire(variable), nouveauFlux);
  assert.equal((await modifier('')).statut, 200);
  assert.equal(chargerCoffre().lire(variable), undefined);
  assert.ok(!(await lireListe()).includes('garage'));

  await app.arreterCamera();
  const reprise = creerApplication({ dossierDonnees, env, sources: {}, journal() {}, creerGo2rtc: fauxGo2rtc([]) });
  t.after(() => reprise.arreterCamera());
  reprise.admin.emit('listening');
  await new Promise(setImmediate);
  const listeApresReprise = await requete(reprise.admin, '/liste', session(reprise));
  assert.equal(listeApresReprise.statut, 200);
  assert.ok(!JSON.parse(listeApresReprise.texte).cameras.includes('garage'));
});

test('la restauration d’un coffre met immédiatement en service les caméras importées', async t => {
  const dossier = await dossierTemporaire(t);
  const phrase = 'Phrase fictive pour déplacer les caméras';
  const motDePasse = 'Mot de passe fictif administratif';
  const source = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  source.ecrireLot([['CAMERA_CHAMBRE_RTSP', RTSP], ['CAMERA_GARAGE_RTSP', RTSP + '-garage']]);
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);

  const evenements = [];
  let code;
  const app = creerApplication({ dossierDonnees: join(dossier, 'cible'), sources: {},
    env: { ROLE: 'unique', EXIGER_2FA: '0', GO2RTC_EMBARQUE: '1' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
    creerGo2rtc(options) {
      const admissibles = creerGo2rtcPortail(options)?.cameras ?? [];
      return fauxGo2rtc(evenements)({ ...options, cameras: admissibles });
    },
  });
  t.after(() => app.arreterCamera());
  assert.ok((await app.auth.installer(code, motDePasse, 'admin-fictif')).ok);
  app.admin.emit('listening');
  const connexion = session(app);
  assert.equal((await requete(app.admin, '/chambre', connexion)).statut, 404);
  assert.deepEqual(evenements, []);

  const coffre = (chemin, corps) => requete(app.admin, chemin, { ...connexion, corps,
    origin: 'http://localhost', prefixe: '/admin/api/prive/coffre/' });
  const apercu = await coffre('apercu', { archive, phrase, motDePasse });
  assert.equal(apercu.statut, 200);
  const { empreinte, originesAApprouver } = JSON.parse(apercu.texte);
  assert.equal(originesAApprouver.length, 2);
  assert.equal((await coffre('importer', { archive, phrase, motDePasse, empreinte, originesApprouvees: true })).statut, 200);

  const chambre = await requete(app.admin, '/chambre', connexion);
  assert.equal(chambre.statut, 200);
  assert.equal(chambre.entetes['Content-Type'], 'image/jpeg');
  assert.equal(chambre.texte, 'image embarquée');
  assert.equal((await requete(app.admin, '/chambre')).statut, 401);
  assert.deepEqual(JSON.parse((await requete(app.admin, '/liste', connexion)).texte), { cameras: ['chambre', 'garage'] });
  assert.equal((await requete(app.admin, '/garage', connexion)).texte, 'image embarquée');

  const secondApercu = await coffre('apercu', { archive, phrase, motDePasse });
  assert.equal(secondApercu.statut, 200);
  const identique = JSON.parse(secondApercu.texte);
  assert.equal((await coffre('importer', { archive, phrase, motDePasse, empreinte: identique.empreinte })).statut, 200);
  assert.deepEqual(evenements, ['démarré']);
});

test('sans flux embarqué, aucun repli externe, et le rôle public ignore la configuration', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const evenements = [];
  const env = { GO2RTC_EMBARQUE: '1', AUTH_DESACTIVEE: '1', GO2RTC_URL: 'http://relais.invalid:1984' };
  const app = creerApplication({ dossierDonnees, env, role: 'prive', sources: {}, journal() {}, creerGo2rtc: fauxGo2rtc(evenements) });
  t.after(() => app.arreterCamera?.());
  app.admin.emit('listening');
  const connexion = session(app);
  assert.equal((await requete(app.admin, '/liste')).statut, 401);
  assert.equal((await requete(app.admin, '/flux', connexion)).statut, 503);
  assert.equal((await requete(app.admin, '/hls/stream.m3u8', connexion)).statut, 503);
  assert.equal((await requete(app.admin, '', connexion)).statut, 404);
  assert.deepEqual(evenements, []);
  const publicSeul = creerApplication({ dossierDonnees, role: 'public', sources: {},
    env: { ...env, AUTH_DESACTIVEE: '0', CAMERA_CHAMBRE_RTSP: RTSP }, creerGo2rtc() { assert.fail('processus en rôle public'); } });
  assert.equal(publicSeul.admin, null);
  assert.equal((await requete(publicSeul.publique, '/chambre/flux', connexion)).statut, 404);
  assert.equal((await requete(publicSeul.publique, '/hls/stream.m3u8', connexion)).statut, 404);
  const essai = creerApplication({ dossierDonnees: join(dossierDonnees, 'essai'), role: 'tout', sources: {},
    env: { GO2RTC_EMBARQUE: '1', CAMERA_CHAMBRE_RTSP: RTSP }, journal() {},
    creerGo2rtc: fauxGo2rtc(evenements) });
  t.after(() => essai.arreterCamera());
  essai.admin.emit('listening');
  await new Promise(setImmediate);
  assert.equal((await requete(essai.admin, '/chambre', session(essai))).statut, 200);
  assert.deepEqual(evenements, ['démarré']);
});

test('la fermeture administrative attend la sortie du sous-processus et le nettoyage de sa configuration', { timeout: 5000 }, async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  let enfant, repertoire, confirmerEnfant;
  const demarre = new Promise((resolve) => { confirmerEnfant = resolve; });
  let appels = 0;
  const app = creerApplication({ dossierDonnees, role: 'prive', sources: {}, journal() {},
    env: { GO2RTC_EMBARQUE: '1', CAMERA_CHAMBRE_RTSP: RTSP },
    creerGo2rtc({ env, cameras }) {
      const processus = creerProcessusGo2rtc({
        binaire: process.execPath, sources: { chambre: env.CAMERA_CHAMBRE_RTSP }, verifier: true,
        lancer(binaire, _, options) {
          repertoire = options.cwd;
          enfant = spawn(binaire, ['-e', 'setInterval(() => {}, 1000)'], options);
          return enfant;
        },
        async appeler(url, { headers, redirect }) {
          assert.equal(url.pathname, '/api');
          assert.equal(redirect, 'error');
          assert.ok(headers.Authorization.startsWith('Basic '));
          appels++;
          confirmerEnfant();
          return new Response(null, { status: 200 });
        },
      });
      return Object.assign(processus, { cameras });
    },
  });
  t.after(() => app.arreterCamera());
  app.admin.emit('listening');
  await demarre;
  const config = JSON.parse(await readFile(join(repertoire, 'go2rtc.yaml'), 'utf8'));
  assert.ok(config.streams.chambre === RTSP);
  assert.equal((await stat(repertoire)).mode & 0o777, 0o700);
  assert.equal((await stat(join(repertoire, 'go2rtc.yaml'))).mode & 0o777, 0o600);
  assert.ok(enfant.pid);
  assert.equal(enfant.signalCode, null);
  app.admin.emit('close');
  await app.arreterCamera();
  assert.equal(enfant.signalCode, 'SIGTERM');
  assert.equal(appels, 1);
  await assert.rejects(readFile(join(repertoire, 'go2rtc.yaml')), { code: 'ENOENT' });
});

test('sans variable le portail démarre comme avant et la valeur 0 rétablit le relais externe privé', async (t) => {
  const dossier = await dossierTemporaire(t);
  const appels = [];
  const options = {
    role: 'prive', sources: {}, journal() {},
    creerGo2rtc() { assert.fail('aucun processus embarqué attendu'); },
    async appelerHttp(url, { redirect, signal }) {
      assert.equal(url.origin, 'http://relais.invalid:1984');
      assert.equal(url.searchParams.get('src'), 'chambre');
      assert.equal(redirect, 'error');
      assert.ok(signal instanceof AbortSignal);
      appels.push(url.pathname);
      if (url.pathname.endsWith('.m3u8')) {
        return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000\nhls/playlist.m3u8?id=amont123',
          { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
      }
      return new Response('direct externe', { headers: { 'content-type': 'video/mp4' } });
    },
  };
  const verifier = (mode, env) => {
    const app = creerApplication({ ...options, dossierDonnees: join(dossier, mode), env });
    t.after(() => app.arreterCamera());
    app.admin.emit('listening');
    return app;
  };
  const defaut = verifier('defaut', { GO2RTC_URL: 'http://relais.invalid:1984' });
  assert.equal((await requete(defaut.admin, '/flux', session(defaut))).statut, 503);
  assert.equal((await requete(defaut.admin, '', session(defaut))).statut, 404);
  assert.deepEqual(appels, []);
  const externe = verifier('externe', { GO2RTC_EMBARQUE: '0', GO2RTC_URL: 'http://relais.invalid:1984' });
  assert.equal((await requete(externe.admin, '/flux')).statut, 401);
  const connexion = session(externe);
  assert.equal((await requete(externe.admin, '/flux', connexion)).texte, 'direct externe');
  const hls = await requete(externe.admin, '/hls/stream.m3u8', connexion);
  assert.equal(hls.statut, 200);
  assert.doesNotMatch(hls.texte, /amont123|relais\.invalid/);
  assert.deepEqual(appels, ['/api/stream.mp4', '/api/stream.m3u8']);
});

test('le relais envoie les octets avant la fin du flux et revalide la session', async () => {
  const { creerRelaisCamera } = await import('../server/prive/sources/camera.js');
  const flux = Promise.withResolvers();
  let signal, active = true;
  const relais = creerRelaisCamera({}, ['chambre'], 5000, {
    async demander(chemin, annulation) {
      assert.equal(chemin, '/api/stream.mp4?src=chambre');
      signal = annulation;
      return new Response(new ReadableStream({ start: flux.resolve }), { headers: { 'Content-Type': 'video/mp4' } });
    },
  });
  const octets = Promise.withResolvers();
  const res = new Writable({ write(bloc, _, fin) { octets.resolve(bloc); fin(); } });
  let enTetesEnvoyes = false;
  res.writeHead = () => { res.headersSent = true; };
  res.flushHeaders = () => { enTetesEnvoyes = true; };
  const terminer = relais('chambre', res, (_, code) => assert.fail(String(code)), () => active);
  const amont = await flux.promise;
  amont.enqueue(Buffer.from('fragment initial'));
  assert.equal((await octets.promise).toString(), 'fragment initial');
  assert.equal(enTetesEnvoyes, true);
  assert.equal(signal.aborted, false);
  const erreur = (_, code) => code;
  assert.equal(await relais('chambre', new Writable(), erreur), 429);
  active = false;
  amont.enqueue(Buffer.from('fragment suivant'));
  await terminer;
  assert.equal(res.destroyed, true);
  assert.equal(signal.aborted, true);
});

test('seuls les documents du lecteur sur l’écoute privée autorisent les adresses vidéo blob', async (t) => {
  const app = creerApplication({ dossierDonnees: await dossierTemporaire(t), role: 'tout', env: { DEV: '1' }, journal() {} });
  const options = { ...session(app), prefixe: '' };
  const csp = (r) => r.entetes['Content-Security-Policy'];
  const lire = (serveur, chemin) => requete(serveur, chemin, options);
  for (const chemin of ['/', '/admin/', '/admin/app/atelier.html']) {
    const page = await lire(app.admin, chemin);
    assert.equal(page.statut, 200);
    assert.match(csp(page), /media-src 'self' blob:/);
    assert.match(csp(page), /connect-src 'self';/);
  }
  assert.doesNotMatch(csp(await lire(app.publique, '/')), /media-src[^;]*blob:/);
  assert.doesNotMatch(csp(await lire(app.admin, '/app/widgets.js')), /media-src[^;]*blob:/);
  const prive = await requete(app.admin, '/flux');
  assert.equal(prive.statut, 401);
  assert.doesNotMatch(csp(prive), /media-src[^;]*blob:/);
});
