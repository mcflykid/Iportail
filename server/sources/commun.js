import { isIP } from 'node:net';
import { creerClient } from '../medias/http.js';
import { contexteCollecte, signalCollecte } from './annulation.js';
import { noterReleve } from '../releve.js';
import { RELIRE_MIN, reculer } from '../../web/public/cadences-sources.js';

export { signalCollecte };

const DATE_PARIS = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function jourParis(date = Date.now()) {
  return DATE_PARIS.format(date);
}

export function decalerJour(jour, decalage) {
  const date = new Date(jour + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + decalage);
  return date.toISOString().slice(0, 10);
}

export function nombre(valeur) {
  if (typeof valeur === 'string' && /^-?\d+(?:\.\d+)?$/.test(valeur.trim())) valeur = Number(valeur);
  return typeof valeur === 'number' && Number.isFinite(valeur) ? valeur : null;
}

// Les deux tests ci-dessous remplacent deux morceaux de l'ancienne expression unique
// (`\b[a-z][a-z0-9+.-]*:\/\/` et `\b[\w.-]+\.(?:local|internal|localhost|lan)\b`) avec EXACTEMENT le même résultat,
// mais en temps linéaire : l'expression revenait en arrière depuis chaque début de mot, si bien qu'un titre
// hostile de 128 000 caractères (« a.a.a… ») bloquait tout le portail plus de 10 secondes (revue du 26/11/2026).
const MOT = /\w/;
const SCHEMA = /[a-z0-9+.-]/i;
const LETTRE = /[a-z]/i;

// Vrai si un « schéma:// » précède un « :// » : une lettre en début de mot, puis des [a-z0-9+.-], puis « :// ».
function contientSchema(texte) {
  for (let i = texte.indexOf('://'); i !== -1; i = texte.indexOf('://', i + 1)) {
    // On remonte la suite de caractères de schéma collée au « :// ». Ces suites ne se chevauchent pas
    // (« : » n'en fait pas partie) : le parcours total reste linéaire.
    for (let j = i - 1; j >= 0 && SCHEMA.test(texte[j]); j--) {
      // Une lettre en début de mot (\b) : le caractère précédent n'est pas un caractère de mot.
      if (LETTRE.test(texte[j]) && (j === 0 || !MOT.test(texte[j - 1]))) return true;
    }
  }
  return false;
}

// Vrai si un mot fait de [\w.-] se termine par .local, .internal, .localhost ou .lan (avec un caractère de mot avant).
const SUFFIXE_LOCAL = /\.(?:localhost|local|internal|lan)(?!\w)/i;
function contientNomLocal(texte) {
  for (const mot of texte.split(/[^\w.-]+/)) {
    // Le début de mot (\b) exigé avant [\w.-]+ revient à : au moins un caractère de mot avant le suffixe.
    const debut = mot.search(MOT);
    if (debut !== -1 && SUFFIXE_LOCAL.test(mot.slice(debut + 1))) return true;
  }
  return false;
}

export function textePublic(valeur, secret) {
  if (typeof valeur !== 'string') return '';
  const texte = valeur.trim();
  if (secret && (texte.includes(secret) || texte.includes(encodeURIComponent(secret)))) return '';
  // Écarte une valeur entière si elle ressemble à une adresse ou à un chemin.
  if (contientSchema(texte) || contientNomLocal(texte)
      || /(?:^|\s)[./~]*\/|\\|(?:^|[\s(/])(?:localhost|[\w.-]+):\d+\b|\b(?:\d{1,3}\.){3}\d{1,3}\b/i.test(texte)) {
    return '';
  }
  if ((texte.match(/[\da-f:.]+(?:%[\w.-]+)?/gi) ?? []).some((mot) => isIP(mot) === 6)) return '';
  return texte.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 160);
}

export function clientConfigure(adresse, fichier, valeur, options = {}) {
  if (!adresse && !fichier && !valeur?.trim()) return null;
  const ouvrir = creerClient(adresse, fichier, valeur, options);
  // Une configuration partielle doit apparaître comme une panne du service.
  return ouvrir ?? (() => { throw new Error('Configuration incomplète'); });
}

// Cache partagé de toutes les sources de widgets (mécanisme commun, généralisé après #456).
// - La dernière valeur connue est servie immédiatement, même expirée ; le renouvellement part en arrière-plan.
// - Une seule collecte est en vol par source : les widgets qui se réveillent ensemble partagent la même requête.
// - Le tout premier chargement est borné par `delaiMax` : au-delà, le widget reçoit 503 sans interrompre la collecte,
//   dont le résultat servira à la requête suivante (délai borné, mais aucune collecte perdue).
// - Au-delà de `ageMax` sans succès, la dernière valeur n'est plus servie : une panne durable donne 503, jamais un état périmé.
// `enFond: false` conserve l'ancien comportement bloquant pour les rares sources qui exigent une valeur fraîche
// (caméra, sonde VPN de supervision).
const AGE_MAX_RELEVE = 10 * 60_000;
const DELAI_MAX_PREMIER_RENDU = 10_000;

// Cycle de vie des collectes. À la fermeture : `suspendreSources` empêche toute nouvelle collecte (un relevé
// encore valable reste servi), `attendreSources` laisse finir celles en vol, puis `annulerSources` interrompt
// celles qui restent. Une collecte annulée ne modifie plus le cache et ne journalise rien.
// Chaque collecte s'exécute avec son signal d'annulation, lisible par `signalCollecte()` (clients HTTP, écritures),
// sans changer la signature des sources.
let collectesSuspendues = false;
let controleurArret = new AbortController();
const collectesEnVol = new Set();
export function suspendreSources() { collectesSuspendues = true; }
export function reprendreSources() {
  collectesSuspendues = false;
  if (controleurArret.signal.aborted) controleurArret = new AbortController();
}
export function annulerSources() {
  collectesSuspendues = true;
  controleurArret.abort(Object.assign(new Error('Source arrêtée'), { statut: 503 }));
}
export async function attendreSources(limite = 5_000) {
  const fin = Date.now() + limite;
  while (collectesEnVol.size && Date.now() < fin) {
    await Promise.race([
      Promise.allSettled([...collectesEnVol]),
      new Promise((resoudre) => { const minuteur = setTimeout(resoudre, 50); minuteur?.unref?.(); }),
    ]);
  }
}

// Garde-fou d’une app (§ 5.5, point 4) : au plus `max` collectes simultanées. Une source qui a déjà une valeur
// la sert avec son âge au lieu d’attendre ; une source sans valeur attend une place.
export function creerGarde(max = 2) {
  let actives = 0;
  const file = [];
  const occupee = () => actives >= max;
  function creerSortie() {
    let sortie = false;
    return () => {
      if (sortie) return;
      sortie = true;
      // La place passe directement à la première lecture en attente.
      const suivante = file.shift();
      if (suivante) suivante();
      else actives -= 1;
    };
  }
  function essayerEntrer() {
    if (occupee()) return;
    actives += 1;
    return creerSortie();
  }
  return {
    occupee,
    essayerEntrer,
    async entrer(signal) {
      signal?.throwIfAborted();
      const sortir = essayerEntrer();
      if (sortir) return sortir;
      return new Promise((resoudre, rejeter) => {
        function accorder() {
          signal?.removeEventListener('abort', annuler);
          resoudre(creerSortie());
        }
        function annuler() {
          file.splice(file.indexOf(accorder), 1);
          rejeter(signal.reason);
        }
        file.push(accorder);
        signal?.addEventListener('abort', annuler, { once: true });
      });
    },
  };
}

// Limite d’appels d’un fournisseur (champ « sources » du manifeste, `limite`) : `appels` au plus par fenêtre glissante.
export function creerLimite({ appels, fenetre }) {
  let dates = [];
  return {
    prendre(t) {
      dates = dates.filter((d) => t - d < fenetre);
      if (dates.length >= appels) return false;
      dates.push(t);
      return true;
    },
    reessai: (t) => Math.max(0, fenetre - (t - dates[0])),
  };
}

export function cacheSource(charger, signaler, {
  enFond = true, duree = 30_000,
  // Les sources lentes conservent leur fenêtre de secours après expiration.
  ageMax = duree > AGE_MAX_RELEVE ? duree + AGE_MAX_RELEVE : AGE_MAX_RELEVE, reessai = duree, horloge = Date.now,
  delaiMax = DELAI_MAX_PREMIER_RENDU, delaiPartiel, observer, garde, limite,
  erreurPublique = () => Object.assign(new Error('Source de widget indisponible'), { statut: 503 }),
} = {}) {
  let cache, enCours, erreur, expiration = -Infinity, mesure = -Infinity, prochainJournal = -Infinity, echecs = 0, forcage = -Infinity;
  let lecturePartielle;

  function notifier(etat, cause) {
    try { observer?.(etat, cause); } catch { /* Le journal ne change pas le résultat. */ }
  }

  function relire() {
    if (enCours) return enCours;
    if (collectesSuspendues) return null;
    const t0 = horloge();
    // Garde de l’app pleine : la dernière valeur, encore servable, est servie avec son âge.
    if (garde?.occupee() && cache != null && t0 - mesure < ageMax) return null;
    // Limite du fournisseur atteinte : aucune collecte avant que la fenêtre libère un appel.
    if (limite && !limite.prendre(t0)) {
      expiration = t0 + limite.reessai(t0);
      return null;
    }
    const signal = controleurArret.signal;
    let surAnnulation;
    const annulee = new Promise((_, rejeter) => {
      surAnnulation = () => rejeter(signal.reason);
      signal.addEventListener('abort', surAnnulation, { once: true });
    });
    let publierPartiel, minuteurPartiel;
    if (enFond && delaiPartiel > 0) {
      lecturePartielle = new Promise((resoudre) => {
        let valeurPartielle, delaiEcoule = false;
        function servirPartiel() {
          if (!delaiEcoule || valeurPartielle == null || signal.aborted) return;
          const t = horloge();
          if (cache != null && t - mesure < ageMax) return;
          cache = valeurPartielle;
          mesure = t;
          erreur = undefined;
          resoudre();
        }
        publierPartiel = (valeur) => {
          valeurPartielle = valeur;
          servirPartiel();
        };
        // Laisser une chance au relevé complet. Au-delà, le partiel débloque la première lecture
        // sans libérer la collecte en vol ni remplacer un relevé encore servable.
        minuteurPartiel = setTimeout(() => {
          delaiEcoule = true;
          servirPartiel();
        }, delaiPartiel);
        minuteurPartiel?.unref?.();
      });
    }
    const collecte = contexteCollecte.run(signal, async () => {
      const sortir = await garde?.entrer();
      try {
        if (signal.aborted) throw signal.reason;
        return await (publierPartiel ? charger(publierPartiel) : charger());
      } finally { sortir?.(); }
    });
    const promesse = Promise.race([collecte, annulee]).then((valeur) => {
      if (signal.aborted) return;
      cache = valeur;
      mesure = horloge();
      expiration = mesure + duree;
      erreur = undefined;
      echecs = 0;
      notifier('disponible');
    }).catch((cause) => {
      if (signal.aborted) return;
      const t = horloge();
      erreur = erreurPublique(cause);
      notifier('en_panne', cause);
      // Échecs ralentis (§ 5.5, point 5) : l’attente double à chaque échec, jusqu’à dix fois la normale.
      echecs += 1;
      expiration = t + Math.max(reculer(Math.max(duree, reessai), echecs - 1), Number.isFinite(cause?.reessaiMs) ? cause.reessaiMs : 0);
      if (t >= prochainJournal) {
        prochainJournal = t + 600_000;
        try { signaler?.(cause); } catch { /* Le journal ne change pas le résultat. */ }
      }
    }).finally(() => {
      clearTimeout(minuteurPartiel);
      signal.removeEventListener('abort', surAnnulation);
      enCours = null;
      lecturePartielle = null;
      collectesEnVol.delete(promesse);
    });
    enCours = promesse;
    collectesEnVol.add(promesse);
    return promesse;
  }

  // Attente bornée : la collecte continue en fond et remplira le cache pour la requête suivante.
  function attendreAuPlus(promesse) {
    if (!Number.isFinite(delaiMax) || delaiMax <= 0) return promesse;
    let minuteur;
    const garde = new Promise((_, rejeter) => {
      // `preparation` : la collecte continue ; la route invite le navigateur à revenir vite (#529).
      minuteur = setTimeout(() => rejeter(Object.assign(new Error('Source de widget indisponible'),
        { statut: 503, preparation: true })), delaiMax);
      minuteur?.unref?.();
    });
    return Promise.race([promesse, garde]).finally(() => clearTimeout(minuteur));
  }

  // Chaque relevé servi est noté avec son âge et l'échec éventuel de la dernière collecte (voir server/releve.js).
  const servir = () => {
    noterReleve({ mesure, cycle: duree, echec: erreur != null, actualisation: enCours != null }, horloge());
    return cache;
  };
  const lire = async () => {
    const t = horloge();
    const servablePerime = () => enFond && cache != null && horloge() - mesure < ageMax;
    if (t >= expiration) {
      const lecture = relire();
      if (servablePerime()) return servir();
      if (lecture) {
        await attendreAuPlus(lecturePartielle ? Promise.race([lecture, lecturePartielle]) : lecture);
        if (cache != null && !erreur) return servir();
      }
    }
    if ((cache != null && !erreur && horloge() < expiration) || servablePerime()) return servir();
    throw erreur ?? erreurPublique();
  };
  // Le diagnostic (et les rares appelants qui ont besoin d'un état frais) peut attendre la collecte en cours
  // et savoir si la dernière tentative a échoué, sans relancer une requête supplémentaire.
  lire.echec = () => erreur != null;
  lire.attendre = () => enCours ?? Promise.resolve();
  // « Relire maintenant » après une action de l’utilisateur (§ 5.5, point 6) : au plus une fois par RELIRE_MIN.
  lire.relireMaintenant = () => {
    const t = horloge();
    if (t < forcage + RELIRE_MIN) return false;
    forcage = t;
    expiration = Math.min(expiration, t);
    return true;
  };
  return lire;
}
