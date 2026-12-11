import { connect } from 'node:net';
const VARIABLES = Object.freeze({
  freebox: 'FREEBOX_URL',
  netgear: 'NETGEAR_URL',
  hp: 'HP_DESKJET_URL',
});

export function adresseSondeAppareil(valeur) {
  try {
    const url = new URL(valeur);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch { /* Une adresse non configurée donne un état inconnu. */ }
  return null;
}

// Sonde par connexion TCP (comme un « ping » : l'appareil répond ou non, sans interpréter sa page web ni son certificat).
function joindreTcp(url, delaiMs) {
  return new Promise((resoudre) => {
    const prise = connect({ host: url.hostname, port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80), timeout: delaiMs });
    const fin = (ok) => { prise.destroy(); resoudre(ok); };
    prise.once('connect', () => fin(true)); prise.once('timeout', () => fin(false)); prise.once('error', () => fin(false));
  });
}

export function creerSondesAppareils(env, appeler = null, delaiMs = 3000) {
  return new Map(Object.entries(VARIABLES).map(([id, variable]) => {
    const adresse = adresseSondeAppareil(env[variable]);
    return [id, async () => {
      if (!adresse) return { etat: 'inconnu', ms: null };
      const debut = performance.now();
      if (!appeler) return (await joindreTcp(adresse, delaiMs)) ? { etat: 'ok', ms: Math.round(performance.now() - debut) } : { etat: 'hors-ligne', ms: null };
      try {
        const reponse = await appeler(adresse, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(delaiMs) });
        await reponse.body?.cancel();
        // Une interface protégée répond aussi à la sonde. Une redirection reste hors ligne.
        if (reponse.ok || reponse.status === 401 || reponse.status === 403) {
          return { etat: 'ok', ms: Math.round(performance.now() - debut) };
        }
      } catch { /* La réponse ne révèle ni l'adresse ni la cause réseau. */ }
      return { etat: 'hors-ligne', ms: null };
    }];
  }));
}
