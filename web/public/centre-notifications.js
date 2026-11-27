import { el, iconeMono, svg } from './dom.js';
import { api } from './connexion.js';
import { ICONES_APPS, imageIconeApp } from './icones-apps.js';
import { filtrerEntreesNotifications, formaterDateNotification } from './notifications-filtre.js';

const ROUTE = 'prive/notifications/centre';
const PARIS = 'Europe/Paris';
const JOUR = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: PARIS });
// Date courte de l’écran verrouillé : « mer. 25 nov. », comme sur iPadOS.
const JOUR_COURT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: PARIS });
const HEURE = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short', timeZone: PARIS });
const GRAVITES = { info: 'Info', avertissement: 'Avertissement', critique: 'Critique' };

const APP_PAR_SOURCE = {
  serveur: 'nexus', conteneurs: 'dockhand', reseau: 'gluetun', stockage: 'synology',
  maintenance: 'nexus', bilans: 'nexus', sauvegardes: 'fichiers', securite: 'reglages', echeances: 'reglages',
};
const APP_PAR_TYPE = {
  montages: 'synology', freebox: 'freebox', kobra: 'imprimante', imprimante: 'hp', camera: 'maison',
  'service-imprimante': 'hp', 'sauvegarde-synology': 'synology', 'sauvegarde-homeassistant': 'homeassistant',
};
const ALIAS_APPS = { nexus: 'admin', kobra: 'imprimante' };
const GLYPHES = {
  serveur: 'activite', conteneurs: 'liste', reseau: 'vpn', stockage: 'disques',
  sauvegardes: 'disques', appareils: 'appareil', bilans: 'activite', securite: 'vpn', echeances: 'vpn',
};

function sourceEffective(entree) {
  return entree.source === 'services' || entree.source === 'appareils' ? entree.type : entree.source;
}

function nomSource(entree) {
  return sourceEffective(entree) === entree.source ? entree.nomSource : entree.titre;
}

// La destination reste disponible si la pastille a été désactivée dans Réglages.
function appLiee(entree) {
  return entree.app || APP_PAR_TYPE[entree.type] ||
    (entree.source === 'services' ? entree.type.slice('service-'.length) : APP_PAR_SOURCE[entree.source]);
}

export function regrouperEntrees(entrees, maintenant = Date.now()) {
  const sections = new Map();
  const jour = JOUR.format(maintenant);
  for (const entree of [...entrees].sort((a, b) => b.date - a.date || b.id - a.id)) {
    const section = entree.date > maintenant || JOUR.format(entree.date) === jour ? 'Récentes' : 'Plus tôt';
    if (!sections.has(section)) sections.set(section, new Map());
    const groupes = sections.get(section);
    const cle = entree.regroupement === 'aucun' ? 'entree/' + entree.id
      : entree.regroupement === 'type' ? entree.source + '/' + entree.type : sourceEffective(entree);
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(entree);
  }
  return sections;
}

function anciennete(date, maintenant) {
  const minutes = Math.max(0, Math.floor((maintenant - date) / 60_000));
  if (!minutes) return 'Maintenant';
  if (minutes < 60) return minutes + ' min';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' h';
  return Math.floor(minutes / 1440) + ' j';
}

function horodatage(date, maintenant) {
  if (!Number.isFinite(date)) return null;
  return el('time', { classe: 'notification-age', datetime: new Date(date).toISOString(),
    title: JOUR.format(date) + ' à ' + HEURE.format(date), texte: anciennete(date, maintenant) + ' · ' + formaterDateNotification(date) });
}

function pictogramme(entree, nombre) {
  const app = appLiee(entree);
  const id = ALIAS_APPS[app] ?? app;
  const image = Object.hasOwn(ICONES_APPS, id) ? imageIconeApp(null, {}, { id, catalogue: true })
    : iconeMono(GLYPHES[entree.source] ?? 'liste');
  return el('span', { classe: 'notification-picto', 'data-source': entree.source, 'aria-hidden': 'true' }, image,
    nombre > 1 ? el('span', { classe: 'notification-compte', texte: nombre }) : null);
}

function texteCarte(entree, montrerSource = true) {
  return el('span', { classe: 'notification-gauche' },
    montrerSource ? el('span', { classe: 'notification-source', texte: nomSource(entree) }) : null,
    el('strong', { texte: entree.titre }), el('span', { classe: 'notification-texte', texte: entree.texte }));
}

// On utilise exclusivement les destinations que le portail a déjà rendues pour cette session.
function destination(entree) {
  const app = appLiee(entree);
  if (app) {
    for (const id of [app, ALIAS_APPS[app]].filter(Boolean)) {
      const cle = CSS.escape(id);
      const cible = document.querySelector(`[data-dock="${cle}"], .app[data-type="app"][data-id="${cle}"],
        [data-biblio-app="${cle}"], [data-biblio-app="systeme:${cle}"], .app[data-systeme="${cle}"]`);
      if (cible) return cible;
    }
  }
  // Jamais le cadenas : le « cliquer » ouvrait le mode modification de l'écran d'accueil (bug signalé le 25 novembre 2026).
  return document.querySelector('[data-dock="reglages"], .app[data-systeme="reglages"]');
}

function suivreBalayage(carte, basculer) {
  let depart, glissee = false;
  carte.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    glissee = false;
    depart = { id: e.pointerId, x: e.clientX, y: e.clientY };
    carte.setPointerCapture(e.pointerId);
  });
  carte.addEventListener('pointerup', (e) => {
    if (e.pointerId !== depart?.id) return;
    const dx = e.clientX - depart.x, dy = e.clientY - depart.y;
    depart = null;
    glissee = Math.hypot(dx, dy) > 12;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.35) basculer(dx < 0);
  });
  carte.addEventListener('lostpointercapture', () => { depart = null; });
  carte.addEventListener('click', (e) => {
    if (glissee && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, { capture: true });
}

export function creerBanniere(entree, fermer, ouvrir) {
  const annonce = el('div', { role: entree.gravite === 'critique' ? 'alert' : 'status' });
  const contenu = el(ouvrir ? 'button' : 'div', { type: ouvrir ? 'button' : null, classe: 'notification-annonce',
    onclick: ouvrir ? () => { fin(); ouvrir(); } : null },
    pictogramme(entree), texteCarte(entree, nomSource(entree) !== entree.titre), horodatage(entree.date, Date.now()),
    el('span', { classe: 'notifications-journal', texte: GRAVITES[entree.gravite] }));
  const bouton = el('button', { type: 'button', classe: 'notification-fermer', texte: '×', 'aria-label': 'Fermer la bannière', onclick: fin });
  const noeud = el('div', { classe: 'notification-banniere', 'data-gravite': entree.gravite }, annonce, bouton);
  let minuterie, restant = 5000, echeance, survol = false, focus = false, depart, fermee = false;
  function pause() {
    if (minuterie === undefined) return;
    clearTimeout(minuterie); minuterie = undefined;
    restant = Math.max(0, echeance - Date.now());
  }
  function reprendre() {
    if (survol || focus || depart || fermee || minuterie !== undefined) return;
    echeance = Date.now() + restant;
    minuterie = setTimeout(fin, restant);
  }
  function annuler() { clearTimeout(minuterie); minuterie = undefined; fermee = true; }
  function fin() { if (!fermee) { annuler(); fermer(noeud); } }

  noeud.addEventListener('pointerenter', () => { survol = true; pause(); });
  noeud.addEventListener('pointerleave', () => { survol = false; reprendre(); });
  noeud.addEventListener('focusin', () => { focus = true; pause(); });
  noeud.addEventListener('focusout', (e) => { focus = noeud.contains(e.relatedTarget); reprendre(); });
  noeud.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || bouton.contains(e.target) || e.target === bouton) return;
    depart = { id: e.pointerId, x: e.clientX, y: e.clientY };
    (ouvrir ? contenu : noeud).setPointerCapture(e.pointerId);
    pause();
  });
  const terminerGeste = (e) => {
    if (e.pointerId !== depart?.id) return;
    const dx = Math.abs(e.clientX - depart.x), dy = Math.abs(e.clientY - depart.y);
    depart = undefined;
    if (e.type === 'pointerup' && dx >= 52 && dx > dy) fin();
    else reprendre();
  };
  noeud.addEventListener('pointerup', terminerGeste);
  noeud.addEventListener('pointercancel', terminerGeste);
  noeud.addEventListener('lostpointercapture', terminerGeste);
  // Les lecteurs d’écran reçoivent le changement du texte dans une région déjà montée.
  queueMicrotask(() => { if (!fermee) annonce.append(contenu); });
  reprendre();
  return { noeud, annuler };
}

function pastille(nombre) {
  return el('span', { classe: 'badge-notifications', role: 'img',
    'aria-label': nombre === 1 ? '1 notification non lue' : nombre + ' notifications non lues', texte: nombre > 99 ? '99+' : nombre });
}

// Plus de cloche dans la barre d'état (décision du propriétaire, 25 novembre 2026) : le centre s'ouvre depuis la tuile
// « Notifications » du Centre de contrôle, à côté de « Réglages ». `surCompte` reçoit le nombre de notifications non lues.
export function installerCentreNotifications({ surCompte } = {}) {
  const liste = el('div', { classe: 'notifications-liste' });
  const statut = el('p', { classe: 'notifications-statut', role: 'status' });
  const selectCategorie = el('select', { classe: 'notifications-categorie', 'aria-label': 'Filtrer par catégorie',
    onchange: () => { categorie = selectCategorie.value; afficherListe(); } }, el('option', { value: '', texte: 'Toutes les catégories' }));
  const recherche = el('input', { type: 'search', classe: 'notifications-recherche', placeholder: 'Rechercher un événement', 'aria-label': 'Rechercher un événement',
    oninput: () => { terme = recherche.value; afficherListe(); } });
  const filtres = el('div', { classe: 'notifications-filtres' }, selectCategorie, recherche);
  const journal = el('div', { classe: 'notifications-journal', role: 'log', 'aria-live': 'polite', 'aria-label': 'Nouvelles notifications' });
  const reessayer = el('button', { type: 'button', classe: 'notifications-effacer', texte: 'Réessayer', hidden: true,
    onclick: () => { erreur = ''; void lire(); afficherListe(); } });   // la requête part d'abord : un souci d'affichage ne l'empêche plus
  const date = el('time', { classe: 'notifications-date' });
  const heure = el('time', { classe: 'notifications-heure' });
  const effacer = el('button', { type: 'button', classe: 'notifications-effacer', texte: 'Tout effacer', onclick: () => {
    const id = Math.max(0, ...entrees.map((entree) => entree.id));
    if (id) void modifier('effacer', { id });
  } });
  // Fermeture façon iPadOS : la barre d'accueil en bas du centre ferme par un clic ou un glissement vers le haut (plus de croix,
  //  décision du propriétaire, 25 novembre 2026 : la barre devant remplace la croix).
  const accueil = el('button', { type: 'button', classe: 'notifications-accueil', 'aria-label': 'Fermer le Centre de notifications', autofocus: true });
  let glisseAccueil = null;
  accueil.addEventListener('pointerdown', (e) => { if (e.isPrimary && e.button === 0) { glisseAccueil = { id: e.pointerId, y: e.clientY }; accueil.setPointerCapture(e.pointerId); } });
  accueil.addEventListener('pointerup', (e) => { if (glisseAccueil?.id === e.pointerId && (glisseAccueil.y - e.clientY > 24 || Math.abs(glisseAccueil.y - e.clientY) < 6)) panneau.close(); glisseAccueil = null; });
  accueil.addEventListener('pointercancel', () => { glisseAccueil = null; });
  accueil.addEventListener('click', (e) => { if (e.detail === 0) panneau.close(); });   // clavier (Entrée, Espace)
  const panneau = el('dialog', { id: 'centre-notifications', 'aria-labelledby': 'notifications-titre', closedby: 'any' },
    el('header', { classe: 'notifications-entete' }, date, heure),
    el('div', { classe: 'notifications-contenu' },
      el('div', { classe: 'notifications-barre' }, el('h1', { id: 'notifications-titre', texte: 'Notifications' }), effacer),
      filtres, statut, reessayer, liste), journal, accueil);
  const annonces = el('div', { classe: 'notifications-bannieres' });
  document.body.append(panneau, annonces);
  let actif = false, minuteur, generation = 0, chargement, mutation, charge = false, plusRecente = 0, entrees = [];
  let erreur = '', banniere, derniereMinute;
  const deplies = new Set();
  let categorie = '', terme = '';
  let confirmation, carteOuverte;

  function cadran(maintenant) {
    date.textContent = JOUR_COURT.format(maintenant);
    heure.textContent = HEURE.format(maintenant);
    date.dateTime = heure.dateTime = new Date(maintenant).toISOString();
  }

  function effacerSelection(elements) {
    void modifier('effacer', { ids: elements.map((e) => e.id) });
  }

  function selectionner(entree) {
    if (!entree.lu) void modifier('lire', { id: entree.id });
    const cible = destination(entree);
    if (cible) {
      if (panneau.open) panneau.close();
      cible.click();
    }
  }

  function actualiserPastilles() {
    for (const n of document.querySelectorAll(':is(.app, [data-biblio-app], [data-dock], [data-notification-app]) > .badge-notifications')) n.remove();
    if (!actif) { surCompte?.(0); return; }
    const nonLues = entrees.filter((e) => !e.lu);
    surCompte?.(nonLues.length);
    const comptes = new Map();
    for (const { app } of nonLues) if (app) comptes.set(app, (comptes.get(app) ?? 0) + 1);
    for (const [id, nombre] of comptes) {
      const cle = CSS.escape(id);
      for (const n of document.querySelectorAll(`.app[data-type="app"][data-id="${cle}"], [data-biblio-app="${cle}"], [data-dock="${cle}"], [data-notification-app="${cle}"], .app[data-systeme="${cle}"]`)) {
        n.append(pastille(nombre));
      }
    }
  }

  function afficherCarte(entree, maintenant, pile, ouvrirPile) {
    const nom = nomSource(entree);
    const gravite = GRAVITES[entree.gravite];
    const boutonCarte = el('button', { type: 'button', classe: 'notification-carte',
      'data-notification': entree.id, 'data-focus-notification': 'carte-' + entree.id,
      'aria-expanded': pile ? 'false' : null,
      'aria-label': [pile ? pile + ' notifications de ' + nom : nom, entree.titre, entree.texte,
        gravite, anciennete(entree.date, maintenant), entree.lu ? '' : 'Non lue'].filter(Boolean).join(', '),
      onclick: () => pile ? ouvrirPile() : selectionner(entree) },
      pictogramme(entree, pile), texteCarte(entree, nom !== entree.titre),
      el('span', { classe: 'notification-reperes' }, horodatage(entree.date, maintenant),
        el('span', { classe: 'notification-gravite', 'data-gravite': entree.gravite, texte: gravite }),
        entree.lu ? null : el('span', { classe: 'notification-non-lue', 'aria-hidden': 'true' })));
    const actions = el('button', { type: 'button', classe: 'notification-actions', texte: '…',
      'data-focus-notification': 'actions-' + entree.id, 'aria-label': 'Actions pour ' + entree.titre,
      'aria-expanded': 'false', 'aria-controls': 'notification-effacer-' + entree.id });
    const effaceCarte = el('button', { type: 'button', classe: 'notification-supprimer', texte: 'Effacer',
      id: 'notification-effacer-' + entree.id, hidden: true, 'aria-label': 'Effacer ' + entree.titre,
      'data-focus-notification': 'effacer-' + entree.id, onclick: () => effacerSelection([entree]) });
    const ligne = el('div', { classe: 'notification-glissiere' },
      el('div', { classe: 'notification-devant' }, boutonCarte, actions), effaceCarte);
    const ouvrirActions = (ouvert) => {
      if (ouvert && carteOuverte && carteOuverte !== ouvrirActions) carteOuverte(false);
      ligne.classList.toggle('actions-visibles', ouvert);
      actions.setAttribute('aria-expanded', String(ouvert));
      if (!ouvert && document.activeElement === effaceCarte) actions.focus();
      effaceCarte.hidden = !ouvert;
      carteOuverte = ouvert ? ouvrirActions : carteOuverte === ouvrirActions ? null : carteOuverte;
    };
    actions.addEventListener('click', () => ouvrirActions(effaceCarte.hidden));
    suivreBalayage(boutonCarte, ouvrirActions);
    const item = el('li', { classe: 'notification-entree' }, ligne);
    item.classList.toggle('lue', entree.lu);
    return item;
  }

  function afficherGroupe(elements, cle, maintenant) {
    const [tete] = elements;
    const multiple = elements.length > 1, ouvert = deplies.has(cle);
    const ouvrir = () => { deplies.add(cle); afficherListe(); };
    const pli = el('button', { type: 'button', classe: 'notifications-effacer', texte: 'Afficher moins',
      'aria-expanded': 'true', 'data-focus-notification': 'pli-' + cle, onclick: () => {
        deplies.delete(cle); confirmation = null; afficherListe('carte-' + tete.id);
      } });
    const armee = confirmation === cle;
    const groupeEffacer = el('button', { type: 'button',
      classe: armee ? 'notifications-effacer' : 'notification-fermer',
      texte: armee ? 'Effacer' : '×', 'aria-label': (armee ? 'Effacer ' : 'Préparer l’effacement de ') + nomSource(tete),
      'data-focus-notification': 'groupe-' + cle, onclick: () => {
        if (armee) { confirmation = null; effacerSelection(elements); }
        else { confirmation = cle; afficherListe(); }
      } });
    groupeEffacer.classList.toggle('notification-confirmer', armee);
    const groupe = el('section', { classe: 'notifications-groupe',
      'aria-label': nomSource(tete) },
      multiple && ouvert ? el('header', { classe: 'notifications-groupe-entete' },
        el('h3', { texte: nomSource(tete) }), pli, groupeEffacer) : null,
      el('ul', {}, (ouvert ? elements : [tete]).map((e) => afficherCarte(e, maintenant, multiple && !ouvert ? elements.length : 0, ouvrir))));
    groupe.classList.toggle('notifications-pile', multiple && !ouvert);
    return groupe;
  }

  function afficherListe(focus = document.activeElement?.dataset.focusNotification) {
    const anciennes = [...liste.querySelectorAll('[data-notification]')];
    const indice = anciennes.findIndex((n) => n.closest('li').contains(document.activeElement));
    const position = panneau.scrollTop;
    const commandeActive = document.activeElement;
    const maintenant = Date.now();
    derniereMinute = Math.floor(maintenant / 60_000);
    cadran(maintenant);
    carteOuverte = null;
    const categories = new Map(entrees.map((entree) => [entree.source, entree.nomSource]));
    if (categorie && !categories.has(categorie)) categorie = '';
    selectCategorie.replaceChildren(el('option', { value: '', selected: !categorie, texte: 'Toutes les catégories' }),
      ...[...categories].sort((a, b) => a[1].localeCompare(b[1], 'fr')).map(([id, nom]) => el('option', { value: id, selected: id === categorie, texte: nom })));
    selectCategorie.value = categorie;
    recherche.value = terme;
    const visibles = filtrerEntreesNotifications(entrees, categorie, terme);
    const cles = new Set();
    liste.replaceChildren(...Array.from(regrouperEntrees(visibles, maintenant), ([section, groupes]) =>
      el('section', { classe: 'notifications-jour' }, el('h2', { texte: section }),
        ...Array.from(groupes, ([groupe, elements]) => {
          const cle = section + '/' + groupe;
          cles.add(cle);
          return afficherGroupe(elements, cle, maintenant);
        }))));
    for (const cle of deplies) if (!cles.has(cle)) deplies.delete(cle);
    if (!cles.has(confirmation)) confirmation = null;
    effacer.hidden = !entrees.length;
    reessayer.hidden = !erreur;
    statut.textContent = erreur || (!charge ? 'Chargement…' : visibles.length ? `${visibles.length} événement${visibles.length > 1 ? 's' : ''} affiché${visibles.length > 1 ? 's' : ''}`
      : entrees.length ? 'Aucun événement pour ces filtres.' : 'Aucune notification.');
    panneau.scrollTop = position;
    const cartes = [...liste.querySelectorAll('[data-notification]')];
    const suivant = cartes[Math.min(Math.max(indice, 0), cartes.length - 1)];
    if (focus) {
      const cible = liste.querySelector(`[data-focus-notification="${CSS.escape(focus)}"]:not([hidden])`);
      (cible ?? suivant ?? accueil).focus({ preventScroll: Boolean(cible) });
    }
    if ((commandeActive === effacer || commandeActive === reessayer) && commandeActive.hidden) (suivant ?? accueil).focus();   // la croix a été remplacée par la barre d'accueil (25/11)
  }

  liste.addEventListener('keydown', (e) => {
    const carte = e.target.closest('[data-notification]');
    if (!carte || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Delete' && !e.repeat) {
      e.preventDefault();
      const entree = entrees.find(({ id }) => id === Number(carte.dataset.notification));
      if (entree) effacerSelection([entree]);
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const cartes = [...liste.querySelectorAll('[data-notification]')];
      e.preventDefault();
      cartes[cartes.indexOf(carte) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  });

  function annoncer(entree) {
    if (panneau.open) {
      journal.replaceChildren(el('p', { texte: nomSource(entree) + ' : ' + entree.titre }));
      return;
    }
    banniere?.annuler();
    banniere?.noeud.remove();
    banniere = creerBanniere(entree, (noeud) => { noeud.remove(); banniere = null; }, () => selectionner(entree));
    annonces.append(banniere.noeud);
  }

  function appliquer(nouvelles) {
    const historique = nouvelles.filter((entree) => entree.centre !== false);
    const different = JSON.stringify(entrees) !== JSON.stringify(historique);
    entrees = historique;
    for (const entree of [...nouvelles].reverse()) {
      if (!entree.lu && entree.banniere && charge && entree.id > plusRecente && Date.now() - entree.date < 60_000) annoncer(entree);
    }
    plusRecente = Math.max(plusRecente, ...nouvelles.map((e) => e.id));
    const redessiner = different || !charge || erreur;
    charge = true; erreur = '';
    if (redessiner) { actualiserPastilles(); if (panneau.open) afficherListe(); }
  }

  async function lire() {
    if (!actif) return;
    if (chargement) return chargement;
    const enVigueur = generation;
    const requete = api(ROUTE).then((rep) => {
      if (!actif || enVigueur !== generation) return;
      if (rep.statut === 401) {
        actualiser(false);
        dispatchEvent(new Event('session-expiree'));
      } else if (rep.ok && Array.isArray(rep.donnees?.entrees)) appliquer(rep.donnees.entrees);
      else { erreur = 'Le Centre est momentanément indisponible.'; if (panneau.open) afficherListe(); }
    }).finally(() => { if (chargement === requete) chargement = null; });
    chargement = requete;
    return requete;
  }

  function modifier(action, corps) {
    if (!actif) return;
    const enVigueur = generation;
    const enCours = (mutation ?? Promise.resolve()).then(async () => {
      if (!actif || enVigueur !== generation) return;
      const rep = await api(ROUTE + '/' + action, { method: 'POST', corps });
      if (!actif || enVigueur !== generation) return;
      if (rep.ok || rep.statut === 401) {
        if (chargement) await chargement;
        await lire();
      } else {
        erreur = 'L’action n’a pas pu être enregistrée.';
        if (panneau.open) afficherListe();
      }
    }).finally(() => { if (mutation === enCours) mutation = null; });
    mutation = enCours;
  }

  function actualiser(autorise) {
    if (actif === autorise) { if (actif) actualiserPastilles(); return; }
    actif = autorise; generation++;
    if (actif) {
      void lire();
      minuteur = setInterval(() => {
        if (document.hidden) return;
        if (panneau.open && Math.floor(Date.now() / 60_000) !== derniereMinute) {
          const maintenant = Date.now();
          derniereMinute = Math.floor(maintenant / 60_000);
          cadran(maintenant);
          for (const t of liste.querySelectorAll('.notification-age')) t.textContent = anciennete(Date.parse(t.dateTime), maintenant);
        }
        void lire();
      }, 8000);
      return;
    }
    clearInterval(minuteur); chargement = null; mutation = null; entrees = []; charge = false; plusRecente = 0; erreur = ''; categorie = ''; terme = '';
    banniere?.annuler(); banniere = null; annonces.replaceChildren();
    if (panneau.open) panneau.close();
    liste.replaceChildren(); statut.textContent = '';
    actualiserPastilles();
  }

  function ouvrir() {
    if (!actif || panneau.open) return false;
    afficherListe(); panneau.showModal();
    void lire();
    return true;
  }
  panneau.addEventListener('close', () => {
    if (panneau.open) return;
    deplies.clear(); confirmation = null; journal.replaceChildren();
  });
  if (!('closedBy' in panneau)) {
    let dehors = false;
    const horsPanneau = (e) => {
      const r = panneau.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    panneau.addEventListener('pointerdown', (e) => { dehors = horsPanneau(e); });
    panneau.addEventListener('pointerup', (e) => { if (dehors && horsPanneau(e)) panneau.close(); });
  }
  for (const event of ['bibliotheque-rendue', 'dossier-ouvert']) addEventListener(event, () => { if (actif) actualiserPastilles(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && actif) void lire(); });
  addEventListener('session-expiree', () => actualiser(false));
  return { actualiser, ouvrir, nonLues: () => (actif ? entrees.filter((e) => !e.lu).length : 0) };
}
