import { isIP } from 'node:net';
import { creerClient } from '../../server/medias/http.js';
import { creerTransportPrive, origineAutorisee, origineService } from '../../server/prive/sources/destinations.js';
import { cacheSource, nombre, textePublic } from '../../server/sources/commun.js';
import { DUREE_RELEVE, memoriserReleve, projeterReleves } from './releves.mjs';

const AIRVPN = 'https://airvpn.org';
const COMPTE_AIRVPN = AIRVPN + '/api/userinfo/';
const STATUT_AIRVPN = AIRVPN + '/api/status/';
const FENETRE_QUOTA = 600_000;
const ETATS_SERVEUR = new Set(['ok', 'warning', 'error']);
const lireSiDisponible = appel => appel().catch(() => null);
function ipValide(valeur, famille) {
  const type = typeof valeur === 'string' ? isIP(valeur) : 0;
  if (!type || famille && type !== famille || valeur.includes('%')) return null;
  return type === 6 ? new URL('http://[' + valeur + ']').hostname.slice(1, -1) : valeur;
}

function entier(valeur, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = nombre(valeur);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function projeterSession(donnees, cle) {
  return {
    appareil: textePublic(donnees?.device_name, cle) || null,
    ville: textePublic(donnees?.server_location, cle) || null,
    adresses: {
      sortie: ipValide(donnees?.exit_ipv4, 4) ?? ipValide(donnees?.exit_ip, 4),
      sortie6: ipValide(donnees?.exit_ipv6, 6) ?? ipValide(donnees?.exit_ip, 6),
      vpn4: ipValide(donnees?.vpn_ipv4, 4) ?? ipValide(donnees?.vpn_ip, 4),
      vpn6: ipValide(donnees?.vpn_ipv6, 6) ?? ipValide(donnees?.vpn_ip, 6),
    },
    capacite: entier(donnees?.server_bw, 1),
    debitEnvoi: entier(donnees?.speed_read),
    debitReception: entier(donnees?.speed_write),
    serveur: textePublic(donnees?.server_name, cle) || null,
    pays: typeof donnees?.server_country_code === 'string' && /^[a-z]{2}$/i.test(donnees.server_country_code)
      ? donnees.server_country_code.toUpperCase() : null,
    depuis: entier(donnees?.connected_since_unix, 1, 253_402_300_799),
    envoyes: entier(donnees?.bytes_read),
    recus: entier(donnees?.bytes_write),
  };
}

function respecterReessai(appeler, horloge) {
  return async (url, options) => {
    const reponse = await appeler(url, options);
    if ([429, 503].includes(reponse.status)) {
      const attente = reponse.headers.get('Retry-After');
      if (attente) {
        const delai = /^\d+$/.test(attente) ? Number(attente) * 1000 : Date.parse(attente) - horloge();
        throw Object.assign(new Error('AirVPN demande de réessayer plus tard'), {
          reessaiMs: Math.min(delai, 86_400_000),
        });
      }
    }
    return reponse;
  };
}

export function creerSourcesAirvpn({ env = {}, lireCle = () => undefined, lireCleGluetun = () => env.GLUETUN_API_KEY,
  lireAdresseGluetun = () => env.GLUETUN_URL, lireOrigineGluetun = () => undefined,
  lireAppareil = () => undefined, etatCle = () => ({ presente: false, revision: 0 }),
  appelerAirvpn = creerTransportPrive(AIRVPN, { publiqueSeulement: true, delai: 4000 }),
  appelerGluetun,
  horloge = Date.now, journal = () => {},
} = {}) {
  const cache = (nom, lire, duree) => cacheSource(lire, () => journal('Source AirVPN indisponible : ' + nom), { duree, horloge });
  const signal = () => AbortSignal.timeout(4000);
  const appelerAvecReessai = respecterReessai(appelerAirvpn, horloge);
  let derniersAppels = [];
  function transportAirvpn(url, options) {
    const compte = url === COMPTE_AIRVPN;
    if ((!compte && url !== STATUT_AIRVPN) || options.method !== 'GET' || options.body != null ||
        new Headers(options.headers).has('API-KEY') !== compte) throw new Error('Lecture AirVPN refusée');
    const maintenant = horloge();
    derniersAppels = derniersAppels.filter(date => maintenant - date < FENETRE_QUOTA);
    if (derniersAppels.length >= 12) {
      throw Object.assign(new Error('Cadence AirVPN atteinte'), { reessaiMs: FENETRE_QUOTA - (maintenant - derniersAppels[0]) });
    }
    derniersAppels.push(maintenant);
    return appelerAvecReessai(url, options);
  }
  const ouvrirAirvpn = creerClient(AIRVPN, null, 'acces-https', { appeler: transportAirvpn });
  let enVol = Promise.resolve();
  function lireAirvpn(lire) {
    // Attend la fin du corps précédent avant d'ouvrir l'autre lecture, même en cas d'erreur.
    const lecture = enVol.then(async () => lire(await ouvrirAirvpn()));
    enVol = lecture.then(() => undefined, () => undefined);
    return lecture;
  }

  function origineGluetun() {
    // L’accès existant sélectionne une origine déclarée côté serveur ou approuvée à l’import du coffre,
    // comme pour le reste du portail. Les trois chemins restent fixes.
    const origine = origineService(lireAdresseGluetun());
    return origineAutorisee(env, 'GLUETUN_URL', origine, undefined, lireOrigineGluetun()) ? origine : null;
  }

  function creerLectureGluetun(origine) {
    const appeler = appelerGluetun ?? creerTransportPrive(origine, { localeSeulement: true, boucleLocale: true, delai: 4000 });
    return cache('Gluetun', async () => {
      const ouvrir = creerClient(origine, env.GLUETUN_API_KEY_FILE, lireCleGluetun(), {
        typesJson: ['application/json', 'text/plain'], appeler,
      });
      if (!ouvrir) throw new Error('Accès Gluetun incomplet');
      const client = await ouvrir();
      const options = { method: 'GET', headers: { 'X-API-Key': client.secret } };
      const lire = chemin => client.json(chemin, options, signal());
      const vpn = await lire('/v1/vpn/status');
      const releve = horloge();
      if (vpn?.status !== 'running') return { etat: vpn?.status === 'stopped' ? 'coupe' : 'inconnu', releve };
      const [ip, port] = await Promise.all([
        lireSiDisponible(() => lire('/v1/publicip/ip')),
        lireSiDisponible(() => lire('/v1/portforward')),
      ]);
      const premierPort = Array.isArray(port?.ports) ? port.ports[0] : undefined;
      return { etat: 'actif', ip: ipValide(ip?.public_ip), port: entier(premierPort ?? port?.port, 1, 65535), releve };
    }, 30_000);
  }

  const lireServeurs = cache('statut public', async () => {
    const donnees = await lireAirvpn(client => client.json('/api/status/', { method: 'GET' }, signal()));
    if (donnees?.result !== 'ok' || !Array.isArray(donnees.servers)) throw new Error('Statut AirVPN invalide');
    return new Map(donnees.servers.flatMap(serveur => {
      const nom = textePublic(serveur?.public_name);
      if (!nom) return [];
      return [[nom.toLowerCase(), {
        charge: entier(serveur.currentload, 0, 100),
        etat: ETATS_SERVEUR.has(serveur.health) ? serveur.health : null,
      }]];
    }));
  }, 300_000);

  const creerLectureCompte = revision => cache('compte', () => lireAirvpn(async client => {
    const courant = etatCle();
    if (!courant.presente || courant.revision !== revision) return null;
    const cle = lireCle();
    if (!cle) return null;
    const donnees = await client.json('/api/userinfo/', { method: 'GET', headers: { 'API-KEY': cle } }, signal());
    if (donnees?.result !== 'ok' || !donnees.user || !Array.isArray(donnees.sessions) || donnees.sessions.length > 100) {
      throw new Error('Compte AirVPN indisponible');
    }
    return {
      revision,
      releve: horloge(),
      compte: {
        etat: 'disponible',
        actif: typeof donnees.user.premium === 'boolean' ? donnees.user.premium : null,
        expiration: entier(donnees.user.expiration_unix, 1, 253_402_300_799),
        joursRestants: entier(donnees.user.expiration_days, -365_000, 365_000),
      },
      sessions: donnees.sessions.map(session => projeterSession(session, cle)),
    };
  }), 60_000);

  let derniereRevision, lireCompte, derniereOrigine, lireGluetun, historique;
  const lireTout = async ({ adresses = false } = {}) => {
    const cleInitiale = etatCle();
    if (cleInitiale.revision !== derniereRevision) {
      derniereRevision = cleInitiale.revision;
      lireCompte = cleInitiale.presente ? creerLectureCompte(derniereRevision) : null;
    }
    const origine = origineGluetun();
    if (origine !== derniereOrigine) {
      derniereOrigine = origine;
      lireGluetun = origine && creerLectureGluetun(origine);
    }
    const [vpnObserve, compteObserve] = await Promise.all([
      lireGluetun ? lireSiDisponible(lireGluetun) : null,
      lireCompte ? lireSiDisponible(lireCompte) : null,
    ]);
    const sessionsObservees = compteObserve?.revision === etatCle().revision ? compteObserve.sessions : [];
    const noms = new Map(sessionsObservees.filter(s => s.serveur).map(s => [s.serveur.toLowerCase(), s.serveur]));
    const statut = noms.size ? await lireSiDisponible(lireServeurs) : null;
    // Une mise à jour des accès pendant une lecture rend son résultat caduc.
    const cleCourante = etatCle(), origineCourante = origineGluetun();
    const compteCourant = cleCourante.presente && compteObserve?.revision === cleCourante.revision ? compteObserve : null;
    const vpn = origine === origineCourante ? vpnObserve : null;
    const sessions = compteCourant?.sessions ?? [];
    // Un appareil épinglé dans les réglages désigne sa session. Sans épingle, la session suivie est celle
    // de la connexion Gluetun (même IP de sortie). La première session ne sert de repli que si l'IP Gluetun est inconnue :
    // une IP connue qu'aucune session ne porte exclut toutes les sessions. Plusieurs sessions sur cette IP restent ambiguës.
    const epingle = textePublic(lireAppareil()) || null;
    const candidates = epingle ? sessions.filter(session => session.appareil?.toLowerCase() === epingle.toLowerCase()) : sessions;
    const memeSortie = vpn?.ip ? candidates.filter(({ adresses: ips }) => ips.sortie === vpn.ip || ips.sortie6 === vpn.ip) : [];
    const session = epingle && candidates.length === 1 ? candidates[0] : memeSortie.length === 1 ? memeSortie[0]
      : !epingle && !vpn?.ip ? candidates[0] ?? null : null;
    const appareilSuivi = epingle ?? session?.appareil ?? null;
    // Comment la session suivie a été choisie, pour l’expliquer sous « Avancé ».
    const choixAppareil = !session ? null : epingle ? 'epingle' : memeSortie.length === 1 ? 'sortie' : 'premiere';
    const projeter = ({ adresses: ips, ...donnees }) => ({
      ...donnees, adressesDisponibles: Object.values(ips).some(Boolean), ...(adresses && { adresses: ips }),
    });
    // Une heure de chiffres par appareil suivi et par clé : un autre appareil ou une autre clé repart d’une heure vide.
    const cleHistorique = session && compteCourant ? cleCourante.revision + ':' + (session.appareil ?? '') : null;
    if (cleHistorique) {
      historique = memoriserReleve(historique, cleHistorique, compteCourant.releve, {
        reception: session.debitReception, envoi: session.debitEnvoi,
        charge: statut?.get(session.serveur?.toLowerCase())?.charge,
      });
    }
    const gluetun = {
      etat: vpn?.etat ?? (origineCourante ? 'indisponible' : 'non-configure'),
      ipDisponible: Boolean(vpn?.ip), ...(adresses && { ip: vpn?.ip ?? null }), port: vpn?.port ?? null,
      serveur: session?.serveur ?? null, pays: session?.pays ?? null, depuis: session?.depuis ?? null,
    };
    return {
      gluetun, appareilSuivi, choixAppareil,
      sessionSuivie: session ? { ...projeter(session), releve: compteCourant.releve } : null,
      compte: compteCourant?.compte ?? { etat: cleCourante.presente ? 'indisponible' : 'non-configure' },
      sessions: sessions.filter(autre => autre !== session).map(projeter),
      serveurs: compteCourant ? [...noms].map(([id, nom]) => ({ nom, ...(statut?.get(id) ?? { charge: null, etat: null }) })) : [],
      releves: cleHistorique && historique.cle === cleHistorique ? projeterReleves(historique, horloge()) : null,
      releve: Math.max(vpn?.releve ?? 0, compteCourant?.releve ?? 0) || null,
    };
  };
  // Collecte de fond, une fois par minute et seulement avec une clé : la courbe couvre déjà une heure à l’ouverture.
  // Les caches (compte 60 s, statut 300 s) et le plafond de 12 appels par 10 minutes s’appliquent comme à l’affichage.
  lireTout.demarrer = () => {
    const minuteur = setInterval(() => { if (etatCle().presente) void lireTout().catch(() => {}); }, DUREE_RELEVE);
    minuteur.unref?.();
    return () => clearInterval(minuteur);
  };
  // Attendre les renouvellements de fond déjà lancés : le plafond AirVPN les compte aussi.
  lireTout.attendre = () => Promise.allSettled([
    lireGluetun?.attendre?.(), lireCompte?.attendre?.(), lireServeurs.attendre?.(),
  ]);
  return lireTout;
}
