import test from 'node:test';
import assert from 'node:assert/strict';
import { creerCamera } from '../server/prive/sources/camera.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('deux aperçus simultanés partagent la même lecture de la caméra', async () => {
  let appels = 0;
  const lire = creerCamera({ CAMERA_CHAMBRE_URL: 'http://camera.invalid' }, async () => {
    appels++;
    return new Response(Buffer.from([255, 216, 255, 217]), { headers: { 'Content-Type': 'image/jpeg' } });
  });
  const [premiere, seconde] = await Promise.all([lire(), lire()]);
  assert.deepEqual(premiere, seconde);
  assert.equal(appels, 1);
});

test('un aperçu caméra attend le minimum avant un nouvel essai après échec', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  let appels = 0;
  const lire = creerCamera({ CAMERA_CHAMBRE_URL: 'http://camera.invalid' }, async () =>
    ++appels === 1 ? new Response(null, { status: 503 }) : new Response('jpeg de test', { headers: { 'Content-Type': 'image/jpeg' } }));
  await assert.rejects(lire);
  await assert.rejects(lire);
  assert.equal(appels, 1);
  t.mock.timers.tick(15_000);
  assert.equal((await lire()).toString(), 'jpeg de test');
});

test('R1 · les premiers appels observent la même liste', async (t) => {
  const dossierDonnees=await mkdtemp(join(tmpdir(),'nexus-revue-'));
  t.after(()=>rm(dossierDonnees,{recursive:true,force:true}));
  const fichiers={infosPartage:async()=>({nom:'Notes',type:'fichier'})};
  await creerPartages({dossierDonnees,fichiers}).creer({chemin:'notes.txt'});
  const partages=creerPartages({dossierDonnees,fichiers});
  const [a,b]=await Promise.all([partages.lister(),partages.lister()]);
  assert.equal(a.length,b.length);
});
