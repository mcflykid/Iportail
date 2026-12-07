// Frontières (#682) : le socle et les modules natifs n'importent pas le code d'un module optionnel
// (`distribution/<id>/`), qui peut être absent ou désinstallé. La découverte par identifiant calculé reste libre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../', import.meta.url));

// Chargements directs déjà présents et assumés. Ne rien ajouter sans justification.
// main.js ouvre l'imprimante à la demande, après le contrôle `moduleDisponible('hp')` du gestionnaire de clic.
const EXCEPTIONS = ['web/public/main.js -> /app/modules/hp/hp.js'];

// Adresse sous laquelle le navigateur reçoit un fichier : ses imports relatifs partent de là.
const adresse = (fichier) => fichier
  .replace(/^web\/public\//, '/app/')
  .replace(/^web\/admin\//, '/admin/app/')
  .replace(/^(?:modules|distribution)\/([^/]+)\/portail\//, '/app/modules/$1/');

// Spécificateurs littéraux : import, export … from, import(), require() et new URL(…, import.meta.url).
const IMPORTS = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*|\bnew\s+URL\s*\(\s*)(['"`])([^'"`$\n]+)\1/g;

function importsVersOptions(fichier, source, optionnels) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(IMPORTS)].map(([, , cible]) => cible).filter((cible) => {
    const chemins = /^\.\.?\//.test(cible)
      ? [posix.join(posix.dirname(fichier), cible), posix.join(posix.dirname(adresse(fichier)), cible)]
      : [cible];
    return chemins.some((chemin) => {
      const id = /^(?:\/app\/)?distribution\/([^/]+)\/|^\/(?:app\/)?(?:modules|distribution)\/([^/]+)\//.exec(chemin);
      return id !== null && optionnels.includes(id[1] ?? id[2]);
    });
  });
}

test('signale un import direct d’une option depuis le socle ou un module natif', () => {
  const cas = [
    ['server/index.js', "import { creerModule } from '../distribution/exemple/module.mjs';"],
    ['server/prive/fictif.js', "export * from '../../distribution/exemple/serveur/fictif.js';"],
    ['server/index.js', "const m = new URL('../distribution/exemple/module.mjs', import.meta.url);"],
    ['web/public/widgets.js', "import { ouvrir } from '../../distribution/exemple/portail/exemple.js';"],
    ['web/public/widgets.js', "await import('/app/modules/exemple/exemple.js?v=' + version);"],
    ['web/public/widgets.js', "import './modules/exemple/exemple.js';"],
    ['modules/natif/portail/natif.js', "import '../exemple/exemple.js';"],
    ['modules/natif/module.mjs', "const m = require('../../distribution/exemple/module.mjs');"],
  ];
  for (const [fichier, source] of cas) {
    assert.equal(importsVersOptions(fichier, source, ['exemple']).length, 1, fichier + ' : ' + source);
  }
});

test('laisse passer le socle partagé, les modules natifs et la découverte dynamique', () => {
  const cas = [
    ['web/public/main.js', "import { el } from './dom.js';"],
    ['web/public/main.js', "await import('/app/modules/natif/natif.js');"],
    ['web/public/main.js', "await import('/app/modules/' + id + '/' + id + '.js');"],
    ['web/public/main.js', 'await import(`/app/modules/${id}/${id}.js`);'],
    ['server/index.js', "const racine = join(RACINE, 'distribution');"],
    ['server/index.js', "// import '../distribution/exemple/module.mjs';"],
    ['modules/natif/portail/natif.js', "import { el } from '/app/dom.js';"],
  ];
  for (const [fichier, source] of cas) {
    assert.deepEqual(importsVersOptions(fichier, source, ['exemple']), [], fichier + ' : ' + source);
  }
});

test('le code livré respecte la frontière, aux seules exceptions déclarées', () => {
  const optionnels = readdirSync(RACINE + 'distribution', { withFileTypes: true })
    .filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(optionnels.length > 0);
  const trouves = ['server', 'web', 'modules'].flatMap((dossier) =>
    readdirSync(RACINE + dossier, { recursive: true })
      .map((nom) => dossier + '/' + nom.replaceAll('\\', '/'))
      .filter((fichier) => /\.(?:js|mjs|cjs)$/.test(fichier) && !/\/(?:tests|vendor|node_modules)\//.test(fichier))
      .flatMap((fichier) => importsVersOptions(fichier, readFileSync(RACINE + fichier, 'utf8'), optionnels)
        .map((cible) => fichier + ' -> ' + cible)));
  assert.deepEqual(trouves, EXCEPTIONS);
});
