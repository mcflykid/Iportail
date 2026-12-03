import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

export const MAX_CAPTEURS_HWMON = 16;
export const ID_CAPTEUR_HWMON = /^h[a-f0-9]{16}$/;
const NOM_PUCE = /^hwmon\d{1,4}$/;
const NOM_ENTREE = /^temp([1-9]\d{0,2})_input$/;
const LIBELLE = /[^\p{L}\p{M}\p{N} ._()+·-]/gu;
const nomCourt = (texte, taille) => String(texte ?? '').replace(LIBELLE, ' ').replace(/ +/g, ' ').trim().slice(0, taille);

function cheminInterne(racine, chemin) {
  const rel = relative(racine, chemin);
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep) ? rel : null;
}

async function entrees(chemin, motif) {
  const noms = [];
  try {
    let lues = 0;
    for await (const entree of await opendir(chemin)) {
      if (motif.test(entree.name)) noms.push(entree.name);
      if (++lues === 256) break;
    }
  } catch { /* Montage ou capteur indisponible. */ }
  return noms.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
}

async function lireAttribut(chemin) {
  try {
    const fichier = await open(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!(await fichier.stat()).isFile()) return '';
      const tampon = Buffer.alloc(128);
      const { bytesRead } = await fichier.read(tampon);
      return bytesRead < tampon.length ? tampon.toString('utf8', 0, bytesRead).trim() : '';
    } finally { await fichier.close(); }
  } catch { return ''; }
}

function degresCapteur(texte) {
  if (!/^-?\d{1,6}$/.test(texte)) return null;
  const valeur = Number(texte);
  return valeur >= -40_000 && valeur <= 150_000 ? valeur / 1000 : null;
}

/** Lit uniquement les libellés de température connus pour désigner le boîtier CPU. */
export async function lireTemperatureCpuHwmon(racineSys) {
  if (!racineSys || !isAbsolute(racineSys)) return null;
  const racine = await realpath(racineSys).catch(() => null);
  if (!racine) return null;
  const classe = await realpath(join(racine, 'class/hwmon')).catch(() => null);
  if (!classe || !cheminInterne(racine, classe)) return null;

  const candidats = [];
  const puces = await entrees(classe, NOM_PUCE);
  for (const entree of puces.slice(0, 64)) {
    const chemin = await realpath(join(classe, entree)).catch(() => null);
    if (!chemin || !cheminInterne(racine, chemin)) continue;
    const puce = await lireAttribut(join(chemin, 'name'));
    if (puce !== 'coretemp' && puce !== 'k10temp') continue;

    for (const fichier of (await entrees(chemin, NOM_ENTREE)).slice(0, 64)) {
      const [, indice] = NOM_ENTREE.exec(fichier);
      const [libelle, texte] = await Promise.all([
        lireAttribut(join(chemin, `temp${indice}_label`)),
        lireAttribut(join(chemin, fichier)),
      ]);
      let priorite;
      if (puce === 'coretemp' && /^Package id \d+$/i.test(libelle)) priorite = 0;
      else if (puce === 'k10temp' && /^Tdie$/i.test(libelle)) priorite = 1;
      else if (puce === 'k10temp' && /^Tctl$/i.test(libelle)) priorite = 2;
      else continue;

      const valeur = degresCapteur(texte);
      if (valeur === null) continue;
      const paquet = puce === 'coretemp' ? Number(/\d+$/.exec(libelle)[0]) : 0;
      candidats.push({ priorite, paquet, indice: Number(indice), valeur });
    }
  }
  candidats.sort((a, b) => a.priorite - b.priorite || a.paquet - b.paquet || a.indice - b.indice);
  return candidats[0]?.valeur ?? null;
}

export async function lireCapteursHwmon(racineSys) {
  if (!racineSys || !isAbsolute(racineSys)) return {};
  const racine = await realpath(racineSys).catch(() => null);
  if (!racine) return {};
  const classe = await realpath(join(racine, 'class/hwmon')).catch(() => null);
  if (!classe || !cheminInterne(racine, classe)) return {};

  const puces = await Promise.all((await entrees(classe, NOM_PUCE)).slice(0, 64).map(async (entree) => {
    const chemin = await realpath(join(classe, entree)).catch(() => null);
    const rel = chemin && cheminInterne(racine, chemin);
    if (!rel) return null;
    const peripherique = await realpath(join(chemin, 'device')).catch(() => null);
    const nomPuce = await lireAttribut(join(chemin, 'name'));
    const nom = nomCourt(nomPuce, 16);
    if (!nom) return null;
    const stable = (peripherique && cheminInterne(racine, peripherique)) ||
      rel.replace(/(?:^|\/)hwmon\d{1,4}$/, '');
    return { chemin, stable, nom, nomPuce };
  }));
  const capteurs = {};
  for (const { chemin, stable, nom, nomPuce } of puces.filter(Boolean).sort((a, b) =>
    a.stable.localeCompare(b.stable) || a.nom.localeCompare(b.nom))) {
    for (const fichier of await entrees(chemin, NOM_ENTREE)) {
      const [, indice] = NOM_ENTREE.exec(fichier);
      const id = 'h' + createHash('sha256').update(JSON.stringify([stable, nomPuce, indice])).digest('hex').slice(0, 16);
      if (Object.hasOwn(capteurs, id)) continue;
      const [libelle, texte] = await Promise.all([
        lireAttribut(join(chemin, `temp${indice}_label`)), lireAttribut(join(chemin, fichier)),
      ]);
      const brut = /^-?\d{1,6}$/.test(texte) ? Number(texte) : NaN;
      const valeur = brut >= -40_000 && brut <= 150_000 ? brut / 1000 : null;
      capteurs[id] = [nom + ' · ' + (nomCourt(libelle, 20) || 'Sonde ' + indice), valeur];
      if (Object.keys(capteurs).length === MAX_CAPTEURS_HWMON) return capteurs;
    }
  }
  return capteurs;
}

export function capteursHwmonValides(capteurs) {
  const propres = {};
  for (const [id, releve] of Object.entries(capteurs ?? {})) {
    if (!ID_CAPTEUR_HWMON.test(id) || !Array.isArray(releve) || typeof releve[0] !== 'string') continue;
    const nom = nomCourt(releve[0], 39);
    if (!nom) continue;
    const valeur = releve[1];
    propres[id] = [nom, Number.isFinite(valeur) && valeur >= -40 && valeur <= 150 ? valeur : null];
    if (Object.keys(propres).length === MAX_CAPTEURS_HWMON) break;
  }
  return propres;
}
