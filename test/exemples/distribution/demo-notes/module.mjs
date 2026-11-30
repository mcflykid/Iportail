// Module fictif de test : prouve qu’une route privée n’existe qu’une fois le module chargé.
export function creerModule() {
  return {
    accepte: (chemin) => chemin === '/admin/api/prive/demo-notes/ping',
    async servir(req, res) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    },
  };
}
