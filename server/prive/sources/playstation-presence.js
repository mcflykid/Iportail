// Libellés de présence PlayStation communs au lecteur natif et au lecteur PSNAWP.
export const NOM_PLATEFORME = Object.freeze({ PS4: 'PS4', PS5: 'PS5', MOBILE_APP: 'Appli mobile', PSPC: 'PC' });
export const LIBELLE_ETAT = Object.freeze({ online: 'En ligne', offline: 'Hors ligne' });
export const LIBELLE_DISPONIBILITE = Object.freeze({ ...LIBELLE_ETAT, available: 'Disponible', availableToPlay: 'Disponible', unavailable: 'Indisponible' });
// Valeur d’une table fermée : une clé inattendue ne produit jamais de texte.
export const libellePresence = (table, cle) => typeof cle === 'string' && Object.hasOwn(table, cle) ? table[cle] : null;
