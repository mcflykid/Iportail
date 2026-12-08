import { equiperFenetre, fermerFenetreReduite, restaurerFenetre } from '/app/fenetres.js';
import { equiperBarreApp } from '/app/barre-app.js';
// Fenêtre « Fichiers » : remplace FileBrowser. Parcourir, aperçu, envoyer, renommer, déplacer, mettre à la corbeille.
// Toutes les données viennent du serveur (administration, session ouverte). Affichage sans innerHTML (textContent / createElement).
import { COULEURS, dessin, dessinDossier, GLYPHES, ICO, NOMS_ICONES } from './fichiers-icones.js';
import { bilanEnvoi, creerRechercheProfonde, demanderConflit, envoyerAvecConflits, groupeEtiquettes, pastillesFiltre } from './fichiers-annexes.js';
import { creerHistorique, nomDossierDisponible, trierFichiers, typeFichier } from './fichiers-modele.js';
import { el, fermerAuClicExterieur, lireReponsePortail } from '/app/dom.js';
import { api as appelAdmin, lireCsrf, etat as etatSession, setCsrf } from '/app/connexion.js';

const CHEMIN = 'prive/fichiers/';
const BASE = '/admin/api/' + CHEMIN;
const dateFr = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const octets = (n) => {
  if (!Number.isFinite(n)) return '';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i ? v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 }) : v) + ' ' + u[i];
};
const EXT_IMAGE = /\.(png|jpe?g|gif|webp)$/i, EXT_TEXTE = /\.(txt|md|log|json)$/i;
// Modifiable dans l'éditeur : mêmes types et même limite (512 Kio) que le serveur.
const EXT_MODIFIABLES = /\.(txt|md|log|json|ya?ml|conf|ini|csv|xml|toml)$/i;
const modifiable = (e) => e.type === 'fichier' && EXT_MODIFIABLES.test(e.nom) && e.taille <= 512 * 1024;
const joindre = (dossier, nom) => (dossier ? dossier + '/' : '') + nom;
const parentDe = (chemin) => chemin.split('/').slice(0, -1).join('/');
const url = (action, params) => BASE + action + '?' + new URLSearchParams(params);

async function api(chemin, options) {
  const r = await appelAdmin(chemin, options);
  if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
  return r;
}
const bouton = (texte, onclick, classe = '', icone) => el('button', { type: 'button', classe: 'fi-bouton ' + classe, onclick }, icone ? dessin(icone) : null, texte ? el('span', { texte }) : null);

function placerMenu(menu, ancre) {
  // WebKit reconnaît anchor() mais peut perdre l’ancre entre deux dialogues modaux.
  const vue = window.visualViewport;
  const marge = 12, ecart = 6;
  const gauche = (vue?.offsetLeft ?? 0) + marge;
  const haut = (vue?.offsetTop ?? 0) + marge;
  const droite = gauche + (vue?.width ?? innerWidth) - 2 * marge;
  const bas = haut + (vue?.height ?? innerHeight) - 2 * marge;
  const origine = ancre.getBoundingClientRect();
  menu.style.maxWidth = Math.max(0, droite - gauche) + 'px';
  const largeur = menu.getBoundingClientRect().width;
  const hauteur = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
  const dessus = Math.min(bas, origine.top - ecart);
  const dessous = Math.max(haut, origine.bottom + ecart);
  const auDessus = hauteur > bas - dessous && dessus - haut > bas - dessous;
  menu.style.setProperty('--fi-menu-hauteur', Math.max(0, auDessus ? dessus - haut : bas - dessous) + 'px');
  menu.style.left = Math.max(gauche, Math.min(origine.right - largeur, droite - largeur)) + 'px';
  menu.style.top = (auDessus ? dessus - menu.getBoundingClientRect().height : dessous) + 'px';
}

export async function ouvrirFichiers({ source = document.activeElement, autorise = () => true } = {}) {
  if (!autorise() || restaurerFenetre('fichiers') || document.querySelector('.fichiers-fenetre')) return;
  const pageSource = source?.closest('[data-page-id]')?.dataset.pageId;
  // Le jeton anti-CSRF est redemandé ici : ce module peut tenir sa propre copie de connexion.js (versions d'URL différentes selon l'écoute).
  const session = await etatSession();
  if (session?.connecte && session.csrf) setCsrf(session.csrf);
  const etat = await api(CHEMIN + 'etat');
  if (!autorise() || document.querySelector('.fichiers-fenetre')) return;

  const fenetre = el('dialog', { classe: 'fichiers-fenetre', 'aria-label': 'Fichiers', closedby: 'any' });
  const parent = { id: 'fichiers', fenetre };
  // Les dialogues sont empilés visuellement. Leur fermeture ne traverse pas la fenêtre principale.
  const feuilles = el('div', { classe: 'fi-feuilles' });
  let verifierBrouillon;
  const fil = el('nav', { classe: 'fi-fil', 'aria-label': 'Chemin' });
  const recherche = el('input', { type: 'search', classe: 'fi-recherche', placeholder: 'Rechercher', 'aria-label': 'Rechercher dans la vue', autocomplete: 'off' });
  const commandes = el('div', { classe: 'fi-commandes', 'aria-label': 'Actions de Fichiers' });
  const entete = el('header', { classe: 'fi-entete', autofocus: true, tabindex: -1 }, commandes);
  const liste = el('div', { classe: 'fi-liste' });
  const avertissement = el('p', { classe: 'fi-avertissement', hidden: true, texte: 'Les éléments récemment supprimés peuvent être effacés définitivement par votre fournisseur de stockage.' });
  const message = el('p', { classe: 'fi-message', role: 'status' });
  const compteur = el('footer', { classe: 'fi-total' });
  const filtres = el('div', { classe: 'fi-filtres', role: 'group', 'aria-label': 'Filtrer par étiquette', hidden: true });
  const zone = el('div', { classe: 'fi-zone' }, avertissement, filtres, liste, message, compteur);
  const choixFichiers = el('input', { type: 'file', multiple: true, hidden: true });
  const lateral = el('aside', { classe: 'fi-lateral', 'aria-label': 'Navigation', id: 'fi-navigation' });
  const detail = el('aside', { classe: 'fi-volet-detail', 'aria-label': 'Informations', hidden: true });
  const voile = bouton('', fermerLateral, 'fi-voile');
  voile.setAttribute('aria-label', 'Masquer la barre latérale');
  voile.tabIndex = -1;
  const corps = el('div', { classe: 'fi-corps' }, lateral, voile, zone, detail);
  fenetre.append(entete, corps, choixFichiers);

  const RECENTS = Symbol('Récents'), PARTAGE = Symbol('Partagé'), SUPPRESSIONS = Symbol('Suppressions récentes');
  const historique = creerHistorique(), recents = new Map(), preferences = new Map();
  const repliees = new Set(), colonnesMasquees = new Set(), comptes = new Map(), deplies = new Map();
  const VUES = { icones: 'Icônes', liste: 'Liste', colonnes: 'Colonnes' };
  const TRIS = { nom: 'Nom', date: 'Date', taille: 'Taille', type: 'Type' };
  let destination = '', chemin = '', elements = [], colonnes = [], fichierChoisi = null;
  let enCours = false, modification = false, rechercheOuverte = false, selMode = false;
  let liens = [], baseLiens = '';
  let apercuOuvert = null, menuOuvert = null, editionNom = null;
  let reglagesFi = { favoris: [], styles: {}, etiquettes: {} };
  // Recherche dans les sous-dossiers (bouton à bascule) et filtre par étiquette dans le dossier ouvert.
  let rechercheProfonde = false, filtreEtiquette = null;
  const selection = new Set();
  let vueDefaut = 'liste';
  try {
    const pref = localStorage.getItem('nexus-fichiers-vue');
    if (Object.hasOwn(VUES, pref)) vueDefaut = pref;
  } catch { /* préférence non retenue */ }
  let vue = vueDefaut, tri = 'nom', sens = 1;
  const enFenetre = () => !fenetre.classList.contains('app-plein-ecran');
  const compact = () => enFenetre() ? fenetre.clientWidth < 640
    : fenetre.clientWidth < 1200 || matchMedia('(orientation: portrait)').matches;
  const nomVue = () => typeof destination === 'symbol' ? destination.description : chemin.split('/').at(-1) || 'Partage';
  const dire = (texte, erreur = false) => { message.textContent = texte; message.classList.toggle('erreur', erreur); };
  const nombre = (n) => n + (n > 1 ? ' éléments' : ' élément');
  const lire = (p) => api(CHEMIN + 'liste?' + new URLSearchParams({ chemin: p }));
  const cleElement = (e) => e.entree ?? e.rel;
  const boutonIcone = (nom, f, icone, classe = '') => {
    const b = bouton('', f, classe, icone);
    b.setAttribute('aria-label', nom);
    b.title = nom;
    return b;
  };
  const pilule = (...enfants) => el('div', { classe: 'fi-pilule' }, enfants);
  const controle = (nom, f, icone, actif = false) => {
    const b = bouton(nom, f, '', icone);
    if (actif) b.setAttribute('aria-current', 'page');
    return b;
  };

  if (!etat.ok || !etat.donnees?.actif) {
    // Rien à parcourir : la barre d’app commune, avec le seul titre de l’app.
    commandes.remove();
    equiperBarreApp(entete, { titre: el('h1', { texte: 'Fichiers' }) });
    // Ni barre latérale vide, ni tiroir et son voile par-dessus le message (téléphone, iPad en portrait).
    fenetre.classList.add('sans-lateral');
    // Aucun détail technique (nom de variable, chemin) : l'administrateur trouve la marche à suivre dans le guide d'exploitation.
    zone.replaceChildren(el('div', { classe: 'fi-vide fi-etat-vide' }, dessin(ICO.dossier),
      el('h2', { texte: 'Aucun dossier à afficher' }),
      el('p', { classe: 'fi-etat-aide', texte: 'Aucun dossier n’est encore partagé avec Fichiers.' })));
    return montrer();
  }

  function fermerLateral() {
    const ouvert = !fenetre.classList.contains('sans-lateral');
    fenetre.classList.add('sans-lateral');
    basculeLateral.setAttribute('aria-expanded', 'false');
    zone.inert = false;
    if (ouvert && compact() && lateral.contains(document.activeElement)) basculeLateral.focus();
  }
  const basculeLateral = boutonIcone('Barre latérale', () => {
    fermerDetail(false);
    if (!fenetre.classList.contains('sans-lateral')) return fermerLateral();
    fenetre.classList.remove('sans-lateral');
    basculeLateral.setAttribute('aria-expanded', 'true');
    if (compact()) { zone.inert = true; lateral.querySelector('button')?.focus(); }
  }, ICO.lateral);
  basculeLateral.setAttribute('aria-controls', 'fi-navigation');

  function basculerRecherche(ouvrir) {
    if (ouvrir && compact()) fermerLateral();
    rechercheOuverte = ouvrir;
    if (!ouvrir) { recherche.value = ''; rechercheProfonde = false; }
    lancerRecherche();
    dessiner();
    (ouvrir ? recherche : commandes.querySelector('.fi-loupe'))?.focus();
  }
  function basculeProfonde() {
    const b = bouton('Sous-dossiers', () => {
      rechercheProfonde = !rechercheProfonde;
      b.setAttribute('aria-pressed', String(rechercheProfonde));
      lancerRecherche();
      dessiner(false);
      b.focus();
    }, 'fi-sous-dossiers');
    b.setAttribute('aria-pressed', String(rechercheProfonde));
    b.title = 'Chercher aussi dans les sous-dossiers';
    return b;
  }
  const rechercheActive = () => rechercheOuverte && rechercheProfonde && typeof destination === 'string' && recherche.value.trim() !== '';
  const profonde = creerRechercheProfonde({ lire: () => ({ actif: rechercheActive(), chemin, q: recherche.value.trim() }), dire, redessiner: () => dessiner(false),
    appeler: (c, q, signal) => appelAdmin(CHEMIN + 'recherche?' + new URLSearchParams({ chemin: c, q }), { signal }) });
  const lancerRecherche = () => profonde.lancer();
  function memoVue() {
    preferences.set(destination, { vue, tri, sens });
    if (preferences.size > 64) preferences.delete(preferences.keys().next().value);
  }
  function changerTri(cle, depuisListe = false) {
    sens = tri === cle ? -sens : 1;
    tri = cle; memoVue(); dessiner();
    if (depuisListe) liste.querySelector('[aria-sort] button')?.focus();
  }
  async function changerVue(nom) {
    if (vue === nom) return;
    vue = nom;
    memoVue();
    try { if (typeof destination === 'string') localStorage.setItem('nexus-fichiers-vue', vue); } catch { /* préférence non retenue */ }
    if (vue === 'colonnes' && typeof destination === 'string') await aller(destination, { conserve: true });
    else dessiner();
    commandes.querySelector('.fi-autres-actions')?.focus();
  }
  function optionsListe(ancre) {
    ouvrirMenu(ancre, 'Colonnes affichées en vue Liste', [
      Object.entries(TRIS).filter(([cle]) => cle !== 'nom').map(([cle, nom]) => [nom, () => {
        if (colonnesMasquees.has(cle)) colonnesMasquees.delete(cle); else colonnesMasquees.add(cle);
        dessiner(); liste.querySelector('.fi-options-liste')?.focus();
      }, colonnesMasquees.has(cle) ? null : ICO.coche, '', colonnesMasquees.has(cle) ? 'Masquée' : 'Affichée']),
    ]);
  }
  function menuVue(ancre) {
    ouvrirMenu(ancre, 'Présentation', [
      Object.entries(VUES).filter(([cle]) => cle !== 'colonnes' || typeof destination === 'string')
        .map(([cle, nom]) => [nom, () => changerVue(cle), ICO[cle], '', vue === cle ? '✓' : '']),
      ['nom', 'type', 'date', 'taille'].map((cle) => [TRIS[cle], () => changerTri(cle), tri === cle ? ICO.coche : null, '',
        tri === cle ? cle === 'nom' ? (sens > 0 ? 'De A à Z' : 'De Z à A') : (sens > 0 ? 'Croissant' : 'Décroissant') : '']),
      [['Options de présentation', () => optionsListe(ancre), ICO.plus3]],
    ]);
  }
  function majBarre() {
    const revenir = (sens) => {
      const cible = historique.cible(sens);
      if (cible !== undefined) void aller(cible, { sensHistorique: sens });
    };
    const retour = boutonIcone('Précédent', () => revenir(-1), ICO.retour);
    const avance = boutonIcone('Suivant', () => revenir(1), ICO.avance);
    retour.disabled = selMode || historique.cible(-1) === undefined;
    avance.disabled = selMode || historique.cible(1) === undefined;
    const navigation = pilule(retour, avance);
    if (rechercheOuverte) {
      commandes.replaceChildren(navigation, el('div', { classe: 'fi-pilule fi-champ-recherche' }, dessin(ICO.recherche), recherche),
        pilule(basculeProfonde(), bouton('Annuler', () => basculerRecherche(false))));
      return;
    }
    if (selMode) {
      const cibles = selectionnees();
      const n = cibles.length;
      const sup = destination === SUPPRESSIONS;
      const libelleTout = n ? 'Tout désélectionner' : 'Tout sélectionner';
      const tout = bouton(enFenetre() ? libelleTout : (n ? 'Tout désélect.' : 'Tout sélect.'), () => {
        if (n) selection.clear(); else for (const e of filtrees()) selection.add(cleElement(e));
        dessiner();
        commandes.querySelector('.fi-tout')?.focus();
      }, 'fi-tout');
      tout.setAttribute('aria-label', libelleTout);
      const action = (nom, f, icone, desactive = !n, classe) => {
        const b = boutonIcone(nom, f, icone, classe);
        b.disabled = desactive || modification;
        return b;
      };
      const partagerSeul = () => partager(cibles[0], cibles[0].rel);
      const plus = (ev) => ouvrirMenu(ev.currentTarget, 'Actions de sélection', [[
        ...(enFenetre() ? [['Lire les informations', () => informations(cibles[0]), ICO.info, '', '', n !== 1]] : []),
        ['Partager', partagerSeul, ICO.lien, '', '', n !== 1],
        ['Dupliquer', () => actionGroupee('dupliquer'), ICO.copie, '', '', !n],
        ['Déplacer', () => actionGroupee('deplacer'), ICO.dossier, '', '', !n],
        ['Copier', () => actionGroupee('copier'), ICO.copie, '', '', !n],
      ]]);
      commandes.replaceChildren(navigation, fil, el('span', { classe: 'fi-compteur', role: 'status', texte: n ? nombre(n) + (n > 1 ? ' sélectionnés' : ' sélectionné') : 'Aucune sélection' }),
        pilule(tout), pilule(...(sup
          ? [action('Récupérer', () => actionGroupee('restaurer'), ICO.haut)]
          : [action('Partager', partagerSeul, ICO.lien, n !== 1, 'fi-action-optionnelle'),
            action('Dupliquer', () => actionGroupee('dupliquer'), ICO.copie, !n, 'fi-action-optionnelle'),
            action('Déplacer', () => actionGroupee('deplacer'), ICO.dossier, !n, 'fi-action-optionnelle')]),
        action('Supprimer', () => actionGroupee(sup ? 'purger' : 'supprimer'), ICO.corbeille, !n, 'danger'),
        sup ? null : action('Autres actions de sélection', plus, ICO.plus3)),
        boutonIcone('Terminé', () => basculerSelection(false), ICO.coche, 'fi-termine'));
      return;
    }
    if (destination === PARTAGE) {
      barrePrincipale(navigation, null);
      return;
    }
    const actions = boutonIcone('Autres actions', ({ currentTarget: ancre }) => ouvrirMenu(ancre, 'Autres actions', [[
      ['Sélectionner', () => basculerSelection(true), ICO.coche, '', '', !filtrees().length],
      ['Présentation', () => menuVue(ancre), ICO[vue], '', VUES[vue]],
    ], [
      ...(typeof destination === 'string' ? [['Nouveau dossier', nouveauDossier, ICO.dossierPlus],
        ['Nouveau fichier', nouveauFichier, ICO.fichierPlus], ['Envoyer des fichiers', () => choixFichiers.click(), ICO.envoi]] : []),
      ['Liens de partage', () => aller(PARTAGE), ICO.lien],
      ['Suppressions récentes', () => aller(SUPPRESSIONS), ICO.corbeille],
    ]]), ICO.plus3, 'fi-autres-actions');
    barrePrincipale(navigation, pilule(actions));
  }
  function barrePrincipale(navigation, actions) {
    const segments = pilule(basculeLateral, controle('Récents', () => aller(RECENTS), null, destination === RECENTS),
      controle('Partagé', () => aller(PARTAGE), null, destination === PARTAGE),
      controle('Explorer', () => aller(chemin), null, typeof destination === 'string'));
    commandes.replaceChildren(el('div', { classe: 'fi-navigation' }, navigation, fil), segments,
      el('div', { classe: 'fi-actions-principales' }, actions,
        pilule(boutonIcone('Rechercher', () => basculerRecherche(true), ICO.recherche, 'fi-loupe'))));
  }
  function basculerSelection(actif) {
    fermerDetail(false);
    selMode = actif;
    rechercheOuverte = false;
    recherche.value = '';
    selection.clear();
    dessiner();
    commandes.querySelector(actif ? '.fi-tout' : '.fi-autres-actions')?.focus();
  }
  function cocher(noeud, rel) {
    fermerDetail(false);
    if (selection.has(rel)) selection.delete(rel); else selection.add(rel);
    noeud.classList.toggle('selectionne', selection.has(rel));
    noeud.querySelector('[data-fi-element]')?.setAttribute('aria-pressed', String(selection.has(rel)));
    majBarre();
  }
  const selectionnees = () => elements.filter((e) => selection.has(cleElement(e)));

  async function confirmerPurge(cibles) {
    const unique = cibles.length === 1;
    return boite(unique ? 'Souhaitez-vous vraiment supprimer « ' + cibles[0].nom + ' » ?' : 'Souhaitez-vous vraiment supprimer ces ' + nombre(cibles.length) + ' ?',
      el('p', { texte: unique ? 'Cet élément sera immédiatement supprimé. Cette action est irréversible.' : 'Ces éléments seront immédiatement supprimés. Cette action est irréversible.' }),
      { valider: 'Supprimer', danger: true, classe: 'fi-purge' });
  }

  // Une requête à la fois vers les routes existantes. Les erreurs partielles restent visibles.
  async function actionGroupee(action, cibles = selectionnees()) {
    if (!cibles.length || modification) return;
    modification = true;
    try {
      let vers;
      if (action === 'purger' && !(await confirmerPurge(cibles))) return;
      if (action === 'copier' || action === 'deplacer') {
        vers = await choisirDossier((action === 'copier' ? 'Copier ' : 'Déplacer ') + nombre(cibles.length),
          cibles.filter((e) => e.type === 'dossier').map((e) => e.rel), action === 'copier' ? 'Copier ici' : 'Déplacer ici');
        if (vers === null) return;
      }
      let faits = 0, dernier = '';
      for (const [i, e] of cibles.entries()) {
        dire((i + 1) + '/' + cibles.length + '…');
        const route = action === 'dupliquer' ? 'copier' : action;
        const corps = e.entree ? { nom: e.entree } : { chemin: e.rel, vers: action === 'dupliquer' ? parentDe(e.rel) : vers };
        const rep = await api(CHEMIN + route, { method: 'POST', corps });
        if (rep.ok) { faits++; if (action === 'supprimer' || action === 'deplacer') oublierRecent(e.rel); }
        else dernier = rep.donnees?.erreur ?? 'Action indisponible.';
        if (rep.statut === 401) break;
      }
      selection.clear();
      comptes.clear();
      await rafraichir();
      const echecs = cibles.length - faits;
      dire(echecs ? faits + ' réussi(s), ' + echecs + ' échec(s). ' + dernier : nombre(faits) + (faits > 1 ? ' traités.' : ' traité.'), Boolean(echecs));
    } finally {
      modification = false;
      majBarre();
    }
  }

  function retenirRecent(e, rel) {
    recents.delete(rel);
    recents.set(rel, { ...e, rel, visite: Date.now() });
    if (recents.size > 40) recents.delete(recents.keys().next().value);
  }
  function oublierRecent(rel) {
    for (const r of recents.keys()) if (r === rel || r.startsWith(rel + '/')) recents.delete(r);
  }

  async function aller(cible, { sensHistorique = 0, conserve = false } = {}) {
    if (enCours || !fenetre.open) return;
    enCours = true;
    dire('Chargement…');
    const pref = preferences.get(cible);
    const nouvelleVue = pref?.vue ?? (typeof cible === 'string' ? vueDefaut : 'liste');
    let r, cols = [];
    // Récents : les fichiers modifiés dernièrement sur le volume, complétés par ceux ouverts depuis l’ouverture de l’app.
    if (cible === RECENTS) r = await api(CHEMIN + 'recents');
    if (cible === RECENTS) { if (r.ok) r = { ok: true, donnees: { elements: [...new Map([...r.donnees.resultats.map((e) => [e.chemin, { ...e, rel: e.chemin, visite: e.modifie }]), ...recents]).values()] } }; }
    else if (cible === PARTAGE) r = await api(CHEMIN + 'partages');
    else if (cible === SUPPRESSIONS) r = await api(CHEMIN + 'corbeille');
    else if (nouvelleVue === 'colonnes') {
      const morceaux = cible ? cible.split('/') : [];
      for (let k = 0; k <= morceaux.length; k++) {
        r = await lire(morceaux.slice(0, k).join('/'));
        if (!r.ok) break;
        cols.push({ chemin: r.donnees.chemin, elements: r.donnees.elements, choisi: morceaux[k] ?? null });
      }
    } else r = await lire(cible);
    enCours = false;
    if (!fenetre.open) return;
    if (!r.ok) { dire(r.donnees?.erreur ?? 'Emplacement indisponible.', true); return; }
    fermerDetail(false);
    const change = cible !== destination;
    destination = cible;
    if (typeof cible === 'string') {
      chemin = r.donnees.chemin;
      comptes.set(chemin, (r.donnees.tronque ? 'Au moins ' : '') + nombre(r.donnees.elements.length));
    }
    if (cible === PARTAGE) { liens = r.donnees.partages; baseLiens = r.donnees.urlPublique; }
    elements = (r.donnees.elements ?? []).map((e) => typeof cible === 'string' ? { ...e, rel: joindre(chemin, e.nom) }
      : cible === SUPPRESSIONS ? { ...e, modifie: e.supprime } : e);
    colonnes = cols;
    fichierChoisi = null;
    if (sensHistorique) historique.avancer(sensHistorique); else historique.ajouter(cible);
    if (!conserve) {
      editionNom = null; selection.clear(); deplies.clear();
      selMode = false; rechercheOuverte = false; recherche.value = ''; rechercheProfonde = false; lancerRecherche();
      if (compact()) fermerLateral();
    }
    if (change || !conserve) { vue = nouvelleVue; tri = pref?.tri ?? (typeof cible === 'string' ? 'nom' : cible === RECENTS ? 'visite' : 'date'); sens = pref?.sens ?? (typeof cible === 'string' ? 1 : -1); }
    dire(r.donnees.tronque ? 'Liste tronquée : certains éléments ne sont pas affichés.' : '');
    dessiner();
    if (!conserve) {
      liste.scrollTop = 0;
      if (document.activeElement === document.body) entete.focus({ preventScroll: true });
    }
  }
  async function chargerReglages() {
    const rg = await api(CHEMIN + 'reglages');
    if (rg.ok) reglagesFi = { favoris: rg.donnees.favoris ?? [], styles: rg.donnees.styles ?? {}, etiquettes: rg.donnees.etiquettes ?? {} };
  }
  // Après un renommage, un déplacement ou une suppression, le serveur a déplacé les styles et favoris : on les relit.
  const rafraichir = async () => {
    deplies.clear();
    await chargerReglages();
    await aller(destination, { conserve: true });
    lancerRecherche();
  };

  function dessinerFil() {
    if (typeof destination === 'symbol') {
      fil.replaceChildren(el('h1', { texte: nomVue(), tabindex: -1 }));
      return;
    }
    const morceaux = chemin ? chemin.split('/') : [];
    const segment = (nom, rel) => rel === chemin
      ? el('h1', { 'aria-current': 'page', tabindex: -1, texte: nom, title: nom })
      : el('button', { type: 'button', texte: nom, title: nom, onclick: () => aller(rel) });
    fil.replaceChildren(segment('Partage', ''), ...morceaux.flatMap((nom, i) =>
      [el('span', { 'aria-hidden': 'true', texte: '›' }), segment(nom, morceaux.slice(0, i + 1).join('/'))]));
  }

  const jourParis = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' });
  const heureParis = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
  const dateAffichee = (ms) => {
    if (!Number.isFinite(ms)) return '—';
    return jourParis.format(ms) === jourParis.format(Date.now())
      ? 'Aujourd’hui ' + heureParis.format(ms)
      : dateFr.format(ms);
  };
  const iconeNue = (e) => e.type === 'dossier' ? dessinDossier(reglagesFi.styles[e.rel]) : dessin(EXT_IMAGE.test(e.nom) ? ICO.image : ICO.fichier);
  // Un point de couleur (décoratif) sur l'icône d'un élément étiqueté ; le nom de l'étiquette est dans le nom accessible du bouton.
  const iconeElement = (e) => {
    const couleur = etiquetteDe(e);
    if (!couleur) return iconeNue(e);
    return el('span', { classe: 'fi-avec-etiquette' }, iconeNue(e), el('span', { classe: 'fi-pastille ' + COULEURS.find(([c]) => c === couleur)[2], 'aria-hidden': 'true' }));
  };
  const detailElement = (e) => e.entree ? e.origine || 'Partage'
    : e.profond || destination === RECENTS ? parentDe(e.rel) || 'Partage'
      : e.type === 'dossier' ? comptes.get(e.rel) ?? 'Dossier' : '';

  function ouvrirElement(e) {
    if (e.entree) return informations(e);
    if (e.type === 'dossier') {
      retenirRecent(e, e.rel);
      return aller(e.rel);
    }
    return apercu(e, e.rel);
  }

  // Appui long tactile ou stylet. Un déplacement, un défilement ou une annulation arrête le geste.
  function gestesElement(noeud, principal, e) {
    let minuterie, depart, long = false;
    const annuler = () => { clearTimeout(minuterie); depart = null; };
    noeud.addEventListener('contextmenu', (ev) => {
      if (ev.target.closest('input, form') || selMode) return;
      ev.preventDefault();
      annuler();
      if (!menuOuvert?.open) menuElement(principal, e);
    });
    principal.addEventListener('pointerdown', (ev) => {
      annuler(); long = false;
      if (ev.pointerType === 'mouse' || !ev.isPrimary || selMode) return;
      depart = [ev.clientX, ev.clientY];
      minuterie = setTimeout(() => {
        if (!principal.isConnected || !fenetre.open) return;
        long = true;
        menuElement(principal, e);
      }, 520);
    });
    principal.addEventListener('pointermove', (ev) => {
      if (depart && Math.hypot(ev.clientX - depart[0], ev.clientY - depart[1]) > 9) annuler();
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']) principal.addEventListener(type, annuler);
    principal.addEventListener('click', (ev) => {
      if (!long) return;
      long = false; ev.preventDefault(); ev.stopImmediatePropagation();
    }, true);
    principal.addEventListener('keydown', (ev) => {
      if (selMode || !(ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) return;
      ev.preventDefault();
      menuElement(principal, e);
    });
  }
  function ajouteActions(noeud, principal, e) {
    gestesElement(noeud, principal, e);
    return boutonIcone('Actions pour ' + e.nom, (ev) => menuElement(ev.currentTarget, e, principal), ICO.plus3, 'fi-plus');
  }
  function boutonElement(classe, e, onclick, ...contenu) {
    const couleur = etiquetteDe(e), nomEtiquette = couleur && COULEURS.find(([c]) => c === couleur)[1];
    return el('button', { type: 'button', classe, 'data-fi-element': cleElement(e), 'aria-label': nomEtiquette ? e.nom + ', étiquette ' + nomEtiquette.toLowerCase() : e.nom,
      'aria-pressed': selMode ? String(selection.has(cleElement(e))) : null, onclick },
    selMode ? el('span', { classe: 'fi-coche', 'aria-hidden': 'true' }) : null, contenu);
  }

  async function basculerDossier(e) {
    if (deplies.delete(e.rel)) { dessiner(); retrouverDepli(e.rel); return; }
    const vueCourante = destination;
    const r = await lire(e.rel);
    if (!r.ok) { dire(r.donnees?.erreur ?? 'Dossier indisponible.', true); return; }
    if (vueCourante !== destination || selMode) return;
    comptes.set(e.rel, (r.donnees.tronque ? 'Au moins ' : '') + nombre(r.donnees.elements.length));
    deplies.set(e.rel, r.donnees.elements.map((x) => ({ ...x, rel: joindre(e.rel, x.nom) })));
    dessiner(); retrouverDepli(e.rel);
  }
  function retrouverDepli(rel) {
    [...liste.querySelectorAll('.fi-deplier')].find((b) => b.dataset.rel === rel)?.focus();
  }
  function lignes(e, enfant = false) {
    const cle = cleElement(e), detail = detailElement(e);
    const rang = el('tr', { classe: 'fi-ligne' + (enfant ? ' fi-enfant' : '') + (selection.has(cle) ? ' selectionne' : '') });
    const principal = boutonElement('fi-nom', e, () => selMode ? cocher(rang, cle) : ouvrirElement(e), iconeElement(e),
      el('span', { classe: 'fi-libelles' }, el('span', { classe: 'fi-texte', texte: e.nom, title: e.nom }), detail ? el('small', { classe: 'fi-detail', texte: detail }) : null));
    const deplier = !selMode && typeof destination === 'string' && e.type === 'dossier'
      ? boutonIcone((deplies.has(e.rel) ? 'Replier ' : 'Déplier ') + e.nom, () => basculerDossier(e),
        deplies.has(e.rel) ? ['M5 9l7 7 7-7'] : ICO.avance, 'fi-deplier') : null;
    if (deplier) { deplier.dataset.rel = e.rel; deplier.setAttribute('aria-expanded', String(deplies.has(e.rel))); }
    const editeur = nomEdite(e);
    const menu = editeur ? null : ajouteActions(rang, principal, e);
    const cellules = { date: dateAffichee(e.modifie), taille: octets(e.taille) || '—', type: typeFichier(e) };
    rang.append(el('td', {}, el('div', { classe: 'fi-cellule-nom' }, deplier, editeur ?? principal)),
      ...Object.entries(cellules).filter(([cle]) => !colonnesMasquees.has(cle)).map(([, texte]) => el('td', { texte })),
      el('td', { classe: 'fi-cellule-actions' }, menu));
    return [rang, ...(deplier && deplies.has(e.rel) ? trier(deplies.get(e.rel)).flatMap((x) => lignes(x, true)) : [])];
  }

  function dessinerColonnes() {
    const piste = el('div', { classe: 'fi-colonnes' }, colonnes.map((c) => {
      const courante = c.chemin === chemin;
      return el('div', { classe: 'fi-colonne', 'aria-label': c.chemin.split('/').at(-1) || 'Partage' },
        trier(c.elements).map((brut) => {
          const e = { ...brut, rel: joindre(c.chemin, brut.nom) };
          const rang = el('div', { classe: 'fi-contenu-colonne' + (selection.has(e.rel) ? ' selectionne' : '') });
          const principal = boutonElement('fi-cel' + (e.nom === c.choisi ? ' choisi' : ''), e, () => {
            if (selMode) { cocher(rang, e.rel); return; }
            if (e.type === 'dossier') return ouvrirElement(e);
            fichierChoisi = e;
            dessinerColonnes();
            retrouverElement(e.rel)?.focus();
          }, iconeElement(e), el('span', { classe: 'fi-texte', texte: e.nom, title: e.nom }),
          e.type === 'dossier' ? el('span', { classe: 'fi-fleche', 'aria-hidden': 'true', texte: '›' }) : null);
          if (selMode && !courante) principal.disabled = true;
          const editeur = nomEdite(e);
          rang.append(editeur ?? principal);
          if (!editeur) rang.append(ajouteActions(rang, principal, e));
          return rang;
        }));
    }), fichierChoisi && !selMode ? fiche(fichierChoisi) : null);
    liste.replaceChildren(piste);
    if (!rechercheOuverte && !selMode && !editionNom) piste.scrollLeft = piste.scrollWidth;
  }
  function fiche(e) {
    return el('aside', { classe: 'fi-info', 'aria-label': 'Détails de ' + e.nom },
      el('div', { classe: 'fi-info-icone' }, iconeElement(e)), el('h2', { texte: e.nom }),
      el('p', { texte: octets(e.taille) + ' · ' + dateAffichee(e.modifie) }),
      el('div', { classe: 'fi-info-actions' },
        bouton('Aperçu', () => apercu(e, e.rel)), bouton('Télécharger', () => telecharger(e.rel)),
        modifiable(e) ? bouton('Modifier', () => modifierTexte(e, e.rel)) : null));
  }

  function tuile(e) {
    const cle = cleElement(e);
    const t = el('div', { classe: 'fi-tuile' + (selection.has(cle) ? ' selectionne' : '') });
    const image = !e.entree && e.type === 'fichier' && EXT_IMAGE.test(e.nom) && e.taille <= 12 * 1024 * 1024;
    const visuel = el('span', { classe: 'fi-visuel' + (image ? ' image' : '') },
      image ? el('img', { src: url('contenu', { chemin: e.rel }), alt: '', loading: 'lazy', decoding: 'async' }) : iconeElement(e));
    const detail = detailElement(e) || octets(e.taille);
    const editeur = nomEdite(e);
    const principal = boutonElement('fi-tuile-corps', e, () => selMode ? cocher(t, cle) : ouvrirElement(e),
      visuel, el('span', { classe: 'fi-tuile-nom', texte: e.nom, title: e.nom }), detail ? el('small', { classe: 'fi-detail', texte: detail }) : null);
    t.append(editeur ? el('div', { classe: 'fi-tuile-corps' }, visuel, editeur) : principal);
    if (!editeur) t.append(ajouteActions(t, principal, e));
    return t;
  }

  function dessinerLateral() {
    const item = (rel, nom, icone, action = () => aller(rel)) =>
      el('button', { type: 'button', classe: 'fi-fav' + (destination === rel ? ' actif' : ''), 'aria-label': nom, title: nom,
        'aria-current': destination === rel ? 'page' : null, onclick: action }, icone, el('span', { classe: 'fi-texte', texte: nom, title: nom }));
    const section = (titre, icone, items) => {
      const plis = repliees.has(titre);
      const contenu = el('div', { hidden: plis }, items);
      const b = bouton(titre, () => {
        if (repliees.has(titre)) repliees.delete(titre); else repliees.add(titre);
        contenu.hidden = !contenu.hidden;
        b.setAttribute('aria-expanded', String(!contenu.hidden));
      }, 'fi-section', ICO.avance);
      const iconeCompacte = dessin(icone);
      iconeCompacte.classList.add('fi-icone-section');
      b.prepend(iconeCompacte);
      b.setAttribute('aria-label', titre);
      b.title = titre;
      b.setAttribute('aria-expanded', String(!plis));
      return el('section', {}, el('h2', {}, b), contenu);
    };
    lateral.replaceChildren(item(RECENTS, 'Récents', dessin(ICO.recents)),
      item(PARTAGE, 'Partagé', dessin(ICO.lien)),
      section('Emplacements', ICO.dossier, [item('', 'Partage', dessin(ICO.dossier)), item(SUPPRESSIONS, 'Suppressions récentes', dessin(ICO.corbeille))]));
    if (reglagesFi.favoris.length) lateral.append(section('Favoris', ICO.favori,
      reglagesFi.favoris.map((rel) => item(rel, rel.split('/').at(-1), dessinDossier(reglagesFi.styles[rel])))));
  }
  async function enregistrerReglages(corps) {
    const rep = await api(CHEMIN + 'reglages', { method: 'POST', corps });
    if (!rep.ok) { dire(rep.donnees?.erreur ?? 'Enregistrement impossible.', true); return false; }
    return true;
  }
  async function basculerFavori(rel) {
    const avant = reglagesFi.favoris, apres = avant.includes(rel) ? avant.filter((f) => f !== rel) : [...avant, rel];
    if (await enregistrerReglages({ favoris: apres })) { reglagesFi.favoris = apres; dessinerLateral(); dire(apres.includes(rel) ? 'Ajouté aux favoris.' : 'Retiré des favoris.'); }
  }
  async function styleDossier(e, rel) {
    const actuel = reglagesFi.styles[rel] ?? { couleur: 'bleu', icone: 'aucune' };
    const choix = { ...actuel };
    const apercuStyle = el('div', { classe: 'fi-style-apercu' }, dessinDossier(choix));
    const majApercu = () => apercuStyle.replaceChildren(dessinDossier(choix));
    const pastilles = el('div', { classe: 'fi-couleurs', role: 'group', 'aria-label': 'Couleur' }, COULEURS.map(([c, nom, classe]) => {
      const b = el('button', { type: 'button', classe: 'fi-couleur ' + classe, 'aria-label': nom, 'aria-pressed': String(choix.couleur === c),
        onclick: () => { choix.couleur = c; pastilles.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); majApercu(); } });
      return b;
    }));
    const symboles = el('div', { classe: 'fi-symboles', role: 'group', 'aria-label': 'Symbole' }, NOMS_ICONES.map(([i, nom]) => {
      const b = el('button', { type: 'button', classe: 'fi-symbole', 'aria-label': nom, title: nom, 'aria-pressed': String(choix.icone === i),
        onclick: () => { choix.icone = i; symboles.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); majApercu(); } },
        i === 'aucune' ? el('span', { texte: '∅' }) : dessin(GLYPHES[i]));
      return b;
    }));
    if (!(await boite('Style de « ' + e.nom + ' »', el('div', {}, apercuStyle, pastilles, symboles), { valider: 'Enregistrer' }))) return;
    if (await enregistrerReglages({ style: { chemin: rel, ...choix } })) {
      if (choix.couleur === 'bleu' && choix.icone === 'aucune') delete reglagesFi.styles[rel]; else reglagesFi.styles[rel] = { ...choix };
      dessiner(); dessinerLateral();
    }
  }
  // Étiquette : une couleur de la liste du serveur, ou aucune. Stockée dans les données du module, jamais dans le fichier.
  async function choisirEtiquette(e, rel) {
    const { groupe, valeur } = groupeEtiquettes(COULEURS, reglagesFi.etiquettes[rel]);
    if (!(await boite('Étiquette de « ' + e.nom + ' »', groupe, { valider: 'Enregistrer' }))) return;
    const choix = valeur();
    if (choix === (reglagesFi.etiquettes[rel] ?? null)) return;
    if (await enregistrerReglages({ etiquette: { chemin: rel, couleur: choix } })) {
      if (choix === null) delete reglagesFi.etiquettes[rel]; else reglagesFi.etiquettes[rel] = choix;
      dessiner(); dire(choix ? 'Étiquette enregistrée.' : 'Étiquette retirée.');
    }
  }
  const trier = (entrees) => trierFichiers(entrees, tri, sens);
  const etiquetteDe = (e) => (typeof e.rel === 'string' ? reglagesFi.etiquettes[e.rel] : undefined);
  function filtrees() {
    const q = recherche.value.trim().toLocaleLowerCase('fr');
    const base = rechercheActive() ? profonde.resultats().map((e) => ({ ...e, rel: e.chemin, profond: true }))
      : q ? elements.filter((e) => e.nom.toLocaleLowerCase('fr').includes(q)) : elements;
    return trier(filtreEtiquette ? base.filter((e) => etiquetteDe(e) === filtreEtiquette) : base);
  }
  // Pastilles de filtre : seulement les étiquettes présentes dans le dossier ouvert.
  function dessinerFiltres() {
    const presentes = typeof destination === 'string' ? COULEURS.filter(([c]) => elements.some((e) => etiquetteDe({ rel: joindre(chemin, e.nom) }) === c)) : [];
    if (filtreEtiquette && !presentes.some(([c]) => c === filtreEtiquette)) filtreEtiquette = null;
    filtres.hidden = !presentes.length;
    filtres.replaceChildren(...pastillesFiltre(presentes, filtreEtiquette, (c) => {
      filtreEtiquette = filtreEtiquette === c ? null : c; dessiner(false);
      (filtres.querySelector('[aria-pressed="true"]') ?? filtres.querySelector('button'))?.focus();
    }));
  }
  const retrouverElement = (cle) => [...liste.querySelectorAll('[data-fi-element]')].find((b) => b.dataset.fiElement === cle);
  function dessiner(actualiserBarre = true) {
    const cherchait = document.activeElement === recherche;
    const focus = document.activeElement?.dataset.fiElement;
    if (actualiserBarre) { dessinerFil(); dessinerLateral(); majBarre(); }
    zone.classList.toggle('en-selection', selMode);
    avertissement.hidden = destination !== SUPPRESSIONS;
    dessinerFiltres();
    const vues = filtrees();
    compteur.textContent = nombre(vues.length);
    if (destination === PARTAGE) { dessinerPartages(); return; }
    if (vue === 'colonnes' && !rechercheOuverte && (vues.length || colonnes.length > 1)) dessinerColonnes();
    else if (!vues.length) {
      liste.replaceChildren(el('div', { classe: 'fi-vide fi-etat-vide' },
        dessin(recherche.value.trim() ? ICO.recherche : destination === SUPPRESSIONS ? ICO.corbeille : destination === RECENTS ? ICO.recents : ICO.dossier),
        el('h2', { texte: recherche.value.trim() ? 'Aucun résultat' : '« ' + nomVue() + ' » est vide' })));
    } else if (vue === 'icones') liste.replaceChildren(el('div', { classe: 'fi-icones' }, vues.map(tuile)));
    else {
      const colonnes = Object.entries(TRIS).filter(([cle]) => !colonnesMasquees.has(cle)).map(([cle, nom]) => el('th', { scope: 'col',
        'aria-sort': tri === cle ? (sens > 0 ? 'ascending' : 'descending') : null },
      bouton(nom, () => changerTri(cle, true)), tri === cle ? el('span', { 'aria-hidden': 'true', texte: sens > 0 ? ' ↑' : ' ↓' }) : null));
      liste.replaceChildren(el('table', { classe: 'fi-table', 'aria-label': 'Éléments de ' + nomVue() },
        el('thead', {}, el('tr', {}, colonnes, el('th', { scope: 'col' },
          boutonIcone('Options de présentation', (ev) => optionsListe(ev.currentTarget), ICO.plus3, 'fi-options-liste')))),
        el('tbody', {}, vues.flatMap((e) => lignes(e)))));
    }
    if (actualiserBarre && cherchait && rechercheOuverte) recherche.focus();
    if (focus) retrouverElement(focus)?.focus({ preventScroll: true });
  }
  recherche.addEventListener('input', () => { lancerRecherche(); dessiner(false); });

  function ouvrirMenu(ancre, nom, groupes, { rapide = null, e = null, focus = ancre } = {}) {
    menuOuvert?.close();
    const menu = el('dialog', { classe: 'fi-menu' + (enFenetre() ? ' fi-menu-fenetre' : ''), 'aria-label': nom });
    const ecoutes = new AbortController();
    const repositionner = () => { if (menu.open) placerMenu(menu, ancre); };
    let actionLancee = false;
    const entree = ([texte, action, icone, classe = '', detail = '', disabled = false]) => {
      const b = el('button', { type: 'button', classe: 'fi-action-menu ' + classe, disabled,
        onclick: () => {
          actionLancee = true;
          menu.close();
          focus?.focus({ preventScroll: true });
          action();
        } },
      el('span', {}, el('span', { texte }), detail ? el('small', { texte: detail }) : null), icone ? dessin(icone) : null);
      return b;
    };
    menu.append(...(e ? [el('div', { classe: 'fi-element-menu' }, iconeElement(e), el('strong', { classe: 'fi-texte', texte: e.nom }))] : []),
      ...(rapide?.length ? [el('div', { classe: 'fi-actions-rapides' }, rapide.map(entree))] : []),
      ...groupes.filter((g) => g.length).map((g) => el('div', { classe: 'fi-groupe-menu' }, g.map(entree))));
    fermerAuClicExterieur(menu);
    menu.addEventListener('close', () => {
      ecoutes.abort();
      menu.remove();
      if (menuOuvert !== menu) return;
      menuOuvert = null;
      if (!actionLancee && fenetre.open && focus?.isConnected) focus.focus({ preventScroll: true });
    }, { once: true });
    menu.addEventListener('keydown', (ev) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) return;
      ev.preventDefault();
      const boutons = [...menu.querySelectorAll('button:not(:disabled)')];
      const i = boutons.indexOf(document.activeElement);
      boutons[ev.key === 'Home' ? 0 : ev.key === 'End' ? boutons.length - 1 : (i + boutons.length + (ev.key === 'ArrowDown' ? 1 : -1)) % boutons.length]?.focus();
    });
    feuilles.append(menu);
    menuOuvert = menu;
    menu.showModal();
    repositionner();
    const options = { signal: ecoutes.signal, passive: true };
    window.addEventListener('resize', repositionner, options);
    window.visualViewport?.addEventListener('resize', repositionner, options);
    window.visualViewport?.addEventListener('scroll', repositionner, options);
  }

  let retourDetail;
  function fermerDetail(restaurer = true) {
    if (detail.hidden) return;
    detail.hidden = true;
    if (restaurer) {
      const cible = retourDetail?.isConnected ? retourDetail : commandes.querySelector('.fi-autres-actions') ?? entete;
      cible.focus({ preventScroll: true });
    }
    retourDetail = null;
  }

  function informations(e) {
    const metadonnees = el('dl', { classe: 'fi-metadonnees' },
      ...[['Type', typeFichier(e)], ['Taille', octets(e.taille)], [e.entree ? 'Supprimé le' : 'Date', dateAffichee(e.modifie)],
        ['Emplacement', (e.entree ? e.origine : parentDe(e.rel)) || 'Partage']]
        .filter(([, v]) => v).flatMap(([k, v]) => [el('dt', { texte: k }), el('dd', { texte: v })]));
    if (!enFenetre()) return boite('Informations sur « ' + e.nom + ' »', metadonnees, { valider: 'Terminé', annulation: false });
    retourDetail = document.activeElement;
    if (compact()) fermerLateral();
    const retour = bouton('Retour à la liste', () => fermerDetail(), 'fi-retour-liste', ICO.retour);
    detail.replaceChildren(retour, el('h2', { texte: e.nom }), metadonnees);
    detail.hidden = false;
    retour.focus();
  }

  function menuElement(ancre, e, focus = ancre) {
    const infos = ['Lire les informations', () => informations(e), ICO.info];
    if (e.entree) {
      ouvrirMenu(ancre, 'Actions pour ' + e.nom, [[infos],
        [['Récupérer', () => actionGroupee('restaurer', [e]), ICO.haut], ['Supprimer', () => actionGroupee('purger', [e]), ICO.corbeille, 'danger']]], { e, focus });
      return;
    }
    const rel = e.rel, dossier = e.type === 'dossier';
    const rapide = [['Copier', () => actionGroupee('copier', [e]), ICO.copie], ['Déplacer', () => actionGroupee('deplacer', [e]), ICO.dossier],
      ['Partager', () => partager(e, rel), ICO.lien]];
    ouvrirMenu(ancre, 'Actions pour ' + e.nom, [
      [infos, ['Renommer', () => renommer(e, rel), ICO.crayon], ['Étiquette…', () => choisirEtiquette(e, rel), ICO.favori],
        ['Dupliquer', () => actionGroupee('dupliquer', [e]), ICO.copie]],
      dossier ? [['Personnaliser le dossier…', () => styleDossier(e, rel), ICO.crayon],
        [reglagesFi.favoris.includes(rel) ? 'Retirer des favoris' : 'Ajouter aux favoris', () => basculerFavori(rel), ICO.favori]]
        : [['Aperçu', () => apercu(e, rel), ICO.recherche], ['Télécharger', () => telecharger(rel), ICO.envoi],
          ...(modifiable(e) ? [['Modifier', () => modifierTexte(e, rel), ICO.crayon]] : [])],
      [['Supprimer', () => actionGroupee('supprimer', [e]), ICO.corbeille, 'danger']],
    ], { rapide, e, focus });
  }

  fenetre.addEventListener('keydown', (ev) => {
    if (ev.target.closest('dialog') !== fenetre || ev.target.closest('input, textarea, select') && ev.key !== 'Escape') return;
    if (ev.key === 'Escape') {
      if (!detail.hidden) fermerDetail();
      else if (rechercheOuverte) basculerRecherche(false);
      else if (selMode) basculerSelection(false);
      else if (!fenetre.classList.contains('sans-lateral') && compact()) fermerLateral();
      else return;
      ev.preventDefault(); ev.stopPropagation();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a' && filtrees().length) {
      ev.preventDefault();
      if (!selMode) { selMode = true; rechercheOuverte = false; recherche.value = ''; }
      for (const e of filtrees()) selection.add(cleElement(e));
      dessiner(); return;
    }
    const actuel = ev.target.closest('[data-fi-element]');
    if (ev.key === 'Delete' && (selMode || actuel)) {
      ev.preventDefault();
      const cibles = selMode ? selectionnees() : [elementParCle(actuel.dataset.fiElement)].filter(Boolean);
      void actionGroupee(destination === SUPPRESSIONS ? 'purger' : 'supprimer', cibles);
      return;
    }
    if (!actuel || ev.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(ev.key)) return;
    ev.preventDefault();
    const souris = [...liste.querySelectorAll('[data-fi-element]:not(:disabled)')];
    const direction = ev.key === 'ArrowDown' || ev.key === 'ArrowRight' ? 1 : -1;
    let distance = 1;
    if (actuel.closest('.fi-icones') && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      const premier = souris[0].getBoundingClientRect().top;
      distance = souris.filter((b) => b.getBoundingClientRect().top === premier).length;
    }
    if (actuel.closest('.fi-colonne') && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      const colonne = actuel.closest('.fi-colonne');
      (direction > 0 ? colonne.nextElementSibling : colonne.previousElementSibling)
        ?.querySelector('.fi-cel.choisi, [data-fi-element]:not(:disabled)')?.focus();
      return;
    }
    souris[souris.indexOf(actuel) + direction * distance]?.focus();
  });
  function elementParCle(cle) {
    return elements.find((e) => cleElement(e) === cle)
      ?? [...deplies.values()].flat().find((e) => e.rel === cle)
      ?? colonnes.flatMap((c) => c.elements.map((e) => ({ ...e, rel: joindre(c.chemin, e.nom) }))).find((e) => e.rel === cle);
  }

  // Petite boîte de saisie / confirmation (dialog natif empilé sur la fenêtre).
  function boite(titre, contenu, { valider = 'OK', danger = false, classe = '', annulation = true, enTete = null, avantValider } = {}) {
    return new Promise((resolve) => {
      const d = el('dialog', { classe: 'fi-boite ' + classe, 'aria-label': titre });
      const f = el('form', { method: 'dialog' }, enTete ?? el('h2', { texte: titre }), contenu,
        el('div', { classe: 'fi-actions' }, annulation ? bouton('Annuler', () => d.close('annule')) : null, el('button', { type: 'submit', value: 'ok', classe: 'fi-bouton fi-valider' + (danger ? ' danger' : ''), texte: valider })));
      if (avantValider) f.addEventListener('submit', (ev) => { if (avantValider() === false) ev.preventDefault(); });
      d.append(f); feuilles.append(d);
      d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'annule' || d.returnValue === '' ? false : true); });
      d.showModal();
      (danger ? f.querySelector('button') : contenu.querySelector?.('select, input') ?? f.querySelector('.fi-valider')).focus();
    });
  }
  function nomEdite(e) {
    if (editionNom !== e.rel || !e.rel) return null;
    const champ = el('input', { type: 'text', maxlength: 200, value: e.nom, 'aria-label': 'Nouveau nom', required: true });
    const finir = (rel) => { editionNom = null; dessiner(); retrouverElement(rel)?.focus(); };
    const formulaire = el('form', { classe: 'fi-renommage', onsubmit: async (ev) => {
      ev.preventDefault();
      if (champ.readOnly) return;
      const nom = champ.value.trim();
      if (!nom || nom === e.nom) return finir(e.rel);
      champ.readOnly = true;
      const r = await api(CHEMIN + 'renommer', { method: 'POST', corps: { chemin: e.rel, nom } });
      champ.readOnly = false;
      if (!r.ok) {
        dire(r.donnees?.erreur ?? 'Renommage impossible.', true);
        champ.focus(); champ.select(); return;
      }
      oublierRecent(e.rel);
      editionNom = null; deplies.clear(); comptes.clear();
      await rafraichir();
      retrouverElement(joindre(parentDe(e.rel), nom))?.focus();
      dire('Renommé.');
    } }, champ, el('button', { type: 'submit', classe: 'fi-bouton', 'aria-label': 'Valider le nom' }, dessin(ICO.coche)));
    champ.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation(); ev.preventDefault();
      if (!champ.readOnly) finir(e.rel);
    });
    return formulaire;
  }

  async function nouveauDossier() {
    if (modification || enCours || editionNom || typeof destination !== 'string') return;
    modification = true;
    const dossier = chemin;
    try {
      let r, nom, rel;
      const noms = [...elements];
      // Un autre client peut avoir utilisé le même nom entre la lecture et la création.
      for (let i = 0; i < 5; i++) {
        nom = nomDossierDisponible(noms);
        rel = joindre(dossier, nom);
        r = await api(CHEMIN + 'dossier', { method: 'POST', corps: { chemin: rel } });
        if (r.statut !== 409) break;
        noms.push({ nom });
      }
      if (!r.ok) { dire(r.donnees?.erreur ?? 'Création impossible.', true); return; }
      if (destination !== dossier || !fenetre.open) return;
      rechercheOuverte = false; recherche.value = ''; editionNom = rel;
      await rafraichir();
      const champ = liste.querySelector('.fi-renommage input');
      if (champ) { champ.focus(); champ.select(); } else { editionNom = null; dire('Dossier créé.'); }
    } finally { modification = false; }
  }
  // ---- Partage par lien (comme FileBrowser) : durée, mot de passe facultatif, limite de téléchargements facultative ----
  const DUREES = [['1h', '1 heure'], ['1j', '1 jour'], ['7j', '7 jours'], ['30j', '30 jours'], ['90j', '90 jours']];   // 90 jours au maximum : le serveur refuse les liens sans échéance
  async function copierLien(texte, champ) {
    try { await navigator.clipboard.writeText(texte); dire('Lien copié.'); }
    catch { champ?.select(); dire('Sélectionnez le lien puis copiez-le (Ctrl ou Cmd + C).'); }
  }
  async function partager(e, rel) {
    const duree = el('select', { 'aria-label': 'Durée du lien' }, DUREES.map(([v, nom]) => el('option', { value: v, texte: nom, selected: v === '7j' ? true : null })));
    const mdp = el('input', { type: 'password', autocomplete: 'new-password', maxlength: 128, placeholder: 'Facultatif (8 caractères au moins)', 'aria-label': 'Mot de passe' });
    const limite = el('input', { type: 'number', min: 1, max: 10000, inputmode: 'numeric', placeholder: 'Illimité', 'aria-label': 'Nombre de téléchargements maximum' });
    const champs = el('div', { classe: 'fi-champs' },
      el('label', {}, el('span', { texte: 'Durée du lien' }), duree), el('label', {}, el('span', { texte: 'Mot de passe' }), mdp), el('label', {}, el('span', { texte: 'Téléchargements maximum' }), limite),
      el('p', { classe: 'fi-aide', texte: 'Toute personne qui a le lien (et le mot de passe, s’il y en a un) peut télécharger. Vous pouvez révoquer le lien à tout moment.' }));
    const mode = el('select', { 'aria-label': 'Mode de partage' },
      el('option', { value: 'lien', texte: 'Lien' }),
      e.type === 'fichier' ? el('option', { value: 'copie', texte: 'Envoyer une copie' }) : null);
    const aide = el('p', { classe: 'fi-aide', texte: 'Créez un lien de téléchargement que vous pourrez révoquer.' });
    mode.addEventListener('change', () => {
      champs.hidden = mode.value === 'copie';
      for (const champ of champs.querySelectorAll('input, select')) champ.disabled = champs.hidden;
      aide.textContent = champs.hidden ? 'Téléchargez une copie pour la transmettre.' : 'Créez un lien de téléchargement que vous pourrez révoquer.';
      mode.closest('form').querySelector('.fi-valider').textContent = champs.hidden ? 'Télécharger la copie' : 'Créer le lien';
    });
    const enTete = el('h2', { classe: 'fi-partager-titre' }, iconeElement(e), el('span', { texte: e.nom }));
    if (!(await boite('Partager « ' + e.nom + ' »', el('div', { classe: 'fi-champs' }, mode, aide, champs),
      { valider: 'Créer le lien', enTete, classe: 'fi-boite-partage' }))) return;
    if (mode.value === 'copie') { telecharger(rel); return; }
    const corps = { chemin: rel, duree: duree.value, motDePasse: mdp.value, limite: limite.value ? Number(limite.value) : null };
    const rep = await api(CHEMIN + 'partager', { method: 'POST', corps });
    if (!rep.ok) { dire(rep.donnees?.erreur ?? 'Partage impossible.', true); return; }
    const adresse = rep.donnees.url || '/partage/' + rep.donnees.id;
    const champLien = el('input', { type: 'text', readonly: true, value: adresse, 'aria-label': 'Lien de partage' });
    const contenu = el('div', { classe: 'fi-champs' }, champLien, bouton('Copier le lien', () => copierLien(adresse, champLien), 'fi-copier-lien', ICO.copie),
      rep.donnees.url ? null : el('p', { classe: 'fi-aide', texte: 'Adresse publique non configurée : ajoutez PARTAGE_URL_PUBLIQUE (par exemple https://portail.example.org) pour obtenir le lien complet à envoyer.' }),
      mdp.value ? el('p', { classe: 'fi-aide', texte: 'Donnez le mot de passe séparément du lien.' }) : null);
    await boite('Lien créé', contenu, { valider: 'Terminé', annulation: false });
  }
  function dessinerPartages() {
    const q = recherche.value.trim().toLocaleLowerCase('fr');
    const resultats = liens.filter((p) => p.nom.toLocaleLowerCase('fr').includes(q));
    compteur.textContent = resultats.length + (resultats.length > 1 ? ' liens' : ' lien');
    if (!resultats.length) {
      liste.replaceChildren(el('div', { classe: 'fi-vide fi-etat-vide' }, dessin(ICO.lien),
        el('h2', { texte: q ? 'Aucun résultat' : 'Aucun lien de partage' })));
      return;
    }
    liste.replaceChildren(el('div', { classe: 'fi-partages' }, resultats.map((p) => {
      const adresse = (baseLiens || '') + '/partage/' + p.id;
      const etat = !p.actif ? 'Expiré ou épuisé' : p.expire ? 'Jusqu’au ' + dateFr.format(p.expire) : 'Sans limite de durée';
      const detail = [etat, 'code ' + p.code, p.protege ? 'protégé par mot de passe' : 'sans mot de passe', p.telechargements + (p.limite ? ' / ' + p.limite : '') + ' téléchargement(s)'].join(' · ');
      return el('div', { classe: 'fi-partage' + (p.actif ? '' : ' inactif') }, dessin(ICO.lien),
        el('div', { classe: 'fi-partage-texte' }, el('strong', { texte: p.nom, title: p.chemin }), el('small', { texte: detail })),
        bouton('Copier le lien', () => copierLien(adresse)),
        bouton('Révoquer', async () => {
          const r = await api(CHEMIN + 'revoquer', { method: 'POST', corps: { id: p.id } });
          if (!r.ok) return dire(r.donnees?.erreur ?? 'Révocation impossible.', true);
          liens = liens.filter((lien) => lien.id !== p.id);
          if (destination === PARTAGE) dessinerPartages();
          dire('Lien révoqué.');
        }, 'danger'));
    })));
  }
  async function renommer(e, rel) {
    const champ = el('input', { type: 'text', maxlength: 200, value: e.nom, 'aria-label': 'Nouveau nom', required: true });
    if (!(await boite('Renommer', champ, { valider: 'Renommer' })) || !champ.value.trim() || champ.value.trim() === e.nom) return;
    const r = await api(CHEMIN + 'renommer', { method: 'POST', corps: { chemin: rel, nom: champ.value.trim() } });
    if (!r.ok) dire(r.donnees?.erreur ?? 'Renommage impossible.', true); else { await rafraichir(); dire('Renommé.'); }
  }
  // Choix du dossier de destination : on parcourt les dossiers, puis le bouton de validation. `exclus` = chemins qu'on ne peut pas choisir (ni leurs sous-dossiers).
  async function choisirDossier(titre, exclus, valider) {
    let courant = chemin;
    const liste2 = el('div', { classe: 'fi-choix' }), ou = el('p', { classe: 'fi-ou' });
    const charger = async (rel2) => {
      const r = await api(CHEMIN.slice(0, -1) + '/liste?' + new URLSearchParams({ chemin: rel2 }));
      if (!r.ok) { ou.textContent = r.donnees?.erreur ?? 'Destination indisponible.'; return; }
      courant = r.donnees.chemin; ou.textContent = 'Destination : ' + (courant || 'Partage');
      const dossiers = r.donnees.elements.filter((x) => x.type === 'dossier' && !exclus.some((ex) => joindre(courant, x.nom) === ex || joindre(courant, x.nom).startsWith(ex + '/')));
      liste2.replaceChildren(...(courant ? [el('button', { type: 'button', texte: '‹ Dossier parent', onclick: () => charger(parentDe(courant)) })] : []),
        ...dossiers.map((x) => el('button', { type: 'button', texte: x.nom, onclick: () => charger(joindre(courant, x.nom)) })));
    };
    await charger(chemin);
    return (await boite(titre, el('div', {}, ou, liste2), { valider, avantValider: () => {
      if (!exclus.some((rel) => courant === rel || courant.startsWith(rel + '/'))) return true;
      ou.textContent = 'Choisissez un dossier en dehors des éléments sélectionnés.';
      return false;
    } })) ? courant : null;
  }
  async function nouveauFichier() {
    const champ = el('input', { type: 'text', maxlength: 200, 'aria-label': 'Nom du fichier', placeholder: 'notes.txt', required: true });
    if (!(await boite('Nouveau fichier', champ, { valider: 'Créer' })) || !champ.value.trim()) return;
    const nom = champ.value.trim(), rel = joindre(chemin, nom);
    const r = await api(CHEMIN + 'fichier', { method: 'POST', corps: { chemin: rel } });
    if (!r.ok) { dire(r.donnees?.erreur ?? 'Création impossible.', true); return; }
    await rafraichir();
    const cree = elements.find((x) => x.nom === nom);
    if (cree && modifiable(cree)) modifierTexte(cree, rel); else dire('Fichier créé.');
  }
  // Éditeur de texte : ouvre le fichier, enregistre avec contrôle de version (refus si le fichier a changé ailleurs).
  async function modifierTexte(e, rel) {
    if (restaurerFenetre('fichiers-editeur') || feuilles.querySelector('.fi-editeur')) return;
    const rep = await lireReponsePortail(url('contenu', { chemin: rel, telecharger: '1' }), { credentials: 'same-origin' }).catch(() => null);
    if (!rep?.ok) { dire('Ouverture impossible.', true); return; }
    const original = await rep.text();
    if (!fenetre.open || !autorise() || feuilles.querySelector('.fi-editeur')) return;
    let version = e.modifie, propre = original;
    const zoneTexte = el('textarea', { classe: 'fi-texte-edition', spellcheck: 'false', 'aria-label': 'Contenu de ' + e.nom, wrap: 'off' });
    zoneTexte.value = original;
    const etat = el('span', { classe: 'fi-editeur-etat', role: 'status' });
    const d = el('dialog', { classe: 'fi-editeur', 'aria-label': 'Modifier ' + e.nom });
    const majEtat = () => { const modifie = zoneTexte.value !== propre; etat.textContent = modifie ? 'Modifications non enregistrées' : 'Enregistré'; d.classList.toggle('modifie', modifie); };
    const enregistrer = async () => {
      etat.textContent = 'Enregistrement…';
      const r = await api(CHEMIN + 'ecrire', { method: 'POST', corps: { chemin: rel, contenu: zoneTexte.value, modifie: version } });
      if (!r.ok) { etat.textContent = r.donnees?.erreur ?? 'Enregistrement impossible.'; d.classList.add('erreur'); return false; }
      d.classList.remove('erreur'); propre = zoneTexte.value; version = r.donnees.modifie; majEtat(); return true;
    };
    let abandonConfirme = false;
    const avantFermer = async (minimiser) => {
      if (minimiser || zoneTexte.value === propre) return true;
      abandonConfirme = await boite('Abandonner les modifications ?',
        el('p', { texte: '« ' + e.nom + ' » contient des modifications non enregistrées.' }), { valider: 'Abandonner', danger: true });
      return abandonConfirme;
    };
    // L’accueil ferme l’éditeur puis Fichiers, avant que l’événement close de l’éditeur ait pu s’exécuter.
    verifierBrouillon = (minimiser) => (!d.open && abandonConfirme) || avantFermer(minimiser);
    zoneTexte.addEventListener('input', majEtat);
    d.addEventListener('keydown', (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); enregistrer(); } });
    const barreEditeur = el('header', {}, terminer(d), el('h2', { texte: e.nom, title: e.nom }));
    d.append(barreEditeur, zoneTexte,
      el('footer', {}, etat, el('button', { type: 'button', classe: 'fi-bouton fi-valider', onclick: enregistrer, texte: 'Enregistrer' })));
    d.addEventListener('close', async () => {
      verifierBrouillon = undefined;
      d.remove();
      if (fenetre.open && autorise()) await rafraichir();
    }, { once: true });
    feuilles.append(d);
    equiperFenetre(d, barreEditeur, { id: 'fichiers-editeur', titre: 'Éditeur de texte', privee: true, parent, autorise, avantFermer });
    majEtat(); zoneTexte.focus();
  }
  // « Terminé » visible en permanence : en plein écran, les commandes de fenêtre sont masquées et l'aperçu n'avait plus de sortie au toucher.
  const terminer = (d) => bouton('Terminé', () => d.querySelector('[data-commande="fermer"]')?.click(), 'fi-terminer');
  const telecharger = (rel) => { const a = el('a', { href: url('contenu', { chemin: rel, telecharger: '1' }), download: '' }); document.body.append(a); a.click(); a.remove(); };

  // Aperçu : images et textes dans la fenêtre ; le reste (PDF, audio, vidéo) s'ouvre dans un onglet ou se télécharge.
  async function apercu(e, rel) {
    if (restaurerFenetre('fichiers-apercu') || apercuOuvert?.open) return;
    retenirRecent(e, rel);
    const d = el('dialog', { classe: 'fi-apercu', 'aria-label': 'Aperçu de ' + e.nom, closedby: 'any' });
    let corps;
    if (EXT_IMAGE.test(e.nom)) corps = el('img', { src: url('contenu', { chemin: rel }), alt: e.nom });
    else if (EXT_TEXTE.test(e.nom) && e.taille <= 512 * 1024) {
      corps = el('pre', { texte: 'Chargement…' });
      lireReponsePortail(url('contenu', { chemin: rel }), { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : Promise.reject())).then((t) => { corps.textContent = t; }).catch(() => { corps.textContent = 'Aperçu indisponible.'; });
    } else corps = el('p', { classe: 'fi-vide', texte: 'Pas d’aperçu pour ce type de fichier.' });
    const ouvrir = /\.(pdf|mp3|mp4)$/i.test(e.nom) ? el('a', { classe: 'fi-bouton', href: url('contenu', { chemin: rel }), target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir dans un onglet' }) : null;
    const barreApercu = el('header', {}, terminer(d), el('h2', { texte: e.nom }));
    d.append(barreApercu, el('div', { classe: 'fi-apercu-corps' }, corps),
      el('footer', {}, el('span', { texte: octets(e.taille) }), ouvrir, bouton('Télécharger', () => telecharger(rel))));
    d.addEventListener('close', () => { d.remove(); if (apercuOuvert === d) apercuOuvert = null; });
    feuilles.append(d); apercuOuvert = d;
    equiperFenetre(d, barreApercu, { id: 'fichiers-apercu', titre: 'Aperçu de fichier', privee: true, parent, autorise });
  }

  // Envoi : un fichier à la fois, corps binaire. Sans choix, le serveur refuse d'écraser (409) : on demande alors quoi faire.
  async function envoyer(fichiers) {
    const liste3 = [...fichiers];
    if (!liste3.length || typeof destination !== 'string') return;
    const dossier = chemin;
    const bilan = await envoyerAvecConflits(liste3, { dire, demander: (nom) => demanderConflit(feuilles, nom),
      session401: () => dispatchEvent(new CustomEvent('session-expiree')),
      poster: (f, conflit) => lireReponsePortail(url('envoi', { dossier, nom: f.name, ...(conflit ? { conflit } : {}) }), { method: 'POST', credentials: 'same-origin',
        headers: { 'X-CSRF': lireCsrf() ?? '', 'Content-Type': 'application/octet-stream' }, body: f }) });
    await rafraichir();
    if (!bilan.erreur) dire(bilanEnvoi(bilan));
  }
  choixFichiers.addEventListener('change', () => { envoyer(choixFichiers.files); choixFichiers.value = ''; });
  zone.addEventListener('dragover', (ev) => { if (typeof destination === 'string' && ev.dataTransfer?.types?.includes('Files')) { ev.preventDefault(); zone.classList.add('depot'); } });
  zone.addEventListener('dragleave', (ev) => { if (!zone.contains(ev.relatedTarget)) zone.classList.remove('depot'); });
  zone.addEventListener('drop', (ev) => { ev.preventDefault(); zone.classList.remove('depot'); envoyer(ev.dataTransfer?.files ?? []); });

  function montrer() {
    const sortie = () => { fenetre.close(); };
    addEventListener('session-expiree', sortie, { once: true });
    fenetre.addEventListener('close', () => {
      fermerFenetreReduite('fichiers-editeur');
      fermerFenetreReduite('fichiers-apercu');
      for (const feuille of feuilles.querySelectorAll('dialog[open]')) feuille.close('annule');
      feuilles.remove();
      removeEventListener('session-expiree', sortie);
      document.body.classList.remove('fichiers-ouvert');
      fenetre.remove();
      // Un redimensionnement de l’accueil peut remplacer le lanceur pendant l’ouverture de Fichiers.
      if (pageSource && !source.isConnected && [document.body, document.getElementById('pages')].includes(document.activeElement)) {
        document.querySelector(`[data-page-id="${CSS.escape(pageSource)}"] [data-systeme="fichiers"]`)?.focus({ preventScroll: true });
      }
    }, { once: true });
    document.body.append(fenetre, feuilles);
    equiperFenetre(fenetre, entete, { id: 'fichiers', titre: 'Fichiers', systeme: 'fichiers', privee: true, source, autorise,
      avantFermer: (minimiser) => minimiser || !verifierBrouillon || verifierBrouillon(false),
      surVisibilite: (visible) => document.body.classList.toggle('fichiers-ouvert', visible) });
  }
  dessinerFil();
  majBarre();
  montrer();
  fenetre.classList.toggle('fi-tiroir', compact());
  if (compact()) fermerLateral(); else basculeLateral.setAttribute('aria-expanded', 'true');
  let dernierCompact = compact();
  let dernierFocus;
  fenetre.addEventListener('focusin', ({ target }) => { dernierFocus = target; });
  const observer = new ResizeObserver(() => {
    const compacte = compact();
    if (compacte && !dernierCompact) fermerLateral();
    dernierCompact = compacte;
    fenetre.classList.toggle('fi-tiroir', compacte);
    zone.inert = dernierCompact && !fenetre.classList.contains('sans-lateral');
    // Quand le détail prend toute la largeur, un contrôle de la liste peut disparaître sous le focus.
    const actif = document.activeElement === document.body ? dernierFocus : document.activeElement;
    if (!detail.hidden && corps.contains(actif) && !actif.getClientRects().length) {
      detail.querySelector('.fi-retour-liste').focus({ preventScroll: true });
    }
  });
  observer.observe(fenetre);
  fenetre.addEventListener('close', () => observer.disconnect(), { once: true });
  await chargerReglages();
  await aller('');
}
