import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { cheminFond, projectionPublique, valider } from '../server/disposition.js';

import { creerApplication } from './serveur-fixture.mjs';

const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const ardoise = '/assets/fond/ardoise.webp';
const anciens = ['fond.webp', 'fond.jpg', 'accueil.jpg', 'aquarelle-petales.jpg',
  'crepuscule-silhouette.jpg', 'papillon-marguerite.jpg', 'vagues.svg'];

test('les anciens fonds retirés et leurs replis pointent vers Ardoise', () => {
  for (const nom of anciens) assert.equal(cheminFond('/assets/fond/' + nom), ardoise, nom);
  assert.equal(cheminFond('/assets/fond/fond.jpg?v=0123456789abcdef'), ardoise);
  assert.equal(cheminFond('/assets/fond/fond.jpg?autre=1'), null);
  for (const garde of ['ardoise.webp', 'prive.jpg', 'prive.svg', 'lagon.webp']) {
    assert.equal(cheminFond('/assets/fond/' + garde), '/assets/fond/' + garde);
  }
});

test('la migration du fond s’applique à toutes les pages et profils de la disposition publique et privée', () => {
  for (const nom of anciens) {
    const d = defaut();
    d.reglages.fond = { mode: 'image', chemin: '/assets/fond/' + nom, repli: '/assets/fond/fond.jpg', x: 20, y: 80, flou: 43 };
    const attendu = structuredClone(d);
    attendu.reglages.fond.chemin = ardoise;
    attendu.reglages.fond.repli = ardoise;
    const migree = valider(d, { lectureHistorique: true });
    assert.equal(migree.ok, true, migree.erreurs?.join(', '));
    assert.deepEqual(migree, valider(attendu, { lectureHistorique: true }));
    assert.deepEqual(valider(migree.disposition).disposition, migree.disposition);
    assert.deepEqual(projectionPublique(migree.disposition).reglages.fond, attendu.reglages.fond);
  }
});

test('le format historique et le fond uniquement cité en repli migrent sans affecter une autre image', () => {
  const d = defaut();
  d.reglages.fond = '/assets/fond/fond.webp';
  d.reglages.fondRepli = '/assets/fond/accueil.jpg';
  assert.deepEqual(valider(d).disposition.reglages.fond,
    { mode: 'image', chemin: ardoise, repli: ardoise, x: 50, y: 50, flou: 0 });
  d.reglages.fond = '/assets/fond/lagon.webp';
  assert.equal(valider(d).disposition.reglages.fond.chemin, d.reglages.fond);
  assert.equal(valider(d).disposition.reglages.fond.repli, ardoise);
});

test('le serveur public charge une ancienne disposition et sert son fond Ardoise', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'fonds-retires-public-'));
  const d = defaut();
  d.reglages.fond = '/assets/fond/accueil.jpg';
  d.reglages.fondRepli = '/assets/fond/fond.jpg';
  writeFileSync(join(dossier, 'disposition.json'), JSON.stringify(d));
  const { publique } = creerApplication({ role: 'public', dossierDonnees: dossier, env: {}, journal() {} });
  try {
    publique.listen(0, '127.0.0.1');
    await once(publique, 'listening');
    const origine = 'http://127.0.0.1:' + publique.address().port;
    const rep = await fetch(origine + '/api/disposition');
    assert.equal(rep.status, 200);
    const fond = (await rep.json()).reglages.fond;
    assert.equal(fond.chemin, ardoise);
    assert.equal(fond.repli, ardoise);
    const image = await fetch(origine + fond.chemin);
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type'), /^image\/webp/);
    await image.arrayBuffer();
  } finally {
    publique.closeAllConnections();
    await new Promise((ok) => publique.close(ok));
    rmSync(dossier, { recursive: true, force: true });
  }
});
