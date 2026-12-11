import { chargerFeuilleModule, equiperFenetre, fermerFenetreReduite, restaurerFenetre, equiperBarreApp, el, api as appelAdmin, etatSession, setCsrf } from '/app/socle.js';
// Fenêtre « Fichiers » : remplace FileBrowser. Parcourir, aperçu, envoyer, renommer, déplacer, mettre à la corbeille.
// Toutes les données viennent du serveur (administration, session ouverte). Affichage sans innerHTML (textContent / createElement).
import { COULEURS, dessin, dessinDossier, GLYPHES, ICO, NOMS_ICONES } from './fichiers-icones.js';
import { creerRechercheProfonde, groupeEtiquettes } from './fichiers-annexes.js';
import { modifiable, joindre, parentDe, creerHistorique, nomDossierDisponible } from './fichiers-modele.js';
import { creerVuesFichiers } from './fichiers-vues.js';
import { CHEMIN, creerTransfertsFichiers } from './fichiers-transferts.js';

const BASE = '/admin/api/' + CHEMIN;
const dateFr = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const url = (action, params) => BASE + action + '?' + new URLSearchParams(params);

async function api(chemin, options) {
  const r = await appelAdmin(chemin, options);
  if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
  return r;
}
const bouton = (texte, onclick, classe = '', icone) => el('button', { type: 'button', classe: 'fi-bouton ' + classe, onclick }, icone ? dessin(icone) : null, texte ? el('span', { texte }) : null);

export async function ouvrirFichiers({ source = document.activeElement, autorise = () => true } = {}) {
  if (!autorise() || restaurerFenetre('fichiers') || document.querySelector('.fichiers-fenetre')) return;
  void chargerFeuilleModule('fichiers').catch(() => {});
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
  let editionNom = null;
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

  const etatVue = {
    get destination() { return destination; },
    get chemin() { return chemin; },
    get elements() { return elements; },
    get colonnes() { return colonnes; },
    get fichierChoisi() { return fichierChoisi; },
    get rechercheOuverte() { return rechercheOuverte; },
    get selMode() { return selMode; },
    get editionNom() { return editionNom; },
    get reglagesFi() { return reglagesFi; },
    get filtreEtiquette() { return filtreEtiquette; },
    get vue() { return vue; },
    get tri() { return tri; },
    get sens() { return sens; },
    get modification() { return modification; },
    set fichierChoisi(valeur) { fichierChoisi = valeur; },
    set filtreEtiquette(valeur) { filtreEtiquette = valeur; },
    set selMode(valeur) { selMode = valeur; },
    set rechercheOuverte(valeur) { rechercheOuverte = valeur; },
  };
  const { modifierTexte, telecharger, apercu, envoyer } = creerTransfertsFichiers(etatVue, {
    fenetre, feuilles, parent, autorise, boite, bouton, dire, rafraichir, retenirRecent, api, url,
    definirVerifierBrouillon: (verifier) => { verifierBrouillon = verifier; },
  });
  const { dessinerFil, dessinerLateral, majBarre, dessiner, retrouverElement, fermerDetail, iconeElement } = creerVuesFichiers(etatVue, {
    dateFr, url, bouton, boutonIcone, pilule, controle, enFenetre, compact, nomVue, dire, nombre, lire, cleElement,
    fenetre, feuilles, fil, recherche, commandes, entete, liste, avertissement, compteur, filtres, zone, choixFichiers, lateral, detail,
    RECENTS, PARTAGE, SUPPRESSIONS, historique, repliees, colonnesMasquees, comptes, deplies, VUES, TRIS, selection,
    basculeLateral, fermerLateral, basculeProfonde, basculerRecherche, changerTri, changerVue, selectionnees, basculerSelection,
    cocher, actionGroupee, retenirRecent, aller, choisirEtiquette, styleDossier, basculerFavori, renommer, partager, nomEdite,
    nouveauDossier, nouveauFichier, dessinerPartages, modifierTexte, telecharger, apercu, boite, rechercheActive, profonde, lancerRecherche,
  });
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
  // Petite boîte de saisie / confirmation (dialog natif empilé sur la fenêtre).
  function boite(titre, contenu, { valider = 'OK', danger = false, classe = '', annulation = true, enTete = null, avantValider } = {}) {
    return new Promise((resolve) => {
      const d = el('dialog', { classe: 'fi-boite ' + classe, 'aria-label': titre });
      const f = el('form', { method: 'dialog' }, enTete ?? el('h2', { texte: titre }), contenu,
        el('div', { classe: 'fi-actions' }, annulation ? bouton('Annuler', () => d.close('annule')) : null, el('button', { type: 'submit', value: 'ok', classe: 'fi-bouton fi-valider' + (danger ? ' danger' : ''), texte: valider })));
      if (avantValider) f.addEventListener('submit', (ev) => { if (avantValider() === false) ev.preventDefault(); });
      d.append(f); feuilles.append(d);
      d.addEventListener('close', () => { d.remove(); resolve(d.returnValue !== 'annule' && d.returnValue !== ''); });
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
