// Lecture du contrat /admin/api/prive/service/xbox, sans DOM : tout ce qui vient du serveur
// reste une donnée à valider avant affichage (texte, nombre ou date seulement).
const ID_IMAGE = /^[a-f0-9]{24}$/;
const STATUTS = { 'En jeu': 'jeu', 'En ligne': 'ligne', Absent: 'absent', 'Hors ligne': 'hors' };
const MESSAGE_SESSION_XBOX = 'Session Xbox indisponible';

const texte = (v, max = 120) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const entier = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
function date(v) {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Date(t).toISOString();
}
const image = (v) => typeof v === 'string' && ID_IMAGE.test(v) ? v : null;
const PLATEFORMES = new Set(['Xbox Series', 'Xbox One', 'Xbox 360', 'PC', 'Mobile']);
const pourcent = (v) => Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
// Détails facultatifs : ajoutés seulement quand Xbox les communique et qu’ils ont la forme attendue.
function details(e, type) {
  const champs = type === 'jeu'
    ? [['total', entier(e.total)], ['succes', entier(e.succes)], ['succesTotal', entier(e.succesTotal)], ['progression', pourcent(e.progression)],
      ['plateforme', PLATEFORMES.has(e.plateforme) ? e.plateforme : null], ['cle', typeof e.cle === 'string' && /^\d{1,10}$/.test(e.cle) ? e.cle : null]]
    : [['jeu', texte(e.jeu)], ['rarete', pourcent(e.rarete)]];
  return Object.fromEntries(champs.filter(([, v]) => v !== null));
}

function elements(liste, type) {
  if (!Array.isArray(liste)) return [];
  return liste.slice(0, type === 'jeu' ? 48 : 12).flatMap((e) => {
    const titre = texte(e?.titre, 160);
    if (!titre) return [];
    return [{ titre, score: entier(e.score), date: date(e.date), imageId: image(e.imageId), type, ...details(e, type) }];
  });
}

// Transforme la réponse du serveur en profil prêt à afficher. Chaque champ absent reste null :
// l’interface n’invente rien et ne montre que ce que le contrat fournit.
export function lireProfil(d) {
  const mesures = new Map((Array.isArray(d?.valeurs) ? d.valeurs : []).map((m) => [m?.libelle, m?.valeur]));
  const statutBrut = texte(mesures.get('Statut'), 20);
  return {
    pseudo: texte(d?.pseudo, 40),
    imageId: image(d?.imageId),
    pochetteId: image(d?.pochetteId),
    statut: statutBrut ? { libelle: statutBrut, ton: STATUTS[statutBrut] ?? 'inconnu' } : null,
    enCours: texte(mesures.get('En cours')),
    gamerscore: entier(mesures.get('Gamerscore')),
    amis: entier(mesures.get('Amis')),
    abonnes: entier(mesures.get('Abonnés')),
    abonnements: entier(mesures.get('Abonnem.')),
    derniereConnexion: date(mesures.get('Dern. conn')),
    offre: texte(mesures.get('Offre Xbox'), 40),
    gamePass: ['Actif', 'Inactif'].includes(mesures.get('Game Pass')) ? mesures.get('Game Pass') === 'Actif' : null,
    presenceReleve: date(mesures.get('Présence relevée')),
    profilReleve: date(mesures.get('Profil relevé')),
    jeux: elements(mesures.get('Jeux récents'), 'jeu'),
    succes: elements(mesures.get('Réalisations récentes'), 'succes'),
  };
}

// Vue à montrer d’après la réponse HTTP : « ok », « a-relier » (données de démonstration, aucun compte relié),
// « expiree » (session Xbox refusée), « connexion » (session Iportail perdue) ou « erreur ».
export function vueDepuisReponse({ ok, statut, donnees } = {}) {
  if (statut === 401) return 'connexion';
  if (!ok) return statut === 503 && donnees?.erreur === MESSAGE_SESSION_XBOX ? 'expiree' : 'erreur';
  if (!donnees || typeof donnees !== 'object') return 'erreur';
  return donnees.demo ? 'a-relier' : 'ok';
}
