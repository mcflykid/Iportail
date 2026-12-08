import { formatDate, fuseauReglages, jourCivil } from './region.js';
import { el, iconeMono } from './dom.js';
import { api } from './connexion.js';
import { ICONES_APPS, imageIconeApp } from './icones-apps.js';
import { formaterDateNotification } from './notifications-filtre.js';
import { ALIAS_APPS, appLiee, destination, sourceEffective } from './notifications-apps.js';
import { moduleDisponible } from './modules-apps.js';
import { CADENCES } from './cadences-sources.js';
import { surveillerSource } from './rafraichissement.js';

// Aperçu rapide (décision du propriétaire, 1er décembre 2026) : le volet ne montre que les trois dernières non lues ;
// l’historique complet, les filtres et l’effacement groupé vivent dans l’app Notifications.
const TAILLE_APERCU = 3;
export function apercuNonLues(entrees, taille = TAILLE_APERCU) {
  return entrees.filter((entree) => !entree.lu).toSorted((a, b) => b.date - a.date || b.id - a.id).slice(0, taille);
}

const ROUTE = 'prive/notifications/centre';
const SOURCE_DOCKHAND = '/admin/api/prive/boutique/service/dockhand';
const formatLocal = (date, options) =>
  formatDate('fr-FR', { ...options, timeZone: fuseauReglages() }).format(date);
// Date courte de l’écran verrouillé : « mer. 25 nov. », comme sur iPadOS.
const GRAVITES = { info: 'Info', avertissement: 'Avertissement', critique: 'Critique' };

const GLYPHES = {
  serveur: 'activite', conteneurs: 'liste', reseau: 'vpn', stockage: 'disques',
  sauvegardes: 'disques', appareils: 'appareil', bilans: 'activite', securite: 'vpn', echeances: 'vpn',
};

function nomSource(entree) {
  return sourceEffective(entree) === entree.source ? entree.nomSource : entree.titre;
}

export function regrouperEntrees(entrees, maintenant = Date.now()) {
  const sections = new Map();
  const jour = jourCivil(maintenant);
  for (const entree of entrees.toSorted((a, b) => b.date - a.date || b.id - a.id)) {
    const section = entree.date > maintenant || jourCivil(entree.date) === jour ? 'Récentes' : 'Plus tôt';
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

const repereDate = (date, maintenant) => anciennete(date, maintenant) + ' · ' + formaterDateNotification(date);

function horodatage(date, maintenant) {
  if (!Number.isFinite(date)) return null;
  return el('time', { classe: 'notification-age', datetime: new Date(date).toISOString(),
    title: formatLocal(date, { dateStyle: 'full' }) + ' à ' + formatLocal(date, { timeStyle: 'short' }), texte: repereDate(date, maintenant) });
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

function pastille(nombre, libelle, id) {
  return el('span', { id, classe: 'badge-notifications', role: 'img', 'aria-label': libelle, texte: nombre > 99 ? '99+' : nombre });
}

function iconesAvecPastille(id) {
  const cle = CSS.escape(id);
  return document.querySelectorAll(`.app[data-type="app"][data-id="${cle}"], [data-biblio-app="${cle}"], [data-dock="${cle}"], [data-notification-app="${cle}"], .app[data-systeme="${cle}"]`);
}

// Plus de cloche dans la barre d'état (décision du propriétaire, 25 novembre 2026) : le centre s'ouvre depuis la tuile
// « Notifications » du Centre de contrôle, à côté de « Réglages ». `surCompte` reçoit le nombre de notifications non lues.
export function installerCentreNotifications({ surCompte, ouvrirIncident } = {}) {
  const liste = el('div', { classe: 'notifications-liste' });
  const statut = el('p', { classe: 'notifications-statut', role: 'status' });

  const journal = el('div', { classe: 'notifications-journal', role: 'log', 'aria-live': 'polite', 'aria-label': 'Nouvelles notifications' });
  const reessayer = el('button', { type: 'button', classe: 'notifications-effacer', texte: 'Réessayer', hidden: true,
    onclick: () => { erreur = ''; void lire(); afficherListe(); } });   // la requête part d'abord : un souci d'affichage ne l'empêche plus
  const date = el('time', { classe: 'notifications-date' });
  const heure = el('time', { classe: 'notifications-heure' });
  // Plus de « Tout effacer » : il aurait effacé aussi ce que l’aperçu ne montre pas. L’app ouvre l’historique complet.
  const toutAfficher = el('button', { type: 'button', classe: 'notifications-tout-afficher', texte: 'Tout afficher dans Notifications',
    onclick: () => {
      panneau.close();
      dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'notifications' } }));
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
      el('div', { classe: 'notifications-barre' }, el('h1', { id: 'notifications-titre', texte: 'Notifications' })),
      statut, reessayer, liste, toutAfficher), journal, accueil);
  const annonces = el('div', { classe: 'notifications-bannieres' });
  document.body.append(panneau, annonces);
  let actif = false, minuteur, tours = 0, generation = 0, chargement, mutation, charge = false, plusRecente = 0, entrees = [];
  let erreur = '', banniere, derniereMinute, dernierJour, dernierFuseau, comptesApps = new Map();
  let misesAJourDockhand = null, arreterDockhand;
  const deplies = new Set();
  let confirmation, carteOuverte;

  function cadran(maintenant) {
    date.textContent = formatLocal(maintenant, { weekday: 'short', day: 'numeric', month: 'short' });
    heure.textContent = formatLocal(maintenant, { timeStyle: 'short' });
    date.dateTime = heure.dateTime = new Date(maintenant).toISOString();
  }

  function effacerSelection(elements) {
    void modifier('effacer', { ids: elements.map((e) => e.id) });
  }

  function selectionner(entree, source = document.activeElement) {
    if (!entree.lu) void modifier('lire', { id: entree.id });
    if (entree.incident && ouvrirIncident?.(entree, source, () => {
      if (!panneau.open) return;
      const carte = liste.querySelector(`[data-notification="${CSS.escape(String(entree.id))}"]`);
      (carte ?? (toutAfficher.hidden ? accueil : toutAfficher)).focus({ preventScroll: Boolean(carte) });
    })) return;
    const cible = destination(entree);
    if (cible) {
      if (panneau.open) panneau.close();
      cible.click();
    }
  }

  function suivreDockhand(present) {
    if (!present) {
      arreterDockhand?.();
      arreterDockhand = undefined;
      misesAJourDockhand = null;
    } else if (!arreterDockhand) {
      const arreter = surveillerSource(document.body, SOURCE_DOCKHAND, async (lireSource) => {
        const releve = await lireSource().catch(() => null);
        if (arreterDockhand !== arreter) return;
        const nombre = releve?.demo === false && releve.etat === 'ok' && Array.isArray(releve.valeurs)
          ? releve.valeurs.find((mesure) => mesure?.libelle === 'Mises à jour en attente')?.valeur : null;
        const valeur = Number.isSafeInteger(nombre) && nombre >= 0 ? nombre : null;
        if (valeur === misesAJourDockhand) return;
        misesAJourDockhand = valeur;
        actualiserPastilles();
      }, { global: true, intervalle: CADENCES.pastilles });
      arreterDockhand = arreter;
    }
  }

  function actualiserPastilles() {
    for (const n of document.querySelectorAll('.tuile > .badge-notifications')) {
      const icone = n.parentElement.parentElement;
      if (n.id && icone?.getAttribute('aria-describedby') === n.id) icone.removeAttribute('aria-describedby');
      n.remove();
    }
    const iconesDockhand = actif ? iconesAvecPastille('dockhand') : [];
    suivreDockhand(iconesDockhand.length > 0);
    if (!actif) { surCompte?.(0); return; }
    const nonLues = entrees.filter((e) => !e.lu);
    surCompte?.(nonLues.length);
    let indiceDockhand = 0;
    const comptes = new Map(comptesApps);
    if (misesAJourDockhand > 0) comptes.set('dockhand', misesAJourDockhand);
    for (const [id, nombre] of comptes) {
      for (const n of id === 'dockhand' ? iconesDockhand : iconesAvecPastille(id)) {
        const tuile = n.querySelector(':scope > .tuile');
        if (!tuile) continue;
        if (id === 'dockhand') {
          if (n.matches('body.sans-pastilles .app, body.sans-pastilles-biblio .bibliotheque *')) continue;
          const libelle = nombre === 1 ? '1 mise à jour de conteneur disponible' : nombre + ' mises à jour de conteneurs disponibles';
          const description = 'pastille-dockhand-' + ++indiceDockhand;
          tuile.append(pastille(nombre, libelle, description));
          n.setAttribute('aria-describedby', description);
        } else {
          tuile.append(pastille(nombre, nombre === 1 ? '1 notification non lue' : nombre + ' notifications non lues'));
        }
      }
    }
  }

  function afficherCarte(entree, maintenant, pile, ouvrirPile) {
    const nom = nomSource(entree);
    const gravite = GRAVITES[entree.gravite];
    const boutonCarte = el('button', { type: 'button', classe: 'notification-carte',
      'data-notification': entree.id, 'data-focus-notification': 'carte-' + entree.id,
      'aria-expanded': pile ? 'false' : null,
      'aria-haspopup': !pile && entree.incident ? 'dialog' : null,
      'aria-label': [pile ? pile + ' notifications de ' + nom : nom, entree.titre, entree.texte,
        gravite, anciennete(entree.date, maintenant), entree.lu ? '' : 'Non lue'].filter(Boolean).join(', '),
      onclick: (e) => pile ? ouvrirPile() : selectionner(entree, e.currentTarget) },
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
    dernierFuseau = fuseauReglages();
    dernierJour = jourCivil(maintenant, dernierFuseau);
    cadran(maintenant);
    carteOuverte = null;
    const cles = new Set();
    const apercu = apercuNonLues(entrees);
    const nonLues = entrees.filter((entree) => !entree.lu).length;
    liste.replaceChildren(...Array.from(regrouperEntrees(apercu, maintenant), ([section, groupes]) =>
      el('section', { classe: 'notifications-jour' }, el('h2', { texte: section }),
        ...Array.from(groupes, ([groupe, elements]) => {
          const cle = section + '/' + groupe;
          cles.add(cle);
          return afficherGroupe(elements, cle, maintenant);
        }))));
    for (const cle of deplies) if (!cles.has(cle)) deplies.delete(cle);
    if (!cles.has(confirmation)) confirmation = null;
    toutAfficher.hidden = !moduleDisponible('notifications');
    reessayer.hidden = !erreur;
    const pluriel = nonLues > 1 ? 's' : '';
    statut.textContent = erreur || (!charge ? 'Chargement…' : !nonLues ? 'Aucune nouvelle notification.'
      : nonLues > apercu.length ? `${apercu.length} dernières sur ${nonLues} non lues` : `${nonLues} notification${pluriel} non lue${pluriel}`);
    panneau.scrollTop = position;
    const cartes = [...liste.querySelectorAll('[data-notification]')];
    const suivant = cartes[Math.min(Math.max(indice, 0), cartes.length - 1)];
    if (focus) {
      const cible = liste.querySelector(`[data-focus-notification="${CSS.escape(focus)}"]:not([hidden])`);
      (cible ?? suivant ?? accueil).focus({ preventScroll: Boolean(cible) });
    }
    if ((commandeActive === toutAfficher || commandeActive === reessayer) && commandeActive.hidden) (suivant ?? accueil).focus();   // la croix a été remplacée par la barre d'accueil (25/11)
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
    const comptes = new Map();
    for (const { app, lu } of nouvelles) {
      if (!app || lu) continue;
      const id = ALIAS_APPS[app] ?? app;
      if (id === 'dockhand') continue;
      comptes.set(id, (comptes.get(id) ?? 0) + 1);
    }
    const pastillesModifiees = comptesApps.size !== comptes.size || [...comptes].some(([id, nombre]) => comptesApps.get(id) !== nombre);
    comptesApps = comptes;
    for (const entree of nouvelles.toReversed()) {
      if (!entree.lu && entree.banniere && charge && entree.id > plusRecente && Date.now() - entree.date < 60_000) annoncer(entree);
    }
    plusRecente = Math.max(plusRecente, ...nouvelles.map((e) => e.id));
    const redessiner = different || !charge || erreur;
    charge = true; erreur = '';
    if (redessiner || pastillesModifiees) actualiserPastilles();
    if (redessiner && panneau.open) afficherListe();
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
      tours = 0;
      void lire();
      actualiserPastilles();
      minuteur = setInterval(() => {
        if (document.hidden) return;
        if (panneau.open) {
          const maintenant = Date.now(), fuseau = fuseauReglages();
          const minute = Math.floor(maintenant / 60_000);
          if (fuseau !== dernierFuseau || (minute !== derniereMinute && jourCivil(maintenant, fuseau) !== dernierJour)) {
            afficherListe();
          } else if (minute !== derniereMinute) {
            derniereMinute = minute;
            cadran(maintenant);
            for (const t of liste.querySelectorAll('.notification-age')) t.textContent = repereDate(Date.parse(t.dateTime), maintenant);
          }
        }
        // Panneau fermé : le relevé suffit pour les pastilles et les bannières (moins d'une minute d'âge), une lecture
        // sur quatre seulement. Panneau ouvert : la liste reste fraîche toutes les 8 s (#827).
        if (panneau.open || ++tours % 4 === 0) void lire();
      }, 8000);
      return;
    }
    clearInterval(minuteur); chargement = null; mutation = null; entrees = []; comptesApps.clear(); charge = false; plusRecente = 0; erreur = '';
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
