import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cheminsDonnees } from '../../server/chemins-donnees.js';
import { CERTIFICATS_MQTT, LIMITE_FICHIER_MATERIEL, LIMITE_MATERIEL_ATELIER3D, emballerMateriel,
  empreinteMateriel, lireFichierMateriel, validerMaterielAtelier3d } from '../../server/prive/coffre-materiel-atelier3d.js';

const preparateur = fileURLToPath(new URL('./outils/preparer-materiel-client.py', import.meta.url));
export const DROITS_MATERIEL_HISTORIQUE = 'droits_dossier';

export function cheminsMateriel(dossierDonnees, env) {
  const chemins = cheminsDonnees(dossierDonnees);
  const montage = (fourni, gere) => fourni && resolve(fourni) !== resolve(gere) ? fourni : null;
  return { ...chemins, racineMateriel: resolve(dossierDonnees),
    clientMonte: montage(env.ANYCUBIC_CLIENT_FILE, chemins.atelierClient),
    mqttMonte: montage(env.ANYCUBIC_MQTT_DIR, chemins.atelierMqtt) };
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

export function migrerMateriel(chemins, coffre) {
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
  const aRetirer = [ancienProfil, ...Object.values(ancienMqtt)].filter(Boolean);
  if (!aRetirer.length) return;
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
  for (const fichier of aRetirer) {
    const courant = lireAncien(fichier.chemin);
    if (!courant || !memeFichier(fichier.stat, courant.stat) || courant.valeur.sha256 !== fichier.valeur.sha256) {
      throw new Error('Matériel historique modifié');
    }
  }
  for (const fichier of aRetirer) {
    if (!memeFichier(fichier.stat, lstatSync(fichier.chemin))) throw new Error('Matériel historique modifié');
    unlinkSync(fichier.chemin);
  }
}

export async function materialiserPourLecteur(tmp, item, chemins) {
  const options = { mode: 0o600, flag: 'wx' };
  const env = {
    // Ces variables ne contiennent que des chemins. Le lecteur ne replie pas sur un ancien fichier géré.
    ANYCUBIC_CLIENT_FILE: chemins.clientMonte || join(tmp, 'client.json'),
    ANYCUBIC_MQTT_DIR: chemins.mqttMonte || join(tmp, 'mqtt'),
  };
  if (!chemins.clientMonte && item?.profil) await writeFile(env.ANYCUBIC_CLIENT_FILE, lireFichierMateriel(item.profil), options);
  if (!chemins.mqttMonte && item?.mqtt) {
    await mkdir(env.ANYCUBIC_MQTT_DIR, { mode: 0o700 });
    for (const [cle, nom] of Object.entries(CERTIFICATS_MQTT)) {
      await writeFile(join(env.ANYCUBIC_MQTT_DIR, nom), lireFichierMateriel(item.mqtt[cle]), options);
    }
  }
  return env;
}

export async function telechargerMateriel(python, env, profilExistant) {
  const proc = spawn(python, ['-B', preparateur, '--vers-coffre', ...(profilExistant ? ['--mqtt-seul'] : [])], {
    env, stdio: ['ignore', 'ignore', 'ignore', 'pipe'], timeout: 40_000, killSignal: 'SIGKILL',
  });
  const fin = new Promise((ok, echec) => {
    proc.once('error', echec);
    proc.once('close', code => code === 0 ? ok() : echec(new Error('Récupération du matériel indisponible')));
  });
  // Le canal n’est ni stdout ni stderr. Toujours attendre le code du processus, même en cas de réponse invalide.
  const flux = (async () => {
    const morceaux = [];
    let taille = 0;
    for await (const bloc of proc.stdio[3]) {
      taille += bloc.length;
      if (taille > LIMITE_MATERIEL_ATELIER3D) {
        proc.kill('SIGKILL');
        throw new Error('Réponse du préparateur trop grande');
      }
      morceaux.push(bloc);
    }
    return Buffer.concat(morceaux);
  })();
  const [, message] = await Promise.all([fin, flux]);
  try {
    const item = JSON.parse(message.toString('utf8'));
    return validerMaterielAtelier3d({ ...item, installeeLe: new Date().toISOString(),
      profil: profilExistant ?? item.profil });
  } catch { throw new Error('Récupération du matériel non vérifiée'); }
}
