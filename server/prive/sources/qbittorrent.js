import { lireSecret } from '../../medias/secret.js';
import { clientBrut, configurerSecret } from './http.js';
import { textePublic } from '../../sources/commun.js';
import { compteur, liste } from './mesures.js';

const COOKIE_SESSION = /^([\w!#$%&'*+.^`|~-]+)=([A-Za-z0-9_~.%+=\/-]{1,256})(?:;|$)/;
const NOM_COOKIE_USUEL = /^(?:QBT_)?SID(?:_\d{1,5})?$/;

// Un torrent en cours, réduit à ce que le widget affiche : nom (tronqué), avancement, débit, état simplifié.
const ETATS = { error: 'erreur', missingFiles: 'erreur', pausedDL: 'pause', stoppedDL: 'pause', queuedDL: 'attente', stalledDL: 'attente', checkingDL: 'verification', checkingResumeData: 'verification', metaDL: 'metadonnees', forcedMetaDL: 'metadonnees' };
function presenter(torrent, progression, secret) {
  const debit = compteur(torrent.dlspeed);
  const nom = textePublic(torrent.name, secret).slice(0, 120);
  return { nom: nom || 'Sans nom', progression: Math.round(progression * 1000) / 10, debit,
    etat: debit > 0 ? 'telechargement' : ETATS[torrent.state] || 'attente',
    ...(Number.isFinite(torrent.ratio) ? { ratio: torrent.ratio >= 0 && torrent.ratio <= 1e9 ? torrent.ratio : null } : {}),
    ...(Number.isSafeInteger(torrent.eta) ? { restant: torrent.eta >= 0 && torrent.eta < 8640000 ? torrent.eta : null } : {}) };
}

function ratioGlobal(donnees) {
  const brut = donnees?.server_state?.global_ratio;
  const ratio = typeof brut === 'string' && /^\d+(?:[.,]\d+)?$/.test(brut) ? Number(brut.replace(',', '.')) : brut;
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1e9 ? ratio : null;
}

export function creerQbittorrent(adresse, env, appeler) {
  let cookie;
  let expiration = 0;

  const cle = configurerSecret(env, 'QBITTORRENT_API_KEY', 'qbittorrent-key');
  const avecCle = cle.valeur || env.QBITTORRENT_API_KEY_FILE;
  const utilisateur = configurerSecret(env, 'QBITTORRENT_USERNAME', 'qbittorrent-username');
  const passe = configurerSecret(env, 'QBITTORRENT_PASSWORD', 'qbittorrent-password');
  const nomCookie = env.QBITTORRENT_COOKIE_NAME;

  async function connecter(client, signal) {
    const [username, password] = await Promise.all([
      lireSecret(utilisateur.valeur, utilisateur.fichier), lireSecret(passe.valeur, passe.fichier),
    ]);
    const { contenu, sansContenu, headers } = await client.lire('/api/v2/auth/login', {
      texte: true, corps: new URLSearchParams({ username, password }), signal,
      headers: { origin: client.origine, referer: client.origine + '/',
        'content-type': 'application/x-www-form-urlencoded' },
    });
    const recus = headers.getSetCookie?.() ?? [headers.get('set-cookie')];
    const cookies = recus.map((valeur) => valeur?.match(COOKIE_SESSION)).filter(Boolean);
    // Sans nom configuré, privilégier les noms usuels si le proxy ajoute un cookie.
    const trouve = nomCookie
      ? cookies.find(([, nom]) => nom === nomCookie)
      : cookies.find(([, nom]) => NOM_COOKIE_USUEL.test(nom)) ?? (cookies.length === 1 ? cookies[0] : null);
    const session = trouve?.[2];
    if ((!sansContenu && contenu.trim() !== 'Ok.') || !session) throw new Error('Identification qBittorrent refusée');
    expiration = Date.now() + 900_000;
    cookie = trouve[1] + '=' + session;
  }

  async function relever(client, signal, jeton) {
    const headers = jeton ? { authorization: 'Bearer ' + jeton } : { cookie, referer: client.origine + '/' };
    const options = { headers, signal };
    const torrents = liste(await client.lire('/api/v2/torrents/info', options));
    if (torrents.length > 100_000) throw new Error('Liste qBittorrent trop longue');
    let reception = 0, envoi = 0, partage = 0, telechargementsActifs = 0;
    const enCours = [];   // téléchargements non terminés (liste bornée, noms tronqués) : route privée seulement
    for (const torrent of torrents) {
      const progression = torrent?.progress;
      if (!Number.isFinite(progression) || progression < 0 || progression > 1) throw new Error('Progression qBittorrent invalide');
      if (progression === 1) partage++;
      else enCours.push(presenter(torrent, progression, jeton ?? cookie?.split('=', 2)[1]));
      const debit = compteur(torrent.dlspeed);
      reception += debit;
      if (debit > 0) telechargementsActifs++;
      envoi += compteur(torrent.upspeed);
    }
    enCours.sort((a, b) => b.debit - a.debit || b.progression - a.progression);
    const actif = enCours.find(({ debit }) => debit > 0);
    const ratio = ratioGlobal(await client.lire('/api/v2/sync/maindata?rid=0', options).catch(() => null));
    const restant = actif?.restant ?? null;
    const transfert = ratio !== null || restant !== null ? { ratio, restant } : undefined;
    return { transfert, reception: compteur(reception), envoi: compteur(envoi), telechargements: torrents.length - partage, partage, telechargementsActifs, liste: enCours.slice(0, 100) };
  }

  return async (signal) => {
    const client = clientBrut(adresse, appeler);
    if (avecCle) return relever(client, signal, await lireSecret(cle.valeur, cle.fichier));
    const sessionExistante = cookie && expiration > Date.now();
    if (!sessionExistante) await connecter(client, signal);
    try {
      return await relever(client, signal);
    } catch (erreur) {
      if (![401, 403].includes(erreur.statutHttp)) throw erreur;
      cookie = null;
      if (!sessionExistante) throw erreur;
      await connecter(client, signal);
      return relever(client, signal);
    }
  };
}
