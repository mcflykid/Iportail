import { reunirSignaux, signalCollecte } from '../../sources/annulation.js';
// Transport des intégrations privées. Les URL et les chemins viennent des lecteurs, jamais d'un visiteur.
import { LIMITE_JSON } from './http.js';

export function adresseNative(adresse) {
  let url;
  try { url = new URL(adresse); } catch { throw new Error('Adresse de service invalide'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
      || /^169\.254\./.test(url.hostname)) throw new Error('Adresse de service invalide');
  return url;
}

export async function lireOctetsNatifs(url, options = {}, { appeler = fetch, types, limite = LIMITE_JSON, statuts = [], statutsAvecCorps = [], delai = 4000 } = {}) {
  const controle = new AbortController();
  try {
    const reponse = await appeler(url, {
      ...options, signal: reunirSignaux([controle.signal, AbortSignal.timeout(delai), options.signal, signalCollecte()]),
      redirect: options.redirect === 'error' ? 'error' : 'manual',
    });
    if (statuts.includes(reponse.status)) return { statut: reponse.status, headers: reponse.headers };
    const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const tailleRecue = reponse.headers.get('content-length') ?? '';
    function erreurReponse(message) {
      const attente = reponse.headers.get('retry-after');
      const reessaiMs = !attente ? undefined : /^\d+$/.test(attente) ? Number(attente) * 1000 : Math.max(0, Date.parse(attente) - Date.now());
      return Object.assign(new Error(message), { statutHttp: reponse.status, reessaiMs, typeRecu: type ?? '', tailleRecue });
    }
    if ((!reponse.ok && !statutsAvecCorps.includes(reponse.status)) || reponse.redirected || !types.includes(type)) {
      throw erreurReponse('Service indisponible');
    }
    if (Number(tailleRecue) > limite) throw erreurReponse('Réponse trop volumineuse');
    const morceaux = [];
    let taille = 0;
    for await (const morceau of reponse.body ?? []) {
      taille += morceau.byteLength;
      if (taille > limite) throw erreurReponse('Réponse trop volumineuse');
      morceaux.push(morceau);
    }
    return { octets: Buffer.concat(morceaux, taille), statut: reponse.status, headers: reponse.headers };
  } finally { controle.abort(); }
}

export async function lireJsonNatif(url, options, config) {
  const reponse = await lireOctetsNatifs(url, options, { types: ['application/json'], ...config });
  try { return reponse.octets ? JSON.parse(reponse.octets.toString('utf8')) : null; }
  catch { throw new Error('Réponse du service invalide'); }
}
