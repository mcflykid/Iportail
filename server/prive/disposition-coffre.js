import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readdirSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  try { return readdirSync(sauvegardes).some(nom => ANCIENNE.test(nom)); }
  catch (e) {
    if (e.code === 'ENOENT') return false;
    throw erreur();
  }
}

const estProjection = document => [1, VERSION_PROJECTION].includes(document?.dispositionCoffre);

export function dispositionDependDuCoffre(dossier, fichier) {
  const contenu = lireSourcePrivee(dossier, fichier, LIMITE_DISPOSITION);
  return Boolean(contenu && estProjection(lireDocument(contenu)));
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
  function migrerHistorique() {
    for (const nom of readdirSync(sauvegardes).filter(nom => ANCIENNE.test(nom))) {
      const chemin = join(sauvegardes, nom);
      const source = preparer(chemin);
      if (!source) continue;
      copieHistorique(nom, source.contenu, lstatSync(chemin).mtime);
      source.verifier();
      unlinkSync(chemin);
      synchroniserDossier(chemin);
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
