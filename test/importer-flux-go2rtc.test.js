import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stderrSansAvertissementSqlite } from './fixtures/stderr-node.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerApplication } from './serveur-fixture.mjs';

const outil = fileURLToPath(new URL('../outils/importer-flux-go2rtc.mjs', import.meta.url));
const prive = 'rtsp://usager-fictif:mdp-fictif@192.168.42.2:554/flux-fictif';
const ipv6 = 'rtsp://autre-fictif:secret-fictif@[fd00::42]/video';
const sensibles = /rtsp:\/\/|usager-fictif|mdp-fictif|192\.168\.42\.2|flux-fictif|secret-fictif|fd00::42|fichier-confidentiel/;

async function preparer(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-import-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'fichier-confidentiel.yaml');
  const journal = [];
  const creer = () => creerCoffre({ dossier, env: {}, journal: (m) => journal.push(m),
    variablesAutorisees: ['CAMERA_CHAMBRE_RTSP', 'CAMERA_ENTREE_RTSP'] });
  const lancer = () => spawnSync(process.execPath, [outil, fichier], {
    env: { DATA_DIR: dossier, ROLE: 'unique' }, encoding: 'utf8', timeout: 3000,
  });
  return { dossier, fichier, journal, creer, lancer };
}

test('importe les flux dans le coffre et découvre les caméras après redémarrage sans variable par caméra', async (t) => {
  const { dossier, fichier, journal, creer, lancer } = await preparer(t);
  creer().ecrire('PLEX_TOKEN', 'valeur-existante');
  await writeFile(fichier, `api:\n  listen: ":1984"\nstreams: # caméras\n  chambre: "${prive}"\n  entree:\n    - '${ipv6}' # commentaire\n`);
  const resultat = lancer();
  assert.equal(resultat.status, 0);
  assert.equal(resultat.stdout, 'chambre\nentree\n2 flux importés\n');
  assert.equal(stderrSansAvertissementSqlite(resultat), '');
  assert.doesNotMatch(resultat.stdout + resultat.stderr, sensibles);
  assert.doesNotMatch(await readFile(join(dossier, 'coffre.json'), 'utf8'), sensibles);
  for (const nom of ['coffre.cle', 'coffre.json']) assert.equal((await stat(join(dossier, nom))).mode & 0o777, 0o600);
  const coffre = creer();
  assert.ok(coffre.lire('CAMERA_CHAMBRE_RTSP') === prive);
  assert.ok(coffre.lire('CAMERA_ENTREE_RTSP') === ipv6);
  assert.equal(coffre.lire('PLEX_TOKEN'), 'valeur-existante');
  let flux;
  const app = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'unique', GO2RTC_EMBARQUE: '1' },
    journal: (m) => journal.push(m), sources: {}, creerGo2rtc({ cameras, coffre }) {
      flux = cameras.filter((nom) => coffre.existe('CAMERA_' + nom.toUpperCase() + '_RTSP'));
      return null;
    } });
  app.admin.emit('listening');
  t.after(() => app.arreterCamera());
  await new Promise(setImmediate);
  assert.deepEqual(flux, ['chambre', 'entree']);
  assert.deepEqual(journal.filter((m) => sensibles.test(m)), []);
});

test('refuse un lot invalide sans afficher les données ni modifier le coffre', async (t) => {
  const { dossier, fichier, journal, creer, lancer } = await preparer(t);
  creer().ecrire('PLEX_TOKEN', 'valeur-existante');
  const fichierCoffre = join(dossier, 'coffre.json');
  const avant = await readFile(fichierCoffre);
  for (const flux of ['http://192.168.42.2/flux-fictif', 'rtsps://192.168.42.2/flux-fictif',
    'rtsp://usager-fictif@8.8.8.8/flux-fictif', 'rtsp://usager-fictif@camera.example/flux-fictif',
    'rtsp://[::ffff:192.168.42.2]/flux-fictif', 'rtsp://[fc::]/flux-fictif', 'rtsp://127.0.0.1/flux-fictif',
    prive + '#option-fictive', '\n    - ' + prive + '\n    - ' + ipv6]) {
    await writeFile(fichier, `streams:\n  chambre: ${prive}\n  entree: ${flux}\n`);
    const resultat = lancer();
    assert.equal(resultat.status, 1);
    assert.equal(resultat.stdout, '');
    assert.equal(stderrSansAvertissementSqlite(resultat), 'Import du flux go2rtc refusé.\n');
    assert.doesNotMatch(resultat.stdout + resultat.stderr, sensibles);
    assert.deepEqual(await readFile(fichierCoffre), avant);
  }
  await writeFile(fichierCoffre, 'coffre illisible ' + prive);
  await writeFile(fichier, `streams:\n  chambre: ${prive}\n`);
  const resultat = lancer();
  assert.equal(resultat.status, 1);
  assert.equal(resultat.stdout, '');
  assert.equal(stderrSansAvertissementSqlite(resultat), 'Import du flux go2rtc refusé.\n');
  assert.doesNotMatch(resultat.stdout + resultat.stderr, sensibles);
  assert.ok((await readFile(fichierCoffre, 'utf8')) === 'coffre illisible ' + prive);
  assert.deepEqual(journal, []);
});
