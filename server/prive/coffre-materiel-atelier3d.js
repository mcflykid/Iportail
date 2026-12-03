import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export const CLE_MATERIEL_ATELIER3D = 'ATELIER3D_MATERIEL_CLIENT';
export const LIMITE_FICHIER_MATERIEL = 64 * 1024;
export const LIMITE_MATERIEL_ATELIER3D = 360 * 1024;
export const CERTIFICATS_MQTT = Object.freeze({
  ca: 'anycubic_mqqt_tls_ca.crt',
  certificat: 'anycubic_mqqt_tls_client.crt',
  cle: 'anycubic_mqqt_tls_client.key',
});

export const empreinteMateriel = contenu => createHash('sha256').update(contenu).digest('hex');
export const emballerMateriel = contenu => ({ base64: contenu.toString('base64'), sha256: empreinteMateriel(contenu) });

export function materielsAtelier3dIdentiques(a, b) {
  return a !== null && b !== null && a.profil?.sha256 === b.profil?.sha256 &&
    Object.keys(CERTIFICATS_MQTT).every(nom => a.mqtt?.[nom].sha256 === b.mqtt?.[nom].sha256);
}

export function montageMaterielExterne(fourni, gere) {
  return fourni && resolve(fourni) !== resolve(gere) ? fourni : null;
}

export function importMaterielBloque(dossier, chemins, env) {
  if (montageMaterielExterne(env.ANYCUBIC_CLIENT_FILE, chemins.atelierClient) ||
      montageMaterielExterne(env.ANYCUBIC_MQTT_DIR, chemins.atelierMqtt)) return true;
  const present = chemin => {
    let parent = resolve(dossier);
    const segments = relative(parent, chemin).split(sep);
    if (segments.includes('..')) return true;
    try {
      for (const [index, segment] of segments.entries()) {
        parent = join(parent, segment);
        const info = lstatSync(parent);
        if (index === segments.length - 1 || !info.isDirectory() || (info.mode & 0o022)) return true;
      }
    } catch (e) { return e.code !== 'ENOENT'; }
    return false;
  };
  return present(chemins.atelierClient) ||
    Object.values(CERTIFICATS_MQTT).some(nom => present(join(chemins.atelierMqtt, nom)));
}

function champs(objet, noms) {
  return objet && typeof objet === 'object' && !Array.isArray(objet) &&
    Object.keys(objet).length === noms.length && noms.every(nom => Object.hasOwn(objet, nom));
}

export function lireFichierMateriel(fichier) {
  if (!champs(fichier, ['base64', 'sha256']) || typeof fichier.base64 !== 'string' ||
      fichier.base64.length > Math.ceil(LIMITE_FICHIER_MATERIEL / 3) * 4 ||
      !/^[a-f0-9]{64}$/.test(fichier.sha256 ?? '')) throw new Error('Matériel client invalide');
  const octets = Buffer.from(fichier.base64, 'base64');
  if (!octets.length || octets.length > LIMITE_FICHIER_MATERIEL || octets.toString('base64') !== fichier.base64 ||
      empreinteMateriel(octets) !== fichier.sha256) throw new Error('Intégrité du matériel client non vérifiée');
  return octets;
}

export function validerMaterielAtelier3d(item) {
  if (!champs(item, ['v', 'installeeLe', 'profil', 'mqtt']) || item.v !== 1 || (!item.profil && !item.mqtt) ||
      (item.installeeLe !== null && (typeof item.installeeLe !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(item.installeeLe) ||
        !Number.isFinite(Date.parse(item.installeeLe))))) throw new Error('Matériel client invalide');
  if (item.profil !== null) {
    try {
      const profil = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(lireFichierMateriel(item.profil)));
      if (!champs(profil, ['app_secret']) || typeof profil.app_secret !== 'string' ||
          !profil.app_secret.length || profil.app_secret.length > 4096 ||
          /[\u0000-\u0020\u007f]/.test(profil.app_secret)) throw new Error();
    } catch { throw new Error('Profil client invalide'); }
  }
  if (item.mqtt !== null) {
    if (!champs(item.mqtt, Object.keys(CERTIFICATS_MQTT))) throw new Error('Lot MQTT incomplet');
    for (const fichier of Object.values(item.mqtt)) lireFichierMateriel(fichier);
  }
  return item;
}
