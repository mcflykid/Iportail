
// Le navigateur ouvre une route authentifiée fixe. La cible provient seulement de la configuration.
export function creerModule({ env = {} } = {}) {
  return {
    accepte: chemin => chemin === '/admin/api/prive/hp/dashboard',
    async servir(req, res) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.setHeader('Allow', 'GET, HEAD');
        res.writeHead(405); return res.end();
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
