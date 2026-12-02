import { readFileSync } from 'node:fs';

const [image, digest] = process.argv.slice(2);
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
process.stdout.write(compose.replace(variable, `    image: "${image}@${digest}"`));
