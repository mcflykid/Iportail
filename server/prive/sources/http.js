import { reunirSignaux } from '../../sources/annulation.js';
import { isAbsolute, join } from 'node:path';
import { creerClient } from '../../medias/http.js';
import { creerTransportPrive } from './destinations.js';
import { lireSecret } from '../../medias/secret.js';

export const LIMITE_JSON = 1024 * 1024;

export async function lireCorps(corps, limite) {
  let taille = 0;
  const morceaux = [];
  for await (const partie of corps ?? []) {
    taille += partie.byteLength;
    if (taille > limite) throw new Error('Réponse trop volumineuse');
    morceaux.push(partie);
  }
  return Buffer.concat(morceaux, taille).toString('utf8');
}

export function configurerSecret(env, variable, nom) {
  const dossier = env.SECRETS_PRIVE_DIR;
  return {
    valeur: env[variable],
    fichier: env[variable + '_FILE'] || (dossier && isAbsolute(dossier) ? join(dossier, nom) : undefined),
  };
}

function baseHttp(adresse) {
  const url = new URL(adresse);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Adresse de service invalide');
  }
  return url;
}

export function clientBrut(adresse, appeler = creerTransportPrive(adresse)) {
  const base = baseHttp(adresse);
  const racine = base.href.replace(/\/$/, '');
  return {
    origine: base.origin,
    async lire(chemin, { headers, corps, signal, texte = false, sonde = false, souple = false, avecEntetes = false }) {
      if (corps !== undefined && !['/api/v2/auth/login', '/api/greader.php/accounts/ClientLogin', '/api/auth/login', '/webapi/auth.cgi'].includes(chemin)) throw new Error('Écriture de service refusée');
      const controle = new AbortController();
      const limite = texte || sonde ? 1024 : LIMITE_JSON;
      const type = texte || sonde ? 'text/plain' : 'application/json';
      try {
        const reponse = await appeler(racine + chemin, {
          method: corps === undefined ? 'GET' : 'POST',
          headers: { accept: type, ...headers },
          body: corps,
          redirect: 'error',
          signal: reunirSignaux([signal, controle.signal]),
        });
        // qBittorrent signale une session expirée par 401 ou 403.
        if (reponse.status === 401 || reponse.status === 403) {
          throw Object.assign(new Error('Accès au service refusé'), { statutHttp: reponse.status });
        }
        if (texte && reponse.status === 204 && !reponse.redirected) {
          return { contenu: '', sansContenu: true, headers: reponse.headers };
        }
        const typeRecu = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
        // « souple » : DSM répond en text/plain même quand le contenu est du JSON.
        const typeAccepte = typeRecu === type || (sonde && !typeRecu) || (souple && ['application/json', 'text/plain'].includes(typeRecu));
        if (!reponse.ok || reponse.redirected || !typeAccepte
            || Number(reponse.headers.get('content-length')) > limite) throw new Error('Réponse refusée');
        const contenu = await lireCorps(reponse.body, limite);
        if (sonde) {
          if (reponse.status !== 200 || (!typeRecu && contenu)) throw new Error('Sonde indisponible');
          return true;
        }
        if (avecEntetes) return { donnees: JSON.parse(contenu), headers: reponse.headers };
        return texte ? { contenu, headers: reponse.headers } : JSON.parse(contenu);
      } finally {
        controle.abort();
      }
    },
  };
}

export async function ouvrirService(adresse, { valeur, fichier }, appeler, options = {}) {
  // Le client partagé traite toutes les lectures JSON authentifiées.
  if (!appeler) {
    const ouvrir = creerClient(adresse, fichier, valeur, { ...options, appeler: creerTransportPrive(adresse) });
    if (!ouvrir) throw new Error('Secret de service indisponible');
    return ouvrir();
  }
  const client = clientBrut(adresse, appeler);
  const secret = await lireSecret(valeur, fichier);
  return {
    secret,
    json(chemin, options, signal) { return client.lire(chemin, { headers: options.headers, signal }); },
  };
}
