const ETATS = {
  running: 'En cours', exited: 'Arrêté', restarting: 'Redémarrage', dead: 'Mort',
  created: 'Créé', paused: 'En pause', removing: 'Suppression',
};
const SANTES = {
  sain: 'Sain', defaillant: 'Défaillant', 'en-demarrage': 'Démarrage', aucune: 'Sans sonde',
  healthy: 'Sain', unhealthy: 'Défaillant', starting: 'Démarrage',
};
const INCONNUE = 'inconnue';
const libelle = (table, cle) => Object.hasOwn(table, cle) ? table[cle] : INCONNUE;
export const enService = ({ etat, sante }) => etat === 'running' && ['sain', 'aucune'].includes(sante);
export const aSurveiller = (c) => !enService(c) || c.redemarrages >= 3;
// Niveau du socle (forme + mot) : arrêté, mort ou défaillant = critique ; démarrage, pause ou redémarrages répétés = à surveiller.
export function niveauConteneur(c) {
  if (!aSurveiller(c)) return 'ok';
  return c.sante === 'defaillant' || ['exited', 'dead'].includes(c.etat) ? 'critique' : 'attention';
}

export function ageConteneur(secondes) {
  if (!Number.isFinite(secondes)) return INCONNUE;
  if (secondes >= 86400) return Math.floor(secondes / 86400) + ' j';
  if (secondes >= 3600) return Math.floor(secondes / 3600) + ' h';
  if (secondes >= 60) return Math.floor(secondes / 60) + ' min';
  return Math.floor(secondes) + ' s';
}

export function statutSante(c) {
  if (c.sante === 'defaillant') return 'Défaillant';
  if (c.etat !== 'running') return libelle(ETATS, c.etat);
  if (c.redemarrages >= 3) return 'Redémarrages répétés';
  if (c.sante === 'aucune') return 'En cours';
  return libelle(SANTES, c.sante);
}

// Mise à jour d'image publiée (consultation seule : le portail n'installe rien).
const MAJ = { disponible: 'Mise à jour disponible', 'a-jour': 'À jour', epinglee: 'Image épinglée', inconnu: 'Mise à jour inconnue' };
export const libelleMaj = (c) => Object.hasOwn(MAJ, c?.maj) ? MAJ[c.maj] : null;
// Raison d'un état « inconnu » (codes de server/prive/sources/maj-images.js), lue en infobulle.
const MOTIFS_MAJ = {
  reference: 'référence d’image illisible', registre: 'registre non pris en charge',
  'liste-images': 'liste des images refusée par le proxy Docker (autorisez la lecture des images, IMAGES=1)',
  'proxy-perime': 'empreintes absentes : le conteneur du proxy de lecture Docker doit utiliser la même image que le portail',
  'sans-empreinte': 'image locale sans empreinte de registre (construite sur place ?)', quota: 'quota du registre atteint, nouvel essai plus tard',
  acces: 'accès refusé par le registre (registre privé ?)', introuvable: 'tag absent du registre',
  reponse: 'réponse du registre inexploitable', injoignable: 'registre injoignable depuis le serveur',
};
export const raisonMaj = (c) => c?.maj === 'inconnu' && Object.hasOwn(MOTIFS_MAJ, c?.majMotif) ? MOTIFS_MAJ[c.majMotif] : null;
export const nombreMaj = (elements) => elements.filter((c) => c.maj === 'disponible').length;
export const resumeMaj = (n) => !(n > 0) ? '' : n + (n > 1 ? ' mises à jour d’images disponibles' : ' mise à jour d’image disponible');
