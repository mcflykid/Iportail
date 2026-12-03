import { readFileSync } from 'node:fs';
import { rendreInventaire } from './portail/inventaire.mjs';

const manifeste = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
const route = `/admin/api/prive/${manifeste.id}/inventaire`;

export function creerModule() {
  const inventaire = JSON.parse(readFileSync(new URL('./inventaire.json', import.meta.url), 'utf8'));
  const page = rendreInventaire(manifeste, inventaire);

  return {
    accepte: chemin => chemin === route,
    servir(req, res) {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
      });
      return res.end(req.method === 'HEAD' ? undefined : page);
    },
  };
}
