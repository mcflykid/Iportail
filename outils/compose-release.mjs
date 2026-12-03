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

const compose = readFileSync(new URL('../compose.image.yaml', import.meta.url), 'utf8');
const variable = /^    image: \$\{IPORTAIL_IMAGE:\?[^}\r\n]+\}$/gm;
if ([...compose.matchAll(variable)].length !== 1) {
  process.stderr.write('Le Compose de distribution doit déclarer une seule image.\n');
  process.exit(1);
}
const composePublie = compose.replace(variable, `    image: "${image}@${digest}"`);

if (dossierSortie) {
  const reseau = readFileSync(new URL('../compose.reseau-media.yaml', import.meta.url), 'utf8');
  const supervision = readFileSync(new URL('../compose.supervision-hote.yaml', import.meta.url), 'utf8');
  const proxySource = readFileSync(new URL('../compose.docker.yaml', import.meta.url), 'utf8');
  const proxyBuild = /^  proxy-docker:\r?\n    build: \.\r?$/gm;
  if ([...proxySource.matchAll(proxyBuild)].length !== 1) {
    process.stderr.write('Le Compose source doit déclarer une seule construction pour le proxy Docker.\n');
    process.exit(1);
  }
  const proxyPublie = proxySource.replace(proxyBuild, `  proxy-docker:\n    image: "${image}@${digest}"`);
  if (/^\s*build:/m.test(proxyPublie)) {
    process.stderr.write('Le Compose de release ne doit contenir aucune construction locale.\n');
    process.exit(1);
  }
  const sortie = resolve(dossierSortie);
  mkdirSync(sortie, { recursive: true });
  writeFileSync(join(sortie, 'compose.yaml'), composePublie);
  copyFileSync(new URL('../compose.domaine.yaml', import.meta.url), join(sortie, 'compose.domaine.yaml'));
  writeFileSync(join(sortie, 'compose.reseau-media.yaml'), reseau);
  writeFileSync(join(sortie, 'compose.docker.yaml'), proxyPublie);
  writeFileSync(join(sortie, 'compose.supervision-hote.yaml'), supervision);
} else {
  process.stdout.write(composePublie);
}
