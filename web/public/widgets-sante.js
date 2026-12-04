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
