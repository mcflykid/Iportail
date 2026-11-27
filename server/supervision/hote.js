// Lectures fixes de l’hôte. Aucune entrée de requête HTTP ne peut choisir un chemin à ouvrir.
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';

const MAX_MONTAGES = 8;
const TYPES_CIFS = new Set(['cifs', 'smb3']);

async function lireBorne(fichier, limite) {
  let flux;
  try {
    flux = await open(fichier, 'r');
    const tampon = Buffer.alloc(limite + 1);
    let taille = 0;
    while (taille < tampon.length) {
      const { bytesRead } = await flux.read(tampon, taille, tampon.length - taille, taille);
      if (bytesRead === 0) return tampon.toString('utf8', 0, taille);
      taille += bytesRead;
    }
  } catch { /* Le montage absent ou illisible donne un état inconnu. */ }
  finally { await flux?.close().catch(() => {}); }
  return null;
}

function cheminsAttendus(montages) {
  if (typeof montages !== 'string' || montages.length > 4096) return [];
  return [...new Set(montages.split(',').map((chemin) => chemin.trim())
    .filter((chemin) => isAbsolute(chemin) && chemin.length <= 255 && !/[\u0000-\u001f\u007f]/.test(chemin))
    .map(normalize))].slice(0, MAX_MONTAGES);
}

function ciblesCifs(texte) {
  const cibles = new Set();
  let nombreLignes = 0;
  for (const ligne of texte.split('\n')) {
    if (!ligne.trim()) continue;
    const [, cible, type] = ligne.trim().split(/\s+/, 3);
    if (!cible || !type) return null;
    nombreLignes++;
    if (!TYPES_CIFS.has(type)) continue;
    const chemin = cible.replace(/\\([0-7]{3})/g, (_m, octal) => String.fromCharCode(Number.parseInt(octal, 8)));
    if (isAbsolute(chemin)) cibles.add(normalize(chemin));
  }
  return nombreLignes ? cibles : null;
}

function empreinte(texte) {
  return Number.parseInt(createHash('sha256').update(texte).digest('hex').slice(0, 13), 16);
}

export function creerLecteurHoteSupervision({ racine, montages }) {
  const autorise = typeof racine === 'string' && isAbsolute(racine);
  const attendus = cheminsAttendus(montages);
  const lire = (suffixe, limite) => autorise ? lireBorne(join(racine, suffixe), limite) : Promise.resolve(null);
  return {
    async lireMontages() {
      if (!attendus.length) return {};
      const texte = await lire('proc/mounts', 128 * 1024);
      const actifs = texte === null ? null : ciblesCifs(texte);
      return actifs ? Object.fromEntries(attendus.map((chemin, i) => ['cifs_' + (i + 1), Number(!actifs.has(chemin))])) : {};
    },
    async lireMaintenance() {
      const [noyau, apt] = await Promise.all([lire('proc/sys/kernel/osrelease', 128), lire('apt/marker', 64)]);
      const resultat = {};
      if (noyau && /^[A-Za-z0-9][A-Za-z0-9._+~-]{0,95}$/.test(noyau.trim())) resultat.maint_kernel = empreinte(noyau.trim());
      if (apt && /^\d{4}-\d{2}-\d{2}[ T]+\d{2}:\d{2}:\d{2}Z?$/.test(apt.trim())) resultat.maint_apt = empreinte(apt.trim().replace(/[ T]+/, ' '));
      return resultat;
    },
    async lireSystemd() {
      const texte = (await lire('systemd/failed', 16))?.trim() ?? '';
      return /^\d{1,4}$/.test(texte) && Number(texte) <= 1000 ? Number(texte) : null;
    },
  };
}
