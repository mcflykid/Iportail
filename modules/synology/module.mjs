import { isIPv4, isIPv6 } from '../../server/socle.js';

const ROUTE_DSM = '/admin/api/prive/synology/dsm';

function hoteLocal(hote) {
  const nom = hote.replace(/^\[|\]$/g, '').toLowerCase();
  if (nom === 'localhost' || nom.endsWith('.local') || nom.endsWith('.lan') || nom.endsWith('.home') || nom.endsWith('.internal')) return true;
  if (isIPv4(nom)) {
    const [a, b] = nom.split('.').map(Number);
    return a === 10 || a === 127 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 || a === 169 && b === 254;
  }
  if (isIPv6(nom)) return nom === '::1' || nom.startsWith('fc') || nom.startsWith('fd') || /^fe[89ab]/.test(nom);
  // Un nom sans point est résolu par le domaine de recherche du réseau local.
  return !nom.includes('.') && /^[a-z0-9-]{1,63}$/.test(nom);
}

function validerCible(valeur) {
  if (typeof valeur !== 'string' || valeur.length > 2048 || /[\u0000-\u001f\u007f?#]/.test(valeur)) return null;
  let cible;
  try { cible = new URL(valeur); } catch { return null; }
  if (!['https:', 'http:'].includes(cible.protocol) || cible.username || cible.password || cible.search || cible.hash) return null;
  if (cible.protocol === 'http:' && !hoteLocal(cible.hostname)) return null;
  return cible.href;
}

function cibleDsm(env) {
  return validerCible(env.SYNOLOGY_DSM_URL) ?? validerCible(env.SYNOLOGY_URL);
}

export function creerModule({ env = {} } = {}) {
  const destination = cibleDsm(env);
  return {
    accepte: (chemin) => chemin === ROUTE_DSM,
    async servir(req, res) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        res.writeHead(405);
        return res.end();
      }
      if (!destination) {
        res.writeHead(503);
        return res.end();
      }
      res.writeHead(302, { Location: destination });
      return res.end();
    },
  };
}
