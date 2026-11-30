import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, jsonGet } from '/app/dom.js';
import { api } from '/app/connexion.js';

const RACINE = '/admin/api/prive/atelier3d/';
const ETATS = {
  disponible: 'Catalogue Anycubic accessible.',
  detail_indisponible: 'Le catalogue répond. Le détail de la Kobra est indisponible.',
  compte_absent: 'Associez votre compte Anycubic pour afficher l’atelier.',
  session_refusee: 'Accès Anycubic refusé. Vérifiez l’accès dans « Compte Anycubic ».',
  echange_limite: 'Anycubic limite temporairement les connexions.',
  materiel_client_absent: 'Le profil client Anycubic est absent du volume privé.',
  profil_invalide: 'Le profil client Anycubic est invalide.',
  kobra_introuvable: 'Aucune Kobra S1 trouvée dans ce compte.',
  kobra_ambigue: 'Plusieurs Kobra S1 sont présentes dans ce compte.',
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

function qualite(mesure) {
  if (!mesure) return 'Non remonté';
  const source = SOURCES[mesure.source];
  const instant = mesure.horodatage ? HEURE.format(new Date(mesure.horodatage)) : 'Heure inconnue';
  const date = mesure.horodatage ? el('time', { datetime: mesure.horodatage, texte: instant }) : instant;
  const prefixe = { ancienne: 'Ancien relevé · ', archive: 'Dernier relevé avant interruption · ',
    inconnue: 'Fraîcheur inconnue · ' }[mesure.fraicheur] ?? '';
  return [prefixe, source ? source + ' · ' : '', date];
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
  const titre = el('h1', { id: 'atelier3d-titre', texte: 'Atelier 3D' });
  const barre = el('header', { classe: 'atelier3d-entete' }, titre, actualiser);
  const statut = el('p', { role: 'status', classe: 'atelier3d-statut', texte: 'Lecture du Cloud Anycubic…' });
  const dateLecture = el('p', { classe: 'atelier3d-lecture' });
  const grille = el('div', { classe: 'atelier3d-grille', 'aria-busy': 'true' });
  const retour = el('p', { role: 'status' });
  const email = el('input', { type: 'email', required: true, autocomplete: 'username', maxlength: 320 });
  const password = el('input', { type: 'password', required: true, autocomplete: 'current-password', maxlength: 512 });
  const enregistrer = el('button', { type: 'submit', texte: 'Associer le compte' });
  const formulaire = el('form', { method: 'post' }, el('label', {}, 'Adresse e-mail', email),
    el('label', {}, 'Mot de passe Anycubic', password), enregistrer, retour);
  const compte = el('details', {}, el('summary', { texte: 'Compte Anycubic' }),
    el('p', { texte: 'Pour renouveler la session, iPortail conserve les identifiants Anycubic dans le volume privé du serveur, avec accès réservé à son compte système.' }), formulaire);
  const limites = el('details', {}, el('summary', { texte: 'Fonctions indisponibles' }),
    el('p', { texte: 'Pilotage, séchage, caméra, fichiers, lancement d’impression, historique, statistiques, maintenance et notifications ne sont pas intégrés à ce suivi.' }));
  const corps = el('div', { classe: 'atelier3d-contenu' }, statut, dateLecture, grille, compte, limites);
  dialogue.append(barre, corps);
  document.body.append(dialogue);

  let requete, visible = false, ferme = false, dernier;
  const afficher = (machine, ace) => grille.replaceChildren(carteMachine(machine), carteAce(ace));
  async function charger() {
    if (!visible || !autorise() || requete) return;
    const controle = new AbortController();
    requete = controle;
    grille.setAttribute('aria-busy', 'true');
    actualiser.setAttribute('aria-disabled', 'true');
    try {
      const resultat = await jsonGet(RACINE + 'etat', { signal: controle.signal });
      if (!visible || !autorise()) return;
      const message = [ETATS[resultat.etat], MQTT[resultat.mqtt]].filter(Boolean).join(' ');
      if (statut.textContent !== message) statut.textContent = message;
      dernier = resultat;
      afficher(resultat.machine, resultat.ace);
      dateLecture.textContent = resultat.derniere_lecture
        ? 'Dernière tentative Cloud à ' + HEURE.format(new Date(resultat.derniere_lecture))
          + ' · Nouvelle lecture possible dans ' + resultat.relecture_s + ' s'
        : '';
      enregistrer.disabled = resultat.profil !== 'profil_disponible';
    } catch {
      if (controle.signal.aborted || !visible || !autorise()) return;
      statut.textContent = ETATS.lecteur_indisponible;
      const archiver = mesures => Object.fromEntries(Object.entries(mesures).map(([nom, mesure]) =>
        [nom, { ...mesure, fraicheur: 'archive' }]));
      if (dernier) afficher(archiver(dernier.machine), { ...dernier.ace, boitiers: dernier.ace.boitiers.map(boitier =>
        ({ ...boitier, mesures: archiver(boitier.mesures) })) });
      else afficher();
      dateLecture.textContent = '';
      enregistrer.disabled = true;
    } finally {
      if (requete === controle) {
        requete = null;
        grille.setAttribute('aria-busy', 'false');
        actualiser.removeAttribute('aria-disabled');
      }
    }
  }

  let association = false;
  formulaire.addEventListener('submit', async event => {
    event.preventDefault();
    if (association || enregistrer.disabled || !autorise()) return;
    association = true;
    compte.open = true;
    enregistrer.disabled = true;
    retour.textContent = 'Association en cours…';
    const corps = { email: email.value, password: password.value };
    password.value = '';
    const resultat = await api('prive/atelier3d/compte', { method: 'POST', corps });
    association = false;
    if (ferme || !autorise()) return;
    enregistrer.disabled = false;
    retour.textContent = resultat.ok ? 'Compte associé.' : 'Association refusée ou indisponible.';
    if (resultat.ok) {
      email.value = '';
      dernier = null;
      grille.replaceChildren();
      statut.textContent = 'Lecture du nouveau compte…';
      requete?.abort();
      requete = null;
      void charger();
    }
  });
  actualiser.addEventListener('click', () => void charger());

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
  const minuterie = setInterval(() => { if (!document.hidden && !association) void charger(); }, 20_000);
  dialogue.addEventListener('close', () => {
    ferme = true;
    clearInterval(minuterie);
    dialogue.remove();
  }, { once: true });
  fenetre.montrer();
  return dialogue;
}
