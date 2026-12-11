import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { creerCoffre } from '../../../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../../../server/prive/coffre-portable.js';
import { emballerMateriel } from '../../../server/prive/coffre-materiel-atelier3d.js';
import { materielMqttFictif } from '../../../test/exemples/coffre-portable/materiel-mqtt.mjs';
import { socketInstallation } from '../../../server/prive/installation-modules.js';
import { route, demarrer } from './serveur-atelier-fictif.mjs';

test('les certificats sont installés une fois, puis le lecteur est relancé seul', async t => {
  const labo = await mkdtemp('/tmp/nx-certificats-');
  t.after(() => rm(labo, { recursive: true, force: true }));
  const lanceur = join(labo, 'lanceur'), moteur = join(labo, 'moteur.cjs');
  const evenements = join(labo, 'evenements');
  const validation = join(labo, 'amont-disponible');
  const finirTelechargement = join(labo, 'finir-le-telechargement');
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$@"\n`, { mode: 0o700 });
  await writeFile(moteur, `
    const { appendFileSync, existsSync, statSync, writeFileSync } = require('node:fs');
    const { createHash } = require('node:crypto');
    const { join } = require('node:path');
    const journal = event => appendFileSync(${JSON.stringify(evenements)}, event + '\\n');
    if (process.argv[3].endsWith('preparer-materiel-client.py')) {
      if (!process.argv.includes('--vers-coffre')) process.exit(2);
      journal('installation');
      if (!existsSync(${JSON.stringify(validation)})) process.exit(1);
      const emballer = texte => ({ base64: Buffer.from(texte).toString('base64'),
        sha256: createHash('sha256').update(texte).digest('hex') });
      setTimeout(() => {
        writeFileSync(3, JSON.stringify({ v: 1, installeeLe: null, profil: emballer('{"app_secret":"profil-fictif-atelier"}'),
          mqtt: Object.fromEntries(['ca', 'certificat', 'cle'].map(cle => [cle, emballer('octets-mqtt-fictifs-' + cle)])) }));
      }, 400);
    } else {
      const mqtt = process.env.ANYCUBIC_MQTT_DIR;
      const chemin = join(mqtt, 'anycubic_mqqt_tls_client.key');
      const installe = existsSync(chemin);
      if (installe && ((statSync(mqtt).mode & 0o777) !== 0o700 ||
          (statSync(chemin).mode & 0o777) !== 0o600 || !existsSync(process.env.ANYCUBIC_CLIENT_FILE) ||
          Object.hasOwn(process.env, 'ANYCUBIC_APP_SECRET'))) process.exit(3);
      journal(installe ? 'lecteur avec certificats' : 'lecteur sans certificats');
      process.on('SIGTERM', () => { journal('arrêt'); process.exit(0); });
      require('node:http').createServer((req, res) => {
        if (req.url === '/historique/originaux/telechargement?ref=' + 'a'.repeat(32) + '&original=' + 'b'.repeat(64)) {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream', 'Content-Length': 3,
            'Content-Disposition': ['attachment; filename="original"', "filename*=UTF-8''Cube.gcode"].join('; '),
          });
          res.write('G');
          const attente = setInterval(() => {
            if (existsSync(${JSON.stringify(finirTelechargement)})) res.end('28');
          }, 10);
          res.once('close', () => clearInterval(attente));
          return;
        }
        if (installe && req.url === '/etat') journal('lecture avec certificats');
        res.end(JSON.stringify({ etat: 'disponible',
          mqtt: installe ? 'mqtt_connexion' : 'mqtt_certificats_absents',
          machine: {}, ace: { boitiers: [] } }));
      }).listen(process.argv[4]);
    }
  `);
  const { admin, publique, headers, csrf, dossierDonnees } = await demarrer(t, {
    python: lanceur,
    async initialiser(dossier) {
      const historique = join(dossier, 'atelier3d/private/vendor/mqtt');
      await mkdir(historique, { recursive: true, mode: 0o700 });
      await writeFile(join(historique, 'anycubic_mqqt_tls_ca.crt'), 'ancien-ca-fictif', { mode: 0o600 });
    },
  });
  const url = admin + route + 'certificats';
  const installer = () => fetch(url, { method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf } });
  const outil = fileURLToPath(new URL('../../../outils/atelier3d-certificats.mjs', import.meta.url));
  const installerLocalement = () => promisify(execFile)(process.execPath, [outil, '--installer'], {
    env: { ...process.env, DATA_DIR: dossierDonnees }, timeout: 5000,
  });
  const statut = () => fetch(url, { headers }).then(r => r.json());
  const lire = () => fetch(admin + route + 'etat', { headers }).then(r => r.json());
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(publique + route + 'certificats', { headers })).status, 404);
  assert.equal((await fetch(url + '?source=https://exemple.invalid', {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
  })).status, 400);
  assert.equal((await fetch(url, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'https://exemple.invalid', chemin: '/externe' }),
  })).status, 400);
  assert.equal((await fetch(admin + '/health')).status, 200);
  assert.deepEqual(await statut(), { installee_le: null, en_cours: false, etat: 'a_reinstaller' });
  assert.equal((await lire()).mqtt, 'mqtt_certificats_absents');
  const fichier = await fetch(admin + route + 'historique/originaux/telechargement?ref=' + 'a'.repeat(32) +
    '&original=' + 'b'.repeat(64), { headers });
  assert.equal(fichier.status, 200);
  assert.equal((await installer()).status, 409);
  await assert.rejects(installerLocalement(), {
    code: 1, stderr: 'Installation indisponible pendant une autre opération ou avec des fichiers montés.\n',
  });
  await writeFile(finirTelechargement, '');
  assert.equal(await fichier.text(), 'G28');
  const echec = await installer();
  assert.equal(echec.status, 503);
  assert.deepEqual(await echec.json(), { erreur: 'Installation des certificats indisponible.' });
  assert.equal(await readFile(evenements, 'utf8'), 'lecteur sans certificats\ninstallation\n');

  await writeFile(validation, '');
  const fichierConserve = join(dossierDonnees, 'atelier3d/private/vendor/mqtt/anycubic_mqqt_tls_ca.crt');
  const premier = installer();
  let enCours = false;
  for (let i = 0; i < 30 && !enCours; i++) {
    enCours = (await statut()).en_cours;
    if (!enCours) await new Promise(ok => setTimeout(ok, 10));
  }
  assert.equal(enCours, true);
  assert.equal((await installer()).status, 409);
  const resultat = await premier;
  assert.equal(resultat.status, 200);
  assert.equal(resultat.headers.get('Cache-Control'), 'private, no-store');
  const installe = await resultat.json();
  assert.equal(await readFile(fichierConserve, 'utf8'), 'ancien-ca-fictif');
  assert.deepEqual(Object.keys(installe), ['installee_le']);
  assert.ok(Number.isFinite(Date.parse(installe.installee_le)));
  assert.deepEqual(await statut(), { ...installe, en_cours: false });
  const disque = await readFile(join(dossierDonnees, 'coffre.json'), 'utf8');
  assert.match(disque, /"tag"/);
  assert.doesNotMatch(disque, /profil-fictif-atelier|octets-mqtt-fictifs/);
  await assert.rejects(readFile(join(dossierDonnees, 'atelier3d/private/vendor/client.json')), { code: 'ENOENT' });

  assert.equal((await lire()).mqtt, 'mqtt_connexion');
  assert.match(await readFile(evenements, 'utf8'),
    /^lecteur sans certificats\ninstallation\ninstallation\narrêt\nlecteur avec certificats\nlecture avec certificats\n/);
  const rapport = await installerLocalement();
  assert.equal(rapport.stderr, '');
  assert.equal(rapport.stdout.trim(), 'Matériel MQTT vérifié et rangé dans le coffre.');
  assert.doesNotMatch(await readFile(evenements, 'utf8'), /profil-fictif-atelier|octets-mqtt-fictifs/);
});

test('un téléchargement en cours ne remplace pas le matériel restauré entre-temps', async t => {
  const labo = await mkdtemp('/tmp/nx-restauration-mqtt-');
  t.after(() => rm(labo, { recursive: true, force: true }));
  const lanceur = join(labo, 'lanceur'), moteur = join(labo, 'moteur.cjs');
  const validation = join(labo, 'fin-telechargement');
  const telecharge = {
    ...materielMqttFictif,
    profil: emballerMateriel(Buffer.from(JSON.stringify({ app_secret: 'profil-fictif-telecharge' }))),
  };
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$@"\n`, { mode: 0o700 });
  await writeFile(moteur, `
    if (!process.argv.includes('--vers-coffre')) process.exit(1);
    const { existsSync, writeFileSync } = require('node:fs');
    const attente = setInterval(() => {
      if (!existsSync(${JSON.stringify(validation)})) return;
      writeFileSync(3, ${JSON.stringify(JSON.stringify(telecharge))});
      clearInterval(attente);
      clearTimeout(expiration);
    }, 10);
    const expiration = setTimeout(() => process.exit(1), 8000);
  `, { mode: 0o600 });
  const journal = [];
  const { admin, dossierDonnees } = await demarrer(t, {
    python: lanceur, env: { EXIGER_2FA: '0' }, journal: ligne => journal.push(ligne),
  });
  const post = (chemin, corps, headers = {}) => fetch(admin + '/admin/api/' + chemin, {
    method: 'POST', headers: { origin: admin, ...headers, ...(corps && { 'content-type': 'application/json' }) },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const utilisateur = 'test-mqtt-restauration', motDePasse = 'Mot de passe fictif administratif MQTT';
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journal.join('\n'))?.[1];
  assert.equal((await post('installer', { code, utilisateur, motDePasse, confirmationMotDePasse: motDePasse })).status, 200);
  const connexion = await post('connexion', { utilisateur, motDePasse });
  assert.equal(connexion.status, 200);
  const session = { cookie: connexion.headers.get('set-cookie').split(';')[0], 'x-csrf': (await connexion.json()).csrf };
  const source = creerCoffre({ dossier: join(labo, 'source'), env: {} });
  source.materielAtelier3d.ecrire(materielMqttFictif);
  const phrase = 'Phrase fictive pour la restauration concurrente';
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const corps = { archive, phrase, motDePasse };
  const avant = await post('prive/coffre/apercu', corps, session);
  assert.equal(avant.status, 200);
  const { empreinte } = await avant.json();
  const installation = post('prive/atelier3d/certificats', null, session);
  try {
    let enCours = false;
    for (let essai = 0; essai < 50 && !enCours; essai++) {
      const statut = await fetch(admin + route + 'certificats', { headers: session });
      enCours = (await statut.json()).en_cours;
      if (!enCours) await new Promise(ok => setTimeout(ok, 10));
    }
    assert.equal(enCours, true);
    assert.equal((await post('prive/coffre/importer', { ...corps, empreinte }, session)).status, 200);
  } finally { await writeFile(validation, '', { mode: 0o600 }); }
  const resultat = await installation;
  const restaure = creerCoffre({ dossier: dossierDonnees, env: {}, lectureStricte: true }).materielAtelier3d.relire();
  assert.equal(restaure.profil.sha256, materielMqttFictif.profil.sha256);
  assert.equal(resultat.status, 409);
});

test('le canal MQTT suit l’activation et la désactivation de l’Atelier à chaud', async t => {
  const { admin, headers, csrf, dossierDonnees } = await demarrer(t, {
    initialiser: dossier => writeFile(join(dossier, 'modules-catalogue.json'),
      JSON.stringify({ version: 1, rev: 1, installes: [], desactives: ['atelier3d'] })),
  });
  const chemin = socketInstallation(dossierDonnees);
  const changer = action => fetch(admin + '/admin/api/prive/catalogue-apps/atelier3d/' + action, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' }, body: '{}',
  });
  await assert.rejects(lstat(chemin), { code: 'ENOENT' });
  const actif = await changer('activer');
  assert.equal(actif.status, 200);
  assert.equal((await actif.json()).app.statut, 'active');
  assert.equal((await lstat(chemin)).isSocket(), true);
  assert.equal((await changer('desactiver')).status, 200);
  await assert.rejects(lstat(chemin), { code: 'ENOENT' });
  assert.equal((await changer('activer')).status, 200);
  assert.equal((await lstat(chemin)).isSocket(), true);
});

test('le Journal signale les droits trop ouverts et le profil historique est repris au démarrage suivant', async t => {
  const profil = JSON.stringify({ app_secret: 'profil-totalement-fictif' });
  const dossier = await mkdtemp(join(tmpdir(), 'atelier-diagnostic-mqtt-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const atelier = join(dossier, 'atelier3d');
  const historique = join(atelier, 'private/vendor/client.json');
  await mkdir(join(atelier, 'private/vendor'), { recursive: true, mode: 0o700 });
  await writeFile(historique, profil, { mode: 0o600 });
  for (const mode of [0o775, 0o700]) {
    await t.test(mode.toString(8), async t => {
      await chmod(atelier, mode);
      const logs = [];
      const { admin, publique, headers } = await demarrer(t, { dossier, journal: ligne => logs.push(ligne) });
      assert.equal((await fetch(admin + '/health')).status, 200);
      const statut = await fetch(admin + route + 'certificats', { headers });
      assert.equal(statut.status, 200);
      assert.equal(statut.headers.get('Cache-Control'), 'private, no-store');
      const journal = '/admin/api/prive/journal-connexions';
      assert.equal((await fetch(publique + journal, { headers })).status, 404);
      assert.equal((await fetch(admin + journal)).status, 401);
      const vueJournal = await fetch(admin + journal, { headers });
      assert.equal(vueJournal.status, 200);
      const diagnostics = (await vueJournal.json()).diagnostics;
      const coffre = creerCoffre({ dossier, env: {}, lectureStricte: true }).materielAtelier3d;
      const avertissements = logs.filter(ligne => ligne.startsWith('[atelier3d]'));
      if (mode === 0o775) {
        assert.deepEqual(await statut.json(), { installee_le: null, en_cours: false, etat: 'a_reinstaller', cause: 'droits_dossier' });
        assert.deepEqual(diagnostics, { atelier3d: 'droits_dossier' });
        assert.deepEqual(avertissements, ['[atelier3d] Droits du dossier trop ouverts. Matériel MQTT historique non repris.']);
        assert.equal(await readFile(historique, 'utf8'), profil);
        assert.equal((await lstat(historique)).mode & 0o777, 0o600);
        assert.equal(coffre.relire(), null);
      } else {
        assert.deepEqual(await statut.json(), { installee_le: null, en_cours: false });
        assert.equal(diagnostics, undefined);
        assert.deepEqual(avertissements, []);
        const repris = coffre.relire();
        assert.equal(repris.mqtt, null);
        assert.equal(Buffer.from(repris.profil.base64, 'base64').toString('utf8'), profil);
        await assert.rejects(lstat(historique), { code: 'ENOENT' });
      }
    });
  }
});

test('les montages MQTT configurés se consultent et restent hors de l’installation web', async t => {
  const mqtt = await mkdtemp(join(tmpdir(), 'nx-certificats-montes-'));
  t.after(() => rm(mqtt, { recursive: true, force: true }));
  for (const nom of ['ca.crt', 'client.crt', 'client.key']) {
    await writeFile(join(mqtt, 'anycubic_mqqt_tls_' + nom), 'donnee-fictive');
  }
  const profil = join(mqtt, 'client.json');
  await writeFile(profil, JSON.stringify({ app_secret: 'profil-fictif-monte' }), { mode: 0o600 });
  for (const clientMonte of [false, true]) {
    await t.test(clientMonte ? 'deux montages externes' : 'profil encore géré', async t => {
      const { admin, headers, csrf } = await demarrer(t, {
        env: { ANYCUBIC_MQTT_DIR: mqtt, ...(clientMonte && { ANYCUBIC_CLIENT_FILE: profil }) },
        async initialiser(dossier) {
          const atelier = join(dossier, 'atelier3d');
          await mkdir(atelier);
          await chmod(atelier, 0o775);
          if (!clientMonte) {
            const vendor = join(atelier, 'private/vendor');
            await mkdir(vendor, { recursive: true, mode: 0o700 });
            await cp(profil, join(vendor, 'client.json'));
          }
        },
      });
      const url = admin + route + 'certificats';
      const etat = await fetch(url, { headers }).then(r => r.json());
      assert.ok(Number.isFinite(Date.parse(etat.installee_le)));
      const journal = await fetch(admin + '/admin/api/prive/journal-connexions', { headers }).then(r => r.json());
      assert.deepEqual(journal.diagnostics, clientMonte ? undefined : { atelier3d: 'droits_dossier' });
      assert.equal((await fetch(url, {
        method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf },
      })).status, 409);
    });
  }
  assert.equal(await readFile(join(mqtt, 'anycubic_mqqt_tls_client.key'), 'utf8'), 'donnee-fictive');
});
