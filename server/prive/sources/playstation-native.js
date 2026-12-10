import {
  creerCacheConsole, dateConsole, entierConsole, listeConsole, pourcentageConsole, texteAppareil,
} from './appareils-riches.js';
import { createHash } from 'node:crypto';
import { lireJsonNatif, lireOctetsNatifs } from './natif-http.js';
import { CLE_JEU, MAX_JEUX, MAX_REALISATIONS, creerCacheFiches, metalPlayStation, metaux, nomComparable,
  plateformePlayStation, rarete, trierFiche } from './consoles-jeux.js';
import { LIBELLE_DISPONIBILITE, LIBELLE_ETAT, NOM_PLATEFORME, libellePresence } from './playstation-presence.js';

const OAUTH = 'https://ca.account.sony.com/api/authz/v3/oauth/';
const PSN = 'https://m.np.playstation.com';
const PROFIL_HISTORIQUE = 'https://us-prof.np.community.playstation.net/userProfile/v1/users/';
const REDIRECTION = 'com.scee.psxandroid.scecompcall://redirect';
const CHAMPS_PRESENCE = new URLSearchParams({
  type: 'primary', platforms: 'PS4,PS5,MOBILE_APP,PSPC', withOwnGameTitleInfo: 'true',
});
const jeton = (v) => typeof v === 'string' && /^[!-~]{1,4096}$/.test(v);
const compte = (v) => typeof v === 'string' && /^\d{1,20}$/.test(v);
const TROPHEES = [['Platine', 'platinum'], ['Or', 'gold'], ['Argent', 'silver'], ['Bronze', 'bronze']];
const ETATS_PRESENCE = new Set(['online', 'offline']);
// Une liste de 50 jeux ou les trophées d’un jeu tiennent largement dans 1 Mo.
const LIMITE_REPONSE = 1024 * 1024;

function minutesJeu(duree) {
  const parties = typeof duree === 'string' && /^PT(?=\d)(?:(\d{1,8})H)?(?:(\d{1,2})M)?(?:(\d{1,2})S)?$/.exec(duree);
  return parties ? Number(parties[1] ?? 0) * 60 + Number(parties[2] ?? 0) : null;
}

function plateformeHistorique(jeu) {
  const plateforme = plateformePlayStation(jeu.platform);
  if (plateforme || typeof jeu.titleId !== 'string') return plateforme;
  if (/^PPSA\d{5}(?:_\d{2})?$/.test(jeu.titleId)) return 'PS5';
  return /^CUSA\d{5}(?:_\d{2})?$/.test(jeu.titleId) ? 'PS4' : null;
}

function rapprocherParNom(jeu, titre) {
  const plateforme = plateformeHistorique(jeu);
  const plateformes = typeof titre?.trophyTitlePlatform === 'string'
    ? titre.trophyTitlePlatform.split(',').map(plateformePlayStation).filter(Boolean) : [];
  return !plateforme || !plateformes.length || plateformes.includes(plateforme) ? titre : null;
}

export function creerPlayStationNative(env, coffre, appeler = fetch, horloge = Date.now, inscrireAvatar = () => null, journal = () => {}) {
  if (!/^[-a-zA-Z0-9]{3,80}$/.test(env.PSN_CLIENT_ID ?? '') || !jeton(env.PSN_CLIENT_SECRET)
      || !(/^[A-Za-z0-9_-]{64}$/.test(env.PSN_NPSSO ?? '') || jeton(env.PSN_REFRESH_TOKEN))) return null;
  const client = env.PSN_CLIENT_ID;
  const npsso = env.PSN_NPSSO;
  const cleSource = 'PSN_REFRESH_ORIGINE';
  const origine = npsso ? createHash('sha256').update(npsso).digest('hex') : null;
  let rafraichissement = origine && coffre?.lire(cleSource) !== origine ? null : env.PSN_REFRESH_TOKEN;
  const secretClient = env.PSN_CLIENT_SECRET;
  const basic = 'Basic ' + Buffer.from(client + ':' + secretClient).toString('base64');
  let acces, renouvellement, echeance = null;
  const relever = creerCacheConsole(horloge);
  async function ouvrir() {
    const precedent = coffre?.lire('PSN_REFRESH_TOKEN');
    let champs;
    if (rafraichissement) {
      champs = { grant_type: 'refresh_token', refresh_token: rafraichissement };
    } else {
      if (!/^[A-Za-z0-9_-]{64}$/.test(npsso ?? '')) throw new Error('Session PlayStation indisponible');
      const url = new URL('authorize', OAUTH);
      url.search = new URLSearchParams({ access_type: 'offline', client_id: client, redirect_uri: REDIRECTION,
        response_type: 'code', scope: 'psn:mobile.v2.core psn:clientapp' });
      const rep = await lireOctetsNatifs(url, { headers: { Cookie: 'npsso=' + npsso } },
        { appeler, types: [], statuts: [302, 303] });
      let retour;
      try { retour = new URL(rep.headers.get('location')); } catch { throw new Error('Session PlayStation indisponible'); }
      const code = retour.searchParams.get('code');
      if (retour.protocol !== 'com.scee.psxandroid.scecompcall:' || retour.hostname !== 'redirect' || !jeton(code)) throw Object.assign(new Error('Session PlayStation indisponible'), { statutHttp: 401 });
      champs = { grant_type: 'authorization_code', code, redirect_uri: REDIRECTION };
    }
    const r = await lireJsonNatif(new URL('token', OAUTH), {
      method: 'POST', headers: { Authorization: basic, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...champs, token_format: 'jwt', scope: 'psn:mobile.v2.core psn:clientapp' }),
    }, { appeler });
    if (!jeton(r?.access_token)) throw new Error('Session PlayStation indisponible');
    if (jeton(r.refresh_token) && r.refresh_token !== rafraichissement) {
      const valeurs = [['PSN_REFRESH_TOKEN', r.refresh_token], ...(origine ? [[cleSource, origine]] : [])];
      // Une autorisation modifiée pendant l’échange doit rester prioritaire.
      if (coffre && coffre.lire('PSN_REFRESH_TOKEN') === precedent &&
          env.PSN_NPSSO === npsso && env.PSN_CLIENT_ID === client && env.PSN_CLIENT_SECRET === secretClient) {
        if (coffre.ecrireLot) coffre.ecrireLot(valeurs);
        else for (const [cle, valeur] of valeurs) coffre.ecrire(cle, valeur);
      }
      rafraichissement = r.refresh_token;
      echeance = null;
    }
    const brut = r.refresh_token_expires_in;
    const duree = typeof brut === 'number' || typeof brut === 'string' && /^\d+$/.test(brut) ? Number(brut) : NaN;
    if (Number.isSafeInteger(duree) && duree >= 0 && duree <= 365 * 86_400) echeance = horloge() + duree * 1000;
    acces = { jeton: r.access_token, fin: horloge() + Math.max(0, Math.min(Number(r.expires_in) || 60, 3600) - 30) * 1000 };
    return acces.jeton;
  }
  async function verifierAcces() {
    if (!acces || acces.fin <= horloge()) {
      renouvellement ??= ouvrir().finally(() => { renouvellement = null; });
      await renouvellement;
    }
    return { ok: true, date: echeance };
  }
  async function requete(chemin) {
    await verifierAcces();
    const utilise = acces;
    try {
      return await lireJsonNatif(new URL(chemin, PSN), {
        headers: { Authorization: 'Bearer ' + utilise.jeton, 'Accept-Language': 'fr-FR' },
      }, { appeler, limite: LIMITE_REPONSE, delai: 8000 });
    } catch (erreur) {
      if (erreur.statutHttp === 401 && acces === utilise) acces.fin = 0;
      throw erreur;
    }
  }
  function lire(nom, chemin, verifier) {
    return relever(nom, chemin, () => requete(chemin), verifier, { oublierSurRefus: nom === 'presence' });
  }
  const versionTrophees = (jeu) => jeu?.npServiceName === 'trophy2' || /PS5|PSPC/.test(jeu?.trophyTitlePlatform ?? '') ? 'trophy2' : 'trophy';
  const cheminTrophees = (cle, version) => '/npCommunicationIds/' + cle + '/trophyGroups/all/trophies?npServiceName=' + version;
  // Jeux connus de la dernière lecture : seule une fiche de cette liste peut être demandée (#877).
  let catalogue = new Map(), compteCourant = null, derniereErreurJeux;
  const fiches = creerCacheFiches(horloge);

  async function dernieresRealisations(titres, id, texte) {
    const candidats = titres.filter((jeu) => /^NPWR[0-9]{5}_[0-9]{2}$/.test(jeu?.npCommunicationId ?? ''))
      .slice(0, 3);
    const resultats = await Promise.all(candidats.map(async (jeu, index) => {
      const chemin = cheminTrophees(jeu.npCommunicationId, versionTrophees(jeu));
      const [definitions, obtenus] = await Promise.all([
        lire('definitions' + index, '/api/trophy/v1' + chemin, (r) => Array.isArray(r?.trophies)),
        lire('obtenus' + index, '/api/trophy/v1/users/' + id + chemin, (r) => Array.isArray(r?.trophies)),
      ]);
      const parId = new Map(listeConsole(definitions.valeur?.trophies).map((item) => [item?.trophyId, item]));
      const trophees = listeConsole(obtenus.valeur?.trophies).slice(0, 400).flatMap((item) => {
        const date = dateConsole(item?.earnedDateTime);
        const definition = parId.get(item?.trophyId);
        const titre = texte(definition?.trophyName);
        return item?.earned === true && date && titre
          ? [{ titre, date, imageId: inscrireAvatar('playstation', definition.trophyIconUrl), metal: metalPlayStation(definition.trophyType),
            jeu: texte(jeu.trophyTitleName), rarete: rarete(item.trophyEarnedRate) }] : [];
      });
      return { trophees, dates: [definitions, obtenus].filter((r) => r.erreur && r.date).map((r) => r.date) };
    }));
    return {
      elements: resultats.flatMap((r) => r.trophees).sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_REALISATIONS),
      dates: resultats.flatMap((r) => r.dates),
    };
  }

  // Liste des trophées par jeu, paginée par 50 et bornée à deux pages (100 jeux).
  async function titresTrophees(id) {
    const verifier = (r) => Array.isArray(r?.trophyTitles);
    const premiere = await lire('tropheesJeux', '/api/trophy/v1/users/' + id + '/trophyTitles?limit=50&offset=0', verifier);
    const total = entierConsole(premiere.valeur?.totalItemCount);
    const suite = premiere.valeur?.trophyTitles?.length === 50 && (total === null || total > 50)
      ? await lire('tropheesJeux2', '/api/trophy/v1/users/' + id + '/trophyTitles?limit=50&offset=50', verifier) : {};
    return { pages: [premiere, suite],
      titres: [...listeConsole(premiere.valeur?.trophyTitles), ...listeConsole(suite.valeur?.trophyTitles)].slice(0, 100) };
  }

  const lireDonnees = async () => {
    const [resume, resultatProfil] = await Promise.all([
      lire('trophees', '/api/trophy/v1/users/me/trophySummary', (r) =>
        entierConsole(r?.trophyLevel) !== null || pourcentageConsole(r?.progress) !== null || Boolean(r?.earnedTrophies)),
      lire('profil', '/api/userProfile/v1/internal/users/me/profiles',
        (r) => Boolean((r?.profile ?? r)?.accountId || (r?.profile ?? r)?.onlineId || (r?.profile ?? r)?.avatars || (r?.profile ?? r)?.avatarUrls)),
    ]);
    const trophees = resume.valeur;
    const brut = resultatProfil.valeur;
    const profil = brut?.profile ?? brut;
    const id = [profil?.accountId, brut?.accountId, trophees?.accountId].find(compte);
    const [releve, listeJeux, listeTrophees] = compte(id) ? await Promise.all([
      lire('presence', '/api/userProfile/v1/internal/users/' + id + '/basicPresences?' + CHAMPS_PRESENCE, (r) => Boolean(r?.basicPresence)),
      lire('jeux', '/api/gamelist/v2/users/' + id + '/titles?limit=50&offset=0', (r) => Array.isArray(r?.titles)),
      titresTrophees(id),
    ]) : [{}, {}, { pages: [], titres: [] }];
    if (!trophees && !profil && !releve.valeur) throw new Error('Données PlayStation indisponibles');
    const erreurJeux = listeJeux.erreur;
    const jeuxRefuses = [401, 403].includes(erreurJeux?.statutHttp);
    // Le cache peut resservir le même échec. Le journal ne reprend aucun détail de la requête.
    if (erreurJeux && erreurJeux !== derniereErreurJeux) {
      journal(jeuxRefuses ? 'PlayStation : accès à la liste des jeux refusé' : 'PlayStation : lecture de la liste des jeux impossible');
    }
    derniereErreurJeux = erreurJeux;

    const texte = (valeur) => texteAppareil(valeur, [id, npsso, rafraichissement, acces?.jeton, secretClient]);
    const presence = releve.valeur?.basicPresence;
    const statutCompte = ETATS_PRESENCE.has(presence?.onlineStatus) ? presence.onlineStatus : null;
    const statutConsole = ETATS_PRESENCE.has(presence?.primaryPlatformInfo?.onlineStatus)
      ? presence.primaryPlatformInfo.onlineStatus : null;
    const etatPublie = statutCompte ?? (ETATS_PRESENCE.has(presence?.availability) ? presence.availability : null);
    const nomConsole = libellePresence(NOM_PLATEFORME, presence?.primaryPlatformInfo?.platform);
    const disponibilite = libellePresence(LIBELLE_DISPONIBILITE, presence?.availability) ?? 'Inconnue';
    const jeu = listeConsole(presence?.gameTitleInfoList)[0];
    const consoleActive = etatPublie === 'online' || !etatPublie && statutConsole === 'online';
    const titre = !releve.erreur && consoleActive ? texte(jeu?.titleName) : null;
    const statut = releve.erreur?.statutHttp === 403 ? 'Présence inaccessible'
      : releve.erreur ? (releve.date ? 'Présence périmée' : 'Présence indisponible')
        : etatPublie === 'online' ? (titre ? 'En jeu' : 'En ligne')
          : etatPublie === 'offline' ? 'Hors ligne'
            : statutConsole === 'offline' ? 'Console hors ligne'
              : statutConsole === 'online' ? 'Console en ligne' : 'Présence du compte inconnue';
    const accesPresence = releve.erreur?.statutHttp === 403 ? 'Refusé'
      : releve.erreur ? 'Inaccessible' : presence ? 'Accessible' : 'Inconnue';
    const pseudo = texte(profil?.onlineId ?? brut?.onlineId);
    const avatars = listeConsole(profil?.avatarUrls ?? profil?.avatars ?? brut?.avatarUrls ?? brut?.avatars);
    const imageId = ['xl', 'l', 'm', 's'].map((taille) => avatars.find((avatar) => avatar?.size === taille)?.url)
      .reduce((image, url) => image ?? inscrireAvatar('playstation', url), null);
    const pochette = titre ? inscrireAvatar('playstation', jeu.conceptIconUrl) ?? inscrireAvatar('playstation', jeu.npTitleIconUrl) : null;
    const derniere = dateConsole(presence?.lastOnlineDate ?? presence?.primaryPlatformInfo?.lastOnlineDate);
    const compteurs = TROPHEES.map(([libelle, cle]) => [libelle, entierConsole(trophees?.earnedTrophies?.[cle])]);
    const total = compteurs.every(([, valeur]) => valeur !== null)
      ? entierConsole(compteurs.reduce((somme, [, valeur]) => somme + valeur, 0)) : null;
    const distinctions = listeTrophees.titres.toSorted((a, b) =>
      (dateConsole(b?.lastUpdatedDateTime) ?? '').localeCompare(dateConsole(a?.lastUpdatedDateTime) ?? ''));
    const jeuxJoues = listeConsole(listeJeux.valeur?.titles).slice(0, 50).filter((item) => texte(item?.name))
      .sort((a, b) => (dateConsole(b.lastPlayedDateTime) ?? '').localeCompare(dateConsole(a.lastPlayedDateTime) ?? ''));
    const codes = [...new Set(jeuxJoues.map((jeu) => jeu.titleId)
      .filter((code) => typeof code === 'string' && /^[A-Z]{4}\d{5}(?:_\d{2})?$/.test(code)))].slice(0, 5).sort();
    const plusProfil = profil?.plus ?? profil?.isPsPlus;
    const [progressions, ancienProfil, realisations] = await Promise.all([
      codes.length ? lire('progressions', '/api/trophy/v1/users/' + id + '/titles/trophyTitles?npTitleIds=' + codes.join(','),
        (r) => Array.isArray(r?.titles)) : {},
      plusProfil == null && /^[A-Za-z][A-Za-z0-9_-]{2,15}$/.test(pseudo ?? '')
        ? lire('plus', PROFIL_HISTORIQUE + pseudo + '/profile2?fields=plus', (r) => Boolean(r?.profile)) : {},
      dernieresRealisations(distinctions, id, texte),
    ]);
    const plus = plusProfil ?? ancienProfil.valeur?.profile?.plus;
    // Jeux joués (jaquette, temps, dernière partie) reliés à leur liste de trophées, puis les jeux à trophées seuls.
    const parNom = new Map(), parCle = new Map();
    for (const titre of distinctions) {
      const nom = nomComparable(titre?.trophyTitleName);
      if (nom) parNom.set(nom, parNom.has(nom) ? null : titre);
      if (/^NPWR\d{5}_\d{2}$/.test(titre?.npCommunicationId ?? '')) parCle.set(titre.npCommunicationId, titre);
    }
    const relies = new Set();
    const decrire = (distinction, secours) => ({
      progression: pourcentageConsole(distinction?.progress) ?? pourcentageConsole(secours?.progress),
      plateforme: plateformePlayStation(distinction?.trophyTitlePlatform) ?? plateformePlayStation(secours?.trophyTitlePlatform),
      cle: CLE_JEU.test(distinction?.npCommunicationId ?? '') ? distinction.npCommunicationId : null,
      obtenus: metaux(distinction?.earnedTrophies) ?? metaux(secours?.earnedTrophies),
      definis: metaux(distinction?.definedTrophies) ?? metaux(secours?.definedTrophies),
    });
    const joues = jeuxJoues.map((item) => {
      const jeu = listeConsole(progressions.valeur?.titles).find((j) => j?.npTitleId === item.titleId);
      const correspondances = listeConsole(jeu?.trophyTitles).filter(Boolean);
      const distinction = jeu ? (correspondances.length === 1 ? correspondances[0] : null)
        : rapprocherParNom(item, parNom.get(nomComparable(item.name)));
      const secours = jeu && distinction ? parCle.get(distinction.npCommunicationId) : null;
      if (distinction) relies.add(distinction.npCommunicationId ?? distinction);
      return { titre: texte(item.name), minutes: minutesJeu(item.playDuration), date: dateConsole(item.lastPlayedDateTime), ...decrire(distinction, secours),
        imageId: inscrireAvatar('playstation', item.imageUrl) ?? inscrireAvatar('playstation', distinction?.trophyTitleIconUrl)
          ?? inscrireAvatar('playstation', secours?.trophyTitleIconUrl) };
    });
    const seuls = distinctions.filter((d) => !relies.has(d?.npCommunicationId ?? d) && texte(d?.trophyTitleName)).map((d) => ({
      titre: texte(d.trophyTitleName), duCatalogue: true, date: dateConsole(d.lastUpdatedDateTime), ...decrire(d),
      imageId: inscrireAvatar('playstation', d.trophyTitleIconUrl) }));
    const jeux = [...joues, ...seuls].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, MAX_JEUX)
      .map((j) => Object.fromEntries(Object.entries(j).filter(([, v]) => v !== null && v !== undefined)));
    catalogue = new Map([...parCle].map(([cle, d]) => [cle, versionTrophees(d)]));
    compteCourant = id;
    const accesJeux = jeuxRefuses ? 'Refusé' : erreurJeux || !id ? 'Inaccessible' : jeuxJoues.length ? null : 'Vide';
    const datesProfil = [resultatProfil, resume, listeJeux, ...listeTrophees.pages, progressions, ancienProfil]
      .filter((r) => r.erreur && r.date).map((r) => r.date);
    const dateProfil = [...datesProfil, ...realisations.dates].sort()[0];
    return [['Niveau', entierConsole(trophees?.trophyLevel)], ['Progression', pourcentageConsole(trophees?.progress)],
      ['Statut', statut], ['Présence compte', LIBELLE_ETAT[statutCompte] ?? 'Inconnue'],
      ['Disponibilité', disponibilite], ['Plateforme', nomConsole ?? 'Inconnue'],
      ['Statut console', LIBELLE_ETAT[statutConsole] ?? 'Inconnu'], ['Accès présence', accesPresence],
      ...compteurs, ['Total', total], ['Dern. conn', derniere],
      ['PS Plus', [1, true].includes(plus) ? 'Actif' : [0, false].includes(plus) ? 'Inactif' : null],
      ['En cours', titre], ['Pseudo', pseudo], ['Avatar', imageId], ['Pochette', pochette],
      ['Présence relevée', releve.erreur || (etatPublie === 'offline' && !derniere) ? releve.date : null],
      ['Profil relevé', dateProfil], ['Accès jeux', accesJeux],
      ['Jeux récents', jeux], ['Réalisations récentes', realisations.elements]].filter(([, v]) => v != null);
  };
  // Fiche d’un jeu : tous ses trophées, obtenus ou non, lus à la demande et gardés dix minutes.
  async function lireJeu(cle) {
    if (typeof cle !== 'string' || !/^NPWR\d{5}_\d{2}$/.test(cle) || !catalogue.has(cle) || !compte(compteCourant)) return null;
    const id = compteCourant, version = catalogue.get(cle);
    return fiches(id + '/' + cle, async () => {   // une fiche par compte : pas de mélange après un changement de compte
      const chemin = cheminTrophees(cle, version);
      const [definitions, obtenus] = await Promise.all([requete('/api/trophy/v1' + chemin), requete('/api/trophy/v1/users/' + id + chemin)]);
      const texte = (valeur) => texteAppareil(valeur, [id, npsso, rafraichissement, acces?.jeton, secretClient]);
      const etats = new Map(listeConsole(obtenus?.trophies).slice(0, 400).map((item) => [item?.trophyId, item]));
      const elements = listeConsole(definitions?.trophies).slice(0, 400).flatMap((definition) => {
        const etat = etats.get(definition?.trophyId);
        const obtenu = etat?.earned === true;
        const cache = definition?.trophyHidden === true && !obtenu;
        const titre = cache ? 'Trophée caché' : texte(definition?.trophyName);
        if (!titre) return [];
        return [{ titre, description: cache ? null : texte(definition.trophyDetail), obtenu, date: obtenu ? dateConsole(etat.earnedDateTime) : null,
          metal: metalPlayStation(definition.trophyType), rarete: rarete(etat?.trophyEarnedRate),
          imageId: cache ? null : inscrireAvatar('playstation', definition.trophyIconUrl) }];
      });
      return { elements: trierFiche(elements) };
    });
  }
  return Object.assign(lireDonnees, { verifierAcces, lireJeu });
}
