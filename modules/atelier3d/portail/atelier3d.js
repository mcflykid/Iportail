import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, jsonGet } from '/app/dom.js';
import { api } from '/app/connexion.js';

const RACINE = '/admin/api/prive/atelier3d/';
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
const MQTT = {
  mqtt_connecte: 'Télémétrie MQTT connectée.',
  mqtt_refuse: 'Connexion MQTT refusée.',
  mqtt_indisponible: 'Télémétrie MQTT indisponible.',
  mqtt_certificats_absents: 'Certificats MQTT absents.',
  mqtt_connexion: 'Connexion MQTT en cours.',
};
const MACHINE = {
  au_repos: 'Au repos', en_cours: 'Impression en cours', en_pause: 'En pause',
  hors_ligne: 'Hors ligne', erreur: 'Erreur signalée',
};
const ACE = {
  inventaire_inconnu: 'Inventaire ACE inconnu.',
  inventaire_invalide: 'Inventaire ACE illisible.',
  kobra_sans_ace: 'Le détail de la Kobra ne signale aucun ACE.',
};
const SOURCES = { cloud_catalogue: 'Catalogue Cloud', cloud_http: 'Détail Cloud', cloud_mqtt: 'Télémétrie MQTT' };
const FR = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const HEURE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
const HEURE_JOUR = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'medium' });
const JOUR = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short' });

function horodatage(valeur, relative = false) {
  const date = valeur && new Date(valeur);
  if (!date || !Number.isFinite(date.getTime())) return 'Heure inconnue';
  const format = relative && JOUR.format(date) === JOUR.format(new Date()) ? HEURE_JOUR : HEURE;
  return el('time', { datetime: valeur, texte: format.format(date) });
}

function qualite(mesure) {
  if (!mesure) return 'Non remonté';
  const source = SOURCES[mesure.source];
  const prefixe = { ancienne: 'Ancien relevé · ', archive: 'Dernier relevé avant interruption · ',
    inconnue: 'Fraîcheur inconnue · ' }[mesure.fraicheur] ?? '';
  return [prefixe, source ? source + ' · ' : '', horodatage(mesure.horodatage, true)];
}

const nombre = (valeur, unite) => Number.isFinite(valeur) ? FR.format(valeur) + unite : '—';

function ligne(nom, mesure, formater) {
  const valeur = mesure ? formater(mesure.valeur) : '—';
  return el('div', { classe: 'atelier3d-mesure' },
    el('dt', { texte: nom }), el('dd', { 'data-fraicheur': mesure?.fraicheur ?? 'absente' },
      el('strong', { texte: valeur }), el('small', {}, qualite(mesure))));
}

function carteMachine(mesures = {}) {
  return el('section', { classe: 'atelier3d-carte', 'aria-labelledby': 'atelier3d-kobra' },
    el('h2', { id: 'atelier3d-kobra', texte: 'Kobra S1' }),
    el('dl', {}, ligne('État', mesures.statut, v => MACHINE[v] ?? '—'),
      ligne('Buse', mesures.buse_c, v => nombre(v, ' °C')),
      ligne('Plateau', mesures.plateau_c, v => nombre(v, ' °C')),
      mesures.progression_pct ? ligne('Progression', mesures.progression_pct, v => nombre(v, ' %')) : null));
}

function carteAce(ace = {}) {
  const boitiers = ace.boitiers ?? [];
  return el('section', { classe: 'atelier3d-carte', 'aria-labelledby': 'atelier3d-ace' },
    el('h2', { id: 'atelier3d-ace', texte: 'ACE et filaments' }),
    boitiers.length ? boitiers.map(({ modele, mesures }, i) => {
      const emplacements = mesures.emplacements;
      return el('div', { classe: 'atelier3d-boitier' },
        el('h3', { texte: (modele ?? 'ACE · modèle non confirmé') + (boitiers.length > 1 ? ' ' + (i + 1) : '') }),
        el('dl', {}, ligne('Température', mesures.temperature_c, v => nombre(v, ' °C')),
          ligne('Humidité', mesures.humidite_pct, v => nombre(v, ' %')),
          ligne('Emplacements signalés', emplacements, v => String(v.length))),
        emplacements?.valeur.length ? el('ul', { classe: 'atelier3d-emplacements' }, emplacements.valeur.map(slot =>
          el('li', {}, el('span', { texte: 'Emplacement ' + slot.numero }),
            el('strong', { texte: Number.isFinite(slot.quantite_pct)
              ? nombre(slot.quantite_pct, ' %') + ' de filament restant' : 'Quantité non remontée' })))) : null);
    }) : el('p', { texte: ACE[ace.etat] ?? ACE.inventaire_inconnu }));
}

export function ouvrirApp({ source, autorise }) {
  if (!autorise()) return null;
  if (restaurerFenetre('atelier3d')) return document.querySelector('.atelier3d-fenetre');
  const version = new URL(import.meta.url).search;
  if (!document.querySelector('link[data-atelier3d]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: new URL('atelier3d.css' + version, import.meta.url).href, 'data-atelier3d': '' }));
  }
  const dialogue = el('dialog', { classe: 'atelier3d-fenetre', 'aria-labelledby': 'atelier3d-titre' });
  const actualiser = el('button', { type: 'button', texte: 'Actualiser' });
  const actualiserSuivi = el('button', { type: 'button', texte: 'Actualiser' });
  // Le même chargement est proposé dans l’en-tête du suivi et dans les Réglages.
  const boutonsActualiser = [actualiser, actualiserSuivi];
  const boutonReglages = el('button', { type: 'button', texte: 'Réglages', 'aria-controls': 'atelier3d-reglages' });
  const retourSuivi = el('button', { type: 'button', texte: 'Retour au suivi', hidden: true });
  const titre = el('h1', { id: 'atelier3d-titre', texte: 'Atelier 3D' });
  const barre = el('header', { classe: 'atelier3d-entete' }, titre, el('div', { classe: 'atelier3d-actions' },
    retourSuivi, boutonReglages, actualiserSuivi));
  const statut = el('p', { role: 'status', classe: 'atelier3d-statut', texte: 'Lecture du Cloud Anycubic…' });
  const grille = el('div', { classe: 'atelier3d-grille', 'aria-busy': 'true' });
  const retour = el('p', { role: 'status' });
  const statutCompte = el('p', { texte: 'Vérification du compte…' });
  const email = el('input', { type: 'email', required: true, autocomplete: 'username', maxlength: 320 });
  const password = el('input', { type: 'password', required: true, autocomplete: 'current-password', maxlength: 512 });
  const enregistrer = el('button', { type: 'submit', texte: 'Associer le compte', disabled: true });
  const reconnecter = el('button', { type: 'button', texte: 'Reconnecter le compte', hidden: true, disabled: true });
  const formulaire = el('form', { method: 'post' }, el('label', {}, 'Adresse e-mail', email),
    el('label', {}, 'Mot de passe Anycubic', password), enregistrer);
  const compte = el('details', { classe: 'atelier3d-carte' }, el('summary', { texte: 'Compte Anycubic' }),
    statutCompte, reconnecter,
    el('p', { texte: 'iPortail conserve les identifiants Anycubic dans son volume privé pour renouveler la session.' }),
    formulaire, retour);
  const limites = el('details', {}, el('summary', { texte: 'Fonctions indisponibles' }),
    el('p', { texte: 'Pilotage, séchage, caméra, fichiers, lancement d’impression, historique, statistiques, maintenance et notifications ne sont pas intégrés à ce suivi.' }));
  const suivi = el('div', {}, statut, grille, limites);
  const titreReglages = el('h2', { id: 'atelier3d-titre-reglages', tabindex: '-1', texte: 'Réglages' });
  const connexion = el('p', { role: 'status', texte: statut.textContent });
  const choisir = el('select', { disabled: true });
  const retourSelection = el('p', { role: 'status' });
  const actualisation = el('p', {}, 'Aucune actualisation Cloud');
  const dateLecture = el('p', { classe: 'atelier3d-lecture' });
  const numeroVersion = el('p', {}, 'Version indisponible');
  const section = (titre, ...contenu) => el('section', { classe: 'atelier3d-carte' },
    el('h3', { texte: titre }), ...contenu);
  const reglages = el('section', { id: 'atelier3d-reglages', 'aria-labelledby': titreReglages.id, hidden: true },
    titreReglages, el('div', { classe: 'atelier3d-reglages-grille' },
      section('Connexion et suivi', connexion, el('label', {}, 'Imprimante suivie', choisir), retourSelection),
      compte,
      section('Dernière actualisation', actualisation, dateLecture, actualiser),
      section('Version', numeroVersion)));
  const corps = el('div', { classe: 'atelier3d-contenu' }, suivi, reglages);
  dialogue.append(barre, corps);
  document.body.append(dialogue);

  function montrerReglages(ouvrir) {
    reglages.hidden = !ouvrir;
    suivi.hidden = ouvrir;
    retourSuivi.hidden = !ouvrir;
    boutonReglages.hidden = ouvrir;
    actualiserSuivi.hidden = ouvrir;
    corps.scrollTop = 0;
    if (!ouvrir) password.value = '';
    (ouvrir ? titreReglages : boutonReglages).focus();
  }
  boutonReglages.addEventListener('click', () => montrerReglages(true));
  retourSuivi.addEventListener('click', () => montrerReglages(false));
  dialogue.addEventListener('cancel', event => {
    if (reglages.hidden) return;
    event.preventDefault();
    montrerReglages(false);
  });
  compte.addEventListener('toggle', () => { if (!compte.open) password.value = ''; });

  let requete, visible = false, ferme = false, dernier, ecriture = false;
  const afficher = (machine, ace) => grille.replaceChildren(carteMachine(machine), carteAce(ace));
  const messageCloud = message => {
    if (statut.textContent !== message) statut.textContent = connexion.textContent = message;
  };
  function afficherReglages(resultat) {
    const imprimantes = resultat?.imprimantes ?? [];
    choisir.replaceChildren(
      el('option', { value: '', disabled: true, texte: imprimantes.length ? 'Choisir une Kobra S1' : 'Aucune imprimante disponible' }),
      ...imprimantes.map(({ id, nom }) => el('option', { value: id, texte: nom })));
    choisir.value = resultat?.imprimante ?? '';
    choisir.disabled = ecriture || !imprimantes.length;
    reconnecter.hidden = !resultat?.compte_associe;
    reconnecter.disabled = enregistrer.disabled = ecriture || resultat?.profil !== 'profil_disponible';
    statutCompte.textContent = !resultat ? 'État du compte indisponible.'
      : resultat.compte_associe ? 'Compte associé.' : 'Aucun compte associé.';
    enregistrer.textContent = resultat?.compte_associe ? 'Remplacer le compte' : 'Associer le compte';
    const date = resultat?.derniere_actualisation ?? dernier?.derniere_actualisation;
    actualisation.replaceChildren(date ? horodatage(date) : 'Aucune actualisation Cloud');
    dateLecture.replaceChildren(...(resultat?.derniere_lecture
      ? ['Dernière tentative · ', horodatage(resultat.derniere_lecture), ' · Prochaine lecture dans ' + resultat.relecture_s + ' s']
      : []));
    if (resultat?.version) numeroVersion.textContent = 'iPortail ' + resultat.version;
  }

  async function charger() {
    if (!visible || !autorise() || requete || ecriture) return;
    const controle = new AbortController();
    requete = controle;
    grille.setAttribute('aria-busy', 'true');
    for (const bouton of boutonsActualiser) bouton.setAttribute('aria-disabled', 'true');
    try {
      const resultat = await jsonGet(RACINE + 'etat', { signal: controle.signal });
      if (controle.signal.aborted || !visible || !autorise()) return;
      const message = [ETATS[resultat.etat], MQTT[resultat.mqtt]].filter(Boolean).join(' ');
      messageCloud(message);
      dernier = resultat;
      afficher(resultat.machine, resultat.ace);
      afficherReglages(resultat);
    } catch {
      if (controle.signal.aborted || !visible || !autorise()) return;
      messageCloud(ETATS.lecteur_indisponible);
      const archiver = mesures => Object.fromEntries(Object.entries(mesures).map(([nom, mesure]) =>
        [nom, { ...mesure, fraicheur: 'archive' }]));
      if (dernier) afficher(archiver(dernier.machine), { ...dernier.ace, boitiers: dernier.ace.boitiers.map(boitier =>
        ({ ...boitier, mesures: archiver(boitier.mesures) })) });
      else afficher();
      afficherReglages(null);
    } finally {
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
    enregistrer.disabled = reconnecter.disabled = choisir.disabled = true;
    zone.textContent = enCours;
    const resultat = await api('prive/atelier3d/' + action, { method: 'POST', corps: donnees });
    ecriture = false;
    if (ferme || !autorise()) return;
    zone.textContent = resultat.ok ? succes : erreur;
    if (resultat.ok) {
      if (action === 'compte') email.value = '';
      dernier = null;
      actualisation.textContent = 'Aucune actualisation Cloud';
      grille.replaceChildren();
      messageCloud('Lecture du Cloud Anycubic…');
    } else afficherReglages(dernier);
    void charger();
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
  choisir.addEventListener('change', () => {
    if (choisir.value === dernier?.imprimante) return;
    void modifier('imprimante', { id: choisir.value }, retourSelection, 'Sélection en cours…',
      'Imprimante sélectionnée.', 'Sélection indisponible. Actualisez le catalogue.');
  });
  for (const bouton of boutonsActualiser) bouton.addEventListener('click', () => void charger());

  const fenetre = equiperFenetre(dialogue, barre, {
    id: 'atelier3d', titre: 'Atelier 3D', systeme: 'atelier3d', source, autorise, privee: true, ouvrir: false,
    surVisibilite(affichee) {
      visible = affichee;
      if (!visible) {
        requete?.abort();
        password.value = '';
      } else void charger();
    },
  });
  const minuterie = setInterval(() => { if (!document.hidden) void charger(); }, 20_000);
  dialogue.addEventListener('close', () => {
    ferme = true;
    clearInterval(minuterie);
    dialogue.remove();
  }, { once: true });
  fenetre.montrer();
  return dialogue;
}
