import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { lireSourcePrivee, synchroniserDossier } from './reprise-coffre.js';

const CONTEXTE = Buffer.from('iportail-meteo-public:v1');
const positionValide = p => typeof p?.ville === 'string' && p.ville.length > 0 && p.ville.length <= 60 &&
  Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180;

export function creerPositionMeteo({ dossier, fichierCle }) {
  function ouvrirCle(creer = false) {
    let cle = lireSourcePrivee(dossier, fichierCle, 32);
    if (!cle && creer) {
      mkdirSync(dirname(fichierCle), { recursive: true, mode: 0o700 });
      cle = randomBytes(32);
      const temporaire = fichierCle + '.' + randomBytes(8).toString('hex') + '.tmp';
      try {
        writeFileSync(temporaire, cle, { flag: 'wx', mode: 0o600, flush: true });
        if (lstatSync(fichierCle, { throwIfNoEntry: false })) {
          cle.fill(0);
          return ouvrirCle();
        }
        renameSync(temporaire, fichierCle);
        synchroniserDossier(fichierCle);
      } catch (e) {
        cle.fill(0);
        throw e;
      } finally { rmSync(temporaire, { force: true }); }
    }
    if (cle?.length !== 32 || (lstatSync(fichierCle).mode & 0o777) !== 0o600) throw new Error('Clé météo indisponible.');
    return cle;
  }
  function lire(capsule) {
    if (typeof capsule !== 'string' || capsule.length > 768) return null;
    let cle;
    try {
      const octets = Buffer.from(capsule, 'base64');
      if (octets.length < 28 || octets.toString('base64') !== capsule) return null;
      cle = ouvrirCle();
      const decryptage = createDecipheriv('aes-256-gcm', cle, octets.subarray(0, 12));
      decryptage.setAAD(CONTEXTE);
      decryptage.setAuthTag(octets.subarray(12, 28));
      const position = JSON.parse(Buffer.concat([decryptage.update(octets.subarray(28)), decryptage.final()]));
      return positionValide(position) ? position : null;
    } catch { return null; }
    finally { cle?.fill(0); }
  }
  return {
    lire,
    sceller(position, ancienne) {
      if (!positionValide(position)) return null;
      const prec = lire(ancienne);
      const { lat, lon, ville } = position;
      if (prec?.lat === lat && prec?.lon === lon && prec?.ville === ville) return ancienne;
      const cle = ouvrirCle(true);
      try {
        const iv = randomBytes(12);
        const chiffrage = createCipheriv('aes-256-gcm', cle, iv);
        chiffrage.setAAD(CONTEXTE);
        const data = Buffer.concat([chiffrage.update(JSON.stringify({ lat, lon, ville })), chiffrage.final()]);
        return Buffer.concat([iv, chiffrage.getAuthTag(), data]).toString('base64');
      } finally { cle.fill(0); }
    },
  };
}
