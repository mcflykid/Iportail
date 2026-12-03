import { signalCollecte } from '../../sources/annulation.js';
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
      ...options, signal: AbortSignal.any([controle.signal, AbortSignal.timeout(delai), options.signal, signalCollecte()].filter(Boolean)),
      redirect: options.redirect === 'error' ? 'error' : 'manual',
    });
    if (statuts.includes(reponse.status)) return { statut: reponse.status, headers: reponse.headers };
    const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if ((!reponse.ok && !statutsAvecCorps.includes(reponse.status)) || reponse.redirected || !types.includes(type) || Number(reponse.headers.get('content-length')) > limite) {
      const attente = reponse.headers.get('retry-after');
      const reessaiMs = !attente ? undefined : /^\d+$/.test(attente) ? Number(attente) * 1000 : Math.max(0, Date.parse(attente) - Date.now());
      throw Object.assign(new Error('Service indisponible'), { statutHttp: reponse.status, reessaiMs,
        typeRecu: type ?? '', tailleRecue: reponse.headers.get('content-length') ?? '' });
    }
    const morceaux = [];
    let taille = 0;
    for await (const morceau of reponse.body ?? []) {
      taille += morceau.byteLength;
      if (taille > limite) throw new Error('Réponse trop volumineuse');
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
