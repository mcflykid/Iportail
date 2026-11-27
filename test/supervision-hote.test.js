import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { creerLecteurHoteSupervision } from '../server/supervision/hote.js';

test('exports de l’hôte absents, bornés ou connus, sans chemins ni options dans les résultats', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'nexus-supervision-hote-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const ecrire = async (chemin, texte) => {
    const fichier = join(racine, chemin);
    await mkdir(dirname(fichier), { recursive: true });
    await writeFile(fichier, texte);
  };
  const lecteur = creerLecteurHoteSupervision({ racine, montages: '/mnt/Médias locaux,/mnt/sauvegarde,/mnt/cache,/mnt/cache' });
  assert.deepEqual(await lecteur.lireMontages(), {});
  assert.deepEqual(await lecteur.lireMaintenance(), {});
  assert.equal(await lecteur.lireSystemd(), null);
  await ecrire('proc/mounts', '//machine-factice/partage /mnt/Médias\\040locaux cifs rw 0 0\nnone /mnt/cache xfs rw 0 0\n');
  assert.deepEqual(await lecteur.lireMontages(), { cifs_1: 0, cifs_2: 1, cifs_3: 1 });
  await ecrire('proc/mounts', 'x'.repeat(128 * 1024 + 1));
  assert.deepEqual(await lecteur.lireMontages(), {});
  await ecrire('proc/sys/kernel/osrelease', '6.12.17-linux-factice\n');
  await ecrire('apt/marker', '2026-11-24  09:14:12\n');
  await ecrire('systemd/failed', '2\n');
  const avant = await lecteur.lireMaintenance();
  assert.ok(Number.isSafeInteger(avant.maint_kernel));
  assert.ok(Number.isSafeInteger(avant.maint_apt));
  assert.equal(await lecteur.lireSystemd(), 2);
  await ecrire('apt/marker', '2026-11-24 09:14:13\n');
  const apres = await lecteur.lireMaintenance();
  assert.equal(apres.maint_kernel, avant.maint_kernel);
  assert.notEqual(apres.maint_apt, avant.maint_apt);
  await ecrire('systemd/failed', 'un-nom-factice.service loaded failed\n');
  assert.equal(await lecteur.lireSystemd(), null);
});
