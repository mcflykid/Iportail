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

const gabarit = readFileSync(new URL('./compose-distribution.yaml', import.meta.url), 'utf8');
const composePublie = gabarit.replaceAll('image: IMAGE_IPORTAIL', `image: "${image}@${digest}"`);

if (dossierSortie) {
  const sortie = resolve(dossierSortie);
  mkdirSync(sortie, { recursive: true });
  writeFileSync(join(sortie, 'compose.yaml'), composePublie);
  copyFileSync(new URL('../compose.fichiers.yaml', import.meta.url), join(sortie, 'compose.fichiers.yaml'));
  copyFileSync(new URL('../iportail.env.exemple', import.meta.url), join(sortie, 'iportail.env.exemple'));
} else {
  process.stdout.write(composePublie);
}
