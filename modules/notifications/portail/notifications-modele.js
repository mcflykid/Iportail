// Modèle de l’app Notifications : filtres, regroupement par jour et en piles, compteurs.
// Sans DOM ni réseau, pour être testé seul (modules/notifications/tests/modele.test.js).

const JOUR = 86_400_000;

// Une notification masquée par les réglages reste dans l’historique mais n’est jamais « non lue ».
export const estNonLue = (entree) => !entree.lu && !entree.masquee;

function jourCivil(date, fuseau) {
  return new Intl.DateTimeFormat('fr-CA', { timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// « Aujourd’hui », « Hier », puis « Dimanche 29 novembre » comme dans le Centre de notifications d’iPadOS.
export function libelleJour(date, maintenant = Date.now(), fuseau = 'Europe/Paris') {
  const jour = jourCivil(date, fuseau);
  if (jour === jourCivil(maintenant, fuseau)) return 'Aujourd’hui';
  if (jour === jourCivil(maintenant - JOUR, fuseau)) return 'Hier';
  const texte = new Intl.DateTimeFormat('fr-FR', { timeZone: fuseau, weekday: 'long', day: 'numeric', month: 'long' }).format(date);
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

const normaliser = (texte) => String(texte ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const enPause = (source, pauses, maintenant) => (pauses ?? []).some((p) => p.source === source && p.jusqua > maintenant);
const GRAVITES = { importantes: ['avertissement', 'critique'], critiques: ['critique'] };

// affichage : toutes | non-lues | securite | pause ; gravite : toutes | importantes | critiques.
export function filtrer(entrees, { affichage = 'toutes', gravite = 'toutes', source = null, recherche = '', pauses = [] } = {},
  maintenant = Date.now()) {
  const terme = normaliser(recherche.trim());
  return entrees.filter((e) => (affichage !== 'non-lues' || estNonLue(e))
    && (affichage !== 'securite' || e.securite)
    && (affichage !== 'pause' || enPause(e.source, pauses, maintenant))
    && (!GRAVITES[gravite] || GRAVITES[gravite].includes(e.gravite))
    && (!source || e.source === source)
    && (!terme || [e.titre, e.texte, e.nomSource].some((t) => normaliser(t).includes(terme))));
}

// Jours du plus récent au plus ancien ; dans un jour, une pile par source et par type, ordonnée par sa dernière entrée.
export function grouper(entrees, maintenant = Date.now(), fuseau = 'Europe/Paris') {
  const jours = new Map();
  for (const e of entrees.toSorted((a, b) => b.date - a.date || b.id - a.id)) {
    const cleJour = jourCivil(e.date, fuseau);
    if (!jours.has(cleJour)) jours.set(cleJour, { cle: cleJour, titre: libelleJour(e.date, maintenant, fuseau), nombre: 0, piles: new Map() });
    const jour = jours.get(cleJour);
    const clePile = cleJour + '/' + e.source + '/' + e.type;
    if (!jour.piles.has(clePile)) jour.piles.set(clePile, { cle: clePile, source: e.source, type: e.type, nomSource: e.nomSource,
      securite: Boolean(e.securite), entrees: [], nonLues: 0 });
    const pile = jour.piles.get(clePile);
    pile.entrees.push(e);
    if (estNonLue(e)) pile.nonLues++;
    jour.nombre++;
  }
  return [...jours.values()].map((jour) => ({ ...jour, piles: [...jour.piles.values()] }));
}

// Compteurs de la barre latérale ; les sources apparaissent dès qu’elles ont une entrée, la sécurité en premier.
export function compter(entrees, pauses = [], maintenant = Date.now()) {
  const sources = new Map();
  for (const e of entrees) {
    if (!sources.has(e.source)) sources.set(e.source, { id: e.source, nom: e.nomSource ?? e.source, total: 0, nonLues: 0 });
    const s = sources.get(e.source);
    s.total++;
    if (estNonLue(e)) s.nonLues++;
  }
  return {
    toutes: entrees.length,
    nonLues: entrees.filter(estNonLue).length,
    securite: entrees.filter((e) => e.securite).length,
    pause: entrees.filter((e) => enPause(e.source, pauses, maintenant)).length,
    sources: [...sources.values()].sort((a, b) => (b.id === 'securite') - (a.id === 'securite') || a.nom.localeCompare(b.nom, 'fr')),
  };
}

// Le serveur accepte 500 identifiants par requête : une grande pile part en plusieurs lots, aucun n’est perdu.
export const LOT_MAX = 500;
export function enLots(ids, taille = LOT_MAX) {
  const lots = [];
  for (let i = 0; i < ids.length; i += taille) lots.push(ids.slice(i, i + taille));
  return lots;
}

// Réponse qui met fin à l’app : 401, session expirée ou révoquée (le portail le signale) ;
// 423, portail verrouillé (l’app se ferme sans message, l’écran verrouillé a déjà la main).
export function suiteReponse(statut) {
  if (statut === 401) return 'session-expiree';
  if (statut === 423) return 'verrouille';
  return null;
}
