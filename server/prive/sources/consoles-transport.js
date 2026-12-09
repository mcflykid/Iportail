// Transport des consoles (PlayStation, Xbox) : seulement les hôtes publics prévus, en https, sur l’adresse vérifiée
// (destinations.js). Aucune redirection n’est suivie ; l’échange OAuth de Sony lit la sienne sans la suivre.
import { creerTransportPrive } from './destinations.js';

export const HOTES_CONSOLES = new Set([
  // Sony : autorisation, API mobile, ancien profil (PS Plus) et images.
  'ca.account.sony.com', 'm.np.playstation.com', 'us-prof.np.community.playstation.net',
  'static-resource.np.community.playstation.net', 'psnobj.prod.dl.playstation.net', 'trophy01.np.community.playstation.net',
  'image.api.playstation.com',
  // Microsoft et Xbox Live : jetons, liaison Home Assistant, services de lecture et images.
  'login.microsoftonline.com', 'account-link.nabucasa.com', 'user.auth.xboxlive.com', 'xsts.auth.xboxlive.com',
  'profile.xboxlive.com', 'peoplehub.xboxlive.com', 'userpresence.xboxlive.com', 'titlehub.xboxlive.com',
  'achievements.xboxlive.com', 'social.xboxlive.com',
  'images-eds.xboxlive.com', 'images-eds-ssl.xboxlive.com', 'avatar-ssl.xboxlive.com', 'xboxuserrp-uds.xboxlive.com',
  'store-images.s-microsoft.com',
]);

const refus = () => new Error('Destination de service refusée');

export function creerTransportConsoles({ resoudre, https, delai = 8000, hotes = HOTES_CONSOLES } = {}) {
  const transports = new Map();
  return async (cible, options = {}) => {
    let url;
    try { url = new URL(cible); } catch { throw refus(); }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || !hotes.has(url.hostname)) throw refus();
    const origine = url.origin;
    if (!transports.has(origine)) {
      transports.set(origine, creerTransportPrive(origine, { publiqueSeulement: true, resoudre, https, delai, redirectionsLues: true }));
    }
    return transports.get(origine)(url.href, options);
  };
}
