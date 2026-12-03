import { epinglerDestination } from './destinations.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Agent, request } from 'node:https';
import { connect } from 'node:tls';
import { isIP } from 'node:net';
import { lireSecret } from '../../medias/secret.js';
import { configurerSecret } from './http.js';
import { adresseNative, lireJsonNatif } from './natif-http.js';

// D’après home-assistant/core, intégration synology_dsm (Apache-2.0),
// et py-synologydsm-api pour la session DSM et les champs en lecture.
// Diagnostic TLS seul : fermeture après le certificat, sans requête HTTP ni identifiant.
export async function sonderCertificatDsm(adresse, empreinte, connecter = connect, nomTls) {
  const url = adresseNative(adresse);
  if (url.protocol !== 'https:') throw new Error('Adresse HTTPS DSM requise');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (nomTls && !nomTlsDsmValide(nomTls)) throw new Error('Nom TLS DSM invalide');
  const destination = connecter === connect ? await epinglerDestination(url, { boucleLocale: true }) : { address: host };
  const pin = empreinte?.replaceAll(':', '').toLowerCase();
  return new Promise((resoudre, rejeter) => {
    const socket = connecter({ host: destination.address, port: Number(url.port || 443), minVersion: 'TLSv1.2',
      rejectUnauthorized: false, ...((nomTls || !isIP(host)) ? { servername: nomTls || host } : {}) });
    const minuterie = setTimeout(() => terminer(null), 4000);
    function terminer(resultat) {
      clearTimeout(minuterie);
      socket.destroy();
      if (resultat) resoudre(resultat);
      else rejeter(new Error('Certificat DSM indisponible'));
    }
    socket.once('error', () => terminer(null));
    socket.once('secureConnect', () => {
      const certificat = socket.getPeerCertificate();
      const date = Date.parse(certificat?.valid_to);
      const presentee = certificat?.fingerprint256?.replaceAll(':', '').toLowerCase();
      if (!Number.isFinite(date) || !/^[a-f0-9]{64}$/.test(presentee ?? '')) return terminer(null);
      terminer({ date, ...(/^[a-f0-9]{64}$/.test(pin ?? '') && presentee !== pin ? { incident: 'empreinte' } : {}) });
    });
  });
}

export function nomTlsDsmValide(nom) {
  if (typeof nom !== 'string' || nom.length > 253 || isIP(nom)) return false;
  const etiquettes = nom.split('.');
  return etiquettes.every((etiquette) => etiquette.length >= 1 && etiquette.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(etiquette));
}

function creerTransportTls(empreinte, nomTls) {
  return async (url, options) => {
    const { signal, method, headers, body } = options;
    const pin = await epinglerDestination(url, { signal, boucleLocale: true });
    return new Promise((resoudre, rejeter) => {
      const agent = new Agent({ keepAlive: false, maxCachedSessions: 0, ...(nomTls ? { servername: nomTls } : {}) });
      if (!empreinte && nomTls) agent.createConnection = (adresse, fait) => connect({ ...adresse,
        lookup: pin.lookup, minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: nomTls }, fait);
      if (empreinte) agent.createConnection = (adresse, fait) => {
        const socket = connect({ ...adresse, minVersion: 'TLSv1.2', rejectUnauthorized: false,
          ...((nomTls || !isIP(adresse.host)) ? { servername: nomTls || adresse.host } : {}) });
        const couper = () => socket.destroy(new Error('Connexion DSM interrompue'));
        signal.addEventListener('abort', couper, { once: true });
        const echec = (e) => { signal.removeEventListener('abort', couper); fait(e); };
        socket.once('error', echec);
        if (signal.aborted) couper();
        socket.once('secureConnect', () => {
          const certificat = socket.getPeerCertificate();
          const date = Date.now();
          const valide = certificat.fingerprint256?.replaceAll(':', '').toLowerCase() === empreinte &&
            date >= Date.parse(certificat.valid_from) && date <= Date.parse(certificat.valid_to);
          signal.removeEventListener('abort', couper);
          socket.removeListener('error', echec);
          if (!valide || signal.aborted) {
            socket.destroy();
            fait(new Error('Certificat DSM refusé'));
            return;
          }
          // Le message HTTP (et son secret) n'est envoyé qu'après cette vérification.
          fait(null, socket);
        });
      };
      const req = request(url, { method, headers, agent, signal, lookup: pin.lookup, rejectUnauthorized: true, minVersion: 'TLSv1.2' }, (r) => {
        r.once('close', () => agent.destroy());
        resoudre({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode,
          redirected: false, headers: new Headers(r.headers), body: r });
      });
      req.once('error', (e) => { agent.destroy(); rejeter(e); });
      req.end(body?.toString());
    });
  };
}

export function creerLecteurDsm(env, projection, appeler, horloge = Date.now, { delaiConnexion = 12_000, delaiLecture = 4000 } = {}) {
  const utilisateur = configurerSecret(env, 'SYNOLOGY_USERNAME', 'synology-username');
  const motdepasse = configurerSecret(env, 'SYNOLOGY_PASSWORD', 'synology-password');
  const fourni = (champ, variable) => champ.valeur || env[variable + '_FILE'] || (champ.fichier && existsSync(champ.fichier));
  if (!env.SYNOLOGY_URL || !fourni(utilisateur, 'SYNOLOGY_USERNAME') || !fourni(motdepasse, 'SYNOLOGY_PASSWORD')) return null;
  const base = adresseNative(env.SYNOLOGY_URL);
  if (base.protocol !== 'https:') throw new Error('Adresse HTTPS DSM requise');
  const racine = base.href.replace(/\/$/, '');
  const entree = new URL(racine + '/webapi/entry.cgi');
  const pin = env.SYNOLOGY_CERT_SHA256?.replaceAll(':', '').toLowerCase();
  const nomTls = env.SYNOLOGY_NOM_TLS?.trim().toLowerCase();
  if (nomTls && !nomTlsDsmValide(nomTls)) throw new Error('Nom TLS DSM invalide');
  if (pin !== undefined && !/^[a-f0-9]{64}$/.test(pin)) throw new Error('Empreinte DSM invalide');
  const transport = appeler ?? creerTransportTls(pin, nomTls);
  // Un nom de session par lecteur : plusieurs lecteurs DSM (disques publics, mesures, interfaces) se connectent avec le même compte ;
  // avec le même nom de session, chaque connexion invalidait la session des autres (baies « indisponibles » par intermittence).
  const nomSession = 'Portail' + randomBytes(3).toString('hex');
  const types = ['application/json', 'text/plain'];
  let session;
  const lectures = new Map();
  // La connexion a son propre délai : un DSM lent à ouvrir une session (DS1813+ chargé) ne doit pas la faire échouer à chaque lecture
  // (sinon elle n'aboutit jamais). Une fois ouverte, la session sert aux lectures suivantes, qui ont chacune leur délai court.
  const ouvrir = () => (session ??= (async () => {
    const [account, passwd] = await Promise.all([lireSecret(utilisateur.valeur, utilisateur.fichier), lireSecret(motdepasse.valeur, motdepasse.fichier)]);
    const signal = AbortSignal.timeout(delaiConnexion);
    const generer = (version) => lireJsonNatif(new URL(racine + '/webapi/auth.cgi'), { method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ api: 'SYNO.API.Auth', version, method: 'login', account, passwd, session: nomSession, format: 'cookie' }),
    }, { appeler: transport, types, delai: delaiConnexion });
    let r = await generer('6');
    if (r?.error?.code === 104) r = await generer('3');
    const sid = r?.data?.sid;
    if (!r?.success || typeof sid !== 'string' || !/^[A-Za-z0-9_-]{8,256}$/.test(sid)) throw new Error('Connexion DSM refusée');
    return { sid, sensibles: [account, passwd, sid], fin: horloge() + 10 * 60_000 };
  })().catch((e) => {
    session = null;
    throw Object.assign(new Error('Connexion DSM indisponible', { cause: e }), { statutHttp: e.statutHttp });
  }));
  return async (...parametres) => {
    const precedente = session;
    let courante = await ouvrir();
    if (courante.fin <= horloge()) {
      if (session === precedente) session = null;
      courante = await ouvrir();
    }
    const signal = AbortSignal.timeout(delaiLecture);
    const essai = session;
    const lire = (chemin, dureeCache = 0, { nouveauDelai = false } = {}) => {
      const url = new URL(racine + chemin);
      if (url.origin !== entree.origin || url.pathname !== entree.pathname) throw new Error('Requête DSM invalide');
      const cache = dureeCache > 0 ? lectures.get(chemin) : null;
      if (cache?.fin > horloge()) return cache.promesse;
      const signalLecture = nouveauDelai ? AbortSignal.timeout(delaiLecture) : signal;
      if (signalLecture.aborted) return Promise.reject(new Error('Requête DSM indisponible'));
      const promesse = lireJsonNatif(url, { method: 'GET', redirect: 'error', signal: signalLecture, headers: { Cookie: 'id=' + courante.sid } },
        { appeler: transport, types, delai: delaiLecture }).catch(() => { throw new Error('Requête DSM indisponible'); });
      if (dureeCache > 0) {
        if (lectures.size >= 24) lectures.delete(lectures.keys().next().value);
        const entreeCache = { fin: horloge() + dureeCache, promesse };
        lectures.set(chemin, entreeCache);
        const echec = () => { if (lectures.get(chemin) === entreeCache) lectures.delete(chemin); };
        promesse.then((reponse) => { if (reponse?.success !== true) echec(); }, echec);
      }
      return promesse;
    };
    try { return await projection(lire, env, horloge, courante.sensibles, ...parametres); }
    catch (e) {
      if (session === essai) session = null;
      if (e.message === 'Stockage DSM indisponible') throw e;
      throw new Error('Mesures DSM indisponibles');
    }
  };
}

// Le portail réutilise la session DSM et l’épingle TLS du lecteur existant.
export function creerLecteurInterfacesDsm(env, appeler) {
  return creerLecteurDsm(env, async (lire) => {
    const r = await lire('/webapi/entry.cgi?api=SYNO.DSM.Network&version=1&method=list');
    if (!r?.success || !Array.isArray(r.data?.interfaces)) return [];
    return r.data.interfaces.slice(0, 12).flatMap((i) => {
      if (typeof i?.id !== 'string' || !/^(?:bond|eth|lan|ovs_bond|ovs_eth)\d{1,2}$/i.test(i.id)) return [];
      const adresses = [...(Array.isArray(i.ip) ? i.ip.slice(0, 6) : []), ...(Array.isArray(i.ipv6) ? i.ipv6.slice(0, 6) : [])]
        .map((a) => a?.address).filter((a) => typeof a === 'string' && isIP(a));
      return (adresses.length ? adresses : [null]).map((ip) => ({ identifiant: i.id, mac: i.mac, ip }));
    });
  }, appeler);
}
