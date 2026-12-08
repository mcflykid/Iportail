import { creerCacheConsole, dateConsole, entierConsole, listeConsole, texteAppareil } from './appareils-riches.js';
import { lireJsonNatif, lireOctetsNatifs } from './natif-http.js';

const MICROSOFT = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
const LIAISON = 'https://account-link.nabucasa.com/refresh_token/xbox';
const SCOPE = 'XboxLive.signin offline_access';
const XUID = /^\d{1,20}$/;
const nombre = (v) => typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : entierConsole(v);
const VERIFICATION = 'https://www.microsoft.com/link';
const secret = (v) => typeof v === 'string' && /^[!-~]{1,8192}$/.test(v);
const clientValide = (v) => typeof v === 'string' && /^[a-zA-Z0-9-]{12,64}$/.test(v);

export const CLE_LIAISON_XBOX = 'XBOX_LIAISON_REFRESH_TOKEN';

export class ErreurSessionXbox extends Error {
  constructor() {
    super('Session Xbox indisponible');
    this.statut = 503;
  }
}

export function modeXbox(env, coffre) {
  const lire = (nom) => coffre?.lire(nom) ?? env[nom];
  const client = lire('XBOX_CLIENT_ID');
  if (client) return clientValide(client) && secret(lire('XBOX_REFRESH_TOKEN')) ? 'azure' : null;
  return secret(lire(CLE_LIAISON_XBOX)) ? 'liaison' : null;
}

async function oauth(chemin, corps, appeler) {
  const r = await lireOctetsNatifs(new URL(chemin, MICROSOFT), {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(corps),
  }, { appeler, types: ['application/json'], statutsAvecCorps: [400] });
  try { return JSON.parse(r.octets.toString('utf8')); } catch { throw new Error('Session Xbox indisponible'); }
}

export function creerAutorisationXbox(env, coffre, appeler = fetch, horloge = Date.now) {
  let attente, enCours;
  async function avancer() {
    const client_id = env.XBOX_CLIENT_ID;
    if (!coffre || !clientValide(client_id)) throw Object.assign(new Error('Application Xbox absente'), { statut: 400 });
    if (attente && (attente.fin <= horloge() || attente.client !== client_id)) {
      attente = null;
      return { etat: 'expire' };
    }
    if (!attente) {
      const r = await oauth('devicecode', { client_id, scope: SCOPE }, appeler);
      if (!secret(r.device_code) || !/^[A-Z0-9-]{4,16}$/i.test(r.user_code ?? '')) throw new Error('Session Xbox indisponible');
      const intervalle = Math.max(5, Math.min(Number(r.interval) || 5, 60)) * 1000;
      attente = { appareil: r.device_code, code: r.user_code, client: client_id, intervalle,
        prochain: horloge() + intervalle, fin: horloge() + Math.max(0, Math.min(Number(r.expires_in) || 600, 900)) * 1000 };
    } else if (attente.prochain <= horloge()) {
      attente.prochain = horloge() + attente.intervalle;
      const r = await oauth('token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id, device_code: attente.appareil }, appeler);
      if (secret(r.refresh_token) && env.XBOX_CLIENT_ID === client_id) {
        coffre.ecrire('XBOX_REFRESH_TOKEN', r.refresh_token);
        attente = null;
        return { etat: 'accorde' };
      }
      if (r.error === 'slow_down') attente.prochain += 5000;
      else if (r.error !== 'authorization_pending') { attente = null; return { etat: 'refuse' }; }
    }
    return { etat: 'attente', code: attente.code, verification: VERIFICATION };
  }
  return () => (enCours ??= avancer().finally(() => { enCours = null; }));
}

export function creerXboxNatif(env, coffre, appeler = fetch, horloge = Date.now, inscrireAvatar = () => null) {
  const mode = modeXbox(env, coffre);
  if (!mode) return null;
  const liaison = mode === 'liaison';
  const lireClient = () => coffre?.lire('XBOX_CLIENT_ID') ?? env.XBOX_CLIENT_ID;
  const client_id = lireClient();
  const cleJeton = liaison ? CLE_LIAISON_XBOX : 'XBOX_REFRESH_TOKEN';
  const lireJeton = () => coffre?.lire(cleJeton) ?? env[cleJeton];
  let jetonConfigure = lireJeton();
  let refresh_token = jetonConfigure;
  let session, ouverture, accesLiaison;
  const relever = creerCacheConsole(horloge);
  const configurationLiaisonActuelle = () => !lireClient() && lireJeton() === jetonConfigure;
  const poster = (url, corps) => lireJsonNatif(new URL(url), {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-xbl-contract-version': '1' }, body: JSON.stringify(corps),
  }, { appeler });

  async function renouvelerLiaison() {
    const debut = horloge();
    if (accesLiaison?.fin > debut) return accesLiaison;
    const precedent = coffre?.lire(cleJeton);
    const jetonUtilise = refresh_token;
    try {
      const ms = await lireJsonNatif(new URL(LIAISON), {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: jetonUtilise }),
      }, { appeler });
      const duree = ['number', 'string'].includes(typeof ms?.expires_in) ? Number(ms.expires_in) : NaN;
      if (!secret(ms?.access_token) || !Number.isSafeInteger(duree) || duree <= 0) throw new ErreurSessionXbox();
      // Enregistrer la rotation dès la réponse OAuth, même si la chaîne Xbox Live échoue ensuite.
      if (secret(ms.refresh_token) && ms.refresh_token !== jetonUtilise) {
        if (coffre && coffre.lire(cleJeton) === precedent && configurationLiaisonActuelle()) {
          coffre.ecrire(cleJeton, ms.refresh_token);
          jetonConfigure = ms.refresh_token;
        }
        refresh_token = ms.refresh_token;
      }
      accesLiaison = { access_token: ms.access_token, fin: debut + (duree - 60) * 1000, jetonUtilise };
      return accesLiaison;
    } catch {
      throw new ErreurSessionXbox();
    }
  }

  async function ouvrir() {
    const precedent = liaison ? undefined : coffre?.lire(cleJeton);
    const ms = liaison ? await renouvelerLiaison()
      : await oauth('token', { client_id, grant_type: 'refresh_token', refresh_token, scope: SCOPE }, appeler);
    if (!secret(ms.access_token)) throw new Error('Session Xbox indisponible');
    try {
      const utilisateur = await poster('https://user.auth.xboxlive.com/user/authenticate', {
        RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT',
        Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + ms.access_token },
      });
      if (!secret(utilisateur?.Token)) throw new Error('Session Xbox indisponible');
      const xsts = await poster('https://xsts.auth.xboxlive.com/xsts/authorize', {
        RelyingParty: 'http://xboxlive.com', TokenType: 'JWT',
        Properties: { SandboxId: 'RETAIL', UserTokens: [utilisateur.Token] },
      });
      const hash = xsts?.DisplayClaims?.xui?.[0]?.uhs;
      if (!secret(xsts?.Token) || typeof hash !== 'string' || !/^\d{1,32}$/.test(hash)) throw new Error('Session Xbox indisponible');
      const fin = horloge() + 20 * 60_000;
      session = { auth: 'XBL3.0 x=' + hash + ';' + xsts.Token, fin: liaison ? Math.min(fin, ms.fin) : fin,
        sensibles: [ms.access_token, ms.jetonUtilise, utilisateur.Token, hash, xsts.Token] };
      return session;
    } catch (e) {
      throw liaison ? new ErreurSessionXbox() : e;
    } finally {
      if (!liaison && secret(ms.refresh_token) && ms.refresh_token !== refresh_token) {
        if (coffre && coffre.lire(cleJeton) === precedent && lireClient() === client_id) {
          coffre.ecrire(cleJeton, ms.refresh_token);
        }
        refresh_token = ms.refresh_token;
      }
    }
  }
  async function verifierAcces(force = false) {
    if (force || !session || session.fin <= horloge()) {
      ouverture ??= ouvrir().finally(() => { ouverture = null; });
      await ouverture;
    }
    return { ok: true };
  }
  function lire(nom, url, version, verifier) {
    return relever(nom, url, async () => {
      await verifierAcces();
      const utilise = session;
      try {
        return await lireJsonNatif(new URL(url), {
          headers: { Authorization: utilise.auth, 'x-xbl-contract-version': version, 'Accept-Language': 'fr-FR',
            ...(nom === 'titres' || nom === 'pochette' ? {
              'x-xbl-client-name': 'XboxApp', 'x-xbl-client-type': 'UWA', 'x-xbl-client-version': '39.39.22001.0',
            } : {}) },
        }, { appeler });
      } catch (erreur) {
        if (erreur.statutHttp === 401 && session === utilise) session.fin = 0;
        throw erreur;
      }
    }, verifier);
  }
  const lireDonnees = async () => {
    if (!session) await verifierAcces();
    const [profil, resume] = await Promise.all([
      lire('profil', 'https://profile.xboxlive.com/users/me/profile/settings?settings=Gamerscore,GameDisplayPicRaw,Gamertag,AccountTier',
        '2', (r) => Boolean(r?.profileUsers?.[0])),
      lire('resume', 'https://peoplehub.xboxlive.com/users/me/people/social/summary',
        '7', (r) => Boolean(r && typeof r === 'object' && !Array.isArray(r))),
    ]);
    const moi = profil.valeur?.profileUsers?.[0];
    if (profil.erreur instanceof ErreurSessionXbox && !moi && !resume.valeur) throw profil.erreur;

    const id = moi?.id;
    const reglages = new Map(listeConsole(moi?.settings).map((reglage) => [reglage?.id, reglage?.value]));
    const identifie = typeof id === 'string' && XUID.test(id);
    const suffixe = identifie ? 'xuid(' + id + ')' : 'me';
    const [releve, historique, succes] = await Promise.all([
      lire('presence', 'https://userpresence.xboxlive.com/users/' + suffixe + '?level=all',
        '3', (r) => ['online', 'offline', 'away'].includes(String(r?.state).toLowerCase())),
      identifie ? lire('titres', 'https://titlehub.xboxlive.com/users/' + suffixe + '/titles/titlehistory/decoration/achievement,image?maxItems=8',
        '2', (r) => Array.isArray(r?.titles)) : {},
      identifie ? lire('succes', 'https://achievements.xboxlive.com/users/' + suffixe + '/achievements?unlockedOnly=true&orderBy=UnlockTime&maxItems=8',
        '2', (r) => Array.isArray(r?.achievements)) : {},
    ]);
    const presence = releve.valeur;
    if (!moi && !presence && !resume.valeur) throw new ErreurSessionXbox();
    const relations = resume.valeur?.summary ?? resume.valeur;
    const compteur = (objet, nom) => nombre(objet?.['target' + nom[0].toUpperCase() + nom.slice(1)]) ?? nombre(objet?.[nom]);
    const compteurs = ['friendCount', 'followerCount', 'followingCount'];
    const propreProfil = identifie && (typeof relations?.hasGamePass !== 'boolean' || compteurs.some((nom) => compteur(relations, nom) === null))
      ? await lire('detail', 'https://peoplehub.xboxlive.com/users/me/people/xuids(' + id + ')/decoration/detail',
        '7', (r) => Boolean(r?.people?.[0])) : {};
    const personne = propreProfil.valeur?.people?.[0];
    const detail = personne?.detail;
    const compterPeopleHub = (nom) => compteur(relations, nom) ?? compteur(detail, nom);
    const complet = compteurs.every((nom) => compterPeopleHub(nom) !== null);
    const repli = complet ? {} : await lire('relations', 'https://social.xboxlive.com/users/' + suffixe + '/summary', '1',
      (r) => Boolean(r && typeof r === 'object' && !Array.isArray(r)));
    const compter = (nom) => compterPeopleHub(nom) ?? compteur(repli.valeur, nom);
    const carnet = compter('friendCount') === null ? await lire('carnet',
      'https://peoplehub.xboxlive.com/users/' + suffixe + '/people/social/decoration/detail', '3',
      (r) => Array.isArray(r?.people)) : {};
    const amis = compter('friendCount') ?? (carnet.valeur && !carnet.valeur.continuationToken && !carnet.valeur.pagingInfo?.continuationToken
      ? carnet.valeur.people.filter((p) => p?.isFriend === true || (p?.isFriend == null && p?.isFollowingCaller === true && p?.isFollowedByCaller === true)).length
      : null);
    const texte = (valeur) => texteAppareil(valeur, [id, client_id, jetonConfigure, refresh_token, ...(session?.sensibles ?? [])]);
    const actif = String(presence?.state).toLowerCase();
    const jeuActif = listeConsole(presence?.devices).flatMap((appareil) => listeConsole(appareil?.titles)).find((item) =>
      String(item?.state).toLowerCase() === 'active' && ['full', 'fill'].includes(String(item?.placement).toLowerCase()));
    const titre = !releve.erreur && actif === 'online' ? texte(jeuActif?.name) : null;
    const titres = listeConsole(historique.valeur?.titles).slice(0, 8);
    const imageJeu = (jeu) => inscrireAvatar('xbox', listeConsole(jeu?.images).find((image) => image?.type === 'BoxArt')?.url)
      ?? inscrireAvatar('xbox', jeu?.displayImage);
    let pochette = null;
    if (titre) {
      const idJeu = String(jeuActif.id ?? jeuActif.titleId ?? '');
      const correspondance = titres.find((jeu) => idJeu ? String(jeu?.titleId) === idJeu : jeu?.name === jeuActif.name);
      pochette = imageJeu(jeuActif) ?? imageJeu(correspondance);
      if (!pochette && identifie && /^\d{1,10}$/.test(idJeu)) {
        const detail = await lire('pochette', 'https://titlehub.xboxlive.com/users/' + suffixe + '/titles/titleid(' + idJeu + ')/decoration/image',
          '2', (r) => Boolean(r?.titles?.[0]));
        pochette = imageJeu(detail.valeur?.titles?.[0]);
      }
    }
    const jeux = titres.filter((jeu) => texte(jeu?.name) && jeu.type !== 'App' && jeu.titleHistory?.visible !== false)
      .sort((a, b) => (dateConsole(b.titleHistory?.lastTimePlayed) ?? '').localeCompare(dateConsole(a.titleHistory?.lastTimePlayed) ?? ''))
      .slice(0, 3).map((jeu) => ({ titre: texte(jeu.name), score: nombre(jeu.achievement?.currentGamerscore), imageId: imageJeu(jeu),
        total: nombre(jeu.achievement?.totalGamerscore), succes: nombre(jeu.achievement?.currentAchievements),
        date: dateConsole(jeu.titleHistory?.lastTimePlayed) }));
    const realisations = listeConsole(succes.valeur?.achievements).slice(0, 8).flatMap((item) => {
      const date = dateConsole(item?.progression?.timeUnlocked);
      const titre = texte(item?.name);
      if (!date || !titre || item.progressState !== 'Achieved' || item.isRevoked === true) return [];
      return [{ titre, date, score: nombre(listeConsole(item.rewards).find((r) => r?.type === 'Gamerscore')?.value),
        imageId: inscrireAvatar('xbox', listeConsole(item.mediaAssets).find((image) => image?.type === 'Icon')?.url) }];
    }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
    const etat = actif === 'online' ? (titre ? 'En jeu' : 'En ligne') : ({ offline: 'Hors ligne', away: 'Absent' }[actif] ?? null);
    const dateProfil = [profil, resume, propreProfil, repli, carnet, historique, succes].filter((r) => r.erreur && r.date).map((r) => r.date).sort()[0];
    const gamePass = relations?.hasGamePass ?? detail?.hasGamePass;
    const derniere = dateConsole(presence?.lastSeen?.timestamp ?? personne?.lastSeenDateTimeUtc);
    return [['Gamerscore', nombre(reglages.get('Gamerscore')) ?? nombre(personne?.gamerScore)], ['Statut', etat], ['Amis', amis],
      ['Abonnés', compter('followerCount')], ['Abonnem.', compter('followingCount')],
      ['Dern. conn', derniere],
      ['Offre Xbox', texte(reglages.get('AccountTier') ?? relations?.accountTier ?? detail?.accountTier)],
      ['Game Pass', gamePass === true ? 'Actif' : gamePass === false ? 'Inactif' : null],
      ['En cours', titre], ['Pseudo', texte(reglages.get('Gamertag'))],
      ['Avatar', inscrireAvatar('xbox', reglages.get('GameDisplayPicRaw'))], ['Pochette', pochette],
      ['Présence relevée', releve.erreur || (actif === 'offline' && !derniere) ? releve.date : null],
      ['Profil relevé', dateProfil], ['Jeux récents', jeux], ['Réalisations récentes', realisations]].filter(([, v]) => v != null);
  };
  return Object.assign(lireDonnees, { verifierAcces: () => verifierAcces(true),
    ...(liaison ? { configurationLiaisonActuelle } : {}) });
}
