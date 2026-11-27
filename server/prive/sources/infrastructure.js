import { request as httpsRequest } from 'node:https';
import { creerLecteurDsm } from './synology-native.js';
import { clientBrut, configurerSecret, ouvrirService, LIMITE_JSON } from './http.js';
import { lireStockageSynology } from '../../supervision/synology.js';
import { compteur, liste, valeur, ipPublique } from './mesures.js';

const CLOUDFLARE = 'https://api.cloudflare.com';
const SYSTEMES_BESZEL = '/api/collections/systems/records';

function compteurBrut(libelle, nombre) {
  return [libelle, compteur(nombre)];
}

export const DEMO_INFRASTRUCTURE = {
  dockhand: [['En cours d’exécution', 23], ['Arrêtés', 2], ['Mises à jour en attente', 1]],
  cloudflared: [['Statut', 'Healthy'], ['IP publique', '203.0.113.8'], ['Connexions', 4]],
  beszel: [['Systèmes', '2'], ['En ligne', '2']],
  synology: [['Démarré depuis', 3, 'jours'], ['Disponible', 2_000_000_000_000, 'TiB'], ['CPU', 10, '%'], ['RAM', 20, '%']],
  crossseed: [['État', 'Disponible'], ['Réponse HTTP', '12 ms']],
};

function libelleEtat(table, code) {
  if (typeof code !== 'string' || !Object.hasOwn(table, code)) throw new Error('État inconnu');
  return table[code];
}

async function dockhand(json) {
  const environnements = liste(await json('/api/dashboard/stats'));
  if (environnements.length > 64) throw new Error('Trop d’environnements Dockhand');
  let actifs = 0;
  let total = 0;
  let misesAJour = 0;
  for (const env of environnements) {
    const mesures = env?.containers;
    const enCours = compteur(mesures?.running);
    const totalEnv = compteur(mesures?.total);
    if (enCours > totalEnv) throw new Error('Compteurs Dockhand incohérents');
    actifs += enCours;
    total += totalEnv;
    misesAJour += compteur(mesures?.pendingUpdates ?? 0);
  }
  return [compteurBrut('En cours d’exécution', actifs), compteurBrut('Arrêtés', total - actifs),
    compteurBrut('Mises à jour en attente', misesAJour)];
}

async function cloudflared(json, { CLOUDFLARED_ACCOUNT_ID: compte, CLOUDFLARED_TUNNEL_ID: tunnel }, secret) {
  if (!/^[a-f0-9]{32}$/i.test(compte ?? '') ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(tunnel ?? '')) {
    throw new Error('Identifiants de tunnel invalides');
  }
  const chemin = '/client/v4/accounts/' + compte + '/cfd_tunnel/' + tunnel;
  const [tunnels, connexions] = await Promise.all([json(chemin), json(chemin + '/connections')]);
  if (tunnels?.success !== true || connexions?.success !== true) throw new Error('Tunnel indisponible');
  const statut = libelleEtat({ healthy: 'Healthy', degraded: 'Degraded', down: 'Down', inactive: 'Inactive' },
    tunnels.result?.status);
  const connecteurs = liste(connexions.result);
  if (connecteurs.length > 256) throw new Error('Trop de connexions Cloudflare');
  const adresses = connecteurs.flatMap((connecteur) => liste(connecteur?.conns ?? []));
  if (adresses.length > 1024) throw new Error('Trop de connexions Cloudflare');
  const ip = adresses.map((connexion) => ipPublique(connexion?.origin_ip, secret)).find(Boolean) ?? null;
  return [['Statut', statut], ['IP publique', ip], ['Connexions', adresses.length]];
}

async function beszel(json) {
  const chemin = SYSTEMES_BESZEL + '?page=1&perPage=1&fields=id';
  const filtre = new URLSearchParams({ filter: 'status="up"' });
  const [tous, actifs] = await Promise.all([json(chemin), json(chemin + '&' + filtre)]);
  return [valeur('Systèmes', tous?.totalItems), valeur('En ligne', actifs?.totalItems)];
}

function dsm(json, api, version, methode, type) {
  const params = new URLSearchParams({ api, version, method: methode });
  if (type) params.set('type', type);
  return json('/webapi/entry.cgi?' + params).then((rep) => {
    if (rep?.success !== true) throw new Error('Réponse DSM invalide');
    return rep.data;
  });
}

function mesureBrute(valeur) {
  const nombre = typeof valeur === 'string' && /^\d+(?:\.\d+)?$/.test(valeur) ? Number(valeur) : valeur;
  if (typeof nombre !== 'number' || !Number.isFinite(nombre) || nombre < 0) throw new Error('Mesure invalide');
  return nombre;
}

function pourcentage(nombre) {
  const brut = mesureBrute(nombre);
  if (brut > 100) throw new Error('Pourcentage invalide');
  return brut;
}

async function synology(json) {
  const systeme = 'SYNO.Core.System';
  const [info, stockage, utilisation] = await Promise.all([
    dsm(json, systeme, '3', 'info'),
    dsm(json, systeme, '3', 'info', '"storage"'),
    dsm(json, systeme + '.Utilization', '1', 'get'),
  ]);
  const heuresTexte = /^([0-9]{1,9}):[0-5]?[0-9]:[0-5]?[0-9]$/.exec(info?.up_time ?? '')?.[1];
  if (heuresTexte === undefined) throw new Error('Durée DSM invalide');
  const heures = Number(heuresTexte);
  if (!Number.isSafeInteger(heures)) throw new Error('Durée DSM invalide');
  const volume = liste(stockage?.vol_info)[0];
  if (!volume) throw new Error('Volume DSM absent');
  const total = compteur(volume.total_size);
  const utilise = compteur(volume.used_size);
  if (utilise > total) throw new Error('Capacité DSM incohérente');
  const libre = total - utilise;
  const cpu = pourcentage(mesureBrute(utilisation?.cpu?.user_load)) + pourcentage(mesureBrute(utilisation?.cpu?.system_load));
  if (cpu > 100) throw new Error('Pourcentage CPU invalide');
  const ram = utilisation?.memory;
  let memoire;
  if (ram?.real_usage != null) memoire = pourcentage(mesureBrute(ram.real_usage));
  else {
    const totalMemoire = mesureBrute(ram?.total_real);
    const libreMemoire = mesureBrute(ram?.avail_real) + mesureBrute(ram?.cached);
    if (totalMemoire === 0 || libreMemoire > totalMemoire) throw new Error('Mémoire DSM incohérente');
    memoire = pourcentage(100 - 100 * libreMemoire / totalMemoire);
  }
  return [['Démarré depuis', Math.floor(heures / 24), 'jours'], ['Disponible', libre, 'TiB'],
    ['CPU', cpu, '%'], ['RAM', memoire, '%']];
}

const ADAPTATEURS = {
  dockhand: { lire: dockhand, cle: 'dockhand-token' },
  cloudflared: { lire: cloudflared, cle: 'cloudflared-token' },
  beszel: { lire: beszel, cle: 'beszel-token', prefixe: '' },
  synology: { lire: synology, cle: 'synology-sid', entete: 'Cookie', prefixe: 'id=' },
};

// Appel HTTPS vers un appareil du réseau local (compatibilité avec les ponts Hue) : seulement vers une adresse privée.
export function appelerReseauLocal(url, options = {}) {
  return new Promise((resoudre, rejeter) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/^(?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\./.test(u.hostname)) { rejeter(new Error('Adresse non locale')); return; }
    const requete = httpsRequest(u, { method: options.method || 'GET', headers: options.headers, rejectUnauthorized: false, signal: options.signal }, (r) => {
      if (Number(r.headers['content-length']) > LIMITE_JSON) {
        r.destroy(); rejeter(new Error('Réponse trop volumineuse')); return;
      }
      const morceaux = [];
      let taille = 0;
      r.on('data', (m) => {
        taille += m.length;
        if (taille > LIMITE_JSON) { r.destroy(); rejeter(new Error('Réponse trop volumineuse')); }
        else morceaux.push(m);
      });
      r.on('error', rejeter);
      r.on('end', () => {
        // Ce gestionnaire d'événement est hors de la promesse : une exception levée ici arrêterait tout le processus
        // (site public compris). Un appareil hostile peut répondre 205 ou 600, que le constructeur Response refuse.
        // On rejette donc les statuts hors de 200 à 599, on donne un corps nul aux statuts « sans corps »
        // (204, 205, 304) et on transforme toute autre erreur de construction en rejet.
        try {
          if (!Number.isInteger(r.statusCode) || r.statusCode < 200 || r.statusCode > 599) { rejeter(new Error('Réponse invalide')); return; }
          const entetes = new Headers();
          for (const [k, v] of Object.entries(r.headers)) { if (Array.isArray(v)) v.forEach((x) => entetes.append(k, x)); else if (v != null) entetes.set(k, String(v)); }
          resoudre(new Response([204, 205, 304].includes(r.statusCode) ? null : Buffer.concat(morceaux), { status: r.statusCode, headers: entetes }));
        } catch { rejeter(new Error('Réponse invalide')); }
      });
    });
    requete.on('error', rejeter);
    if (options.body) requete.write(options.body);
    requete.end();
  });
}

// Dockhand et Synology : connexion avec utilisateur + mot de passe (comme Homepage). Le cookie de session reste en mémoire, jamais affiché.
export function creerLecteurConnecte(nom, env, appelerHttp, lecteur = ADAPTATEURS[nom].lire, delai = null) {
  if (nom === 'synology') return creerLecteurDsm(env, lecteur, appelerHttp);
  const adresse = env[nom.toUpperCase() + '_URL'], utilisateur = env[nom.toUpperCase() + '_USERNAME'], motdepasse = env[nom.toUpperCase() + '_PASSWORD'];
  if (!adresse || !utilisateur || !motdepasse) return null;
  const client = clientBrut(adresse, appelerHttp ?? fetch);
  const connexions = {
    async dockhand(signal) {
      const { headers } = await client.lire('/api/auth/login', { corps: JSON.stringify({ username: utilisateur, password: motdepasse }),
        headers: { 'content-type': 'application/json' }, signal, souple: true, avecEntetes: true });
      const cookie = (headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).filter((c) => /^[A-Za-z0-9_.-]+=[A-Za-z0-9_.~+/%=-]{1,2000}$/.test(c)).join('; ');
      if (!cookie) throw new Error('Connexion Dockhand refusée');
      return { Cookie: cookie };
    },
  };
  let entetes = null, expire = 0;
  return async () => {
    const signal = delai === null ? null : AbortSignal.timeout(delai);
    if (!entetes || expire < Date.now()) { entetes = await connexions[nom](signal ?? AbortSignal.timeout(9000)); expire = Date.now() + 3_000_000; }
    try { return await lecteur((chemin) => client.lire(chemin, { headers: entetes, signal: signal ?? AbortSignal.timeout(9000), souple: true }), env); }
    catch (e) { entetes = null; throw e; }                       // session refusée : on se reconnecte au prochain tour
  };
}

export function creerLecteurSynologySupervision(env, appelerHttp) {
  return creerLecteurConnecte('synology', env, appelerHttp, lireStockageSynology, 4000);
}

export function creerLecteurDockhandSupervision(env, appelerHttp) {
  const lecteur = creerLecteurConnecte('dockhand', env, appelerHttp, dockhand, 4000)
    ?? creerLecteurInfrastructure('dockhand', env, appelerHttp);
  if (!lecteur) return null;
  return async () => (await lecteur()).find(([nom]) => nom === 'Mises à jour en attente')?.[1] ?? null;
}

export function creerLecteurInfrastructure(nom, env, appelerHttp) {
  if (nom === 'dockhand' || nom === 'synology') { const connecte = creerLecteurConnecte(nom, env, appelerHttp); if (connecte) return connecte; }
  let adresse = env[nom.toUpperCase() + '_URL'];
  if (nom === 'cloudflared') {
    if (!env.CLOUDFLARED_ACCOUNT_ID && !env.CLOUDFLARED_TUNNEL_ID) return null;
    adresse = CLOUDFLARE;
  }
  if (!adresse) return null;
  if (nom === 'crossseed') {
    return async () => {
      const debut = performance.now();
      await clientBrut(adresse, appelerHttp).lire('/api/ping', { sonde: true, signal: AbortSignal.timeout(4000) });
      return [['État', 'Disponible'], ['Réponse HTTP', Math.round(performance.now() - debut) + ' ms']];
    };
  }
  return Object.hasOwn(ADAPTATEURS, nom) ? creerLecture(ADAPTATEURS[nom], adresse, env, appelerHttp) : null;
}

function creerLecture({ lire, cle, entete = 'Authorization', prefixe = 'Bearer ' }, adresse, env, appelerHttp) {
  return async () => {
    if (!adresse) throw new Error('Adresse de service absente');
    const client = await ouvrirService(adresse, configurerSecret(env, cle.toUpperCase().replace('-', '_'), cle), appelerHttp);
    if (entete === 'Cookie' && !/^[A-Za-z0-9_.~+/%=-]{1,256}$/.test(client.secret)) {
      throw new Error('Identifiant de session invalide');
    }
    const headers = { [entete]: prefixe + client.secret };
    const signal = AbortSignal.timeout(4000);
    return lire((chemin) => client.json(chemin, { method: 'GET', headers }, signal), env, client.secret);
  };
}
