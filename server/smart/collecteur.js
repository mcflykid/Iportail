// Relevé SMART des disques (#753), exécuté par le superviseur : seul processus du conteneur qui reste root, il reçoit
// l'accès aux disques que l'option facultative deploiement/options/compose.smart.yaml lui accorde (capacité SYS_RAWIO,
// disques partagés en lecture seule). Ce module ne fait que lancer smartctl et transmettre sa sortie brute, bornée : il ne
// l'interprète pas. L'analyse, qui traite cette sortie en donnée non fiable, a lieu dans le portail sans privilège
// (server/smart/analyse.js).
import { spawn } from 'node:child_process';
import { accessSync, constants, lstatSync, readdirSync } from 'node:fs';
import { NOM_DISQUE } from './analyse.js';

export const SMARTCTL = '/usr/sbin/smartctl';
// Environnement minimal : aucune variable du portail (secrets compris) n'est transmise.
export const ENV_SMARTCTL = Object.freeze({ PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' });
export const LIMITES_SMART = Object.freeze({
  disques: 16, octets: 1 << 20, delaiMs: 20_000,
  // Les valeurs SMART évoluent lentement : un relevé toutes les 30 min, le premier peu après le démarrage du portail.
  premierMs: 20_000, intervalleMs: 30 * 60_000,
});

// --all : identité, statut global, attributs, journaux d'erreurs et d'auto-tests. Uniquement des lectures.
// --nocheck=standby : un disque en veille n'est pas réveillé (smartctl rend alors la main sans le lire).
export function argumentsSmartctl(nom) {
  if (typeof nom !== 'string' || !NOM_DISQUE.test(nom)) throw new TypeError('Nom de disque refusé');
  return ['--json=c', '--all', '--nocheck=standby', '/dev/' + nom];
}

// Activée seulement par l'option explicite IPORTAIL_SMART=1, sous root (superviseur) et avec smartctl dans l'image.
export function planifierSmart({ env = process.env, uid = process.getuid?.(), existe = (f) => { try { accessSync(f, constants.X_OK); return true; } catch { return false; } } } = {}) {
  if (env.IPORTAIL_SMART !== '1') return { actif: false, motif: 'desactive' };
  if (uid !== 0) return { actif: false, motif: 'sans_root' };
  if (!existe(SMARTCTL)) return { actif: false, motif: 'sans_smartctl' };
  return { actif: true, motif: 'active' };
}

// Disques partagés avec le conteneur (devices: de Compose) : noms reconnus, vrais périphériques, jamais un lien.
export function listerDisques({ dossier = '/dev', lireDossier = readdirSync, lstat = lstatSync } = {}) {
  let noms;
  try { noms = lireDossier(dossier); } catch { return []; }
  const retenus = noms.filter((nom) => typeof nom === 'string' && NOM_DISQUE.test(nom)).filter((nom) => {
    try {
      const infos = lstat(dossier + '/' + nom);
      if (infos.isSymbolicLink()) return false;
      // Disque SATA, SAS ou USB : périphérique bloc. NVMe : contrôleur (caractère) ou espace de noms (bloc).
      return nom.startsWith('sd') ? infos.isBlockDevice() : infos.isBlockDevice() || infos.isCharacterDevice();
    } catch { return false; }
  }).sort();
  // Un espace de noms NVMe dont le contrôleur est aussi partagé décrit le même disque : le contrôleur suffit.
  return retenus.filter((nom) => !/^nvme\d+n\d+$/.test(nom) || !retenus.includes(nom.replace(/n\d+$/, ''))).slice(0, LIMITES_SMART.disques);
}

export function lireDisque(nom, { lancer = spawn, delaiMs = LIMITES_SMART.delaiMs, octets = LIMITES_SMART.octets } = {}) {
  const args = argumentsSmartctl(nom);
  return new Promise((resoudre) => {
    let fini = false, motif = null, taille = 0, minuterie = null;
    const morceaux = [];
    const finir = (resultat) => { if (fini) return; fini = true; clearTimeout(minuterie); resoudre(resultat); };
    let enfant;
    try {
      enfant = lancer(SMARTCTL, args, { shell: false, env: ENV_SMARTCTL, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch { return finir({ nom, code: null, sortie: null, motif: 'lancement' }); }
    const couper = (raison) => { if (motif) return; motif = raison; try { enfant.kill('SIGKILL'); } catch { /* déjà terminé */ } };
    minuterie = setTimeout(() => couper('delai'), delaiMs);
    enfant.stdout?.on('data', (morceau) => {
      if (motif) return;
      taille += morceau.length;
      if (taille > octets) return couper('taille');
      morceaux.push(Buffer.from(morceau));
    });
    enfant.once('error', () => finir({ nom, code: null, sortie: null, motif: 'lancement' }));
    enfant.once('close', (code) => finir(motif ? { nom, code: null, sortie: null, motif }
      : { nom, code: Number.isInteger(code) ? code : null, sortie: Buffer.concat(morceaux).toString('utf8') }));
  });
}

// Un disque à la fois : smartctl interroge le matériel, inutile de solliciter plusieurs disques ensemble.
export async function collecterSmart(noms, { lire = lireDisque } = {}) {
  const resultats = [];
  for (const nom of noms.slice(0, LIMITES_SMART.disques)) resultats.push(await lire(nom));
  return resultats;
}

export function demarrerCollecteSmart({ envoyer, lister = listerDisques, lire = lireDisque, minuteur = setTimeout, annuler = clearTimeout,
  maintenant = Date.now } = {}) {
  let suivant = null, enCours = false, arrete = false;
  const planifier = (ms) => { if (!arrete) { suivant = minuteur(releve, ms); suivant?.unref?.(); } };
  async function releve() {
    if (enCours || arrete) return;
    enCours = true;
    try {
      const disques = await collecterSmart(lister(), { lire });
      if (!arrete) envoyer({ type: 'smart', releve: maintenant(), disques });
    } catch { /* relevé suivant */ } finally {
      enCours = false;
      planifier(LIMITES_SMART.intervalleMs);
    }
  }
  planifier(LIMITES_SMART.premierMs);
  return { arreter() { arrete = true; annuler(suivant); } };
}
