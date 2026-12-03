import { cacheSource, clientConfigure } from '../../sources/commun.js';

// Seul l’état du tunnel intéresse la supervision. Gluetun peut servir son JSON en text/plain.
export function creerSondeVpn(env, journal) {
  const ouvrir = clientConfigure(env.GLUETUN_URL, env.GLUETUN_API_KEY_FILE, env.GLUETUN_API_KEY, {
    typesJson: ['application/json', 'text/plain'],
  });
  if (!ouvrir) return null;

  return cacheSource(async () => {
    const client = await ouvrir();
    const options = { headers: { 'X-API-Key': client.secret } };
    const donnees = await client.json('/v1/vpn/status', options, AbortSignal.timeout(4000));
    if (typeof donnees?.status !== 'string') throw new Error('État Gluetun invalide');
    const etat = donnees.status === 'running' ? 'securise' : donnees.status === 'stopped' ? 'coupe' : 'inconnu';
    return { etat };
    // Sonde de supervision : un état frais compte plus qu'un dernier état connu, donc collecte bloquante.
  }, () => journal('Source Gluetun indisponible'), { enFond: false });
}
