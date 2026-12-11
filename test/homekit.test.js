import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter, once } from 'node:events';
import { link, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import {
  chargeAppairage, codeAffiche, configTemporaire, creerPontHomekit, identiteValide, lireAppairages, nouvelleIdentite,
  reglagesReseauHomekit, yamlHomekit, cleCoffreHomekit, diagnosticReseauHomekit,
} from '../server/prive/sources/homekit.js';
import { codeQr } from '../server/prive/sources/qr-code.js';
import { creerApplication } from './serveur-fixture.mjs';

// Données fictives : adresses de documentation et identifiants inventés.
const RTSP = 'rtsp://identifiant-fictif:mot-fictif@192.168.42.20:554/flux';
const RESEAU = { HOMEKIT_ADRESSE: '192.168.42.60' };
const APPAIRAGE_A = 'client_id=11111111-2222-3333-4444-555555555555&client_public=' + 'a'.repeat(64) + '&permissions=1';
const APPAIRAGE_B = 'client_id=AAAAAAAA-2222-3333-4444-555555555555&client_public=' + 'b'.repeat(64) + '&permissions=0';

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-homekit-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

async function volumeHomekitV1(t) {
  const dossierDonnees = await dossierTemporaire(t);
  const generation = '00000000-0000-4000-8000-000000000001';
  const actif = join(dossierDonnees, 'v1', generation);
  await mkdir(actif, { recursive: true, mode: 0o700 });
  await writeFile(join(dossierDonnees, 'stockage.json'), JSON.stringify({ version: 1, generation }));
  const { lancer, dernier } = fauxLanceur();
  const coffre = coffreMemoire({ [cleCoffreHomekit('chambre')]: JSON.stringify(nouvelleIdentite()) });
  return {
    dossierDonnees, actif, dernier,
    ancien: join(dossierDonnees, 'modules', 'maison', 'homekit'),
    range: join(actif, 'reglages', 'modules', 'maison', 'homekit'),
    ouvrir() {
      const pont = creerPontHomekit({ env: { ...RESEAU, CAMERA_CHAMBRE_RTSP: RTSP }, coffre,
        dossierDonnees, cameras: () => ['chambre'], lancer, existe: () => true, diagnostiquer: () => null });
      t.after(() => pont.arreter());
      return pont;
    },
  };
}

async function ecrireEtatHomekit(dossier, appairagesEtat, appairagesYaml = appairagesEtat) {
  const etat = JSON.stringify({ actives: ['chambre'], appairages: { chambre: appairagesEtat } });
  const yaml = yamlHomekit(['chambre'], { chambre: appairagesYaml });
  await mkdir(dossier, { recursive: true, mode: 0o755 });
  await writeFile(join(dossier, 'etat.json'), etat, { mode: 0o644 });
  await writeFile(join(dossier, 'go2rtc.yaml'), yaml, { mode: 0o644 });
  return { 'etat.json': etat, 'go2rtc.yaml': yaml };
}

function coffreMemoire(valeurs = {}) {
  const m = new Map(Object.entries(valeurs));
  return { lire: (cle) => m.get(cle), ecrire: (cle, v) => { if (v) m.set(cle, v); else m.delete(cle); }, noms: () => [...m.keys()], m };
}

// Faux go2rtc : enregistre le lancement, lit ses fichiers comme le vrai, et peut écrire des appairages.
function fauxLanceur() {
  const lancements = [];
  const lancer = (binaire, args, options) => {
    const enfant = new EventEmitter();
    enfant.kill = () => { if (!enfant.fini) { enfant.fini = true; setImmediate(() => enfant.emit('exit', 0)); } };
    lancements.push({ binaire, args, options, enfant });
    setImmediate(() => enfant.emit('spawn'));
    return enfant;
  };
  return { lancer, lancements, dernier: () => lancements.at(-1) };
}

function minuteursManuels() {
  let suivant = 1;
  const taches = new Map();
  const ajouter = (fn, delai, repete) => { const id = { id: suivant++, unref() {} }; taches.set(id, { fn, delai, repete }); return id; };
  return {
    taches,
    setTimeout: (fn, delai) => ajouter(fn, delai, false),
    setInterval: (fn, delai) => ajouter(fn, delai, true),
    clearTimeout: (id) => taches.delete(id),
    clearInterval: (id) => taches.delete(id),
    async declencher(filtre) {
      for (const [id, tache] of [...taches]) {
        if (!filtre(tache)) continue;
        if (!tache.repete) taches.delete(id);
        await tache.fn();
      }
    },
  };
}

test('réglage réseau : désactivé par défaut, adresse LAN privée et ports distincts exigés', () => {
  assert.equal(reglagesReseauHomekit({}), null);
  assert.equal(reglagesReseauHomekit({ HOMEKIT_ADRESSE: '  ' }), null);
  assert.deepEqual(reglagesReseauHomekit(RESEAU), { adresse: '192.168.42.60', hap: 51826, srtp: 51827 });
  for (const adresse of ['8.8.8.8', '127.0.0.1', '0.0.0.0', '192.168.1', '010.0.0.2', '192.168.42.256', 'nas.local', '::1', '172.32.0.1']) {
    assert.throws(() => reglagesReseauHomekit({ HOMEKIT_ADRESSE: adresse }), { statut: 503 }, adresse);
  }
  assert.throws(() => reglagesReseauHomekit({ ...RESEAU, HOMEKIT_PORT: '80' }), { statut: 503 });
  assert.throws(() => reglagesReseauHomekit({ ...RESEAU, HOMEKIT_PORT: '51900', HOMEKIT_PORT_SRTP: '51900' }), { statut: 503 });
  // Chaque port garde sa propre valeur par défaut : aucun n'est dérivé de l'autre.
  assert.deepEqual(reglagesReseauHomekit({ ...RESEAU, HOMEKIT_PORT: '51828' }), { adresse: '192.168.42.60', hap: 51828, srtp: 51827 });
  assert.deepEqual(reglagesReseauHomekit({ ...RESEAU, HOMEKIT_PORT_SRTP: '51830' }), { adresse: '192.168.42.60', hap: 51826, srtp: 51830 });
  assert.throws(() => reglagesReseauHomekit({ ...RESEAU, HOMEKIT_PORT: '51827' }), { statut: 503 }, 'collision avec le port vidéo par défaut');
});

test('identité : code fort à 8 chiffres, jamais un code refusé par HomeKit', () => {
  const codes = new Set();
  for (let i = 0; i < 200; i++) {
    const identite = nouvelleIdentite();
    assert.ok(identiteValide(identite));
    assert.notEqual(identite.code, '19550224', 'jamais le code par défaut de go2rtc');
    codes.add(identite.code);
  }
  assert.ok(codes.size > 190);
  assert.equal(identiteValide({ code: '12345678', id: 'AA:BB:CC:DD:EE:FF', cle: 'a'.repeat(64) }), false);
  assert.equal(identiteValide({ code: '11111111', id: 'AA:BB:CC:DD:EE:FF', cle: 'a'.repeat(64) }), false);
  assert.equal(codeAffiche('51808582'), '518-08-582');
});

test('charge X-HM : catégorie caméra, appairage IP, code et identifiant de go2rtc', () => {
  const charge = chargeAppairage('51808582', 'chambre');
  assert.match(charge, /^X-HM:\/\/[0-9A-Z]{9}[0-9A-F]{4}$/);
  const valeur = BigInt(parseInt(charge.slice(7, 16), 36));
  assert.equal(Number(valeur & 0x7ffffffn), 51808582);
  // Même disposition que GenerateSetupURI de go2rtc et que la spécification HAP : code sur 27 bits,
  // drapeau de transport IP (2) sur 4 bits à partir du bit 27, catégorie (17, caméra) sur 8 bits à partir du bit 31.
  assert.equal(Number((valeur >> 27n) & 0xfn), 2);
  assert.equal(Number((valeur >> 31n) & 0xffn), 17);
  for (const code of ['00000001', '99999998', nouvelleIdentite().code]) {
    const autre = BigInt(parseInt(chargeAppairage(code, 'entree').slice(7, 16), 36));
    assert.equal(autre, (17n << 31n) | (2n << 27n) | BigInt(Number(code)), code);
  }
  const qr = codeQr(charge);
  assert.equal(qr.length, 21, 'version 1 du code QR');
  assert.ok(qr.every((ligne) => /^[01]{21}$/.test(ligne)));
  assert.equal(qr[0].slice(0, 7), '1111111', 'motif de repérage');
});

test('fichier go2rtc : identités en variables, appairages relus tels que go2rtc les réécrit', () => {
  const texte = yamlHomekit(['chambre', 'entree'], { chambre: [APPAIRAGE_A], entree: [] });
  assert.doesNotMatch(texte, /(?:pin|device_id|device_private): "[^$]/, 'identités seulement en variables');
  assert.match(texte, /pin: "\$\{HK_CHAMBRE_CODE\}"/);
  assert.deepEqual(lireAppairages(texte), { chambre: [APPAIRAGE_A], entree: [] });
  // Forme produite par le correctif YAML de go2rtc (pkg/yaml) après un appairage et un retrait.
  const go2rtc = texte.replace('    pairings: []', `    pairings:\n      - ${APPAIRAGE_B}`)
    .replace(`    pairings:\n      - ${APPAIRAGE_A}`, '    pairings: []');
  assert.deepEqual(lireAppairages(go2rtc), { chambre: [], entree: [APPAIRAGE_B] });
  for (const abime of [texte + 'api:\n  listen: ":1984"\n', texte.replace(APPAIRAGE_A, 'client_id=x&client_public=zz&permissions=1')]) {
    assert.throws(() => lireAppairages(abime), { statut: 503 });
  }
});

test('configuration du pont : seul l’appairage HomeKit est servi sur le LAN', () => {
  const reseau = reglagesReseauHomekit(RESEAU);
  const sansFenetre = configTemporaire({ reseau, sources: { chambre: RTSP }, appairage: false, portRtsp: 1988 });
  assert.equal(sansFenetre.api.listen, '192.168.42.60:51826');
  assert.deepEqual(sansFenetre.api.allow_paths, ['/pair-verify']);
  assert.equal(sansFenetre.api.username, undefined);
  assert.equal(sansFenetre.rtsp.listen, '127.0.0.1:1988');
  assert.equal(sansFenetre.srtp.listen, '192.168.42.60:51827');
  assert.equal(sansFenetre.webrtc.listen, '');
  assert.deepEqual(sansFenetre.streams.chambre, [RTSP, 'ffmpeg:chambre#audio=opus']);
  assert.ok(!JSON.stringify(sansFenetre).includes('/api'));
  const avecFenetre = configTemporaire({ reseau, sources: { chambre: RTSP }, appairage: true, portRtsp: 1988 });
  assert.deepEqual(avecFenetre.api.allow_paths, ['/pair-verify', '/pair-setup']);
  assert.throws(() => configTemporaire({ reseau, sources: { chambre: 'rtsp://192.168.42.20/flux?${HK_CHAMBRE_CODE}' }, portRtsp: 1988 }), { statut: 400 });
  assert.ok(!JSON.stringify(configTemporaire({ reseau, sources: { chambre: 'rtsp://${HK_CHAMBRE_CODE}@192.168.42.20/${HK_CHAMBRE_CLE}' }, portRtsp: 1988 })).includes('${'));
  assert.throws(() => configTemporaire({ reseau, sources: { chambre: 'http://192.168.42.20/' }, portRtsp: 1988 }), { statut: 400 });
});

test('pont HomeKit : interrupteur, fichiers privés, fenêtre d’appairage et révocation sur caméra fictive', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const coffre = coffreMemoire();
  const { lancer, lancements, dernier } = fauxLanceur();
  const minuteurs = minuteursManuels();
  const messages = [];
  let temps = 1_000_000;
  const pont = creerPontHomekit({ env: { ...RESEAU, CAMERA_CHAMBRE_RTSP: RTSP }, coffre, dossierDonnees, cameras: () => ['chambre', 'entree'],
    journal: (m) => messages.push(m), lancer, minuteurs, maintenant: () => temps, existe: () => true, diagnostiquer: () => null });
  t.after(() => pont.arreter());
  await pont.demarrer();
  assert.equal(lancements.length, 0, 'rien ne démarre tant qu’aucune caméra n’est activée');
  assert.deepEqual((await pont.etat()).cameras, [{ id: 'chambre', nom: 'Chambre', active: false, appareils: 0, appairageJusqua: null }]);
  await assert.rejects(pont.activer('entree', true), { statut: 404 }, 'caméra sans flux RTSP');
  await assert.rejects(pont.ouvrirAppairage('chambre'), { statut: 409 }, 'appairage refusé tant que la caméra est masquée');

  await pont.activer('chambre', true);
  const identite = JSON.parse(coffre.lire(cleCoffreHomekit('chambre')));
  assert.ok(identiteValide(identite));
  const { binaire, args, options } = dernier();
  assert.equal(binaire, '/usr/local/bin/go2rtc-portail');
  const dossier = join(dossierDonnees, 'modules', 'maison', 'homekit');
  assert.deepEqual(args, ['-config', join(dossier, 'go2rtc.yaml'), '-config', join(options.cwd, 'flux.json')]);
  assert.deepEqual(Object.keys(options.env).sort(), ['HK_CHAMBRE_CLE', 'HK_CHAMBRE_CODE', 'HK_CHAMBRE_ID', 'PATH']);
  assert.equal(options.env.HK_CHAMBRE_CODE, identite.code);
  assert.equal(options.stdio, 'ignore');
  assert.equal((await stat(dossier)).mode & 0o777, 0o700);
  for (const fichier of ['go2rtc.yaml', 'etat.json']) assert.equal((await stat(join(dossier, fichier))).mode & 0o777, 0o600, fichier);
  assert.equal((await stat(join(options.cwd, 'flux.json'))).mode & 0o777, 0o600);
  const flux = JSON.parse(await readFile(join(options.cwd, 'flux.json'), 'utf8'));
  assert.deepEqual(flux.api.allow_paths, ['/pair-verify']);
  const persistants = await readFile(join(dossier, 'go2rtc.yaml'), 'utf8') + await readFile(join(dossier, 'etat.json'), 'utf8');
  assert.ok(![identite.code, identite.cle, identite.id, 'mot-fictif'].some((secret) => persistants.includes(secret)),
    'ni le code, ni la clé, ni le flux RTSP dans le volume');
  assert.ok(![identite.code, identite.cle].some((secret) => args.join(' ').includes(secret)), 'aucun secret dans les arguments');

  // Fenêtre d'appairage : /pair-setup n'existe que pendant 10 minutes.
  const appairage = await pont.ouvrirAppairage('chambre');
  assert.equal(appairage.code, codeAffiche(identite.code));
  assert.equal(appairage.charge, chargeAppairage(identite.code, 'chambre'));
  assert.equal(appairage.expire, temps + 10 * 60_000);
  assert.equal(appairage.qr.length, 21);
  assert.deepEqual(JSON.parse(await readFile(join(dernier().options.cwd, 'flux.json'), 'utf8')).api.allow_paths, ['/pair-verify', '/pair-setup']);
  assert.equal((await pont.etat()).cameras[0].appairageJusqua, appairage.expire);

  // go2rtc enregistre l'iPhone dans son fichier : l'état le voit, puis l'appairage se referme.
  const yaml = join(dossier, 'go2rtc.yaml');
  await writeFile(yaml, (await readFile(yaml, 'utf8')).replace('    pairings: []', `    pairings:\n      - ${APPAIRAGE_A}`));
  assert.equal((await pont.etat()).cameras[0].appareils, 1);
  const avant = lancements.length;
  await minuteurs.declencher((tache) => tache.repete);
  await minuteurs.declencher((tache) => !tache.repete && tache.delai === 60_000);
  await pont.etat();
  assert.equal(lancements.length, avant + 1);
  assert.deepEqual(JSON.parse(await readFile(join(dernier().options.cwd, 'flux.json'), 'utf8')).api.allow_paths, ['/pair-verify']);
  assert.equal((await pont.etat()).cameras[0].appairageJusqua, null);
  assert.match(await readFile(yaml, 'utf8'), new RegExp(APPAIRAGE_A), 'l’appairage survit au redémarrage du pont');

  // Masquer puis réafficher conserve l'appairage ; révoquer l'efface et change l'identité.
  await pont.activer('chambre', false);
  assert.equal(dernier().enfant.fini, true);
  assert.deepEqual((await pont.etat()).cameras[0], { id: 'chambre', nom: 'Chambre', active: false, appareils: 1, appairageJusqua: null });
  await pont.activer('chambre', true);
  assert.equal((await pont.etat()).cameras[0].appareils, 1);
  await pont.revoquer('chambre');
  const nouvelle = JSON.parse(coffre.lire(cleCoffreHomekit('chambre')));
  assert.notEqual(nouvelle.cle, identite.cle);
  assert.notEqual(nouvelle.id, identite.id);
  assert.equal((await pont.etat()).cameras[0].appareils, 0);
  assert.doesNotMatch(await readFile(yaml, 'utf8'), /client_id/);
  assert.equal(dernier().options.env.HK_CHAMBRE_CODE, nouvelle.code);

  // Arrêt inattendu : nouvel essai différé, sans secret dans le journal.
  dernier().enfant.emit('exit', 1);
  assert.ok([...minuteurs.taches.values()].some((tache) => !tache.repete && tache.delai === 2000));
  await pont.arreter();
  assert.ok(messages.every((m) => ![identite.code, nouvelle.code, 'mot-fictif', '192.168.42.20'].some((s) => m.includes(s))));
  temps += 1;
});

test('pont HomeKit : adresse épinglée transmise à go2rtc, pas de code sans pont, fichier tronqué toléré', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const { lancer, lancements, dernier } = fauxLanceur();
  const messages = [];
  let alerte = null;
  const epinglages = [];
  const epingler = async (url) => { epinglages.push(url.hostname); return { address: '192.168.42.21', family: 4 }; };
  const pont = creerPontHomekit({ env: { ...RESEAU, CAMERA_CHAMBRE_RTSP: 'rtsp://camera-fictive.example:554/flux' }, coffre: coffreMemoire(),
    dossierDonnees, cameras: () => ['chambre'], journal: (m) => messages.push(m), lancer, minuteurs: minuteursManuels(),
    existe: () => true, epingler, diagnostiquer: () => alerte });
  t.after(() => pont.arreter());
  await pont.demarrer();
  await pont.activer('chambre', true);
  // La destination vérifiée est exactement celle que go2rtc connectera.
  assert.deepEqual(epinglages, ['camera-fictive.example']);
  const flux = JSON.parse(await readFile(join(dernier().options.cwd, 'flux.json'), 'utf8'));
  assert.equal(flux.streams.chambre[0], 'rtsp://192.168.42.21:554/flux');

  // Adresse HomeKit absente : rien n'écoute, donc aucun code d'ajout n'est montré et la fenêtre reste fermée.
  alerte = 'adresse-absente';
  const avant = lancements.length;
  await assert.rejects(pont.ouvrirAppairage('chambre'), { statut: 503 });
  assert.equal(lancements.length, avant);
  assert.equal((await pont.etat()).cameras[0].appairageJusqua, null);

  // go2rtc tué pendant l'écriture de ses appairages : le pont repart avec le dernier état connu et répare le fichier.
  alerte = null;
  const yaml = join(dossierDonnees, 'modules', 'maison', 'homekit', 'go2rtc.yaml');
  await writeFile(yaml, 'homekit:\n  chambre:\n    pairings:\n      - client_id=tronq');
  await pont.activer('chambre', true);
  assert.ok(messages.some((m) => m.includes('illisible')));
  assert.deepEqual(lireAppairages(await readFile(yaml, 'utf8')), { chambre: [] });
});

test('pont HomeKit : absent sans adresse, sans binaire ou avec un réglage invalide', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const base = { coffre: coffreMemoire(), dossierDonnees, cameras: () => [], existe: () => true };
  assert.equal(creerPontHomekit({ ...base, env: {} }), null);
  const messages = [];
  assert.equal(creerPontHomekit({ ...base, env: { HOMEKIT_ADRESSE: '8.8.8.8' }, journal: (m) => messages.push(m) }), null);
  assert.equal(creerPontHomekit({ ...base, env: RESEAU, existe: () => false, journal: (m) => messages.push(m) }), null);
  assert.equal(messages.length, 2);
});

test('pont HomeKit v1 : une première activation écrit uniquement dans la génération active', async (t) => {
  const { dossierDonnees, range, ouvrir, dernier } = await volumeHomekitV1(t);
  const pont = ouvrir();
  await pont.demarrer();
  await pont.activer('chambre', true);
  assert.equal(dernier().args[1], join(range, 'go2rtc.yaml'));
  assert.equal((await stat(range)).mode & 0o777, 0o700);
  for (const nom of ['go2rtc.yaml', 'etat.json']) assert.equal((await stat(join(range, nom))).mode & 0o777, 0o600);
  await assert.rejects(stat(join(dossierDonnees, 'modules')), { code: 'ENOENT' });
});

test('pont HomeKit v1 : reprend l’état de la racine et conserve la copie rangée antérieure', async (t) => {
  const { ancien, range, ouvrir, dernier } = await volumeHomekitV1(t);
  const source = await ecrireEtatHomekit(ancien, [APPAIRAGE_A], [APPAIRAGE_A, APPAIRAGE_B]);
  const avant = await ecrireEtatHomekit(range, []);
  const pont = ouvrir();
  await pont.demarrer();
  assert.equal(dernier().args[1], join(range, 'go2rtc.yaml'));
  assert.equal((await pont.etat()).cameras[0].appareils, 2);
  assert.deepEqual(JSON.parse(await readFile(join(range, 'etat.json'), 'utf8')).appairages.chambre, [APPAIRAGE_A, APPAIRAGE_B]);
  const sauvegarde = join(range, '..', '.homekit-avant-reprise');
  for (const [nom, contenu] of Object.entries(source)) {
    assert.equal(await readFile(join(ancien, nom), 'utf8'), contenu);
    assert.equal(await readFile(join(sauvegarde, nom), 'utf8'), avant[nom]);
    assert.equal((await stat(join(sauvegarde, nom))).mode & 0o777, 0o600);
  }
  assert.equal((await stat(sauvegarde)).mode & 0o777, 0o700);

  await pont.revoquer('chambre');
  await pont.arreter();
  const redemarre = ouvrir();
  await redemarre.demarrer();
  assert.equal((await redemarre.etat()).cameras[0].appareils, 0);
});

test('pont HomeKit v1 : reprend après une interruption entre la sauvegarde et la bascule', async (t) => {
  const { ancien, range, ouvrir } = await volumeHomekitV1(t);
  await ecrireEtatHomekit(ancien, [APPAIRAGE_A]);
  const sauvegarde = join(range, '..', '.homekit-avant-reprise');
  const avant = await ecrireEtatHomekit(sauvegarde, []);
  const pont = ouvrir();
  await pont.demarrer();
  assert.equal((await pont.etat()).cameras[0].appareils, 1);
  assert.deepEqual(lireAppairages(await readFile(join(range, 'go2rtc.yaml'), 'utf8')), { chambre: [APPAIRAGE_A] });
  assert.equal(await readFile(join(sauvegarde, 'etat.json'), 'utf8'), avant['etat.json']);
});

test('pont HomeKit v1 : récupère les jumelages du YAML si le fichier d’état manque', async (t) => {
  const { ancien, range, ouvrir } = await volumeHomekitV1(t);
  await mkdir(ancien, { recursive: true, mode: 0o700 });
  await writeFile(join(ancien, 'go2rtc.yaml'), yamlHomekit(['chambre'], { chambre: [APPAIRAGE_A] }));
  const pont = ouvrir();
  await pont.demarrer();
  assert.equal((await pont.etat()).cameras[0].appareils, 1);
  assert.deepEqual(JSON.parse(await readFile(join(range, 'etat.json'), 'utf8')).appairages.chambre, [APPAIRAGE_A]);
});

test('pont HomeKit v1 : refuse les liens dans les chemins de reprise et bloque les écritures', async (t) => {
  for (const cote of ['origine', 'destination', 'fichier source']) {
    await t.test(cote, async (t) => {
      const { dossierDonnees, ancien, actif, range, ouvrir, dernier } = await volumeHomekitV1(t);
      const externe = await dossierTemporaire(t);
      const cible = join(externe, 'modules', 'maison', 'homekit');
      const avant = await ecrireEtatHomekit(cible, [APPAIRAGE_A]);
      if (cote === 'origine') await symlink(join(externe, 'modules'), join(dossierDonnees, 'modules'));
      else if (cote === 'destination') await symlink(externe, join(actif, 'reglages'));
      else {
        await mkdir(ancien, { recursive: true, mode: 0o700 });
        await link(join(cible, 'etat.json'), join(ancien, 'etat.json'));
      }
      const pont = ouvrir();
      await pont.demarrer();
      assert.equal(Boolean(dernier()), false);
      await assert.rejects(pont.activer('chambre', true));
      assert.equal(await readFile(join(cible, 'go2rtc.yaml'), 'utf8'), avant['go2rtc.yaml']);
      if (cote === 'destination') await assert.rejects(stat(ancien), { code: 'ENOENT' });
      else await assert.rejects(stat(range), { code: 'ENOENT' });
    });
  }
});

test('pont HomeKit v1 : une écriture refuse aussi un lien apparu après le démarrage', async (t) => {
  const { range, ouvrir } = await volumeHomekitV1(t);
  const pont = ouvrir();
  await pont.demarrer();
  const externe = await dossierTemporaire(t);
  const avant = await ecrireEtatHomekit(externe, [APPAIRAGE_A]);
  await rename(range, range + '-original');
  await symlink(externe, range);
  await assert.rejects(pont.activer('chambre', true), { statut: 503 });
  for (const [nom, contenu] of Object.entries(avant)) assert.equal(await readFile(join(externe, nom), 'utf8'), contenu);
});

const HOMEKIT = '/admin/api/prive/maison/homekit';
async function requete(serveur, chemin, { cookie, csrf, corps, origin } = {}) {
  const req = Readable.from(corps === undefined ? [] : [Buffer.from(JSON.stringify(corps))]);
  Object.assign(req, { url: HOMEKIT + chemin, method: corps === undefined ? 'GET' : 'POST',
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

function session(app) {
  const { jeton } = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + jeton;
  return { cookie, csrf: app.auth.session({ headers: { cookie } }).csrf, origin: 'http://localhost' };
}

test('routes Apple Maison : vraie session, origine exacte, CSRF et mot de passe pour le code', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const appels = [];
  const faux = {
    async etat() { return { cameras: [{ id: 'chambre', nom: 'Chambre', active: false, appareils: 0, appairageJusqua: null }] }; },
    async activer(nom, actif) { if (typeof actif !== 'boolean') throw Object.assign(new Error(), { statut: 400 }); appels.push(['activer', nom, actif]); },
    async ouvrirAppairage(nom) { appels.push(['appairer', nom]); return { code: '518-08-582', charge: 'X-HM://FICTIF', qr: ['1'], expire: 1 }; },
    async revoquer(nom) { appels.push(['revoquer', nom]); },
    demarrer() {}, arreter() {},
  };
  const messages = [];
  const app = creerApplication({ dossierDonnees, env: { ROLE: 'unique' }, sources: {}, journal: (m) => messages.push(m), modulesActifs: ['maison'],
    creerPontHomekit: () => faux });
  t.after(() => app.arreterCamera?.());
  app.auth.verifierMotDePasse = async (mdp) => mdp === 'mdp-fictif';
  const alice = session(app);
  assert.equal((await requete(app.admin, '', {})).statut, 401);
  assert.deepEqual(JSON.parse((await requete(app.admin, '', alice)).texte).cameras[0].id, 'chambre');
  assert.equal((await requete(app.admin, '/chambre', { ...alice, corps: { actif: true }, origin: undefined })).statut, 403, 'origine exigée');
  assert.equal((await requete(app.admin, '/chambre', { ...alice, corps: { actif: true }, origin: 'http://autre.invalid' })).statut, 403);
  assert.equal((await requete(app.admin, '/chambre', { ...alice, corps: { actif: true }, csrf: 'faux' })).statut, 403, 'CSRF exigé');
  assert.equal((await requete(app.admin, '/chambre', { ...alice, corps: { actif: 'oui' } })).statut, 400);
  assert.equal((await requete(app.admin, '/chambre', { ...alice, corps: { actif: true } })).statut, 200);
  assert.equal((await requete(app.admin, '/chambre/appairer', { ...alice, corps: { motDePasse: 'faux' } })).statut, 400);
  const code = await requete(app.admin, '/chambre/appairer', { ...alice, corps: { motDePasse: 'mdp-fictif' } });
  assert.equal(code.statut, 200);
  assert.equal(JSON.parse(code.texte).code, '518-08-582');
  assert.equal(code.entetes['Cache-Control'], 'no-store');
  // #869 : la révocation suit la fenêtre de 15 minutes ouverte par la saisie d’alice, pas d’une autre session ;
  // le code d’appairage exige le mot de passe à chaque fois.
  const bob = session(app);
  assert.equal((await requete(app.admin, '/chambre/revoquer', { ...bob, corps: {} })).statut, 400);
  assert.equal((await requete(app.admin, '/chambre/appairer', { ...alice, corps: {} })).statut, 400, 'code sans mot de passe');
  assert.equal((await requete(app.admin, '/chambre/revoquer', { ...alice, corps: {} })).statut, 200);
  assert.equal((await requete(app.admin, '/chambre/revoquer', { ...bob, corps: { motDePasse: 'mdp-fictif' } })).statut, 200);
  assert.deepEqual(appels, [['activer', 'chambre', true], ['appairer', 'chambre'], ['revoquer', 'chambre'], ['revoquer', 'chambre']]);
  assert.ok(messages.every((m) => !m.includes('518') && !m.includes('mdp-fictif')));
});

test('routes Apple Maison : désactivées sans adresse HomeKit et absentes du rôle public', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const app = creerApplication({ dossierDonnees, env: { ROLE: 'unique' }, sources: {}, journal() {}, modulesActifs: ['maison'] });
  t.after(() => app.arreterCamera?.());
  const alice = session(app);
  assert.deepEqual(JSON.parse((await requete(app.admin, '', alice)).texte), { disponible: false, cameras: [] });
  assert.equal((await requete(app.admin, '/chambre', { ...alice, corps: { actif: true } })).statut, 404);
  const publique = creerApplication({ dossierDonnees: await dossierTemporaire(t), env: { ROLE: 'public', ...RESEAU }, sources: {}, journal() {},
    creerPontHomekit: () => assert.fail('le rôle public ne crée pas de pont') });
  assert.equal(publique.admin, null);
});

test('l’adresse LAN réservée à HomeKit ne sert jamais le portail', async (t) => {
  const dossierDonnees = await dossierTemporaire(t);
  const app = creerApplication({ dossierDonnees, env: { ROLE: 'unique', ...RESEAU }, sources: {}, journal() {},
    modulesActifs: ['maison'], creerPontHomekit: () => null });
  t.after(() => app.arreterCamera?.());
  const connexion = (localAddress) => { const s = new EventEmitter(); s.localAddress = localAddress; s.destroy = () => { s.coupee = true; }; return s; };
  const homekit = connexion('::ffff:192.168.42.60'), bridge = connexion('10.99.0.5');
  app.admin.emit('connection', homekit);
  app.admin.emit('connection', bridge);
  assert.equal(homekit.coupee, true);
  assert.equal(bridge.coupee, undefined);
});

test('réseau macvlan : adresse présente dans le conteneur et route par défaut hors HomeKit', async (t) => {
  const interfaces = { lo: [{ family: 'IPv4', address: '127.0.0.1' }], eth0: [{ family: 'IPv4', address: '10.99.0.5' }],
    eth1: [{ family: 'IPv4', address: '192.168.42.60' }] };
  const table = (carte) => 'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\n'
    + `${carte}\t00000000\t0100630A\t0003\t0\t0\t0\t00000000\n`
    + 'eth1\t002AA8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\n';
  assert.equal(diagnosticReseauHomekit('192.168.42.60', { interfaces, routes: table('eth0') }), null);
  assert.equal(diagnosticReseauHomekit('192.168.42.60', { interfaces, routes: table('eth1') }), 'route-homekit');
  assert.equal(diagnosticReseauHomekit('192.168.42.61', { interfaces, routes: table('eth0') }), 'adresse-absente');
  assert.equal(diagnosticReseauHomekit('192.168.42.60', { interfaces, routes: null }), null);

  const { lancer, lancements } = fauxLanceur();
  const messages = [];
  const pont = creerPontHomekit({ env: { ...RESEAU, CAMERA_CHAMBRE_RTSP: RTSP }, coffre: coffreMemoire(), dossierDonnees: await dossierTemporaire(t),
    cameras: () => ['chambre'], journal: (m) => messages.push(m), lancer, minuteurs: minuteursManuels(), existe: () => true,
    diagnostiquer: () => 'adresse-absente' });
  t.after(() => pont.arreter());
  await pont.demarrer();
  await pont.activer('chambre', true);
  assert.equal(lancements.length, 0, 'go2rtc n’est pas lancé sans l’adresse macvlan');
  assert.equal((await pont.etat()).alerteReseau, 'adresse-absente');
  assert.match(messages.join(' '), /macvlan/);
});
