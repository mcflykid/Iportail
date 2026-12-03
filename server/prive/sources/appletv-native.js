import { createConnection, isIP } from 'node:net';
import { creerMetadonneesAppleTv } from './appletv-metadonnees.js';
import { decouvrirPortCompanion } from './annonces-lan.js';
import { avecSessionCompanion, erreurCompanion } from './appletv-companion.js';
import { lireIdentifiants } from './appletv-hap.js';

// Présence TCP sur l’interface AirPlay. Une absence de réponse ne distingue pas une veille d’une coupure réseau.
export function creerAppleTvNative(env, connecter = createConnection) {
  const hote = env.APPLETV_HOTE;
  if (typeof hote !== 'string' || (!isIP(hote) && !/^[a-z0-9.-]{1,253}\.local$/i.test(hote))) return null;
  const companion = familleAdresseAppleTv(env.APPLETV_ADRESSE) && env.APPLETV_COMPANION_CREDENTIALS
    ? creerAppleTvCompanion(env) : null;
  return async () => {
    if (companion) {
      const d = await companion.lire()?.catch(() => null);
      if (d && ['veille','allumee'].includes(d.etat)) return [['État', d.etat === 'veille' ? 'Veille' : 'Allumée'], ...(d.metadonnees ?? [])];
    }
    const present = await new Promise((resoudre) => {
      const socket = connecter({ host: hote, port: 7000 });
      const finir = (ok) => { clearTimeout(delai); socket.destroy(); resoudre(ok); };
      const delai = setTimeout(() => finir(false), 3500);
      socket.once('connect', () => finir(true));
      socket.once('error', () => finir(false));
    });
    return [['État', present ? 'Joignable' : 'Injoignable'], ['Lecture', '—'], ['App', '—']];
  };
}

// Le port Companion est celui publié par le service _companion-link._tcp.
// La connexion authentifiée utilise une IP littérale privée et un port configuré.
export function familleAdresseAppleTv(adresse) {
  if (typeof adresse !== 'string') return 0;
  const famille = isIP(adresse);
  if (famille === 4 && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(adresse)) return 4;
  if (famille === 6 && /^f[cd][0-9a-f]{2}:/i.test(adresse) && !adresse.includes('%')) return 6;
  return 0;
}

export function portAppleTv(valeur) {
  return typeof valeur === 'string' && /^[1-9]\d{0,4}$/.test(valeur) && Number(valeur) <= 65535 ? Number(valeur) : 0;
}

const TOUCHES = Object.freeze({
  haut: 1, bas: 2, gauche: 3, droite: 4, menu: 5, selection: 6, accueil: 7,
  'volume-plus': 8, 'volume-moins': 9, 'lecture-pause': 14,
});

const TOUCHES_TELECOMMANDE = Object.freeze({
  ...TOUCHES, retour: 5, 'selection-longue': 6, veille: 12, reveil: 13, texte: null,
});
export const toucheAppleTvValide = (touche) => typeof touche === 'string' && Object.hasOwn(TOUCHES_TELECOMMANDE, touche);
export const texteAppleTvValide = (texte) => typeof texte === 'string' && texte.length <= 128 &&
  [...texte].length <= 64 && !!texte.trim() && !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(texte);

export function creerAppleTvCompanion(env, { connecter = createConnection, decouvrirPort = decouvrirPortCompanion, horloge = () => performance.now() } = {}) {
  let precedente, commandeEnCours = false, prochaineCommande = -Infinity;

  function configuration() {
    const host = env.APPLETV_ADRESSE, port = portAppleTv(env.APPLETV_COMPANION_PORT), family = familleAdresseAppleTv(host);
    const credentials = env.APPLETV_COMPANION_CREDENTIALS;
    if (!family || !port || !credentials) return null;
    if (precedente?.host === host && precedente.port === port && precedente.credentials === credentials && precedente.airplay === env.APPLETV_AIRPLAY_CREDENTIALS) return precedente;
    let identifiants;
    try { identifiants = lireIdentifiants(credentials); } catch { return null; }
    precedente = { host, port, family, credentials, identifiants, airplay:env.APPLETV_AIRPLAY_CREDENTIALS, metadonnees:creerMetadonneesAppleTv(env), expiration: -Infinity, volumeJusqua: -Infinity, etat: null, lecture: null };
    return precedente;
  }

  async function ouvrir(courante, executer) {
    // Une découverte commune aux lectures et commandes. Le port saisi reste le repli sur les réseaux sans mDNS.
    if (!courante.decouverte || horloge() >= courante.portExpire) {
      courante.portExpire = horloge() + 60_000;
      courante.decouverte = decouvrirPort({ host:courante.host, family:courante.family }).catch(() => null);
    }
    const annonce = await courante.decouverte;
    const port = Number.isInteger(annonce) && annonce > 0 && annonce <= 65535 ? annonce : courante.port;
    return avecSessionCompanion({ ...courante, port }, connecter, executer);
  }

  function lire() {
    const courante = configuration();
    if (!courante) return null;
    if (courante.lecture) return courante.lecture;
    if (horloge() < courante.expiration) {
      return courante.etat ? Promise.resolve(courante.etat) : Promise.reject(erreurCompanion());
    }
    courante.lecture = ouvrir(courante, session => session.lire())
      .then(snapshot => {
        courante.etat = snapshot();
        courante.expiration = horloge() + 15_000;
        courante.volumeJusqua = horloge() + 45_000;
        return courante.etat;
      })
      .catch(() => {
        courante.etat = null;
        courante.expiration = horloge() + 5000;
        throw erreurCompanion();
      })
      .finally(() => { courante.lecture = null; });
    return courante.lecture;
  }

  async function etat() {
    if (!configuration()) return null;
    const lecture = await lire()?.catch(() => null);
    const touches = Object.keys(TOUCHES_TELECOMMANDE).filter((touche) => !touche.startsWith('volume-') || lecture?.volume);
    return { id: 'appletv', etat: lecture?.etat ?? 'inconnu', touches };
  }

  async function commander(commande, { telecommande = false, texte } = {}) {
    if (telecommande ? !toucheAppleTvValide(commande) :
      typeof commande !== 'string' || !Object.hasOwn(TOUCHES, commande)) return 400;
    if (commande === 'texte' && !texteAppleTvValide(texte)) return 400;
    const courante = configuration();
    if (!courante) return 503;
    if (commandeEnCours || horloge() < prochaineCommande) return 429;
    if (commande.startsWith('volume-') && (!courante.etat?.volume || horloge() >= courante.volumeJusqua)) return 409;
    prochaineCommande = horloge() + (telecommande ? 250 : 500);
    commandeEnCours = true;
    try {
      const code = TOUCHES_TELECOMMANDE[commande];
      const statut = await ouvrir(courante, async (session) => {
        if (commande === 'texte') return await session.texte(texte) ? 200 : 409;
        if (commande === 'veille' || commande === 'reveil') {
          await session.alimentation(code);
          courante.expiration = -Infinity;
        } else await session.touche(code, commande === 'selection-longue');
        return 200;
      });
      return statut;
    } catch {
      return 503;
    } finally {
      commandeEnCours = false;
    }
  }

  function lireAvecMetadonnees() {
    const courante = configuration();
    if (!courante) return null;
    // La voie AirPlay démarre après la fermeture de Companion. La télécommande n'attend jamais les métadonnées.
    return lire().then(async lecture => {
      const donnees = await courante.metadonnees?.().catch(() => []);
      return donnees?.length ? { ...lecture, metadonnees:donnees } : lecture;
    });
  }
  return { lire, lireAvecMetadonnees, etat, commander };
}
