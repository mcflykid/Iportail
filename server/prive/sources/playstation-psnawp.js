import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../modules/playstation/lecteur.py', import.meta.url));
const liste = (v) => Array.isArray(v) ? v : [];
const entier = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
const texte = (v, max = 120) => typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null;
const ETATS_PRESENCE = { online: 'En ligne', offline: 'Hors ligne' };
const NOM_PLATEFORME = { PS4: 'PS4', PS5: 'PS5', MOBILE_APP: 'Appli mobile', PSPC: 'PC' };
const DISPONIBILITE = { ...ETATS_PRESENCE, available: 'Disponible', availableToPlay: 'Disponible', unavailable: 'Indisponible' };
const ACCES_PRESENCE = { accessible: 'Accessible', inaccessible: 'Inaccessible', refused: 'Refusé' };
const enumere = (catalogue, valeur) => typeof valeur === 'string' && Object.hasOwn(catalogue, valeur) ? catalogue[valeur] : null;
let worker = null;

function demarrerWorker(npsso, python) {
  const processus = spawn(python, [script], { env: { PATH: '/usr/bin:/bin', PSN_NPSSO: npsso },
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const courant = { processus, attente: [], tampon: '' };
  worker = courant;
  const arreter = () => processus.kill('SIGTERM');
  const rejeter = () => {
    process.removeListener('exit', arreter);
    if (worker === courant) worker = null;
    for (const demande of courant.attente.splice(0)) { clearTimeout(demande.minuterie); demande.reject(new Error('Lecture PlayStation indisponible')); }
  };
  processus.stdout.on('data', (bloc) => {
    courant.tampon += bloc;
    if (courant.tampon.length > 64 * 1024) return processus.kill('SIGKILL');
    while (courant.tampon.includes('\n')) {
      const fin = courant.tampon.indexOf('\n');
      const ligne = courant.tampon.slice(0, fin);
      courant.tampon = courant.tampon.slice(fin + 1);
      const demande = courant.attente.shift();
      if (!demande) { processus.kill('SIGKILL'); return; }
      clearTimeout(demande.minuterie);
      try {
        const valeur = JSON.parse(ligne);
        if (valeur?.erreur) demande.reject(new Error('Lecture PlayStation indisponible'));
        else demande.resolve(valeur);
      } catch { demande.reject(new Error('Lecture PlayStation indisponible')); }
    }
  });
  processus.stdin.on('error', () => { processus.kill('SIGKILL'); rejeter(); });
  processus.stdout.setEncoding('utf8');
  processus.once('error', rejeter);
  processus.once('close', rejeter);
  process.once('exit', arreter);
  return courant;
}

function executerPython(npsso, python = process.env.PSNAWP_PYTHON || '/opt/playstation/bin/python') {
  if (worker && worker.npsso !== npsso) { worker.processus.kill('SIGTERM'); worker = null; }
  const courant = worker ?? demarrerWorker(npsso, python);
  courant.npsso = npsso;
  return new Promise((resolve, reject) => {
    const demande = { resolve, reject, minuterie: setTimeout(() => {
      if (worker === courant) worker = null;
      courant.processus.kill('SIGKILL');
      reject(new Error('Lecture PlayStation indisponible'));
    }, 20_000) };
    courant.attente.push(demande);
    courant.processus.stdin.write('lire\n', (erreur) => {
      if (!erreur) return;
      const index = courant.attente.indexOf(demande);
      if (index >= 0) courant.attente.splice(index, 1);
      clearTimeout(demande.minuterie);
      reject(new Error('Lecture PlayStation indisponible'));
    });
  });
}

export function creerPlayStationPsnawp(env, executer = executerPython, inscrireAvatar = () => null) {
  if (!/^[A-Za-z0-9_-]{64}$/.test(env.PSN_NPSSO ?? '')) return null;
  return async function lire() {
    const brut = await executer(env.PSN_NPSSO);
    const resume = brut?.earned_trophies ?? {};
    const compteurs = [['Platine', resume.platinum], ['Or', resume.gold], ['Argent', resume.silver], ['Bronze', resume.bronze]]
      .map(([nom, valeur]) => [nom, entier(valeur)]);
    const total = compteurs.every(([, valeur]) => valeur !== null)
      ? compteurs.reduce((somme, [, valeur]) => somme + valeur, 0) : null;
    const avatars = liste(brut?.avatars);
    const urlAvatar = ['xl', 'l', 'm', 's'].map((taille) => avatars.find((a) => a?.size === taille)?.url)
      .find((url) => typeof url === 'string' && /^https:\/\//.test(url));
    const statutCompte = enumere(ETATS_PRESENCE, brut?.presence_account_status);
    const statutConsole = enumere(ETATS_PRESENCE, brut?.presence_platform_status);
    const plateforme = enumere(NOM_PLATEFORME, brut?.presence_platform);
    const accesPresence = enumere(ACCES_PRESENCE, brut?.presence_access) ?? 'Inconnue';
    const etatPublie = statutCompte ?? enumere(ETATS_PRESENCE, brut?.presence_availability);
    const consoleActive = accesPresence === 'Accessible' && (etatPublie === 'En ligne' || !etatPublie && statutConsole === 'En ligne');
    const titre = consoleActive ? texte(brut?.game_title) : null;
    const statut = accesPresence === 'Refusé' ? 'Présence inaccessible'
      : accesPresence === 'Inaccessible' ? 'Présence indisponible'
        : etatPublie === 'En ligne' && titre ? 'En jeu'
          : etatPublie ?? (statutConsole ? 'Console ' + statutConsole.toLowerCase() : 'Présence du compte inconnue');
    const lignes = [['Niveau', entier(brut?.trophy_level)], ['Progression', entier(brut?.progress)],
      ['Statut', statut], ['Présence compte', statutCompte ?? 'Inconnue'],
      ['Disponibilité', enumere(DISPONIBILITE, brut?.presence_availability) ?? 'Inconnue'],
      ['Plateforme', plateforme ?? 'Inconnue'], ['Statut console', statutConsole ?? 'Inconnu'],
      ['Accès présence', accesPresence],
      ...compteurs, ['Total', total], ['Dern. conn', texte(brut?.last_online)],
      ['En cours', titre], ['Pseudo', texte(brut?.online_id)],
      ['Avatar', urlAvatar ? inscrireAvatar('playstation', urlAvatar) : null]].filter(([, valeur]) => valeur !== null);
    return lignes;
  };
}

export { executerPython as executerPlayStationPsnawp };
