import { correspondApp, monterMaquette } from '../docs/maquette-reglages.js';
import { cleRecherche, correspondRecherche } from '../web/admin/reglages-modele.js';

const fonctions = [correspondRecherche, correspondApp, monterMaquette]
  .map((fonction) => fonction.toString().replace(/^(.+)$/gm, '  $1'));

process.stdout.write([
  '// Régénérer avec : node outils/generer-maquette-reglages.mjs > docs/maquette-reglages-classique.js',
  '(() => {',
  `  const cleRecherche = ${cleRecherche.toString()};`,
  '',
  fonctions.join('\n\n'),
  '',
  '  monterMaquette(document);',
  '})();',
  '',
].join('\n'));
