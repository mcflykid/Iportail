import { isIP } from 'node:net';
import { creerClient } from '../medias/http.js';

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

// Option « enFond » : source lente (ex. 12 mois d'historique Tautulli). Valable `duree` ms ; passé ce délai, on répond tout de suite avec
// la dernière valeur connue et on la renouvelle en arrière-plan (personne n'attend la collecte, sauf au tout premier chargement).
// Option « ageMax » : au-delà de cet âge (ms) la dernière valeur n'est plus servie (une panne durable donne 503, jamais un état périmé).
export function cacheSource(charger, signaler, {
  enFond = false, duree = 30_000, ageMax = Infinity, reessai = duree, horloge = Date.now,
  erreurPublique = () => Object.assign(new Error('Source de widget indisponible'), { statut: 503 }),
} = {}) {
  let cache, enCours, erreur, expiration = -Infinity, mesure = -Infinity, prochainJournal = -Infinity;

  function relire() {
    enCours ??= Promise.resolve().then(charger).then((valeur) => {
      cache = valeur;
      mesure = horloge();
      expiration = mesure + duree;
      erreur = undefined;
    }).catch((cause) => {
      const t = horloge();
      erreur = erreurPublique(cause);
      expiration = t + Math.max(duree, reessai, Number.isFinite(cause?.reessaiMs) ? cause.reessaiMs : 0);
      if (t >= prochainJournal) {
        prochainJournal = t + 600_000;
        try { signaler?.(); } catch { /* Le journal ne change pas le résultat. */ }
      }
    }).finally(() => { enCours = null; });
    return enCours;
  }

  return async () => {
    const t = horloge();
    const servable = () => cache != null && (!erreur || enFond && horloge() - mesure < ageMax);
    if (t >= expiration) {
      const lecture = relire();
      if (enFond && servable() && t - mesure < ageMax) return cache;
      await lecture;
    }
    if (servable()) return cache;
    throw erreur ?? erreurPublique();
  };
}
