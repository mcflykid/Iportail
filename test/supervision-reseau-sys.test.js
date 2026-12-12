import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { creerCollecteur } from '../server/supervision/index.js';
import { creerLecteurStatistiquesReseau, trouverStatistiquesReseau } from '../server/supervision/reseau-sys.js';

async function bac(t) {
  const racine = await mkdtemp(join(tmpdir(), 'portail-reseau-sys-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  return racine;
}

async function ecrire(racine, chemin, texte) {
  const fichier = join(racine, chemin);
  await mkdir(dirname(fichier), { recursive: true });
  await writeFile(fichier, texte);
}

const CARTE = 'devices/pci0000:00/0000:00:1c.0/0000:01:00.0/net/eth0/statistics';

async function compteurs(sys, rx, tx) {
  await ecrire(sys, `${CARTE}/rx_bytes`, `${rx}\n`);
  await ecrire(sys, `${CARTE}/tx_bytes`, `${tx}\n`);
}

test('réseau hôte : débits lus dans /sys sans fichier /proc/net/dev', async (t) => {
  const racine = await bac(t);
  const sys = join(racine, 'sys-hote');
  await Promise.all([
    ecrire(racine, 'proc/stat', 'cpu 100 0 0 200 0 0 0 0\n'),
    ecrire(racine, 'proc/uptime', '500 0\n'),
    compteurs(sys, 10_000, 20_000),
  ]);
  const lire = creerCollecteur({ racine, racineSys: sys, interfaceReseau: 'eth0' });
  await lire(1000);
  await Promise.all([ecrire(racine, 'proc/uptime', '510 0\n'), compteurs(sys, 11_000, 20_500)]);
  const mesures = await lire(11_000);
  assert.equal(mesures.reception, 100);
  assert.equal(mesures.emission, 50);
});

test('réseau hôte : repli sur /proc/net/dev quand /sys ne connaît pas l’interface', async (t) => {
  const racine = await bac(t);
  const sys = join(racine, 'sys-vide');
  await mkdir(join(sys, 'devices'), { recursive: true });
  const etat = async (rx, tx, uptime) => Promise.all([
    ecrire(racine, 'proc/net/dev', `eth0: ${rx} 0 0 0 0 0 0 0 ${tx} 0 0 0 0 0 0 0\n`),
    ecrire(racine, 'proc/uptime', `${uptime} 0\n`),
  ]);
  await etat(1000, 1000, 100);
  const lire = creerCollecteur({ racine, racineSys: sys, interfaceReseau: 'eth0' });
  await lire(1000);
  await etat(3000, 2000, 110);
  const mesures = await lire(11_000);
  assert.equal(mesures.reception, 200);
  assert.equal(mesures.emission, 100);
});

test('réseau hôte : sans interface ni compteur, mesures nulles et aucune erreur', async (t) => {
  const racine = await bac(t);
  const lire = creerCollecteur({ racine, racineSys: join(racine, 'absent'), interfaceReseau: 'eth0' });
  await lire(1000);
  const mesures = await lire(11_000);
  assert.equal(mesures.reception, null);
  assert.equal(mesures.emission, null);
});

test('réseau hôte : noms refusés et liens symboliques jamais suivis', async (t) => {
  const racine = await bac(t);
  const sys = join(racine, 'sys');
  const dehors = join(racine, 'dehors');
  await ecrire(dehors, 'net/eth0/statistics/rx_bytes', '1\n');
  await mkdir(join(sys, 'devices'), { recursive: true });
  await symlink(dehors, join(sys, 'devices', 'lien'));
  assert.equal(await trouverStatistiquesReseau(sys, 'eth0'), null);
  for (const nom of ['../eth0', 'eth0/x', '', '.', 'a'.repeat(16), undefined]) {
    assert.equal(await trouverStatistiquesReseau(sys, nom), null, String(nom));
  }
  assert.equal(await trouverStatistiquesReseau(null, 'eth0'), null);
});

test('réseau hôte : dossier trouvé gardé, nouvel essai après 5 minutes seulement', async (t) => {
  const sys = join(await bac(t), 'sys');
  await mkdir(join(sys, 'devices'), { recursive: true });
  let maintenant = 0;
  const dossier = creerLecteurStatistiquesReseau(sys, 'eth0', () => maintenant);
  assert.equal(await dossier(), null);
  await compteurs(sys, 1, 1);
  maintenant = 299_000;
  assert.equal(await dossier(), null);
  maintenant = 300_000;
  assert.equal(await dossier(), join(sys, CARTE));
});

test('modèle de compose : plus de montage de /proc/1/net/dev, /sys/devices en lecture seule', async () => {
  const modele = await readFile(new URL('../deploiement/options/compose.supervision-hote.yaml', import.meta.url), 'utf8');
  const lignes = modele.split('\n').filter((l) => !l.trim().startsWith('#'));
  assert.ok(!lignes.some((l) => l.includes('/proc/1/net') || l.includes('/proc/net')), 'montage /proc réseau refusé par les noyaux récents');
  assert.ok(lignes.some((l) => l.trim() === '- /sys/devices:/lecture/sys/devices:ro'));
});
