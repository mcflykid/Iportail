import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LIBELLE_DISPONIBILITE, LIBELLE_ETAT, NOM_PLATEFORME, libellePresence } from './playstation-presence.js';

const script = fileURLToPath(new URL('../../../modules/playstation/lecteur.py', import.meta.url));
const liste = (v) => Array.isArray(v) ? v : [];
const entier = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
const texte = (v, max = 120) => typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null;
const ACCES_PRESENCE = { accessible: 'Accessible', inaccessible: 'Inaccessible', refused: 'Refusé' };
const indisponible = () => new Error('Lecture PlayStation indisponible');

// Une seule demande « lire » à la fois. Le cache de la source reste dans le cœur pendant la veille.
export function creerLecteurPython({ lancer = spawn, veille = true } = {}) {
  let courant, ferme = false;
  function demarrer(npsso, python) {
    const enfant = lancer(python, [script], { env: { PATH: '/usr/bin:/bin', PSN_NPSSO: npsso },
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const sortie = Promise.withResolvers();
    const etat = { enfant, npsso, sortie: sortie.promise, tampon: '', attente: null, arret: false };
    const tuer = () => enfant.kill('SIGKILL');
    function terminer(erreur, valeur) {
      if (!etat.attente) return;
      clearTimeout(etat.delai);
      if (erreur) etat.attente.reject(erreur);
      else etat.attente.resolve(valeur);
      etat.attente = null;
    }
    function arreter(signal = 'SIGTERM') {
      if (!etat.arret) {
        etat.arret = true;
        clearTimeout(etat.veille);
        terminer(indisponible());
        enfant.kill(signal);
        if (signal !== 'SIGKILL') etat.forcer = setTimeout(tuer, 1000).unref();
      }
      return etat.sortie;
    }
    etat.arreter = arreter;
    etat.presence = () => {
      if (!veille || etat.attente || etat.arret) return;
      clearTimeout(etat.veille);
      etat.veille = setTimeout(() => arreter(), 300_000).unref();
    };
    etat.lire = () => {
      clearTimeout(etat.veille);
      if (etat.attente) return etat.attente.promise;
      const attente = Promise.withResolvers();
      etat.attente = attente;
      etat.delai = setTimeout(() => arreter('SIGKILL'), 20_000);
      enfant.stdin.write('lire\n', erreur => { if (erreur) arreter('SIGKILL'); });
      return attente.promise;
    };
    enfant.stdout.setEncoding('utf8');
    enfant.stdout.on('data', bloc => {
      if (etat.arret) return;
      etat.tampon += bloc;
      if (!etat.attente || etat.tampon.length > 64 * 1024) { arreter('SIGKILL'); return; }
      if (!etat.tampon.includes('\n')) return;
      try { terminer(null, JSON.parse(etat.tampon)); }
      catch { arreter('SIGKILL'); return; }
      etat.tampon = '';
      etat.presence();
    });
    enfant.stdin.on('error', () => arreter('SIGKILL'));
    enfant.once('error', () => arreter('SIGKILL'));
    enfant.once('close', () => {
      clearTimeout(etat.veille);
      clearTimeout(etat.forcer);
      terminer(indisponible());
      process.off('exit', tuer);
      if (courant === etat) courant = null;
      sortie.resolve();
    });
    process.once('exit', tuer);
    return etat;
  }
  async function lire(npsso, python = process.env.PSNAWP_PYTHON || '/opt/playstation/bin/python') {
    while (!ferme && courant && (courant.arret || courant.npsso !== npsso)) await courant.arreter();
    if (ferme) throw indisponible();
    courant ??= demarrer(npsso, python);
    return courant.lire();
  }
  return Object.assign(lire, {
    presence: () => courant?.presence(),
    fermer() { ferme = true; return courant?.arreter(); },
  });
}

const executerPython = creerLecteurPython();

export function creerPlayStationPsnawp(env, executer = executerPython, inscrireAvatar = () => null) {
  if (!/^[A-Za-z0-9_-]{64}$/.test(env.PSN_NPSSO ?? '')) return null;
  async function lire() {
    const brut = await executer(env.PSN_NPSSO);
    if (brut?.erreur === 'acces_revoque') {
      return [['Statut', 'Accès à renouveler'], ['Accès présence', 'Révoqué']];
    }
    if (brut?.erreur) throw new Error('Lecture PlayStation indisponible');
    const resume = brut?.earned_trophies ?? {};
    const compteurs = [['Platine', resume.platinum], ['Or', resume.gold], ['Argent', resume.silver], ['Bronze', resume.bronze]]
      .map(([nom, valeur]) => [nom, entier(valeur)]);
    const total = compteurs.every(([, valeur]) => valeur !== null)
      ? compteurs.reduce((somme, [, valeur]) => somme + valeur, 0) : null;
    const avatars = liste(brut?.avatars);
    const urlAvatar = ['xl', 'l', 'm', 's'].map((taille) => avatars.find((a) => a?.size === taille)?.url)
      .find((url) => typeof url === 'string' && /^https:\/\//.test(url));
    const statutCompte = libellePresence(LIBELLE_ETAT, brut?.presence_account_status);
    const statutConsole = libellePresence(LIBELLE_ETAT, brut?.presence_platform_status);
    const plateforme = libellePresence(NOM_PLATEFORME, brut?.presence_platform);
    const accesPresence = libellePresence(ACCES_PRESENCE, brut?.presence_access) ?? 'Inconnue';
    const etatPublie = statutCompte ?? libellePresence(LIBELLE_ETAT, brut?.presence_availability);
    const consoleActive = accesPresence === 'Accessible' && (etatPublie === 'En ligne' || !etatPublie && statutConsole === 'En ligne');
    const titre = consoleActive ? texte(brut?.game_title) : null;
    const statut = accesPresence === 'Refusé' ? 'Présence inaccessible'
      : accesPresence === 'Inaccessible' ? 'Présence indisponible'
        : etatPublie === 'En ligne' && titre ? 'En jeu'
          : etatPublie ?? (statutConsole ? 'Console ' + statutConsole.toLowerCase() : 'Présence du compte inconnue');
    const lignes = [['Niveau', entier(brut?.trophy_level)], ['Progression', entier(brut?.progress)],
      ['Statut', statut], ['Présence compte', statutCompte ?? 'Inconnue'],
      ['Disponibilité', libellePresence(LIBELLE_DISPONIBILITE, brut?.presence_availability) ?? 'Inconnue'],
      ['Plateforme', plateforme ?? 'Inconnue'], ['Statut console', statutConsole ?? 'Inconnu'],
      ['Accès présence', accesPresence], ['Accès jeux', 'Lecteur limité'],
      ...compteurs, ['Total', total], ['Dern. conn', texte(brut?.last_online)],
      ['En cours', titre], ['Pseudo', texte(brut?.online_id)],
      ['Avatar', urlAvatar ? inscrireAvatar('playstation', urlAvatar) : null]].filter(([, valeur]) => valeur !== null);
    return lignes;
  }
  return Object.assign(lire, { presence: executer.presence });
}

export { executerPython as executerPlayStationPsnawp };
