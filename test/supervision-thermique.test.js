import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { creerCollecteur } from '../server/supervision/collecte.js';

test('seuils selon la technologie du disque et état RAID durant une conversion', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'nexus-supervision-seuils-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const ecrire = async (rel, texte) => {
    const fichier = join(racine, rel);
    await mkdir(dirname(fichier), { recursive: true });
    await writeFile(fichier, texte);
  };
  for (const [nom, rotatif] of [['sda', '1'], ['sdb', '0'], ['nvme0n1', '0']]) {
    await ecrire('noyau/block/' + nom + '/removable', '0');
    await ecrire('noyau/block/' + nom + '/queue/rotational', rotatif);
  }
  await ecrire('proc/mdstat', 'md0 : active raid6 sda[0]\n      100 blocks [7/6] [UUUUUU_]\n      reshape = 12.5%\n');
  const collecter = creerCollecteur({ racine, racineSys: join(racine, 'noyau') });
  const conversion = await collecter(1);
  assert.equal(conversion.seuil_sda, 55);
  assert.equal(conversion.seuil_sdb, 60);
  assert.equal(conversion.seuil_nvme0n1, 70);
  assert.equal(conversion.raidAnomalie, 0);
  assert.equal(conversion.raidConversion, 1);
  assert.equal(conversion.raidDegrades, 1);
  await ecrire('proc/mdstat', 'md0 : active raid6 sda[0]\n      100 blocks [7/7] [UUUUUUU]\n');
  const termine = await collecter(2);
  assert.equal(termine.raidAnomalie, 0);
  assert.equal(termine.raidConversion, 0);
  await ecrire('proc/mdstat', 'md0 : active raid5 sda[0]\n      100 blocks [7/7] [UUUUUUU]\n');
  const incorrect = await collecter(3);
  assert.equal(incorrect.raidAnomalie, 1);
  assert.equal(incorrect.raidConversion, undefined);
});
