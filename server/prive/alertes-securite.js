// Alertes immédiates de sécurité : détail fermé d’une connexion et réductions des alertes de sécurité.
// Le détail ne contient jamais d’adresse IP, de nom de compte, de cookie ni de jeton : seulement des valeurs d’une
// liste fermée (appareil, méthode), un navigateur selon un motif strict et un lieu fait de lettres.
import { REDUCTIONS_ALERTES } from '../supervision/centre-notifications.js';

const PROVENANCES = { local: 'Réseau local', tunnel: 'Internet', direct: 'Internet' };

// « appareil|navigateur|lieu|méthode », validé ensuite par detailValide('connexion', …) côté centre.
export function detailConnexion(contexte = {}, methode = '') {
  const lieu = [contexte.ville, contexte.region].filter(Boolean).join(', ');
  const pays = /^[A-Z]{2}$/.test(contexte.pays ?? '') ? contexte.pays : '';
  const texteLieu = lieu ? lieu + (pays ? ', ' + pays : '') : pays ? pays : PROVENANCES[contexte.origine] ?? 'Lieu inconnu';
  return [contexte.appareil || 'Inconnu', contexte.navigateur || 'Inconnu', texteLieu, methode || ''].join('|');
}

const actif = (valeur, defaut = true) => valeur === undefined || valeur === null ? defaut : valeur !== false;

// Codes des réductions, dans l’ordre de REDUCTIONS_ALERTES. Seul un passage « actif → coupé » compte.
export function reductionsAlertesSecurite(avant = {}, apres = {}) {
  const lire = (r) => {
    const p = r?.alertesPortail ?? {};
    const source = p.sources?.securite ?? {};
    const theme = p.themes?.securite ?? {};
    const app = p.applications?.reglages ?? {};
    return {
      autoriser: actif(p.autoriser), centre: actif(p.centre), bannieres: actif(p.bannieres), discord: actif(p.discord),
      silence: p.silence?.actif !== true,
      'securite-centre': actif(source.autoriser) && actif(source.banniere) && actif(source.pastille) && actif(theme.autoriser),
      'securite-discord': actif(theme.discord) && source.discord !== false,
      'connexion-discord': r?.notifications?.connexion !== false,
      'echecs-discord': r?.notifications?.echecs !== false,
      'app-reglages': ['autoriser', 'centre', 'banniere', 'pastille'].every((cle) => actif(app[cle])),
    };
  };
  const a = lire(avant), b = lire(apres);
  return REDUCTIONS_ALERTES.filter((code) => a[code] && !b[code]);
}
