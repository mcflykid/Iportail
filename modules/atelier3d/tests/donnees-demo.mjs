// Jeu de démonstration de l’Atelier 3D : trois machines fictives (en impression, au repos, en erreur), des bobines dont
// une presque vide, un historique, un carnet d’entretien et des tendances. Toutes les valeurs sont visiblement
// fictives (« Démo », « FICTIF ») et aucune ne provient d’un compte, d’une imprimante ou d’un fichier réels.
// Chaque état porte `demonstration: true` : l’interface l’affiche en permanence (pastille « Démonstration »).
// Sert aux captures et aux recettes visuelles ; le serveur réel ne produit jamais ce marqueur.
import { etatResume, IMPRIMANTE } from './donnees-resume.mjs';

export const MACHINES = [
  { id: IMPRIMANTE, nom: 'Kobra S1 · Démo impression', scenario: 'impression' },
  { id: 'b'.repeat(32), nom: 'Kobra S1 · Démo repos', scenario: 'repos' },
  { id: 'c'.repeat(32), nom: 'Kobra S1 · Démo erreur', scenario: 'erreur' },
];
export const scenarioDe = (id) => MACHINES.find((m) => m.id === id)?.scenario ?? 'impression';

const NOMS = ['Démo · Support d’exemple', 'Démo · Boîte fictive', 'Démo · Clip d’essai ×8', 'Démo · Pied fictif',
  'Démo · Crochet d’essai ×4', 'Démo · Cube de test', 'Démo · Porte-bobine fictif', 'Démo · Engrenage d’essai'];
const ref = (i) => (i.toString(16).padStart(2, '0')).repeat(16);
const iso = (heures, maintenant) => new Date(maintenant - heures * 3600_000).toISOString();

// Retire les mesures propres à une impression : la machine est au repos, ou l’impression a été interrompue.
const SANS_IMPRESSION = ['fichier_actif', 'progression_pct', 'temps_restant_min', 'temps_ecoule_min', 'fin_estimee',
  'couche_actuelle', 'couches_total'];

export function etatDemo(selection = IMPRIMANTE, { maintenant = Date.now() } = {}) {
  const scenario = scenarioDe(selection);
  const etat = etatResume({ alerte: scenario === 'erreur', maintenant });
  const recent = iso(.3 / 60, maintenant);
  const mesure = (valeur, source = 'cloud_mqtt') => ({ valeur, horodatage: recent, source, fraicheur: 'fraiche' });
  const activite = { impression: 'impression', repos: 'au_repos', erreur: 'au_repos' };
  const bobine = (numero, reste) => etat.ace.boitiers[0].emplacements[numero - 1].mesures.quantite_pct = mesure(reste);
  etat.demonstration = true;
  etat.version = 'démo';
  etat.imprimante = selection;
  etat.imprimantes = MACHINES.map(({ id, nom }) => ({ id, nom }));
  etat.parc = { etat: 'disponible', total: MACHINES.length, evenements: [],
    imprimantes: MACHINES.map(({ id, nom, scenario: s }) => ({ id, nom, etat: 'en_ligne', activite: activite[s], horodatage: recent })) };
  if (scenario !== 'impression') {
    for (const cle of SANS_IMPRESSION) delete etat.machine[cle];
    etat.chronologie_impression = [];
    etat.apercu_impression = null;
    Object.assign(etat.machine, { statut: mesure(scenario === 'erreur' ? 'erreur' : 'au_repos'), buse_c: mesure(scenario === 'erreur' ? 41 : 27),
      plateau_c: mesure(scenario === 'erreur' ? 30 : 24), consigne_buse_c: mesure(0), consigne_plateau_c: mesure(0) });
    etat.temperatures_recentes = etat.temperatures_recentes.map(([s]) => [s, 26, 24, 0, 0]);
  }
  if (scenario === 'repos') { bobine(4, 7); etat.alertes_thermiques = []; }
  if (scenario === 'erreur') { bobine(2, 3); etat.machine.erreur_machine = mesure({ code: 10107, tache: false }); }
  if (scenario === 'impression') bobine(4, 5);
  return etat;
}

export const impressionsDemo = (maintenant = Date.now()) => NOMS.map((nom, i) => ({ nom: nom + '.gcode',
  etat: ['terminee', 'terminee', 'arretee', 'terminee'][i % 4], depart: iso(i * 9 + 3, maintenant), minutes: 35 + i * 17, reference: ref(i + 1) }));

export const ficheDemo = (reference, maintenant = Date.now()) => {
  const i = impressionsDemo(maintenant).findIndex((x) => x.reference === reference);
  if (i < 0) return null;
  const { nom, etat, depart, minutes } = impressionsDemo(maintenant)[i];
  return { nom, etat, depart, fin: new Date(Date.parse(depart) + minutes * 60_000).toISOString(), minutes, origine_duree: 'intervalle',
    grammes: 20 + i * 11, apercu: false, complet: true, ...(etat === 'arretee' && { code_erreur: 10107 }) };
};

export function carnetDemo() {
  const evenement = (jour, heures, kg, note) => ({ instant: Date.parse(jour + 'T10:00:00Z') / 1000, jour, heures, kg, note });
  const rappel = (id, nom, unite, intervalle, etat, ecoule, historique = []) => ({ id, nom, unite, intervalle, actif: true, etat, ecoule, historique });
  return { revision: 'd'.repeat(32), aujourdhui: '2026-12-01', cumuls: { heures: 123.5, kg: 4.2 }, a_faire: 2,
    buse: { materiau: 'laiton', diametre: .4, pose: '2026-09-15', heures_usage: 61.5 }, plateau: { type: 'pei_texture', pose: 'origine', heures_usage: 123.5 },
    rappels: [
      rappel('vis-z', 'Vis de l’axe Z', 'jours', 90, 'a_faire', 96, [evenement('2026-08-27', 40, 1.1, 'Graissée (démo).')]),
      rappel('tiges-y', 'Tiges de l’axe Y', 'jours', 30, 'bientot', 26, [evenement('2026-11-05', 102, 3.5, '')]),
      rappel('tiges-x', 'Tiges de l’axe X', 'jours', 30, 'a_jour', 8, [evenement('2026-11-23', 118, 4, '')]),
      rappel('camera', 'Objectif de la caméra', 'jours', 60, 'a_jour', 20, [evenement('2026-11-11', 108, 3.7, '')]),
      rappel('coupe-filament', 'Coupe-filament', 'kg', 3, 'a_faire', 3.4, [evenement('2026-09-01', 42, .8, '')]),
      rappel('buse-nettoyage', 'Buse et chaussette silicone', 'heures', 50, 'a_jour', 18, [evenement('2026-11-20', 105.5, 3.3, '')]),
      rappel('ventilateurs', 'Ventilateurs', 'jours', 30, 'inconnu', null),
      rappel('plaque-nettoyage', 'Plaque d’impression', 'heures', 50, 'a_jour', 12, [evenement('2026-11-26', 111.5, 3.8, '')]),
    ] };
}

export const tendancesDemo = (jours, maintenant = Date.now()) => ({ etat: 'disponible', historique_complet: true, archive_disponible: true,
  jours: Array.from({ length: jours }, (_, i) => ({ jour: new Date(maintenant - i * 86_400_000).toISOString().slice(0, 10),
    impressions: i % 3 === 2 ? 0 : 1 + (i % 2), minutes: i % 3 === 2 ? 0 : 90 + i * 7, durees_connues: i % 3 === 2 ? 0 : 1 + (i % 2),
    temperatures: i % 3 === 2 ? null : [[24, 215], [23, 60]] })) });

export const fileAttenteDemo = (id) => ({ imprimante: id,
  entrees: [NOMS[1], NOMS[2], NOMS[3]].map((nom, i) => ({ reference: ref(i + 60), nom: nom + '.gcode' })) });

// Réponse de démonstration à une lecture de l’Atelier : { statut, corps }, ou null pour une route non couverte.
// `chemin` est la route sans préfixe ni paramètres ; `params` un URLSearchParams.
export function reponseDemo(chemin, params, { selection, maintenant = Date.now() } = {}) {
  const ok = (corps) => ({ statut: 200, corps });
  if (chemin === 'etat') return ok(etatDemo(selection, { maintenant }));
  if (chemin === 'certificats') return ok({ installee_le: iso(24, maintenant), en_cours: false });
  if (chemin === 'commandes/journal') return ok({ journal: [] });
  if (chemin === 'file-attente') return ok(fileAttenteDemo(selection));
  if (chemin === 'historique') return ok({ etat: 'disponible', suite: false, impressions: impressionsDemo(maintenant) });
  if (chemin === 'historique/detail') { const f = ficheDemo(params.get('ref'), maintenant); return f ? ok({ etat: 'disponible', fiche: f }) : { statut: 404, corps: {} }; }
  if (chemin === 'tendances') return ok(tendancesDemo(Number(params.get('jours')) === 30 ? 30 : 7, maintenant));
  if (chemin === 'entretien') return ok(carnetDemo());
  if (chemin === 'notifications') return ok({ etat: 'disponible', source: 'slicer', page: 1, suite: false, non_lus: 0, notifications: [] });
  if (chemin === 'fichiers-cloud') return ok({ etat: 'disponible', suite: false, quota: { utilise: 1_200_000_000, total: 8_000_000_000 },
    dossiers: [{ reference: ref(90), parent: 'racine', nom: 'Démo · Projets' }],
    fichiers: NOMS.map((nom, i) => ({ reference: ref(i + 40), nom: nom + '.gcode', octets: 150_000 + i * 61_000, gcode_associe: true,
      apercu: false, telechargeable: true, ajoute_le: iso(i * 6 + 1, maintenant) })) });
  return null;
}
