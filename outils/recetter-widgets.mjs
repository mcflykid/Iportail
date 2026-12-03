// Rejoue la recette visuelle sans compte réel, une famille à la fois sur les deux moteurs.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lancerRecettes } from './lancer-recettes.mjs';

const racine = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, IPORTAIL_EXIGER_NAVIGATEUR: '1' };
const recettesCommunes = [
  'test/widgets-galerie-donnees-rendu.mjs',
  'test/widgets-densite-rendu.mjs',
  'test/widgets-releves-rendu.mjs',
  'test/infobulles-rendu.mjs',
];

// Ces trois recettes pilotent directement Chromium.
const recettesChromium = [
  ...recettesCommunes,
  'test/widgets-services-rendu.mjs',
  'test/widgets-variantes-rendu.mjs',
  'test/freebox-134-rendu.mjs',
];

console.log('Titres et icônes des widgets · Chromium');
const tests = spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'test/gabarit-widgets-rendu.test.js',
  'test/icones-widgets-rendu.test.js', 'test/reprise-visuelle.test.js'], { cwd: racine, env, stdio: 'inherit' });
let echec = tests.status !== 0;
for (const moteur of ['chromium', 'webkit']) {
  console.log('Galerie, compteurs, fraîcheur et infobulles · ' + moteur);
  const fichiers = moteur === 'chromium' ? recettesChromium : recettesCommunes;
  const resultat = await lancerRecettes({ fichiers, env: { ...env, PLAYWRIGHT_BROWSER: moteur } });
  if (resultat.code !== 0) echec = true;
}
process.exitCode = echec ? 1 : 0;
