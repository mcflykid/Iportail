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

// Joignabilité locale de la box, d’après la sonde de l’appareil ('ok' ou 'hors-ligne') : elle ne dit rien de la ligne Internet.
const JOIGNABILITE = { ok: ['Freebox joignable', 'inconnu'], 'hors-ligne': ['Freebox injoignable', 'erreur'] };
const sondeConnue = (appareil) => (typeof appareil?.etat === 'string' && Object.hasOwn(JOIGNABILITE, appareil.etat) ? JOIGNABILITE[appareil.etat] : null);
export const joignabilite = (appareil) => sondeConnue(appareil)?.[0] ?? null;

// État de la ligne, partagé par la signature et le tableau « État et connexion » : le relevé du serveur (etatConnexion),
// puis une éventuelle mesure « État ». Seuls les libellés connus sont retenus.
export function etatSource({ resume = {} } = {}) {
  const connu = (v) => (typeof v === 'string' && Object.hasOwn(ETATS, v) ? v : null);
  const mesure = resume.mesures?.find?.((m) => m?.libelle === 'État')?.valeur;
  return connu(resume.etatConnexion) ?? connu(mesure);
}

// Sans état de ligne, la joignabilité locale sert de repli, avec un ton neutre quand la box répond.
export function resumeConnexion(donnees = {}) {
  const lire = (libelle) => donnees.resume?.mesures?.find?.((m) => m?.libelle === libelle)?.valeur;
  const source = etatSource(donnees);
  const repli = sondeConnue(donnees.appareil);
  const [etat, ton] = source ? ETATS[source] : repli ?? ['État indisponible', 'inconnu'];
  return { etat, ton, reception: debit(lire('Débit ↓')), emission: debit(lire('Débit ↑')) };
}
