import { api } from '/app/connexion.js';
import { iconeSysteme } from '/app/affichage.js';
import { el, svg } from '/app/dom.js';
import { imageIconeApp } from '/app/icones-apps.js';
import { moduleDisponible } from '/app/modules-apps.js';
import { groupe, interrupteur, rangee } from './composants-ios.js';

const CHEMIN_DISCORD = 'prive/notifications/discord';
const CHEMIN_BILAN = 'prive/notifications/bilan/';
const AIDE = 'Comprendre les notifications';
const ABSENT = 'Aucun salon Discord : voir Salons Discord';
const ETATS = { absent: 'À ajouter', ok: 'Répond', erreur: 'Ne répond pas' };

// Pictogrammes carrés colorés (tracés Tabler, licence MIT), comme dans Réglages d’iPadOS.
const TRACES = {
  cloche: ['M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6', 'M9 17v1a3 3 0 0 0 6 0v-1'],
  banniere: ['M4 4h16a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-5a1 1 0 0 1 1 -1z', 'M7 7.5h6', 'M9 16h6', 'M10 20h4'],
  discord: ['M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-6l-4 4v-4h-4a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2z'],
  serveur: ['M4 4h16v6h-16z', 'M4 14h16v6h-16z', 'M8 7h.01', 'M8 17h.01'],
  nas: ['M4 3h16v18h-16z', 'M4 12h16', 'M7 8h.1', 'M10 8h.1', 'M7 16h.1', 'M10 16h.1'],
  disque: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0'],
  sauvegarde: ['M3 12a9 9 0 1 1 2.6 6.4', 'M3 4v8h8', 'M12 8v4l3 2'],
  alerte: ['M12 4l9 16h-18z', 'M12 10v4', 'M12 17h.01'],
  cadenas: ['M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z', 'M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0', 'M8 11v-4a4 4 0 1 1 8 0v4'],
  miseajour: ['M12 4v12', 'M7 11l5 5l5 -5', 'M5 20h14'],
  imprimante: ['M7 8v-5h10v5', 'M7 17h-4v-9h18v9h-4', 'M7 14h10v7h-10z'],
  maison: ['M4 11l8 -7l8 7', 'M6 10v10h12v-10'],
  wifi: ['M3 8a14 14 0 0 1 18 0', 'M6 12a9 9 0 0 1 12 0', 'M9 16a4 4 0 0 1 6 0', 'M12 20h.01'],
  bilan: ['M5 20v-10', 'M12 20v-16', 'M19 20v-7'],
  meteo: ['M7 18a4 4 0 1 1 .8 -7.9a5 5 0 0 1 9.2 1.9a4 4 0 0 1 0 6z'],
  soleil: ['M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', 'M12 3v2', 'M12 19v2', 'M3 12h2', 'M19 12h2', 'M5.6 5.6l1.4 1.4', 'M17 17l1.4 1.4', 'M5.6 18.4l1.4 -1.4', 'M17 7l1.4 -1.4'],
  lune: ['M20 14.5a8 8 0 0 1 -10.5 -10.5a8 8 0 1 0 10.5 10.5z'],
  journal: ['M6 4h12v16h-12z', 'M9 9h6', 'M9 13h6', 'M9 17h3'],
  liste: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  info: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 11v5', 'M12 8h.01'],
  boucle: ['M3 12a9 9 0 1 1 2.6 6.4', 'M3 4v8h8'],
  horloge: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 7v5l3 3'],
};
const pict = (nom, couleur) => el('span', { classe: 'ios-pict', 'data-c': couleur },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, (TRACES[nom] || TRACES.info).map((d) => svg('path', { d }))));

// Pictogramme et couleur de chaque thème ; les trois groupes Discord ont leur couleur (Serveur ardoise, NAS orange, imprimante verte).
const ICONES_THEMES = {
  serveur: ['serveur', 'ardoise'], stockage: ['nas', 'orange'], disques: ['disque', 'gris'], sauvegardes: ['sauvegarde', 'vert'],
  services: ['alerte', 'violet'], securite: ['cadenas', 'rouge'], misesajour: ['miseajour', 'bleu'],
  maison: ['maison', 'noir'], reseau: ['wifi', 'cyan'], bilans: ['bilan', 'indigo'], meteo: ['meteo', 'cyan'],
};
const GROUPES = { nexus: ['Serveur', 'ardoise', 'serveur'], synology: ['NAS', 'orange', 'nas'] };
const groupeDeNom = (nom) => /nas|synology/i.test(nom) ? 'synology' : 'nexus';

// État des salons, mis en mémoire quelques secondes pour que l’en-tête ne clignote pas à chaque réaffichage.
const memoire = { liste: null, ts: 0, attente: null };
function salonsConnusDuPortail(forcer = false) {
  if (!forcer && memoire.liste && Date.now() - memoire.ts < 30000) return Promise.resolve(memoire.liste);
  memoire.attente ??= api(CHEMIN_DISCORD).then((rep) => {
    memoire.attente = null;
    if (!rep.ok || !Array.isArray(rep.donnees?.groupes)) return null;
    memoire.liste = rep.donnees.groupes.flatMap(({ salons }) => salons);
    memoire.ts = Date.now();
    return memoire.liste;
  }, () => { memoire.attente = null; return null; });
  return memoire.attente;
}
const compter = (liste) => ({ ok: liste.filter((s) => s.etat === 'ok').length, ko: liste.filter((s) => s.etat === 'erreur').length,
  absent: liste.filter((s) => s.etat === 'absent').length });
const pluriel = (n, un, plusieurs) => n + ' ' + (n > 1 ? plusieurs : un);

function pastille(etat) {
  return el('span', { classe: 'ios-notif-pastille', 'data-etat': etat, texte: ETATS[etat] ?? etat });
}

// En-tête façon iPadOS : grande icône, titre, état en une phrase et rappel des endroits actifs.
function entete({ icone, titre, texte, puces }) {
  const etat = el('p', { classe: 'ios-notif-etat', role: 'status' }, el('span', { classe: 'ios-notif-point', 'data-etat': 'attente' }),
    el('span', { texte }));
  const maj = (nature, phrase) => {
    etat.firstChild.dataset.etat = nature;
    etat.lastChild.textContent = phrase;
  };
  const noeud = el('section', { classe: 'ios-hero ios-notif-hero' }, icone, el('h3', { texte: titre }), etat,
    puces?.length ? el('div', { classe: 'ios-notif-puces' }, puces.map(([nom, actif]) =>
      el('span', { classe: 'ios-notif-puce', 'data-actif': String(actif), texte: nom }))) : null);
  return { noeud, maj };
}

function phraseSalons(liste) {
  if (!liste) return ['attente', 'Salons Discord : vérification impossible pour le moment.'];
  const { ok, ko, absent } = compter(liste);
  if (ko) return ['erreur', pluriel(ko, 'salon ne répond pas', 'salons ne répondent pas') + (ok ? ' · ' + pluriel(ok, 'répond', 'répondent') : '')];
  if (!ok) return ['attente', absent ? 'Aucun salon Discord pour l’instant.' : 'Aucun salon Discord.'];
  return ['ok', pluriel(ok, 'salon Discord répond', 'salons Discord répondent') + (absent ? ' · ' + pluriel(absent, 'à ajouter', 'à ajouter') : '')];
}

function enteteAccueil(pref) {
  const actif = pref.autoriser !== false;
  const puces = [['Portail', actif && pref.centre], ['Bannières', actif && pref.bannieres], ['Discord', actif && pref.discord]];
  if (pref.silence?.actif) puces.push(['Pause ' + pref.silence.debut + ' – ' + pref.silence.fin, true]);
  const h = entete({ icone: pict('cloche', 'rouge'), titre: 'Notifications', texte: actif ? 'Vérification des salons…' : 'En pause', puces });
  if (!actif) {
    h.maj('pause', 'En pause : aucune nouvelle notification n’est envoyée.');
    return h.noeud;
  }
  const afficher = (liste) => {
    if (!pref.discord) return h.maj('ok', 'Tout est actif · Discord est désactivé');
    const [nature, phrase] = phraseSalons(liste);
    h.maj(nature, (nature === 'ok' ? 'Tout est actif · ' : '') + phrase);
  };
  if (memoire.liste) afficher(memoire.liste);
  void salonsConnusDuPortail().then((liste) => { if (h.noeud.isConnected || !memoire.liste) afficher(liste); });
  return h.noeud;
}

function bloc(titre, lignes, pied) {
  const section = groupe(titre, lignes, pied);
  section.classList.add('ios-groupe-notifications');
  return section;
}

function statut(texte = '') {
  return el('p', { classe: 'ios-pied', role: 'status', texte });
}

function choixListe(titre, options, valeur, modifier, focus) {
  const select = el('select', { 'data-notif-focus': focus, onchange: (e) => modifier(e.currentTarget.value) },
    options.map(([id, nom]) => el('option', { value: id, selected: id === valeur, texte: nom })));
  return el('label', { classe: 'ios-ligne ios-notif-champ' }, el('span', { classe: 'ios-titre', texte: titre }), select);
}

function horaires(choix, marquer) {
  const retour = statut();
  const heure = (titre, cle, autre) => {
    const input = el('input', { type: 'time', value: choix[cle], required: true, onchange: () => {
      if (!input.validity.valid || input.value === choix[autre]) {
        input.value = choix[cle];
        retour.textContent = 'Choisissez deux heures différentes.';
        return;
      }
      retour.textContent = '';
      choix[cle] = input.value;
      marquer();
    } });
    return el('label', { classe: 'ios-ligne ios-notif-heure' }, el('span', { classe: 'ios-titre', texte: titre }), input);
  };
  return { lignes: [heure('Début', 'debut', 'fin'), heure('Fin', 'fin', 'debut')], retour };
}

// Heures de bilan : pas de 5 minutes, au moins une heure d’écart (sur 24 h). Même règle que le serveur.
const BILANS = [['matin', 'Bilan du matin'], ['soir', 'Bilan du soir']];
const enMinutes = (heure) => Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3));
function ecartSuffisant(a, b) {
  const ecart = Math.abs(enMinutes(a) - enMinutes(b));
  return Math.min(ecart, 1440 - ecart) >= 60;
}

function ligneBilan(moment, titre, pref, ctx, rafraichir) {
  const bilans = pref.bilans ??= { matin: { actif: true, heure: '08:00' }, soir: { actif: true, heure: '21:00' }, respecterSilence: false };
  const choix = bilans[moment] ??= { actif: true, heure: moment === 'matin' ? '08:00' : '21:00' };
  const autre = bilans[moment === 'matin' ? 'soir' : 'matin'];
  const retour = statut();
  const controle = interrupteur(choix.actif, (v) => {
    choix.actif = v;
    ctx.marquer();
    rafraichir('bilan-' + moment);
  });
  controle.dataset.notifFocus = 'bilan-' + moment;
  const lignes = [rangee({ titre, sousTitre: 'Résumé en image dans Discord', controle,
    icone: moment === 'matin' ? pict('soleil', 'orange') : pict('lune', 'indigo') })];
  if (!choix.actif) return { lignes, retour };
  const saisie = el('input', { type: 'time', step: '300', value: choix.heure, required: true, 'aria-label': 'Heure du ' + titre.toLowerCase(),
    onchange: () => {
      const valeur = saisie.value;
      if (!saisie.validity.valid || !/^\d{2}:\d{2}$/.test(valeur) || enMinutes(valeur) % 5 !== 0) {
        saisie.value = choix.heure;
        retour.textContent = 'Choisissez une heure au pas de 5 minutes.';
        return;
      }
      if (autre?.actif !== false && !ecartSuffisant(valeur, autre.heure)) {
        saisie.value = choix.heure;
        retour.textContent = 'Laissez au moins une heure entre les deux bilans.';
        return;
      }
      retour.textContent = '';
      choix.heure = valeur;
      ctx.marquer();
    } });
  lignes.push(el('label', { classe: 'ios-ligne ios-notif-heure' }, el('span', { classe: 'ios-titre', texte: 'Heure' }), saisie));
  const bouton = el('button', { type: 'button', classe: 'ios-notif-action', texte: 'Envoyer un bilan maintenant',
    'aria-label': 'Envoyer le ' + titre.toLowerCase() + ' maintenant' });
  bouton.addEventListener('click', async () => {
    if (bouton.disabled) return;
    bouton.disabled = true;
    retour.textContent = 'Préparation du bilan…';
    try {
      const rep = await api(CHEMIN_BILAN + moment, { method: 'POST', corps: {} });
      if (!bouton.isConnected) return;
      retour.textContent = rep.ok
        ? rep.donnees?.discord ? 'Bilan envoyé dans le salon #logs.' : 'Bilan ajouté au Centre de notifications (aucun salon Discord pour l’instant).'
        : rep.statut === 429 ? 'Un seul bilan par minute. Réessayez dans un instant.'
          : rep.statut === 503 ? 'La supervision n’est pas disponible pour le moment.' : 'Envoi impossible. Réessayez.';
    } finally { bouton.disabled = false; }
  });
  lignes.push(el('div', { classe: 'ios-notif-actions' }, bouton));
  return { lignes, retour };
}

// Vignette d'exemple : l'allure d'un bilan reçu dans Discord, avec des chiffres d'exemple (purement décoratifs, jamais les vrais).
const EXEMPLE_CARTES = [['Conteneurs', '42 / 42'], ['Disques', '8 / 8 · 38 °C'], ['Réseau', '↓ 124 Mo/s'], ['Fibre', 'Présent']];
const EXEMPLE_BARRES = [['CPU', '55 %'], ['RAM', '72 %'], ['Stockage', '38 %']];
function apercuBilan() {
  const carte = ([titre, valeur], n) => el('span', { classe: 'ios-notif-apercu-carte', 'data-n': String(n + 1) },
    el('small', { texte: titre }), el('b', { texte: valeur }));
  const barre = ([titre, valeur], n) => el('span', { classe: 'ios-notif-apercu-ligne', 'data-n': String(n + 1) },
    el('small', { texte: titre }), el('b', { texte: valeur }));
  return el('div', { classe: 'ios-notif-apercu', 'aria-hidden': 'true' },
    el('span', { classe: 'ios-notif-apercu-titre' }, el('i', {}), el('b', { texte: 'NEXUS' }), el('em', { texte: 'Bilan · exemple' }), el('u', { texte: 'tout est normal' })),
    el('span', { classe: 'ios-notif-apercu-cartes' }, EXEMPLE_CARTES.map(carte)),
    ...EXEMPLE_BARRES.map(barre));
}

function groupeBilans(pref, ctx, rafraichir) {
  const bascule = (titre, valeur, changer, focus, sousTitre, icone) => {
    const controle = interrupteur(valeur, changer);
    controle.dataset.notifFocus = focus;
    return rangee({ titre, sousTitre, controle, icone });
  };
  const parties = BILANS.map(([moment, titre]) => ligneBilan(moment, titre, pref, ctx, rafraichir));
  const bilans = pref.bilans;
  const journal = pref.journal ??= { actif: true };
  return [
    bloc('Bilans', [
      apercuBilan(),
      ...parties.flatMap(({ lignes }) => lignes),
      bascule('Respecter « Ne pas déranger »', bilans.respecterSilence === true, (v) => { bilans.respecterSilence = v; ctx.marquer(); }, 'bilan-silence',
        'Sinon, les bilans partent à l’heure choisie, même pendant la pause.', pict('lune', 'gris')),
    ], 'Heure de Paris. Le serveur et le NAS publient chacun leur bilan dans leur salon, lorsqu’il y a des événements à signaler.'),
    ...parties.map(({ retour }) => retour),
    bloc('Journal d’activité', [
      bascule('Activité dans #logs', journal.actif !== false, (v) => { journal.actif = v; ctx.marquer(); }, 'journal',
        'Quelques lignes courtes de ce qui s’est passé, regroupées toutes les 10 minutes.', pict('journal', 'vert')),
    ], 'Jamais d’adresse, de nom d’utilisateur ni de secret. Les problèmes restent dans #alertes.'),
  ];
}

function aideDiscord() {
  return el('details', { classe: 'ios-notif-avance' },
    el('summary', { texte: 'Avancé · Comment ajouter un salon' }),
    el('ol', {},
      el('li', { texte: 'Dans Discord, ouvrez les paramètres du serveur, puis Intégrations.' }),
      el('li', { texte: 'Dans Webhooks, créez-en un, choisissez le salon voulu et copiez son adresse.' }),
      el('li', { texte: 'Revenez ici, choisissez Ajouter une adresse, collez-la et enregistrez.' })));
}

function ligneSalon(salon) {
  const ligne = rangee({ titre: salon.nom, sousTitre: (salon.nom !== '#' + salon.canal ? '#' + salon.canal : '') +
    (salon.suffixe ? (salon.nom !== '#' + salon.canal ? ' · ' : '') + '…' + salon.suffixe : '') });
  ligne.append(pastille(salon.etat));
  return ligne;
}

function carteSalon(salon, groupeNom, actualiser, confirmerAction) {
  const adresse = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', maxlength: 200,
    'aria-label': 'Coller l’adresse du webhook Discord' });
  const nom = el('input', { type: 'text', autocomplete: 'off', maxlength: 48, value: salon.nom });
  const retour = statut();
  const chemin = CHEMIN_DISCORD + '/' + salon.id;
  let occupe = false;
  const action = async (suffixe, corps, succes, recharger) => {
    if (occupe) return;
    occupe = true;
    carte.setAttribute('aria-busy', 'true');
    retour.textContent = suffixe ? 'Envoi du test…' : 'Enregistrement…';
    try {
      const rep = await api(chemin + suffixe, { method: 'POST', corps });
      if (!carte.isConnected) return;
      if (rep.ok) {
        adresse.value = '';
        if (recharger) return actualiser(succes, salon.id);
      }
      retour.textContent = rep.ok ? succes : rep.statut === 422 ? 'Discord n’a pas reconnu cette adresse.'
        : rep.statut === 400 ? 'Vérifiez les informations saisies.' : rep.statut === 429 ? 'Patientez quelques secondes, puis réessayez.'
          : suffixe ? 'Le message de test n’a pas été envoyé.' : 'Enregistrement impossible. Réessayez.';
    } finally {
      occupe = false;
      carte.removeAttribute('aria-busy');
    }
  };
  const manquant = salon.etat === 'absent';
  const editeur = el('details', { classe: 'ios-notif-avance' },
    el('summary', { texte: manquant ? 'Ajouter une adresse' : 'Modifier le salon',
      'aria-label': (manquant ? 'Ajouter une adresse' : 'Modifier le salon') + ' · ' + groupeNom + ' #' + salon.canal,
      'data-notif-focus': salon.id }),
    el('form', { classe: 'ios-notif-formulaire', autocomplete: 'off', onsubmit: (e) => {
      e.preventDefault();
      const corps = { nom: nom.value.trim() };
      if (adresse.value.trim()) corps.adresse = adresse.value.trim();
      else if (manquant) { retour.textContent = 'Collez l’adresse du salon.'; adresse.focus(); return; }
      void action('', corps, 'Enregistré.', true);
    } },
    el('label', {}, el('span', { texte: 'Nom affiché' }), nom),
    el('label', {}, el('span', { texte: 'Coller l’adresse du webhook Discord' }), adresse),
    el('button', { type: 'submit', classe: 'ios-notif-action', texte: 'Enregistrer' }),
    manquant ? null : el('button', { type: 'button', classe: 'ios-notif-action ios-notif-supprimer', texte: 'Retirer le salon', onclick: (e) => {
      if (occupe) return;
      const canal = '#' + salon.canal;
      confirmerAction({
        titre: `Retirer « ${salon.nom} » ?`,
        description: `Le portail n’enverra plus les notifications du groupe ${groupeNom} dans ${canal}. Le salon restera sur Discord.`,
        libelle: 'Retirer', rouge: true, source: e.currentTarget,
        action() { if (carte.isConnected) void action('', { supprimer: true }, 'Salon retiré.', true); },
      });
    } })));
  const carte = el('div', { classe: 'ios-notif-salon' },
    ligneSalon(salon),
    el('div', { classe: 'ios-notif-actions' },
      el('button', { type: 'button', classe: 'ios-notif-action', disabled: manquant,
        'aria-label': 'Envoyer un test · ' + groupeNom + ' #' + salon.canal, texte: 'Envoyer un test',
        onclick: () => action('/test', {}, 'Message de test envoyé.', false) }),
      editeur), retour);
  return carte;
}

function pageDiscord(actualiserSalons, confirmerAction) {
  const retour = statut('Vérification des salons…');
  const cartes = el('div', { classe: 'ios-notif-cartes' });
  const h = entete({ icone: pict('discord', 'indigo'), titre: 'Salons Discord', texte: 'Vérification des salons…' });
  const page = el('div', {}, h.noeud,
    el('p', { classe: 'ios-pied ios-notif-intro' }, 'Le portail choisit le groupe selon l’équipement concerné. Les problèmes et actions à faire vont dans ',
      el('strong', { texte: '#alertes' }), '. Les bilans, nouvelles et rétablissements vont dans ', el('strong', { texte: '#logs' }), '.'),
    retour, cartes, aideDiscord());
  const charger = async (message, focus) => {
    const rep = await api(CHEMIN_DISCORD);
    if (!page.isConnected) return;
    if (!rep.ok) {
      retour.textContent = '';
      h.maj('erreur', 'Impossible de vérifier les salons.');
      cartes.replaceChildren(bloc(null, [rangee({ titre: 'Réessayer', accent: true, icone: pict('boucle', 'orange'), onclick: () => charger() })]));
      return;
    }
    const tous = rep.donnees.groupes.flatMap(({ salons }) => salons);
    memoire.liste = tous;
    memoire.ts = Date.now();
    actualiserSalons?.(tous);
    const [nature, phrase] = phraseSalons(tous);
    h.maj(nature, phrase);
    cartes.replaceChildren(...rep.donnees.groupes.map(({ nom, detail, salons }) => {
      const [, couleur, trace] = GROUPES[groupeDeNom(nom)];
      const section = bloc(nom, salons.map((salon) => carteSalon(salon, nom, charger, confirmerAction)), detail);
      section.dataset.groupe = couleur;
      section.querySelector('.ios-titre-groupe').prepend(pict(trace, couleur));
      return section;
    }));
    retour.textContent = message || '';
    if (focus) cartes.querySelector('[data-notif-focus="' + focus + '"]')?.focus();
  };
  void charger();
  return page;
}

function pageAide() {
  const h = entete({ icone: pict('info', 'bleu'), titre: AIDE, texte: 'Trois endroits, un réglage par sujet.' });
  h.maj('info', 'Trois endroits pour être prévenu, un réglage par sujet.');
  return el('div', {}, h.noeud, bloc(null, [
    rangee({ titre: 'Centre de notifications', sousTitre: 'Gardez un historique à consulter dans le portail.', icone: pict('cloche', 'rouge') }),
    rangee({ titre: 'Bannières', sousTitre: 'Voyez brièvement les nouvelles alertes à l’écran.', icone: pict('banniere', 'bleu') }),
    rangee({ titre: 'Discord', sousTitre: 'Recevez les nouvelles dans les salons de vos équipements.', icone: pict('discord', 'indigo') }),
    rangee({ titre: 'Quoi recevoir', sousTitre: 'Choisissez les sujets qui vous intéressent.', icone: pict('liste', 'vert') }),
    rangee({ titre: 'Ne pas déranger', sousTitre: 'Mettez les bannières et Discord en pause, sauf pour les problèmes graves.', icone: pict('lune', 'indigo') }),
  ]));
}

function etatTheme(theme, r, info) {
  const choix = r.alertesPortail.themes[theme.id];
  const sources = theme.sources.map((id) => r.alertesPortail.sources[id]).filter(Boolean);
  const anciensDiscord = theme.types.map((id) => r.supervision[id]).filter((regle) => regle?.alias);
  const salons = [choix?.alias, ...sources.map((s) => s.alias), ...anciensDiscord.filter((s) => s.active).map((s) => s.alias), ...theme.salons];
  const present = salons.some((id) => info.salonsConnus?.includes(id)) || theme.id === 'securite' && info.discordSecurite;
  const autoriser = choix?.autoriser ?? (!sources.length || sources.some((s) => s.autoriser));
  const discord = theme.discordDisponible !== false && (choix?.discord ?? (sources.some((s) => s.discord === true)
    || (!sources.length || sources.some((s) => s.discord === null))
      && (anciensDiscord.length === 0 || anciensDiscord.some((s) => s.active))));
  const gravite = choix?.gravite ?? (sources.length && sources.every((s) => s.gravite === sources[0].gravite) ? sources[0].gravite : 'info');
  return { autoriser, discord, gravite, present };
}

function personnaliser(valeur, salonsConnus, modifier) {
  const zone = el('div', {});
  const details = el('details', { classe: 'ios-notif-avance' },
    el('summary', { texte: 'Avancé' }), zone);
  let chargement = false;
  details.addEventListener('toggle', async () => {
    if (!details.open || zone.childElementCount || chargement) return;
    chargement = true;
    zone.textContent = 'Chargement des salons…';
    const rep = await api(CHEMIN_DISCORD);
    chargement = false;
    if (!zone.isConnected) return;
    if (!rep.ok) { zone.textContent = 'Salons momentanément indisponibles.'; return; }
    const options = [['', 'Selon l’équipement et le message'], ...rep.donnees.groupes.flatMap(({ nom, salons }) =>
      salons.filter((salon) => salon.etat !== 'absent').map((salon) => [salon.id, nom + ' · ' + salon.nom]))];
    if (salonsConnus?.includes('dockhand')) options.push(['dockhand', 'Dockhand']);
    if (valeur && !options.some(([id]) => id === valeur)) options.push([valeur, 'Salon précédemment choisi']);
    zone.replaceChildren(choixListe('Salon Discord', options, valeur ?? '', (id) => modifier(id || null), 'salon'));
  });
  return details;
}

// Phrase courte : ce que le thème enverra.
function resumeTheme(etat) {
  return etat.gravite === 'critique' ? 'Problèmes graves' : etat.gravite === 'avertissement' ? 'Problèmes et avertissements' : 'Tout';
}

export function titreNotification(id, info) {
  if (id?.startsWith('app-')) return info?.applications?.find((app) => 'app-' + app.id === id)?.nom;
  return id === 'discord' ? 'Salons Discord' : id === 'aide' ? AIDE : info?.themes?.find((theme) => theme.id === id)?.nom;
}

export function reglagesNotifications({ ctx, info, page, ouvrir, ouvrirHistorique, rafraichir, ligne, actualiserSalons, confirmerAction }) {
  const modele = ctx.modele(), r = modele.reglages, pref = r.alertesPortail;
  const modifier = (objet, cle, valeur) => { objet[cle] = valeur; ctx.marquer(); };
  const bascule = (titre, valeur, changer, focus, sousTitre, icone) => {
    const controle = interrupteur(valeur, changer);
    controle.dataset.notifFocus = focus;
    return rangee({ titre, sousTitre, controle, icone });
  };
  const bouton = (titre, id, sousTitre, icone) => ligne({
    titre, sousTitre, icone, destination: 'notif-' + id, chevron: true, onclick: () => ouvrir(id),
  });
  const applications = (info?.applications ?? []).filter(({ id, module, source }) => source ||
    (module && (modele.modulesActifs?.includes(module) ?? moduleDisponible(module))) || Object.hasOwn(modele.apps, id) ||
    Object.values(modele.widgets).some((w) => w.config?.appareil === id))
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const application = applications.find(({ id }) => 'app-' + id === page);
  const prefsApp = (id) => pref.applications?.[id] ?? {};
  const iconeApplication = ({ id, module }) => {
    const cle = id === 'nexus' ? 'admin' : id;
    const chemin = modele.apps[cle]?.icone;
    if (chemin) return imageIconeApp(chemin, { classe: 'ios-pict photo' }, { id: cle });
    const tuile = module ? iconeSysteme(module).querySelector('.tuile') : null;
    const image = tuile?.querySelector('img');
    if (image) {
      image.classList.add('ios-pict', 'photo');
      // Si le PNG ne charge pas, la ligne reprend le tracé SVG de secours resté dans la tuile d’origine.
      const trace = tuile.querySelector('svg');
      if (trace) image.addEventListener('error', () => image.replaceWith(el('span', { classe: 'ios-pict', 'data-c': 'ardoise' }, trace)), { once: true });
      return image;
    }
    const [trace, couleur] = ICONES_THEMES[id] ?? ['liste', 'indigo'];
    return pict(trace, couleur);
  };
  if (page === 'discord') return [pageDiscord(actualiserSalons, confirmerAction)];
  if (page === 'aide') return [pageAide()];
  if (application) {
    const { id, nom, source } = application;
    const regles = prefsApp(id);
    const autoriser = regles.autoriser !== false;
    const changer = (cle, valeur) => {
      modifier((pref.applications ??= {})[id] ??= {}, cle, valeur);
      rafraichir(cle);
    };
    return [
      bloc(null, [bascule('Autoriser les notifications', autoriser, (v) => changer('autoriser', v), 'autoriser', null, iconeApplication(application))]),
      ...(autoriser ? [bloc('Afficher dans Iportail', [
        bascule('Centre de notifications', regles.centre !== false, (v) => changer('centre', v), 'centre', null, pict('cloche', 'rouge')),
        bascule('Bannières', regles.banniere !== false, (v) => changer('banniere', v), 'banniere', null, pict('banniere', 'bleu')),
        bascule('Pastilles', regles.pastille ?? pref.centre !== false, (v) => changer('pastille', v), 'pastille', null, pict('cloche', 'rouge')),
      ], !pref.autoriser ? 'Les notifications sont en pause dans les réglages généraux.'
        : source ? null : `${nom} ne publie aucun événement actuellement.`)] : []),
    ];
  }

  const theme = info?.themes?.find(({ id }) => id === page);
  if (theme) {
    const etat = etatTheme(theme, r, info);
    const avecDiscord = theme.discordDisponible !== false;
    const [trace, couleur] = ICONES_THEMES[theme.id] ?? ['info', 'gris'];
    const [nomGroupe, couleurGroupe] = GROUPES[theme.groupe] ?? GROUPES.nexus;
    const h = entete({ icone: pict(trace, couleur), titre: theme.nom, texte: '' });
    h.maj(!pref.autoriser ? 'pause' : etat.autoriser ? 'ok' : 'attente',
      !pref.autoriser ? 'Toutes les notifications sont en pause.' : etat.autoriser ? 'Actif · ' + resumeTheme(etat) : 'Désactivé');
    if (avecDiscord) h.noeud.append(el('span', { classe: 'ios-notif-groupe', 'data-groupe': couleurGroupe, texte: 'Salons ' + nomGroupe }));
    const changer = (cle, valeur, reafficher = false) => {
      modifier(pref.themes[theme.id] ??= {}, cle, valeur);
      if (reafficher) rafraichir(cle);
    };
    const ancien = etat.gravite === 'avertissement' ? [['avertissement', 'Problèmes et avertissements']] : [];
    return [
      h.noeud,
      bloc(null, [bascule('Autoriser', etat.autoriser, (v) => changer('autoriser', v, true), 'autoriser'),
        ...(etat.autoriser ? [
          choixListe('Me prévenir', [['info', 'Tout'], ...ancien, ['critique', 'Seulement les problèmes graves']],
            etat.gravite, (v) => changer('gravite', v), 'gravite'),
          ...(avecDiscord ? [bascule('Envoyer sur Discord', etat.discord, (v) => changer('discord', v), 'discord')] : []),
        ] : [])], 'Ces réglages s’appliquent à ce thème.'),
      ...(avecDiscord && etat.autoriser && !etat.present ? [bloc(null, [bouton(ABSENT, 'discord', null, pict('discord', 'indigo'))])] : []),
      ...(avecDiscord && etat.autoriser ? [personnaliser(pref.themes[theme.id]?.alias, info.salonsConnus, (id) => changer('alias', id))] : []),
    ];
  }

  const silence = horaires(pref.silence, ctx.marquer);
  return [
    enteteAccueil(pref),
    bloc(null, [ligne({ titre: 'Historique détaillé', sousTitre: 'Événements récents par catégorie', pict: 'cloche', couleur: 'rouge',
      chevron: true, destination: 'notif-historique', onclick: ouvrirHistorique })]),
    bloc(null, [bascule('Autoriser les notifications', pref.autoriser, (v) => {
      modifier(pref, 'autoriser', v);
      rafraichir('autoriser');
    }, 'autoriser', null, pict('cloche', 'rouge'))], 'Cet interrupteur met en pause les nouvelles notifications.'),
    bloc('Où recevoir mes alertes', [
      ['centre', 'Dans le portail (Centre de notifications)', 'cloche', 'rouge'], ['bannieres', 'Bannières à l’écran', 'banniere', 'bleu'],
      ['discord', 'Sur Discord', 'discord', 'indigo'],
    ].map(([id, titre, trace, couleur]) => bascule(titre, pref[id], (v) => { modifier(pref, id, v); rafraichir(id); }, id, null, pict(trace, couleur))),
    'Vous pouvez activer plusieurs endroits à la fois.'),
    ...(applications.length ? [bloc('Notifications des apps', applications.map((application) => {
      const { id, nom, source } = application;
      const regles = prefsApp(id);
      const supports = [regles.centre !== false && 'Centre', regles.banniere !== false && 'Bannières',
        (regles.pastille ?? pref.centre !== false) && 'Pastilles'].filter(Boolean);
      const resume = regles.autoriser === false ? 'Désactivées' : !pref.autoriser ? 'En pause'
        : source ? supports.join(', ') || 'Aucun affichage' : 'Aucun événement';
      return bouton(nom, 'app-' + id, resume, iconeApplication(application));
    }))] : []),
    info?.themes?.length ? bloc('Quoi recevoir', info.themes.map((t) => {
      const etat = etatTheme(t, r, info);
      const [trace, couleur] = ICONES_THEMES[t.id] ?? ['info', 'gris'];
      const discord = pref.discord && etat.discord && etat.present;
      const ligneTheme = bouton(t.nom, t.id, !etat.autoriser ? 'Désactivé' : !pref.autoriser ? 'En pause' : resumeTheme(etat), pict(trace, couleur));
      if (etat.autoriser && pref.autoriser && discord) {
        const [nom, couleurGroupe] = GROUPES[t.groupe] ?? GROUPES.nexus;
        ligneTheme.querySelector('.ios-chevron')?.before(el('span', { classe: 'ios-notif-groupe', 'data-groupe': couleurGroupe, texte: nom }));
      }
      return ligneTheme;
    }), 'Ouvrez un thème pour choisir ce que vous voulez recevoir.')
      : statut(info ? 'Les thèmes sont momentanément indisponibles.' : 'Chargement des thèmes…'),
    ...groupeBilans(pref, ctx, rafraichir),
    bloc('Ne pas déranger', [bascule('Programmer une pause', pref.silence.actif, (v) => {
      modifier(pref.silence, 'actif', v);
      rafraichir('actif');
    }, 'actif', pref.silence.actif ? 'De ' + pref.silence.debut + ' à ' + pref.silence.fin : null, pict('lune', 'indigo')), ...(pref.silence.actif ? silence.lignes : [])],
    'Heure de Paris. Les problèmes graves peuvent toujours vous prévenir.'),
    silence.retour,
    bloc(null, [bouton('Salons Discord', 'discord', 'Serveur et NAS', pict('discord', 'indigo')),
      bouton(AIDE, 'aide', null, pict('info', 'bleu'))]),
  ];
}
