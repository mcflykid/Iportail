import { lireSecret } from './secret.js';
import { reunirSignaux, signalCollecte } from '../sources/annulation.js';

const TYPES_JSON = ['application/json'];
const TYPES_IMAGE = ['image/jpeg', 'image/png', 'image/webp'];

// Le transport est fourni par l’appelant et conserve ses contrôles d’origine et d’annulation.
export async function lireJsonTransport(appeler, url, options, signal, types = TYPES_JSON) {
  const { octets } = await recevoir(appeler, url, options, signal, types, 1024 * 1024);
  return JSON.parse(octets.toString('utf8'));
}

// typesJson : par défaut « application/json » seulement. Gluetun répond du JSON avec l'en-tête « text/plain » : on l'autorise pour lui seul.
export function creerClient(adresse, fichierSecret, valeurSecret, { typesJson = TYPES_JSON, appeler = fetch } = {}) {
  async function ouvrir() {
    const base = new URL(adresse);
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
      throw new Error('Adresse de service invalide');
    }
    const secret = await lireSecret(valeurSecret, fichierSecret);

    const racine = base.href.replace(/\/$/, '');
    return {
      secret,
      json: (chemin, options, signal) => lireJsonTransport(appeler, racine + chemin, options, signal, typesJson),
      async image(chemin, options) {
        return recevoir(appeler, racine + chemin, options, AbortSignal.timeout(4000), TYPES_IMAGE, 768 * 1024);
      },
    };
  }

  return adresse && (fichierSecret || valeurSecret?.trim()) ? ouvrir : null;
}

async function recevoir(appeler, url, options, signal, types, limite) {
  const controle = new AbortController();
  try {
    const reponse = await appeler(url, {
      ...options,
      headers: { accept: types.join(', '), ...options.headers },
      redirect: 'error',
      // Le signal de la collecte en cours interrompt aussi la requête à l'arrêt du serveur.
      signal: reunirSignaux([signal, controle.signal, signalCollecte()]),
    });
    const type = reponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (!reponse.ok || !types.includes(type) || Number(reponse.headers.get('content-length')) > limite) {
      throw Object.assign(new Error('Réponse du service refusée'), { statutHttp: reponse.status });
    }

    const morceaux = [];
    let taille = 0;
    for await (const morceau of reponse.body ?? []) {
      taille += morceau.byteLength;
      if (taille > limite) throw new Error('Réponse du service trop volumineuse');
      morceaux.push(morceau);
    }
    return { octets: Buffer.concat(morceaux, taille), type };
  } finally {
    // Coupe aussi le téléchargement si les en-têtes ou la taille sont refusés.
    controle.abort();
  }
}
