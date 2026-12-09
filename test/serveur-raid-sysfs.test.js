import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerCarteNexus } from '../server/prive/sources/serveurs.js';

// Arborescence fictive : seul /sys/block est monté, comme avec l'option « mesures de l'hôte » (#815).
async function carte(grappes, { sys = true } = {}) {
  const racine = await mkdtemp(join(tmpdir(), 'raid-'));
  try {
    if (sys) await mkdir(join(racine, 'block'), { recursive: true });
    for (const [nom, attributs] of Object.entries(grappes)) {
      await mkdir(join(racine, 'block', nom, 'md'), { recursive: true });
      await Promise.all(Object.entries(attributs).map(([a, v]) => writeFile(join(racine, 'block', nom, 'md', a), v + '\n')));
    }
    const d = await creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: racine })();
    const m = (l) => d.mesures.find((x) => x.libelle === l);
    return { raid: m('RAID'), reconstruction: m('Reconst.').valeur, manques: d.manques };
  } finally { await rm(racine, { recursive: true, force: true }); }
}
const saine = { level: 'raid1', degraded: '0', sync_action: 'idle', sync_completed: 'none' };

test('grappe saine lue dans /sys/block', async () => {
  const d = await carte({ md0: saine, md127: { level: 'raid0' } });
  assert.deepEqual([d.raid.valeur, d.raid.etat, d.manques.raid], ['Normal', 'ok', null]);
});

test('grappe dégradée ou en reconstruction', async () => {
  assert.equal((await carte({ md0: saine, md1: { ...saine, degraded: '1' } })).raid.etat, 'erreur');
  const enCours = await carte({ md0: { ...saine, sync_action: 'resync', sync_completed: '250 / 1000' } });
  assert.deepEqual([enCours.raid.etat, enCours.reconstruction], ['attention', 25]);
  const deux = await carte({ md2: { ...saine, sync_action: 'resync', sync_completed: '800 / 1000' },
    md3: { ...saine, sync_action: 'recover', sync_completed: '200 / 1000' } });
  assert.equal(deux.reconstruction, 20, 'la moins avancée');
  // Une vérification périodique n'est pas une reconstruction.
  assert.equal((await carte({ md0: { ...saine, sync_action: 'check', sync_completed: '1 / 2' } })).raid.etat, 'ok');
});

test('sans grappe ou sans montage, la carte dit ce qui manque', async () => {
  const sans = await carte({});
  assert.deepEqual([sans.raid.etat, sans.manques.raid, sans.manques.volumes], ['inconnu', 'aucune', true]);
  assert.equal((await carte({}, { sys: false })).manques.raid, 'non-lu');
});
