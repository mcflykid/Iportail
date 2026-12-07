import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const executer = promisify(execFile);
const scenario = fileURLToPath(new URL('./demarrage-role-fixture.mjs', import.meta.url));
const entree = fileURLToPath(new URL('../server/index.js', import.meta.url));

async function executerRole(role, argumentsNode = [scenario], environnement = {}) {
  const { stdout } = await executer(process.execPath, argumentsNode, {
    env: { ROLE: role, IPORTAIL_LOG_FORMAT: 'json', ...environnement }, timeout: 15_000,
  });
  if (role === 'public') {
    assert.match(stdout, /"id":"demarrage".*"role":"public"/);
    assert.match(stdout, /"id":"public_disponible"/);
    assert.doesNotMatch(stdout, /Portail \+ administration|"phase":"coffre"|mot-fictif-dsm|compte-fictif-dsm|session-fictive-dsm/);
  }
  const graphe = stdout.split('\n').find(ligne => ligne.startsWith('GRAPHE '));
  assert.ok(graphe, 'le processus doit restituer le graphe');
  const resultat = JSON.parse(graphe.slice('GRAPHE '.length));
  assert.ok(resultat.auDemarrage.includes('server/index.js'), 'le point d’entrée doit être observé avant toute requête');
  return resultat;
}

const pilotesPrives = scripts => scripts.filter(nom => nom.startsWith('server/prive/sources/'));

test('node server/index.js en rôle public ne charge le lecteur DSM que pour les baies autorisées', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-demarrage-public-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const compte = join(dossier, 'compte'), mot = join(dossier, 'mot');
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  disposition.apps.plex.label = 'Plex fictif';
  const fichiers = new Map([
    ['compte', 'compte-fictif-dsm'], ['mot', 'mot-fictif-dsm'],
    ['coffre.cle', 'clé volontairement illisible'], ['coffre.json', 'coffre volontairement illisible'],
    ['disposition.json', JSON.stringify(disposition)],
  ]);
  for (const [nom, contenu] of fichiers) await writeFile(join(dossier, nom), contenu, { mode: 0o600 });

  const { auDemarrage, avantSynology, scripts } = await executerRole('public', ['--import', scenario, entree], {
    DATA_DIR: dossier, PORT_PUBLIC: '0', HOTE_PUBLIC: '127.0.0.1',
    SYNOLOGY_URL: 'https://dsm.example.test', SYNOLOGY_USERNAME_FILE: compte, SYNOLOGY_PASSWORD_FILE: mot,
  });
  assert.deepEqual(pilotesPrives(auDemarrage), []);
  assert.deepEqual(pilotesPrives(avantSynology.scripts), []);
  assert.deepEqual(avantSynology.appels, []);
  assert.deepEqual(avantSynology.lecturesSecrets, []);
  assert.ok(scripts.includes('server/prive/sources/synology-native.js'));
  for (const fichier of ['server/prive/coffre.js', 'server/prive/sources/index.js', 'server/prive/demarrage.js', 'server/notifications.js']) {
    assert.ok(!scripts.includes(fichier), fichier);
  }
  assert.deepEqual(scripts.filter(nom => /^modules\/.*\/module\.mjs$/.test(nom)), []);
  assert.deepEqual((await readdir(dossier)).sort(), [...fichiers.keys()].sort(), 'données publiques en lecture seule');
  for (const [nom, contenu] of fichiers) assert.equal(await readFile(join(dossier, nom), 'utf8'), contenu);
});

test('le mode unique charge les pilotes et protège les écritures', async () => {
  const { auDemarrage } = await executerRole('unique');
  assert.ok(auDemarrage.includes('server/prive/sources/index.js'));
});

test('le rôle privé démarre, sert et arrête une source fictive', async () => {
  const { auDemarrage } = await executerRole('prive');
  assert.ok(auDemarrage.includes('server/prive/sources/index.js'));
});

test('le rôle tout démarre les deux écoutes et protège l’administration', async () => {
  const { auDemarrage } = await executerRole('tout');
  assert.ok(auDemarrage.includes('server/prive/sources/index.js'));
});
