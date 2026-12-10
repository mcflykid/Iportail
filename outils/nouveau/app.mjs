#!/usr/bin/env node
// Crée une app native : modules/<id>/ selon l'arborescence type (docs/regles/apps.md) : manifeste, portail/ et tests/ ;
// --serveur ajoute module.mjs, routes.mjs et sources.mjs. portail/widgets/ est créé par le générateur de widget.
//   node outils/nouveau/app.mjs <id> [--privee|--publique] [--serveur] [--plan] [--racine <dossier>]
// Par défaut l'app est privée (session réelle exigée). Aucun fichier existant n'est écrasé.
import { ErreurUsage, RACINE_DEPOT, ecrireFichiers, identifiantValide, lancer, lireArguments, libelleDepuis } from './commun.mjs';

const USAGE = 'Usage : node outils/nouveau/app.mjs <id> [--privee|--publique] [--serveur] [--plan] [--racine <dossier>]';

function manifeste({ id, privee, serveur }) {
  return JSON.stringify({
    id,
    // Version du contrat de module : le registre écarte un contrat inconnu (docs/etude/architecture-modules.md, § 5.3).
    contrat: 1,
    nom: libelleDepuis(id),
    portee: privee ? 'privee' : 'publique',
    // Privée : la session reste exigée pour le catalogue et les ressources, même en mode local sans mot de passe.
    ...(privee && { sessionReelle: true }),
    // Champs facultatifs du catalogue (docs/catalogue-apps.md). Un champ invalide est ignoré, jamais bloquant.
    libelle: libelleDepuis(id),
    categorie: 'Utilitaires',
    description: 'Nouvelle app Iportail, à décrire.',
    sousTitre: 'Résumé court de l’usage',
    widgets: [],
    donnees: [],
    emplacementDonnees: 'Aucune donnée enregistrée',
    accesReseau: ['Aucun accès réseau requis par l’app'],
    // Outils reçus par creerModule(outils) : internet, reseau-local, coffre, stockage, sous-processus. Une app qui déclare
    // internet ou reseau-local dit dans accesReseau à quoi elle se connecte.
    permissions: [],
    // Préfixe réservé : le routeur des modules ne confie à l'app aucune route en dehors.
    ...(serveur && { routes: [`/admin/api/prive/${id}/`] }),
  }, null, 2) + '\n';
}

function interfaceJs({ id, serveur }) {
  // L'app n'importe que la porte du socle (/app/socle.js) et ses propres fichiers.
  const lecture = serveur
    ? `import { actionBarre, el, equiperBarreApp, equiperFenetre, jsonGet, restaurerFenetre } from '/app/socle.js';`
    : `import { actionBarre, el, equiperBarreApp, equiperFenetre, restaurerFenetre } from '/app/socle.js';`;
  const charger = serveur
    ? `// Lecture seule : la route est servie par routes.mjs et protégée par la session du routeur des modules.
async function lireDonnees(signal) {
  const reponse = await jsonGet('/admin/api/prive/${id}/exemple', { signal });
  return Array.isArray(reponse?.lignes) ? reponse.lignes : [];
}`
    : `// À remplacer par la lecture réelle des données de l'app (route du module ou source partagée).
async function lireDonnees() {
  return [];
}`;
  return `${lecture}

// Chaque feuille est ajoutée une seule fois, même si l'app est rouverte.
function chargerFeuille(href, marqueur) {
  if (document.querySelector('link[' + marqueur + ']')) return;
  document.head.append(el('link', { rel: 'stylesheet', href, [marqueur]: '' }));
}

${charger}

// États au même endroit que le contenu (docs/direction-artistique.md) : chargement, vide, échec avec « Réessayer ».
function etat(texte, reessayer) {
  return el('div', { classe: '${id}-etat' }, el('p', { texte }),
    reessayer ? el('button', { type: 'button', texte: 'Réessayer', onclick: reessayer }) : null);
}

// Liste groupée : titre de groupe, lignes de 44 px, valeur à droite. Les données sont posées en nœuds texte.
function liste(lignes) {
  return el('ul', { classe: '${id}-liste', 'aria-label': 'Éléments' }, lignes.map((ligne) =>
    el('li', {}, el('span', { texte: String(ligne.libelle ?? '') }), el('small', { texte: String(ligne.valeur ?? '—') }))));
}

export function ouvrirApp({ source, autorise = () => true } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('${id}')) return document.querySelector('[data-app-${id}]');
  chargerFeuille('/app/app-source.css', 'data-app-source-style');
  chargerFeuille('/app/modules/${id}/${id}.css', 'data-${id}-style');
  const contenu = el('main', { classe: 'app-source-contenu ${id}-contenu' });
  const statut = el('p', { classe: 'app-source-statut', role: 'status', texte: '' });
  const titre = el('h1', { texte: ${JSON.stringify(libelleDepuis(id))} });
  const barre = el('header', { classe: 'app-source-barre' }, titre);
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-${id}': '', 'aria-label': ${JSON.stringify(libelleDepuis(id))} },
    barre, contenu, statut);
  document.body.append(dialogue);
  let controle = null;

  async function actualiser() {
    controle?.abort();
    controle = new AbortController();
    contenu.replaceChildren(etat('Chargement…'));
    statut.textContent = '';
    try {
      const lignes = await lireDonnees(controle.signal);
      if (controle.signal.aborted) return;
      contenu.replaceChildren(lignes.length ? liste(lignes) : etat('Aucune donnée pour le moment.'));
      statut.textContent = 'À jour';
    } catch {
      if (controle.signal.aborted) return;
      contenu.replaceChildren(etat('Impossible de lire les données.', actualiser));
      statut.textContent = 'Échec de la lecture';
    }
  }

  // Un seul titre, celui de la barre d'app commune ; chaque action est un pictogramme nommé par son effet.
  equiperBarreApp(barre, { titre, fin: [actionBarre('Actualiser ${libelleDepuis(id)}', 'actualiser', actualiser)] });
  equiperFenetre(dialogue, barre, { id: '${id}', titre: ${JSON.stringify(libelleDepuis(id))}, systeme: '${id}', source, autorise });
  dialogue.addEventListener('close', () => { controle?.abort(); dialogue.remove(); }, { once: true });
  void actualiser();
  return dialogue;
}
`;
}

function css(id) {
  return `/* Présentation de l'app ${id} : uniquement des jetons du portail (web/public/jetons.css) et les variables --app-* de
   la fenêtre commune. Aucune couleur écrite en dur : le thème sombre et le contraste renforcé restent corrects. */
.${id}-contenu { display: grid; align-content: start; gap: var(--espace-4); overflow: auto; }
.${id}-liste {
  list-style: none; margin: 0; padding: 0; border-radius: var(--rayon-groupe);
  background: var(--app-surface); color: var(--app-texte); overflow: hidden;
}
.${id}-liste > li {
  display: flex; align-items: center; justify-content: space-between; gap: var(--espace-3);
  min-height: var(--ligne-liste); padding: 0 var(--espace-4); box-sizing: border-box;
}
.${id}-liste > li + li { border-top: var(--filet) solid var(--app-filet); }
.${id}-liste small { color: var(--app-secondaire); font-variant-numeric: tabular-nums; }
.${id}-etat { display: grid; justify-items: center; gap: var(--espace-3); padding: var(--espace-6); color: var(--app-secondaire); text-align: center; }
.${id}-etat button { min-height: var(--cible); min-width: var(--cible); padding: 0 var(--espace-4); }
.${id}-etat button:focus-visible { outline: var(--focus-largeur) solid var(--app-accent); outline-offset: var(--focus-decalage); }
`;
}

function fichiersServeur(id) {
  return {
    'module.mjs': `// Partie serveur de l'app ${id}. Chargée seulement par les rôles privé et unique : le rôle public ne charge aucun module.mjs.
import { creerRoutes } from './routes.mjs';

export function creerModule(outils) {
  return creerRoutes(outils);
}
`,
    'sources.mjs': `// Lectures de données de l'app ${id}. Données fictives : à remplacer par la lecture réelle, projetée champ par champ
// (jamais un objet brut du service). Une requête sortante passe par le transport épinglé (node outils/nouveau/source.mjs <nom>).
export async function lireExemple() {
  return [{ libelle: 'Exemple', valeur: '1' }];
}
`,
    'routes.mjs': `// Routes privées de l'app ${id}, toutes sous /admin/api/prive/${id}/.
import { repondreErreur, repondreJson } from '../../server/socle.js';
import { lireExemple } from './sources.mjs';

const ROUTE = '/admin/api/prive/${id}/exemple';
const ENTETES = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

// Le routeur des modules (server/index.js) exige déjà, avant d'appeler \`servir\`, une vraie session et, pour POST, PUT, PATCH et
// DELETE, l'origine exacte et l'en-tête X-CSRF de la session. Ne jamais contourner ce contrôle. GET et HEAD sont réservés à la lecture.
// Pour ajouter une écriture : déclarer la méthode attendue, borner le corps (lireJson(req, taille) de server/securite.js),
// valider chaque champ, répondre 405 aux autres méthodes et ajouter un test de refus (session, origine, CSRF, taille).
export function creerRoutes({ journal = () => {} } = {}) {
  return {
    accepte: (chemin) => chemin === ROUTE,
    async servir(req, res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...ENTETES, Allow: 'GET, HEAD' });
        return res.end();
      }
      try {
        if (req.method === 'HEAD') {
          res.writeHead(200, { ...ENTETES, 'Content-Type': 'application/json; charset=utf-8' });
          return res.end();
        }
        return repondreJson(res, 200, { lignes: await lireExemple() }, ENTETES);
      } catch {
        journal('[${id}] lecture impossible');
        return repondreErreur(res, 503);
      }
    },
  };
}
`,
  };
}

function testApp({ id, privee, serveur }) {
  const route = serveur ? `
test('la route d’exemple répond en lecture seule et refuse les autres méthodes', async () => {
  const dossierDonnees = mkdtempSync(join(tmpdir(), 'iportail-${id}-'));
  try {
    const { instance } = charger({ dossierDonnees });
    const ROUTE = '/admin/api/prive/${id}/exemple';
    assert.equal(instance.accepte(ROUTE), true);
    assert.equal(instance.accepte('/admin/api/prive/${id}/autre'), false);
    const repondre = async (methode) => {
      const reponse = { statut: null, corps: '', entetes: {},
        writeHead(statut, entetes) { this.statut = statut; this.entetes = entetes; },
        end(corps = '') { this.corps = String(corps); } };
      await instance.servir({ method: methode, headers: {} }, reponse, new URL('http://127.0.0.1' + ROUTE));
      return reponse;
    };
    const lecture = await repondre('GET');
    assert.equal(lecture.statut, 200);
    assert.deepEqual(JSON.parse(lecture.corps).lignes[0], { libelle: 'Exemple', valeur: '1' });
    assert.equal(lecture.entetes['Cache-Control'], 'private, no-store');
    for (const methode of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const refus = await repondre(methode);
      assert.equal(refus.statut, 405, methode);
      assert.equal(refus.entetes.Allow, 'GET, HEAD');
    }
  } finally { rmSync(dossierDonnees, { recursive: true, force: true }); }
});
` : '';
  return `// Contrôles de base de l'app ${id} : manifeste valide, chargement par le registre, retrait par MODULES_DESACTIVES.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerModules, lireManifestesModules } from '../../../server/prive/modules.js';

const ID = '${id}';
const racineModules = fileURLToPath(new URL('../../', import.meta.url));

// Charge cette app avec, au plus, trois autres apps sans partie serveur : le test reste léger et n'ouvre aucune donnée réelle.
function charger({ env = {}, dossierDonnees } = {}) {
  const journaux = [];
  const journal = (ligne) => journaux.push(String(ligne));
  const tous = lireManifestesModules(racineModules, journal);
  const autres = [...tous].filter(([id, meta]) => id !== ID && !existsSync(join(meta.dossier, 'module.mjs'))).slice(0, 3);
  const manifestes = new Map([[ID, tous.get(ID)], ...autres]);
  const modules = creerModules({ racine: racineModules, env, dossierDonnees, journal, manifestes });
  return { modules, instance: modules.get(ID), autres: autres.map(([id]) => id), journaux };
}

test('le manifeste est valide et lisible par le registre', () => {
  const brut = JSON.parse(readFileSync(join(racineModules, ID, 'manifest.json'), 'utf8'));
  assert.equal(brut.id, ID);
  assert.match(brut.id, /^[a-z][a-z0-9-]*$/);
  assert.ok(typeof brut.nom === 'string' && brut.nom.trim(), 'libellé « nom » non vide');
  assert.equal(brut.portee, '${privee ? 'privee' : 'publique'}');${privee ? `
  assert.equal(brut.sessionReelle, true, 'une app privée exige une vraie session');` : ''}
  const journaux = [];
  const lus = lireManifestesModules(racineModules, (ligne) => journaux.push(ligne));
  assert.equal(lus.get(ID)?.portee, brut.portee);
  assert.deepEqual(journaux, []);
});

test('le registre charge l’app, puis MODULES_DESACTIVES la retire sans toucher aux autres', () => {
  const dossierDonnees = mkdtempSync(join(tmpdir(), 'iportail-${id}-'));
  try {
    const present = charger({ dossierDonnees });
    assert.ok(present.instance, 'l’app est chargée');
    assert.deepEqual(present.journaux, []);
    const retire = charger({ env: { MODULES_DESACTIVES: ID }, dossierDonnees });
    assert.equal(retire.modules.has(ID), false, 'l’app désactivée est absente du registre');
    for (const autre of retire.autres) assert.ok(retire.modules.has(autre), 'l’app ' + autre + ' reste chargée');
  } finally { rmSync(dossierDonnees, { recursive: true, force: true }); }
});

test('l’interface expose ouvrirApp et reste rendue par nœuds', () => {
  const dossier = join(racineModules, ID, 'portail');
  const js = readFileSync(join(dossier, ID + '.js'), 'utf8');
  assert.match(js, /export function ouvrirApp/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/, 'jamais de HTML construit avec des données');
  assert.doesNotMatch(readFileSync(join(dossier, ID + '.css'), 'utf8'), /#[0-9a-f]{3,8}\\b/i, 'jetons du portail, pas de couleur en dur');
});
${route}`;
}

export function genererApp(argv) {
  const { positionnels, options } = lireArguments(argv, { booleens: ['privee', 'publique', 'serveur', 'plan'], valeurs: ['racine'] });
  if (positionnels.length !== 1) throw new ErreurUsage(USAGE);
  if (options.privee && options.publique) throw new ErreurUsage('Choisir --privee ou --publique, pas les deux.');
  const id = identifiantValide(positionnels[0], 'Identifiant d’app');
  const privee = !options.publique;
  const serveur = Boolean(options.serveur);
  if (serveur && !privee) throw new ErreurUsage('Le rôle public ne charge aucun module.mjs : --serveur exige une app privée.');
  const dossier = 'modules/' + id + '/';
  const fichiers = {
    [dossier + 'manifest.json']: manifeste({ id, privee, serveur }),
    [dossier + 'portail/' + id + '.js']: interfaceJs({ id, serveur }),
    [dossier + 'portail/' + id + '.css']: css(id),
    ...(serveur && Object.fromEntries(Object.entries(fichiersServeur(id)).map(([nom, texte]) => [dossier + nom, texte]))),
    [dossier + 'tests/module.test.js']: testApp({ id, privee, serveur }),
  };
  const chemins = ecrireFichiers(options.racine ?? RACINE_DEPOT, fichiers, { plan: options.plan });
  return { chemins, plan: Boolean(options.plan), suite: [
    'Décrire l’app dans manifest.json (description, données, accès réseau) ; un champ facultatif invalide est ignoré.',
    'Ajouter son entrée dans APPS_SOURCES (web/public/apps-sources-modele.js) et son icône (docs/direction-artistique.md) pour qu’elle apparaisse dans la bibliothèque.',
    'Si l’app est distribuée comme module optionnel : node outils/empreintes-distribution.mjs --ecrire.',
    'Lancer le test : node --test modules/' + id + '/tests/module.test.js',
  ] };
}

lancer(import.meta.url, genererApp);
