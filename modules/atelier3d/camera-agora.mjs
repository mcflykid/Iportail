import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { CSP, repondreErreur } from '../../server/securite.js';

export const VISIONNEUSE_AGORA = 'camera/visionneuse';
export const SDK_AGORA = 'camera/agora-4.24.10.js';
const EMPREINTE = 'Fryxcc/iPzIxW4hBocNoKhgrAirY/sADbjunHrckZ2n33q76zjpXZz6tv0qy9Jsc';
const DOMAINES = ['agora.io', 'sd-rtn.com', 'rtnsvc.com', 'rtesvc.com'];
// Les passerelles vidéo (« <adresse>.edge.agora.io » et « .edge.sd-rtn.com ») reçoivent leur port du point
// d’accès Agora, dans la plage 47xx (4710 relevé, #875). Le SDK ne fixe aucune liste : il ne retente le 443
// qu’en repli. Une CSP ne sait pas écrire une plage : le port libre reste borné au wss de ces seuls hôtes.
const PASSERELLES = ['edge.agora.io', 'edge.sd-rtn.com'].map(hote => 'wss://*.' + hote + ':*');
const SORTIES = [...DOMAINES.flatMap(hote => ['https', 'wss'].map(protocole => protocole + '://*.' + hote)),
  ...PASSERELLES];
const CSP_AGORA = CSP.replace("connect-src 'self'", "connect-src 'self' " + SORTIES.join(' '))
  .replace("frame-ancestors 'none'", "frame-ancestors 'self'") + '; worker-src blob:';

// Jeux fermés d’identifiants : le navigateur ne reçoit jamais un texte venu du Cloud ou de l’imprimante.
const RAISONS = ['transport_non_pris_en_charge', 'identifiants_absents', 'reponse_inattendue'];
const ETAPES = ['demande', 'session', 'acquittee', 'initialisee', 'canal_rejoint', 'envoi_demarre',
  'initialisation_echouee', 'capture_echouee', 'envoi_arrete'];
const ETATS_ETAPE = ['ok', 'echec', 'attente'];

export function projeterEtapesCamera(diagnostic) {
  if (!Array.isArray(diagnostic)) return null;
  return diagnostic.slice(0, ETAPES.length).filter(e => ETAPES.includes(e?.id) && ETATS_ETAPE.includes(e.etat))
    .map(({ id, etat }) => ({ id, etat }));
}

export function projeterEchec(echec) {
  return { raison: RAISONS.includes(echec?.raison) ? echec.raison : 'reponse_inattendue',
    diagnostic: projeterEtapesCamera(echec?.diagnostic) ?? [] };
}

let copieAgora;
async function lireSdkAgora() {
  const fichier = await readFile(new URL('./tiers/agora/agora-4.24.10.js.gz', import.meta.url));
  const contenu = gunzipSync(fichier, { maxOutputLength: 2 * 1024 * 1024 });
  if (createHash('sha384').update(contenu).digest('base64') !== EMPREINTE) throw new Error('SDK Agora invalide');
  return contenu;
}

// Une lecture réussie est gardée en mémoire. Un échec ne l’est pas : sinon une erreur passagère
// laisserait la caméra sur « Lecteur vidéo non chargé » jusqu’au redémarrage du portail (#692).
export function sdkAgora(lire = lireSdkAgora) {
  copieAgora ??= lire().catch((erreur) => {
    copieAgora = undefined;
    throw erreur;
  });
  return copieAgora;
}

export async function servirCameraAgora(res, action) {
  try {
    const visionneuse = action === VISIONNEUSE_AGORA;
    const contenu = visionneuse
      ? await readFile(new URL('./portail/camera-agora.html', import.meta.url))
      : await sdkAgora();
    if (visionneuse) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', CSP_AGORA);
    }
    res.writeHead(200, {
      'Content-Type': visionneuse ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
      'Content-Length': contenu.length,
      'Cache-Control': 'private, no-store',
    });
    res.end(contenu);
  } catch {
    return repondreErreur(res, 503);
  }
}
