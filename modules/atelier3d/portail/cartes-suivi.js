import { api, el, svg } from '/app/socle.js';
import { RACINE, MACHINE, ACE, SOURCES, FR } from './libelles-atelier.js';

export const HEURE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
const HEURE_JOUR = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'medium' });
const JOUR = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short' });
const FIN_HEURE = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short' });
const FIN_DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const FIN_JOUR = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });

export function horodatage(valeur, relative = false) {
  const date = valeur && new Date(valeur);
  if (!date || !Number.isFinite(date.getTime())) return 'Heure inconnue';
  const format = relative && JOUR.format(date) === JOUR.format(new Date()) ? HEURE_JOUR : HEURE;
  return el('time', { datetime: valeur, texte: format.format(date) });
}

export function tailleFichier(octets) {
  if (!Number.isSafeInteger(octets) || octets < 0) return '';
  const [unite, diviseur] = octets >= 1e9 ? ['Go', 1e9] : octets >= 1e6 ? ['Mo', 1e6]
    : octets >= 1e3 ? ['ko', 1e3] : ['o', 1];
  return FR.format(octets / diviseur) + ' ' + unite;
}

export function qualite(mesure) {
  if (!mesure) return 'Non remonté';
  const source = SOURCES[mesure.source];
  const prefixe = { ancienne: 'Ancien relevé · ', archive: 'Dernier relevé avant interruption · ',
    inconnue: 'Fraîcheur inconnue · ' }[mesure.fraicheur] ?? '';
  return [prefixe, source ? source + ' · ' : '', horodatage(mesure.horodatage, true)];
}

export const nombre = (valeur, unite) => Number.isFinite(valeur) ? FR.format(valeur) + unite : '—';

export function duree(minutes) {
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

export function carteMachine(mesures = {}, nom = 'Kobra S1', reglages = [], id = 'atelier3d-kobra') {
  // Une seule ligne de boutons : chaque réglage s’ouvre dans sa feuille pour garder le Résumé sur un écran.
  const actions = reglages.filter(Boolean);
  return el('section', { classe: 'atelier3d-carte', 'aria-labelledby': id },
    el('h2', { id, texte: nom }),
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

export function miniatureImpression(reference, interrogerMachine = false) {
  if (typeof reference !== 'string' || !/^[a-f0-9]{32}$/.test(reference)) return null;
  const image = el('img', { classe: 'atelier3d-apercu-impression', alt: 'Aperçu du fichier d’impression', loading: 'lazy',
    width: 112, height: 112, src: RACINE + 'apercu-impression?' + new URLSearchParams({ ref: reference }) });
  const retirer = () => {
    image.dispatchEvent(new Event('atelier3d-apercu-indisponible'));
    image.remove();
  };
  image.addEventListener('error', async () => {
    if (interrogerMachine && image.isConnected) {
      const r = await api('prive/atelier3d/apercu-impression/actualiser', { method: 'POST', corps: { ref: reference } });
      if (r.ok && image.isConnected) {
        image.addEventListener('error', retirer, { once: true });
        image.src = RACINE + 'apercu-impression?' + new URLSearchParams({ ref: reference });
        return;
      }
    }
    retirer();
  }, { once: true });
  return image;
}

// Bandeau d’impression du résumé : état, fichier, progression et durées, toujours au-dessus de la grille.
// Les commandes d’impression, persistantes, sont rangées à côté par ouvrirApp().
export function infosImpression(mesures = {}, apercu, archive, interrogerMachine = false) {
  const progression = mesures.progression_pct;
  const fin = !archive && !['en_pause', 'pause_en_cours', 'arret_en_cours'].includes(mesures.statut?.valeur)
    ? mesures.fin_estimee : null;
  const image = archive ? null : miniatureImpression(apercu, interrogerMachine);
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

export function carteChronologie(chronologie = []) {
  const phases = chronologie.filter(phase => Object.hasOwn(MACHINE, phase.valeur)).slice(-8);
  if (!phases.length) return null;
  return el('section', { classe: 'atelier3d-carte atelier3d-chronologie', 'aria-labelledby': 'atelier3d-chronologie' },
    el('h2', { id: 'atelier3d-chronologie', texte: 'Chronologie' }),
    el('ol', { classe: 'atelier3d-impressions' }, phases.map(phase => el('li', {},
      el('span', { texte: MACHINE[phase.valeur] }), horodatage(phase.horodatage, true)))));
}

export function carteVentilation(mesures = {}, action = null, id = 'atelier3d-ventilation') {
  const champs = [
    ['ventilateur_piece_pct', 'Ventilateur de pièce', ' %'],
    ['ventilateur_auxiliaire_pct', 'Ventilateur auxiliaire', ' %'],
    ['ventilateur_caisson_pct', 'Ventilateur de caisson', ' %'],
    ['vitesse_pct', 'Vitesse d’impression', ' %'],
    ['mode_vitesse_libelle', 'Mode de vitesse', null],
  ];
  const lignes = champs.filter(([champ]) => mesures[champ])
    .map(([champ, libelle, unite]) => ligne(libelle, mesures[champ], v => unite === null ? v : nombre(v, unite)));
  if (mesures.eclairage) lignes.push(ligne('Éclairage', mesures.eclairage,
    v => ({ allume: 'Allumé', eteint: 'Éteint' })[v] ?? 'Inconnu'));
  if (!lignes.length) return null;
  return el('section', { classe: 'atelier3d-carte atelier3d-ventilation' + (action ? ' atelier3d-ventilation-reglable' : ''),
    'aria-labelledby': id },
  el('h2', { id, texte: 'Ventilation, éclairage et vitesse' }), action, el('dl', {}, lignes));
}

export function carteStatistiques(mesures = {}, action) {
  return el('section', { classe: 'atelier3d-carte atelier3d-statistiques', 'aria-labelledby': 'atelier3d-stats' },
    el('h2', { id: 'atelier3d-stats', texte: 'Statistiques de la Kobra' }),
    el('dl', {},
      ligne('Impressions', mesures.impressions_total, v => nombre(v, '')),
      ligne('Temps d’impression', mesures.impressions_minutes, duree),
      ligne('Filament utilisé', mesures.filament_kg, v => v < 1 ? nombre(v * 1000, ' g') : nombre(v, ' kg'))), action);
}

export function carteAce(ace = {}, catalogue, imprime = false) {
  const boitiers = ace.boitiers ?? [];
  return el('section', { classe: 'atelier3d-carte', 'aria-labelledby': 'atelier3d-ace' },
    el('h2', { id: 'atelier3d-ace', texte: 'ACE et filaments' }),
    catalogue.bouton,
    boitiers.length ? boitiers.map(({ modele, mesures, emplacements, numero }) => {
      return el('div', { classe: 'atelier3d-boitier' },
        el('h3', { texte: (modele ?? 'ACE · modèle non confirmé') + ' · Boîtier ' + numero }),
        el('dl', {}, ligne('Température', mesures.temperature_c, v => nombre(v, ' °C')),
          ligne('Humidité', mesures.humidite_pct, v => nombre(v, ' %')),
          mesures.humidite_etat && ligne('Seuil humidité', mesures.humidite_etat,
            v => ({ normale: 'Normal', attention: 'Attention', critique: 'Critique' })[v] ?? '—'),
          ligne('Séchage', mesures.sechage, v => v === 'en_cours' ? 'En cours' : 'Inactif'),
          ligne('Remplacement automatique', mesures.relais, v => v === true ? 'Activé' : v === false ? 'Désactivé' : '—'),
          ligne('Filament chargé', mesures.emplacement_charge,
            v => v > 0 ? 'Emplacement ' + v : imprime ? 'Emplacement non confirmé' : 'Aucun')),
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
};

// Une action de fichier devient un pictogramme de 44 px : son libellé visible passe en infobulle et reste
// dans le document ; son nom accessible complet (« Gérer … », « Télécharger … ») ne change pas.
export function pictogrammer(action, nom) {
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
