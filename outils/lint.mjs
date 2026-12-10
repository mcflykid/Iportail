// Biome sait rendre les avertissements bloquants. Son bilan JSON compte aussi
// les diagnostics informatifs, qui doivent faire échouer le contrôle du dépôt.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import paquet from '../package.json' with { type: 'json' };

const local = fileURLToPath(new URL('../node_modules/.bin/biome', import.meta.url));
const [commande, ...prefixe] = existsSync(local) ? [local] : ['npx', '-y', '@biomejs/biome@' + paquet.devDependencies['@biomejs/biome']];
const args = [...prefixe, 'lint', '--error-on-warnings', ...process.argv.slice(2)];
const resultat = spawnSync(commande, [...args, '--reporter=json'], { encoding: 'utf8' });
let bilan;
try { bilan = JSON.parse(resultat.stdout).summary; } catch { /* La sortie normale précise l’erreur. */ }
if (resultat.status !== 0 || !bilan || bilan.infos > 0) {
  const detail = spawnSync(commande, args, { stdio: 'inherit' });
  if (detail.error) console.error(detail.error.message);
  process.exitCode = 1;
} else {
  console.log(`Biome · ${bilan.unchanged} fichiers · aucune remarque.`);
}
