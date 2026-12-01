import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cheminsDonnees, dossierDonneesConfigure } from '../server/chemins-donnees.js';

test('la résolution garde les chemins relatifs et n’exige pas que le volume existe', () => {
  const racine = './volume-fictif/non-cree';
  const chemins = cheminsDonnees(racine);
  assert.equal(chemins.disposition, 'volume-fictif/non-cree/disposition.json');
  assert.equal(chemins.actualitesBase, 'volume-fictif/non-cree/actualites/actualites.sqlite');
  assert.equal(chemins.maisonAllumage, 'volume-fictif/non-cree/maison/allumage.json');
  assert.equal(chemins.atelierMqtt, 'volume-fictif/non-cree/atelier3d/private/vendor/mqtt');
  assert.equal(cheminsDonnees('/volume-fictif').coffreCle, '/volume-fictif/coffre.cle');
});

test('la valeur configurée est utilisée telle quelle et les outils gardent leur repli', () => {
  assert.equal(dossierDonneesConfigure({ DATA_DIR: './volume-fictif' }), './volume-fictif');
  assert.equal(dossierDonneesConfigure({ DATA_DIR: '' }, '/donnees'), '/donnees');
  assert.equal(dossierDonneesConfigure({}, null), null);
  assert.ok(dossierDonneesConfigure({}).endsWith('/data/runtime'));
});
