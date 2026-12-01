import { isIP } from 'node:net';
import { creerClient } from '../../server/medias/http.js';
import { creerTransportPrive, origineAutorisee, origineService } from '../../server/prive/sources/destinations.js';
import { cacheSource, nombre, textePublic } from '../../server/sources/commun.js';

const AIRVPN = 'https://airvpn.org';
const ETATS_SERVEUR = new Set(['ok', 'warning', 'error']);
const lireSiDisponible = appel => appel().catch(() => null);
const ipValide = valeur => typeof valeur === 'string' && isIP(valeur) ? valeur.toLowerCase() : null;

function entier(valeur, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = nombre(valeur);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function projeterSession(donnees, cle) {
  return {
    ip: ipValide(donnees?.exit_ip),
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
  lireAdresseGluetun = () => env.GLUETUN_URL,
  appelerAirvpn = creerTransportPrive(AIRVPN, { publiqueSeulement: true, delai: 4000 }),
  appelerGluetun,
  horloge = Date.now, journal = () => {},
} = {}) {
  const cache = (nom, lire, duree) => cacheSource(lire, () => journal('Source AirVPN indisponible : ' + nom), { duree, horloge });
  const signal = () => AbortSignal.timeout(4000);
  const transportAirvpn = respecterReessai(appelerAirvpn, horloge);

  function origineGluetun() {
    // L’accès existant sélectionne une origine déclarée côté serveur. Les trois chemins restent fixes.
    const origine = origineService(lireAdresseGluetun());
    return origineAutorisee(env, 'GLUETUN_URL', origine) ? origine : null;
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
    const ouvrir = creerClient(AIRVPN, null, 'acces-anonyme', { appeler: transportAirvpn });
    const donnees = await (await ouvrir()).json('/api/status/', { method: 'GET' }, signal());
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

  let derniereCle, lireCompte;
  function actualiserCompte(cle) {
    if (derniereCle === cle) return;
    derniereCle = cle;
    lireCompte = cle && cache('compte', async () => {
      const ouvrir = creerClient(AIRVPN, null, cle, { appeler: transportAirvpn });
      const donnees = await (await ouvrir()).json('/api/userinfo/', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ key: cle, format: 'json' }),
      }, signal());
      if (donnees?.result !== 'ok' || !donnees.user || !Array.isArray(donnees.sessions) || donnees.sessions.length > 100) {
        throw new Error('Compte AirVPN indisponible');
      }
      return {
        releve: horloge(),
        compte: {
          etat: 'disponible',
          actif: typeof donnees.user.premium === 'boolean' ? donnees.user.premium : null,
          expiration: entier(donnees.user.expiration_unix, 1, 253_402_300_799),
        },
        sessions: donnees.sessions.map(session => projeterSession(session, cle)),
      };
    }, 60_000);
  }

  let derniereOrigine, lireGluetun;
  return async () => {
    const cle = lireCle();
    actualiserCompte(cle);
    const origine = origineGluetun();
    if (origine !== derniereOrigine) {
      derniereOrigine = origine;
      lireGluetun = origine && creerLectureGluetun(origine);
    }
    const [vpnObserve, compteObserve] = await Promise.all([
      lireGluetun ? lireSiDisponible(lireGluetun) : null,
      cle ? lireSiDisponible(lireCompte) : null,
    ]);
    const sessionsObservees = cle === lireCle() ? compteObserve?.sessions ?? [] : [];
    const noms = new Map(sessionsObservees.filter(s => s.serveur).map(s => [s.serveur.toLowerCase(), s.serveur]));
    const statut = noms.size ? await lireSiDisponible(lireServeurs) : null;
    // Une mise à jour des accès pendant une lecture rend son résultat caduc.
    const cleCourante = lireCle(), origineCourante = origineGluetun();
    const compteCourant = cle === cleCourante ? compteObserve : null;
    const vpn = origine === origineCourante ? vpnObserve : null;
    const sessions = compteCourant?.sessions ?? [];
    const candidates = vpn?.ip ? sessions.filter(session => session.ip === vpn.ip) : [];
    const session = candidates.length === 1 ? candidates[0] : null;
    const gluetun = {
      etat: vpn?.etat ?? (origineCourante ? 'indisponible' : 'non-configure'), ip: vpn?.ip ?? null, port: vpn?.port ?? null,
      serveur: session?.serveur ?? null, pays: session?.pays ?? null, depuis: session?.depuis ?? null,
    };
    return {
      gluetun,
      compte: compteCourant?.compte ?? { etat: cleCourante ? 'indisponible' : 'non-configure' },
      sessions: sessions.map(({ ip, ...donnees }) => donnees),
      serveurs: compteCourant ? [...noms].map(([id, nom]) => ({ nom, ...(statut?.get(id) ?? { charge: null, etat: null }) })) : [],
      releve: Math.max(vpn?.releve ?? 0, compteCourant?.releve ?? 0) || null,
    };
  };
}
