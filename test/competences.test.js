import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fichiersTests } from '../outils/decouvrir-tests.mjs';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');
const groupes = {
  app: 'actualites appletv atelier3d calendrier fichiers freebox horloge hp maison meteo playstation serveur synology xbox guide',
  widget: 'horloge meteo sorties disques medias actualites maison linky appareils serveurs conteneurs graphiques placements historique',
  integration: 'freebox synology ipp lan psn xbox appletv hue aidot linky anycubic go2rtc medias services docker hote discord rss meteo',
  reglage: 'auth journal coffre apps accueil notifications',
  role: 'public prive unique tout frontiere',
};
const attendues = Object.entries(groupes).flatMap(([groupe, ids]) => ids.split(' ').map(id => groupe + '/' + id));
const lignes = () => lire('docs/matrice-competences.md').split('\n')
  .map(ligne => /^\| `([a-z]+\/[a-z0-9-]+)` \| (.+?) \| (.*?) \|$/.exec(ligne)).filter(Boolean);

test('la matrice conserve les compétences de référence et chacune désigne un test Node actif', () => {
  const contenu = lignes();
  const ids = contenu.map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, 'identifiants en double');
  assert.deepEqual(attendues.filter(id => !ids.includes(id)), [], 'compétences de référence absentes');
  const tests = new Set(fichiersTests(new URL('..', import.meta.url)));
  for (const [, id, , references] of contenu) {
    const fichiers = [...references.matchAll(/`([^`]+)`/g)].map(([, fichier]) => fichier);
    assert.ok(fichiers.length, id + ' : aucun test associé');
    for (const fichier of fichiers) {
      assert.ok(tests.has(fichier), id + ' : test non découvert : ' + fichier);
      assert.match(lire(fichier), /\b(?:test|it)(?:\.(?:describe|only))?\s*\(/, id + ' : aucun cas déclaré dans ' + fichier);
    }
  }
});

test('la matrice suit les manifestes des applications livrées', () => {
  const modules = ['modules', 'distribution'].flatMap(racine =>
    readdirSync(new URL('../' + racine, import.meta.url), { withFileTypes: true })
      .filter(entree => entree.isDirectory())
      .map(entree => JSON.parse(lire(racine + '/' + entree.name + '/manifest.json')).id));
  const apps = lignes().map(([, id]) => id).filter(id => id.startsWith('app/')).map(id => id.slice(4));
  assert.deepEqual(apps.sort(), modules.sort());
});
