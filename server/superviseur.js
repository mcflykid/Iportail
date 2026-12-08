// Point d’entrée du conteneur. Lancé en root avec les seules capacités SETUID et SETGID (compose.yaml de la version),
// le superviseur démarre deux enfants sous des comptes distincts :
// - le proxy Docker (compte 1001), seul à pouvoir ouvrir la socket du moteur, montée dans /iportail-moteur ;
// - le portail (compte 1000), qui ne parle au proxy que par la socket filtrée.
// Il n’ouvre aucun port et ne lit aucune donnée externe. Lancé sous un autre compte (ancienne configuration
// en 1000:1000), il démarre le portail directement, sans lecture de Docker interne.
import { spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { creerJournalDemarrage } from './journal-technique.js';
import { COMPTE_PORTAIL, GROUPE_LECTURE, SOCKET_FILTREE, SOCKET_MOTEUR, identiteProxy } from './identite.js';
import paquet from '../package.json' with { type: 'json' };

const LANCEUR = fileURLToPath(new URL('./lancer-sous.js', import.meta.url));
const INDEX = fileURLToPath(new URL('./index.js', import.meta.url));
const ARRET_MAX_MS = 10_000;
// Un proxy resté en service plus longtemps que ce délai repart avec la première attente.
const SERVICE_STABLE_MS = 60_000;
export const delaiRelance = (essais) => Math.min(60_000, 1000 * 2 ** essais);

// Montages du processus : sous un compte sans droit sur /iportail-moteur, seule cette table révèle la socket montée.
const socketMontee = (lireMontages) => {
  try { return lireMontages().split('\n').some((ligne) => ligne.split(' ')[4] === SOCKET_MOTEUR); } catch { return false; }
};

// Décide si le proxy interne démarre. motif : 'active', 'externe' (DOCKER_SOCKET fourni par la configuration),
// 'absente', 'sans_root', 'invalide' ou 'groupe_refuse'. Le groupe lu sur la socket n’est donné qu’au proxy.
export function planifierDocker({ env = process.env, uid = process.getuid(), lire = statSync,
  lireMontages = () => readFileSync('/proc/self/mountinfo', 'utf8') } = {}) {
  if (env.DOCKER_SOCKET) return { motif: 'externe', proxy: null };
  if (uid !== 0) return { motif: socketMontee(lireMontages) ? 'sans_root' : 'absente', proxy: null };
  let infos;
  try { infos = lire(SOCKET_MOTEUR); } catch (e) { return { motif: e?.code === 'ENOENT' ? 'absente' : 'invalide', proxy: null }; }
  if (!infos.isSocket()) return { motif: 'invalide', proxy: null };
  // Une socket dont le propriétaire ou le groupe est celui du portail lui serait accessible : refus explicite.
  if (infos.uid === COMPTE_PORTAIL || [COMPTE_PORTAIL, GROUPE_LECTURE].includes(infos.gid)) return { motif: 'groupe_refuse', proxy: null };
  // Groupe 0 accepté (socket root:root 0660, notamment sur Synology) : il ne va qu’au proxy, sans aucune capacité.
  return { motif: 'active', proxy: identiteProxy(infos.gid), groupeSocket: infos.gid };
}

export const EVENEMENT_PLAN = { active: 'docker_lecture_active', sans_root: 'docker_lecture_sans_root',
  invalide: 'docker_socket_invalide', groupe_refuse: 'docker_socket_groupe_refuse' };

// Environnement du proxy : réglages du journal et chemin de sa socket, sans aucun secret du portail.
const VARIABLES_PROXY = ['PATH', 'NODE_ENV', 'TZ', 'IPORTAIL_LOG_FORMAT', 'IPORTAIL_LOG_COULEUR', 'IPORTAIL_LOG_DETAIL', 'NO_COLOR'];
const environnementProxy = (env) => ({ ...Object.fromEntries(VARIABLES_PROXY.filter((n) => env[n] !== undefined).map((n) => [n, env[n]])),
  ROLE: 'prive', DOCKER_MOTEUR_SOCKET: SOCKET_MOTEUR, DOCKER_PROXY_SOCKET: SOCKET_FILTREE });

export function superviser({ plan, env = process.env, journal, lancer = spawn, sortir = (code) => process.exit(code),
  signaux = process, minuteur = setTimeout, annuler = clearTimeout, maintenant = Date.now, executable = process.execPath }) {
  const enfants = new Set();
  let arret = false, relance = null, essais = 0;
  const demarrer = (role, envEnfant, args = []) => {
    const enfant = lancer(executable, [LANCEUR, role, ...args], { stdio: 'inherit', env: envEnfant });
    enfants.add(enfant);
    enfant.once('exit', () => enfants.delete(enfant));
    return enfant;
  };
  function lancerProxy() {
    relance = null;
    const debut = maintenant();
    const proxy = demarrer('proxy', environnementProxy(env), [String(plan.groupeSocket)]);
    proxy.once('exit', () => {
      if (arret) return;
      if (maintenant() - debut > SERVICE_STABLE_MS) essais = 0;
      journal?.evenement('docker_proxy_relance');
      relance = minuteur(lancerProxy, delaiRelance(essais++));
    });
  }
  function arreter(code) {
    if (arret) return;
    arret = true;
    if (relance) annuler(relance);
    for (const enfant of enfants) enfant.kill('SIGTERM');
    const limite = minuteur(() => { for (const enfant of enfants) enfant.kill('SIGKILL'); sortir(code); }, ARRET_MAX_MS);
    const fin = () => { if (!enfants.size) { annuler(limite); sortir(code); } };
    for (const enfant of enfants) enfant.once('exit', () => queueMicrotask(fin));
    fin();
  }
  if (plan.proxy) lancerProxy();
  // HOME du compte node de l’image (1000), comme lorsque le conteneur démarrait directement sous ce compte.
  const envPortail = { ...env, HOME: '/home/node', ...(plan.proxy && { DOCKER_SOCKET: SOCKET_FILTREE }) };
  const portail = demarrer('portail', envPortail);
  // Portail arrêté : tout s’arrête avec un code d’échec, et Docker relance le conteneur.
  portail.once('exit', (code) => { if (!arret) arreter(code || 1); });
  for (const signal of ['SIGTERM', 'SIGINT']) signaux.on(signal, () => arreter(0));
  return { arreter, enfants };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const journal = creerJournalDemarrage(process.env, undefined, { version: paquet.version });
  const uid = process.getuid();
  const plan = planifierDocker({ uid });
  if (EVENEMENT_PLAN[plan.motif]) journal.evenement(EVENEMENT_PLAN[plan.motif]);
  if (uid === 0) superviser({ plan, journal });
  else {
    // Ancienne configuration sans root : le portail tourne dans ce processus, comme avant.
    process.argv[1] = INDEX;
    await import('./index.js');
  }
}
