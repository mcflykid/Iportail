import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cacheSource } from '../server/sources/commun.js';
import { creerApplication } from './serveur-fixture.mjs';

test('fermer() attend la collecte en vol et ne laisse aucune écriture après son retour', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-fermeture-'));
  const marqueur = join(dossier, 'ecriture.txt');
  t.after(() => rm(dossier, { recursive: true, force: true }));

  let liberer, ecritures = 0;
  const lire = cacheSource(async () => {
    await new Promise((resoudre) => { liberer = resoudre; });
    await writeFile(marqueur, 'relevé');
    ecritures++;
    return { etat: 'ok' };
  }, null, { duree: 0 });

  const application = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout' }, journal() {} });
  const lecture = lire();
  await new Promise((resoudre) => setImmediate(resoudre));
  const fermeture = application.fermer();
  liberer();
  await lecture;
  await fermeture;

  assert.equal(ecritures, 1);
  assert.equal(await readFile(marqueur, 'utf8'), 'relevé');
  // Aucune nouvelle collecte n'est lancée après la fermeture, et aucune écriture ne survient plus tard.
  await assert.rejects(lire(), { statut: 503 });
  await new Promise((resoudre) => setTimeout(resoudre, 100));
  assert.equal(ecritures, 1);
  assert.equal(await readFile(marqueur, 'utf8'), 'relevé');
});
