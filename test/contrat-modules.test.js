// Contrat de module : les règles d’isolation des apps (docs/etude/architecture-modules.md, § 5.4 ; fiche #883).
// Lecture statique du code, sans serveur ni navigateur. Chaque règle a une liste d’exceptions figée sur l’existant :
// elle ne peut que diminuer. Une nouvelle violation fait échouer le test, une exception devenue inutile aussi
// (abaisser alors le nombre ou retirer la ligne). Ne jamais relever un nombre : corriger le code.
//
// Règles du § 5.4 vérifiées ailleurs, parce qu’elles demandent de lancer le serveur :
// - Retrait par MODULES_DESACTIVES : test/modules-natifs.test.js (« désactiver une app masque son icône… »,
//   « un dossier de module physiquement absent ne démarre pas… ») et le test de chaque module (modules/<id>/tests/).
// - Rôle public, écriture protégée (session, origine exacte, X-CSRF) : test/modules-natifs.test.js (« le registre isole
//   les modules invalides et le rôle public ignore leur code serveur ») et test/demarrage-roles.test.js.
// - Taille : test/taille-fichiers.test.js. Style du socle : test/jetons.test.js. Données réelles : outils/verifier-publication.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { declarations, inventorierCss } from '../outils/inventaire-css.mjs';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
const DOSSIERS_APPS = ['modules', 'distribution'];

// --- Exceptions figées le 2026-12-10 : nombre de violations par fichier. Elles ne peuvent que baisser. ---

// Le socle (server/, web/) nomme une app par son chemin (modules/<id>) ou compare un identifiant à son nom (id === '<app>').
// Le registre (server/prive/modules.js) n’y figure plus depuis l’étape 4 : les routes et les outils viennent des manifestes.
const SOCLE_NOMME_UNE_APP = {
  'server/actualites/formats.js': 1,
  'server/actualites/index.js': 1,
  'server/actualites/publication.js': 1,
  'server/actualites/xml.js': 1,
  'server/chemins-donnees.js': 8,
  'server/index.js': 2,
  'server/prive/boutique.js': 3,
  'server/prive/catalogue-apps.js': 1,
  'server/prive/fichiers.js': 1,
  'server/prive/sources/appletv-metadonnees.js': 1,
  'server/prive/sources/playstation-psnawp.js': 1,
  'server/supervision/echeances.js': 6,
  'server/supervision/machines.js': 1,
  'web/admin/fenetre-reglages.js': 6,
  'web/public/accueil-modele.js': 1,
  'web/public/affichage.js': 7,
  'web/public/ecran-verrouille.js': 3,
  'web/public/main.js': 13,
  'web/public/modules-apps.js': 2,
  'web/public/telecommande.js': 2,
  'web/public/widgets-maison.js': 1,
  'web/public/widgets.js': 5,
};
// Une app importe un fichier qui n’est ni le socle ni elle-même (paquet npm, fichier hors du dépôt, outil de test hors tests/).
const IMPORT_HORS_SOCLE = {};
// Une app importe directement un fichier du socle au lieu de sa porte unique : web/public/socle.js côté navigateur,
// server/socle.js et l’objet outils de creerModule côté serveur (étape 4 de l’étude). Restent les fichiers propres à une app
// encore rangés dans le socle (étape 6) et ceux qui donnent un accès système, à recevoir par les outils.
const IMPORT_SOCLE_DIRECT = {
  'distribution/hp/module.mjs': 2,
  'modules/actualites/portail/actualites-gestion.js': 1,
  'modules/actualites/serveur/coffre.js': 3,
  'modules/actualites/serveur/stockage.js': 1,
  'modules/airvpn/sources.mjs': 2,
  'modules/appletv/portail/appletv.js': 1,
  'modules/appstore/portail/appstore.js': 2,
  'modules/atelier3d/materiel-client.mjs': 2,
  'modules/atelier3d/module.mjs': 3,
  'modules/fichiers/serveur/fichiers.js': 2,
  'modules/fichiers/serveur/partages.js': 2,
  'modules/maison/portail/maison-energie.js': 2,
  'modules/maison/portail/maison-tuiles.js': 2,
  'modules/maison/portail/maison.js': 7,
  'modules/meteo/portail/meteo.js': 1,
  'modules/musique/plex.mjs': 3,
  'modules/serveur/portail/serveur-capteurs.js': 1,
};
// Une app importe le code d’une autre app.
const IMPORT_AUTRE_APP = {
  'modules/atelier3d/tests/camera-rendu.mjs': 1,
  'modules/maison/portail/maison.js': 1,
};
// Accès direct au système : node:fs, réseau (net, tls, dgram, dns, http, https, http2), node:child_process, fetch( global, process.env.
const ACCES_SYSTEME = {
  'modules/actualites/serveur/reseau.js': 4,
  'modules/actualites/serveur/stockage.js': 1,
  'modules/airvpn/sources.mjs': 1,
  'modules/atelier3d/camera-agora.mjs': 1,
  'modules/atelier3d/installation-locale.mjs': 3,
  'modules/atelier3d/materiel-client.mjs': 3,
  'modules/atelier3d/module.mjs': 4,
  'modules/atelier3d/portail/visionneuse-camera.js': 1,
  'modules/fichiers/serveur/fichiers.js': 3,
  'modules/fichiers/serveur/partages.js': 2,
  'modules/musique/portail/commun.js': 1,
  'modules/musique/portail/lecteur.js': 1,
  'modules/synology/module.mjs': 1,
};
// Rendu HTML brut : innerHTML ou insertAdjacentHTML.
const RENDU_HTML = {};
// Feuilles d’app : couleur, ombre ou rayon écrits en dur, ou règle qui restyle un composant commun .ios-*.
const STYLE_EN_DUR = {
  'distribution/hp/portail/hp.css (couleurs)': 14,
  'modules/actualites/portail/actualites-liste.css (rayons)': 1,
  'modules/airvpn/portail/airvpn.css (couleurs)': 15,
  'modules/airvpn/portail/airvpn.css (ombres)': 2,
  'modules/airvpn/portail/airvpn.css (rayons)': 2,
  'modules/appstore/portail/appstore.css (couleurs)': 19,
  'modules/appstore/portail/appstore.css (ombres)': 5,
  'modules/appstore/portail/appstore.css (rayons)': 5,
  'modules/appstore/portail/appstore.css (règles .ios-*)': 20,
  'modules/atelier3d/portail/atelier3d.css (couleurs)': 11,
  'modules/atelier3d/portail/atelier3d.css (ombres)': 1,
  'modules/atelier3d/portail/atelier3d.css (rayons)': 15,
  'modules/atelier3d/portail/camera-agora.css (couleurs)': 3,
  'modules/atelier3d/portail/camera-fenetre.css (couleurs)': 9,
  'modules/atelier3d/portail/camera-fenetre.css (rayons)': 2,
  'modules/atelier3d/portail/maintenant.css (rayons)': 1,
  'modules/fichiers/portail/fichiers.css (couleurs)': 48,
  'modules/fichiers/portail/fichiers.css (ombres)': 11,
  'modules/fichiers/portail/fichiers.css (rayons)': 39,
  'modules/freebox/portail/freebox.css (couleurs)': 20,
  'modules/freebox/portail/freebox.css (ombres)': 3,
  'modules/freebox/portail/freebox.css (rayons)': 29,
  'modules/horloge/portail/horloge.css (couleurs)': 12,
  'modules/horloge/portail/horloge.css (ombres)': 2,
  'modules/musique/portail/musique.css (couleurs)': 8,
  'modules/musique/portail/musique.css (rayons)': 3,
  'modules/musique/portail/widget-albums.css (couleurs)': 9,
  'modules/musique/portail/widget-albums.css (ombres)': 1,
  'modules/musique/portail/widget-albums.css (rayons)': 2,
  'modules/notifications/portail/notifications.css (rayons)': 7,
  'modules/playstation/portail/playstation.css (couleurs)': 18,
  'modules/playstation/portail/playstation.css (rayons)': 2,
  'modules/serveur/portail/serveur.css (couleurs)': 4,
  'modules/serveur/portail/serveur.css (rayons)': 3,
  'modules/synology/portail/synology.css (couleurs)': 4,
  'modules/xbox/portail/xbox.css (couleurs)': 10,
  'modules/xbox/portail/xbox.css (rayons)': 1,
};

// --- Lecture du dépôt ---

function fichiersDuDepot(racine) {
  const sortie = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: racine, encoding: 'utf8' });
  return sortie.split('\0').filter((f) => f && existsSync(join(racine, f)));
}

function fichiersDuDossier(racine, dossier) {
  return readdirSync(join(racine, dossier), { recursive: true }).map((f) => posix.join(dossier, f.split('\\').join('/')));
}

// Identifiants des apps : un dossier de modules/ ou de distribution/ qui porte un manifest.json.
function identifiantsApps(racine) {
  return DOSSIERS_APPS.flatMap((dossier) => existsSync(join(racine, dossier))
    ? readdirSync(join(racine, dossier)).filter((id) => existsSync(join(racine, dossier, id, 'manifest.json'))) : []);
}

// App à laquelle appartient un chemin du dépôt (modules/<id>/… ou distribution/<id>/…), sinon null.
function appDuChemin(chemin, ids) {
  const [dossier, id, ...reste] = chemin.split('/');
  return DOSSIERS_APPS.includes(dossier) && reste.length > 0 && ids.includes(id) ? id : null;
}

const estTest = (chemin) => chemin.split('/').includes('tests');
const estScript = (chemin) => /\.m?js$/.test(chemin);
// Lignes de code, sans les lignes entièrement en commentaire ; les numéros de ligne restent ceux du fichier.
const lignesDeCode = (texte) => texte.split('\n').map((ligne, i) => ({ ligne, numero: i + 1 }))
  .filter(({ ligne }) => !/^\s*(?:\/\/|\/\*|\*)/.test(ligne));

// Modules importés : import statique, réexportation, import() avec une chaîne, require().
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+|\brequire\(\s*)(['"])([^'"\\\s]+)\1/g;
const SYSTEME = new Set(['fs', 'fs/promises', 'net', 'tls', 'dgram', 'dns', 'dns/promises', 'http', 'https', 'http2', 'child_process']);

// Portes uniques du socle : une app n’importe aucun autre de ses fichiers (hors tests).
const PORTES = new Set(['web/public/socle.js', 'server/socle.js']);

// Classe un import d’une app : 'soi', 'socle' (une porte), 'socle-direct' (un autre fichier du socle), 'systeme'
// (module Node interdit), 'autre-app:<id>' ou 'hors-socle'.
function classerImport(fichier, specifiant, ids) {
  const app = appDuChemin(fichier, ids);
  if (isBuiltin(specifiant)) return SYSTEME.has(specifiant.replace(/^node:/, '')) ? 'systeme' : 'socle';
  let cible;
  if (specifiant.startsWith('.')) cible = posix.normalize(posix.join(posix.dirname(fichier), specifiant));
  else if (/^\/(?:admin\/)?app\/modules\/[^/]+\//.test(specifiant)) cible = 'modules/' + specifiant.split('/modules/')[1];
  else if (/^\/app\//.test(specifiant)) cible = 'web/public/' + specifiant.slice('/app/'.length);
  else if (/^\/admin\/app\//.test(specifiant)) cible = 'web/admin/' + specifiant.slice('/admin/app/'.length);
  else return 'hors-socle';
  const proprietaire = appDuChemin(cible, ids);
  if (proprietaire === app) return 'soi';
  if (proprietaire) return 'autre-app:' + proprietaire;
  if (/^(?:server|web)\//.test(cible)) return PORTES.has(cible) || estTest(fichier) ? 'socle' : 'socle-direct';
  // Les tests d’une app peuvent emprunter le banc de test commun.
  return estTest(fichier) && /^(?:test|outils)\//.test(cible) ? 'socle' : 'hors-socle';
}

// Violations du contrat dans les fichiers donnés, par règle : [{ fichier, numero, extrait }].
function analyser(racine, fichiers) {
  const ids = identifiantsApps(racine);
  const regles = { SOCLE_NOMME_UNE_APP: [], IMPORT_HORS_SOCLE: [], IMPORT_SOCLE_DIRECT: [], IMPORT_AUTRE_APP: [], ACCES_SYSTEME: [], RENDU_HTML: [], STYLE_EN_DUR: [] };
  const noter = (regle, fichier, numero, extrait) => regles[regle].push({ fichier, numero, extrait: extrait.trim().slice(0, 140) });
  const listeIds = ids.join('|');
  const NOMME = new RegExp(`(?:modules|distribution)/(?:${listeIds})(?![\\w-])|\\b\\w*(?:id|Id|ID)\\s*[!=]==\\s*(['"])(?:${listeIds})\\1|(['"])(?:${listeIds})\\2\\s*[!=]==\\s*[\\w.?]*(?:id|Id|ID)\\b`, 'g');

  for (const fichier of fichiers) {
    const app = appDuChemin(fichier, ids);
    const socle = /^(?:server|web)\//.test(fichier);
    if (!(app || socle) || !/\.(?:m?js|html|css)$/.test(fichier)) continue;
    const texte = readFileSync(join(racine, fichier), 'utf8');

    if (socle && ids.length) {
      if (fichier.endsWith('.css')) continue;
      for (const { ligne, numero } of lignesDeCode(texte)) {
        for (const _ of ligne.matchAll(NOMME)) noter('SOCLE_NOMME_UNE_APP', fichier, numero, ligne);
      }
      continue;
    }

    if (fichier.endsWith('.css')) {
      const mesures = inventorierCss(texte);
      let ombres = 0;
      for (const { propriete, valeur } of declarations(texte)) {
        const sansVariables = valeur.replace(/var\(\s*--[\w-]+\s*,?/g, '(');
        if ((/^(?:box|text)-shadow$/.test(propriete) || (propriete.startsWith('--') && /ombre|shadow/.test(propriete))) && /\d/.test(sansVariables)) ombres += 1;
        ombres += (valeur.match(/drop-shadow\(/g) ?? []).length;
      }
      const selecteurs = texte.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{};]+(?=\{)/g) ?? [];
      const ios = selecteurs.filter((s) => !s.trim().startsWith('@') && /\.ios-[\w-]/.test(s)).length;
      for (const [mesure, n] of Object.entries({ couleurs: mesures.couleurs, ombres, rayons: mesures.rayons, 'règles .ios-*': ios })) {
        for (let i = 0; i < n; i += 1) noter('STYLE_EN_DUR', `${fichier} (${mesure})`, 0, '');
      }
      continue;
    }
    if (!estScript(fichier)) continue;

    for (const { ligne, numero } of lignesDeCode(texte)) {
      for (const [, , specifiant] of ligne.matchAll(IMPORT)) {
        const classe = classerImport(fichier, specifiant, ids);
        if (classe === 'hors-socle') noter('IMPORT_HORS_SOCLE', fichier, numero, ligne);
        else if (classe === 'socle-direct') noter('IMPORT_SOCLE_DIRECT', fichier, numero, ligne);
        else if (classe.startsWith('autre-app:')) noter('IMPORT_AUTRE_APP', fichier, numero, ligne);
        else if (classe === 'systeme' && !estTest(fichier)) noter('ACCES_SYSTEME', fichier, numero, ligne);
      }
      if (estTest(fichier)) continue;
      for (const _ of ligne.matchAll(/(?<![\w.$])fetch\s*\(|\bprocess\.env\b/g)) noter('ACCES_SYSTEME', fichier, numero, ligne);
      for (const _ of ligne.matchAll(/\binnerHTML\b|\binsertAdjacentHTML\b/g)) noter('RENDU_HTML', fichier, numero, ligne);
    }
  }
  return regles;
}

// Compare les violations aux exceptions figées : rien de nouveau, et aucune exception devenue inutile.
function comparer(nom, constats, exceptions, consigne) {
  const parFichier = Map.groupBy(constats, (c) => c.fichier);
  const nouveaux = [];
  for (const [fichier, liste] of parFichier) {
    const permis = exceptions[fichier] ?? 0;
    if (liste.length <= permis) continue;
    const details = liste.filter((c) => c.numero).map((c) => `    ${c.fichier.split(' ')[0]}:${c.numero}  ${c.extrait}`);
    nouveaux.push(`  ${fichier} : ${liste.length}, permis ${permis}`, ...details);
  }
  assert.deepEqual(nouveaux, [], `${consigne}\nLes exceptions de ${nom} (test/contrat-modules.test.js) ne peuvent que baisser : ne pas les relever.\n${nouveaux.join('\n')}`);
  const perimees = Object.entries(exceptions)
    .filter(([fichier, permis]) => (parFichier.get(fichier)?.length ?? 0) < permis)
    .map(([fichier, permis]) => `  ${fichier} : ${parFichier.get(fichier)?.length ?? 0} au lieu de ${permis}`);
  assert.deepEqual(perimees, [], `Bonne nouvelle : des violations ont disparu. Dans ${nom} (test/contrat-modules.test.js), abaisser ces nombres, ou retirer la ligne à 0 :\n${perimees.join('\n')}`);
}

const CONSIGNES = {
  SOCLE_NOMME_UNE_APP: 'Le socle (server/, web/) ne doit nommer aucune app : ni chemin modules/<id>, ni comparaison id === \'<app>\'. '
    + 'Déclarer le besoin dans le manifeste de l’app (widgets, routes, recherche…) et laisser le registre le découvrir.',
  IMPORT_HORS_SOCLE: 'Une app n’importe que le socle (server/, web/, /app/…) et ses propres fichiers. Pas de paquet npm ni de fichier hors du dépôt : '
    + 'ajouter l’outil au socle. Le banc de test (test/, outils/) est réservé à modules/<id>/tests/.',
  IMPORT_SOCLE_DIRECT: 'Une app passe par la porte du socle : /app/socle.js dans le navigateur, ../../server/socle.js et les outils '
    + 'reçus par creerModule(outils) côté serveur. Ajouter la réexportation manquante à la porte, ou déménager le fichier propre à l’app dans modules/<id>/.',
  IMPORT_AUTRE_APP: 'Une app n’importe jamais le code d’une autre app : déclarer l’autre app dans « dependances » du manifeste '
    + 'et passer par le socle, ou remonter le code partagé dans le socle.',
  ACCES_SYSTEME: 'Une app n’accède pas directement au système (node:fs, réseau, node:child_process, fetch( global, process.env) : '
    + 'utiliser les outils reçus du socle (stockage, transport, sousProcessus, api côté navigateur).',
  RENDU_HTML: 'Pas d’innerHTML ni d’insertAdjacentHTML dans une app : construire le rendu avec el() et des nœuds texte (/app/dom.js).',
  STYLE_EN_DUR: 'Une feuille d’app n’écrit ni couleur, ni ombre, ni rayon en dur : utiliser les jetons de web/public/jetons.css (var(--…)). '
    + 'Elle ne restyle pas un composant commun .ios-* : faire évoluer le composant dans le socle.',
};
const EXCEPTIONS = { SOCLE_NOMME_UNE_APP, IMPORT_HORS_SOCLE, IMPORT_SOCLE_DIRECT, IMPORT_AUTRE_APP, ACCES_SYSTEME, RENDU_HTML, STYLE_EN_DUR };

const constats = analyser(RACINE, fichiersDuDepot(RACINE));
for (const [nom, consigne] of Object.entries(CONSIGNES)) {
  test(`contrat de module : ${nom}`, () => comparer(nom, constats[nom], EXCEPTIONS[nom], consigne));
}

test('le contrat reconnaît chaque violation sur un exemple fictif', () => {
  const ids = ['alpha', 'beta'];
  assert.equal(classerImport('modules/alpha/portail/alpha.js', './vue.js', ids), 'soi');
  assert.equal(classerImport('modules/alpha/portail/alpha.js', '/app/modules/alpha/vue.js', ids), 'soi');
  assert.equal(classerImport('modules/alpha/portail/alpha.js', '/app/socle.js', ids), 'socle');
  assert.equal(classerImport('modules/alpha/portail/alpha.js', '/app/dom.js', ids), 'socle-direct');
  assert.equal(classerImport('modules/alpha/portail/alpha.js', '/admin/app/composants-ios.js', ids), 'socle-direct');
  assert.equal(classerImport('modules/alpha/module.mjs', '../../server/socle.js', ids), 'socle');
  assert.equal(classerImport('modules/alpha/module.mjs', '../../server/securite.js', ids), 'socle-direct');
  assert.equal(classerImport('modules/alpha/tests/module.test.js', '../../../server/securite.js', ids), 'socle');
  assert.equal(classerImport('modules/alpha/module.mjs', 'node:crypto', ids), 'socle');
  assert.equal(classerImport('modules/alpha/module.mjs', 'node:fs/promises', ids), 'systeme');
  assert.equal(classerImport('modules/alpha/module.mjs', 'child_process', ids), 'systeme');
  assert.equal(classerImport('modules/alpha/portail/alpha.js', '/app/modules/beta/beta.js', ids), 'autre-app:beta');
  assert.equal(classerImport('modules/alpha/module.mjs', '../beta/module.mjs', ids), 'autre-app:beta');
  assert.equal(classerImport('modules/alpha/module.mjs', 'paquet-npm', ids), 'hors-socle');
  assert.equal(classerImport('modules/alpha/module.mjs', '../../../ailleurs.js', ids), 'hors-socle');
  assert.equal(classerImport('modules/alpha/module.mjs', '../../test/aide.mjs', ids), 'hors-socle');
  assert.equal(classerImport('modules/alpha/tests/module.test.js', '../../../test/aide.mjs', ids), 'socle');
});

// Les générateurs outils/nouveau/ doivent produire des apps qui respectent déjà le contrat.
test('une app et un widget générés respectent le contrat', (t) => {
  const racine = mkdtempSync(join(tmpdir(), 'iportail-contrat-'));
  t.after(() => rmSync(racine, { recursive: true, force: true }));
  const generer = (script, ...args) => {
    const r = spawnSync(process.execPath, [join(RACINE, 'outils', 'nouveau', `${script}.mjs`), ...args, '--racine', racine], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${script} ${args.join(' ')} : ${r.stderr}`);
  };
  generer('app', 'essai-prive', '--privee', '--serveur');
  generer('app', 'essai-public', '--publique');
  generer('widget', 'essai-prive', 'resume');
  const fichiers = DOSSIERS_APPS.filter((d) => existsSync(join(racine, d))).flatMap((d) => fichiersDuDossier(racine, d));
  assert.ok(fichiers.some((f) => f.endsWith('.css')) && fichiers.some((f) => estScript(f)), 'les générateurs ont produit script et feuille');
  const violations = Object.entries(analyser(racine, fichiers)).flatMap(([nom, liste]) => liste.map((c) => `${nom} : ${c.fichier}:${c.numero} ${c.extrait}`));
  assert.deepEqual(violations, [], 'Corriger le générateur outils/nouveau/ pour qu’il produise une app conforme au contrat.');
});

// --- Manifestes livrés : contrat, permissions et routes (§ 5.3 de l’étude, étape 4) ---

// Droits hérités, plus larges que le contrat (tout l’environnement, tout le dossier de données). Figés : ne peuvent que diminuer.
const PERMISSIONS_HERITEES = {
  environnement: ['airvpn', 'atelier3d', 'hp', 'synology'],
  'donnees-portail': ['atelier3d', 'hp'],
};

const manifestesLivres = () => DOSSIERS_APPS.flatMap((dossier) => existsSync(join(RACINE, dossier))
  ? readdirSync(join(RACINE, dossier)).filter((id) => existsSync(join(RACINE, dossier, id, 'manifest.json')))
    .map((id) => JSON.parse(readFileSync(join(RACINE, dossier, id, 'manifest.json'), 'utf8'))) : []);

test('chaque manifeste livré suit le contrat 1 et explique ses accès réseau', () => {
  const ecarts = [];
  for (const m of manifestesLivres()) {
    const permissions = m.permissions ?? [];
    const reseau = permissions.includes('internet') || permissions.includes('reseau-local');
    const annonceAucun = (m.accesReseau ?? []).some((t) => /^Aucun accès réseau/.test(t));
    if (m.contrat !== 1) ecarts.push(`${m.id} : "contrat": 1 manquant`);
    if (!Array.isArray(m.permissions)) ecarts.push(`${m.id} : "permissions" manquant (liste, vide si l’app ne reçoit aucun outil)`);
    if (reseau && (annonceAucun || !(m.accesReseau ?? []).length)) {
      ecarts.push(`${m.id} : déclare internet ou reseau-local sans dire dans accesReseau à quoi l’app se connecte`);
    }
    if (permissions.includes('coffre') !== Boolean(m.cles?.length)) ecarts.push(`${m.id} : la permission coffre va avec la liste « cles », et seulement avec elle`);
  }
  assert.deepEqual(ecarts, [], 'Compléter le manifeste (docs/etude/architecture-modules.md, § 5.3).');
});

test('les droits hérités environnement et donnees-portail ne s’étendent pas', () => {
  const constats = Object.fromEntries(Object.keys(PERMISSIONS_HERITEES).map((p) => [p,
    manifestesLivres().filter((m) => (m.permissions ?? []).includes(p)).map((m) => m.id).sort()]));
  assert.deepEqual(constats, PERMISSIONS_HERITEES, 'Ces droits ne peuvent que diminuer : passer par les outils (coffre, stockage, '
    + 'transport). Si une app les a perdus, la retirer de PERMISSIONS_HERITEES (test/contrat-modules.test.js).');
});

test('les préfixes de routes réservés ne se chevauchent pas d’une app à l’autre', () => {
  const routes = manifestesLivres().flatMap((m) => [m.routes ?? []].flat().map((r) => [r, m.id]));
  const couvre = (a, b) => a.endsWith('/') ? b.startsWith(a) : b === a || b.startsWith(a + '/');
  const chevauchements = routes.flatMap(([a, x]) => routes.filter(([b, y]) => x !== y && couvre(a, b)).map(([b, y]) => `${x} ${a} couvre ${y} ${b}`));
  assert.deepEqual(chevauchements, []);
});
