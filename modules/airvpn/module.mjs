import { repondreJson } from '../../server/socle.js';
import { creerSourcesAirvpn } from './sources.mjs';

const ETAT = '/admin/api/prive/airvpn/etat';
const ESPACE_CLIENT = '/admin/api/prive/airvpn/client';
const ENTETES = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

// Adresse et clé Gluetun lues par le coffre limité aux clés de l’app ; sans coffre, la source garde ses valeurs par défaut.
export function creerModule({ transport, env, coffre, lireAdresseGluetun = coffre && (() => coffre.lire('GLUETUN_URL')),
  lireCleGluetun = coffre && (() => coffre.lire('GLUETUN_API_KEY')), accesAirvpn, journal } = {}) {
  const lire = creerSourcesAirvpn({ transport, env, lireAdresseGluetun, lireCleGluetun, ...accesAirvpn, journal });
  const arreterCollecte = lire.demarrer();
  return {
    arreter: arreterCollecte,
    accepte: chemin => chemin === ETAT || chemin === ESPACE_CLIENT,
    async servir(req, res, url) {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { ...ENTETES, Allow: 'GET, HEAD' });
        return res.end();
      }
      if (url.pathname === ESPACE_CLIENT) {
        res.writeHead(302, { ...ENTETES, Location: 'https://airvpn.org/client/' });
        return res.end();
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, { ...ENTETES, 'Content-Type': 'application/json; charset=utf-8' });
        return res.end();
      }
      return repondreJson(res, 200, await lire({ adresses: url.searchParams.get('adresses') === '1' }), ENTETES);
    },
  };
}
