import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOSSIER_V1, emplacementVersionne, GENERATION, lireMarqueurStockage } from '../chemins-donnees.js';
import { estPreparationAutomatique } from '../stockage/preparation-volume.js';
import { lireSourcePrivee, preparerSourcePrivee, synchroniserDossier } from '../stockage/reprise-coffre.js';

export const CLE_DISPOSITION = 'PORTAIL_DISPOSITION';
export const LIMITE_DISPOSITION = 2 * 1024 ** 2;
export const VERSION_PROJECTION = 2;
const LIMITE_CHIFFREE = Math.ceil(LIMITE_DISPOSITION / 3) * 4 + 128;
const ANCIENNE = /^disposition-\d{6,16}\.json$/;
const HISTORIQUE = /^disposition-\d{6,16}\.json\.enc$/;
const empreinte = contenu => createHash('sha256').update(contenu).digest('hex');
const erreur = () => new Error('Reprise de la disposition privée impossible. Vérifiez le volume et le coffre.');

function lireDocument(octets) {
  try { return JSON.parse(octets); }
  catch { throw erreur(); }
}

export function decoderDisposition(valeur) {
  const octets = Buffer.from(valeur, 'base64');
  if (!octets.length || octets.length > LIMITE_DISPOSITION || octets.toString('base64') !== valeur) throw erreur();
  return octets;
}

export function repriseDispositionNecessaire(dossier, fichier, sauvegardes) {
  const contenu = lireSourcePrivee(dossier, fichier, LIMITE_DISPOSITION);
  if (contenu && lireDocument(contenu).dispositionCoffre !== VERSION_PROJECTION) return true;
  return anciennesCopies(sauvegardes).length > 0 || copiesInactives(dossier, fichier).some(copie =>
    lstatSync(copie.fichier, { throwIfNoEntry: false }) || anciennesCopies(copie.sauvegardes).length);
}

function copiesInactives(dossier, fichierActif) {
  const selection = lireMarqueurStockage(dossier);
  const copies = [];
  const racine = join(dossier, 'disposition.json');
  if (fichierActif !== racine && selection?.automatique !== true) {
    copies.push({ fichier: racine, sauvegardes: join(dossier, 'sauvegardes'), origine: 'origine' });
  }
  const versions = join(dossier, DOSSIER_V1);
  if (!lstatSync(versions, { throwIfNoEntry: false })?.isDirectory()) return copies;
  for (const entree of readdirSync(versions, { withFileTypes: true })) {
    if (!entree.isDirectory() || !GENERATION.test(entree.name) || estPreparationAutomatique(dossier, entree.name)) continue;
    const generation = join(versions, entree.name);
    const fichier = join(generation, emplacementVersionne('disposition.json'));
    if (fichier !== fichierActif) copies.push({ fichier, sauvegardes: join(generation, emplacementVersionne('sauvegardes')),
      origine: 'v1-' + entree.name });
  }
  return copies;
}

function anciennesCopies(dossier) {
  try {
    const info = lstatSync(dossier, { throwIfNoEntry: false });
    if (!info) return [];
    if (!info.isDirectory()) throw erreur();
    return readdirSync(dossier).filter(nom => ANCIENNE.test(nom));
  }
  catch (e) {
    if (e.code === 'ENOENT') return [];
    throw erreur();
  }
}

const estProjection = document => [1, VERSION_PROJECTION].includes(document?.dispositionCoffre);

export function lireDispositionHistorique(dossier, fichier) {
  try {
    const contenu = lireSourcePrivee(dossier, fichier, LIMITE_DISPOSITION);
    if (!contenu || estProjection(lireDocument(contenu))) return undefined;
    return contenu.toString('base64');
  } catch { return ''; }
}

function ecrireAtomiquement(fichier, contenu, avantPublication = () => {}, date) {
  const temporaire = fichier + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    writeFileSync(temporaire, contenu, { mode: 0o600, flag: 'wx', flush: true });
    if (date) utimesSync(temporaire, date, date);
    avantPublication();
    renameSync(temporaire, fichier);
    synchroniserDossier(fichier);
  } finally { rmSync(temporaire, { force: true }); }
}

export function creerDispositionCoffre({ dossierDonnees, fichier, sauvegardes, fichierCoffre, coffre, verifier, preparerPublication }) {
  const lire = (chemin, limite = LIMITE_DISPOSITION) => lireSourcePrivee(dossierDonnees, chemin, limite);
  const preparer = chemin => preparerSourcePrivee(dossierDonnees, chemin, LIMITE_DISPOSITION);
  const valeur = () => coffre.lire(CLE_DISPOSITION);
  function copieHistorique(nom, contenu, date) {
    const chemin = join(sauvegardes, nom + '.enc');
    let copie = lire(chemin, LIMITE_CHIFFREE);
    if (!copie) {
      ecrireAtomiquement(chemin, coffre.historiqueDisposition.chiffrer(nom, contenu), undefined, date);
      copie = lire(chemin, LIMITE_CHIFFREE);
    }
    if (!copie || empreinte(coffre.historiqueDisposition.dechiffrer(nom, copie)) !== empreinte(contenu)) throw erreur();
  }
  function reprendreCopie(chemin, nom) {
    const source = preparer(chemin);
    if (!source) return;
    copieHistorique(nom, source.contenu, lstatSync(chemin).mtime);
    source.verifier();
    unlinkSync(chemin);
    synchroniserDossier(chemin);
  }
  function migrerHistorique() {
    for (const nom of anciennesCopies(sauvegardes)) reprendreCopie(join(sauvegardes, nom), nom);
    for (const copie of copiesInactives(dossierDonnees, fichier)) {
      reprendreCopie(copie.fichier, `disposition-${copie.origine}.json`);
      for (const nom of anciennesCopies(copie.sauvegardes)) {
        reprendreCopie(join(copie.sauvegardes, nom), nom.replace('disposition-', `disposition-${copie.origine}-`));
      }
    }
  }
  function publier(octets, avant = preparer(fichier)) {
    const anterieure = avant && lireDocument(avant.contenu);
    const publication = preparerPublication(lireDocument(octets), anterieure?.meteoServeur);
    const copie = Buffer.from(JSON.stringify({ ...publication, dispositionCoffre: VERSION_PROJECTION }));
    if (avant?.contenu.equals(copie)) return;
    ecrireAtomiquement(fichier, copie, () => {
      if (avant) avant.verifier();
      else if (lire(fichier)) throw erreur();
    });
  }
  function conserver(octets) {
    if (octets.length > LIMITE_DISPOSITION || !verifier(lireDocument(octets))) throw erreur();
    const encodee = octets.toString('base64');
    if (valeur() !== encodee) coffre.ecrire(CLE_DISPOSITION, encodee);
    const relue = coffre.historiqueDisposition.relire();
    if (typeof relue !== 'string' || empreinte(decoderDisposition(relue)) !== empreinte(octets)) throw erreur();
    synchroniserDossier(fichierCoffre);
  }
  function charger() {
    const source = preparer(fichier);
    const document = source && lireDocument(source.contenu);
    if (!estProjection(document) && source) {
      if (valeur() !== undefined && !source.contenu.equals(decoderDisposition(valeur()))) throw erreur();
      conserver(source.contenu);
    }
    if (estProjection(document) && valeur() === undefined) throw erreur();
    migrerHistorique();
    return actualiser(source);
  }
  function actualiser(source) {
    const encodee = valeur();
    if (encodee === undefined) return null;
    const octets = decoderDisposition(encodee);
    publier(octets, source);
    return octets;
  }
  return {
    charger, actualiser, valeur,
    ecrire(disposition, rev) {
      if (valeur() !== undefined) copieHistorique(`disposition-${String(rev).padStart(6, '0')}.json`, decoderDisposition(valeur()));
      const octets = Buffer.from(JSON.stringify(disposition));
      conserver(octets);
      publier(octets);
      const anciennes = readdirSync(sauvegardes).filter(nom => HISTORIQUE.test(nom))
        .sort((a, b) => a.length - b.length || a.localeCompare(b));
      for (const nom of anciennes.slice(0, -20)) unlinkSync(join(sauvegardes, nom));
    },
  };
}
