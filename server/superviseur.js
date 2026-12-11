// Point d’entrée du conteneur. Lancé en root avec les seules capacités SETUID et SETGID (compose.yaml de la version),
// le superviseur démarre deux enfants sous des comptes distincts :
// - le proxy Docker (compte 1001), seul à pouvoir ouvrir la socket du moteur, montée dans /iportail-moteur,
//   ou qui relaie vers un proxy de socket amont (IPORTAIL_DOCKER_AMONT), sans socket ni groupe de socket ;
// - le portail (compte 1000), qui ne parle au proxy que par la socket filtrée.
// Avec l’option SMART (IPORTAIL_SMART=1, #753), il lance aussi smartctl et transmet sa sortie brute au portail par le canal
// IPC, sans l’interpréter. Il n’ouvre aucun port et ne lit aucune autre donnée externe. Lancé sous un autre compte (ancienne configuration
// en 1000:1000), il démarre le portail directement, sans lecture de Docker interne.
import { spawn } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerJournalDemarrage } from './journal-technique.js';
import { COMPTE_PORTAIL, COMPTE_PROXY, GROUPE_LECTURE, SOCKET_FILTREE, SOCKET_MOTEUR, identiteProxy } from './identite.js';
import { lireAmontDocker } from './docker-proxy.js';
import { demarrerCollecteSmart, planifierSmart } from './smart/collecteur.js';
import { ARRET_ENFANT } from './arret-enfant.js';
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

// Proxy de socket amont (IPORTAIL_DOCKER_AMONT) : le proxy interne le joint par le réseau, sans socket du moteur
// ni groupe de socket. Il garde sa liste de lectures : deux filtres indépendants.
function planifierAmont(valeur, uid, lire) {
  if (uid !== 0) return { motif: 'amont_sans_root', proxy: null };
  if (!lireAmontDocker(valeur)) return { motif: 'amont_invalide', proxy: null };
  let montee = true;
  try { lire(SOCKET_MOTEUR); } catch { montee = false; }
  return { motif: montee ? 'amont_avec_socket' : 'amont', proxy: identiteProxy(null), amont: valeur.trim() };
}

// Décide si le proxy interne démarre. motif : 'active', 'externe' (DOCKER_SOCKET fourni par la configuration),
// 'absente', 'sans_root', 'invalide', 'groupe_refuse' ou, avec un proxy de socket amont, 'amont', 'amont_avec_socket',
// 'amont_invalide' et 'amont_sans_root'. Le groupe lu sur la socket n’est donné qu’au proxy.
export function planifierDocker({ env = process.env, uid = process.getuid(), lire = statSync,
  lireMontages = () => readFileSync('/proc/self/mountinfo', 'utf8') } = {}) {
  if (env.DOCKER_SOCKET) return { motif: 'externe', proxy: null };
  if (env.IPORTAIL_DOCKER_AMONT?.trim()) return planifierAmont(env.IPORTAIL_DOCKER_AMONT, uid, lire);
  if (uid !== 0) return { motif: socketMontee(lireMontages) ? 'sans_root' : 'absente', proxy: null };
  let infos;
  try { infos = lire(SOCKET_MOTEUR); } catch (e) { return { motif: e?.code === 'ENOENT' ? 'absente' : 'invalide', proxy: null }; }
  if (!infos.isSocket()) return { motif: 'invalide', proxy: null };
  // Une socket dont le propriétaire ou le groupe est celui du portail lui serait accessible : refus explicite.
  if (infos.uid === COMPTE_PORTAIL || [COMPTE_PORTAIL, GROUPE_LECTURE].includes(infos.gid)) return { motif: 'groupe_refuse', proxy: null };
  // Groupe 0 accepté (socket root:root 0660, notamment sur Synology) : il ne va qu’au proxy, sans aucune capacité.
  return { motif: 'active', proxy: identiteProxy(infos.gid), groupeSocket: infos.gid };
}

// Dossier de la socket filtrée (#866) : le relais (compte 1001) doit pouvoir y créer sa socket. Le compose de la version
// y monte un tmpfs ; un ancien compose, avec l’image en lecture seule, ne laisse que le dossier de l’image, non inscriptible.
// Sans lui, la lecture de Docker est désactivée avec un message qui donne la ligne tmpfs, au lieu d’un relais relancé en boucle.
const DOSSIER_SOCKET = dirname(SOCKET_FILTREE);
const montages = (lireMontages) => {
  try { return lireMontages().split('\n').map((ligne) => ligne.split(' ')).filter((champs) => champs.length > 5); } catch { return null; }
};
export function exigerDossierSocket(plan, { lire = statSync, lireMontages = () => readFileSync('/proc/self/mountinfo', 'utf8') } = {}) {
  if (!plan.proxy) return plan;
  const refus = { motif: 'dossier_socket_absent', proxy: null };
  let infos;
  try { infos = lire(DOSSIER_SOCKET); } catch { return refus; }
  if (!infos.isDirectory() || infos.uid !== COMPTE_PROXY || !(infos.mode & 0o200)) return refus;
  const liste = montages(lireMontages);
  // Table des montages illisible : le dossier semble correct, on laisse le relais essayer.
  if (!liste || liste.some((champs) => champs[4] === DOSSIER_SOCKET)) return plan;
  const racine = liste.findLast((champs) => champs[4] === '/');
  return racine?.[5].split(',').includes('ro') ? refus : plan;
}

// Avec un amont valide, le proxy interne journalise lui-même le résultat de sa sonde (docker_amont_*).
export const EVENEMENT_PLAN = { active: 'docker_lecture_active', sans_root: 'docker_lecture_sans_root',
  invalide: 'docker_socket_invalide', groupe_refuse: 'docker_socket_groupe_refuse', amont_avec_socket: 'docker_amont_socket_montee',
  amont_invalide: 'docker_amont_invalide', amont_sans_root: 'docker_amont_sans_root',
  dossier_socket_absent: 'docker_dossier_socket_absent' };

// Environnement du proxy : réglages du journal, chemin de sa socket et source lue (socket du moteur ou amont),
// sans aucun secret du portail. La révision (publique) de l’image lui fait annoncer la même construction que le portail (#868).
const VARIABLES_PROXY = ['PATH', 'NODE_ENV', 'TZ', 'IPORTAIL_LOG_FORMAT', 'IPORTAIL_LOG_COULEUR', 'IPORTAIL_LOG_DETAIL', 'NO_COLOR', 'IPORTAIL_REVISION'];
const environnementProxy = (env, plan) => ({ ...Object.fromEntries(VARIABLES_PROXY.filter((n) => env[n] !== undefined).map((n) => [n, env[n]])),
  ROLE: 'prive', DOCKER_PROXY_SOCKET: SOCKET_FILTREE, ...(plan.amont ? { DOCKER_AMONT: plan.amont } : { DOCKER_MOTEUR_SOCKET: SOCKET_MOTEUR }) });

export function superviser({ plan, smart = { actif: false }, demarrerSmart = demarrerCollecteSmart, env = process.env, journal, lancer = spawn, sortir = (code) => process.exit(code),
  signaux = process, minuteur = setTimeout, annuler = clearTimeout, maintenant = Date.now, executable = process.execPath }) {
  const enfants = new Set();
  let arret = false, limite = null, relance = null, essais = 0, collecte = null;
  const erreurEnfant = (erreur) => {
    const code = typeof erreur?.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(erreur.code) ? erreur.code : 'INCONNU';
    journal?.message?.('[superviseur] ⚠ ' + code);
  };
  const demarrer = (role, envEnfant, termine, args = []) => {
    const enfant = lancer(executable, [LANCEUR, role, ...args], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: envEnfant });
    enfants.add(enfant);
    enfant.on('error', erreurEnfant);
    const finEnfant = (code) => {
      if (!enfants.delete(enfant)) return;
      termine(code);
      finArret();
    };
    enfant.once('exit', finEnfant);
    // Un lancement raté émet « close » après « error », sans émettre « exit ».
    enfant.once('close', () => finEnfant(1));
    return enfant;
  };
  function lancerProxy() {
    relance = null;
    const debut = maintenant();
    demarrer('proxy', environnementProxy(env, plan), () => {
      if (arret) return;
      if (maintenant() - debut > SERVICE_STABLE_MS) essais = 0;
      journal?.evenement('docker_proxy_relance');
      relance = minuteur(lancerProxy, delaiRelance(essais++));
    }, [plan.amont ? 'amont' : String(plan.groupeSocket)]);
  }
  function finArret() {
    if (limite === null || enfants.size) return;
    annuler(limite.minuteur);
    const { code } = limite;
    limite = null;
    sortir(code);
  }
  function arreter(code) {
    if (arret) return;
    arret = true;
    if (relance) annuler(relance);
    collecte?.arreter();
    limite = { code, minuteur: minuteur(() => {
      limite = null;
      journal?.message?.('[superviseur] ⚠ ARRET_ENFANT_DELAI');
      sortir(code);
    }, ARRET_MAX_MS) };
    // Sans CAP_KILL, Linux refuse les signaux entre ces UID. Le canal hérité évite de viser un PID ou un groupe.
    for (const enfant of enfants) {
      if (!enfant.connected) continue;
      try { enfant.send(ARRET_ENFANT, (erreur) => { if (erreur) erreurEnfant(erreur); }); }
      catch (erreur) { erreurEnfant(erreur); }
    }
    finArret();
  }
  if (plan.proxy) lancerProxy();
  // HOME du compte node de l’image (1000), comme lorsque le conteneur démarrait directement sous ce compte.
  // Le canal SMART n’est annoncé au portail que s’il existe vraiment.
  const { IPORTAIL_SMART_CANAL: _canal, ...envBase } = env;
  const envPortail = { ...envBase, HOME: '/home/node', ...(plan.proxy && { DOCKER_SOCKET: SOCKET_FILTREE }),
    ...(smart.actif && { IPORTAIL_SMART_CANAL: '1' }) };
  // Portail arrêté : tout s’arrête avec un code d’échec, et Docker relance le conteneur.
  const portail = demarrer('portail', envPortail, (code) => { if (!arret) arreter(code || 1); });
  // Sens unique : le superviseur n’écoute aucun message du portail.
  if (smart.actif) collecte = demarrerSmart({ envoyer: (message) => { if (portail.connected) portail.send(message, () => {}); } });
  for (const signal of ['SIGTERM', 'SIGINT']) signaux.on(signal, () => arreter(0));
  return { arreter, enfants };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const journal = creerJournalDemarrage(process.env, undefined, { version: paquet.version });
  const uid = process.getuid();
  const plan = exigerDossierSocket(planifierDocker({ uid }));
  if (EVENEMENT_PLAN[plan.motif]) journal.evenement(EVENEMENT_PLAN[plan.motif]);
  const smart = planifierSmart({ uid });
  if (smart.motif !== 'desactive') journal.evenement('smart_' + smart.motif);
  if (uid === 0) superviser({ plan, smart, journal });
  else {
    // Ancienne configuration sans root : le portail tourne dans ce processus, comme avant.
    process.argv[1] = INDEX;
    await import('./index.js');
  }
}
