import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerDisques } from '../server/sources/disques.js';
import { creerCarteNexus } from '../server/prive/sources/serveurs.js';

test('le widget Disques et l’app Serveur jugent la température avec le même seuil (#816)', async () => {
  const racine = await mkdtemp(join(tmpdir(), 'seuil-'));
  try {
    for (const [dev, rotatif, degres] of [['sda', '1', 56], ['sdb', '0', 56], ['sdc', '1', 70]]) {
      const base = join(racine, 'block', dev);
      await mkdir(join(base, 'queue'), { recursive: true });
      await mkdir(join(base, 'device', 'hwmon', 'hwmon0'), { recursive: true });
      await Promise.all([writeFile(join(base, 'removable'), '0'), writeFile(join(base, 'queue', 'rotational'), rotatif),
        writeFile(join(base, 'device', 'hwmon', 'hwmon0', 'temp1_input'), String(degres * 1000))]);
    }
    const widget = (await creerDisques({ DISQUES_SYS: racine }).nexus()).baies.map((b) => b.etat);
    const app = (await creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: racine })()).disques.map((d) => d.etat);
    assert.deepEqual(widget, ['attention', 'ok', 'erreur']);
    assert.deepEqual(app, widget);
  } finally { await rm(racine, { recursive: true, force: true }); }
});
