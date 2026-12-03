import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { cheminsDonnees } from '../chemins-donnees.js';
import { lireSourcePrivee, synchroniserDossier } from './reprise-coffre.js';

function chemins(dossier) {
  const { atelierCompte } = cheminsDonnees(resolve(dossier));
  const prive = dirname(atelierCompte);
  return { prive, atelierCompte, marqueur: join(prive, 'compte-dissociation') };
}

export function etatDissociation(dossier) {
  const { marqueur } = chemins(dossier);
  const etat = lireSourcePrivee(resolve(dossier), marqueur, 16)?.toString();
  if (etat === undefined || ['purge', 'dissocie', 'associe-coffre', 'associe-fichier'].includes(etat)) return etat;
  throw new Error('Marqueur de dissociation invalide.');
}

function ecrireEtat(dossier, etat) {
  const { prive, marqueur } = chemins(dossier);
  let parent = resolve(dossier);
  for (const nom of relative(parent, prive).split('/')) {
    if (!nom || nom === '..') throw new Error('Répertoire Atelier invalide.');
    parent = join(parent, nom);
    try { mkdirSync(parent, { mode: 0o700 }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
    if (!lstatSync(parent).isDirectory()) throw new Error('Répertoire Atelier invalide.');
    synchroniserDossier(parent);
  }
  const temporaire = marqueur + '.' + randomBytes(8).toString('hex') + '.tmp';
  writeFileSync(temporaire, etat, { mode: 0o600, flag: 'wx', flush: true });
  try { renameSync(temporaire, marqueur); }
  catch (err) { unlinkSync(temporaire); throw err; }
  synchroniserDossier(marqueur);
}

export function confirmerAssociation(dossier, dansCoffre) {
  if (etatDissociation(dossier) === 'dissocie') ecrireEtat(dossier, dansCoffre ? 'associe-coffre' : 'associe-fichier');
}

function effacerFichier(fichier) {
  try {
    if (!lstatSync(dirname(fichier)).isDirectory()) throw new Error('Répertoire Atelier invalide.');
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  try { unlinkSync(fichier); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  synchroniserDossier(fichier);
  try { lstatSync(fichier); }
  catch (err) { if (err.code === 'ENOENT') return; throw err; }
  throw new Error('Le fichier de compte est encore présent.');
}

export async function dissocierCompte(dossier, { arreter, effacerCoffre }) {
  ecrireEtat(dossier, 'purge');
  await arreter();
  const { prive, atelierCompte } = chemins(dossier);
  for (const fichier of [atelierCompte, join(prive, 'account-session.json'),
    join(prive, 'imprimante-suivie'), join(prive, '.imprimante-suivie.tmp'),
    join(prive, 'anycubic-token'), join(prive, 'slicer-token', 'anycubic-token')]) {
    effacerFichier(fichier);
  }
  effacerCoffre();
  ecrireEtat(dossier, 'dissocie');
}
