// Consignes de l’Atelier 3D (chauffe, ventilation, éclairage, vitesse), séparées du rendu pour être testées sans navigateur.
// Une seule cible par commande, comme l’ordre de projet du constructeur. Aucune borne n’est inventée.

export const ACTION_CHAUFFE = 'chauffer';
export const ACTION_VENTILATION = 'ventiler';
export const ACTION_ECLAIRAGE = 'eclairer';
export const ACTION_VITESSE = 'regler-vitesse';

export const CIBLES_CHAUFFE = {
  buse: { libelle: 'Buse', champLimite: 'target_nozzle_temp', bouton: 'Préchauffer la buse' },
  plateau: { libelle: 'Plateau', champLimite: 'target_hotbed_temp', bouton: 'Préchauffer le plateau' },
};

export const CIBLES_VENTILATION = {
  piece: { libelle: 'Ventilateur de pièce', champLimite: 'fan_speed_pct', bouton: 'Régler le ventilateur de pièce' },
  auxiliaire: { libelle: 'Ventilateur auxiliaire', champLimite: 'aux_fan_speed_pct', bouton: 'Régler le ventilateur auxiliaire' },
  caisson: { libelle: 'Ventilateur de caisson', champLimite: 'box_fan_level', bouton: 'Régler le ventilateur de caisson' },
};

export const CIBLES_ECLAIRAGE = {
  lumiere: { libelle: 'Éclairage', champLimite: 'light_status' },
};

export const CIBLES_VITESSE = {
  mode: { libelle: 'Mode de vitesse', champLimite: 'print_speed_mode' },
};

// Interrupteur : deux boutons à valeur fixe au lieu d’un champ ; l’état affiché vient du relevé MQTT.
export const ETATS_ECLAIRAGE = { allume: 'allumé', eteint: 'éteint' };

// masquerInconnues : un ventilateur jamais relevé n’est pas proposé ; une chauffe sans borne reste
// visible avec « Limite inconnue » pour expliquer pourquoi l’envoi est bloqué.
export const FAMILLES_CONSIGNE = {
  [ACTION_CHAUFFE]: {
    titre: 'Chauffe', nom: 'Chauffe de la buse et du plateau', limites: 'limites_chauffe', unite: '°C',
    saisie: 'CHAUFFER', question: 'Préchauffer ?', valider: 'Préchauffer', resultat: 'chauffe',
    masquerInconnues: false, cibles: CIBLES_CHAUFFE,
  },
  [ACTION_VENTILATION]: {
    titre: 'Ventilation', nom: 'Ventilation de la pièce, auxiliaire et du caisson', limites: 'limites_ventilation', unite: '%',
    saisie: 'VENTILER', question: 'Régler la ventilation ?', valider: 'Régler la ventilation', resultat: 'ventilation',
    masquerInconnues: true, cibles: CIBLES_VENTILATION,
  },
  [ACTION_ECLAIRAGE]: {
    titre: 'Éclairage', nom: 'Éclairage de l’enceinte', limites: 'limites_eclairage', unite: '',
    saisie: 'ÉCLAIRER', question: 'Changer l’éclairage ?', valider: 'Changer l’éclairage', resultat: 'éclairage',
    masquerInconnues: false, cibles: CIBLES_ECLAIRAGE,
    aide: () => 'Éclairage de l’enceinte de la Kobra S1, au repos comme pendant l’impression.',
    interrupteur: [{ valeur: 1, bouton: 'Allumer l’éclairage', etat: 'allumé' }, { valeur: 0, bouton: 'Éteindre l’éclairage', etat: 'éteint' }],
    etatReleve: resultat => ETATS_ECLAIRAGE[resultat?.machine?.eclairage?.valeur] ?? null,
  },
  // Les codes des modes varient selon la machine : chaque bouton prend celui que le projet annonce pour son libellé.
  [ACTION_VITESSE]: {
    titre: 'Vitesse', nom: 'Mode de vitesse de l’impression', limites: 'limites_vitesse', unite: '',
    saisie: 'VITESSE', question: 'Changer la vitesse ?', valider: 'Changer la vitesse', resultat: 'changement de vitesse',
    masquerInconnues: false, cibles: CIBLES_VITESSE, choix: true,
    // Bouton dans l’en-tête de « Ventilation et vitesse », à côté du mode relevé : la ligne Kobra est pleine.
    carte: 'ventilation',
    aide: mode => mode === 'impression' ? 'Modes annoncés par le projet en cours.'
      : 'La vitesse se règle seulement pendant une impression.',
    interrupteur: [{ libelle: 'Silencieux', bouton: 'Mode silencieux', etat: 'silencieux' },
      { libelle: 'Standard', bouton: 'Mode standard', etat: 'standard' }, { libelle: 'Sport', bouton: 'Mode sport', etat: 'sport' }],
    etatReleve: resultat => {
      const libelle = resultat?.machine?.mode_vitesse_libelle?.valeur;
      return typeof libelle === 'string' ? libelle.toLocaleLowerCase('fr') : null;
    },
  },
};

/** Code d’une option : valeur fixe, ou code annoncé par le projet pour son libellé ; null s’il manque. */
export function valeurOption(resultat, option) {
  if (Number.isSafeInteger(option.valeur)) return option.valeur;
  const modes = Array.isArray(resultat?.modes_vitesse) ? resultat.modes_vitesse : [];
  const code = modes.find(mode => mode?.libelle === option.libelle)?.valeur;
  return Number.isSafeInteger(code) ? code : null;
}

/** Libellé de la valeur dans la confirmation : état de l’interrupteur ou nombre avec son unité. */
export function libelleValeur(famille, valeur, nombre, resultat) {
  const choix = famille.interrupteur?.find(option => valeurOption(resultat, option) === valeur);
  return choix ? choix.etat : nombre(valeur, ' ' + famille.unite);
}

/** Mode de consigne accepté par le serveur : repos, ou impression suivie. */
export function modeChauffe(resultat) {
  const statut = resultat?.machine?.statut;
  if (resultat?.commandes_actives !== true || resultat?.etat !== 'disponible' || !resultat?.imprimante ||
      statut?.fraicheur !== 'fraiche') return null;
  if (statut.valeur === 'au_repos') return 'repos';
  if (statut.valeur === 'en_cours' || statut.valeur === 'en_pause') return 'impression';
  return null;
}

/** Paire de bornes annoncée pour la cible de la famille, ou null quand elle manque ou est incohérente. */
export function limiteConsigne(resultat, action, cible) {
  const famille = Object.hasOwn(FAMILLES_CONSIGNE, action) ? FAMILLES_CONSIGNE[action] : null;
  const mode = modeChauffe(resultat);
  if (!famille || !mode || !Object.hasOwn(famille.cibles, cible)) return null;
  const paire = resultat[famille.limites]?.[mode]?.[famille.cibles[cible].champLimite];
  // Liste de codes admis (vitesse) : non vide, entiers distincts.
  if (famille.choix) {
    return Array.isArray(paire) && paire.length > 0 && paire.length <= 16 && paire.every(Number.isSafeInteger) &&
      new Set(paire).size === paire.length ? paire : null;
  }
  return Array.isArray(paire) && paire.length === 2 && paire.every(Number.isSafeInteger) &&
    paire[0] >= 0 && paire[0] <= paire[1] ? paire : null;
}

export const limiteChauffe = (resultat, cible) => limiteConsigne(resultat, ACTION_CHAUFFE, cible);

/** Saisie stricte : chiffres seuls, courte, convertie en entier. */
export function valeurChauffe(texte) {
  const valeur = String(texte ?? '').trim();
  return /^\d{1,3}$/.test(valeur) ? Number(valeur) : null;
}

/** La consigne est possible seulement dans les bornes annoncées, sans valeur inventée. */
export function consignePossible(resultat, cible, valeur, action = ACTION_CHAUFFE) {
  const limite = limiteConsigne(resultat, action, cible);
  if (FAMILLES_CONSIGNE[action]?.choix) return Boolean(limite) && Number.isSafeInteger(valeur) && limite.includes(valeur);
  return Boolean(limite) && Number.isSafeInteger(valeur) && valeur >= limite[0] && valeur <= limite[1];
}
