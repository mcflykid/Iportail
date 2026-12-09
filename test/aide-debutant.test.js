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

test('l’aide SMART nomme l’action et renvoie à sa section du guide', async () => {
  const { AIDE_SMART } = await import('../modules/serveur/portail/serveur-modele.js');
  assert.match(AIDE_SMART.texte, /IPORTAIL_SMART=1/);
  assert.match(AIDE_SMART.texte, /compose\.smart\.yaml/);
  assert.ok(ancres.has(AIDE_SMART.guide.split('docs/debutant.md')[1]), AIDE_SMART.guide);
  assert.match(guide, /IPORTAIL_SMART=1/);
});

test('le guide a une page par option : volumes, SMART, Docker, adresses, HomeKit, compose', () => {
  for (const section of ['mesurer-lespace-dun-volume', 'lire-la-santé-smart-des-disques', 'lire-docker-conteneurs']) {
    assert.ok(ancres.has('#' + section), section);
  }
});

test('les messages HomeKit qui demandent une action sur le serveur renvoient à une section existante', () => {
  const source = readFileSync(new URL('../modules/maison/portail/maison-homekit.js', import.meta.url), 'utf8');
  const apple = readFileSync(new URL('../docs/apple-maison.md', import.meta.url), 'utf8');
  const ancreApple = new Set([...apple.matchAll(/^## (.+)$/gm)].map(([, titre]) => ancre(titre)));
  assert.ok(ancres.has(source.match(/debutant\.md(#[^']+)'/)[1]), 'HomeKit → debutant.md');
  assert.ok(ancreApple.has(source.match(/apple-maison\.md(#[^']+)'/)[1]), 'caméras → apple-maison.md');
  assert.match(source, /CAMERA_<NOM>_RTSP/);
});
