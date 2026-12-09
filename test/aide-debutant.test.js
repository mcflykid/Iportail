// #870 : les aides pour débutants pointent vers une section réelle du guide, avec une action concrète.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AIDE_VOLUMES } from '../modules/serveur/portail/serveur-modele.js';

const guide = readFileSync(new URL('../docs/debutant.md', import.meta.url), 'utf8');
const ancre = (titre) => '#' + titre.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-');
const ancres = new Set([...guide.matchAll(/^## (.+)$/gm)].map(([, titre]) => ancre(titre)));

test('l’aide du Stockage vide donne une action, un exemple fictif et la raison du dossier vide', () => {
  const texte = [AIDE_VOLUMES.titre, ...AIDE_VOLUMES.etapes, AIDE_VOLUMES.exemple, ...AIDE_VOLUMES.pourquoi].join('\n');
  assert.match(texte, /dossier vide/);
  assert.match(texte, /\/lecture\/supervision\/volumes\//);
  assert.match(texte, /lecture seule \(:ro\)/);
  assert.match(AIDE_VOLUMES.exemple, /:\/lecture\/supervision\/volumes\/data:ro$/);
  assert.match(AIDE_VOLUMES.pourquoi.join(' '), /sans voir vos fichiers/);
  assert.match(guide, /iportail-mesure:\/lecture\/supervision\/volumes\/data:ro/);
});

test('le lien de l’aide mène à une section existante du guide pour débutants', () => {
  const [, fragment] = AIDE_VOLUMES.guide.split('docs/debutant.md');
  assert.ok(ancres.has(fragment), fragment);
  for (const section of ['donner-ladresse-dun-service', 'utiliser-homekit-avec-un-service-sur-le-même-serveur', 'mettre-à-jour-le-compose']) {
    assert.ok(ancres.has('#' + section), section);
  }
});
