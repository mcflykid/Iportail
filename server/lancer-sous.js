// Lanceur d’un enfant du superviseur : prend le compte du rôle, vérifie l’abandon de root, puis charge son code.
// Usage interne : node server/lancer-sous.js portail | proxy <groupe de la socket du moteur | amont>
import { fileURLToPath } from 'node:url';
import { creerJournalDemarrage } from './journal-technique.js';
import { SOCKET_FILTREE, identitePortail, identiteProxy, prendreIdentite } from './identite.js';
import { relayerArret } from './arret-enfant.js';
import paquet from '../package.json' with { type: 'json' };

const [role, groupe] = process.argv.slice(2);
const CIBLES = { portail: './index.js', proxy: './docker-proxy.js' };
try {
  if (role === 'portail') prendreIdentite(identitePortail(process.env.DOCKER_SOCKET === SOCKET_FILTREE));
  // « amont » : proxy de socket joint par le réseau, aucune socket du moteur, donc aucun groupe de socket.
  else if (role === 'proxy' && groupe === 'amont') prendreIdentite(identiteProxy(null));
  else if (role === 'proxy' && /^\d{1,10}$/.test(groupe ?? '')) prendreIdentite(identiteProxy(Number(groupe)));
  else throw new Error('Rôle inconnu');
} catch {
  // Capacités SETUID/SETGID absentes ou compte refusé : rien ne tourne en root.
  creerJournalDemarrage(process.env, undefined, { version: paquet.version }).evenement('identite_refusee');
  process.exit(1);
}
relayerArret();
// Le module cible ne démarre que s’il est le script principal : on le désigne comme tel avant de le charger.
process.argv.splice(1, 3, fileURLToPath(new URL(CIBLES[role], import.meta.url)));
if (role === 'portail') await import('./index.js');
else await import('./docker-proxy.js');
