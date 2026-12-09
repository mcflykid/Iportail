// Modèle de l’app Notifications : filtres, regroupement par jour et en piles.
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
export const estImportante = (entree) => entree.gravite !== 'info';

// filtre : toutes | non-lues | importantes. Les entrées masquées par les réglages ne s’affichent que sur demande (« Avancé »).
export function filtrer(entrees, { filtre = 'toutes', recherche = '', masquees = false } = {}) {
  const terme = normaliser(recherche.trim());
  return entrees.filter((e) => (masquees || !e.masquee)
    && (filtre !== 'non-lues' || estNonLue(e))
    && (filtre !== 'importantes' || estImportante(e))
    && (!terme || [e.titre, e.texte, e.nomSource].some((t) => normaliser(t).includes(terme))));
}

// Jours du plus récent au plus ancien ; dans un jour, une pile par app comme sur iPadOS, ordonnée par sa dernière entrée.
export function grouper(entrees, maintenant = Date.now(), fuseau = 'Europe/Paris') {
  const jours = new Map();
  for (const e of entrees.toSorted((a, b) => b.date - a.date || b.id - a.id)) {
    const cleJour = jourCivil(e.date, fuseau);
    if (!jours.has(cleJour)) jours.set(cleJour, { cle: cleJour, titre: libelleJour(e.date, maintenant, fuseau), piles: new Map() });
    const { piles } = jours.get(cleJour);
    const cle = cleJour + '/' + e.source;
    if (!piles.has(cle)) piles.set(cle, { cle, source: e.source, nomSource: e.nomSource, securite: Boolean(e.securite), entrees: [] });
    piles.get(cle).entrees.push(e);
  }
  return [...jours.values()].map((jour) => ({ ...jour, piles: [...jour.piles.values()] }));
}

// Le serveur accepte 500 identifiants par requête : une grande pile part en plusieurs lots, aucun n’est perdu.
const LOT_MAX = 500;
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
