#!/usr/bin/env node
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { definitions } from '../server/catalogue/definitions.js';
import { creerBoutique } from '../server/prive/boutique.js';
import { ACCES, creerAcces } from '../server/prive/acces.js';
import { MESURES_SUPERVISION, SERVICES_PRIVES } from '../server/disposition.js';
import { FAMILLES, NATURES, familleDe, natureDe } from '../web/public/services-modele.js';

const racine = new URL('../', import.meta.url);
const fichier = (nom) => readFileSync(new URL(nom, racine), 'utf8');
const aFamilleDirecte = (id) => familleDe(id, 'Médias') === familleDe(id, 'Utilitaires');
const ID = /^[a-z0-9][a-z0-9-]*$/;

export function verifierRegistre(lignes, declarations = []) {
  const erreurs = [];
  const ajouter = (code, id, message) => erreurs.push({ code, id, message });
  function doublons(ids, origine) {
    const vus = new Set();
    for (const id of ids) {
      if (vus.has(id)) ajouter('doublon', id, 'identifiant en doublon dans ' + origine);
      vus.add(id);
    }
  }
  for (const [origine, ids] of declarations) doublons(ids, origine);
  doublons(lignes.map(({ id }) => id), 'les fiches et types du portail');
  for (const { id, nature, famille, explicite, icone, fichierIcone, iconeGenerique, acces } of lignes) {
    if (!ID.test(id)) ajouter('identifiant', id, 'identifiant invalide');
    if (!explicite || !FAMILLES.includes(famille)) ajouter('famille', id, 'famille implicite ou inconnue');
    if (!fichierIcone) ajouter('icone', id, 'référence « ' + icone + ' » sans fichier correspondant dans assets/');
    else if (iconeGenerique) ajouter('icone-boutique', id, 'icône présente dans assets/ mais non résolue par la Boutique');
    const adresse = acces.some(({ id }) => ['url', 'adresse', 'hote'].includes(id));
    const cle = acces.some(({ secret }) => secret === true);
    const docker = acces.some(({ id }) => id === 'conteneur');
    if (nature === 'materiel' && docker) ajouter('nature', id, 'le matériel demande un nom de conteneur Docker');
    else if (nature === 'conteneur' && (cle || adresse || !docker || acces.length !== 1)) {
      ajouter('nature', id, 'le conteneur doit demander uniquement son nom Docker');
    } else if (nature === 'service' && !adresse && !cle) ajouter('nature', id, 'le service ne demande ni adresse ni clé');
    else if (nature !== 'widget' && !Object.hasOwn(NATURES, nature)) ajouter('nature', id, 'nature inconnue');
  }
  return erreurs;
}

// Les tableaux restent privés dans les fichiers de Claude. On lit uniquement leurs
// littéraux d’identifiants, sans évaluer leur source ni accéder aux données d’exécution.
function listeLitterale(source, motif) {
  const liste = motif.exec(source)?.[1];
  if (!liste || !/^\s*'[a-z0-9-]+'(?:\s*,\s*'[a-z0-9-]+')*\s*,?\s*$/.test(liste)) {
    throw new Error('Le format d’une liste privée du registre a changé.');
  }
  return [...liste.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
}
const cheminIcones = ['assets/icons', 'assets/icons-v2', 'assets/icons-v2/pictos'];
function indexerIcones() {
  const index = new Map();
  for (const dossier of cheminIcones) {
    for (const entree of readdirSync(new URL(dossier + '/', racine), { withFileTypes: true })) {
      if (!entree.isFile() || !/^[a-z0-9-]+\.(svg|png|webp)$/.test(entree.name)) continue;
      const id = entree.name.split('.')[0];
      if (!index.has(id)) index.set(id, dossier + '/' + entree.name);
    }
  }
  return index;
}

export async function obtenirRegistre() {
  const modele = fichier('web/public/services-modele.js');
  const materiels = listeLitterale(modele, /const MATERIEL = new Set\(\[([^\]]+)\]\);/);
  const types = listeLitterale(fichier('server/disposition.js'), /const TYPES_WIDGET = \[([^\]]+)\];/);
  const categorieModele = /const PAR_CATEGORIE = Object\.freeze\(\{([^}]+)\}\);/.exec(modele)?.[1];
  if (!categorieModele) throw new Error('La table des catégories du registre est introuvable.');
  const categories = new Set([...categorieModele.matchAll(/([\p{L}]+):/gu)].map((m) => m[1]));
  const iconographie = indexerIcones();
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-registre-'));
  try {
    const coffre = { lire: () => undefined, existe: () => false };
    const env = Object.freeze({});
    const acces = creerAcces({ coffre, env });
    const boutique = creerBoutique({ dossier, env, coffre, acces, iconeLocale: (nom) => nom });
    const vitrine = await boutique.lister();
    const typesVitrine = new Set(vitrine.map(({ typeWidget }) => typeWidget).filter(Boolean));
    const servicesVitrine = new Set(vitrine.filter(({ typeWidget }) => !typeWidget).map(({ id }) => id));
    const defs = new Map(definitions.map((d) => [d.id, d]));
    const sourceAcces = acces.etat();
    const complement = [
      ...materiels.filter((id) => !servicesVitrine.has(id)).map((id) => ({ id, nature: natureDe(id) })),
      ...[...types, 'prive-service', ...MESURES_SUPERVISION.map((m) => 'prive-stats-' + m)]
        .filter((id) => !typesVitrine.has(id)).map((id) => ({ id, typeWidget: id })),
    ];
    const lignes = [];
    for (const item of [...vitrine, ...complement]) {
      const { id, nature, typeWidget, config } = item;
      const fiche = servicesVitrine.has(id) && !typeWidget ? await boutique.fiche(id) : null;
      const champs = (fiche?.acces ?? sourceAcces[id] ?? []).map(({ id, libelle, secret }) => ({ id, libelle, secret }));
      if (id === 'conteneur' || config?.conteneur !== undefined) champs.push({ id: 'conteneur', libelle: 'Nom Docker', secret: false });
      const icone = item.icone || id;
      const fichierIcone = iconographie.get(icone);
      lignes.push({
        id, nature: typeWidget ? 'widget' : nature, famille: item.categorie ?? familleDe(id),
        explicite: aFamilleDirecte(id) || (defs.has(id) && categories.has(defs.get(id).categorie)),
        icone, fichierIcone, iconeGenerique: Boolean(item.icone && fichierIcone && !fichierIcone.startsWith('assets/icons/')), estEnBoutique: Boolean(fiche || typesVitrine.has(id)), acces: champs,
      });
    }
    lignes.sort((a, b) => a.id.localeCompare(b.id, 'fr'));
    return {
      lignes,
      declarations: [
        ['les définitions du catalogue', definitions.map(({ id }) => id)],
        ['les services privés', SERVICES_PRIVES], ['les types persistés', types],
        ['les identifiants de matériel', materiels],
      ],
    };
  } finally { await rm(dossier, { recursive: true, force: true }); }
}

function cellule(v) { return String(v).replaceAll('|', '\\|').replaceAll('\n', ' '); }
function tableau(lignes) {
  return ['| Identifiant | Nature | Famille | Ce que la Boutique demande |',
    '|---|---|---|---|',
    ...lignes.map(({ id, nature, famille, explicite, estEnBoutique, acces }) => {
      const champs = acces.map(({ libelle }) => libelle).join(', ');
      const demande = estEnBoutique ? champs || 'Aucun accès' : 'Hors Boutique';
      return '| ' + [`\`${id}\``, NATURES[nature]?.libelle ?? 'Type de widget', famille + (explicite ? '' : ' (implicite)'), demande].map(cellule).join(' | ') + ' |';
    }),
  ].join('\n');
}
async function principal() {
  const { lignes, declarations } = await obtenirRegistre();
  const erreurs = verifierRegistre(lignes, declarations);
  if (process.argv.includes('--markdown')) console.log(tableau(lignes));
  else if (process.argv.includes('--json')) console.log(JSON.stringify(erreurs, null, 2));
  else {
    console.log(`Registre du portail · ${lignes.length} entrées · ${erreurs.length} incohérence(s)`);
    for (const { id, message } of erreurs) console.log(`- ${id} : ${message}`);
  }
  if (erreurs.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((e) => { console.error('Vérification interrompue. ' + e.message); process.exitCode = 2; });
}
