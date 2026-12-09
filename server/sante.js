// Contrôle de santé du conteneur (HEALTHCHECK) : le portail répond, et le proxy Docker interne aussi quand il est prévu.
// Lancé en root par Docker, le contrôle prend d’abord le compte du portail : il ne garde aucun droit de plus que lui.
import { get } from 'node:http';
import { connect } from 'node:net';
import { SOCKET_FILTREE, identitePortail, prendreIdentite } from './identite.js';
import { exigerDossierSocket, planifierDocker } from './superviseur.js';

const echec = () => process.exit(1);
const uid = process.getuid();
// Même plan que le superviseur : sans dossier de socket (#866), le relais n’est pas attendu.
const plan = exigerDossierSocket(planifierDocker({ uid }));
if (uid === 0) { try { prendreIdentite(identitePortail(Boolean(plan.proxy))); } catch { echec(); } }
const proxyRepond = () => new Promise((resolve) => {
  if (!plan.proxy) return resolve(true);
  const socket = connect(SOCKET_FILTREE);
  socket.setTimeout(2000, () => { socket.destroy(); resolve(false); });
  socket.once('connect', () => { socket.destroy(); resolve(true); }).once('error', () => resolve(false));
});
const host = (process.env.HOTES_ADMIN || '').split(',').map((h) => h.trim()).find(Boolean);
get({ hostname: '127.0.0.1', port: process.env.PORT_ADMIN || 8081, path: '/health', headers: host ? { host } : {},
  signal: AbortSignal.timeout(4000) }, async (r) => {
  r.resume();
  process.exit(r.statusCode === 200 && await proxyRepond() ? 0 : 1);
}).on('error', echec);
