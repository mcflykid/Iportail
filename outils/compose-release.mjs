import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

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
// Le compose.yaml du dépôt est celui de l’utilisateur : la release remplace seulement la version
// de l’image du portail et de son gardien Docker par la même image épinglée par digest.
const IMAGE_PUBLIEE = /^    image: ghcr\.io\/mcflykid\/iportail:[0-9A-Za-z.+-]+$/gm;
const source = lire('../compose.yaml');
if (source.match(IMAGE_PUBLIEE)?.length !== 1) throw new Error('compose.yaml : une ligne « image: ghcr.io/mcflykid/iportail:VERSION » attendue.');
const composePublie = source.replace(IMAGE_PUBLIEE, '    ' + reference);

// Fichiers complémentaires publiés à plat à côté de compose.yaml : options avancées activées
// par leur variable dans .env (voir iportail.env.exemple).
const COMPLEMENTS = ['deploiement/options/compose.docker-amont.yaml', 'deploiement/options/compose.domaine.yaml','deploiement/options/compose.fichiers.yaml',
  'deploiement/options/compose.homekit.yaml', 'deploiement/options/compose.reseau-media.yaml',
  'deploiement/options/compose.smart.yaml', 'deploiement/options/compose.supervision-hote.yaml', 'iportail.env.exemple'];

if (dossierSortie) {
  const sortie = resolve(dossierSortie);
  mkdirSync(sortie, { recursive: true });
  writeFileSync(join(sortie, 'compose.yaml'), composePublie);
  for (const chemin of COMPLEMENTS) copyFileSync(new URL('../' + chemin, import.meta.url), join(sortie, basename(chemin)));
} else {
  process.stdout.write(composePublie);
}
