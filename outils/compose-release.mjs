import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

const args = process.argv.slice(2);
const [image, digest, ...options] = args;
let dossierSortie;
if (options.length) {
  if (options.length !== 2 || options[0] !== '--bundle' || !options[1]) {
    process.stderr.write('Usage : compose-release.mjs IMAGE DIGEST [--bundle DOSSIER]\n');
    process.exit(2);
  }
  dossierSortie = options[1];
}
if (!/^ghcr\.io\/[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/.test(image ?? '') ||
    !/^sha256:[a-f0-9]{64}$/.test(digest ?? '')) {
  process.stderr.write('Référence GHCR ou digest invalide.\n');
  process.exit(1);
}

const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), 'utf8');
const reference = `image: "${image}@${digest}"`;
// Le portail et son gardien Docker partagent la même image épinglée.
const composePublie = lire('./compose-distribution.yaml').replaceAll('image: IMAGE_IPORTAIL', reference);

// Fichiers complémentaires publiés tels quels : options avancées activées par leur variable dans .env (voir iportail.env.exemple).
const COMPLEMENTS = ['compose.domaine.yaml', 'compose.fichiers.yaml', 'compose.reseau-media.yaml', 'compose.supervision-hote.yaml',
  'iportail.env.exemple'];

if (dossierSortie) {
  const sortie = resolve(dossierSortie);
  mkdirSync(sortie, { recursive: true });
  writeFileSync(join(sortie, 'compose.yaml'), composePublie);
  for (const nom of COMPLEMENTS) copyFileSync(new URL('../' + nom, import.meta.url), join(sortie, nom));
} else {
  process.stdout.write(composePublie);
}
