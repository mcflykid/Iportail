// Plan de vérification locale à partir des deux côtés d’un renommage, de l’index et du répertoire de travail.
// `npm run verifier` (#885) applique la carte des tests ciblés de docs/etude/architecture-modules.md, § 5.6 :
// une app seule lance ses tests, ses recettes, le contrat de module et les tests de sécurité ; le socle, la
// sécurité, les dépendances ou les outils lancent tout ; la documentation seule ne lance que les contrôles de texte.
// Options : --tout (vérification complète avant envoi), --plan (affiche sans lancer), --depuis=<révision>,
// --test-concurrency=<n>. Les étapes lourdes passent par la file /tmp/iportail-lourd.sh quand elle existe.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fichiersTests } from './decouvrir-tests.mjs';
import { MOTIF_RECETTE, recettesNavigateur } from './lancer-recettes.mjs';

const RACINE = fileURLToPath(new URL('../', import.meta.url));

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

// ——— Carte des zones de tests ———
// Chaque fichier de test appartient à une zone : `app:<id>`, `contrat`, `securite` ou `socle`. Un test sans zone
// fait échouer test/selection-controles.test.js : l’ajouter ici (ou le nommer d’après son app) avant de l’envoyer.
// Tests de sécurité des routes et des sessions, lancés avec toute modification d’une app.
export const TESTS_SECURITE = ['acces-messages-adresse', 'acces-origine-coffre', 'apercu-visiteur', 'auth2fa',
  'carte-routes', 'codes-secours-renouveler', 'confirmation-15-minutes', 'corrections-acces', 'csp-cloudflare', 'csp-sans-script-en-ligne',
  'demarrage-roles', 'destinations-privees', 'entetes-http', 'frontieres', 'mdp-requis', 'prive', 'requete-invalide', 'roles', 'routes-reservees',
  'securite', 'session-401-transitoire', 'sessions-actives', 'verrou-session', 'verrou-session-balayage', 'verrouillage-echecs',
  'vitrine-http'];
// Contrat de module : manifestes, registre et catalogue, lancés avec toute modification d’une app.
export const TESTS_CONTRAT = ['contrat-modules', 'modules-natifs', 'registre', 'catalogue-apps', 'outils-modules'];
// Socle : premier mot du nom du test. Une modification du socle lance toujours tout.
export const MOTS_SOCLE = new Set(`accessibilite accueil activation activite aide aidot alerte annonces appareils apps atelier
  avatars banc barre bibliotheque bilan bilans boutique budget brouillon cache camera cameras canaux cartes catalogue centre centres
  chemins chromium classement cloudflare coffre competence competences compose compression consoles conteneurs contexte
  corrections corriger css deconnexion decouverte defauts defilement dependances diagnostic disposition disques dissociation
  dock docker dockhand dom durabilite echeances echelle ecran editeur edition electricite enedis energie entrees exercice
  fenetres fiche finitions fonctions fond fonds gabarit galerie generateurs gestes gluetun go2rtc graduations grille home
  homekit hp icones images importer imports incidents infobulles informations installation ipp jetons journal lanceurs
  libelle lumieres maj materiel medias memoire menu menus migration navigateur navigation netgear ouverture parite partages
  personnaliser placements plein police polices poussee prechauffage prive profil profils proxy radiogroup rafraichissement
  rapport recettes recherche region reglages releve reprise requetes reseau revue sauvegarde scenes seerr segmentes selection
  separation services sessions seuil signaux smart sources stats superviseur supervision taille tailles telecommande
  transferts transition variantes verification verifier verre verrou vigilance visiteur visualisation vitrine volume widget
  widgets`.split(/\s+/));

export const idsModules = (racine = RACINE) => existsSync(join(racine, 'modules'))
  ? readdirSync(join(racine, 'modules'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];

// Zone d’un fichier de test, ou null s’il n’est pas classé. Une app gagne sur le socle, l’identifiant le plus long d’abord.
export function zoneDuTest(chemin, modules = idsModules()) {
  const dossierApp = /^modules\/([a-z][a-z0-9-]*)\/tests\//.exec(chemin)?.[1];
  if (dossierApp) return 'app:' + dossierApp;
  const nom = basename(chemin).replace(/\.test\.js$|\.mjs$|\.py$/, '').replace(/^test_/, '').replaceAll('_', '-');
  if (TESTS_SECURITE.includes(nom)) return 'securite';
  if (TESTS_CONTRAT.includes(nom)) return 'contrat';
  const app = [...modules].sort((a, b) => b.length - a.length).find((id) => nom === id || nom.startsWith(id + '-'));
  if (app) return 'app:' + app;
  return MOTS_SOCLE.has(nom.split('-')[0]) ? 'socle' : null;
}

// Tous les fichiers que la carte doit classer : suite Node, recettes navigateur et tests Python.
export function fichiersAClasser(racine = RACINE) {
  const python = (dossier) => existsSync(join(racine, dossier))
    ? readdirSync(join(racine, dossier)).filter((n) => /^test_.*\.py$/.test(n)).map((n) => join(dossier, n)) : [];
  return [...fichiersTests(pathToFileURL(racine)), ...recettesNavigateur(racine).map((f) => relative(racine, f)),
    ...python('test'), ...idsModules(racine).flatMap((id) => python(join('modules', id, 'tests')))].sort();
}

const DOCUMENTATION = /^docs\/|\.md$|^LICENSE(?:\.|$)/;
const TEST_DIRECT = (f) => /^test\/[^/]+\.test\.js$/.test(f) || (f.startsWith('test/') && !f.slice(5).includes('/') && MOTIF_RECETTE.test(f));

// Plan pur, sans exécution : mode (rien, docs, cible, tout), raisons, tests et recettes choisis.
export function planVerification(fichiers, { tout = false, racine = RACINE } = {}) {
  if (tout) return { mode: 'tout', raisons: [['--tout', 'vérification complète avant envoi']], apps: [] };
  const raisons = [], apps = new Set(), directs = new Set();
  let docs = 0, python = false;
  for (const f of fichiers) {
    const app = /^modules\/([a-z][a-z0-9-]*)\//.exec(f)?.[1];
    if (DOCUMENTATION.test(f) && !f.startsWith('modules/')) docs++;
    else if (app) { apps.add(app); python ||= /\.py$|^modules\/[^/]+\/(?:requirements|pyproject)/.test(f); }
    else if (TEST_DIRECT(f)) directs.add(f);
    else raisons.push([f, raisonTout(f)]);
  }
  if (raisons.length) return { mode: 'tout', raisons, apps: [] };
  if (!apps.size && !directs.size) return docs ? { mode: 'docs', raisons: [[docs + ' fichier(s)', 'documentation seule']], apps: [] }
    : { mode: 'rien', raisons: [['aucun fichier', 'rien de modifié depuis la base']], apps: [] };
  const modules = idsModules(racine);
  const tous = fichiersTests(pathToFileURL(racine));
  const mentionne = (f, id) => readFileSync(join(racine, f), 'utf8').includes(`modules/${id}/`);
  const tests = tous.filter((f) => {
    const zone = zoneDuTest(f, modules);
    return zone === 'contrat' || zone === 'securite' || directs.has(f) || [...apps].some((id) => zone === 'app:' + id || mentionne(f, id));
  });
  for (const id of apps) raisons.push([`modules/${id}/`, 'app seule : ses tests, ses recettes, le contrat de module et les tests de sécurité']);
  for (const f of directs) raisons.push([f, 'test modifié : relancé tel quel']);
  return { mode: 'cible', raisons, apps: [...apps], tests, python: python && apps.has('atelier3d'),
    recettes: recettesTouchees(fichiers, recettesNavigateur(racine).map((f) => relative(racine, f)), modules) };
}

function raisonTout(f) {
  if (/^(?:package(?:-lock)?\.json|Dockerfile|\.dockerignore|compose[^/]*\.ya?ml)$|verrous\/|requirements/.test(f)) return 'dépendances ou image : tout';
  if (/^(?:outils|\.github)\//.test(f)) return 'outils ou CI : tout';
  if (/^server\/(?:auth|prive|apps|sessions|coffre|admin|publique)|^server\/index\.js$|securite|csp|registre/.test(f)) return 'routeur, sessions, sécurité, coffre ou registre : tout';
  if (/^test\//.test(f)) return 'outil de test partagé : tout';
  return 'socle : tout';
}

// Recettes navigateur d’un module modifié (zone de la carte) et recettes modifiées elles-mêmes.
export function recettesTouchees(modifies, recettes, modules = idsModules()) {
  const apps = new Set(modifies.map((f) => /^modules\/([a-z][a-z0-9-]*)\//.exec(f)?.[1]).filter(Boolean));
  return recettes.filter((r) => {
    const zone = zoneDuTest(r, modules);
    return modifies.includes(r) || (zone?.startsWith('app:') && apps.has(zone.slice(4)));
  });
}

// ——— Exécution ———
const FILE_LOURDE = '/tmp/iportail-lourd.sh';
// La file n'est suivie que si le fichier appartient au compte qui lance la vérification et que personne d'autre ne peut
// le modifier : sinon, un autre compte du poste pourrait faire exécuter son propre script (relecture du lot 6).
export function fileLourdeSure(chemin = FILE_LOURDE, uid = process.getuid?.()) {
  try {
    const info = lstatSync(chemin);
    return info.isFile() && uid !== undefined && info.uid === uid && (info.mode & 0o022) === 0;
  } catch { return false; }
}
const lourd = (commande) => fileLourdeSure() ? ['sh', FILE_LOURDE, ...commande] : commande;

function listeRecettesCi() {
  // Même liste que la CI des PR : lue dans le workflow pour ne jamais diverger.
  const flux = readFileSync(join(RACINE, '.github/workflows/qualification.yml'), 'utf8');
  const liste = /npm run recettes:version -- ([^\n$]+)\$touchees/.exec(flux)?.[1].trim().split(/\s+/);
  if (!liste?.length) throw new Error('Liste des recettes de la CI introuvable dans qualification.yml.');
  return liste;
}

export function etapesDuPlan(plan, { base, concurrence = 2 } = {}) {
  const node = process.execPath;
  const biome = existsSync(join(RACINE, 'node_modules/.bin/biome')) ? [join(RACINE, 'node_modules/.bin/biome')]
    : ['npx', '-y', '@biomejs/biome@' + JSON.parse(readFileSync(join(RACINE, 'package.json'), 'utf8')).devDependencies['@biomejs/biome']];
  const python = (dossier) => ({ commande: [process.env.PYTHON || 'python3', '-B', '-m', 'unittest', 'discover', '-s', dossier, '-p', 'test_*.py'] });
  const etapes = [
    { nom: 'espaces', pourquoi: 'blancs en fin de ligne et marqueurs de conflit', commande: ['git', 'diff', '--check', base ?? 'HEAD'] },
    { nom: 'lint', pourquoi: 'Biome, comme la CI', commande: [...biome, 'lint', '.'] },
    { nom: 'publication', pourquoi: 'dépôt public : aucune donnée privée', commande: [node, 'outils/verifier-publication.mjs'] },
  ];
  if (plan.mode === 'rien' || plan.mode === 'docs') return etapes;
  etapes.push({ nom: 'registre', pourquoi: 'manifestes des apps', commande: [node, 'outils/verifier-registre.mjs'] },
    { nom: 'empreintes', pourquoi: 'catalogue des apps optionnelles', commande: [node, 'outils/empreintes-distribution.mjs'] });
  const exige = plan.mode === 'tout' ? { IPORTAIL_EXIGER_NAVIGATEUR: '1' } : {};
  // Le lecteur de l’Atelier importe ses dépendances (aiohttp…) : PYTHON désigne l’interpréteur qui les a installées.
  const atelier = { ...python('modules/atelier3d/tests'), prerequis: 'aiohttp', env: { PYTHONPATH: join(RACINE, 'modules/atelier3d/serveur') } };
  if (plan.mode === 'tout') {
    etapes.push({ nom: 'python', pourquoi: 'lecteur Python de la PlayStation, comme la CI', ...python('test') },
      { nom: 'python-atelier3d', pourquoi: 'lecteur Python de l’Atelier 3D (absent de la CI)', ...atelier },
      { nom: 'suite', pourquoi: 'suite Node complète, navigateur exigé', lourd: true, env: exige,
        commande: [node, 'outils/tester-portail.mjs', '--test-concurrency=' + concurrence] },
      { nom: 'recettes', pourquoi: 'recettes de la CI et du module modifié', lourd: true, env: exige,
        commande: [node, 'outils/lancer-recettes.mjs', ...new Set([...listeRecettesCi(), ...(plan.recettes ?? [])])] });
    return etapes;
  }
  if (plan.python) etapes.push({ nom: 'python-atelier3d', pourquoi: 'fichier Python de l’Atelier 3D modifié', ...atelier });
  if (plan.apps.includes('playstation')) etapes.push({ nom: 'python', pourquoi: 'lecteur Python de la PlayStation', ...python('test') });
  if (plan.tests.length) etapes.push({ nom: 'tests', pourquoi: plan.tests.length + ' fichier(s) de test choisi(s) par la carte', lourd: true, env: exige,
    commande: [node, '--test', '--test-concurrency=' + concurrence, ...plan.tests] });
  if (plan.recettes.length) etapes.push({ nom: 'recettes', pourquoi: plan.recettes.length + ' recette(s) de l’app', lourd: true, env: exige,
    commande: [node, 'outils/lancer-recettes.mjs', ...plan.recettes] });
  return etapes;
}

function lancer() {
  const options = process.argv.slice(2);
  const valeur = (nom) => options.find((o) => o.startsWith(nom + '='))?.slice(nom.length + 1);
  const inconnues = options.filter((o) => !['--tout', '--plan'].includes(o) && !/^--(?:depuis|test-concurrency)=/.test(o));
  const concurrence = Number(valeur('--test-concurrency') ?? 2);
  if (inconnues.length || !Number.isInteger(concurrence) || concurrence < 1) {
    console.error('Usage : npm run verifier -- [--tout] [--plan] [--depuis=<révision>] [--test-concurrency=<n>]');
    return 2;
  }
  const diff = changementsDepuis(RACINE, valeur('--depuis') ?? 'origin/main');
  const plan = planVerification(diff.fichiers, { tout: options.includes('--tout') });
  if (plan.mode === 'tout') plan.recettes = recettesTouchees(diff.fichiers, recettesNavigateur().map((f) => relative(RACINE, f)));
  const etapes = etapesDuPlan(plan, { base: diff.base, concurrence });
  console.log(`Vérification Iportail · ${diff.fichiers.length} fichier(s) modifié(s) depuis ${diff.base.slice(0, 12)} · mode ${plan.mode}`);
  for (const [quoi, pourquoi] of plan.raisons.slice(0, 12)) console.log(`  ${quoi} → ${pourquoi}`);
  if (plan.raisons.length > 12) console.log(`  … et ${plan.raisons.length - 12} autre(s) raison(s)`);
  if (plan.mode === 'cible' && process.env.IPORTAIL_EXIGER_NAVIGATEUR !== '1') console.log('  Navigateur non exigé : un test de rendu sans navigateur est sauté et l’annonce.');
  if (plan.mode === 'tout') console.log('  Hors de ce poste : image Docker et parcours Compose (job « image » de la CI).');
  if (plan.mode === 'cible') {
    const parZone = Map.groupBy(plan.tests, (f) => zoneDuTest(f) ?? 'sans zone');
    for (const [zone, liste] of parZone) console.log(`  tests ${zone} (${liste.length}) : ${liste.map((f) => basename(f).replace(/\.test\.js$/, '')).join(', ')}`);
    if (plan.recettes.length) console.log(`  recettes : ${plan.recettes.map((f) => basename(f, '.mjs')).join(', ')}`);
  }
  for (const e of etapes) console.log(`▸ ${e.nom} · ${e.pourquoi}${e.lourd && existsSync(FILE_LOURDE) ? ' · par la file lourde' : ''}`);
  if (options.includes('--plan')) return 0;
  const debut = Date.now(), echecs = [], sautees = [];
  for (const e of etapes) {
    if (e.prerequis && spawnSync(e.commande[0], ['-c', 'import ' + e.prerequis]).status !== 0) {
      // Jamais compté comme réussi : sauté et annoncé dans la vérification complète, échec quand le fichier a changé.
      console.log(`\n${e.nom} · ${plan.mode === 'tout' ? 'sautée' : 'échec'} · ${e.commande[0]} sans ${e.prerequis} (définir PYTHON)`);
      (plan.mode === 'tout' ? sautees : echecs).push(e.nom);
      continue;
    }
    const [commande, ...args] = e.lourd ? lourd(e.commande) : e.commande;
    console.log(`\n▶ ${e.nom}`);
    const t = Date.now();
    const r = spawnSync(commande, args, { cwd: RACINE, stdio: 'inherit', env: { ...process.env, ...e.env } });
    if (r.error) console.error(r.error.message);
    if (r.status !== 0) echecs.push(e.nom);
    console.log(`${e.nom} · ${r.status === 0 ? 'réussi' : 'échec'} · ${Math.round((Date.now() - t) / 1000)} s`);
    if (r.signal) break;
  }
  console.log(`\nDurée totale · ${Math.round((Date.now() - debut) / 1000)} s · ${echecs.length ? 'à reprendre : ' + echecs.join(', ') : 'tout est vert'}`
    + (sautees.length ? ' · non vérifié : ' + sautees.join(', ') : ''));
  return echecs.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = lancer();
