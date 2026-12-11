// Reprise des quatre fichiers historiques dans le coffre, bornée au volume géré par l’hôte.
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { cheminsDonnees } from '../chemins-donnees.js';
import { CERTIFICATS_MQTT, LIMITE_FICHIER_MATERIEL, emballerMateriel, montageMaterielExterne } from './coffre-materiel-atelier3d.js';
const DROITS_MATERIEL_HISTORIQUE = 'droits_dossier';

export function cheminsMateriel(dossierDonnees, env) {
  const chemins = cheminsDonnees(dossierDonnees);
  return { ...chemins, racineMateriel: resolve(dossierDonnees),
    clientMonte: montageMaterielExterne(env.ANYCUBIC_CLIENT_FILE, chemins.atelierClient),
    mqttMonte: montageMaterielExterne(env.ANYCUBIC_MQTT_DIR, chemins.atelierMqtt) };
}

function lireDossier(dossier) {
  try {
    const stat = lstatSync(dossier);
    if (!stat.isDirectory()) throw new Error('Dossier du matériel non confiné');
    if (stat.mode & 0o022) {
      throw Object.assign(new Error('Dossier du matériel non confiné'), { code: DROITS_MATERIEL_HISTORIQUE });
    }
    return stat;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function lireAncien(chemin) {
  let fd;
  try {
    const avant = lstatSync(chemin);
    if (!avant.isFile() || avant.nlink !== 1 || avant.size < 1 || avant.size > LIMITE_FICHIER_MATERIEL) {
      throw new Error('Fichier client historique non conforme');
    }
    fd = openSync(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!memeFichier(avant, stat)) throw new Error('Fichier client historique modifié');
    const octets = Buffer.alloc(stat.size + 1);
    let taille = 0;
    while (taille < octets.length) {
      const lu = readSync(fd, octets, taille, octets.length - taille, null);
      if (!lu) break;
      taille += lu;
    }
    if (taille !== stat.size || !memeFichier(stat, fstatSync(fd))) throw new Error('Fichier client historique modifié');
    return { chemin, stat, valeur: emballerMateriel(octets.subarray(0, taille)) };
  } catch (e) {
    if (e.code === 'ENOENT' && fd === undefined) return null;
    throw e;
  } finally { if (fd !== undefined) closeSync(fd); }
}

function memeFichier(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mode === b.mode &&
    a.nlink === b.nlink && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs;
}

function synchroniser(chemin) {
  const fd = openSync(chemin, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function migrerMateriel(chemins, coffre, installationLocale) {
  if (chemins.clientMonte && chemins.mqttMonte) return;
  const vendor = dirname(chemins.atelierClient);
  const relatif = relative(chemins.racineMateriel, vendor);
  if (!relatif || relatif.split(sep).includes('..')) throw new Error('Dossier du matériel non confiné');
  const dossiers = new Map();
  let dossier = chemins.racineMateriel;
  for (const segment of relatif.split(sep)) {
    dossier = join(dossier, segment);
    const stat = lireDossier(dossier);
    if (!stat) return;
    dossiers.set(dossier, stat);
  }
  const ancienProfil = chemins.clientMonte ? null : lireAncien(chemins.atelierClient);
  const ancienMqtt = {};
  if (!chemins.mqttMonte) {
    const stat = lireDossier(chemins.atelierMqtt);
    if (stat) {
      dossiers.set(chemins.atelierMqtt, stat);
      for (const [cle, nom] of Object.entries(CERTIFICATS_MQTT)) {
        const fichier = lireAncien(join(chemins.atelierMqtt, nom));
        if (fichier) ancienMqtt[cle] = fichier;
      }
    }
  }
  const aRetirer = [
    ...(ancienProfil ? [{ type: 'profil', fichier: ancienProfil }] : []),
    ...Object.entries(ancienMqtt).map(([cle, fichier]) => ({ type: 'mqtt:' + cle, fichier })),
  ];
  if (!aRetirer.length) return;
  if (!installationLocale?.supprimerMaterielHistorique) throw new Error('Suppression du matériel historique indisponible');
  const existe = coffre.lire();
  const candidat = existe ?? { v: 1, installeeLe: null, profil: null, mqtt: null };
  if (ancienProfil) {
    if (candidat.profil && candidat.profil.sha256 !== ancienProfil.valeur.sha256) throw new Error('Profil historique différent');
    candidat.profil ??= ancienProfil.valeur;
  }
  if (Object.keys(ancienMqtt).length) {
    if (candidat.mqtt) {
      for (const [cle, fichier] of Object.entries(ancienMqtt)) {
        if (candidat.mqtt[cle].sha256 !== fichier.valeur.sha256) throw new Error('Matériel historique différent');
      }
    } else {
      if (Object.keys(ancienMqtt).length !== Object.keys(CERTIFICATS_MQTT).length) throw new Error('Lot historique incomplet');
      candidat.mqtt = Object.fromEntries(Object.entries(ancienMqtt).map(([cle, fichier]) => [cle, fichier.valeur]));
      candidat.installeeLe = new Date(Math.max(...Object.values(ancienMqtt).map(f => f.stat.mtimeMs))).toISOString();
    }
  }
  coffre.ecrire(candidat);
  synchroniser(chemins.coffre);
  synchroniser(dirname(chemins.coffre));
  const persiste = coffre.relire();
  if (JSON.stringify(persiste) !== JSON.stringify(candidat)) throw new Error('Relecture du matériel impossible');
  for (const [parent, stat] of dossiers) {
    const courant = lireDossier(parent);
    if (!courant || courant.dev !== stat.dev || courant.ino !== stat.ino) throw new Error('Dossier historique modifié');
  }
  // Vérifie chaque ancien fichier à nouveau avant tout retrait. Aucun fichier voisin n’est supprimé.
  for (const { fichier } of aRetirer) {
    const courant = lireAncien(fichier.chemin);
    if (!courant || !memeFichier(fichier.stat, courant.stat) || courant.valeur.sha256 !== fichier.valeur.sha256) {
      throw new Error('Matériel historique modifié');
    }
  }
  for (const { type, fichier } of aRetirer) {
    if (!memeFichier(fichier.stat, lstatSync(fichier.chemin))) throw new Error('Matériel historique modifié');
    installationLocale.supprimerMaterielHistorique(type, fichier.stat);
  }
}
