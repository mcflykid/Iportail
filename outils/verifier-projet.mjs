// Contrôles locaux sur fixtures. Les profils peuvent être combinés sans rejouer leurs étapes communes.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changementsDepuis, profilsModifies } from './selectionner-controles.mjs';
import { fichiersTests } from './decouvrir-tests.mjs';

const racine = fileURLToPath(new URL('../', import.meta.url));
const tous = fichiersTests();
const node = process.execPath;
const tests = (...fichiers) => [node, '--test', '--test-concurrency=2', ...fichiers];
const etapes = {
  registre: [node, 'outils/verifier-registre.mjs'],
  empreintes: [node, 'outils/empreintes-distribution.mjs'],
  publication: [node, 'outils/verifier-publication.mjs'],
  modules: tests('test/modules-natifs.test.js', 'test/registre.test.js'),
  coffre: tests(...tous.filter(f => f.startsWith('test/coffre') || ['test/exercice-restauration.test.js', 'test/sauvegarde-volume.test.js'].includes(f))),
  installation: tests('test/installation-propre.test.js', 'test/compose-release.test.js', 'test/diagnostic-installation.test.js'),
  parcoursInstallation: [node, 'outils/recette/installation-neuve-rendu.mjs'],
  parcoursCoffre: [node, 'test/coffre-installation-navigateur.mjs'],
  reprise0235: tests('test/exemples/coffre-portable/reprise-0235.mjs'),
  python: [process.env.PYTHON || 'python3', '-B', '-m', 'unittest', 'discover', '-s', 'modules/atelier3d/tests', '-p', 'test_*.py'],
  interface: [node, 'outils/recetter-widgets.mjs'],
  node: [node, 'outils/tester-portail.mjs', '--test-concurrency=2'],
};
const socle = ['registre', 'empreintes', 'publication'];
const profils = {
  socle, node: ['node'], modules: [...socle, 'modules'], coffre: ['coffre', 'parcoursCoffre'],
  migration: ['reprise0235'], installation: ['installation', 'parcoursInstallation'], python: ['python'], interface: ['interface'],
  complet: [...socle, 'node', 'python', 'parcoursInstallation', 'parcoursCoffre', 'reprise0235', 'interface'],
};
const options = process.argv.slice(2);
const auto = options.includes('auto');
const depuis = options.filter(n => n.startsWith('--depuis='));
if (depuis.length > 1 || (depuis.length && !auto)) throw new Error('--depuis=<révision> accompagne le profil auto.');
const diff = auto ? changementsDepuis(racine, depuis.length ? depuis[0].slice(9) : 'origin/main') : null;
const noms = options.filter(n => n !== '--plan' && n !== 'auto' && !n.startsWith('--depuis='));
if (diff) noms.push(...profilsModifies(diff.fichiers));
if (noms.some(n => !Object.hasOwn(profils, n))) {
  console.error('Profils disponibles : ' + Object.keys(profils).join(', ') + '. Ajouter --plan pour afficher les étapes.');
  process.exitCode = 2;
} else {
  const selection = new Set((noms.length ? noms : ['socle', 'modules', 'coffre', 'installation']).flatMap(n => profils[n]));
  if (selection.has('node')) for (const nom of ['modules', 'coffre', 'installation']) selection.delete(nom);
  const env = { ...process.env, IPORTAIL_EXIGER_NAVIGATEUR: '1', IPORTAIL_EXIGER_COMPOSE: '1', IPORTAIL_EXIGER_HTTPS: '1' };
  const git = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: racine, encoding: 'utf8' });
  console.log('Iportail · ' + (git.stdout?.trim() || 'copie locale') + ' · ' + [...selection].join(', '));
  if (diff) console.log(diff.fichiers.length + ' fichier(s) modifié(s) depuis ' + diff.base.slice(0, 12));
  if (!options.includes('--plan')) {
    const rapport = { revision: git.stdout?.trim() || null, base: diff?.base,
      fichiersModifies: diff?.fichiers.length, etapes: [] };
    const echecs = [];
    for (const nom of selection) {
      const [commande, ...args] = etapes[nom];
      console.log('\n▶ ' + nom);
      const debut = Date.now();
      const resultat = spawnSync(commande, args, { cwd: racine, stdio: 'inherit',
        env: nom === 'python' ? { ...env, PYTHONPATH: fileURLToPath(new URL('../modules/atelier3d/serveur', import.meta.url)) } : env });
      rapport.etapes.push({ nom, code: resultat.status, signal: resultat.signal, dureeMs: Date.now() - debut });
      if (resultat.error) console.error(resultat.error.message);
      if (resultat.signal) { console.error(nom + ' interrompu · ' + resultat.signal); process.exitCode = 1; break; }
      if (resultat.status !== 0) echecs.push(nom);
      console.log(nom + ' · ' + (resultat.status === 0 ? 'réussi' : 'échec') + ' · ' + Math.round((Date.now() - debut) / 1000) + ' s');
    }
    if (diff) {
      const fichier = join(mkdtempSync(join(tmpdir(), 'iportail-controles-')), 'resultats.json');
      writeFileSync(fichier, JSON.stringify(rapport, null, 2) + '\n', { mode: 0o600 });
      console.log('Rapport local · ' + fichier);
    }
    if (echecs.length) { console.error('Étapes à reprendre : ' + echecs.join(', ')); process.exitCode = 1; }
  }
}
