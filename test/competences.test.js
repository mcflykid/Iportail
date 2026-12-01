import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fichiersTests } from '../outils/decouvrir-tests.mjs';

const racineDepot = new URL('../', import.meta.url);
const lire = (racine, chemin) => readFileSync(new URL(chemin, racine), 'utf8');
const groupes = {
  app: 'actualites appletv atelier3d calendrier fichiers freebox horloge hp maison meteo playstation serveur synology xbox guide',
  widget: 'horloge meteo sorties disques medias actualites maison linky appareils serveurs conteneurs graphiques placements historique',
  integration: 'freebox synology ipp lan psn xbox appletv hue aidot linky anycubic go2rtc medias services docker hote discord rss meteo',
  reglage: 'auth journal coffre apps accueil notifications',
  role: 'public prive unique tout frontiere',
};
const attendues = Object.entries(groupes).flatMap(([groupe, ids]) => ids.split(' ').map(id => groupe + '/' + id));
const lignes = racine => lire(racine, 'docs/matrice-competences.md').split('\n')
  .map(ligne => /^\| `([a-z]+\/[a-z0-9-]+)` \| (.+?) \| (.*?) \|$/.exec(ligne)).filter(Boolean);

function verifierMatrice(racine, referencesAttendues, desactives = '') {
  const contenu = lignes(racine);
  const ids = contenu.map(([, id]) => id);
  const modules = ['modules', 'distribution'].flatMap(dossier => {
    const chemin = new URL(dossier, racine);
    if (!existsSync(chemin)) return [];
    return readdirSync(chemin, { withFileTypes: true })
      .filter(entree => entree.isDirectory())
      .map(entree => {
        const manifeste = JSON.parse(lire(racine, dossier + '/' + entree.name + '/manifest.json'));
        assert.equal(manifeste.id, entree.name, 'le manifeste doit correspondre à son dossier');
        return manifeste.id;
      });
  });
  const omis = new Set(desactives.split(',').map(id => id.trim()).filter(id => id && !modules.includes(id)));

  assert.equal(new Set(ids).size, ids.length, 'identifiants en double');
  assert.deepEqual(referencesAttendues.filter(id => !ids.includes(id)), [], 'compétences de référence absentes');
  const apps = ids.filter(id => id.startsWith('app/')).map(id => id.slice(4));
  assert.deepEqual(apps.filter(id => !omis.has(id)).sort(), modules.sort(), 'applications livrées');

  const tests = new Set(fichiersTests(racine));
  for (const [, id, , references] of contenu) {
    const fichiers = [...references.matchAll(/`([^`]+)`/g)].map(([, fichier]) => fichier);
    assert.ok(fichiers.length, id + ' : aucun test associé');
    for (const fichier of fichiers) {
      const module = /^(?:modules|distribution)\/([^/]+)\//.exec(fichier)?.[1];
      if (omis.has(module) && apps.includes(module)) continue;
      assert.ok(tests.has(fichier), id + ' : test non découvert : ' + fichier);
      assert.match(lire(racine, fichier), /\b(?:test|it)(?:\.(?:describe|only))?\s*\(/, id + ' : aucun cas déclaré dans ' + fichier);
    }
  }
}

test('la matrice conserve les compétences, les manifestes et les fichiers de test découverts', () => {
  verifierMatrice(racineDepot, attendues, process.env.MODULES_DESACTIVES);
});

test('la sélection par défaut de l’image intégrale conserve toutes les compétences de la matrice', t => {
  const dockerfile = lire(racineDepot, 'Dockerfile');
  const options = ['AVEC_APPLETV', 'AVEC_ATELIER3D', 'AVEC_PLAYSTATION'].map(nom =>
    new RegExp('^ARG ' + nom + '=(.*)$', 'm').exec(dockerfile)?.[1]);
  assert.deepEqual(options, ['1', '1', '1']);

  const dossier = mkdtempSync(join(tmpdir(), 'iportail-matrice-image-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  for (const chemin of ['modules', 'distribution', 'test', 'docs/matrice-competences.md']) {
    cpSync(new URL(chemin, racineDepot), join(dossier, chemin), { recursive: true });
  }
  const selection = fileURLToPath(new URL('outils/selectionner-modules-image.sh', racineDepot));
  execFileSync('sh', [selection, ...options], { cwd: join(dossier, 'modules') });
  verifierMatrice(pathToFileURL(dossier + '/'), attendues);
});

test('la matrice tolère un module absent seulement si son omission est déclarée', t => {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-matrice-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const racine = pathToFileURL(dossier + '/');
  mkdirSync(join(dossier, 'docs'));
  writeFileSync(join(dossier, 'docs/matrice-competences.md'),
    '| `app/fictif` | Démonstration | `modules/fictif/tests/module.test.js` |\n');
  const reference = ['app/fictif'];
  assert.throws(() => verifierMatrice(racine, reference), /applications livrées/);
  verifierMatrice(racine, reference, 'fictif');
  mkdirSync(join(dossier, 'modules/fictif'), { recursive: true });
  writeFileSync(join(dossier, 'modules/fictif/manifest.json'), '{"id":"fictif"}');
  assert.throws(() => verifierMatrice(racine, reference, 'fictif'), /test non découvert/);
});
