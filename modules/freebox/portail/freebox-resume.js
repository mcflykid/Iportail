// Résumé de la connexion Freebox, sans DOM : signature de l’Aperçu (étude iportail-7, fiche 6).
// Les valeurs viennent du relevé du portail ; une donnée absente ou inattendue reste « — ».
const nombreFrancais = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export const debit = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  ? `${nombreFrancais.format(v >= 1_000_000 ? v / 1_000_000 : v >= 1_000 ? v / 1_000 : v)} ${v >= 1_000_000 ? 'Mo/s' : v >= 1_000 ? 'Ko/s' : 'o/s'}` : '—';

// État écrit en toutes lettres (la couleur n’est jamais le seul repère) et ton de la pastille.
const ETATS = {
  'En ligne': ['Connexion active', 'ok'],
  'Hors ligne': ['Connexion coupée', 'erreur'],
  Connexion: ['Connexion en cours', 'attention'],
  'Déconnexion': ['Déconnexion en cours', 'attention'],
};

export function resumeConnexion({ resume = {} } = {}) {
  const lire = (libelle) => resume.mesures?.find?.((m) => m?.libelle === libelle)?.valeur;
  const [etat, ton] = ETATS[lire('État')] ?? ['État indisponible', 'inconnu'];
  return { etat, ton, reception: debit(lire('Débit ↓')), emission: debit(lire('Débit ↑')) };
}
