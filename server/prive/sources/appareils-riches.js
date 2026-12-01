import { CADENCES } from '../../../web/public/cadences-sources.js';
import { isIP } from 'node:net';

export const APPAREILS_RICHES = ['imprimante', 'xbox', 'playstation', 'appletv', 'freebox'];
export function texteAppareil(valeur, sensibles = []) {
  if (typeof valeur !== 'string') return null;
  const texte = valeur.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!texte || texte.includes('://') || /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(texte) ||
      texte.split(/[\s,;()[\]{}]+/).some((mot) => isIP(mot)) ||
      sensibles.some((v) => typeof v === 'string' && v.length && texte.includes(v))) return null;
  return texte.slice(0, 80);
}

const CHAMPS = {
  imprimante: [['Encre N.', 'Niveau d’encre noire indisponible.'], ['Encre coul', 'Niveau d’encre couleur indisponible.']],
  xbox: [['En cours', 'Titre disponible uniquement quand la présence le fournit.']],
  playstation: [['En cours', 'Titre disponible uniquement quand la présence le fournit.']],
  appletv: [['App', 'Application indisponible via la sonde AirPlay.']],
};
const PRIORITES = {
  xbox: ['Statut', 'En cours', 'Dern. conn'],
  playstation: ['Statut', 'En cours', 'Dern. conn'],
};

export const listeConsole = (valeur) => Array.isArray(valeur) ? valeur : [];
export const entierConsole = (valeur) => Number.isSafeInteger(valeur) && valeur >= 0 ? valeur : null;
export const pourcentageConsole = (valeur) => entierConsole(valeur) !== null && valeur <= 100 ? valeur : null;
export const dateConsole = (valeur) => typeof valeur === 'string' && /^\d{4}-\d\d-\d\dT/.test(valeur)
  && Number.isFinite(Date.parse(valeur)) && valeur.slice(0, 4) !== '0001' ? new Date(valeur).toISOString() : null;

// Un cache par ressource et par lecteur. Un abandon temporaire conserve la dernière
// réponse exploitable pour la même adresse et attend le prochain cycle avant de réessayer.
export function creerCacheConsole(horloge) {
  const ressources = new Map();
  return async function relever(nom, adresse, charger, verifier, { oublierSurRefus = false } = {}) {
    let entree = ressources.get(nom);
    if (entree?.adresse !== adresse || !entree) {
      entree = { adresse, prochain: -Infinity };
      ressources.set(nom, entree);
    }
    if (entree.prochain <= horloge()) {
      entree.enCours ??= Promise.resolve().then(charger).then((valeur) => {
        if (!verifier(valeur)) throw new Error('Réponse console invalide');
        entree.valeur = valeur;
        entree.date = new Date(horloge()).toISOString();
        entree.erreur = null;
      }).catch((erreur) => {
        entree.erreur = erreur;
        if (oublierSurRefus && erreur?.statutHttp === 403) {
          entree.valeur = undefined;
          entree.date = undefined;
        }
      }).finally(() => {
        const attente = Number.isFinite(entree.erreur?.reessaiMs) ? entree.erreur.reessaiMs : 0;
        entree.prochain = horloge() + Math.max(attente, nom === 'presence' ? CADENCES.presenceConsole : CADENCES.profilConsole);
        entree.enCours = null;
      });
      await entree.enCours;
    }
    return { valeur: entree.valeur, date: entree.date, erreur: entree.erreur };
  };
}

function elementsConsole(libelle, elements, sensibles) {
  if (!['Jeux récents', 'Réalisations récentes'].includes(libelle)) return [];
  return elements.slice(0, 3).flatMap((element) => {
    const titre = texteAppareil(element?.titre, sensibles);
    if (!titre) return [];
    const { imageId } = element;
    const nombres = [
      ['minutes', entierConsole(element.minutes)], ['score', entierConsole(element.score)],
      ['progression', pourcentageConsole(element.progression)],
    ].filter(([, valeur]) => valeur !== null);
    const date = dateConsole(element.date);
    return [{ titre, ...Object.fromEntries(nombres), ...(date ? { date } : {}),
      ...(typeof imageId === 'string' && /^[a-f0-9]{24}$/.test(imageId) ? { imageId } : {}) }];
  });
}

const debitFreebox = (v) => Number.isFinite(v) && v >= 0 ? v : null;

function mesureFreebox(libelle, valeur, sensibles) {
  if (!Array.isArray(valeur)) return null;
  if (libelle === 'Appareils actifs') {
    return valeur.slice(0, 160).flatMap((hote) => {
      const nom = texteAppareil(hote?.nom, sensibles);
      if (!nom || /(?:[\da-f]{2}[:-]){5}[\da-f]{2}/i.test(nom)) return [];
      const descendant = debitFreebox(hote.descendant), montant = debitFreebox(hote.montant);
      return [{ nom, ...(descendant === null ? {} : { descendant }), ...(montant === null ? {} : { montant }) }];
    });
  }
  if (libelle === 'Historique des débits') {
    return valeur.slice(-360).flatMap((point) => {
      if (!Number.isSafeInteger(point?.date) || !Array.isArray(point.valeurs)) return [];
      const valeurs = [debitFreebox(point.valeurs[0]), debitFreebox(point.valeurs[1])];
      return [{ date: point.date, valeurs }];
    });
  }
  return null;
}

export function presenterAppareil(nom, lignes, sensibles = []) {
  const consoleJeu = nom === 'playstation' || nom === 'xbox';
  const ordre = PRIORITES[nom] ?? [];
  const classe = ([libelle]) => (ordre.indexOf(libelle) + 1 || ordre.length + 1);
  const valeurs = lignes.toSorted((a, b) => classe(a) - classe(b)).flatMap(([libelle, valeur, unite]) => {
    if (valeur === '—' || valeur == null) return [];
    if (nom === 'freebox' && Array.isArray(valeur)) {
      const mesure = mesureFreebox(libelle, valeur, sensibles);
      return mesure?.length ? [[libelle, mesure]] : [];
    }
    if (consoleJeu && Array.isArray(valeur)) {
      const elements = elementsConsole(libelle, valeur, sensibles);
      return elements.length ? [[libelle, elements]] : [];
    }
    const valeurSure = typeof valeur === 'number' && Number.isFinite(valeur) ? valeur : texteAppareil(valeur, sensibles);
    return valeurSure === null ? [] : [[libelle.slice(0, 40), valeurSure, unite]];
  }).slice(0, consoleJeu ? 20 : nom === 'freebox' ? 14 : 8);
  const limites = (CHAMPS[nom] ?? []).filter(([champ]) => !valeurs.some(([libelle]) => libelle === champ)).map(([, limite]) => limite);
  return { valeurs, limites };
}

export function presenterAppleTvCompanion({ etat, telecommande, volume, metadonnees = [] }) {
  const libelle = etat === 'veille' ? 'Veille' : etat === 'allumee' ? 'Allumée' : 'État inconnu';
  return {
    demo: false, nom: 'appletv', etat: 'ok', telecommande: telecommande === true, volume: volume === true,
    valeurs: [{ libelle: 'État', valeur: libelle }, ...metadonnees.map(([libelle, valeur]) => ({libelle, valeur}))],
    limites: metadonnees.length ? [] : ['Aucune information de lecture transmise par l’Apple TV.'],
  };
}
