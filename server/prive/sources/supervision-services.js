import { reunirSignaux } from '../../sources/annulation.js';
import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { SERVICES_SUIVIS } from '../../supervision/services-types.js';
import { adresseNative, lireJsonNatif } from './natif-http.js';
import { lireSecret } from '../../medias/secret.js';
import { configurerSecret } from './http.js';
import { creerTransportPrive } from './destinations.js';

const DELAI = 3500;

function adresseSonde(brut) {
  if (typeof brut !== 'string' || brut.length > 512) throw new Error('Adresse de sonde invalide');
  const url = adresseNative(brut);
  if (/^(?:\[fe[89ab][0-9a-f]:|\[fd00:ec2:|\[::ffff:a9fe:|0\.0\.0\.0$|metadata\.google\.internal\.?$)/i.test(url.hostname)) {
    throw new Error('Adresse de sonde refusée');
  }
  return url;
}

function sonderTcp(url, connecter) {
  return new Promise((resoudre) => {
    const socket = connecter({ host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) });
    const minuteur = setTimeout(() => finir(false), DELAI);
    function finir(ok) {
      clearTimeout(minuteur);
      socket.destroy();
      resoudre(ok);
    }
    socket.once('connect', () => finir(true));
    socket.once('error', () => finir(false));
  });
}

async function sonderHttp(url, appeler, catalogue) {
  const controle = new AbortController();
  const options = { redirect: 'manual', signal: reunirSignaux([controle.signal, AbortSignal.timeout(DELAI)]) };
  try {
    let reponse = await appeler(url, { ...options, method: 'HEAD' });
    if (!reponse.redirected && [405, 501].includes(reponse.status)) {
      reponse = await appeler(url, { ...options, method: 'GET' });
      void reponse.body?.cancel().catch(() => {});
    }
    // La sonde de présence du catalogue accepte une redirection locale de connexion sans lire sa cible.
    if (!reponse.redirected && (reponse.ok || catalogue && reponse.status >= 300 && reponse.status < 400)) return 'ok';
    return [401, 403].includes(reponse.status) ? 'refuse' : 'injoignable';
  } finally { controle.abort(); }
}

function sondeTunnel(env, appeler) {
  const compte = env.CLOUDFLARED_ACCOUNT_ID, tunnel = env.CLOUDFLARED_TUNNEL_ID;
  if (!/^[a-f0-9]{32}$/i.test(compte ?? '') ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(tunnel ?? '')) return null;
  const url = new URL(`https://api.cloudflare.com/client/v4/accounts/${compte}/cfd_tunnel/${tunnel}`);
  const secret = configurerSecret(env, 'CLOUDFLARED_TOKEN', 'cloudflared-token');
  return [url, 'tunnel', async () => {
    const jeton = await lireSecret(secret.valeur, secret.fichier);
    if (!jeton) return 'non-configure';
    const r = await lireJsonNatif(url, { headers: { Authorization: 'Bearer ' + jeton }, signal: AbortSignal.timeout(DELAI) },
      { appeler, limite: 64 * 1024 });
    return r?.success === true && r.result?.status === 'healthy' ? 'ok' : 'injoignable';
  }];
}

export function creerSondesServices({ env, appeler, connecter = connect, resoudre, https }) {
  const brut = env.SUPERVISION_SERVICES;
  let choix = Object.keys(SERVICES_SUIVIS);
  if (brut !== undefined) {
    try { choix = brut.length <= 8192 ? JSON.parse(brut) : null; } catch { choix = null; }
    if (!Array.isArray(choix) || choix.length > Object.keys(SERVICES_SUIVIS).length) choix = [];
  }
  return () => {
    const sondes = new Map();
    for (const entree of choix) {
      const id = typeof entree === 'string' ? entree : entree?.service;
      if (typeof id !== 'string' || id === 'homeassistant' || !Object.hasOwn(SERVICES_SUIVIS, id) || sondes.has(id)) continue;
      try {
        let url, mode, sonder;
        if (typeof entree === 'string' && id === 'cloudflare' && !env.CLOUDFLARE_URL) {
          const tunnel = sondeTunnel(env, appeler);
          if (!tunnel) continue;
          [url, mode, sonder] = tunnel;
        } else if (typeof entree === 'string') {
          const adresse = env[id.toUpperCase() + '_URL'];
          if (!adresse) continue;
          url = adresseSonde(adresse);
          if (['synology', 'imprimante'].includes(id)) {
            const port = url.port || (url.protocol === 'https:' ? '443' : '80');
            url = new URL(`tcp://${url.hostname}:${port}`);
            mode = 'tcp';
          } else {
            if (id === 'plex' && !/\/web\/?$/.test(url.pathname)) {
              url.pathname = url.pathname.replace(/\/$/, '') + '/web';
            }
            mode = 'catalogue';
          }
        } else {
          if (!entree || Object.keys(entree).length !== 2) continue;
          if (Object.hasOwn(entree, 'https')) {
            url = adresseSonde(entree.https);
            if (url.protocol !== 'https:') continue;
            mode = 'https';
          } else if (typeof entree.tcp === 'string' && /^[a-z0-9.:[\]-]{1,255}$/i.test(entree.tcp)) {
            url = new URL('tcp://' + entree.tcp.toLowerCase());
            if (!url.hostname || !(Number(url.port) > 0)) continue;
            // Réutiliser les contrôles d’adresse avant de créer un socket.
            adresseSonde('http://' + url.host);
            mode = 'tcp';
          } else continue;
        }
        const mesurer = sonder ?? (mode === 'tcp'
          ? async () => await sonderTcp(url, connecter) ? 'ok' : 'injoignable'
          : () => sonderHttp(url, appeler ?? creerTransportPrive(url, {
            resoudre, https, delai: DELAI, redirectionsLues: true,
          }), mode === 'catalogue'));
        const sonderEtat = async () => {
          try { return await mesurer(); }
          catch (e) { return [401, 403].includes(e?.statutHttp) ? 'refuse' : 'injoignable'; }
        };
        sondes.set(id, {
          id, cle: createHash('sha256').update(mode + ':' + url.href).digest('hex'),
          sonderEtat, sonder: async () => await sonderEtat() === 'ok',
        });
      } catch { /* Une entrée invalide ne provoque aucune connexion. */ }
    }
    return [...sondes.values()];
  };
}
