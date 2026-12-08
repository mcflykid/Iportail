// Plan de vérification locale à partir des deux côtés d’un renommage, de l’index et du répertoire de travail.
import { execFileSync } from 'node:child_process';

export function changementsDepuis(racine, reference = 'origin/main') {
  const git = (...args) => execFileSync('git', args, { cwd: racine, encoding: 'utf8' });
  const revision = git('rev-parse', '--verify', '--end-of-options', reference + '^{commit}').trim();
  const base = git('merge-base', 'HEAD', revision).trim();
  const suivis = git('diff', '--name-only', '--no-renames', '-z', base, '--');
  const nouveaux = git('ls-files', '--others', '--exclude-standard', '-z');
  return { base, fichiers: [...new Set((suivis + nouveaux).split('\0').filter(Boolean))].sort() };
}

export function profilsModifies(fichiers) {
  const profils = new Set(['socle']);
  for (const f of fichiers) {
    if (/^(docs\/|README(?:\.|$)|LICENSE(?:\.|$))/.test(f)) continue;
    if (/^(web\/|assets\/|(?:modules|distribution)\/[^/]+\/portail\/)|widgets?|canevas|recetter-widgets/.test(f)) profils.add('interface');
    if (/^(?:modules|distribution)\//.test(f)) profils.add('modules');
    if (/coffre|restauration|sauvegarde-volume/.test(f)) profils.add('coffre');
    if (/migrat|reprise-0235/.test(f)) profils.add('migration');
    if (/^(?:compose[./-]|deploiement\/(?!nexus\/)|Dockerfile|\.env\.exemple)|installation|iportail-compose/.test(f)) profils.add('installation');
    if (/\.py$|^modules\/atelier3d\/(?:requirements|pyproject)/.test(f)) profils.add('python');
    // Le socle serveur, les outils et les modules peuvent avoir des appelants ailleurs dans le projet.
    if (!/^(?:web\/|assets\/)/.test(f)) profils.add('node');
  }
  return [...profils];
}
