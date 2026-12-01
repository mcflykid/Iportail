// Données fictives d’une impression en cours, pour les tests de rendu du résumé de l’Atelier 3D.
// Aucune valeur ne provient d’un compte ou d’une imprimante réels.
export const IMPRIMANTE = 'a'.repeat(32);
// Les horaires suivent l’heure du test : le portail affiche « 14:06 » pour aujourd’hui et la date sinon.
const iso = (minutes, maintenant) => new Date(maintenant + minutes * 60_000).toISOString();

export function etatResume({ alerte = false, maintenant = Date.now() } = {}) {
  const recent = iso(-.3, maintenant), ancien = iso(-24 * 60, maintenant);
  const mesure = (valeur, horodatage = recent, source = 'cloud_mqtt') => ({ valeur, horodatage, source, fraicheur: 'fraiche' });
  const minute = Math.floor(Date.parse(recent) / 1000);
  const bobine = (numero, matiere, couleur, reste, identification) => ({ numero, mesures: {
    occupation: mesure('occupe'), matiere: mesure(matiere), couleurs: mesure([couleur]),
    quantite_pct: mesure(reste), identification: mesure(identification),
  } });
  return {
    etat: 'disponible', profil: 'profil_disponible', compte_associe: true, version: '0.2.33',
    mqtt: 'mqtt_connecte', connexion: { certificats: 'charges', compte: 'session_obtenue', flux: 'actif', dernier_rapport_mqtt: recent },
    commandes_actives: true, camera_disponible: true,
    derniere_actualisation: recent, derniere_lecture: iso(0, maintenant), relecture_s: 30,
    imprimantes: [{ id: IMPRIMANTE, nom: 'Kobra S1 · Atelier' }], imprimante: IMPRIMANTE,
    parc: { etat: 'disponible', total: 1, imprimantes: [
      { id: IMPRIMANTE, nom: 'Kobra S1 · Atelier', etat: 'en_ligne', activite: 'impression', horodatage: recent }], evenements: [] },
    apercu_impression: null,
    chronologie_impression: [mesure('prechauffage', iso(-32, maintenant)), mesure('nivellement', iso(-27, maintenant)),
      mesure('en_cours', iso(-24, maintenant))],
    machine: {
      statut: mesure('en_cours'), buse_c: mesure(214), plateau_c: mesure(60),
      consigne_buse_c: mesure(215), consigne_plateau_c: mesure(60),
      fichier_actif: mesure('Support de casque · PLA.gcode', recent, 'cloud_http'),
      progression_pct: mesure(47), temps_restant_min: mesure(72), temps_ecoule_min: mesure(24),
      fin_estimee: mesure(iso(72, maintenant)), couche_actuelle: mesure(84), couches_total: mesure(180, recent, 'cloud_http'),
      ventilateur_piece_pct: mesure(100), ventilateur_auxiliaire_pct: mesure(40), ventilateur_caisson_pct: mesure(20),
      vitesse_pct: mesure(100, recent, 'projet_cloud'), mode_vitesse: mesure(1), mode_vitesse_libelle: mesure('Standard'),
      impressions_total: mesure(412, recent, 'cloud_http'), impressions_minutes: mesure(74160, recent, 'cloud_http'),
      filament_kg: mesure(38.4, recent, 'cloud_http'),
      ...(alerte && { erreur_machine: mesure({ code: 10107, tache: true }) }),
    },
    alertes_thermiques: alerte ? [{ id: 'episode-fictif-1', zone: 'plateau', type: 'lente', mesure: 52, consigne: 60,
      duree_s: 420, horodatage: recent, source: 'cloud_mqtt' }] : [],
    // Colonnes : seconde, buse, plateau, consigne de buse, consigne du plateau.
    temperatures_recentes: Array.from({ length: 30 }, (_, i) => [minute - (29 - i) * 60,
      Math.min(214, 30 + i * 40), Math.min(60, 25 + i * 12), 215, 60]),
    ace: { boitiers: [{ numero: 1, modele: 'ACE 2 Pro', mesures: {
      temperature_c: mesure(42), humidite_pct: alerte ? { ...mesure(18, ancien, 'cloud_http'), fraicheur: 'ancienne' } : mesure(18),
      sechage: mesure('inactif'), relais: mesure(true), emplacement_charge: mesure(2),
    }, emplacements: [
      bobine(1, 'PLA', '#EBEBEB', 76, { etat: 'exact', id: 'fab-' + '1'.repeat(32), nom: 'PLA Basic', sku: 'FICTIF-PLA-1' }),
      bobine(2, 'PLA', '#265B91', 62, { etat: 'manuel' }),
      bobine(3, 'PETG', '#D68640', 91, { etat: 'exact', id: 'fab-' + '3'.repeat(32), nom: 'PETG Basic', sku: 'FICTIF-PETG-3' }),
      bobine(4, 'PLA', '#38383B', 48, { etat: 'sans_reference' }),
    ] }] },
  };
}
