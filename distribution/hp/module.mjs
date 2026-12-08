import { cheminsDonnees } from '../../server/chemins-donnees.js';
import { lireHistoriqueEncre } from '../../server/prive/sources/ipp.js';

// Le navigateur ouvre une route authentifiée fixe. La cible provient seulement de la configuration.
const DASHBOARD = '/admin/api/prive/hp/dashboard';
const HISTORIQUE = '/admin/api/prive/hp/historique';

export function creerModule({ env = {}, dossierDonnees } = {}) {
  return {
    accepte: chemin => chemin === DASHBOARD || chemin === HISTORIQUE,
    async servir(req, res) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.setHeader('Allow', 'GET, HEAD');
        res.writeHead(405); return res.end();
      }
      if (new URL(req.url, 'http://local').pathname === HISTORIQUE) {
        const historique = lireHistoriqueEncre(dossierDonnees && cheminsDonnees(dossierDonnees).imprimanteEncre);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ historique }));
      }
      try {
        const cible = new URL(env.HP_DESKJET_URL || env.IMPRIMANTE_URL);
        if (!['http:', 'https:'].includes(cible.protocol) || cible.username || cible.password ||
            cible.search || cible.hash) throw new Error('Adresse invalide');
        if (cible.port === '631') cible.port = '';
        cible.pathname = '/';
        res.writeHead(302, { Location: cible.href }); return res.end();
      } catch { res.writeHead(503); return res.end(); }
    },
  };
}
