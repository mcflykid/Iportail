import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { servirRessourceFreebox } from './freebox-ressources.mjs';

test('la recette Freebox sert le module d’historique importé par la mémoire des widgets', () => {
  let reponse;
  const trouve = servirRessourceFreebox({ url: '/app/historique-courbes.js' }, {
    writeHead(statut, entetes) { reponse = { statut, entetes }; },
    end(corps) { reponse.corps = corps; },
  });
  assert.equal(trouve, true, 'la route ne doit pas retomber sur le 404 de la recette');
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['content-type'], 'text/javascript');
  assert.deepEqual(reponse.corps, readFileSync(new URL('../../../web/public/historique-courbes.js', import.meta.url)));
});
