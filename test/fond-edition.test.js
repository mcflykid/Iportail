import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { projectionPublique, valider } from '../server/disposition.js';
import { creerApplication } from './serveur-fixture.mjs';
import { peintureFond, peindreApercuFond } from '../web/public/affichage.js';

const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
function avecFond(fond) {
  const d = defaut();
  d.reglages.fond = fond;
  return valider(d);
}

test('le format historique migre en mode image avec son repli et son flou en pixels', () => {
  const d = defaut();
  d.reglages.flouFond = 12;
  const resultat = valider(d);
  assert.equal(resultat.ok, true);
  assert.deepEqual(resultat.disposition.reglages.fond, {
    mode: 'image', chemin: '/assets/fond/ardoise.webp', repli: '/assets/fond/ardoise.webp', flou: 50, x: 50, y: 50,
  });
  assert.deepEqual(valider(resultat.disposition).disposition, resultat.disposition);
});

test('la projection publique conserve le fond validé et écarte les champs étrangers', () => {
  for (const mode of ['couleur', 'degrade']) {
    const resultat = avecFond({ mode, couleur: '#DDAACC', couleurFin: '#123456', flou: true, prive: 'donnée étrangère' });
    assert.equal(resultat.ok, true);
    assert.deepEqual(projectionPublique(resultat.disposition).reglages.fond, {
      mode, couleur: '#ddaacc', ...(mode === 'degrade' ? { couleurFin: '#123456' } : {}), flou: 100,
    });
  }
});

test('le fond refuse modes, couleurs, chemins, cadrages et flous hors contrat', () => {
  for (const fond of [null, [], {}, { mode: 'video' }, { mode: 'couleur', couleur: '#fff' },
    { mode: 'degrade', couleur: '#123456' }, { mode: 'image', chemin: 'https://example.org/p.jpg' },
    { mode: 'image', repli: '/fonds/../prive.jpg' }, { mode: 'image', x: -1 },
    { mode: 'image', y: '50' }, { mode: 'image', flou: 101 }, { mode: 'image', flou: '20' }]) {
    assert.equal(avecFond(fond).ok, false, JSON.stringify(fond));
  }
  const resultat = avecFond({ mode: 'image', chemin: '/fonds/0123456789abcdef.webp', x: 15, y: 90, flou: 0 });
  assert.equal(resultat.ok, true);
  assert.equal(resultat.disposition.reglages.fond.y, 90);
});

test('l’aperçu partage le dégradé public et applique le cadrage et assombrit les images publiques', () => {
  const couche = { style: {} };
  const degrade = { mode: 'degrade', couleur: '#234567', couleurFin: '#987654', flou: 50 };
  peindreApercuFond(couche, degrade, { sombre: true, luminosite: .8 });
  assert.equal(couche.style.backgroundImage, peintureFond(degrade));
  assert.equal(couche.style.filter, 'brightness(0.8) blur(12px)');
  assert.equal(couche.style.inset, '-24px');
  const image = { mode: 'image', chemin: '/assets/fond/ardoise.webp', x: 15, y: 90 };
  peindreApercuFond(couche, image, { sombre: true });
  assert.equal(couche.style.backgroundImage, 'url("/assets/fond/ardoise.webp")');
  assert.equal(couche.style.backgroundPosition, '15% 90%');
  assert.equal(couche.style.filter, 'brightness(0.62) blur(0px)');
  peindreApercuFond(couche, image, { sombre: false });
  assert.equal(couche.style.backgroundImage, 'url("/assets/fond/ardoise.webp")');
  peindreApercuFond(couche, { ...image, chemin: '', repli: image.chemin }, { sombre: false });
  assert.equal(couche.style.backgroundImage, 'url("/assets/fond/ardoise.webp")');
});
