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
  // Une grappe saine l’est quels que soient son niveau et son nombre de membres (#825).
  let tour = 3;
  const releve = async (ligne, compte) => {
    await ecrire('proc/mdstat', `md0 : ${ligne}\n      100 blocks ${compte}\n`);
    const { raidAnomalie, raidDegrades } = await collecter(tour++);
    return [raidAnomalie, raidDegrades];
  };
  for (const [niveau, membres] of [['raid1', 2], ['raid5', 4], ['raid6', 5], ['raid10', 4], ['raid5', 7]]) {
    const sain = `[${membres}/${membres}] [${'U'.repeat(membres)}]`;
    const degrade = `[${membres}/${membres - 1}] [${'U'.repeat(membres - 1)}_]`;
    assert.deepEqual(await releve(`active ${niveau} sda[0]`, sain), [0, 0], `${niveau} sain`);
    assert.deepEqual(await releve(`active ${niveau} sda[0]`, degrade), [1, 1], `${niveau} dégradé`);
  }
  assert.deepEqual(await releve('active (auto-read-only) raid1 sda[0]', '[2/2] [UU]'), [0, 0], 'lecture seule automatique');
  assert.deepEqual(await releve('inactive raid5 sda[0]', '[4/4] [UUUU]'), [1, 0], 'grappe arrêtée');

  // Les données ne sont pas forcément sur md0 : toutes les grappes comptent.
  const grappes = async (...liste) => {
    await ecrire('proc/mdstat', 'Personalities : [raid1] [raid5]\n' + liste.map(([nom, compte, suite = '', etat = 'active raid1']) =>
      `${nom} : ${etat} sda[0]\n      100 blocks ${compte}\n${suite}\n`).join('') + 'unused devices: <none>\n');
    const m = await collecter(tour++);
    return [m.raidAnomalie, m.raidDegrades, m.raidReconstruction];
  };
  const md0 = ['md0', '[2/2] [UU]'], md1 = ['md1', '[2/2] [UU]'];
  assert.deepEqual(await grappes(md0, md1, ['md2', '[4/3] [UUU_]']), [1, 1, null], 'volume de données dégradé');
  assert.deepEqual(await grappes(md0, md1, ['md2', '[4/4] [UUUU]'], ['md3', '[2/2] [UU]']), [0, 0, null], 'deux volumes sains');
  assert.deepEqual(await grappes(md0, ['md2', '[4/4] [UUUU]'], ['md3', '[2/1] [U_]']), [1, 1, null], 'second volume dégradé');
  assert.deepEqual(await grappes(md0, ['md2', '[4/3] [UUU_]', '      [=>...]  recovery = 41.5% (1/2)'],
    ['md3', '[2/2] [UU]', '      resync = 80.0% (4/5)']), [1, 1, 41.5], 'reconstruction avec pourcentage');
  assert.deepEqual(await grappes(md0, ['md2', '', '', 'active raid0']), [0, 0, null], 'RAID 0 sans compte');
  assert.deepEqual(await grappes(md0, ['md2', '', '', 'inactive']), [1, null, null], 'volume arrêté');
  const nombreuses = Array.from({ length: 17 }, (_, i) => [`md${i}`, '[2/2] [UU]']);
  assert.deepEqual(await grappes(...nombreuses), [undefined, null, null], 'au-delà de la borne, rien n’est annoncé sain');
});
