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

// État source, partagé par la signature et le tableau « État et connexion » : le relevé du serveur (etatConnexion),
// puis une éventuelle mesure « État », puis l’état de l’appareil. Seuls les libellés connus sont retenus.
export function etatSource({ resume = {}, appareil = {} } = {}) {
  const connu = (v) => (typeof v === 'string' && Object.hasOwn(ETATS, v) ? v : null);
  const mesure = resume.mesures?.find?.((m) => m?.libelle === 'État')?.valeur;
  return connu(resume.etatConnexion) ?? connu(mesure) ?? connu(appareil?.etat);
}

export function resumeConnexion(donnees = {}) {
  const lire = (libelle) => donnees.resume?.mesures?.find?.((m) => m?.libelle === libelle)?.valeur;
  const source = etatSource(donnees);
  const [etat, ton] = source ? ETATS[source] : ['État indisponible', 'inconnu'];
  return { etat, ton, reception: debit(lire('Débit ↓')), emission: debit(lire('Débit ↑')) };
}
