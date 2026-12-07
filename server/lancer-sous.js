// Lanceur d’un enfant du superviseur : prend le compte du rôle, vérifie l’abandon de root, puis charge son code.
// Usage interne : node server/lancer-sous.js portail | proxy <groupe de la socket du moteur>
import { fileURLToPath } from 'node:url';
import { creerJournalDemarrage } from './journal-technique.js';
import { SOCKET_FILTREE, identitePortail, identiteProxy, prendreIdentite } from './identite.js';
import paquet from '../package.json' with { type: 'json' };

const [role, groupe] = process.argv.slice(2);
const CIBLES = { portail: './index.js', proxy: './docker-proxy.js' };
try {
  if (role === 'portail') prendreIdentite(identitePortail(process.env.DOCKER_SOCKET === SOCKET_FILTREE));
  else if (role === 'proxy' && /^\d{1,10}$/.test(groupe ?? '')) prendreIdentite(identiteProxy(Number(groupe)));
  else throw new Error('Rôle inconnu');
} catch {
  // Capacités SETUID/SETGID absentes ou compte refusé : rien ne tourne en root.
  creerJournalDemarrage(process.env, undefined, { version: paquet.version }).evenement('identite_refusee');
  process.exit(1);
}
// Le module cible ne démarre que s’il est le script principal : on le désigne comme tel avant de le charger.
process.argv.splice(1, 3, fileURLToPath(new URL(CIBLES[role], import.meta.url)));
await import(CIBLES[role]);
