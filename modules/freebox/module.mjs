const ROUTE_INTERFACE = '/admin/api/prive/freebox/interface';
const ADRESSE_LOCALE = 'http://mafreebox.freebox.fr/';

function cibleFreebox(adresse) {
  const valeur = adresse || ADRESSE_LOCALE;
  if (typeof valeur !== 'string' || valeur.length > 2048 || /[\u0000-\u001f\u007f?#]/.test(valeur)) return null;
  let cible;
  try { cible = new URL(valeur); } catch { return null; }
  if (!['http:', 'https:'].includes(cible.protocol) || cible.username || cible.password || /^169\.254\./.test(cible.hostname)) return null;
  return cible.href;
}

// L’adresse vient du coffre limité aux clés de l’app (outil du socle) ; les tests peuvent la fournir directement.
export function creerModule({ coffre, lireAdresseFreebox = () => coffre?.lire('FREEBOX_URL') } = {}) {
  return {
    accepte: chemin => chemin === ROUTE_INTERFACE,
    servir(req, res) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end();
      }
      const destination = cibleFreebox(lireAdresseFreebox());
      if (destination) res.writeHead(302, { Location: destination });
      else res.writeHead(503);
      return res.end();
    },
  };
}
