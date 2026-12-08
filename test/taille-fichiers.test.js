// Garde-fou de taille : un fichier source trop long est difficile à relire, à tester et à modifier en parallèle.
// Plafond général pour tout fichier js, mjs, css et py. Les fichiers déjà trop gros sont listés ci-dessous avec leur taille
// actuelle plus une petite marge : ils ne peuvent pas grossir, mais peuvent diminuer (abaisser alors la valeur ici).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const PLAFOND = 1000;
const MARGE = 40;

// Taille actuelle en lignes ; la marge s'ajoute à la comparaison. Ne jamais relever une valeur : découper le fichier.
const EXCEPTIONS = {
  'web/public/style.css': 5759,
  'web/admin/editeur.js': 2879,
  'modules/atelier3d/serveur/lecteur.py': 2719,
  'server/index.js': 2459,
  'web/public/widgets.js': 2392,
  'modules/atelier3d/portail/atelier3d.js': 2068,
  'web/admin/fenetre-reglages.js': 1817,
  'modules/atelier3d/tests/reglages-rendu.mjs': 1666,
  'modules/atelier3d/portail/atelier3d.css': 1258,
  'modules/atelier3d/tests/module.test.js': 1391,
  'web/admin/fenetre-reglages.css': 1232,
  'modules/fichiers/portail/fichiers.js': 1129,
  'modules/atelier3d/module.mjs': 1133,
  'modules/maison/portail/maison.js': 1027,
};

// Code tiers, généré ou de démonstration : hors du garde-fou.
const IGNORES = [/^distribution\//, /^test\/exemples\//, /(^|\/)vendor\//, /\.min\.(js|css)$/];

function fichiersSources() {
  const sortie = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: RACINE, encoding: 'utf8' });
  return sortie.split('\0').filter((f) => /\.(js|mjs|css|py)$/.test(f) && !IGNORES.some((re) => re.test(f)));
}

const lignes = (fichier) => {
  const texte = readFileSync(`${RACINE}/${fichier}`, 'utf8');
  return texte === '' ? 0 : texte.split('\n').length - (texte.endsWith('\n') ? 1 : 0);
};

test(`aucun fichier source ne dépasse ${PLAFOND} lignes, sauf les exceptions qui ne grossissent pas`, () => {
  const fautes = [];
  for (const fichier of fichiersSources()) {
    const n = lignes(fichier);
    const limite = EXCEPTIONS[fichier] === undefined ? PLAFOND : EXCEPTIONS[fichier] + MARGE;
    if (n > limite) fautes.push(`${fichier} : ${n} lignes, limite ${limite}`);
  }
  assert.deepEqual(fautes, [], `Fichier trop long. Découper le fichier en modules plus petits (un par responsabilité) plutôt que de relever la limite. Plafond ${PLAFOND} lignes, exceptions dans test/taille-fichiers.test.js.\n${fautes.join('\n')}`);
});

test('les exceptions désignent des fichiers existants et encore trop gros', () => {
  const presents = new Set(fichiersSources());
  const perimees = Object.entries(EXCEPTIONS)
    .filter(([fichier]) => !presents.has(fichier) || lignes(fichier) <= PLAFOND)
    .map(([fichier]) => fichier);
  assert.deepEqual(perimees, [], `Retirer ces entrées de EXCEPTIONS (fichier supprimé ou revenu sous ${PLAFOND} lignes).`);
});
