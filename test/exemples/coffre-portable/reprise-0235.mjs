import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { creerAuth, totpCode } from '../../../server/auth.js';
import { cheminsDonnees } from '../../../server/chemins-donnees.js';
import { creerStockage, projectionPublique } from '../../../server/disposition.js';
import { creerApplication } from '../../../server/index.js';
import { creerEnvironnementPrive } from '../../../server/prive/acces.js';
import { CLE_COMPTE_ADMIN, lireCompteEncode, migrerCompteAdmin } from '../../../server/prive/compte-coffre.js';
import { creerCoffre } from '../../../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../../../server/prive/coffre-portable.js';
import { migrerVolume } from '../../../server/stockage/migration-volume.js';
import { restaurerVolume } from '../../../server/stockage/sauvegarde-volume.js';

const revision = '4b06298029fec891dba667d17154f822bcd481d9';
const phrase = 'Phrase fictive pour la reprise 0235';
const motDePasse = 'Mot de passe fictif administratif';
const jeton = 'jeton-factice-radarr-reprise';
const prive = 'page-privee-factice-reprise';
const alias = 'alias-factice-reprise';
const variables = { EXIGER_2FA: '1', RADARR_URL_ORIGINES: 'https://radarr.invalid', MODULES_DESACTIVES: 'atelier3d' };
const defaut = new URL('../../../data/disposition.defaut.json', import.meta.url);
const pas = () => Math.floor(Date.now() / 30_000);
const coffrePour = dossier => creerCoffre({ dossier, env: {}, lectureStricte: true });

async function avecAdmin(demarrer, dossier, utiliser, env = variables) {
  const traces = [];
  const app = demarrer({ dossierDonnees: dossier, env, role: 'prive', journal: ligne => traces.push(ligne) });
  try {
    app.admin.listen(0, '127.0.0.1');
    await once(app.admin, 'listening');
    const base = 'http://127.0.0.1:' + app.admin.address().port;
    const post = (route, valeur, session) => fetch(base + '/admin/api/' + route, {
      method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...session }, body: JSON.stringify(valeur),
    });
    const connecter = async (utilisateur, code2fa) => {
      const r = await post('connexion', { utilisateur, motDePasse, code2fa });
      assert.equal(r.status, 200);
      const cookie = r.headers.getSetCookie().find(c => c.startsWith(app.auth.nomCookie + '=')).split(';')[0];
      return { cookie, 'x-csrf': (await r.json()).csrf };
    };
    const installer = async utilisateur => {
      const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(traces.join('\n'))?.[1];
      assert.ok(code);
      const r = await post('installer', { code, utilisateur, motDePasse, confirmationMotDePasse: motDePasse });
      assert.equal(r.status, 200);
      const { totp } = await r.json();
      const p = pas();
      const confirmation = await post('installer/confirmer', { code, codeTotp: totpCode(totp.secret, p - 1) });
      assert.equal(confirmation.status, 200);
      await confirmation.body.cancel();
      return { secret: totp.secret, session: await connecter(utilisateur, totpCode(totp.secret, p)) };
    };
    const portable = async (route, valeur, session, statut = 200) => {
      const r = await post('prive/coffre/' + route, { ...valeur, phrase, motDePasse }, session);
      assert.equal(r.status, statut);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      const corps = await r.text();
      assert.ok([motDePasse, phrase, jeton].every(secret => !corps.includes(secret)));
      return JSON.parse(corps);
    };
    return await utiliser({ app, installer, connecter, portable, base });
  } finally {
    app.admin.closeAllConnections();
    await app.fermer({ ecoutes: [app.admin], attente: 100 });
    assert.ok(traces.every(ligne => !ligne.includes(jeton) && !ligne.includes(motDePasse)));
  }
}

test('reprise des deux coffres v1 et du volume complet produits par 0.2.35', async t => {
  const racine = await mkdtemp(join(await realpath(tmpdir()), 'iportail-0235-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const ancien = join(racine, 'source-0235');
  const tar = join(racine, 'source.tar');
  await mkdir(ancien, { mode: 0o700 });
  execFileSync('git', ['archive', '-o', tar, revision]);
  execFileSync('tar', ['-xf', tar, '-C', ancien]);
  const charger = chemin => import(pathToFileURL(join(ancien, chemin)));
  const { creerApplication: demarrerAncien } = await charger('server/index.js');
  const { creerCoffre: ouvrirAncien } = await charger('server/prive/coffre.js');
  const { sauvegarderVolume } = await charger('server/stockage/sauvegarde-volume.js');
  const source = join(racine, 'volume-0235');
  await mkdir(source, { mode: 0o700 });
  const disposition = JSON.parse(await readFile(join(ancien, 'data/disposition.defaut.json'), 'utf8'));
  disposition.widgets['meteo-factice'] = { type: 'meteo', label: 'Météo fictive', config: { ville: 'Ville fictive', lat: 48, lon: -1 } };
  disposition.widgets['synology-factice'] = { type: 'prive-appareil', label: 'État fictif', config: { appareil: 'synology', variante: 'synology-resume' } };
  disposition.pages.push({ id: prive, prive: true, elements: [
    { type: 'widget', id: 'meteo-factice', col: 4, lig: 0, w: 4, h: 2 },
    { type: 'widget', id: 'synology-factice', col: 0, lig: 0, w: 4, h: 2 },
  ] });
  disposition.reglages.equipements = { synology: alias };
  disposition.reglages.maison = { tarifKwh: 0.23 };
  await writeFile(join(source, 'disposition.json'), JSON.stringify(disposition), { mode: 0o600 });
  const origine = ouvrirAncien({ dossier: source, env: {} });
  origine.ecrireLot([['RADARR_URL', 'https://radarr.invalid'], ['RADARR_API_KEY', jeton]]);
  const utilisateur = 'admin-origine';
  const { exportUI, secret, original } = await avecAdmin(demarrerAncien, source, async ({ app, installer, portable }) => {
    const { session, secret } = await installer(utilisateur);
    const { archive: exportUI } = await portable('exporter', {}, session);
    return { exportUI, secret, original: app.stockage.lire() };
  });
  const compte = lireCompteEncode(ouvrirAncien({ dossier: source, env: {} }).lire(CLE_COMPTE_ADMIN));
  assert.ok(compte?.totp?.actif);
  const cheminAdmin = join(racine, 'admin.ipcoffre');
  const cli = (script, dossier, ...args) => {
    const resultat = execFileSync(process.execPath, [script, ...args], {
      env: { ...variables, DATA_DIR: dossier }, input: phrase + '\n', encoding: 'utf8',
    });
    assert.ok([jeton, motDePasse, secret, compte.hash].every(valeur => !resultat.includes(valeur)));
    return JSON.parse(resultat);
  };
  cli(join(ancien, 'outils/coffre-portable.mjs'), source, 'exporter', cheminAdmin);
  assert.equal((await stat(cheminAdmin)).mode & 0o777, 0o600);
  const exportAdmin = await readFile(cheminAdmin, 'utf8');
  for (const archive of [exportUI, exportAdmin]) {
    assert.equal(JSON.parse(archive).version, 1);
    assert.ok([jeton, motDePasse, secret, compte.hash, alias, prive].every(valeur => !archive.includes(valeur)));
  }

  const entrees = ['CATALOGUE_CHOIX_APPS', 'RADARR_API_KEY', 'RADARR_URL'];
  const verifierAcces = coffre => {
    assert.ok(coffre.lire('RADARR_API_KEY') === jeton);
    assert.equal(creerEnvironnementPrive(variables, coffre).RADARR_URL, 'https://radarr.invalid');
    assert.equal(coffre.lire('PORTAIL_DISPOSITION'), undefined);
  };
  await t.test('export Réglages, import sur volume neuf après installation', async () => {
    const volume = join(racine, 'reprise-ui');
    await avecAdmin(creerApplication, volume, async ({ app, installer, portable }) => {
      const { session } = await installer('admin-cible-ui');
      const plan = await portable('apercu', { archive: exportUI }, session);
      assert.deepEqual(plan.ajouts, entrees);
      await portable('importer', { archive: exportUI, empreinte: plan.empreinte }, session);
      assert.ok(app.stockage.lire().pages.every(page => page.id !== prive));
      const coffre = coffrePour(volume);
      assert.equal(lireCompteEncode(coffre.lire(CLE_COMPTE_ADMIN)).utilisateur, 'admin-cible-ui');
      verifierAcces(coffre);
    });
  });
  await t.test('export admin, reprise hors ligne du compte sur volume neuf', async () => {
    const volume = join(racine, 'reprise-admin');
    const script = 'outils/coffre-portable.mjs';
    const plan = cli(script, volume, 'apercu', cheminAdmin);
    assert.deepEqual(plan.ajouts, [...entrees, CLE_COMPTE_ADMIN].sort());
    cli(script, volume, 'importer', cheminAdmin, plan.empreinte);
    const coffre = coffrePour(volume);
    verifierAcces(coffre);
    assert.ok(lireCompteEncode(coffre.lire(CLE_COMPTE_ADMIN)).hash === compte.hash);
    const auth = creerAuth({ dossierDonnees: volume, coffre, journal() {} });
    assert.equal(await auth.verifier(motDePasse, '', utilisateur), false);
    assert.equal(await auth.verifier(motDePasse, totpCode(secret, pas() + 1), utilisateur), true);
  });
  await t.test('import en session, compte cible conservé et conflit atomique', async () => {
    const volume = join(racine, 'reprise-existante');
    coffrePour(volume).ecrire('RADARR_API_KEY', 'autre-cle-fictive');
    const { secret: secretCible } = await avecAdmin(creerApplication, volume, async ({ installer, portable }) => {
      const { session, secret } = await installer('admin-cible-existante');
      const identite = coffrePour(volume).lire(CLE_COMPTE_ADMIN);
      const fichierCoffre = cheminsDonnees(volume).coffre;
      const avant = await readFile(fichierCoffre);
      const plan = await portable('apercu', { archive: exportAdmin }, session);
      assert.deepEqual(plan.conserves, [CLE_COMPTE_ADMIN]);
      assert.ok(plan.conflits.includes('RADARR_API_KEY'));
      await portable('importer', { archive: exportAdmin, empreinte: plan.empreinte }, session, 409);
      const apres = coffrePour(volume);
      assert.ok(apres.lire(CLE_COMPTE_ADMIN) === identite);
      assert.equal(apres.lire('RADARR_URL'), undefined);
      assert.equal(apres.lire('RADARR_API_KEY'), 'autre-cle-fictive');
      assert.ok(avant.equals(await readFile(fichierCoffre)));
      return { secret };
    });
    coffrePour(volume).ecrire('RADARR_API_KEY', '');
    await avecAdmin(creerApplication, volume, async ({ connecter, portable }) => {
      const session = await connecter('admin-cible-existante', totpCode(secretCible, pas() + 1));
      const identite = coffrePour(volume).lire(CLE_COMPTE_ADMIN);
      const sansConflit = await portable('apercu', { archive: exportAdmin }, session);
      assert.deepEqual(sansConflit.conflits, []);
      await portable('importer', { archive: exportAdmin, empreinte: sansConflit.empreinte }, session);
      const importe = coffrePour(volume);
      verifierAcces(importe);
      assert.ok(importe.lire(CLE_COMPTE_ADMIN) === identite);
    });
  });
  await t.test('archive du volume, reprise des pages, du compte et du journal', async () => {
    const archives = join(racine, 'archives');
    await mkdir(archives, { mode: 0o700 });
    const archive = join(archives, 'complet.ipbk');
    const cle = join(racine, 'archive.key');
    await writeFile(cle, randomBytes(32), { mode: 0o600 });
    const options = { archive, cle, image: 'sha256:' + '3'.repeat(64) };
    await sauvegarderVolume({ ...options, volume: source });
    assert.ok(!(await readFile(archive)).includes(jeton));
    const volume = join(racine, 'reprise-complete');
    await restaurerVolume({ ...options, volume });
    await migrerVolume({ ...options, archive: join(archives, 'pre-migration.ipbk'), volume });
    migrerCompteAdmin(volume, () => coffrePour(volume));
    const coffre = coffrePour(volume);
    assert.ok(lireCompteEncode(coffre.lire(CLE_COMPTE_ADMIN)).hash === compte.hash);
    const lecture = creerStockage({ dossierDonnees: volume, fichierDefaut: defaut, coffre }).lire();
    const attendu = structuredClone(original);
    attendu.reglages.grilleAccueil = '14x7';
    attendu.reglages.alertesPortail.sources['impressions-3d'] = {
      autoriser: true, banniere: true, pastille: true, discord: null, alias: null, regroupement: 'auto', gravite: 'info',
    };
    for (const champ of ['pages', 'widgets', 'reglages']) assert.deepEqual(lecture[champ], attendu[champ]);
    assert.ok(coffre.lire('PORTAIL_DISPOSITION'));
    const projection = projectionPublique(lecture);
    assert.ok([prive, alias, 'synology-factice'].every(valeur => !JSON.stringify(projection).includes(valeur)));
    const partagee = await readFile(cheminsDonnees(volume).disposition, 'utf8');
    assert.ok([prive, alias, jeton, secret, compte.hash].every(valeur => !partagee.includes(valeur)));
    const exporte = await avecAdmin(creerApplication, volume, async ({ connecter, base, portable }) => {
      const session = await connecter(utilisateur, totpCode(secret, pas() + 1));
      const r = await fetch(base + '/admin/api/prive/journal-connexions?type=connexion', { headers: { cookie: session.cookie } });
      assert.equal(r.status, 200);
      const { lignes } = await r.json();
      assert.ok(lignes.length >= 2 && lignes.every(ligne => ligne.methode === 'double'));
      return (await portable('exporter', {}, session)).archive;
    });
    const cible = join(racine, 'portable-0237');
    const coffreCible = coffrePour(cible);
    const outil = creerPortabiliteCoffre(coffreCible, variables, { dossier: cible });
    const plan = await outil.apercu(exporte, phrase);
    assert.ok(plan.ajouts.includes('PORTAIL_DISPOSITION'));
    assert.ok(!plan.ajouts.includes(CLE_COMPTE_ADMIN));
    await outil.importer(exporte, phrase, plan.empreinte);
    const portable = creerStockage({ dossierDonnees: cible, fichierDefaut: defaut, coffre: coffrePour(cible) }).lire();
    for (const champ of ['pages', 'widgets', 'reglages']) assert.deepEqual(portable[champ], attendu[champ]);
  });
});

test('0.2.38 complète le coffre 0.2.35 et son environnement puis restaure deux installations neuves', async t => {
  const racine = await mkdtemp(join(await realpath(tmpdir()), 'iportail-038-coffre-et-env-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const ancien = join(racine, 'source-0235');
  const tar = join(racine, 'source.tar');
  const volume = join(racine, 'volume-0235');
  await mkdir(ancien, { mode: 0o700 });
  await mkdir(volume, { mode: 0o700 });
  execFileSync('git', ['archive', '-o', tar, revision]);
  execFileSync('tar', ['-xf', tar, '-C', ancien]);
  const { creerCoffre: ouvrirAncien } = await import(pathToFileURL(join(ancien, 'server/prive/coffre.js')));
  const noms = ['DOCKHAND', 'FREEBOX', 'GLUETUN', 'HUE', 'KAVITA', 'PLEX', 'POSTERIZARR', 'PROWLARR',
    'QBITTORRENT', 'RADARR', 'SEERR', 'SONARR', 'SYNOLOGY', 'TAUTULLI'];
  const adresses = Object.fromEntries(noms.map(nom => [nom + '_URL', 'https://' + nom.toLowerCase() + '.invalid:8443/app']));
  const imprimante = 'http://imprimante.invalid:8080';
  const camera = 'rtsp://camera.invalid:8554';
  const flux = camera.replace('://', '://fixture:identifiants-fictifs@') + '/source-fictive';
  const env = {
    ...adresses, IMPRIMANTE_URL_ORIGINES: imprimante, CAMERA_CHAMBRE_RTSP_ORIGINES: camera,
    RADARR_API_KEY: jeton, DOCKHAND_PASSWORD: jeton + '#commentaire-fictif', COOKIE_SECURE: '1', DATA_DIR: '/chemin-hote-exclu', TRUST_PROXY: '1',
  };
  const fichierEnv = join(racine, 'ancien.env');
  await writeFile(fichierEnv, Object.entries(env).map(([k, v]) => k + '=' + v + '\n').join(''), { mode: 0o600 });
  const vieux = ouvrirAncien({ dossier: volume, env: {} });
  vieux.ecrireLot([['IMPRIMANTE_URL', imprimante], ['CAMERA_CHAMBRE_RTSP', flux], ['RADARR_API_KEY', jeton]]);
  const archive35 = join(racine, 'ancien.ipcoffre');
  const fichier38 = join(racine, 'prepare.ipcoffre');
  const resolu = join(racine, 'ancien-environnement.json');
  await writeFile(resolu, JSON.stringify(env), { mode: 0o600 });
  const cli = (script, env, ...args) => {
    const sortie = execFileSync(process.execPath, [script, ...args], { env, input: phrase + '\n', encoding: 'utf8' });
    assert.ok(!sortie.includes(jeton) && !sortie.includes(flux));
    return JSON.parse(sortie);
  };
  cli(join(ancien, 'outils/coffre-portable.mjs'), { ...env, DATA_DIR: volume }, 'exporter', archive35);
  assert.equal(JSON.parse(await readFile(archive35, 'utf8')).version, 1);
  cli(new URL('../../../outils/coffre-portable.mjs', import.meta.url).pathname, {}, 'completer', archive35, resolu, fichier38);
  assert.equal((await stat(fichier38)).mode & 0o777, 0o600);
  const archive = await readFile(fichier38, 'utf8');
  assert.ok(!archive.includes(jeton) && !archive.includes(flux));
  const attentes = { ...adresses, IMPRIMANTE_URL: imprimante, CAMERA_CHAMBRE_RTSP: flux, RADARR_API_KEY: jeton, DOCKHAND_PASSWORD: env.DOCKHAND_PASSWORD };
  const nomsAttendus = Object.keys(attentes).sort();
  const envNeuf = { EXIGER_2FA: '1', MODULES_DESACTIVES: 'atelier3d' };

  async function restauration(cible, utilisateur, archive) {
    return avecAdmin(creerApplication, cible, async ({ installer, portable, base }) => {
      const { session } = await installer(utilisateur);
      const plan = await portable('apercu', { archive }, session);
      assert.deepEqual(plan.conflits, []);
      assert.deepEqual(plan.ajouts, nomsAttendus);
      assert.equal(plan.originesAApprouver.length, 16);
      assert.doesNotMatch(JSON.stringify(plan), /identifiants-fictifs|source-fictive|\/app/);
      const tentative = { archive, empreinte: plan.empreinte };
      await portable('importer', tentative, session, 409);
      const restaure = await portable('importer', { ...tentative, originesApprouvees: true }, session);
      assert.equal(restaure.ajouts, nomsAttendus.length);
      const etat = await fetch(base + '/admin/api/etat', { headers: session }).then(r => r.json());
      assert.equal(etat.nomAdministrateur, utilisateur);
      assert.equal(etat.exige2fa, true);
      return (await portable('exporter', {}, session)).archive;
    }, envNeuf);
  }
  const premiere = join(racine, 'premiere-038');
  const seconde = join(racine, 'seconde-038');
  const export38 = await restauration(premiere, 'admin-premier', archive);
  await restauration(seconde, 'admin-second', export38);
  for (const [cible, utilisateur] of [[premiere, 'admin-premier'], [seconde, 'admin-second']]) {
    const relu = coffrePour(cible);
    for (const [nom, valeur] of Object.entries(attentes)) assert.ok(relu.lire(nom) === valeur, nom);
    const effectif = creerEnvironnementPrive({}, relu);
    for (const [nom, valeur] of Object.entries(adresses)) assert.equal(effectif[nom], valeur);
    assert.ok(!relu.noms().some(nom => ['ROLE', 'DATA_DIR', 'TRUST_PROXY', 'COOKIE_SECURE', 'CAMERA_CHAMBRE_RTSP_ORIGINES'].includes(nom)));
    const compte = lireCompteEncode(relu.lire(CLE_COMPTE_ADMIN));
    assert.equal(compte.utilisateur, utilisateur);
    assert.ok(compte.totp.actif);
  }
});
