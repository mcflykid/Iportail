import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { cheminFond, valider } from '../server/disposition.js';

const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));

test('un fond livré puis retiré est remplacé par le fond à la maison sur l\'île', () => {
  for (const nom of ['aquarelle-petales.jpg', 'crepuscule-silhouette.jpg', 'papillon-marguerite.jpg', 'vagues.svg']) {
    assert.equal(cheminFond('/assets/fond/' + nom), '/assets/fond/accueil.jpg', nom);
  }
  for (const garde of ['accueil.jpg', 'fond.jpg', 'prive.jpg']) assert.equal(cheminFond('/assets/fond/' + garde), '/assets/fond/' + garde);
});

test('une disposition enregistrée avec un fond retiré se relit avec un fond qui existe', () => {
  const d = defaut();
  d.reglages.fond = '/assets/fond/crepuscule-silhouette.jpg';
  d.reglages.fondRepli = '/assets/fond/vagues.svg';
  const v = valider(d);
  assert.equal(v.ok, true, v.erreurs?.join(', '));
  assert.equal(v.disposition.reglages.fond.chemin, '/assets/fond/accueil.jpg');
  assert.equal(v.disposition.reglages.fond.repli, '/assets/fond/accueil.jpg');
});
