// Chaque import nommé du code navigateur désigne un export existant : sinon la page entière reste vide
// (« does not provide an export named … »), comme l’Atelier de widgets après le déplacement de libelleTaille.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';

const racine = new URL('..', import.meta.url).pathname;
const lire = (chemin) => readFileSync(join(racine, chemin), 'utf8');

function sources(dossier, liste = []) {
  for (const entree of readdirSync(join(racine, dossier), { withFileTypes: true })) {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) { if (entree.name !== 'tests') sources(chemin, liste); }
    else if (/\.m?js$/.test(entree.name)) liste.push(chemin);
  }
  return liste;
}

// Mêmes correspondances que le serveur : /app/modules/<id>/ → modules/<id>/portail/, /admin/app/ → web/admin/, /app/ → web/public/.
function cible(adresse, depuis) {
  if (adresse.startsWith('.')) return normalize(join(dirname(depuis), adresse));
  const module = adresse.match(/^\/app\/modules\/([^/]+)\/(.*)$/);
  if (module) return `modules/${module[1]}/portail/${module[2]}`;
  if (adresse.startsWith('/admin/app/')) return 'web/admin/' + adresse.slice(11);
  if (adresse.startsWith('/app/')) return 'web/public/' + adresse.slice(5);
  return null;
}

function exportsDe(chemin) {
  const texte = lire(chemin);
  if (/export\s*\*/.test(texte)) return null;   // réexport global : non vérifiable ici
  const noms = new Set([...texte.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)/g)].map((r) => r[1]));
  for (const [, liste] of texte.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const nom of liste.split(',')) if (nom.trim()) noms.add(nom.trim().split(/\s+as\s+/).pop());
  }
  return noms;
}

test('les imports nommés du navigateur désignent des fichiers et des exports existants', () => {
  const modules = readdirSync(join(racine, 'modules')).filter((id) => existsSync(join(racine, 'modules', id, 'portail')));
  const fichiers = [...sources('web'), ...modules.flatMap((id) => sources(`modules/${id}/portail`))];
  const absents = [];
  for (const fichier of fichiers) {
    for (const [, liste, adresse] of lire(fichier).matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const chemin = cible(adresse, fichier);
      if (!chemin) continue;
      if (!existsSync(join(racine, chemin))) { absents.push(`${fichier} → ${adresse} (fichier)`); continue; }
      const noms = exportsDe(chemin);
      for (const nom of liste.split(',').map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        if (noms && !noms.has(nom)) absents.push(`${fichier} → ${adresse} : ${nom}`);
      }
    }
  }
  assert.ok(fichiers.length > 100, 'fichiers parcourus : ' + fichiers.length);
  assert.deepEqual(absents, []);
});
