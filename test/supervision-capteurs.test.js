import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { lireCourbe } from '../server/notifications.js';
import { lireCapteursHwmon } from '../server/supervision/hwmon.js';
import { mesuresValides } from '../server/supervision/index.js';
import { PAS } from '../server/supervision/stockage.js';

test('capteurs hwmon : plafond, identité stable, zéro et trous dans les courbes', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'supervision-capteurs-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const classe = join(racine, 'class/hwmon');
  const puce = join(racine, 'devices/fictive/hwmon');
  const initial = join(puce, 'hwmon1');
  const renumerote = join(puce, 'hwmon7');
  await mkdir(classe, { recursive: true });
  await mkdir(initial, { recursive: true });
  await symlink('../../devices/fictive/hwmon/hwmon1', join(classe, 'hwmon1'));
  await writeFile(join(initial, 'name'), 'fictive\n');
  await writeFile(join(initial, 'temp1_label'), 'Zone froide\n');
  await writeFile(join(initial, 'temp1_input'), '0\n');
  await writeFile(join(initial, 'temp2_input'), '-12000\n');
  for (let i = 3; i <= 20; i++) await writeFile(join(initial, `temp${i}_input`), '26000\n');

  const collecter = async () => mesuresValides({ hwmon: await lireCapteursHwmon(racine) });
  const date = 6000 * PAS;
  const avant = await collecter();
  assert.equal(Object.keys(avant.hwmon).length, 16);
  await rename(initial, renumerote);
  await rm(join(classe, 'hwmon1'));
  await symlink('../../devices/fictive/hwmon/hwmon7', join(classe, 'hwmon7'));
  await writeFile(join(renumerote, 'temp1_input'), 'inconnu\n');
  const absent = await collecter();
  await writeFile(join(renumerote, 'temp1_input'), '42000\n');
  const apres = await collecter();
  assert.deepEqual(Object.keys(apres.hwmon), Object.keys(avant.hwmon));

  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE mesures (date INTEGER PRIMARY KEY, valeurs TEXT)');
  const ajouter = db.prepare('INSERT INTO mesures VALUES (?, ?)');
  [avant, absent, apres].forEach((mesures, i) => ajouter.run(date + (i - 2) * PAS, JSON.stringify(mesures)));
  const courbe = lireCourbe(db, 'capteurs', '24h', date);
  const zone = courbe.series.findIndex(({ nom }) => nom === 'fictive · Zone froide');
  const autre = courbe.series.findIndex(({ nom }) => nom === 'fictive · Sonde 2');
  assert.deepEqual(courbe.points.slice(-3).map(({ valeurs }) => valeurs[zone]), [0, null, 42]);
  assert.equal(courbe.points.at(-1).valeurs[autre], -12);
  for (const fenetre of ['7j', '30j']) {
    assert.equal(lireCourbe(db, 'capteurs', fenetre, date).series.length, 16);
  }
  db.exec('DELETE FROM mesures');
  assert.deepEqual(lireCourbe(db, 'capteurs', '24h', date).series, []);
});
