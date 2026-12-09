import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp } from '/app/barre-app.js';
import { el, jsonGet, svg } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { carteThermique } from './thermique.js';
import { creerAlertesThermiques } from './alertes-thermiques.js';
import { creerTendances } from './tendances.js';
import { creerParc } from './parc.js';
import { creerApercuFichier, lienTelecharger } from './consultation-fichiers.js';
import { creerEnvoiFichier } from './envoi-fichier.js';
import { BROKER, COMPTE, FLUX, MQTT, resumerConnexion, TLS } from './connexion.js';
import { creerEntretien } from './entretien.js';
import { creerRenommage } from './renommage.js';
import { creerDiagnostic } from './diagnostic.js';
import { creerMicrologiciel } from './micrologiciel.js';
import { creerFileAttente } from './file-attente.js';
import { creerCommandes, creerMedia } from './maintenant.js';
import { creerApercuFile } from './apercu-file.js';
import { creerOriginaux } from './originaux.js';
import { creerGestionFichiers } from './gestion-fichiers.js';
import { creerFichiersImprimante } from './fichiers-imprimante.js';
import { creerVisionneuseCamera } from './visionneuse-camera.js';
import { creerCatalogueFilaments } from './filaments.js';
import { FAMILLES_CONSIGNE, consignePossible, libelleValeur, limiteConsigne, modeChauffe, valeurChauffe, valeurOption } from './consignes.js';
import { PROFILS_ACE } from './profils-ace.js';
import { PLAGE_PAR_DEFAUT, PLAGES_HISTORIQUE, rechercherHistorique, TAILLE_PAGE, titreImpression } from './historique.js';
import { complementNonLus, creerNotificationsAnycubic } from './notifications-anycubic.js';

const ACTIONS_CAMERA = { 'ouvrir-camera': 'Démarrage caméra', 'fermer-camera': 'Arrêt caméra' };
const GESTIONS_FICHIER = {
  'renommer-fichier': 'Renommage Cloud', 'deplacer-fichier': 'Déplacement Cloud', 'supprimer-fichier': 'Suppression Cloud',
  'supprimer-fichier-imprimante': 'Suppression sur l’imprimante', 'renommer-imprimante': 'Renommage de l’imprimante',
  'lire-notifications': 'Notifications marquées comme lues', 'effacer-notifications': 'Notifications effacées',
};
const RACINE = '/admin/api/prive/atelier3d/';
const RECUPERER_CERTIFICATS = 'Récupérer les certificats';
const RESULTATS_COMMANDES = {
  en_cours: 'En cours',
  acceptee: 'Reçue par Anycubic',
  rejetee: 'Non envoyée',
  incertaine: 'Résultat incertain',
};
const SOURCES_LANCEMENT = {
  lancer: 'Cloud', 'lancer-interne': 'Stockage interne', 'lancer-usb': 'Clé USB', reimprimer: 'Historique Cloud',
  'lancer-file-attente': 'File d’attente Cloud',
};
const NOMS_LANCEMENT = {
  lancer: 'Lancement Cloud', 'lancer-interne': 'Lancement depuis le stockage interne',
  'lancer-usb': 'Lancement depuis la clé USB', reimprimer: 'Réimpression Cloud',
  'lancer-file-attente': 'Lancement depuis la file d’attente',
};
const ACTIONS_IMPRESSION = {
  pause: { phases: ['en_cours'], bouton: 'Mettre en pause', nom: 'Pause',
    question: 'Mettre l’impression en pause ?', confirmer: 'Confirmer la pause' },
  reprise: { phases: ['en_pause'], bouton: 'Reprendre', nom: 'Reprise',
    question: 'Reprendre l’impression ?', confirmer: 'Confirmer la reprise' },
  arreter: { phases: ['en_cours', 'en_pause', 'prechauffage', 'nivellement'], bouton: 'Arrêter', nom: 'Arrêt',
    question: 'Arrêter l’impression ?', confirmer: 'Confirmer l’arrêt' },
};
const ACTIONS_SECHAGE = {
  secher: { bouton: 'Démarrer le séchage', question: 'Démarrer le séchage ?', nom: 'Séchage ACE',
    saisie: 'SÉCHER', consigne: 'Vérifiez que le boîtier est fermé.', resultat: 'séchage' },
  'arreter-sechage': { bouton: 'Arrêter le séchage', question: 'Arrêter le séchage ?', nom: 'Arrêt du séchage ACE',
    saisie: 'ARRÊTER LE SÉCHAGE', consigne: 'Le cycle de séchage sera interrompu.', resultat: 'fin du séchage' },
};
const ACTIONS_FILAMENT = {
  charger: { bouton: 'Charger le filament', question: 'Charger le filament ?', nom: 'Chargement ACE',
    saisie: 'CHARGER', resultat: 'chargement' },
  decharger: { bouton: 'Décharger le filament', question: 'Décharger le filament ?', nom: 'Déchargement ACE',
    saisie: 'DÉCHARGER', resultat: 'déchargement' },
};
const ACTIONS_RELAIS = {
  'activer-relais': { bouton: 'Activer le remplacement automatique', question: 'Activer le remplacement automatique ?',
    nom: 'Activation du remplacement automatique', saisie: 'ACTIVER',
    consigne: 'L’ACE pourra utiliser une bobine compatible quand le filament est épuisé.',
    resultat: 'mise en service du remplacement automatique' },
  'desactiver-relais': { bouton: 'Désactiver le remplacement automatique', question: 'Désactiver le remplacement automatique ?',
    nom: 'Désactivation du remplacement automatique', saisie: 'DÉSACTIVER',
    consigne: 'L’ACE attendra un remplacement manuel quand le filament est épuisé.',
    resultat: 'désactivation du remplacement automatique' },
};
const MODIFIER_BOBINE = 'modifier-bobine';
const NOMS_CONSIGNE = Object.fromEntries(Object.entries(FAMILLES_CONSIGNE).map(([action, famille]) => [action, famille.titre]));
const ACTIONS_ACE = { ...ACTIONS_SECHAGE, ...ACTIONS_FILAMENT, ...ACTIONS_RELAIS,
  [MODIFIER_BOBINE]: { bouton: 'Configurer la bobine', question: 'Configurer cette bobine ?', nom: 'Configuration ACE',
    saisie: 'CONFIGURER', resultat: 'configuration de la bobine' },
};
const PHASES_FILAMENT = {
  attente: 'En attente d’un rapport de la machine.',
  en_cours: 'Mouvement du filament signalé par la machine.',
  termine: 'Fin du mouvement confirmée par la machine.',
  non_confirme: 'Fin du mouvement non confirmée. Vérifiez le trajet du filament sur la Kobra.',
  repos_retabli: 'Fin du mouvement non confirmée. La machine signale un trajet au repos.',
};
const emplacementAdmis = v => Number.isInteger(v) && v >= 1 && v <= 4;
const ETATS = {
  disponible: 'Catalogue Anycubic accessible.',
  detail_indisponible: 'Le catalogue répond. Le détail de la Kobra est indisponible.',
  compte_absent: 'Associez votre compte Anycubic pour afficher l’atelier.',
  session_refusee: 'Accès Anycubic refusé. Ouvrez Réglages, puis Compte Anycubic.',
  echange_limite: 'Anycubic limite temporairement les connexions.',
  materiel_client_absent: 'Le profil client Anycubic est absent du volume privé.',
  profil_invalide: 'Le profil client Anycubic est invalide.',
  kobra_introuvable: 'Aucune Kobra S1 trouvée dans ce compte.',
  kobra_ambigue: 'Plusieurs Kobra S1 sont disponibles. Choisissez une imprimante dans Réglages.',
  catalogue_refuse_51000: 'Anycubic refuse la lecture du catalogue (51000).',
  catalogue_indisponible: 'Le catalogue Anycubic est indisponible.',
  lecteur_indisponible: 'Le lecteur Cloud est indisponible.',
};
const MACHINE = {
  au_repos: 'Au repos', en_cours: 'Impression en cours', en_pause: 'En pause',
  hors_ligne: 'Hors ligne', erreur: 'Erreur signalée',
  telechargement: 'Téléchargement du fichier', verification: 'Vérification',
  preparation: 'En préparation', prechauffage: 'Préchauffage', nivellement: 'Nivellement',
  tranchage: 'Tranchage', pause_en_cours: 'Mise en pause', reprise_en_cours: 'Reprise en cours',
  arret_en_cours: 'Arrêt en cours', arretee: 'Impression arrêtée', terminee: 'Impression terminée',
};
const IMPRESSIONS = {
  preparation: 'En préparation', en_cours: 'En cours', terminee: 'Terminée', arretee: 'Arrêtée',
};
const ERREURS_HISTORIQUE = {
  selection_indisponible: 'La sélection a changé. Actualisez le Résumé.',
  echange_limite: 'Anycubic limite les lectures. Réessayez dans quelques instants.',
  session_refusee: ETATS.session_refusee,
};
const ACE = {
  inventaire_inconnu: 'Inventaire ACE inconnu.',
  inventaire_invalide: 'Inventaire ACE illisible.',
  kobra_sans_ace: 'Le détail de la Kobra ne signale aucun ACE.',
};
const SOURCES = { cloud_catalogue: 'Catalogue HTTP Cloud', cloud_http: 'HTTP Cloud', cloud_mqtt: 'MQTT',
  projet_cloud: 'Réglage du fichier' };
const FR = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const HEURE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
const HEURE_JOUR = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'medium' });
const JOUR = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short' });
const FIN_HEURE = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short' });
const FIN_DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const FIN_JOUR = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });

function horodatage(valeur, relative = false) {
  const date = valeur && new Date(valeur);
  if (!date || !Number.isFinite(date.getTime())) return 'Heure inconnue';
  const format = relative && JOUR.format(date) === JOUR.format(new Date()) ? HEURE_JOUR : HEURE;
  return el('time', { datetime: valeur, texte: format.format(date) });
}

function tailleFichier(octets) {
  if (!Number.isSafeInteger(octets) || octets < 0) return '';
  const [unite, diviseur] = octets >= 1e9 ? ['Go', 1e9] : octets >= 1e6 ? ['Mo', 1e6]
    : octets >= 1e3 ? ['ko', 1e3] : ['o', 1];
  return FR.format(octets / diviseur) + ' ' + unite;
}

function qualite(mesure) {
  if (!mesure) return 'Non remonté';
  const source = SOURCES[mesure.source];
  const prefixe = { ancienne: 'Ancien relevé · ', archive: 'Dernier relevé avant interruption · ',
    inconnue: 'Fraîcheur inconnue · ' }[mesure.fraicheur] ?? '';
  return [prefixe, source ? source + ' · ' : '', horodatage(mesure.horodatage, true)];
}

const nombre = (valeur, unite) => Number.isFinite(valeur) ? FR.format(valeur) + unite : '—';

function duree(minutes) {
  if (!Number.isFinite(minutes)) return '—';
  const total = Math.round(minutes);
  if (total >= 60) return nombre(Math.floor(total / 60), ' h ') + nombre(total % 60, ' min');
  return nombre(total, ' min');
}

function jauge(tag, valeur, libelle) {
  return el(tag, { max: 100, value: valeur, 'aria-label': libelle });
}

function ligne(nom, mesure, formater, graphique) {
  const valeur = mesure ? formater(mesure.valeur) : '—';
  return el('div', { classe: 'atelier3d-mesure' },
    el('dt', { texte: nom }), el('dd', { 'data-fraicheur': mesure?.fraicheur ?? 'absente' },
      el('strong', {}, valeur), graphique, el('small', {}, qualite(mesure))));
}

function carteMachine(mesures = {}, nom = 'Kobra S1', reglages = []) {
  // Une seule ligne de boutons : chaque réglage s’ouvre dans sa feuille pour garder le Résumé sur un écran.
  const actions = reglages.filter(Boolean);
  return el('section', { classe: 'atelier3d-carte', 'aria-labelledby': 'atelier3d-kobra' },
    el('h2', { id: 'atelier3d-kobra', texte: nom }),
    el('dl', { classe: 'atelier3d-chaleur' }, ligne('Buse', mesures.buse_c, v => nombre(v, ' °C')),
      ligne('Plateau', mesures.plateau_c, v => nombre(v, ' °C')),
      mesures.consigne_buse_c && ligne('Consigne de buse', mesures.consigne_buse_c, v => nombre(v, ' °C')),
      mesures.consigne_plateau_c && ligne('Consigne du plateau', mesures.consigne_plateau_c, v => nombre(v, ' °C'))),
    actions.length ? el('div', { classe: 'atelier3d-actions atelier3d-reglages-machine' }, ...actions) : null);
}

// Fin estimée courte pour tenir dans le bandeau : « 16:58 », « demain 00:42 », puis « 03/12 09:15 ».
// La date complète reste dans l’infobulle et dans l’attribut datetime.
function finEstimee(valeur) {
  const date = valeur && new Date(valeur);
  if (!date || !Number.isFinite(date.getTime())) return '—';
  const aujourdhui = new Date(), demain = new Date(aujourdhui);
  demain.setDate(demain.getDate() + 1);
  const heure = FIN_HEURE.format(date);
  const texte = JOUR.format(date) === JOUR.format(aujourdhui) ? heure
    : JOUR.format(date) === JOUR.format(demain) ? 'demain ' + heure : FIN_JOUR.format(date) + ' ' + heure;
  return el('time', { datetime: valeur, texte, title: FIN_DATE.format(date) });
}

function miniatureImpression(reference) {
  if (typeof reference !== 'string' || !/^[a-f0-9]{32}$/.test(reference)) return null;
  const image = el('img', { classe: 'atelier3d-apercu-impression', alt: 'Aperçu du fichier d’impression', loading: 'lazy',
    width: 112, height: 112, src: RACINE + 'apercu-impression?' + new URLSearchParams({ ref: reference }) });
  image.addEventListener('error', () => image.remove(), { once: true });
  return image;
}

// Bandeau d’impression du résumé : état, fichier, progression et durées, toujours au-dessus de la grille.
// Les commandes d’impression, persistantes, sont rangées à côté par ouvrirApp().
function infosImpression(mesures = {}, apercu, archive) {
  const progression = mesures.progression_pct;
  const fin = !archive && !['en_pause', 'pause_en_cours', 'arret_en_cours'].includes(mesures.statut?.valeur)
    ? mesures.fin_estimee : null;
  const image = archive ? null : miniatureImpression(apercu);
  return el('div', { classe: 'atelier3d-infos-impression' },
    el('h2', { id: 'atelier3d-impression-active', classe: 'sr-only', texte: 'Impression suivie' }), image,
    el('dl', {},
      mesures.fichier_actif && ligne('Fichier', mesures.fichier_actif, v => el('bdi', { texte: v, title: v })),
      ligne('État', mesures.statut, v => MACHINE[v] ?? '—'),
      progression ? ligne('Progression', progression, v => nombre(v, ' %'),
        jauge('progress', progression.valeur, 'Progression de l’impression')) : null,
      mesures.couche_actuelle && ligne('Couche actuelle', mesures.couche_actuelle, v => nombre(v, '')),
      mesures.couches_total && ligne('Nombre de couches', mesures.couches_total, v => nombre(v, '')),
      mesures.temps_restant_min && ligne('Temps restant estimé', mesures.temps_restant_min, duree),
      mesures.temps_ecoule_min && ligne('Temps écoulé', mesures.temps_ecoule_min, duree),
      fin && ligne('Fin estimée', fin, finEstimee)));
}

function carteChronologie(chronologie = []) {
  const phases = chronologie.filter(phase => Object.hasOwn(MACHINE, phase.valeur)).slice(-8);
  if (!phases.length) return null;
  return el('section', { classe: 'atelier3d-carte atelier3d-chronologie', 'aria-labelledby': 'atelier3d-chronologie' },
    el('h2', { id: 'atelier3d-chronologie', texte: 'Chronologie' }),
    el('ol', { classe: 'atelier3d-impressions' }, phases.map(phase => el('li', {},
      el('span', { texte: MACHINE[phase.valeur] }), horodatage(phase.horodatage, true)))));
}

function carteVentilation(mesures = {}, action = null) {
  const champs = [
    ['ventilateur_piece_pct', 'Ventilateur de pièce', ' %'],
    ['ventilateur_auxiliaire_pct', 'Ventilateur auxiliaire', ' %'],
    ['ventilateur_caisson_pct', 'Ventilateur de caisson', ' %'],
    ['vitesse_pct', 'Vitesse d’impression', ' %'],
    ['mode_vitesse_libelle', 'Mode de vitesse', null],
  ];
  const lignes = champs.filter(([champ]) => mesures[champ])
    .map(([champ, libelle, unite]) => ligne(libelle, mesures[champ], v => unite === null ? v : nombre(v, unite)));
  if (!lignes.length) return null;
  return el('section', { classe: 'atelier3d-carte atelier3d-ventilation' + (action ? ' atelier3d-ventilation-reglable' : ''),
    'aria-labelledby': 'atelier3d-ventilation' },
  el('h2', { id: 'atelier3d-ventilation', texte: 'Ventilation et vitesse' }), action, el('dl', {}, lignes));
}

function carteStatistiques(mesures = {}, action) {
  return el('section', { classe: 'atelier3d-carte atelier3d-statistiques', 'aria-labelledby': 'atelier3d-stats' },
    el('h2', { id: 'atelier3d-stats', texte: 'Statistiques de la Kobra' }),
    el('dl', {},
      ligne('Impressions', mesures.impressions_total, v => nombre(v, '')),
      ligne('Temps d’impression', mesures.impressions_minutes, duree),
      ligne('Filament utilisé', mesures.filament_kg, v => v < 1 ? nombre(v * 1000, ' g') : nombre(v, ' kg'))), action);
}

function carteAce(ace = {}, catalogue) {
  const boitiers = ace.boitiers ?? [];
  return el('section', { classe: 'atelier3d-carte', 'aria-labelledby': 'atelier3d-ace' },
    el('h2', { id: 'atelier3d-ace', texte: 'ACE et filaments' }),
    catalogue.bouton,
    boitiers.length ? boitiers.map(({ modele, mesures, emplacements, numero }) => {
      return el('div', { classe: 'atelier3d-boitier' },
        el('h3', { texte: (modele ?? 'ACE · modèle non confirmé') + ' · Boîtier ' + numero }),
        el('dl', {}, ligne('Température', mesures.temperature_c, v => nombre(v, ' °C')),
          ligne('Humidité', mesures.humidite_pct, v => nombre(v, ' %')),
          ligne('Séchage', mesures.sechage, v => v === 'en_cours' ? 'En cours' : 'Inactif'),
          ligne('Remplacement automatique', mesures.relais, v => v === true ? 'Activé' : v === false ? 'Désactivé' : '—'),
          ligne('Filament chargé', mesures.emplacement_charge, v => v === 0 ? 'Aucun' : 'Emplacement ' + v)),
        emplacements?.length
          ? el('ul', { classe: 'atelier3d-emplacements' }, emplacements.map(emplacement =>
            carteBobine(emplacement, catalogue.ouvrir, mesures.emplacement_charge?.valeur === emplacement.numero)))
          : el('p', {}, mesures.emplacements ? 'Aucun emplacement signalé · ' : '', qualite(mesures.emplacements)));
    }) : el('p', { texte: ACE[ace.etat] ?? ACE.inventaire_inconnu }));
}

// Nom approché d’une couleur déclarée, pour ne pas confier l’information au seul nuancier.
function nomCouleur(hex) {
  if (!/^#[0-9A-F]{6}$/i.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (s < .15 || d < .08) return l > .85 ? 'Blanc' : l > .6 ? 'Gris clair' : l > .3 ? 'Gris' : 'Noir';
  const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  if (h >= 15 && h < 45 && l < .35) return 'Marron';
  return h < 15 || h >= 340 ? 'Rouge' : h < 45 ? 'Orange' : h < 70 ? 'Jaune' : h < 165 ? 'Vert'
    : h < 195 ? 'Turquoise' : h < 255 ? 'Bleu' : h < 290 ? 'Violet' : 'Rose';
}

// Pictogrammes des actions de fichier (tracés maison, trait de 2 px comme la barre d’app).
const TRACES_ACTIONS = {
  apercu: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  telecharger: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
  gerer: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  imprimer: ['M7 9V4h10v5', 'M6 18H4v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7h-2', 'M7 14h10v6H7z'],
  file: ['M4 6h11', 'M4 12h11', 'M4 18h7', 'M18 15v6', 'M15 18h6'],
};

// Une action de fichier devient un pictogramme de 44 px : son libellé visible passe en infobulle et reste
// dans le document ; son nom accessible complet (« Gérer … », « Télécharger … ») ne change pas.
function pictogrammer(action, nom) {
  const libelle = action.textContent;
  action.title = libelle;
  action.classList.add('atelier3d-action-icone');
  action.replaceChildren(svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: 'atelier3d-icone-action' },
    TRACES_ACTIONS[nom].map(d => svg('path', { d }))), el('span', { classe: 'atelier3d-libelle-action', texte: libelle }));
  return action;
}

function nuancier(couleurs = []) {
  return el('span', { classe: 'atelier3d-nuancier', 'aria-hidden': 'true' }, couleurs.map(couleur => {
    const pastille = el('span', {});
    if (/^#[0-9A-F]{6}$/.test(couleur)) pastille.style.backgroundColor = couleur;
    return pastille;
  }));
}

// Une valeur que la tuile tronque garde son texte entier en infobulle.
function avecTitre(ligneMesure) {
  const valeur = ligneMesure.querySelector('dd > strong');
  if (valeur) valeur.title = valeur.textContent;
  return ligneMesure;
}

// Tuile de bobine du résumé : la pastille reprend la couleur déclarée, la bobine chargée est signalée.
function carteBobine({ numero, mesures }, ouvrirFiche, chargee = false) {
  const { occupation, matiere, couleurs, quantite_pct: restant, quantite_non_qualifiee: nonQualifiee } = mesures;
  const identification = mesures.identification;
  const fiche = identification?.valeur;
  const libelles = { manuel: 'Réglage manuel', sans_reference: 'RFID sans référence',
    inconnu: 'RFID sans fiche associée', ambigu: 'RFID associé à plusieurs fiches' };
  const lien = fiche?.etat === 'exact' ? el('button', { type: 'button', texte: 'Fiche', 'aria-label': 'Voir la fiche ' + fiche.nom,
    title: 'Voir la fiche ' + fiche.nom, onclick: event => ouvrirFiche(fiche.id, event.currentTarget) }) : null;
  return el('li', { classe: chargee ? 'atelier3d-bobine-chargee' : null },
    el('h4', {}, el('span', { classe: 'atelier3d-mot-emplacement', texte: 'Emplacement ' }), String(numero)),
    chargee ? el('span', { classe: 'atelier3d-badge-chargee', texte: 'Chargée' }) : null,
    el('dl', {}, occupation?.valeur === 'vide' ? ligne('État', occupation, () => 'Vide') : [
      ligne('Matière', matiere, v => v),
      ligne('Couleur', couleurs, v => v.join(' · '), couleurs && [nuancier(couleurs.valeur),
        el('span', { classe: 'atelier3d-nom-couleur', texte: couleurs.valeur.map(nomCouleur).filter(Boolean).join(' · ') })]),
      ligne('Restant', restant ?? nonQualifiee, () => restant ? nombre(restant.valeur, ' %') : 'Non qualifié',
        restant && jauge('meter', restant.valeur, 'Filament restant, emplacement ' + numero)),
      identification && avecTitre(ligne('Identification', identification, v => v.etat === 'exact'
        ? ['RFID', v.nom, v.sku].filter(Boolean).join(' · ') : libelles[v.etat])),
    ]), lien);
}

export function ouvrirApp({ source, autorise }) {
  if (!autorise()) return null;
  if (restaurerFenetre('atelier3d')) return document.querySelector('.atelier3d-fenetre');
  // Déjà ouverte : une seconde instance doublerait l’aperçu de la file et ses lectures (#574).
  const ouverte = document.querySelector('dialog.atelier3d-fenetre[open]');
  if (ouverte) return ouverte;
  const dialogue = el('dialog', { classe: 'atelier3d-fenetre', 'aria-labelledby': 'atelier3d-titre' });
  const actualiser = el('button', { type: 'button', texte: 'Actualiser' });
  const actualiserSuivi = actionBarre('Actualiser', 'actualiser');
  const parc = creerParc(horodatage, ouvrirDepuisParc);
  const boutonsActualiser = [actualiser, actualiserSuivi, parc.actualiser];
  const boutonParc = el('button', { type: 'button', texte: 'Parc', 'aria-controls': parc.element.id });
  const boutonReglages = el('button', { type: 'button', texte: 'Réglages', 'aria-controls': 'atelier3d-reglages' });
  const boutonHistorique = el('button', { type: 'button', texte: 'Historique', 'aria-controls': 'atelier3d-historique' });
  const boutonFichiers = el('button', { type: 'button', texte: 'Fichiers', 'aria-controls': 'atelier3d-fichiers' });
  const boutonEntretien = el('button', { type: 'button', texte: 'Entretien', 'aria-controls': 'atelier3d-entretien' });
  const retourSuivi = el('button', { type: 'button', texte: 'Maintenant', 'aria-controls': 'atelier3d-suivi', 'aria-pressed': 'true' });
  // Barre d’app commune (#431), variante à contrôle segmenté comme le Calendrier : les rubriques au centre, toujours
  // sur une ligne ; « Atelier 3D » reste le nom de la fenêtre pour les lecteurs d’écran.
  const titre = el('h1', { id: 'atelier3d-titre', classe: 'sr-only', texte: 'Atelier 3D' });
  const segments = el('div', { classe: 'atelier3d-segments verre-reflet', role: 'group', 'aria-label': 'Rubriques de l’Atelier 3D' },
    retourSuivi, boutonFichiers, boutonHistorique, boutonEntretien, boutonParc, boutonReglages);
  // Une réponse marquée « demonstration » vient d’un jeu de données fictives : la barre le dit en permanence.
  const pastilleDemo = el('span', { classe: 'atelier3d-demonstration', role: 'note', hidden: true, texte: 'Démonstration',
    title: 'Données fictives : aucune imprimante réelle' });
  const barre = equiperBarreApp(el('header', { classe: 'atelier3d-entete' }, titre), { centre: segments, fin: [pastilleDemo, actualiserSuivi] });
  const statut = el('p', { role: 'status', tabindex: '-1', classe: 'atelier3d-statut', texte: 'Lecture du Cloud Anycubic…' });
  // Résumé : trois zones persistantes ; seules les cartes de mesures sont reconstruites à chaque lecture,
  // pour ne pas déplacer le focus posé sur une commande, la caméra ou le journal.
  const infosBandeau = el('div', { classe: 'atelier3d-infos-impression' });
  const zoneChronologie = el('div', { classe: 'atelier3d-zone-chronologie' });
  const colonneMachine = el('div', { classe: 'atelier3d-colonne atelier3d-colonne-machine' });
  const zoneAce = el('div', { classe: 'atelier3d-zone-ace' });
  const zoneStatistiques = el('div', { classe: 'atelier3d-zone-statistiques' });
  const apercuFile = creerApercuFile(() => gererFile(), () => !suivi.hidden && corps.scrollHeight > corps.clientHeight + 1 &&
    getComputedStyle(grille).gridTemplateColumns.split(' ').length > 1);
  const colonneAce = el('div', { classe: 'atelier3d-colonne atelier3d-colonne-ace' }, zoneAce, apercuFile.element);
  const alerteMachine = el('section', { classe: 'atelier3d-carte atelier3d-alerte-machine',
    'aria-labelledby': 'atelier3d-alerte-titre', hidden: true });
  const provenanceAlerte = el('p');
  const alertesThermiques = creerAlertesThermiques(actualiserSuivi, nombre, duree, horodatage);
  let alerteAffichee = null, alerteMasquee = null;
  const retour = el('p', { role: 'status' });
  const statutCompte = el('p', { texte: 'Vérification du compte…' });
  const email = el('input', { type: 'email', required: true, autocomplete: 'username', maxlength: 320 });
  const password = el('input', { type: 'password', required: true, autocomplete: 'current-password', maxlength: 512 });
  const enregistrer = el('button', { type: 'submit', texte: 'Associer le compte', disabled: true });
  const reconnecter = el('button', { type: 'button', texte: 'Reconnecter le compte', hidden: true, disabled: true });
  const dissocier = el('button', { type: 'button', texte: 'Dissocier le compte', 'aria-haspopup': 'dialog', hidden: true });
  const titreDissociation = el('h1', { id: 'atelier3d-titre-dissociation', texte: 'Dissocier le compte Anycubic' });
  const effetsDissociation = el('p', { id: 'atelier3d-effets-dissociation',
    texte: 'Iportail arrêtera les flux Anycubic et supprimera les accès enregistrés. Les données locales et les certificats MQTT seront conservés.' });
  const saisieDissociation = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: 'false', maxlength: 9 });
  const confirmerDissociation = el('button', { type: 'submit', value: 'dissocier', texte: 'Dissocier', disabled: true });
  const confirmationCompte = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte',
    'aria-labelledby': titreDissociation.id, 'aria-describedby': effetsDissociation.id },
  titreDissociation, effetsDissociation, el('form', { method: 'dialog' },
    el('div', { classe: 'atelier3d-saisie-arret' }, el('label', {}, 'Saisissez DISSOCIER', saisieDissociation)),
    el('div', { classe: 'atelier3d-actions' },
      el('button', { type: 'submit', value: 'annuler', autofocus: true, texte: 'Annuler' }), confirmerDissociation)));
  const formulaire = el('form', { method: 'post' }, el('label', {}, 'Adresse e-mail', email),
    el('label', {}, 'Mot de passe Anycubic', password), enregistrer);
  const compte = el('details', { classe: 'atelier3d-carte' }, el('summary', { texte: 'Compte Anycubic' }),
    statutCompte, reconnecter, dissocier,
    el('p', { texte: 'Iportail conserve les identifiants Anycubic dans son volume privé pour renouveler la session.' }),
    formulaire, retour);
  const boutonCertificatsSuivi = el('button', { type: 'button', classe: 'atelier3d-certificats-action',
    texte: RECUPERER_CERTIFICATS, hidden: true });
  const retourCertificatsSuivi = el('span', { role: 'status' });
  const suiviCertificats = el('div', { classe: 'atelier3d-certificats-suivi' }, retourCertificatsSuivi, boutonCertificatsSuivi);
  const boutonsCommande = Object.fromEntries(Object.entries(ACTIONS_IMPRESSION).map(([action, spec]) =>
    [action, el('button', { type: 'button', texte: spec.bouton, 'aria-haspopup': 'dialog', 'data-action': action })]));
  const retourCommande = el('span', { role: 'status' });
  const listeCommandes = el('ul', { classe: 'atelier3d-impressions' });
  const etatJournal = el('p', { role: 'status' });
  const journal = el('details', {}, el('summary', { texte: 'Journal des commandes' }), etatJournal, listeCommandes);
  const commandes = el('section', { classe: 'atelier3d-commandes', 'aria-label': 'Commandes', hidden: true },
    el('div', { classe: 'atelier3d-actions atelier3d-pilotage' }, ...Object.values(boutonsCommande), retourCommande));
  const boutonCamera = el('button', { type: 'button', texte: 'Afficher la caméra',
    hidden: true, 'aria-haspopup': 'dialog' });
  const camera = creerVisionneuseCamera({ integree: true,
    autorise: imprimante => visible && !suivi.hidden && autorise() && dernier?.imprimante === imprimante &&
      dernier.camera_disponible === true,
    surCommande: () => void chargerJournal(),
  });
  boutonCamera.addEventListener('click', () => camera.ouvrir(dernier?.imprimante, boutonCamera));
  const consigneCamera = el('p', { texte: 'Caméra indisponible pour cette imprimante.' });
  const tuileCamera = el('section', { classe: 'atelier3d-tuile-camera', 'aria-label': 'Caméra' },
    consigneCamera, camera.zone);
  // Grande carte : l’image (aperçu ou caméra), la progression, puis Pause et Arrêter.
  const media = creerMedia({ tuileCamera, boutonCamera, camera });
  const bandeau = el('section', { classe: 'atelier3d-bandeau', 'aria-labelledby': 'atelier3d-impression-active' },
    media.element, infosBandeau, commandes);
  const boutonSechage = el('button', { type: 'button', 'aria-haspopup': 'dialog', hidden: true });
  const boutonRelais = el('button', { type: 'button', 'aria-haspopup': 'dialog', hidden: true });
  const retourSechage = el('p', { role: 'status', hidden: true });
  const choixBobine = el('select', { id: 'atelier3d-choix-bobine' });
  const boutonCharger = el('button', { type: 'button', 'aria-haspopup': 'dialog', disabled: true,
    texte: ACTIONS_FILAMENT.charger.bouton });
  const boutonDecharger = el('button', { type: 'button', 'aria-haspopup': 'dialog', hidden: true,
    texte: ACTIONS_FILAMENT.decharger.bouton });
  const choixChargement = el('div', { classe: 'atelier3d-choix-bobine', hidden: true },
    el('label', { for: choixBobine.id, texte: 'Bobine à charger' }), choixBobine, boutonCharger);
  const emplacementConfiguration = el('select', { id: 'atelier3d-configuration-emplacement' });
  const profilConfiguration = el('select', { id: 'atelier3d-configuration-profil' },
    el('option', { value: '', texte: 'Choisir un profil', disabled: true, selected: true }),
    ...Object.entries(PROFILS_ACE).map(([value, profil]) => el('option', { value, texte: profil.nom })));
  const boutonConfiguration = el('button', { type: 'button', texte: ACTIONS_ACE[MODIFIER_BOBINE].bouton,
    disabled: true, 'aria-haspopup': 'dialog' });
  const configurationAce = el('details', { hidden: true },
    el('summary', { texte: 'Configurer un emplacement' }),
    el('div', { classe: 'atelier3d-choix-bobine' },
      el('label', { for: emplacementConfiguration.id, texte: 'Emplacement sans RFID' }), emplacementConfiguration,
      el('label', { for: profilConfiguration.id, texte: 'Profil de la bobine' }), profilConfiguration, boutonConfiguration));
  const etatFilament = el('p', { role: 'status' });
  // Réglages machine de la carte Kobra : un bouton par famille, chacun ouvre sa feuille (une ligne au plus).
  const consignes = Object.fromEntries(Object.entries(FAMILLES_CONSIGNE).map(([action, famille]) => {
    const prefixe = 'atelier3d-' + action;
    // Chaque cible porte ses boutons et la façon de lire leur valeur : champ saisi, ou valeur fixe d’interrupteur.
    const cibles = Object.fromEntries(Object.entries(famille.cibles).map(([cible, spec]) => {
      if (famille.interrupteur) {
        const etat = el('p', { id: prefixe + '-' + cible + '-etat' });
        const boutons = famille.interrupteur.map(option => ({ option, valeur: (resultat = dernier) => valeurOption(resultat, option),
          bouton: el('button', { type: 'button', texte: option.bouton, 'aria-haspopup': 'dialog', 'aria-describedby': etat.id, disabled: true }) }));
        const ligne = el('div', {}, etat, el('div', { classe: 'atelier3d-actions' }, ...boutons.map(({ bouton }) => bouton)));
        return [cible, { champ: null, etat, boutons, ligne }];
      }
      const champ = el('input', { type: 'number', inputmode: 'numeric', step: '1', min: '0', id: prefixe + '-' + cible, disabled: true });
      const bouton = el('button', { type: 'button', texte: spec.bouton, 'aria-haspopup': 'dialog', disabled: true });
      const ligne = el('div', { classe: 'atelier3d-choix-bobine' },
        el('label', { for: champ.id, texte: spec.libelle + ' (' + famille.unite + ')' }), champ, bouton);
      return [cible, { champ, etat: null, boutons: [{ bouton, valeur: () => valeurChauffe(champ.value) }], ligne }];
    }));
    const retour = el('p', { role: 'status' });
    const aide = el('p', { id: prefixe + '-aide' });
    // Le nom accessible complet commence par le libellé visible ; l’infobulle le reprend.
    const ouvrir = el('button', { type: 'button', texte: famille.titre, 'aria-haspopup': 'dialog', hidden: true,
      'aria-label': famille.nom, title: famille.nom });
    const terminer = el('button', { type: 'button', texte: 'Terminé' });
    const feuille = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-consigne',
      'aria-labelledby': prefixe + '-titre', 'aria-describedby': aide.id },
    el('header', {}, el('h2', { id: prefixe + '-titre', texte: famille.titre }), terminer), aide,
    ...Object.values(cibles).map(({ ligne }) => ligne), retour);
    terminer.addEventListener('click', () => feuille.close());
    return [action, { action, famille, cibles, retour, aide, ouvrir, feuille }];
  }));
  const ouverturesConsigne = Object.values(consignes).map(({ ouvrir }) => ouvrir);
  const reglagesMachine = Object.values(consignes).filter(({ famille }) => !famille.carte).map(({ ouvrir }) => ouvrir);
  const reglageVitesse = Object.values(consignes).find(({ famille }) => famille.carte === 'ventilation')?.ouvrir ?? null;
  const pilotageAce = el('div', {}, el('div', { classe: 'atelier3d-actions' }, boutonSechage, boutonDecharger, boutonRelais),
    choixChargement, configurationAce, retourSechage, etatFilament);
  // La provenance de chaque mesure reste lue par les lecteurs d’écran ; ce bouton de Réglages › Avancé l’affiche
  // pour tous, au toucher comme au clavier, dans Maintenant et dans les mesures de l’Historique.
  const boutonProvenance = el('button', { type: 'button', classe: 'atelier3d-bouton-provenance',
    texte: 'Afficher la provenance des mesures', 'aria-pressed': 'false' });
  const zoneThermique = el('div', { classe: 'atelier3d-zone-thermique' });
  // Maintenant : la grande carte à gauche ; la Kobra, le filament et la file à droite. Le message d’état
  // n’apparaît qu’en cas de lecture ou de problème ; courbes, chronologie et statistiques vont dans l’Historique.
  const commandesKobra = creerCommandes();
  const grille = el('div', { classe: 'atelier3d-grille', 'aria-busy': 'true' }, bandeau,
    el('div', { classe: 'atelier3d-colonne atelier3d-colonne-droite' }, colonneMachine, colonneAce));
  // Les alertes s’affichent en tête de la grande carte : l’image y rétrécit pour leur faire place, sans faire défiler l’écran.
  bandeau.prepend(alerteMachine, alertesThermiques.element);
  const suivi = el('div', { id: 'atelier3d-suivi' }, statut, suiviCertificats, grille);
  boutonProvenance.addEventListener('click', () => {
    const affichee = boutonProvenance.getAttribute('aria-pressed') !== 'true';
    boutonProvenance.setAttribute('aria-pressed', String(affichee));
    for (const zone of [corps, commandesKobra.feuille]) zone.classList.toggle('atelier3d-provenance-visible', affichee);
  });
  const titreConfirmation = el('h1', { id: 'atelier3d-titre-commande' });
  const nomCommande = el('p', { id: 'atelier3d-cible-commande' });
  const confirmer = el('button', { type: 'submit', value: 'confirmer' });
  const saisieArret = el('input', { id: 'atelier3d-saisie-arret', type: 'text',
    autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 32 });
  const libelleSaisie = el('label', { for: saisieArret.id });
  const etapeArret = el('div', { classe: 'atelier3d-saisie-arret', hidden: true }, libelleSaisie, saisieArret);
  let saisieAttendue;
  const plateauDegage = el('input', { type: 'checkbox' });
  const resumeLancement = el('ul', { classe: 'atelier3d-impressions' });
  const etapeLancement = el('div', { hidden: true }, resumeLancement,
    el('label', { classe: 'atelier3d-confirmation-plateau' }, plateauDegage, 'Le plateau est dégagé et les bobines indiquées sont prêtes.'));
  const formulaireCommande = el('form', { method: 'dialog' }, etapeLancement, etapeArret,
    el('div', { classe: 'atelier3d-actions' },
      el('button', { type: 'submit', value: 'annuler', autofocus: true, texte: 'Annuler' }), confirmer));
  const confirmation = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte',
    'aria-labelledby': titreConfirmation.id, 'aria-describedby': nomCommande.id }, titreConfirmation, nomCommande,
    formulaireCommande);
  function actualiserConfirmation() {
    confirmer.disabled = (!etapeArret.hidden && saisieArret.value !== saisieAttendue) ||
      (!etapeLancement.hidden && !plateauDegage.checked);
  }
  saisieArret.addEventListener('input', actualiserConfirmation);
  plateauDegage.addEventListener('change', actualiserConfirmation);
  saisieArret.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!confirmer.disabled) formulaireCommande.requestSubmit(confirmer);
  });
  formulaireCommande.addEventListener('submit', event => {
    if (!etapeArret.hidden && event.submitter !== confirmer) {
      if (event.submitter?.value !== 'annuler') event.preventDefault();
    } else if (event.submitter === confirmer && confirmer.disabled) event.preventDefault();
  });
  const titreHistorique = el('h2', { id: 'atelier3d-titre-historique', tabindex: '-1', texte: 'Historique des impressions' });
  const statutHistorique = el('p', { role: 'status' });
  const liste = el('ul', { classe: 'atelier3d-impressions' });
  const recherche = el('input', { type: 'search', placeholder: 'Ex. cube', maxlength: 120 });
  const filtre = el('select', { id: 'atelier3d-filtre-etat' },
    el('option', { value: '', texte: 'Tous les états' }),
    ...Object.entries(IMPRESSIONS).map(([value, texte]) => el('option', { value, texte })),
    el('option', { value: 'inconnu', texte: 'État non renseigné' }));
  const plage = el('select', { id: 'atelier3d-plage-historique' },
    ...PLAGES_HISTORIQUE.map(value => el('option', { value, texte: value + ' dernières fiches' })));
  plage.value = String(PLAGE_PAR_DEFAUT);
  const lancerRecherche = el('button', { type: 'submit', texte: 'Rechercher' });
  const effacerRecherche = el('button', { type: 'button', texte: 'Effacer les filtres', hidden: true });
  const filtres = el('form', { classe: 'atelier3d-filtres', 'aria-label': 'Recherche dans l’historique' },
    el('label', {}, 'Nom du fichier', recherche),
    el('div', {}, el('label', { for: filtre.id, texte: 'État' }), filtre),
    el('div', {}, el('label', { for: plage.id, texte: 'Plage de recherche' }), plage),
    el('div', { classe: 'atelier3d-actions atelier3d-actions-recherche' }, lancerRecherche, effacerRecherche));
  const zoneRecherche = el('search', { hidden: true }, filtres);
  const precedent = el('button', { type: 'button', texte: 'Précédente' });
  const suivant = el('button', { type: 'button', texte: 'Suivante' });
  const relireHistorique = el('button', { type: 'button', texte: 'Actualiser' });
  // Boîte de notifications du compte (#227) : seconde vue de l’Historique, sans rubrique supplémentaire.
  const pastilleNotifications = el('span', { classe: 'atelier3d-pastille', 'aria-hidden': 'true', hidden: true });
  const voirImpressions = el('button', { type: 'button', texte: 'Impressions', 'aria-pressed': 'true',
    'aria-controls': 'atelier3d-historique-impressions' });
  const voirNotifications = el('button', { type: 'button', 'aria-pressed': 'false', 'aria-controls': 'atelier3d-historique-notifications' },
    'Notifications', pastilleNotifications);
  const boiteNotifications = creerNotificationsAnycubic(() => visible && autorise() && dernier?.commandes_actives === true,
    nonLus => {
      pastilleNotifications.textContent = Number.isSafeInteger(nonLus) && nonLus > 0 ? String(Math.min(nonLus, 99)) + (nonLus > 99 ? '+' : '') : '';
      pastilleNotifications.hidden = !pastilleNotifications.textContent;
      // Nom accessible complet : le texte visible en tête, la pastille visuelle restant masquée.
      if (pastilleNotifications.hidden) voirNotifications.removeAttribute('aria-label');
      else voirNotifications.setAttribute('aria-label', 'Notifications' + complementNonLus(nonLus));
    }, () => (visible && autorise() && dernier?.imprimante) || null);
  const vueImpressions = el('div', { id: 'atelier3d-historique-impressions' }, statutHistorique,
    zoneRecherche, el('div', { classe: 'atelier3d-actions atelier3d-pagination' }, precedent, suivant, relireHistorique), liste);
  const vueNotifications = el('div', { id: 'atelier3d-historique-notifications', hidden: true }, boiteNotifications.element);
  const voirMesures = el('button', { type: 'button', texte: 'Mesures', 'aria-pressed': 'false', 'aria-controls': 'atelier3d-historique-mesures' });
  const vueMesures = el('div', { id: 'atelier3d-historique-mesures', hidden: true }, zoneChronologie, zoneThermique, zoneStatistiques);
  const historique = el('section', { id: 'atelier3d-historique', 'aria-labelledby': titreHistorique.id, hidden: true },
    titreHistorique, el('div', { classe: 'atelier3d-bascule-historique', role: 'group', 'aria-label': 'Contenu de l’historique' },
      voirImpressions, voirNotifications, voirMesures), vueImpressions, vueNotifications, vueMesures);
  const titreFiche = el('h2', { id: 'atelier3d-titre-fiche' });
  const etatFiche = el('p', { role: 'status' });
  const contenuFiche = el('div', {});
  const originaux = creerOriginaux(() => autorise() && dernier?.commandes_actives === true);
  const fermerFiche = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const dialogueFiche = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-fiche-historique',
    'aria-labelledby': titreFiche.id }, titreFiche, etatFiche, contenuFiche, originaux.element,
    el('div', { classe: 'atelier3d-actions' }, fermerFiche));
  const apercuFichier = creerApercuFichier();
  const titreFichiers = el('h2', { id: 'atelier3d-titre-fichiers', tabindex: '-1', texte: 'Fichiers Cloud' });
  const etatFichiers = el('p', { role: 'status' });
  const retourLancement = el('p', { role: 'status' });
  const retourGestion = el('p', { role: 'status' });
  const resultatsGestion = el('ul', { classe: 'atelier3d-noms-selection', hidden: true });
  const gestionFichiers = creerGestionFichiers(
    () => visible && autorise() && !fichiers.hidden && dernier?.commandes_actives === true,
    (message, resultats = [], source = null) => {
      titreFichiers.focus({ preventScroll: true });
      if (source) fichiersImprimante.afficherResultat(message);
      else {
        retourGestion.textContent = message;
        resultatsGestion.replaceChildren(...resultats.map(texte => el('li', { texte })));
        resultatsGestion.hidden = !resultats.length;
        void chargerFichiers(dossierActif, pageFichiers);
      }
      void chargerJournal();
    });
  const fichiersImprimante = creerFichiersImprimante(
    () => visible && autorise() && lancementPossible(dernier), apercuFichier, gestionFichiers, tailleFichier,
    (fichier, bouton, source) => void preparerLancement(fichier, bouton, undefined, 'lancer-' + source));
  const sourceFichiers = el('select', { id: 'atelier3d-source-fichiers' },
    el('option', { value: 'cloud', texte: 'Cloud' }),
    el('option', { value: 'interne', texte: 'Stockage interne' }),
    el('option', { value: 'usb', texte: 'Clé USB' }));
  const quotaFichiers = el('p', {});
  const dossierCloud = el('select', { id: 'atelier3d-dossier-cloud', name: 'dossier' });
  const filtreDossier = el('form', { classe: 'atelier3d-filtres atelier3d-actions', hidden: true, 'aria-label': 'Dossier Cloud' },
    el('div', {}, el('label', { for: dossierCloud.id, texte: 'Dossier' }), dossierCloud),
    el('button', { type: 'submit', texte: 'Ouvrir le dossier' }));
  const fichiersPrecedents = el('button', { type: 'button', texte: 'Précédente' });
  const fichiersSuivants = el('button', { type: 'button', texte: 'Suivante' });
  const relireFichiers = el('button', { type: 'button', texte: 'Actualiser' });
  const listeFichiers = el('ul', { classe: 'atelier3d-impressions atelier3d-liste-fichiers' });
  const choisirFichiers = el('button', { type: 'button', texte: 'Sélectionner', hidden: true });
  const gererSelection = el('button', { type: 'button', texte: 'Gérer la sélection', hidden: true, 'aria-haspopup': 'dialog' });
  const nombreSelection = el('span', { role: 'status', hidden: true });
  const outilsSelection = el('div', { classe: 'atelier3d-actions atelier3d-selection-cloud' },
    choisirFichiers, gererSelection, nombreSelection);
  const envoiFichier = creerEnvoiFichier(autorise, () => chargerFichiers('racine', 1), preparerLancement);
  const fileAttente = creerFileAttente(
    () => visible && autorise() && !fichiers.hidden && sourceFichiers.value === 'cloud' ? {
      imprimante: dernier?.imprimante, commandes: dernier?.commandes_actives, lancement: lancementPossible(dernier),
    } : null,
    (fichier, bouton, encoreActif) => void preparerLancement(fichier, bouton, encoreActif, 'lancer-file-attente'),
    occupee => {
      for (const bouton of listeFichiers.querySelectorAll('button[data-ajout-file]')) {
        bouton.setAttribute('aria-disabled', String(occupee));
      }
    });
  const panneauCloud = el('div', { classe: 'atelier3d-panneau-cloud' }, quotaFichiers, envoiFichier.element, fileAttente.element,
    filtreDossier, etatFichiers, retourGestion, resultatsGestion,
    el('div', { classe: 'atelier3d-actions atelier3d-pagination' }, fichiersPrecedents, fichiersSuivants, relireFichiers),
    outilsSelection, listeFichiers);
  const fichiers = el('section', { id: 'atelier3d-fichiers', 'aria-labelledby': titreFichiers.id, hidden: true },
    titreFichiers, el('div', { classe: 'atelier3d-source-fichiers' },
      el('label', { for: sourceFichiers.id, texte: 'Source des fichiers' }), sourceFichiers),
    retourLancement, panneauCloud, fichiersImprimante.element);
  const titreReglages = el('h2', { id: 'atelier3d-titre-reglages', tabindex: '-1', texte: 'Réglages' });
  const connexion = el('p', { role: 'status', texte: statut.textContent });
  const etapesConnexion = el('dl', {});
  const choisir = el('select', { disabled: true });
  const retourSelection = el('p', { role: 'status' });
  const actualisation = el('p', {}, 'Aucune actualisation Cloud');
  const dateLecture = el('p', { classe: 'atelier3d-lecture' });
  const numeroVersion = el('p', {}, 'Version indisponible');
  const section = (titre, ...contenu) => el('section', { classe: 'atelier3d-carte' },
    el('h3', { texte: titre }), ...contenu);
  const etatCertificats = el('p', { role: 'status', texte: 'Vérification des certificats…' });
  const boutonCertificats = el('button', { type: 'button', classe: 'atelier3d-certificats-action',
    texte: RECUPERER_CERTIFICATS });
  const entretien = creerEntretien(() => dernier?.imprimante ?? null, () => visible && autorise());
  const diagnostic = creerDiagnostic(() => dernier?.imprimante ?? null, () => visible && autorise());
  const micrologiciel = creerMicrologiciel(() => dernier?.imprimante ?? null, () => visible && autorise());
  const renommage = creerRenommage(() => dernier?.imprimante ?? null, () => visible && autorise(), () => void charger());
  // En surface : l’imprimante, une ligne d’état de la connexion et le compte. La technique est repliée dans « Avancé ».
  const resumeConnexion = el('p', { role: 'status', texte: 'Connexion : vérification…' });
  const voirAvance = el('button', { type: 'button', texte: 'Voir le détail' });
  journal.classList.add('atelier3d-carte');
  const avance = el('details', { classe: 'atelier3d-avance' }, el('summary', { texte: 'Avancé' }),
    el('div', { classe: 'atelier3d-reglages-grille' },
      section('Connexion et suivi', connexion, etapesConnexion, diagnostic.bouton, boutonProvenance),
      section('Dernière actualisation', actualisation, dateLecture, actualiser),
      section('Certificats MQTT', etatCertificats, boutonCertificats),
      section('Micrologiciel', micrologiciel.bouton),
      section('Version', numeroVersion),
      journal));
  voirAvance.addEventListener('click', () => {
    avance.open = true;
    avance.querySelector('summary').focus();
  });
  const reglages = el('section', { id: 'atelier3d-reglages', 'aria-labelledby': titreReglages.id, hidden: true },
    titreReglages, el('div', { classe: 'atelier3d-reglages-grille' },
      section('Imprimante', resumeConnexion, voirAvance, el('label', {}, 'Imprimante suivie', choisir), retourSelection,
        renommage.bouton),
      compte, avance));
  const corps = el('div', { classe: 'atelier3d-contenu' }, suivi, parc.element, historique, fichiers, entretien.section, reglages);
  dialogue.append(barre, corps);
  const tendances = creerTendances(RACINE, () => visible && autorise() && dernier?.imprimante, nombre, duree);
  const catalogueFilaments = creerCatalogueFilaments(() => visible && autorise(), () => charger());
  document.body.append(dialogue, confirmation, dialogueFiche, tendances.dialogue, catalogueFilaments.dialogue,
    apercuFichier.dialogue, gestionFichiers.dialogue, camera.dialogue, diagnostic.dialogue, micrologiciel.dialogue, renommage.dialogue, commandesKobra.feuille, ...Object.values(consignes).map(({ feuille }) => feuille));

  document.body.append(confirmationCompte);

  const vues = new Map([
    [parc.element, [boutonParc, parc.titre]], [historique, [boutonHistorique, titreHistorique]],
    [fichiers, [boutonFichiers, titreFichiers]], [entretien.section, [boutonEntretien, entretien.titre]],
    [reglages, [boutonReglages, titreReglages]],
  ]);
  for (const [bouton] of vues.values()) bouton.setAttribute('aria-pressed', 'false');
  function montrer(vue) {
    const origine = [...vues].find(([page]) => !page.hidden)?.[1][0] ?? retourSuivi;
    parc.element.hidden = vue !== parc.element;
    reglages.hidden = vue !== reglages;
    historique.hidden = vue !== historique;
    fichiers.hidden = vue !== fichiers;
    entretien.section.hidden = vue !== entretien.section;
    suivi.hidden = vue !== suivi;
    if (suivi.hidden) {
      camera.fermer();
      tendances.fermer();
      catalogueFilaments.fermer();
    }
    retourSuivi.setAttribute('aria-pressed', String(!suivi.hidden));
    for (const [page, [bouton]] of vues) bouton.setAttribute('aria-pressed', String(!page.hidden));
    actualiserSuivi.hidden = suivi.hidden;
    corps.scrollTop = 0;
    if (reglages.hidden) {
      password.value = '';
      diagnostic.fermer();
      micrologiciel.fermer();
      renommage.fermer();
    }
    if (historique.hidden) {
      requeteHistorique?.abort();
      fermerDetail();
    }
    else if (!vueNotifications.hidden) void boiteNotifications.lire();
    else if (vueMesures.hidden) {
      reinitialiserRecherche();
      void chargerHistorique(1);
    }
    if (fichiers.hidden) {
      fileAttente.synchroniser();
      envoiFichier.annulerPreparation();
      gestionFichiers.fermer();
      apercuFichier.fermer();
      requeteFichiers?.abort();
      fichiersImprimante.fermer();
    } else afficherSourceFichiers();
    // Rubrique déjà affichée : un nouvel appui ne relit pas le carnet et garde la saisie en cours.
    if (vue !== entretien.section) entretien.fermer();
    else if (origine !== boutonEntretien) entretien.ouvrir();
    if (vue === suivi) void apercuFile.actualiser(dernier?.imprimante);
    // Le segment « Maintenant » reste visible : il garde le focus.
    (vue !== suivi ? vues.get(vue)[1] : document.activeElement === retourSuivi ? retourSuivi : origine).focus();
  }
  // « Gérer la file » ouvre la file complète dans Fichiers Cloud, où restent l’ordre, le retrait et le lancement.
  function gererFile() {
    sourceFichiers.value = 'cloud';
    montrer(fichiers);
    fileAttente.element.open = true;
    fileAttente.element.querySelector('summary')?.focus();
  }
  boutonReglages.addEventListener('click', () => montrer(reglages));
  boutonHistorique.addEventListener('click', () => montrer(historique));
  // Trois vues de l’Historique : impressions, notifications du compte et mesures de la Kobra (courbes, statistiques).
  const vuesHistorique = new Map([[voirImpressions, vueImpressions], [voirNotifications, vueNotifications], [voirMesures, vueMesures]]);
  function montrerContenuHistorique(choisie) {
    if (!choisie.hidden) return;
    for (const [bouton, vueHistorique] of vuesHistorique) {
      vueHistorique.hidden = vueHistorique !== choisie;
      bouton.setAttribute('aria-pressed', String(vueHistorique === choisie));
    }
    if (choisie !== vueImpressions) requeteHistorique?.abort();
    if (choisie === vueNotifications) void boiteNotifications.lire(1);
    else if (choisie === vueImpressions) {
      reinitialiserRecherche();
      void chargerHistorique(1);
    }
  }
  for (const [bouton, vueHistorique] of vuesHistorique) bouton.addEventListener('click', () => montrerContenuHistorique(vueHistorique));
  boutonParc.addEventListener('click', () => montrer(parc.element));
  boutonFichiers.addEventListener('click', () => montrer(fichiers));
  boutonEntretien.addEventListener('click', () => montrer(entretien.section));
  // Safari ne donne pas le focus au bouton cliqué : sans cela, le focus irait à la rubrique quittée.
  retourSuivi.addEventListener('click', () => { retourSuivi.focus(); montrer(suivi); });
  compte.addEventListener('toggle', () => { if (!compte.open) password.value = ''; });

  let requete, visible = false, ferme = false, dernier, ecriture = false;
  let ticketCommande, operationEnCours = false;
  let requeteHistorique, pageHistorique = 1, suiteHistorique = false;
  let criteresRecherche = null, resultatRecherche = null, requeteFiche;
  let requeteFichiers, pageFichiers = 1, dossierActif = 'racine', suiteFichiers = false;
  function afficherAlerte(mesure) {
    const code = mesure?.valeur?.code;
    const cle = Number.isInteger(code) && mesure.horodatage ? code + '/' + mesure.horodatage : null;
    const focusDansAlerte = alerteMachine.contains(document.activeElement);
    alerteMachine.hidden = !cle || cle === alerteMasquee;
    if (alerteMachine.hidden) {
      if (focusDansAlerte) retourSuivi.focus();
      return;
    }
    if (cle !== alerteAffichee) {
      alerteAffichee = cle;
      const filament = code === 10107;
      const masquer = el('button', { type: 'button', texte: 'Masquer cet épisode', onclick: () => {
        alerteMasquee = cle;
        alerteMachine.hidden = true;
        actualiserSuivi.focus();
      } });
      alerteMachine.replaceChildren(
        el('h2', { id: 'atelier3d-alerte-titre', texte: 'Erreur machine' }),
        el('p', { texte: (filament ? 'Problème de filament signalé. ' : '') + 'Code ' + code }),
        mesure.valeur.tache ? el('p', { texte: 'Signalée pendant l’impression suivie.' }) : el('p', { texte: 'Impression associée inconnue.' }),
        provenanceAlerte,
        el('div', { classe: 'atelier3d-actions' },
          el('a', { texte: filament ? 'Fiche Kobra S1' : 'Codes d’erreur Anycubic',
            href: filament ? 'https://wiki.anycubic.com/en/error-codes/10107-code/s1' : 'https://wiki.anycubic.com/en/error-codes',
            target: '_blank', rel: 'noopener noreferrer' }),
          masquer));
      if (focusDansAlerte) masquer.focus();
    }
    provenanceAlerte.replaceChildren(...qualite(mesure));
  }

  const afficher = (machine, ace, nom, temperatures, archive, chronologie, apercu, alertes) => {
    const focusAce = pilotageAce.contains(document.activeElement) ? document.activeElement : null;
    const focusReglage = ouverturesConsigne.find(bouton => bouton === document.activeElement);
    const focusTendances = tendances.bouton === document.activeElement;
    const focusFilaments = document.activeElement === catalogueFilaments.bouton;
    const carteBoitiers = carteAce(ace, catalogueFilaments);
    carteBoitiers.append(pilotageAce);
    infosBandeau.replaceChildren(...infosImpression(machine, apercu, archive).childNodes);
    media.apercu(infosBandeau.querySelector('.atelier3d-apercu-impression'));
    zoneChronologie.replaceChildren(...[carteChronologie(chronologie)].filter(Boolean));
    zoneThermique.replaceChildren(...[carteThermique(temperatures, archive)].filter(Boolean));
    commandesKobra.remplir(machine, carteVentilation(machine, null), [...reglagesMachine, reglageVitesse]);
    colonneMachine.replaceChildren(carteMachine(machine, nom, [commandesKobra.ouvrir]));
    zoneStatistiques.replaceChildren(...[carteStatistiques(machine, dernier?.imprimante ? tendances.bouton : null)].filter(Boolean));
    zoneAce.replaceChildren(carteBoitiers);
    apercuFile.ajuster();
    if (focusAce) focusAce.focus({ preventScroll: true });
    focusReglage?.focus({ preventScroll: true });
    if (focusTendances) tendances.bouton.focus({ preventScroll: true });
    if (focusFilaments) catalogueFilaments.bouton.focus({ preventScroll: true });
    afficherAlerte(machine?.erreur_machine);
    alertesThermiques.afficher(alertes, archive);
  };
  const messageCloud = message => {
    statut.hidden = false;
    if (statut.textContent !== message) statut.textContent = connexion.textContent = message;
  };

  function paginationFichiers(bloquee) {
    fichiersPrecedents.setAttribute('aria-disabled', String(bloquee || pageFichiers <= 1));
    fichiersSuivants.setAttribute('aria-disabled', String(bloquee || !suiteFichiers));
  }

  let modeSelectionFichiers = false;
  let casesFichiers = [];
  let destinationsFichiers = [];
  const limiteSelectionFichiers = 4;

  function actualiserSelectionFichiers() {
    const autorisee = dernier?.commandes_actives === true && casesFichiers.length >= 2;
    choisirFichiers.hidden = !autorisee;
    const active = autorisee && modeSelectionFichiers;
    const nombre = casesFichiers.filter(({ caseFichier }) => caseFichier.checked).length;
    choisirFichiers.textContent = active ? 'Quitter la sélection' : 'Sélectionner';
    gererSelection.hidden = nombreSelection.hidden = !active;
    gererSelection.disabled = nombre < 2;
    nombreSelection.textContent = nombre + ' sur ' + limiteSelectionFichiers + ' sélectionnés';
    for (const { caseFichier, actions } of casesFichiers) {
      caseFichier.hidden = !active;
      caseFichier.disabled = !active || (nombre >= limiteSelectionFichiers && !caseFichier.checked);
      if (actions) actions.hidden = active;
    }
  }

  function quitterSelectionFichiers() {
    modeSelectionFichiers = false;
    for (const { caseFichier } of casesFichiers) caseFichier.checked = false;
    actualiserSelectionFichiers();
  }

  choisirFichiers.addEventListener('click', () => {
    if (modeSelectionFichiers) quitterSelectionFichiers();
    else {
      modeSelectionFichiers = true;
      retourGestion.textContent = '';
      resultatsGestion.hidden = true;
      actualiserSelectionFichiers();
    }
  });
  gererSelection.addEventListener('click', () => {
    const selection = casesFichiers.filter(({ caseFichier }) => caseFichier.checked).map(({ fichier }) => fichier);
    gestionFichiers.ouvrir(selection, gererSelection, destinationsFichiers);
  });

  async function chargerFichiers(reference, page) {
    if (sourceFichiers.value !== 'cloud' || fichiers.hidden || !visible || !autorise()) return;
    apercuFichier.fermer();
    gestionFichiers.fermer();
    casesFichiers = [];
    quitterSelectionFichiers();
    requeteFichiers?.abort();
    const controle = new AbortController();
    requeteFichiers = controle;
    paginationFichiers(true);
    listeFichiers.setAttribute('aria-busy', 'true');
    listeFichiers.replaceChildren();
    quotaFichiers.textContent = '';
    etatFichiers.textContent = 'Lecture des fichiers Cloud…';
    try {
      const parametres = new URLSearchParams({ page, dossier: reference });
      const r = await jsonGet(RACINE + 'fichiers-cloud?' + parametres, { signal: controle.signal });
      if (controle.signal.aborted || !visible || fichiers.hidden || !autorise()) return;
      if (r.etat === 'dossier_indisponible' && reference !== 'racine') return void chargerFichiers('racine', 1);
      if (r.etat !== 'disponible') throw new Error();
      const chemins = new Map([['racine', '']]);
      const options = [el('option', { value: 'racine', texte: 'Racine' })];
      for (const dossier of r.dossiers) {
        const parent = chemins.get(dossier.parent);
        if (parent === undefined) continue;
        const chemin = parent ? parent + ' › ' + dossier.nom : dossier.nom;
        chemins.set(dossier.reference, chemin);
        options.push(el('option', { value: dossier.reference, texte: chemin }));
      }
      dossierCloud.replaceChildren(...options);
      dossierCloud.value = reference;
      filtreDossier.hidden = options.length <= 1;
      dossierActif = reference;
      pageFichiers = page;
      suiteFichiers = r.suite && page < 1000;
      etatFichiers.textContent = r.fichiers.length ? 'Page ' + page : 'Ce dossier ne contient aucun fichier sur cette page.';
      quotaFichiers.textContent = r.quota
        ? tailleFichier(r.quota.utilise) + ' utilisés sur ' + tailleFichier(r.quota.total)
        : 'Quota indisponible.';
      destinationsFichiers = [...chemins].filter(([ref]) => ref !== 'racine' && ref !== reference);
      listeFichiers.replaceChildren(...r.fichiers.map(fichier => {
        const actions = [
          fichier.apercu && pictogrammer(el('button', { type: 'button', texte: 'Afficher l’aperçu',
            'aria-label': 'Aperçu de ' + fichier.nom, 'aria-haspopup': 'dialog',
            onclick: event => apercuFichier.ouvrir(fichier, event.currentTarget) }), 'apercu'),
          fichier.telechargeable && pictogrammer(lienTelecharger(fichier), 'telecharger'),
          dernier?.commandes_actives === true && pictogrammer(el('button', { type: 'button', texte: 'Gérer',
            'aria-label': 'Gérer ' + fichier.nom, 'aria-haspopup': 'dialog',
            onclick: event => gestionFichiers.ouvrir(fichier, event.currentTarget, destinationsFichiers) }), 'gerer'),
          dernier?.commandes_actives && fichier.gcode_associe && /\.gcode$/i.test(fichier.nom)
            && pictogrammer(el('button', { type: 'button', texte: 'Préparer l’impression',
              'aria-label': 'Préparer l’impression de ' + fichier.nom,
              'aria-haspopup': 'dialog', onclick: event => void preparerLancement(fichier, event.currentTarget) }), 'imprimer'),
          dernier?.commandes_actives && dernier.imprimante && fichier.gcode_associe && /\.gcode$/i.test(fichier.nom)
            && pictogrammer(el('button', { type: 'button', texte: 'Ajouter à la file d’attente',
              'aria-label': 'Ajouter ' + fichier.nom + ' à la file d’attente',
              'data-ajout-file': '', 'aria-disabled': String(fileAttente.occupee()),
              onclick: event => void fileAttente.ajouter(fichier, event.currentTarget) }), 'file'),
        ].filter(Boolean);
        const caseFichier = el('input', { type: 'checkbox', hidden: true, disabled: true, onchange: actualiserSelectionFichiers });
        const groupeActions = actions.length ? el('div', { classe: 'atelier3d-actions atelier3d-actions-fichier' }, actions) : null;
        casesFichiers.push({ caseFichier, fichier, actions: groupeActions });
        return el('li', {},
          el('label', { classe: 'atelier3d-selection-fichier' }, caseFichier, el('strong', { texte: fichier.nom, title: fichier.nom })),
          el('span', { texte: [tailleFichier(fichier.octets), fichier.gcode_associe && 'G-code associé'].filter(Boolean).join(' · ') }),
          fichier.ajoute_le ? horodatage(fichier.ajoute_le) : null,
          groupeActions);
      }));
      actualiserSelectionFichiers();
      return r.fichiers;
    } catch {
      if (!controle.signal.aborted && visible && !fichiers.hidden && autorise()) {
        etatFichiers.textContent = 'Les fichiers Cloud sont indisponibles.';
        quotaFichiers.textContent = '';
        listeFichiers.replaceChildren();
        suiteFichiers = false;
      }
    } finally {
      if (requeteFichiers === controle) {
        requeteFichiers = null;
        paginationFichiers(false);
        listeFichiers.removeAttribute('aria-busy');
      }
    }
  }
  filtreDossier.addEventListener('submit', event => {
    event.preventDefault();
    void chargerFichiers(dossierCloud.value, 1);
  });
  fichiersPrecedents.addEventListener('click', () => {
    if (!requeteFichiers && pageFichiers > 1) void chargerFichiers(dossierActif, pageFichiers - 1);
  });
  fichiersSuivants.addEventListener('click', () => {
    if (!requeteFichiers && suiteFichiers) void chargerFichiers(dossierActif, pageFichiers + 1);
  });
  relireFichiers.addEventListener('click', () => {
    void chargerFichiers(dossierActif, pageFichiers);
    void fileAttente.charger();
  });
  sourceFichiers.addEventListener('change', afficherSourceFichiers);

  function afficherSourceFichiers() {
    const source = sourceFichiers.value;
    const cloud = source === 'cloud';
    panneauCloud.hidden = !cloud;
    fichiersImprimante.element.hidden = cloud;
    apercuFichier.fermer();
    gestionFichiers.fermer();
    retourLancement.textContent = '';
    titreFichiers.textContent = cloud ? 'Fichiers Cloud' : source === 'usb' ? 'Fichiers sur clé USB' : 'Fichiers internes';
    if (cloud) {
      fichiersImprimante.fermer();
      void chargerFichiers('racine', 1);
    } else {
      envoiFichier.annulerPreparation();
      requeteFichiers?.abort();
      void fichiersImprimante.charger(source);
    }
    fileAttente.synchroniser();
  }

  function lancementPossible(resultat) {
    return resultat?.commandes_actives && resultat.etat === 'disponible' && resultat.imprimante &&
      (!resultat.filament_ace || ['termine', 'repos_retabli'].includes(resultat.filament_ace.phase)) && resultat.machine?.statut?.valeur === 'au_repos' && resultat.machine.statut.fraicheur === 'fraiche';
  }

  async function preparerLancement(fichier, bouton, encoreActif, action = 'lancer') {
    const reimpression = action === 'reimprimer';
    const contexteActif = () => reimpression ? dialogueFiche.open && !historique.hidden
      : !fichiers.hidden && (action !== 'lancer-file-attente' || encoreActif?.() === true);
    if (operationEnCours || confirmation.open || !visible || !autorise() || !contexteActif() || encoreActif?.() === false) return;
    const retour = reimpression ? etatFiche : retourLancement;
    if (!lancementPossible(dernier)) {
      retour.textContent = 'Sélectionnez une imprimante en ligne et au repos.';
      return;
    }
    const imprimante = dernier.imprimante;
    indiquerOperation(true);
    retour.textContent = 'Vérification du fichier, de l’imprimante et des bobines…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', corps: { reference: fichier.reference } });
    indiquerOperation(false);
    if (encoreActif?.() === false) {
      retour.textContent = '';
      return;
    }
    if (!visible || !autorise() || !contexteActif() || !bouton.isConnected) return;
    const plan = r.donnees;
    if (!r.ok || !lancementPossible(dernier) || plan?.imprimante !== imprimante || dernier.imprimante !== imprimante ||
        typeof plan.fichier !== 'string' || !plan.fichier || (!reimpression && plan.fichier !== fichier.nom) ||
        !Array.isArray(plan.bobines) || !plan.bobines.length ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '')) {
      retour.textContent = 'Lancement indisponible. Vérifiez le fichier, l’état de l’imprimante et la correspondance des bobines.';
      return;
    }
    retour.textContent = '';
    const saisieRequise = action !== 'lancer' || Boolean(encoreActif);
    ticketCommande = { jeton: plan.jeton, imprimante, action, saisieRequise, contexteActif };
    titreConfirmation.textContent = reimpression ? 'Réimprimer ?' : 'Lancer l’impression ?';
    nomCommande.textContent = dernier.imprimantes?.find(machine => machine.id === imprimante)?.nom ?? 'Kobra S1';
    resumeLancement.replaceChildren(el('li', { texte: plan.fichier }), el('li', { texte: SOURCES_LANCEMENT[action] }),
      ...plan.bobines.map(bobine => el('li', { texte: bobine })),
      ...(Array.isArray(plan.alertes) ? plan.alertes : []).map(alerte => el('li', { classe: 'atelier3d-alerte-prevol',
        texte: 'Reste estimé insuffisant : ACE ' + alerte.ace + ', emplacement ' + alerte.emplacement + ', environ ' +
          nombre(alerte.restant_g, ' g') + ' pour ' + nombre(alerte.besoin_g, ' g') + ' demandés' +
          (alerte.relais.length ? ' (relais compris)' : '') + '. Estimation sur une bobine de 1 kg ; le lancement reste possible.' })));
    etapeArret.hidden = !saisieRequise;
    saisieAttendue = 'PLATEAU DÉGAGÉ';
    libelleSaisie.textContent = 'Saisissez PLATEAU DÉGAGÉ pour confirmer.';
    saisieArret.value = '';
    etapeLancement.hidden = false;
    plateauDegage.checked = false;
    confirmer.textContent = reimpression ? 'Réimprimer' : 'Lancer l’impression';
    confirmer.classList.remove('atelier3d-arret');
    confirmer.disabled = true;
    bouton.focus({ preventScroll: true });
    confirmation.showModal();
  }

  function boitierUnique(resultat) {
    if (!lancementPossible(resultat)) return null;
    const boitiers = resultat.ace?.boitiers;
    if (boitiers?.length !== 1) return null;
    const [boite] = boitiers;
    return boite.numero === 1 && ['ACE Pro', 'ACE 2 Pro'].includes(boite.modele) ? boite : null;
  }

  function boitierPilotable(resultat) {
    const boite = boitierUnique(resultat);
    return boite?.mesures?.sechage?.fraicheur === 'fraiche' ? boite : null;
  }

  function actionRelais(resultat) {
    const mesure = boitierUnique(resultat)?.mesures?.relais;
    if (mesure?.fraicheur !== 'fraiche') return null;
    if (mesure.valeur === false) return 'activer-relais';
    if (mesure.valeur === true) return 'desactiver-relais';
    return null;
  }

  function actionSechage(resultat) {
    const mesure = boitierPilotable(resultat)?.mesures.sechage;
    if (!mesure) return null;
    if (mesure.valeur === 'inactif') return 'secher';
    if (mesure.valeur === 'en_cours') return 'arreter-sechage';
    return null;
  }

  boutonSechage.addEventListener('click', () => void preparerReglageAce(boutonSechage, actionSechage));
  boutonRelais.addEventListener('click', () => void preparerReglageAce(boutonRelais, actionRelais));

  function fermerConsignes() {
    for (const { feuille } of Object.values(consignes)) if (feuille.open) feuille.close();
  }

  function actualiserConsignes(resultat) {
    for (const consigne of Object.values(consignes)) actualiserConsigne(consigne, resultat);
  }

  function actualiserConsigne({ action, famille, cibles, retour, aide, ouvrir, feuille }, resultat) {
    ouvrir.hidden = resultat?.commandes_actives !== true;
    if (ouvrir.hidden) {
      retour.textContent = '';
      if (feuille.open) feuille.close();
      return;
    }
    const mode = modeChauffe(resultat);
    const limites = Object.fromEntries(Object.keys(cibles).map(cible =>
      [cible, mode ? limiteConsigne(resultat, action, cible) : null]));
    const aucune = famille.masquerInconnues && !Object.values(limites).some(Boolean);
    aide.textContent = !mode ? famille.titre + ' indisponible : sélectionnez une imprimante en ligne dont l’état est frais.'
      : aucune ? 'Aucun ventilateur relevé par l’imprimante pour le moment.'
        : famille.aide ? famille.aide(mode)
          : mode === 'impression' ? 'Une cible par commande, dans les limites annoncées du projet en cours.'
            : 'Une cible par commande, dans les limites annoncées par l’imprimante au repos.';
    for (const [cible, { champ, etat, boutons, ligne }] of Object.entries(cibles)) {
      const limite = limites[cible];
      ligne.hidden = famille.masquerInconnues && !limite;
      for (const { bouton, valeur, option } of boutons) {
        const code = valeur(resultat);
        // Un mode non annoncé par le projet n’est pas proposé ; l’éclairage garde ses deux boutons.
        bouton.hidden = Boolean(option) && code === null;
        bouton.disabled = !consignePossible(resultat, cible, code, action);
      }
      if (etat) etat.textContent = 'État relevé : ' + (famille.etatReleve(resultat) ?? 'inconnu') + '.';
      if (!champ) continue;
      champ.disabled = !limite;
      if (!limite) {
        champ.removeAttribute('min');
        champ.removeAttribute('max');
        champ.placeholder = 'Limite inconnue';
        continue;
      }
      champ.placeholder = '';
      champ.min = String(limite[0]);
      champ.max = String(limite[1]);
    }
  }

  for (const consigne of Object.values(consignes)) {
    consigne.ouverture = 0;
    consigne.feuille.addEventListener('close', () => { consigne.ouverture++; });
    for (const [cible, { champ, boutons }] of Object.entries(consigne.cibles)) {
      champ?.addEventListener('input', () => {
        if (!consigne.ouvrir.hidden) actualiserConsigne(consigne, dernier);
      });
      for (const { bouton, valeur } of boutons) bouton.addEventListener('click', () => void preparerConsigne(consigne, cible, valeur()));
    }
    consigne.ouvrir.addEventListener('click', () => {
      if (consigne.ouvrir.hidden || consigne.feuille.open || confirmation.open || !visible || !autorise()) return;
      consigne.retour.textContent = '';
      actualiserConsigne(consigne, dernier);
      consigne.feuille.showModal();
    });
  }

  async function preparerConsigne(consigne, cible, valeur) {
    const { action, famille, retour, ouvrir, feuille } = consigne;
    const spec = famille.cibles[cible];
    if (!spec || !feuille.open || operationEnCours || confirmation.open || !visible || !autorise() || suivi.hidden ||
        !consignePossible(dernier, cible, valeur, action)) return;
    const imprimante = dernier.imprimante;
    const mode = modeChauffe(dernier);
    const ouverture = consigne.ouverture;
    indiquerOperation(true);
    retour.textContent = 'Vérification des limites annoncées…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', corps: { reference: { cible, valeur } } });
    indiquerOperation(false);
    // Une feuille fermée pendant le prévol rend sa réponse caduque, même si elle a été rouverte depuis.
    if (ouverture !== consigne.ouverture || !feuille.open) {
      retour.textContent = '';
      return;
    }
    if (!visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    if (!r.ok || plan?.imprimante !== imprimante || dernier?.imprimante !== imprimante ||
        modeChauffe(dernier) !== mode || !consignePossible(dernier, cible, valeur, action) ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '')) {
      retour.textContent = famille.titre + ' indisponible. Actualisez le suivi ou vérifiez les limites annoncées.';
      return;
    }
    retour.textContent = '';
    ticketCommande = { jeton: plan.jeton, imprimante, action, cible, valeur, mode };
    titreConfirmation.textContent = famille.question;
    nomCommande.textContent = (dernier.imprimantes?.find(machine => machine.id === imprimante)?.nom ?? 'Kobra S1') +
      ' · ' + spec.libelle + ' · ' + libelleValeur(famille, valeur, nombre, dernier) +
      (mode === 'impression' ? ' pendant l’impression' : ' au repos');
    etapeArret.hidden = false;
    etapeLancement.hidden = true;
    saisieAttendue = famille.saisie;
    libelleSaisie.textContent = 'Saisissez « ' + famille.saisie + ' » pour envoyer la consigne.';
    saisieArret.value = '';
    confirmer.textContent = famille.valider;
    confirmer.classList.remove('atelier3d-arret');
    confirmer.disabled = true;
    // La feuille cède la place à la confirmation ; le focus revient ensuite au bouton de la carte.
    feuille.close();
    ouvrir.focus({ preventScroll: true });
    confirmation.showModal();
  }

  async function preparerReglageAce(bouton, actionActuelle) {
    const action = actionActuelle(dernier);
    if (!action || operationEnCours || confirmation.open || !visible || !autorise() || suivi.hidden) return;
    const imprimante = dernier.imprimante;
    const modele = dernier.ace.boitiers[0].modele;
    indiquerOperation(true);
    retourSechage.hidden = false;
    retourSechage.textContent = 'Vérification du boîtier ACE…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer', { method: 'POST' });
    indiquerOperation(false);
    if (!visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    if (!r.ok || actionActuelle(dernier) !== action || dernier.imprimante !== imprimante ||
        plan?.imprimante !== imprimante || plan.modele !== modele || !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') ||
        (action === 'secher' && (!Number.isSafeInteger(plan.temperature) || !Number.isSafeInteger(plan.duree)))) {
      retourSechage.textContent = 'Réglage indisponible. Actualisez le suivi du boîtier.';
      return;
    }
    const profil = action === 'secher'
      ? ' · ' + nombre(plan.temperature, ' °C') + ' pendant ' +
        (plan.duree % 60 === 0 ? nombre(plan.duree / 60, ' h') : duree(plan.duree))
      : '';
    ouvrirConfirmationAce(action, plan, bouton, profil, ACTIONS_ACE[action].consigne);
  }

  function ouvrirConfirmationAce(action, plan, bouton, complement, consigne) {
    retourSechage.textContent = '';
    ticketCommande = { jeton: plan.jeton, imprimante: plan.imprimante, action, emplacement: plan.emplacement };
    const spec = ACTIONS_ACE[action];
    titreConfirmation.textContent = spec.question;
    const nom = dernier.imprimantes?.find(machine => machine.id === plan.imprimante)?.nom ?? 'Kobra S1';
    nomCommande.textContent = nom + ' · ' + plan.modele + ' · Boîtier 1' + complement;
    etapeArret.hidden = false;
    etapeLancement.hidden = true;
    saisieAttendue = spec.saisie;
    libelleSaisie.textContent = consigne + ' Saisissez « ' + saisieAttendue + ' ».';
    saisieArret.value = '';
    confirmer.textContent = spec.bouton;
    confirmer.classList.toggle('atelier3d-arret', action === 'arreter-sechage');
    confirmer.disabled = true;
    bouton.focus({ preventScroll: true });
    confirmation.showModal();
  }

  function trajetFilament(resultat) {
    const boite = boitierPilotable(resultat);
    const charge = boite?.mesures.emplacement_charge;
    if (boite?.mesures.sechage.valeur !== 'inactif' || charge?.fraicheur !== 'fraiche') return null;
    const bobines = (boite.emplacements ?? []).filter(({ numero, mesures }) => emplacementAdmis(numero) &&
      mesures.occupation?.valeur === 'occupe' && mesures.occupation.fraicheur === 'fraiche' &&
      mesures.matiere?.fraicheur === 'fraiche' && mesures.couleurs?.fraicheur === 'fraiche');
    return { modele: boite.modele, charge: charge.valeur, bobines };
  }

  function bobinePilotable(resultat, action, emplacement) {
    const trajet = trajetFilament(resultat);
    if (!trajet || trajet.charge !== (action === 'charger' ? 0 : emplacement)) return null;
    return trajet.bobines.find(bobine => bobine.numero === emplacement) ?? null;
  }

  function actualiserFilament(resultat) {
    const trajet = trajetFilament(resultat);
    const bobines = trajet?.charge === 0 ? trajet.bobines : [];
    const choixActuel = choixBobine.value;
    const options = [['', 'Choisir un emplacement'], ...bobines.map(bobine =>
      [String(bobine.numero), 'Emplacement ' + bobine.numero + ' · ' + bobine.mesures.matiere.valeur])];
    if (JSON.stringify(options) !== choixBobine.dataset.options) {
      choixBobine.dataset.options = JSON.stringify(options);
      choixBobine.replaceChildren(...options.map(([value, texte]) => el('option', { value, texte, disabled: value === '' })));
      choixBobine.value = options.some(([value]) => value === choixActuel) ? choixActuel : '';
    }
    choixChargement.hidden = !bobines.length;
    boutonCharger.disabled = !choixBobine.value;
    boutonDecharger.hidden = !emplacementAdmis(trajet?.charge) ||
      !trajet.bobines.some(bobine => bobine.numero === trajet.charge);
    const operation = resultat?.commandes_actives ? resultat.filament_ace : null;
    const phase = operation && Object.hasOwn(PHASES_FILAMENT, operation.phase) && emplacementAdmis(operation.emplacement)
      ? 'Emplacement ' + operation.emplacement + ' · ' + PHASES_FILAMENT[operation.phase] : '';
    if (etatFilament.textContent !== phase) etatFilament.textContent = phase;
  }

  choixBobine.addEventListener('change', () => { boutonCharger.disabled = !choixBobine.value; });
  boutonCharger.addEventListener('click', () => void preparerFilament('charger', Number(choixBobine.value), boutonCharger));
  boutonDecharger.addEventListener('click', () => void preparerFilament('decharger', trajetFilament(dernier)?.charge, boutonDecharger));

  async function preparerFilament(action, emplacement, bouton) {
    const bobine = bobinePilotable(dernier, action, emplacement);
    if (!bobine || operationEnCours || confirmation.open || !visible || !autorise() || suivi.hidden) return;
    const imprimante = dernier.imprimante;
    indiquerOperation(true);
    retourSechage.hidden = false;
    retourSechage.textContent = 'Vérification de la bobine et du trajet du filament…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', ...(action === 'charger' && { corps: { emplacement } }) });
    indiquerOperation(false);
    if (!visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    const actuelle = bobinePilotable(dernier, action, emplacement);
    if (!r.ok || !actuelle || dernier.imprimante !== imprimante || plan?.imprimante !== imprimante ||
        plan.modele !== trajetFilament(dernier).modele || !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') ||
        plan.emplacement !== emplacement || plan.matiere !== actuelle.mesures.matiere.valeur ||
        JSON.stringify(plan.couleurs) !== JSON.stringify(actuelle.mesures.couleurs.valeur)) {
      retourSechage.textContent = 'Filament indisponible. Actualisez le suivi du boîtier.';
      return;
    }
    const resume = ' · Emplacement ' + emplacement + ' · ' + plan.matiere + ' · ' + plan.couleurs.join(', ');
    ouvrirConfirmationAce(action, plan, bouton, resume,
      'La Kobra chauffe automatiquement la buse et déplace le filament. La buse peut rester chaude après l’opération.');
  }

  function emplacementsModifiables(resultat) {
    const boite = boitierUnique(resultat);
    const charge = boite?.mesures?.emplacement_charge;
    if (charge?.fraicheur !== 'fraiche' || (charge.valeur !== 0 && !emplacementAdmis(charge.valeur))) return [];
    return (boite.emplacements ?? []).filter(({ numero, mesures: m }) => emplacementAdmis(numero) && numero !== charge.valeur &&
      m.occupation?.valeur === 'occupe' && m.occupation.fraicheur === 'fraiche' &&
      m.identification?.valeur?.etat === 'manuel' && m.identification.fraicheur === 'fraiche' &&
      m.matiere?.fraicheur === 'fraiche' && m.couleurs?.fraicheur === 'fraiche');
  }

  function verifierChoixConfiguration() {
    boutonConfiguration.disabled = !emplacementConfiguration.value || !profilConfiguration.value;
  }

  function actualiserConfiguration(resultat) {
    const emplacements = emplacementsModifiables(resultat);
    const choixActuel = emplacementConfiguration.value;
    const options = [['', 'Choisir un emplacement'], ...emplacements.map(({ numero, mesures }) =>
      [String(numero), 'Emplacement ' + numero + ' · ' + mesures.matiere.valeur])];
    if (JSON.stringify(options) !== emplacementConfiguration.dataset.options) {
      emplacementConfiguration.dataset.options = JSON.stringify(options);
      emplacementConfiguration.replaceChildren(...options.map(([value, texte]) =>
        el('option', { value, texte, disabled: value === '' })));
      emplacementConfiguration.value = options.some(([value]) => value === choixActuel) ? choixActuel : '';
    }
    configurationAce.hidden = !emplacements.length;
    verifierChoixConfiguration();
  }

  emplacementConfiguration.addEventListener('change', verifierChoixConfiguration);
  profilConfiguration.addEventListener('change', verifierChoixConfiguration);
  boutonConfiguration.addEventListener('click', async () => {
    const emplacement = Number(emplacementConfiguration.value);
    const profil = profilConfiguration.value;
    if (!Object.hasOwn(PROFILS_ACE, profil) || !emplacementsModifiables(dernier).some(bobine => bobine.numero === emplacement) ||
        operationEnCours || confirmation.open || !visible || !autorise() || suivi.hidden) return;
    const imprimante = dernier.imprimante;
    const modele = boitierUnique(dernier).modele;
    indiquerOperation(true);
    retourSechage.hidden = false;
    retourSechage.textContent = 'Vérification de l’emplacement ACE…';
    const r = await api('prive/atelier3d/commandes/modifier-bobine/preparer',
      { method: 'POST', corps: { emplacement, profil } });
    indiquerOperation(false);
    if (!visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    const attendu = PROFILS_ACE[profil];
    if (!r.ok || dernier?.imprimante !== imprimante || plan?.imprimante !== imprimante || plan.modele !== modele ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') || plan.emplacement !== emplacement ||
        plan.matiere !== attendu.matiere || JSON.stringify(plan.couleurs) !== JSON.stringify([attendu.couleur]) ||
        !emplacementsModifiables(dernier).some(bobine => bobine.numero === emplacement)) {
      retourSechage.textContent = 'Emplacement indisponible. Actualisez le suivi du boîtier.';
      return;
    }
    ouvrirConfirmationAce(MODIFIER_BOBINE, plan, boutonConfiguration, ' · Emplacement ' + emplacement + ' · ' + attendu.nom,
      'Vérifiez que le profil correspond à la bobine présente.');
  });

  function actualiserCommandes(resultat) {
    commandes.hidden = resultat?.commandes_actives !== true;
    boiteNotifications.actualiser();
    boutonCamera.hidden = resultat?.camera_disponible !== true;
    consigneCamera.textContent = boutonCamera.hidden ? 'Caméra indisponible pour cette imprimante.'
      : 'La caméra s’allume seulement à votre demande.';
    camera.actualiser(boutonCamera.hidden ? null : resultat.imprimante);
    envoiFichier.afficher(!commandes.hidden, lancementPossible(resultat) ? resultat.imprimante : null);
    fichiersImprimante.actualiserCommandes();
    fileAttente.synchroniser();
    if (commandes.hidden) {
      gestionFichiers.fermer();
      quitterSelectionFichiers();
    } else actualiserSelectionFichiers();
    const statut = resultat?.machine?.statut;
    for (const [action, bouton] of Object.entries(boutonsCommande)) {
      bouton.hidden = resultat?.etat !== 'disponible' || !resultat.imprimante ||
        statut?.fraicheur !== 'fraiche' || !ACTIONS_IMPRESSION[action].phases.includes(statut.valeur);
    }
    const sechage = actionSechage(resultat);
    boutonSechage.hidden = !sechage;
    if (sechage) boutonSechage.textContent = ACTIONS_SECHAGE[sechage].bouton;
    const relais = actionRelais(resultat);
    boutonRelais.hidden = !relais;
    if (relais) boutonRelais.textContent = ACTIONS_RELAIS[relais].bouton;
    actualiserFilament(resultat);
    actualiserConfiguration(resultat);
    actualiserConsignes(resultat);
    if (commandes.hidden) retourSechage.hidden = true;
    if (!confirmation.open || !ticketCommande) return;
    const { action, imprimante } = ticketCommande;
    const disponible = Object.hasOwn(SOURCES_LANCEMENT, action) ? lancementPossible(resultat)
      : Object.hasOwn(ACTIONS_SECHAGE, action) ? action === sechage
      : Object.hasOwn(ACTIONS_RELAIS, action) ? action === relais
      : action === MODIFIER_BOBINE ? emplacementsModifiables(resultat).some(bobine => bobine.numero === ticketCommande.emplacement)
      : Object.hasOwn(ACTIONS_FILAMENT, action) ? bobinePilotable(resultat, action, ticketCommande.emplacement)
      : Object.hasOwn(consignes, action) ? modeChauffe(resultat) === ticketCommande.mode &&
        consignePossible(resultat, ticketCommande.cible, ticketCommande.valeur, action)
      : !boutonsCommande[action].hidden;
    if (commandes.hidden || !disponible || imprimante !== resultat?.imprimante) confirmation.close('annuler');
  }

  async function chargerJournal() {
    if (!journal.open || !visible || !autorise()) return;
    const r = await api('prive/atelier3d/commandes/journal');
    if (!journal.open || !visible || !autorise()) return;
    const lignes = r.ok && Array.isArray(r.donnees?.journal) ? r.donnees.journal.filter(ligne =>
      (Object.hasOwn(NOMS_LANCEMENT, ligne.action) || Object.hasOwn(ACTIONS_IMPRESSION, ligne.action) || Object.hasOwn(ACTIONS_ACE, ligne.action) ||
        Object.hasOwn(GESTIONS_FICHIER, ligne.action) || Object.hasOwn(ACTIONS_CAMERA, ligne.action) ||
        Object.hasOwn(NOMS_CONSIGNE, ligne.action)) &&
      Object.hasOwn(RESULTATS_COMMANDES, ligne.resultat) &&
      Number.isSafeInteger(ligne.date) && ligne.date >= 0 && ligne.date <= 9_999_999_999_999) : [];
    etatJournal.textContent = !r.ok ? 'Journal indisponible.' : lignes.length ? '' : 'Aucune commande enregistrée.';
    listeCommandes.replaceChildren(...lignes.map(ligne => el('li', {},
      el('span', { texte: (NOMS_LANCEMENT[ligne.action] ?? (ACTIONS_IMPRESSION[ligne.action] ?? ACTIONS_ACE[ligne.action])?.nom ??
        GESTIONS_FICHIER[ligne.action] ?? NOMS_CONSIGNE[ligne.action] ?? ACTIONS_CAMERA[ligne.action]) +
        ' · ' + RESULTATS_COMMANDES[ligne.resultat] }), horodatage(new Date(ligne.date).toISOString()))));
  }
  journal.addEventListener('toggle', () => void chargerJournal());

  function indiquerOperation(active) {
    operationEnCours = active;
    for (const bouton of [...Object.values(boutonsCommande), boutonSechage, boutonCharger, boutonDecharger, boutonRelais, boutonConfiguration,
      ...Object.values(consignes).flatMap(({ cibles }) => Object.values(cibles).flatMap(({ boutons }) => boutons.map(({ bouton }) => bouton)))]) {
      if (active) bouton.setAttribute('aria-disabled', 'true');
      else bouton.removeAttribute('aria-disabled');
    }
  }

  for (const [action, bouton] of Object.entries(boutonsCommande)) {
    bouton.addEventListener('click', async () => {
      if (operationEnCours || confirmation.open || !visible || !autorise() || bouton.hidden) return;
      const imprimante = dernier.imprimante;
      indiquerOperation(true);
      retourCommande.textContent = 'Vérification de l’impression…';
      const r = await api('prive/atelier3d/commandes/' + action + '/preparer', { method: 'POST' });
      indiquerOperation(false);
      if (!visible || !autorise() || suivi.hidden) return;
      retourCommande.textContent = '';
      if (!r.ok || !/^[a-f0-9]{32}$/.test(r.donnees?.jeton ?? '') ||
          r.donnees?.imprimante !== imprimante || dernier.imprimante !== imprimante || bouton.hidden) {
        retourCommande.textContent = 'Commande indisponible. Actualisez le suivi de l’impression.';
        return;
      }
      ticketCommande = { jeton: r.donnees.jeton, imprimante, action };
      const spec = ACTIONS_IMPRESSION[action];
      titreConfirmation.textContent = spec.question;
      confirmer.textContent = spec.confirmer;
      confirmer.classList.toggle('atelier3d-arret', action === 'arreter');
      etapeArret.hidden = action !== 'arreter';
      etapeLancement.hidden = true;
      saisieAttendue = 'ARRÊTER';
      libelleSaisie.textContent = 'Saisissez ARRÊTER. Cette impression ne pourra pas reprendre.';
      saisieArret.value = '';
      confirmer.disabled = !etapeArret.hidden;
      nomCommande.textContent = dernier.imprimantes?.find(machine => machine.id === imprimante)?.nom ?? 'Kobra S1';
      bouton.focus({ preventScroll: true });
      confirmation.showModal();
    });
  }
  confirmation.addEventListener('close', async () => {
    const ticket = ticketCommande;
    ticketCommande = null;
    const choix = confirmation.returnValue;
    confirmation.returnValue = '';
    const saisie = saisieArret.value;
    saisieArret.value = '';
    if (choix !== 'confirmer' || !ticket || !visible || !autorise() || ticket.imprimante !== dernier?.imprimante) return;
    const ace = Object.hasOwn(ACTIONS_ACE, ticket.action) ? ACTIONS_ACE[ticket.action] : null;
    const consigne = Object.hasOwn(consignes, ticket.action) ? consignes[ticket.action] : null;
    if (ticket.action === 'arreter' && saisie !== 'ARRÊTER') return;
    if (ace && (saisie !== ace.saisie || suivi.hidden)) return;
    if (consigne && (saisie !== consigne.famille.saisie || suivi.hidden || modeChauffe(dernier) !== ticket.mode ||
        !consignePossible(dernier, ticket.cible, ticket.valeur, ticket.action))) return;
    if (Object.hasOwn(ACTIONS_SECHAGE, ticket.action) && actionSechage(dernier) !== ticket.action) return;
    if (Object.hasOwn(ACTIONS_RELAIS, ticket.action) && actionRelais(dernier) !== ticket.action) return;
    if (Object.hasOwn(ACTIONS_FILAMENT, ticket.action) && !bobinePilotable(dernier, ticket.action, ticket.emplacement)) return;
    if (ticket.action === MODIFIER_BOBINE && !emplacementsModifiables(dernier).some(bobine => bobine.numero === ticket.emplacement)) return;
    const lancement = Object.hasOwn(SOURCES_LANCEMENT, ticket.action);
    if (lancement && (!plateauDegage.checked || !ticket.contexteActif() || !lancementPossible(dernier) ||
        (ticket.saisieRequise && saisie !== 'PLATEAU DÉGAGÉ'))) return;
    const retour = ticket.action === 'reimprimer' ? etatFiche : lancement ? retourLancement : ace ? retourSechage
      : consigne ? consigne.retour : retourCommande;
    // Le résultat d’une consigne s’affiche dans sa feuille : la carte Kobra garde une seule ligne de boutons.
    if (consigne && !consigne.feuille.open && !consigne.ouvrir.hidden) consigne.feuille.showModal();
    indiquerOperation(true);
    retour.textContent = 'Envoi de la demande…';
    const corps = { jeton: ticket.jeton };
    if (ticket.action === 'arreter' || ace || consigne) corps.saisie = saisie;
    if (lancement) corps.saisie = ticket.saisieRequise ? saisie : 'PLATEAU DÉGAGÉ';
    const r = await api('prive/atelier3d/commandes/confirmer', { method: 'POST', corps });
    indiquerOperation(false);
    if (!visible || !autorise()) return;
    if (ticket.action === 'lancer-file-attente' && r.donnees?.resultat === 'acceptee_retrait_incomplet') {
      retour.textContent = 'Demande reçue par Anycubic. Le retrait de la file a échoué.';
    } else if (r.donnees?.resultat === 'acceptee') {
      const objet = ace?.resultat ?? (consigne ? consigne.famille.resultat : {
        pause: 'pause', reprise: 'reprise', arreter: 'fin d’impression', reimprimer: 'réimpression',
      }[ticket.action]) ?? 'lancement';
      // Élision devant une voyelle : « Demande d’éclairage », « Demande de chauffe ».
      retour.textContent = (/^[aeiouyéèêàâîôû]/i.test(objet) ? 'Demande d’' : 'Demande de ') + objet + ' reçue par Anycubic.';
    }
    else if (r.donnees?.resultat === 'rejetee' || r.donnees?.erreur === 'journal_indisponible' || r.statut === 409) {
      retour.textContent = 'Commande non envoyée.';
    }
    else retour.textContent = 'Résultat incertain. Vérifiez l’état avant un nouvel envoi.';
    if (ticket.action === 'lancer-file-attente') void fileAttente.charger();
    void chargerJournal();
    void charger();
  });

  function pagination(lecture) {
    precedent.setAttribute('aria-disabled', String(lecture || pageHistorique === 1));
    suivant.setAttribute('aria-disabled', String(lecture || !suiteHistorique || pageHistorique === 1000));
    relireHistorique.setAttribute('aria-disabled', String(lecture || !dernier?.imprimante));
    lancerRecherche.setAttribute('aria-disabled', String(lecture));
    const actif = document.activeElement;
    if (!lecture && (actif === precedent || actif === suivant) && actif.getAttribute('aria-disabled') === 'true') {
      const secours = [precedent, suivant, relireHistorique].find(bouton => bouton.getAttribute('aria-disabled') !== 'true');
      (secours ?? titreHistorique).focus({ preventScroll: true });
    }
  }

  function fermerDetail() {
    requeteFiche?.abort();
    requeteFiche = null;
    originaux.fermer();
    if (dialogueFiche.open) dialogueFiche.close();
  }

  fermerFiche.addEventListener('click', fermerDetail);
  dialogueFiche.addEventListener('close', () => {
    if (!dialogueFiche.open) fermerDetail();
  });

  function afficherFiche(fiche, reference) {
    const ligneFiche = (libelle, valeur) => el('div', { classe: 'atelier3d-mesure' },
      el('dt', { texte: libelle }), el('dd', {}, valeur));
    const lignes = [
      ligneFiche('Résultat', IMPRESSIONS[fiche.etat] ?? 'État non renseigné'),
      fiche.depart && ligneFiche('Début', horodatage(fiche.depart)),
      fiche.fin && ligneFiche('Fin', horodatage(fiche.fin)),
      Number.isFinite(fiche.minutes) && ligneFiche(
        fiche.origine_duree === 'intervalle' ? 'Durée entre début et fin' : 'Durée déclarée', duree(fiche.minutes)),
      Number.isFinite(fiche.estimation_minutes) && ligneFiche('Durée estimée', duree(fiche.estimation_minutes)),
      Number.isFinite(fiche.grammes) && ligneFiche('Masse totale déclarée', nombre(fiche.grammes, ' g')),
      Number.isSafeInteger(fiche.code_erreur) && ligneFiche('Erreur Anycubic',
        String(fiche.code_erreur) + (fiche.code_erreur === 10107 ? ' · Problème de filament' : '')),
    ];
    contenuFiche.replaceChildren(...[
      fiche.apercu ? miniatureImpression(reference) : null,
      el('dl', {}, lignes),
      fiche.reimprimable === true && dernier?.commandes_actives === true
        ? el('div', { classe: 'atelier3d-actions' }, el('button', { type: 'button', texte: 'Préparer la réimpression',
          'aria-haspopup': 'dialog',
          onclick: event => void preparerLancement({ reference }, event.currentTarget, undefined, 'reimprimer') }))
        : null,
    ].filter(Boolean));
  }

  async function ouvrirDetail(impression, bouton) {
    if (!visible || !autorise() || historique.hidden || dialogueFiche.open) return;
    const imprimante = dernier?.imprimante;
    const reference = impression.reference;
    const controle = new AbortController();
    requeteFiche = controle;
    titreFiche.textContent = impression.nom;
    etatFiche.textContent = 'Lecture de la fiche…';
    afficherFiche({ ...impression, minutes: undefined }, reference);
    bouton.focus({ preventScroll: true });
    dialogueFiche.showModal();
    try {
      const resultat = await jsonGet(RACINE + 'historique/detail?' + new URLSearchParams({ ref: reference }),
        { signal: controle.signal });
      if (controle.signal.aborted || !dialogueFiche.open || !autorise() || dernier?.imprimante !== imprimante) return;
      if (resultat.etat !== 'disponible') {
        etatFiche.textContent = 'Fiche indisponible. Actualisez l’historique.';
        return;
      }
      etatFiche.textContent = resultat.fiche.complet ? '' : 'Détails supplémentaires indisponibles pour cette impression.';
      afficherFiche(resultat.fiche, reference);
      originaux.afficherFiche(resultat.fiche, reference);
    } catch {
      if (!controle.signal.aborted && autorise()) etatFiche.textContent = 'Fiche indisponible. Actualisez l’historique.';
    } finally {
      if (requeteFiche === controle) requeteFiche = null;
    }
  }

  function afficherImpressions(impressions) {
    liste.replaceChildren(...impressions.map(impression => {
      const { etat, depart, minutes, reference } = impression;
      const date = depart && new Date(depart);
      const [nom, contexte] = titreImpression(impression.nom,
        date && Number.isFinite(date.getTime()) ? ' du ' + HEURE.format(date) : '');
      const fiche = typeof reference === 'string' && /^[a-f0-9]{32}$/.test(reference)
        ? el('button', { type: 'button', classe: 'atelier3d-ouvrir-fiche', texte: nom, 'aria-haspopup': 'dialog',
          'aria-label': 'Ouvrir la fiche de ' + nom + contexte, title: nom,
        }) : el('strong', { texte: nom, title: nom });
      if (fiche.tagName === 'BUTTON') fiche.addEventListener('click', () => void ouvrirDetail({ ...impression, nom }, fiche));
      return el('li', { classe: 'atelier3d-carte' },
        fiche,
        el('span', { 'data-etat': etat, texte: IMPRESSIONS[etat] ?? 'État non renseigné' }),
        el('small', {}, depart ? horodatage(depart) : 'Départ inconnu', ' · ',
          Number.isFinite(minutes) ? duree(minutes) : 'Durée inconnue'));
    }));
  }

  function afficherResultatsRecherche(page) {
    const { impressions, limiteAtteinte } = resultatRecherche;
    const pages = Math.ceil(impressions.length / TAILLE_PAGE);
    pageHistorique = Math.max(1, Math.min(page, pages));
    suiteHistorique = pageHistorique < pages;
    const nombreResultats = impressions.length;
    const message = nombreResultats
      ? nombreResultats + (nombreResultats === 1 ? ' résultat' : ' résultats') + ' · Page ' + pageHistorique + ' sur ' + pages + '.'
      : 'Aucune impression ne correspond aux filtres.';
    statutHistorique.textContent = message + (limiteAtteinte
      ? ' Recherche limitée aux ' + criteresRecherche.plage + ' dernières fiches.' : '');
    const debut = (pageHistorique - 1) * TAILLE_PAGE;
    afficherImpressions(impressions.slice(debut, debut + TAILLE_PAGE));
    pagination(false);
  }

  function reinitialiserRecherche() {
    criteresRecherche = resultatRecherche = null;
    recherche.value = filtre.value = '';
    plage.value = String(PLAGE_PAR_DEFAUT);
    effacerRecherche.hidden = true;
  }

  filtres.addEventListener('submit', event => {
    event.preventDefault();
    if (lancerRecherche.getAttribute('aria-disabled') === 'true') return;
    criteresRecherche = { texte: recherche.value.slice(0, 120), etat: filtre.value, plage: Number(plage.value) };
    effacerRecherche.hidden = false;
    void chargerHistorique(1);
  });
  effacerRecherche.addEventListener('click', () => {
    reinitialiserRecherche();
    recherche.focus({ preventScroll: true });
    void chargerHistorique(1);
  });

  async function chargerHistorique(page) {
    if (!visible || historique.hidden || !autorise()) return;
    requeteHistorique?.abort();
    requeteHistorique = null;
    const imprimante = dernier?.imprimante;
    const criteres = criteresRecherche;
    resultatRecherche = null;
    pageHistorique = page;
    suiteHistorique = false;
    zoneRecherche.hidden = !imprimante;
    liste.replaceChildren();
    liste.removeAttribute('aria-busy');
    pagination(Boolean(imprimante));
    if (!imprimante) {
      statutHistorique.textContent = 'Sélectionnez une Kobra dans les Réglages pour consulter son historique.';
      return;
    }
    const controle = new AbortController();
    requeteHistorique = controle;
    liste.setAttribute('aria-busy', 'true');
    statutHistorique.textContent = criteres ? 'Recherche dans l’historique…' : 'Lecture de l’historique…';
    const lirePage = numero => jsonGet(RACINE + 'historique?' + new URLSearchParams({ page: numero, imprimante }),
      { signal: controle.signal });
    try {
      const resultat = criteres ? await rechercherHistorique(criteres, lirePage, controle.signal) : await lirePage(page);
      if (controle.signal.aborted || !autorise() || dernier?.imprimante !== imprimante) return;
      if (resultat.etat !== 'disponible') {
        statutHistorique.textContent = ERREURS_HISTORIQUE[resultat.etat] ?? 'Historique Anycubic indisponible.';
        return;
      }
      if (criteres) {
        resultatRecherche = resultat;
        afficherResultatsRecherche(page);
        return;
      }
      suiteHistorique = resultat.suite;
      const nombreImpressions = resultat.impressions.length;
      statutHistorique.textContent = nombreImpressions
        ? 'Page ' + pageHistorique + ' · ' + nombreImpressions + (nombreImpressions === 1 ? ' impression' : ' impressions')
        : page === 1 && !suiteHistorique ? 'Aucune impression remontée.' : 'Aucune impression sur cette page.';
      afficherImpressions(resultat.impressions);
    } catch {
      if (!controle.signal.aborted && autorise()) statutHistorique.textContent = 'Historique Anycubic indisponible.';
    } finally {
      if (requeteHistorique === controle) {
        requeteHistorique = null;
        liste.removeAttribute('aria-busy');
        pagination(false);
      }
    }
  }

  for (const [bouton, decalage] of [[precedent, -1], [suivant, 1], [relireHistorique, 0]]) {
    bouton.addEventListener('click', () => {
      if (bouton.getAttribute('aria-disabled') === 'true') return;
      const page = pageHistorique + decalage;
      if (decalage && resultatRecherche) afficherResultatsRecherche(page);
      else void chargerHistorique(page);
    });
  }

  function afficherReglages(resultat) {
    const imprimantes = resultat?.imprimantes ?? [];
    choisir.replaceChildren(
      el('option', { value: '', disabled: true, texte: imprimantes.length ? 'Choisir une Kobra S1' : 'Aucune imprimante disponible' }),
      ...imprimantes.map(({ id, nom }) => el('option', { value: id, texte: nom })));
    choisir.value = resultat?.imprimante ?? '';
    choisir.disabled = ecriture || !imprimantes.length;
    // « Parc » n’a de sens qu’avec plusieurs imprimantes : seule, la Kobra est déjà dans « Maintenant ». Affiché, il
    // reste visible : une panne passagère du catalogue (liste vide) ne fait pas quitter la rubrique.
    boutonParc.hidden = imprimantes.length < 2 && parc.element.hidden;
    renommage.actualiser(resultat);
    reconnecter.hidden = !resultat?.compte_associe;
    dissocier.hidden = Boolean(resultat && !resultat.compte_associe && resultat.connexion?.compte !== 'session_obtenue');
    dissocier.disabled = ecriture;
    reconnecter.disabled = enregistrer.disabled = ecriture || resultat?.profil !== 'profil_disponible';
    statutCompte.textContent = !resultat ? 'État du compte indisponible.'
      : resultat.compte_associe ? 'Compte associé.' : 'Aucun compte associé.';
    enregistrer.textContent = resultat?.compte_associe ? 'Remplacer le compte' : 'Associer le compte';
    const date = resultat?.derniere_actualisation ?? dernier?.derniere_actualisation;
    actualisation.replaceChildren(date ? horodatage(date) : 'Aucune actualisation Cloud');
    dateLecture.replaceChildren(...(resultat?.derniere_lecture
      ? ['Dernière tentative · ', horodatage(resultat.derniere_lecture), ' · Prochaine lecture dans ' + resultat.relecture_s + ' s']
      : []));
    const etapes = resultat?.connexion;
    const etatMachine = resultat?.machine?.statut;
    const statutKobra = ['fraiche', 'inconnue'].includes(etatMachine?.fraicheur)
      ? MACHINE[etatMachine.valeur] : undefined;
    const etape = (libelle, valeur) => el('div', { classe: 'atelier3d-mesure' },
      el('dt', { texte: libelle }), el('dd', {}, valeur));
    resumeConnexion.textContent = resumerConnexion(resultat);
    etapesConnexion.replaceChildren(
      etape('Certificats MQTT', TLS[etapes?.certificats] ?? 'Non vérifiés'),
      etape('Compte Anycubic', COMPTE[etapes?.compte] ?? 'Non vérifié'),
      etape('Broker MQTT', BROKER[resultat?.mqtt] ?? 'Connexion non tentée'),
      etape('Imprimante', statutKobra ?? 'État inconnu'),
      etape('Dernier relevé MQTT', etapes?.dernier_rapport_mqtt
        ? horodatage(etapes.dernier_rapport_mqtt, true) : 'Aucun reçu'));
    if (resultat?.version) numeroVersion.textContent = 'Iportail ' + resultat.version;
  }

  let certificats, affichageCertificats, recuperation = false, erreurCertificats = false;

  function afficherCertificats() {
    const date = certificats?.installee_le;
    const aReinstaller = certificats?.etat === 'a_reinstaller';
    const droits = certificats?.cause === 'droits_dossier';
    const enCours = recuperation || certificats?.en_cours;
    const masquer = certificats ? Boolean(date) : dernier?.mqtt !== 'mqtt_certificats_absents';
    const rendu = JSON.stringify([date, aReinstaller, droits, enCours, erreurCertificats, masquer]);
    if (rendu === affichageCertificats) return;
    affichageCertificats = rendu;
    const message = enCours ? 'Récupération des certificats en cours…'
      : erreurCertificats ? 'La récupération des certificats a échoué.'
        : droits ? 'Droits du dossier trop ouverts. Matériel MQTT historique non repris.'
          : aReinstaller ? 'Certificats MQTT à réinstaller.' : '';
    const contenu = message ? [message] : [];
    if (date && !enCours) {
      if (message) contenu.push(' · ');
      contenu.push('Présents · Installés le ', horodatage(date));
    }
    if (!contenu.length) contenu.push(certificats ? 'Absents.' : 'État des certificats indisponible.');
    etatCertificats.replaceChildren(...contenu);
    retourCertificatsSuivi.textContent = message;
    const libelle = erreurCertificats && !enCours ? 'Réessayer' : date ? 'Remplacer' : RECUPERER_CERTIFICATS;
    for (const bouton of [boutonCertificats, boutonCertificatsSuivi]) {
      bouton.textContent = libelle;
      if (enCours) bouton.setAttribute('aria-disabled', 'true');
      else bouton.removeAttribute('aria-disabled');
    }
    if (masquer && document.activeElement === boutonCertificatsSuivi) retourSuivi.focus();
    boutonCertificatsSuivi.hidden = masquer;
    suiviCertificats.classList.toggle('atelier3d-certificats-visible', !masquer || Boolean(message));
  }

  async function chargerCertificats(signal) {
    try {
      const resultat = await jsonGet(RACINE + 'certificats', { signal });
      if (signal.aborted || !visible || !autorise()) return;
      certificats = resultat;
    } catch {
      if (signal.aborted || !visible || !autorise()) return;
    }
    afficherCertificats();
  }

  async function recupererCertificats() {
    if (ecriture || recuperation || certificats?.en_cours || !autorise()) return;
    recuperation = ecriture = true;
    erreurCertificats = false;
    requete?.abort();
    requete = null;
    enregistrer.disabled = reconnecter.disabled = dissocier.disabled = choisir.disabled = true;
    afficherCertificats();
    const resultat = await api('prive/atelier3d/certificats', { method: 'POST' });
    recuperation = ecriture = false;
    if (ferme || !autorise()) return;
    erreurCertificats = !resultat.ok;
    if (resultat.ok) {
      certificats = { ...resultat.donnees, en_cours: false };
      messageCloud('Lecture du Cloud Anycubic…');
    }
    afficherCertificats();
    afficherReglages(dernier);
    void charger();
  }
  boutonCertificats.addEventListener('click', () => void recupererCertificats());
  boutonCertificatsSuivi.addEventListener('click', () => void recupererCertificats());

  async function charger() {
    if (!visible || !autorise() || requete || ecriture) return;
    const controle = new AbortController();
    requete = controle;
    grille.setAttribute('aria-busy', 'true');
    for (const bouton of boutonsActualiser) bouton.setAttribute('aria-disabled', 'true');
    const lectureCertificats = chargerCertificats(controle.signal);
    try {
      const resultat = await jsonGet(RACINE + 'etat', { signal: controle.signal });
      if (controle.signal.aborted || !visible || !autorise()) return;
      pastilleDemo.hidden = resultat.demonstration !== true;
      const message = [resultat.demonstration === true && 'Démonstration : données fictives.', ETATS[resultat.etat],
        FLUX[resultat.connexion?.flux] ?? MQTT[resultat.mqtt]].filter(Boolean).join(' ');
      messageCloud(message);
      statut.hidden = resultat.etat === 'disponible';
      const selectionChangee = dernier?.imprimante !== resultat.imprimante;
      if (selectionChangee) {
        boiteNotifications.oublier();
        retourSechage.textContent = '';
        retourSechage.hidden = true;
      }
      dernier = resultat;
      if (!certificats) afficherCertificats();
      const nom = resultat.imprimantes?.find(machine => machine.id === resultat.imprimante)?.nom;
      afficher(resultat.machine, resultat.ace, nom, resultat.temperatures_recentes,
        !['disponible', 'detail_indisponible'].includes(resultat.etat),
        resultat.chronologie_impression, resultat.apercu_impression, resultat.alertes_thermiques);
      actualiserCommandes(resultat);
      apercuFile.retablir();
      if (!suivi.hidden) void apercuFile.actualiser(resultat.imprimante);
      afficherReglages(resultat);
      parc.afficher(resultat);
      if (selectionChangee) {
        tendances.fermer();
        // Rubrique Entretien affichée : elle relit le carnet de la nouvelle imprimante.
        if (entretien.section.hidden) entretien.fermer();
        else entretien.ouvrir();
        diagnostic.fermer();
        micrologiciel.fermer();
        fermerConsignes();
        fermerDetail();
        reinitialiserRecherche();
        void chargerHistorique(1);
      }
    } catch {
      if (controle.signal.aborted || !visible || !autorise()) return;
      messageCloud(ETATS.lecteur_indisponible);
      apercuFile.vider();
      const archiver = mesures => Object.fromEntries(Object.entries(mesures).map(([nom, mesure]) =>
        [nom, { ...mesure, fraicheur: 'archive' }]));
      if (dernier) {
        const nom = dernier.imprimantes?.find(machine => machine.id === dernier.imprimante)?.nom;
        const boitiers = dernier.ace.boitiers.map(boitier => ({
          ...boitier, mesures: archiver(boitier.mesures),
          emplacements: boitier.emplacements.map(slot => ({ ...slot, mesures: archiver(slot.mesures) })),
        }));
        afficher(archiver(dernier.machine), { ...dernier.ace, boitiers }, nom, dernier.temperatures_recentes, true,
          dernier.chronologie_impression, null, dernier.alertes_thermiques);
      } else afficher();
      actualiserCommandes(null);
      afficherReglages(null);
      parc.afficher(dernier, true);
    } finally {
      await lectureCertificats;
      if (requete === controle) {
        requete = null;
        grille.setAttribute('aria-busy', 'false');
        for (const bouton of boutonsActualiser) bouton.removeAttribute('aria-disabled');
      }
    }
  }

  async function modifier(action, donnees, zone, enCours, succes, erreur) {
    if (ecriture || !autorise()) return;
    ecriture = true;
    requete?.abort();
    requete = null;
    enregistrer.disabled = reconnecter.disabled = dissocier.disabled = choisir.disabled = true;
    zone.textContent = enCours;
    const resultat = await api('prive/atelier3d/' + action, { method: 'POST', corps: donnees });
    ecriture = false;
    if (ferme || !autorise()) return;
    zone.textContent = resultat.ok ? succes : erreur;
    if (resultat.ok || action === 'dissociation') {
      if (action === 'compte' || action === 'dissociation') email.value = '';
      if (action === 'dissociation') {
        password.value = '';
        camera.fermer();
        envoiFichier.annulerPreparation();
        if (confirmation.open) confirmation.close('annuler');
        fermerConsignes();
        fermerDetail();
        apercuFichier.fermer();
        gestionFichiers.fermer();
        fichiersImprimante.fermer();
        requeteHistorique?.abort();
        requeteFichiers?.abort();
        reinitialiserRecherche();
        liste.replaceChildren();
        dossierActif = 'racine';
        pageFichiers = 1;
        casesFichiers = [];
        destinationsFichiers = [];
        quitterSelectionFichiers();
        afficherReglages(resultat.ok ? { compte_associe: false } : null);
      }
      dernier = null;
      boiteNotifications.oublier();
      tendances.fermer();
      actualisation.textContent = 'Aucune actualisation Cloud';
      for (const zone of [infosBandeau, zoneChronologie, zoneThermique, colonneMachine, zoneStatistiques, zoneAce]) zone.replaceChildren();
      media.apercu();
      alertesThermiques.afficher();
      if (action !== 'imprimante') parc.afficher();
      messageCloud('Lecture du Cloud Anycubic…');
    } else afficherReglages(dernier);
    void charger();
    return resultat.ok;
  }

  async function ouvrirDepuisParc(id, zone) {
    if (!autorise() || !visible) return;
    if (id === dernier?.imprimante || await modifier('imprimante', { id }, zone, 'Sélection en cours…',
      '', 'Sélection indisponible. Actualisez le parc.')) {
      if (!parc.element.hidden) montrer(suivi);
    }
  }

  formulaire.addEventListener('submit', event => {
    event.preventDefault();
    if (enregistrer.disabled) return;
    const identifiants = { email: email.value, password: password.value };
    password.value = '';
    void modifier('compte', identifiants, retour, 'Association en cours…',
      'Compte associé.', 'Association refusée ou indisponible.');
  });
  reconnecter.addEventListener('click', () => {
    void modifier('reconnexion', {}, retour, 'Reconnexion en cours…',
      'Compte reconnecté.', 'Reconnexion refusée ou indisponible.');
  });
  dissocier.addEventListener('click', () => {
    if (dissocier.disabled || !visible || !autorise()) return;
    saisieDissociation.value = '';
    confirmerDissociation.disabled = true;
    dissocier.focus({ preventScroll: true });
    confirmationCompte.showModal();
  });
  saisieDissociation.addEventListener('input', () => {
    confirmerDissociation.disabled = saisieDissociation.value !== 'DISSOCIER';
  });
  confirmationCompte.addEventListener('close', () => {
    const choix = confirmationCompte.returnValue;
    const saisie = saisieDissociation.value;
    confirmationCompte.returnValue = saisieDissociation.value = '';
    if (choix !== 'dissocier' || saisie !== 'DISSOCIER' || !visible || !autorise()) return;
    void modifier('dissociation', { saisie }, retour, 'Dissociation en cours…',
      'Compte dissocié.', 'La dissociation n’a pas abouti. Réessayez.');
  });
  choisir.addEventListener('change', () => {
    if (choisir.value === dernier?.imprimante) return;
    void modifier('imprimante', { id: choisir.value }, retourSelection, 'Sélection en cours…',
      'Imprimante sélectionnée.', 'Sélection indisponible. Actualisez le catalogue.');
  });
  for (const bouton of boutonsActualiser) bouton.addEventListener('click', () => void charger());

  const fenetre = equiperFenetre(dialogue, barre, {
    id: 'atelier3d', titre: 'Atelier 3D', systeme: 'atelier3d', source, autorise, privee: true, ouvrir: false,
    focusInitial: retourSuivi,
    surVisibilite(affichee) {
      visible = affichee;
      if (!visible) {
        camera.fermer();
        envoiFichier.annulerPreparation();
        if (confirmation.open) confirmation.close('annuler');
        if (confirmationCompte.open) confirmationCompte.close('annuler');
        catalogueFilaments.fermer();
        entretien.fermer();
        diagnostic.fermer();
        micrologiciel.fermer();
        renommage.fermer();
        fermerConsignes();
        apercuFichier.fermer();
        gestionFichiers.fermer();
        tendances.fermer();
        fermerDetail();
        requete?.abort();
        requeteHistorique?.abort();
        requeteFichiers?.abort();
        fichiersImprimante.fermer();
        password.value = '';
      } else {
        void charger();
        if (!historique.hidden && !vueNotifications.hidden) void boiteNotifications.lire();
        else if (!historique.hidden) void chargerHistorique(pageHistorique);
        if (!fichiers.hidden && sourceFichiers.value === 'cloud') void chargerFichiers(dossierActif, pageFichiers);
        else if (!fichiers.hidden) fichiersImprimante.actualiser();
      }
    },
  });
  const minuterie = setInterval(() => { if (!document.hidden) void charger(); }, 20_000);
  const ajusterFile = () => apercuFile.ajuster();
  addEventListener('resize', ajusterFile);
  // Une alerte qui apparaît ou une police plus haute réduit la place sans redimensionner la fenêtre.
  const observateurFile = new ResizeObserver(ajusterFile);
  for (const n of [statut, alerteMachine, alertesThermiques.element, zoneAce]) observateurFile.observe(n);
  dialogue.addEventListener('close', () => {
    ferme = true;
    apercuFile.oublier();
    removeEventListener('resize', ajusterFile);
    observateurFile.disconnect();
    camera.detruire();
    confirmation.remove();
    confirmationCompte.remove();
    fermerDetail();
    dialogueFiche.remove();
    tendances.fermer();
    tendances.dialogue.remove();
    catalogueFilaments.fermer();
    catalogueFilaments.dialogue.remove();
    entretien.fermer();
    diagnostic.fermer();
    micrologiciel.fermer();
    diagnostic.dialogue.remove();
    micrologiciel.dialogue.remove();
    renommage.fermer();
    renommage.dialogue.remove();
    for (const { feuille } of Object.values(consignes)) feuille.remove();
    apercuFichier.fermer();
    apercuFichier.dialogue.remove();
    gestionFichiers.fermer();
    gestionFichiers.dialogue.remove();
    requeteHistorique?.abort();
    requeteFichiers?.abort();
    fichiersImprimante.fermer();
    clearInterval(minuterie);
    dialogue.remove();
  }, { once: true });
  fenetre.montrer();
  return dialogue;
}
