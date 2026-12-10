import { definirModules } from '/app/modules-apps.js';
import { retirerAppDeLaDisposition } from './apps-modele.js';
import { el, svg } from '/app/dom.js';
import { preparerEditionPortrait, restituerEditionPortrait } from '/app/grille-accueil.js';
import { $, dimensionsGrille, grillePleine, appliquerFond, rendre, majPoints, prendreMaintienAccueil, lirePagesMasquees,
    memoriserPagesMasquees, pageCourante, pageReelle, colonnesAffichees, lignesGrille } from '/app/affichage.js';
import { dockFixe, iconesDock as dockAffiche, nouvelIdentifiant } from '/app/accueil-modele.js';
import { reinitialiserAccueil } from '/app/reinitialiser.js';
import { installerRecherche } from '/app/recherche.js';
import { api } from '/app/connexion.js';
import { creerFenetre } from '/admin/app/fenetre-reglages.js';
import { creerPersonnaliser } from './personnaliser.js';
import { fusionnerBrouillon } from './brouillon-disposition.js';
import { bordFeuille, groupe, menuChoix, piloterFeuille, rangee } from './composants-ios.js';
import { GRILLE, SERVICES, clone, serviceDuConteneur, taillePourConteneur } from './editeur-formats.js';
import { creerPlacement } from './editeur-placement.js';
import { creerGlissement } from './editeur-glisser.js';
import { creerPanneauxWidgets } from './editeur-widgets.js';
import { creerGalerie } from './editeur-galerie.js';
import { creerEditeurFond } from './editeur-fond.js';
import { creerEditeurPages } from './editeur-pages.js';

// Éditeur visuel façon iOS, directement sur la vraie page : icônes qui tremblent, glisser-déposer d'une page à l'autre, « − ».
// Tout est validé de nouveau par le serveur à l'enregistrement. Seule la page est publique ou privée.

export { TAILLES_AUTORISEES, NOMS_TYPES, choixIconesApps, taillesContextuelles, variantesContextuelles,
    empilableContextuel, trouverPlaceDeSortie, sortirAppDepuisDossier, empilagePossible } from './editeur-formats.js';
let conteneursInfos = [];                                        // { nom, etat } lus sur le serveur (Docker)
let conteneursConnus = [];                                       // noms des conteneurs, lus sur le serveur (Docker)

export function lancerEditeur({ disposition, brouillon, privees: priveesDepart = false, nomAdministrateur, surFin, verrouiller, ouvrirCentreNotifications, surVue = () => {}, surMenu = () => {}, actionInitiale, demarrerEnEdition = false, pageReglages, surChoixPrivees = () => {}, surVerrou = () => {}, surRepriseBrouillon = () => {} }) {
  let modele = clone(disposition); modele.piles ??= {};
  let enregistree = clone(disposition);
  let projectionPortrait, colonnesProjection, annulerGlisser, pousseeModifiee = false;
  const cfg = () => ({ ...GRILLE, cols: colonnesAffichees(),
    lignes: enEdition && !grillePleine() ? GRILLE.lignes : lignesGrille() }), F = () => modele;

  function adapterModele() {
    const { portrait, cols } = dimensionsGrille();
    const projeter = portrait || enEdition && cols < GRILLE.cols;
    if (projectionPortrait && (!projeter || colonnesProjection !== cols)) {
      modele = restituerEditionPortrait(modele, projectionPortrait);
      projectionPortrait = null;
    }
    if (projeter && !projectionPortrait) {
      projectionPortrait = preparerEditionPortrait(modele, cols);
      colonnesProjection = cols;
    }
    // Le passage portrait <-> paysage change la forme du modèle : les anciens pas ne seraient plus compatibles.
    if ((projectionPortrait ? colonnesProjection : 0) !== projectionHistorique) reinitialiserHistorique();
  }

  // ---------- Historique pas à pas (annuler ↶ / rétablir ↷) ----------
  // On garde une copie du modèle après chaque changement ; annuler/rétablir se déplace dans cette liste.
  // Le plus simple et le plus sûr : redessiner() compare le modèle à la dernière copie et ajoute un pas seulement s'il a changé,
  // donc aucune des dizaines de fonctions qui modifient le modèle n'a besoin de connaître l'historique.
  let historique = [{ copie: JSON.stringify(modele), modifie: false }], rangHistorique = 0, projectionHistorique = 0;
  const HISTORIQUE_MAX = 100;
  function majHistorique() {
    if (!boutonAnnuler) return;
    boutonAnnuler.hidden = !(changements() || rangHistorique < historique.length - 1);
    boutonPas.disabled = rangHistorique === 0 && !changements();
    boutonRetablir.disabled = rangHistorique >= historique.length - 1;
  }
  function reinitialiserHistorique() {
    historique = [{ copie: JSON.stringify(modele), modifie }]; rangHistorique = 0; projectionHistorique = projectionPortrait ? colonnesProjection : 0;
    majHistorique();
  }
  function noterChangement() {
    const copie = JSON.stringify(modele);
    if (copie === historique[rangHistorique].copie) return;
    historique.length = rangHistorique + 1;
    historique.push({ copie, modifie });
    if (historique.length > HISTORIQUE_MAX) historique.shift();
    rangHistorique = historique.length - 1;
    majHistorique();
  }
  function pasHistorique(sens) {
    const rang = rangHistorique + sens;
    if (rang < 0 || rang >= historique.length) return false;
    annulerGlisser?.();
    rangHistorique = rang;
    modele = JSON.parse(historique[rang].copie);
    modifie = historique[rang].modifie;
    redessiner();
    personnalisation.rafraichir();
    majHistorique();
    msg.textContent = sens < 0 ? 'Modification annulée.' : 'Modification rétablie.';
    return true;
  }
  let privees = priveesDepart;                               // commutateur de Réglages : afficher les pages privées
  let modifie = false, brouillonRepris = false, dialogueBrouillon;
  const brouillonDisponible = () => Boolean(brouillon && !brouillonRepris);
  let masquees = lirePagesMasquees(), visibiliteModifiee = false;
  const changements = () => modifie || visibiliteModifiee;
  let enEdition = false, quitte = false;           // « édition » = mode tremblement ; la fenêtre Réglages peut être ouverte sans lui
  let ressources = { icones: [], fonds: [] };
  const barre = el('header', { id: 'barre' });
  const panneau = el('dialog', { id: 'panneau', closedby: 'any', 'aria-labelledby': 'panneau-titre' });
  const dialogueFond = el('dialog', { classe: 'dialogue-fond', 'aria-labelledby': 'titre-dialogue-fond' });
  const dialoguePages = el('dialog', { classe: 'dialogue-pages', 'aria-labelledby': 'titre-dialogue-pages' });
  let rafraichirPages;
  const feuille = piloterFeuille(panneau, () => panneau.replaceChildren());
  const msg = el('span', { classe: 'barre-msg', role: 'status' });
  const marquer = () => { modifie = true; boutonAnnuler.hidden = false; msg.textContent = ''; };
  // Les panneaux lisent les valeurs courantes, y compris après une annulation ou une reprise.
  const etat = {
    get annulerGlisser() { return annulerGlisser; },
    set annulerGlisser(valeur) { annulerGlisser = valeur; },
    get boutonAnnuler() { return boutonAnnuler; },
    get conteneursConnus() { return conteneursConnus; },
    get deconnexionEnCours() { return deconnexionEnCours; },
    get enEdition() { return enEdition; },
    get enregistree() { return enregistree; },
    set enregistree(valeur) { enregistree = valeur; },
    get fenetre() { return fenetre; },
    get feuilleGrande() { return feuilleGrande; },
    set feuilleGrande(valeur) { feuilleGrande = valeur; },
    get icone() { return icone; },
    get masquees() { return masquees; },
    get miniature() { return miniature; },
    set modele(valeur) { modele = valeur; },
    get modifie() { return modifie; },
    set modifie(valeur) { modifie = valeur; },
    get nettoyerApercuGalerie() { return nettoyerApercuGalerie; },
    set nettoyerApercuGalerie(valeur) { nettoyerApercuGalerie = valeur; },
    get panneauApp() { return panneauApp; },
    get panneauElement() { return panneauElement; },
    get pastilleBouton() { return pastilleBouton; },
    get personnaliser() { return personnaliser; },
    get pousseeModifiee() { return pousseeModifiee; },
    set pousseeModifiee(valeur) { pousseeModifiee = valeur; },
    get privees() { return privees; },
    set privees(valeur) { privees = valeur; },
    get projectionPortrait() { return projectionPortrait; },
    set projectionPortrait(valeur) { projectionPortrait = valeur; },
    get quitte() { return quitte; },
    get rafraichirPages() { return rafraichirPages; },
    set rafraichirPages(valeur) { rafraichirPages = valeur; },
    get ressources() { return ressources; },
    get terminaisonEnCours() { return terminaisonEnCours; },
    get visibiliteModifiee() { return visibiliteModifiee; },
    set visibiliteModifiee(valeur) { visibiliteModifiee = valeur; },
  };

  const { dockOrdinaire, dockPlein, insererDansDock, setDock, pageEstPrivee, widgetExigePrive, estElementPrive,
    taillesDe, libre, premierLibre, placeDansCategorie, placeRedim, dejaPlace, appPlacee, planifier,
    appliquerPoussee, placementAutomatique, placer, widgetDuConteneur, retirerConteneur, reglerConteneur,
    enregistrerWidgetConteneurs, pageDuConteneur, ajouterConteneur, ajouterAppareilDetecte, dossierEnEdition } = creerPlacement({
    F, cfg, panneau, msg, marquer, redessiner, sauver, etat,
  });
  function redessiner(pageId = $('pages').querySelectorAll('.page[data-p]')[pageCourante()]?.dataset.pageId) {
    if (quitte) return;
    annulerGlisser?.();
    const pageVue = pageCourante();
    // Le redessin remplace les éléments : on retient celui qui a le focus clavier pour le lui rendre.
    const vise = document.activeElement?.matches?.('#pages .element') ? { ...document.activeElement.dataset,
      p: document.activeElement.closest('.page').dataset.p } : null;
    adapterModele();
    appliquerFond(modele.reglages, modele);
    const placerApp = enEdition ? (id) => (id.startsWith('systeme:') ? (dejaPlace('systeme', id.slice(8)) || F().dock.includes(id.slice(8)) || placer('systeme', id.slice(8), 1, 1, Number([...$('pages').querySelectorAll('.page[data-p]')].at(-1)?.dataset.p ?? 0)))
      : placer('app', id, 1, 1, Number([...$('pages').querySelectorAll('.page[data-p]')].at(-1)?.dataset.p ?? 0))) : null;
    rendre(modele, { privees, session: true, placerApp, edition: enEdition, masquees: enEdition ? new Set() : masquees });
    const sections = [...$('pages').querySelectorAll('.page[data-p]')];
    const rang = sections.findIndex((page) => page.dataset.pageId === pageId);
    $('pages').scrollTo({ left: (rang >= 0 ? rang : Math.min(pageVue, Math.max(0, sections.length - 1))) * $('pages').clientWidth, behavior: 'instant' });
    majPoints(); surVue(modele, privees);
    if (!enEdition) return;
    noterChangement();
    $('pages').querySelector('.bibliotheque')?.addEventListener('pointerdown', (e) => {
      const n = e.target.closest('[data-app-bibliotheque]');
      if (!n || e.button !== 0 || !e.isPrimary) return;
      const cle = n.dataset.appBibliotheque, natif = cle.startsWith('systeme:');
      const type = natif ? 'systeme' : 'app', id = natif ? cle.slice(8) : cle;
      if (natif ? dejaPlace(type, id) || F().dock.includes(id) : appPlacee(id)) return;
      commencerGlisser(n, { kind: 'bibliotheque', type, id }, e);
    });
    $('pages').querySelectorAll('.element').forEach((n) => {
      const p = Number(n.closest('.page').dataset.p), type = n.dataset.type, id = n.dataset.id;
      if (type !== 'dossier' && (type !== 'systeme' || ['maison', 'fichiers', 'actualites', 'calendrier', 'electricite', 'freebox', 'reseau', 'synology'].includes(id))) n.append(el('button', { type: 'button', classe: 'retirer', 'aria-label': 'Retirer de la page', onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); retirerPlacement({ p, type, id }); } }, '−'));
      if (grillePleine() && (type === 'widget' || type === 'pile')) {
        const it = F().pages[p].elements.find((x) => x.type === type && x.id === id);
        const tailles = taillesDe(type, id, it);
        if (tailles.length > 1) n.append(poigneeWidget(n, p, it, tailles));
      }
      activerGlisser(n, { kind: 'page', p, type, id });
      n.addEventListener('keydown', (e) => {
        if (e.target !== n || e.defaultPrevented) return;
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (delta && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && grillePleine()) {
          e.preventDefault();
          const it = F().pages[p].elements.find((x) => x.type === type && x.id === id);
          const [dx, dy] = delta, col = it.col + dx, lig = it.lig + dy;
          const plan = planifier(it, p, p, col, lig);
          if (!plan) { msg.textContent = 'Case indisponible.'; return; }
          appliquerPoussee(plan, it, p, p); redessiner();
          ancreElement(p, type, id)?.focus({ preventScroll: true });
        } else if (!e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          if (type === 'dossier') dossierEnEdition(p, id, n);
          else panneauElement(p, type, id);
        }
      });
    });
    $('dock').querySelectorAll('[data-dock]').forEach((n) => {
      const id = n.dataset.dock;
      if (id === 'reglages') { n.addEventListener('click', (e) => { e.preventDefault(); fenetre.ouvrir(); }); return; }
      if (dockFixe(id)) return;
      n.append(el('button', { type: 'button', classe: 'retirer', 'aria-label': 'Retirer du dock', onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.preventDefault(); e.stopPropagation(); retirerPlacement({ type: 'app', id, dock: true }); } }, '−'));
      activerGlisser(n, { kind: 'dock', id });
      n.addEventListener('keydown', (e) => {
        if (e.target !== n || e.key !== 'Enter') return;
        e.preventDefault(); panneauApp(undefined, id);
      });
    });
    $('dock').hidden = false;
    if (vise) ancreElement(vise.p, vise.type, vise.id)?.focus({ preventScroll: true });
  }

  const { poigneeWidget, activerGlisser, commencerGlisser, surNouvellePage, deplacerVersPage, supprimerPageSiVide,
    empilerSur, retirerPlacement } = creerGlissement({
    F, cfg, msg, marquer, dockOrdinaire, dockPlein, setDock, pageEstPrivee, estElementPrive, libre, planifier,
    appliquerPoussee, placementAutomatique, dossierEnEdition, redessiner, ancreElement, etat,
  });
  // Page où ranger une app venue de la bibliothèque : la dernière page qui a de la place (privée pour une app privée) ; sinon une nouvelle page, comme sur l'iPad.
  function pageBibliotheque(type, id) {
    const prive = estElementPrive(type, id), pages = F().pages;
    for (let i = pages.length - 1; i >= 0; i--) if ((!prive || pageEstPrivee(i)) && premierLibre(i, 1, 1)) return i;
    pages.push({ id: nouvelIdentifiant('page', pages), elements: [], ...(prive ? { prive: true } : {}) });
    if (prive) privees = true;
    return pages.length - 1;
  }

  function actionContextuelle(cible, action, taille) {
    if (!enEdition && brouillonDisponible()) {
      avecBrouillon(() => { demarrerEdition(); actionContextuelle(cible, action, taille); });
      return;
    }
    if (action === 'edition') { demarrerEdition(); return; }
    if (action === 'fond') { demarrerEdition(); panneauFond(); return; }
    if (cible.biblio) {                       // app de la bibliothèque : l'ajouter à l'écran d'accueil ou au dock
      // Comme sur l'iPad : l'ajout se fait directement, sans basculer en mode modification ; on enregistre et on revient à l'accueil.
      const depuisBibliotheque = !enEdition;
      if (depuisBibliotheque) demarrerEdition();
      const fini = () => { if (depuisBibliotheque && !msg.textContent) void terminer(); };
      if (cible.id.startsWith('systeme:')) { const sid = cible.id.slice(8); if (!dejaPlace('systeme', sid) && !F().dock.includes(sid)) placer('systeme', sid, 1, 1, pageBibliotheque('systeme', sid)); fini(); return; }
      if (appPlacee(cible.id)) { fini(); return; }
      if (action === 'ajouter-dock') {
        if (estElementPrive('app', cible.id)) { msg.textContent = 'Le dock accepte uniquement les apps publiques.'; return; }
        if (dockPlein()) { msg.textContent = 'Le dock est plein (4 apps).'; return; }
        insererDansDock(cible.id); marquer(); redessiner(); fini(); return;
      }
      placer('app', cible.id, 1, 1, pageBibliotheque('app', cible.id));
      fini();
      return;
    }
    adapterModele();
    const { type, id, dock, pageId } = cible;
    const p = pageId ? F().pages.findIndex((page) => page.id === pageId) : cible.p;
    const it = F().pages[p]?.elements.find((x) => x.type === type && x.id === id);
    if (!it && !(dock && F().dock.includes(id))) return;
    const horsEdition = !enEdition;
    if (horsEdition) demarrerEdition();
    if (action === 'variante' && type === 'widget' && it) {
      const erreur = changerVariante(p, it, id, taille);
      if (erreur) msg.textContent = erreur; else redessiner();
      if (horsEdition) void terminer();                         // hors modification : on enregistre et on revient à l'accueil
    } else if (action === 'modifier') panneauElement(p, type, id);
    else if (action === 'modifier-widget-actif' && it && modele.piles[id]?.widgets.includes(cible.widgetActif)) {
      panneauElement(p, 'widget', cible.widgetActif, it);
    }
    else if (action === 'renommer' && type === 'dossier') dossierEnEdition(p, id, ancreElement(p, type, id), true);
    else if (action === 'retirer') retirerPlacement({ ...cible, p });
    else if (action === 'empiler' && it?.type === 'widget') panneauEmpiler(p, it);
    else if (action === 'empiler-dans-pile' && it?.type === 'pile') panneauAjouterALaPile(p, it);
    else if (action === 'depiler' && it?.type === 'pile') { if (depiler(p, id)) redessiner(); }
    else if (action === 'taille' && it) {
      const [w, h] = taille;
      if (!taillesDe(type, id, it).some(([x, y]) => x === w && y === h)) return;
      if (it.w === w && it.h === h) return;
      const pos = placeRedim(p, it, w, h);
      if (!pos) { msg.textContent = 'Pas assez de place sur cette page pour cette taille.'; return; }
      Object.assign(it, { w, h }, pos); marquer(); redessiner();
    }
  }

  // ---------- Panneaux ----------
  const champ = (libelle, entree) => el('label', { classe: 'champ' }, el('span', { texte: libelle }), entree);
  const optionsChoix = (valeurs, courante, fmt = (v) => v) => ({ valeurs, courante, fmt });
  function champChoix(titre, controle, options, changer) {
    const menu = menuChoix(titre, controle.valeurs.map((id) => ({
      id, nom: controle.fmt(id), ...options?.description?.(id),
    })), controle.courante, changer, options);
    Object.defineProperty(controle, 'value', { get: () => menu.value });
    return rangee({ titre, controle: menu.bouton, classe: 'panneau-choix' });
  }
  function ancreElement(p, type, id) {
    return $('pages').querySelector(`.page[data-p="${p}"] .element[data-type="${CSS.escape(type)}"][data-id="${CSS.escape(id)}"]`)
      || (type === 'app' ? $('dock').querySelector(`[data-dock="${CSS.escape(id)}"]`) : null);
  }
  // La galerie « Ajouter » s'ouvre en grande feuille centrée (comme sur iPadOS) ; les autres panneaux restent un volet latéral.
  let feuilleGrande = false;
  let nettoyerApercuGalerie = () => {};
  function ouvrirPour(titre, ancre, ...contenu) {
    nettoyerApercuGalerie();
    panneau.toggleAttribute('data-grande', feuilleGrande);
    feuilleGrande = false;
    const focus = panneau.contains(document.activeElement);
    const cote = bordFeuille(ancre?.getBoundingClientRect(), innerWidth, 340);
    if (!panneau.open || ancre) panneau.dataset.bord = cote;
    panneau.replaceChildren(feuille.poignee(), el('div', { classe: 'panneau-tete' },
      el('h2', { id: 'panneau-titre', texte: titre }),
      el('button', { type: 'button', classe: 'fermer', autofocus: true, 'aria-label': 'Fermer', onclick: () => feuille.fermer(), texte: '×' })),
    ...contenu.filter(Boolean));
    panneau.scrollTop = 0;
    feuille.ouvrir();
    if (focus) panneau.querySelector('.fermer').focus({ preventScroll: true });
  }
  const ouvrir = (titre, ...contenu) => ouvrirPour(titre, null, ...contenu);
  const fermerPanneau = () => feuille.fermer();
  const section = (titre, ...c) => groupe(titre, c, null, { panneau: true });
  const bascule = (titre, controle) => rangee({ titre, controle });
  const retourPanneau = () => el('p', { classe: 'panneau-message', role: 'alert' });
  const bouton = (texte, f, classe = '') => el('button', { type: 'button', classe, onclick: f, texte });

  const { formApp, panneauApp, panneauEmpiler, panneauAjouterALaPile, depiler, changerVariante, panneauElement } = creerPanneauxWidgets({
    F, panneau, feuille, msg, marquer, dockPlein, insererDansDock, setDock, widgetExigePrive, estElementPrive,
    taillesDe, premierLibre, placeDansCategorie, placeRedim, planifier, appliquerPoussee, placementAutomatique,
    redessiner, deplacerVersPage, supprimerPageSiVide, empilerSur, retirerPlacement, champ, optionsChoix,
    champChoix, ancreElement, ouvrirPour, fermerPanneau, section, bascule, retourPanneau, bouton, etat,
  });
  const { panneauAjouter } = creerGalerie({
    F, cfg, panneau, feuille, pageEstPrivee, widgetExigePrive, dejaPlace, placer, commencerGlisser, ouvrir, bouton, etat,
  });

  const { panneauFond } = creerEditeurFond({
    F, dialogueFond, redessiner, etat,
  });

  const { miniature, panneauPages, contenuPages } = creerEditeurPages({
    F, brouillonDisponible, dialoguePages, msg, marquer, estElementPrive, redessiner, avecBrouillon,
    demarrerEdition, etat,
  });

  // ---------- Barre d'outils ----------
  function enregistrerVisibilite() {
    if (!visibiliteModifiee) return;
    const ids = new Set(F().pages.filter((p) => !p.prive).map((p) => p.id));
    memoriserPagesMasquees([...masquees].filter((id) => ids.has(id)));
    visibiliteModifiee = false;
    boutonAnnuler.hidden = !modifie;
  }

  function refuserEnregistrement(message) {
    if (pousseeModifiee) {
      modele = clone(enregistree); modele.piles ??= {};
      projectionPortrait = null; pousseeModifiee = false; modifie = false;
      boutonAnnuler.hidden = !visibiliteModifiee;
      redessiner();
      message += ' La disposition enregistrée a été rétablie.';
    }
    return { ok: false, message };
  }

  async function sauver() {
    if (!modifie) { enregistrerVisibilite(); return { ok: true }; }
    const corps = restituerEditionPortrait(modele, projectionPortrait);
    if (corps.pages.some((page) => page.elements.some((it) => it.lig + it.h > GRILLE.lignes))) {
      return refuserEnregistrement('Cette page dépasse 16 rangées en portrait.');
    }
    const rep = await api('disposition', { method: 'PUT', corps });
    if (quitte) return { ok: false, message: 'Édition fermée.' };
    if (rep.ok) { pousseeModifiee = false; modele = clone(rep.donnees); projectionPortrait = null; enregistree = clone(rep.donnees); modifie = false; enregistrerVisibilite(); boutonAnnuler.hidden = true; msg.textContent = `Enregistré (révision ${modele.rev}).`; redessiner(); reinitialiserHistorique(); return { ok: true }; }
    if (pousseeModifiee && rep.statut === 409) {
      const recente = await api('disposition');
      if (recente.ok) {
        enregistree = clone(recente.donnees);
        return refuserEnregistrement('La disposition a changé entre-temps.');
      }
    }
    return refuserEnregistrement((rep.donnees?.erreur || 'Refusé.') + (rep.donnees?.details?.length > 1 ? ` (+${rep.donnees.details.length - 1} autre(s))` : ''));
  }
  async function annuler() {
    if (changements() && !confirm('Abandonner les modifications non enregistrées ?')) return;
    const rep = await api('disposition'); if (rep.ok) { pousseeModifiee = false; modele = clone(rep.donnees); projectionPortrait = null; enregistree = clone(rep.donnees); modifie = false; visibiliteModifiee = false; masquees = lirePagesMasquees(); boutonAnnuler.hidden = true; msg.textContent = 'Modifications abandonnées.'; fermerPanneau(); redessiner(); reinitialiserHistorique(); }
  }
  // Commandes flottantes de la modification.
  const TRACES = {
    plus: ['M12 5l0 14', 'M5 12l14 0'],
    pages: ['M12 4l-8 4l8 4l8 -4l-8 -4', 'M4 12l8 4l8 -4', 'M4 16l8 4l8 -4'],
    personnaliser: ['M4 6h4m4 0h8M4 12h10m4 0h2M4 18h3m4 0h9', 'M8 4v4m6 2v4m-7 2v4'],
    pinceau: ['M3 21v-4a4 4 0 1 1 4 4h-4', 'M21 3a16 16 0 0 0 -12.8 10.2', 'M21 3a16 16 0 0 1 -10.2 12.8', 'M10.6 9a9 9 0 0 1 4.4 4.4'],
    coche: ['M5 12l5 5l10 -10'],
    fond: ['M4 5h16v14H4z', 'm4 16 5-5 4 4 3-3 4 4', 'M15 9h.01'],
    couleur: ['M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3 1.6 1.6 0 0 1 1.2-2.7H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9Z', 'M7 12h.01M9 7h.01M14 7h.01M17 10h.01'],
    degrade: ['M5 18 18 5M9 20 20 9M4 13l9-9M14 20l6-6'],
    flou: ['M12 3c2 3 7 7 7 11a7 7 0 1 1-14 0c0-4 5-8 7-11Z', 'M8.5 15a3.5 3.5 0 0 0 3.5 3'],
    cadenas: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
    gauche: ['m14 6-6 6 6 6'],
    droite: ['m10 6 6 6-6 6'],
  };
  const icone = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, TRACES[nom].map((d) => svg('path', { d })));
  const pastilleBouton = (titre, nom, onclick, classe = '') => el('button', { type: 'button', classe: 'pb ' + classe, title: titre, 'aria-label': titre, onclick }, icone(nom));
  // « Terminer » enregistre automatiquement (comme iPadOS : les changements s'appliquent tout de suite) puis quitte l'édition.
  const perdre = () => !changements() || confirm('Les modifications non enregistrées seront perdues.');
  // Comme sur iPad : deux boutons ronds à côté du pinceau, ↶ annule un pas, ↷ le rétablit. Ils apparaissent après une modification.
  // « Tout annuler » (retour à la dernière version enregistrée) reste disponible : appui long sur ↶ ou Maj + clic.
  const tracerFleche = (sens) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: sens < 0 ? 'M9 14 4 9l5-5' : 'M15 14l5-5-5-5' }), svg('path', { d: sens < 0 ? 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11' : 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13' }));
  let appuiLong = null, appuiLongFait = false;
  const boutonPas = el('button', { type: 'button', classe: 'pb pb-verre', 'aria-label': 'Annuler la dernière modification', title: 'Annuler (appui long : tout annuler)',
    onpointerdown: () => { appuiLongFait = false; clearTimeout(appuiLong); appuiLong = setTimeout(() => { appuiLongFait = true; void annuler(); }, 650); },
    onpointerup: () => clearTimeout(appuiLong), onpointerleave: () => clearTimeout(appuiLong), onpointercancel: () => clearTimeout(appuiLong),
    onclick: (e) => {
      if (appuiLongFait) { appuiLongFait = false; return; }
      if (e.shiftKey || !pasHistorique(-1)) void annuler();
    } }, tracerFleche(-1));
  const boutonRetablir = el('button', { type: 'button', classe: 'pb pb-verre', 'aria-label': 'Rétablir la modification annulée', title: 'Rétablir',
    onclick: () => pasHistorique(1) }, tracerFleche(1));
  const boutonAnnuler = el('div', { classe: 'pastille-historique', role: 'group', 'aria-label': 'Historique des modifications', hidden: true }, boutonPas, boutonRetablir);
  let terminaisonEnCours = false;                              // un double clic ne doit pas envoyer deux enregistrements
  async function terminer() {
    if (quitte || terminaisonEnCours || deconnexionEnCours) return;
    terminaisonEnCours = true;
    annulerGlisser?.();
    try {
      if (changements()) { const r = await sauver(); if (!r.ok) { msg.textContent = r.message; return; } }
      quitter(); surFin(enregistree, privees);
    } finally { terminaisonEnCours = false; }
  }
  // « Annuler » (et Échap) quitte sans enregistrer : l’accueil reprend la dernière version enregistrée, après confirmation
  // s’il y a des changements. Un brouillon éventuel du serveur n’est pas touché.
  function abandonner() {
    if (quitte || terminaisonEnCours || deconnexionEnCours || !perdre()) return;
    quitter(); surFin(enregistree, privees);
  }
  let deconnexionEnCours = false;
  async function verrouillerSession() {
    if (quitte || deconnexionEnCours || terminaisonEnCours || !perdre()) return;
    deconnexionEnCours = true;
    try {
      const r = await api('deconnexion', { method: 'POST', corps: {} });
      if (quitte) return;
      if (!r.ok && r.statut !== 401) return 'Déconnexion impossible. Réessayez.';
      const retourReglages = fenetre.estOuverte();
      quitter();
      verrouiller(retourReglages);
    } finally { deconnexionEnCours = false; }
  }

  const ajouterWidget = () => panneauAjouter();
  // La pastille « pinceau » regroupe les actions de modification de l’accueil.
  const menuPersonnaliser = el('div', { id: 'menu-personnaliser', classe: 'menu-personnaliser', popover: 'auto', role: 'group', 'aria-label': 'Modifier l’écran d’accueil' });
  const personnaliser = el('button', { type: 'button', classe: 'pb pb-verre menu-pinceau', popovertarget: menuPersonnaliser.id,
    title: 'Modifier l’écran d’accueil', 'aria-label': 'Modifier l’écran d’accueil', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icone('pinceau'));
  const commande = (nom, dessin, action) => el('button', { type: 'button', onclick: () => {
    menuPersonnaliser.hidePopover();
    personnaliser.focus({ preventScroll: true });
    action();
  } }, icone(dessin), el('span', { texte: nom }));
  // « Personnaliser » : feuille basse flottante avec aperçu direct (comme iPadOS), au lieu d'ouvrir Réglages > Apparence.
  // Les changements passent par marquer() : ils sont annulables pas à pas et enregistrés par ✓ comme le reste.
  const personnalisation = creerPersonnaliser({
    reglages: () => modele.reglages,
    modifier: () => { marquer(); redessinerDiffere(); },
    surFermeture: () => personnaliser.focus({ preventScroll: true }),
  });
  const ouvrirPersonnaliser = () => personnalisation.ouvrir();
  menuPersonnaliser.append(
    commande('Ajouter un widget', 'plus', ajouterWidget),
    commande('Personnaliser', 'personnaliser', ouvrirPersonnaliser),
    commande('Modifier le fond d’écran', 'fond', panneauFond),
    commande('Modifier les pages', 'pages', panneauPages));
  menuPersonnaliser.addEventListener('toggle', (e) => {
    personnaliser.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'open') menuPersonnaliser.querySelector('button').focus();
  });
  barre.replaceChildren(
    el('div', { classe: 'pastille-barre gauche' }, personnaliser, boutonAnnuler),
    menuPersonnaliser, msg,
    el('div', { classe: 'pastille-barre droite' },
      el('button', { type: 'button', classe: 'pb pb-verre texte', texte: 'Annuler', title: 'Quitter sans enregistrer', onclick: abandonner }),
      pastilleBouton('Terminer', 'coche', terminer, 'pb-verre ok')));

  const bloquerLiens = (e) => {
    if (document.body.classList.contains('edition') && e.target.closest('a')) e.preventDefault();
  };
  const avantFermeture = (e) => { if (changements()) { e.preventDefault(); e.returnValue = ''; } };
  const surRedim = () => {
    const focus = document.activeElement;
    const carte = focus?.closest('[data-carte-page]');
    redessiner();
    if (rafraichirPages && dialoguePages.open) {
      const rang = carte ? [...carte.querySelectorAll('[tabindex], button')].indexOf(focus) : -1;
      rafraichirPages();
      if (rang >= 0) {
        dialoguePages.querySelector(`[data-carte-page="${CSS.escape(carte.dataset.cartePage)}"]`)
          ?.querySelectorAll('[tabindex], button')[rang]?.focus();
      }
    }
  };

  // Les curseurs redessinent après une courte pause, pas à chaque cran.
  const redessinerDiffere = (() => { let t; return () => { clearTimeout(t); t = setTimeout(redessiner, 120); }; })();

  // ---------- Fenêtre Réglages (façon iPadOS) ----------
  const fenetre = creerFenetre({
    reinitialiser() {
      const suivant = reinitialiserAccueil(restituerEditionPortrait(modele, projectionPortrait));
      if (!suivant) return 'La réorganisation ne tient pas dans les pages disponibles.';
      modele = suivant; projectionPortrait = null; marquer(); redessiner();
      return null;
    },
    modele: () => modele, ressources: () => ressources,
    // Le catalogue a changé la disponibilité d'un module : l'accueil et la recherche suivent sans recharger la page.
    modulesActifs: (liste) => {
      modele.modulesActifs = liste;
      definirModules(liste);
      setDock(dockAffiche(F().dock, { appStoreVisible: liste.includes('appstore') }));
      redessiner();
      dispatchEvent(new CustomEvent('modules-actifs', { detail: liste }));
    },
    pageActuelle: () => Math.min(pageReelle(), F().pages.length - 1),
    enregistrerWidgetConteneurs,
    retirerPlacementApp: (id, dock) => retirerPlacement({
      id, dock, type: 'app', p: Math.min(pageReelle(), F().pages.length - 1),
    }),
    placerApp: (id) => {
      const p = Math.min(pageReelle(), F().pages.length - 1);
      const pos = premierLibre(p, 1, 1);
      if (!pos) return 'Pas de place sur cette page.';
      retirerAppDeLaDisposition(modele, id);
      F().pages[p].elements.push({ type: 'app', id, ...pos, w: 1, h: 1 });
      marquer(); redessiner();
    },
    retirerApp: (id) => { retirerAppDeLaDisposition(modele, id); marquer(); redessiner(); },
    placerAppDock: (id) => {
      if (F().dock.includes(id)) return;
      if (dockPlein()) return 'Le dock est plein.';
      retirerAppDeLaDisposition(modele, id); insererDansDock(id);
      marquer(); redessiner();
    },
    privees: () => privees, setPrivees: (v) => { privees = v; surChoixPrivees(v); msg.textContent = v ? 'Pages privées affichées.' : 'Pages privées masquées.'; redessiner(); },
    ajouterConteneurSuggere: ({ id, nom }) => ajouterConteneur(id, '', nom),
    marquer, redessiner, redessinerDiffere, contenuPages, ajouterConteneur, ajouterAppareilDetecte, ajouterConteneurDetecte: (nom) => ajouterConteneur(nom, serviceDuConteneur(nom)), retirerConteneur, reglerConteneur, widgetDuConteneur, pageDuConteneur, conteneursInfos: () => conteneursInfos, conteneursConnus: () => conteneursConnus, services: SERVICES, formApp: (id, apres) => formApp(id, apres), modifie: changements, enregistrer: sauver,
    modifierAccueil: () => avecBrouillon(() => {
      fenetre.fermer(false, { silencieux: true });
      demarrerEdition();
    }),
    nomAdministrateur, verrouiller: verrouillerSession, ouvrirCentreNotifications,
    apresFermeture: () => {
      if (quitte || enEdition) return;
      if (brouillonRepris) conserverBrouillon();
      quitter();
      surFin(enregistree, privees);
    },
  });

  function capturerBrouillon() {
    return {
      base: clone(enregistree),
      modele: clone(restituerEditionPortrait(modele, projectionPortrait)),
      modifie,
      masquees: visibiliteModifiee ? new Set(masquees) : null,
    };
  }

  function fusionnerAvecBrouillon(courant, priorite) {
    if (brouillon.masquees && courant.masquees && !priorite) return null;
    const repris = fusionnerBrouillon(brouillon.base, enregistree, brouillon.modele, priorite);
    if (!repris) return null;
    const fusion = courant.modifie ? fusionnerBrouillon(enregistree, courant.modele, repris, priorite) : repris;
    const visibilite = priorite === 'courant' ? courant.masquees ?? brouillon.masquees : brouillon.masquees ?? courant.masquees;
    return fusion && { base: courant.base, modele: fusion, modifie: JSON.stringify(fusion) !== JSON.stringify(enregistree), masquees: visibilite };
  }

  function reprendreBrouillon(priorite) {
    if (!brouillonDisponible()) return true;
    const fusion = fusionnerAvecBrouillon(capturerBrouillon(), priorite);
    if (!fusion) return false;
    modele = fusion.modele;
    projectionPortrait = null;
    modifie = fusion.modifie;
    visibiliteModifiee = Boolean(fusion.masquees);
    if (fusion.masquees) masquees = new Set(fusion.masquees);
    reinitialiserHistorique();
    brouillonRepris = true;
    surRepriseBrouillon();
    msg.textContent = 'Modifications reprises.';
    return true;
  }

  function avecBrouillon(continuer) {
    if (reprendreBrouillon()) { continuer(); return; }
    if (dialogueBrouillon) return;
    let choix = false;
    const choisir = (priorite) => {
      if (!reprendreBrouillon(priorite)) return;
      choix = true;
      dialogue.close();
      continuer();
    };
    const dialogue = el('dialog', { classe: 'dialogue-pages', 'aria-labelledby': 'titre-conflit-brouillon' },
      el('header', { classe: 'dialogue-pages-tete' }, el('h2', { id: 'titre-conflit-brouillon', texte: 'Reprendre le brouillon' })),
      el('div', { classe: 'dialogue-pages-corps' },
        el('p', { texte: 'Certains éléments ont aussi changé ailleurs. Les autres modifications du brouillon seront conservées.' }),
        el('button', { type: 'button', classe: 'valider', texte: 'Garder les valeurs actuelles', onclick: () => choisir('courant') }),
        el('button', { type: 'button', classe: 'valider', texte: 'Garder les valeurs du brouillon', onclick: () => choisir('brouillon') }),
        el('button', { type: 'button', texte: 'Annuler', autofocus: true, onclick: () => dialogue.close() })));
    dialogueBrouillon = dialogue;
    dialogue.addEventListener('close', () => {
      dialogue.remove();
      dialogueBrouillon = null;
      if (!choix && !quitte && !enEdition && !fenetre.estOuverte()) {
        quitter();
        surFin(enregistree, privees);
      }
    }, { once: true });
    document.body.append(dialogue);
    dialogue.showModal();
  }

  function demarrerEdition(pageId) {
    if (enEdition) return;
    enEdition = true; document.body.classList.add('edition'); document.body.append(barre, panneau, dialoguePages);
    addEventListener('click', bloquerLiens, true); addEventListener('resize', surRedim);
    const reprise = prendreMaintienAccueil();
    redessiner(reprise?.pageId ?? pageId);
    if (reprise) {
      const p = F().pages.findIndex((page) => page.id === reprise.pageId);
      const noeud = p >= 0 ? ancreElement(p, reprise.type, reprise.id)
        : [...$('dock').querySelectorAll('[data-dock]')].find((n) => n.dataset.dock === reprise.id);
      if (noeud) commencerGlisser(noeud, { kind: p >= 0 ? 'page' : 'dock', p: p >= 0 ? p : undefined,
        type: reprise.type, id: reprise.id }, reprise.debut, reprise);
    }
  }
  const recherche = installerRecherche({ lire: () => ({ disposition: modele, session: true, privees }),
    autorisee: () => enEdition && !fenetre.estOuverte() && !document.querySelector('dialog[open]') });
  const expirerRecherche = () => {
    const retourReglages = fenetre.estOuverte();
    $('dossier').querySelector('dialog[open]')?.close();
    quitter();
    verrouiller(retourReglages, true);
  };
  const sortirAuClavier = (e) => {
    if (e.key === 'Escape' && annulerGlisser) { e.preventDefault(); annulerGlisser(); return; }
    if (e.key !== 'Escape' || e.defaultPrevented || !enEdition || document.querySelector('dialog[open], .menu-personnaliser:popover-open, .menu-contextuel:not([hidden])') || document.body.classList.contains('perso')) return;
    e.preventDefault();
    abandonner();
  };
  addEventListener('keydown', sortirAuClavier);
  function conserverBrouillon() {
    annulerGlisser?.();
    if (!changements()) return;
    const courant = capturerBrouillon();
    const fusion = brouillonDisponible() ? fusionnerAvecBrouillon(courant) : null;
    surVerrou(fusion ?? courant, { fusionne: Boolean(fusion), repris: brouillonRepris });
  }

  const quitterPourVerrou = () => {
    conserverBrouillon();
    quitter();
    surFin(enregistree, privees);
  };
  addEventListener('fermer-editeur-verrou', quitterPourVerrou);
  addEventListener('session-expiree', expirerRecherche);
  function quitter() {
    annulerGlisser?.();
    quitte = true;
    dialogueBrouillon?.remove();
    dialogueBrouillon = null;
    recherche.supprimer(); surMenu(null);
    removeEventListener('session-expiree', expirerRecherche);
    removeEventListener('fermer-editeur-verrou', quitterPourVerrou);
    removeEventListener('nouvelle-page', surNouvellePage);
    removeEventListener('keydown', sortirAuClavier);
    fenetre.detruire();
    enEdition = false;
    document.body.classList.remove('edition');
    $('dossier').querySelector('dialog[open]')?.close();
    feuille.fermer(true); personnalisation.fermer();
    if (dialoguePages.open) dialoguePages.close();
    if (dialogueFond.open) dialogueFond.close();
    barre.remove(); panneau.remove(); dialoguePages.remove();
    removeEventListener('click', bloquerLiens, true); removeEventListener('beforeunload', avantFermeture); removeEventListener('resize', surRedim);
  }

  // Récupérer un format proposé pour les placements hérités qui ne correspondent plus au service.
  function normaliserConteneurs() {
    let change = false;
    F().pages.forEach((pg, q) => {
      for (const e of pg.elements) {
        const w = e.type === 'widget' ? modele.widgets[e.id] : null;
        if (!w || w.type !== 'prive-conteneur') continue;
        const [rw, rh] = taillePourConteneur(w.config.service, e, w.config.conteneur);
        if (e.w === rw && e.h === rh) continue;
        const pos = libre(q, e.col, e.lig, rw, rh, e) ? { col: e.col, lig: e.lig } : (() => { const tmp = pg.elements; pg.elements = tmp.filter((x) => x !== e); const r = premierLibre(q, rw, rh); pg.elements = tmp; return r; })();
        if (pos) { Object.assign(e, { w: rw, h: rh, ...pos }); change = true; }
      }
    });
    if (change) { marquer(); redessiner(); }
  }

  // Un widget dont le conteneur n'existe plus sur le serveur est supprimé (liste réelle non vide seulement ; jamais en démonstration).
  function purgerIntrouvables(d) {
    if (!d || d.demo || !Array.isArray(d.elements) || d.elements.length === 0) return;
    const connus = new Set(d.elements.map((e) => e.nom));
    for (const [, w] of Object.entries(modele.widgets)) {
      if (w.type !== 'prive-conteneur' || w.config.service === 'synology' || !w.config.conteneur || connus.has(w.config.conteneur)) continue;
      retirerConteneur(w.config.conteneur);
    }
  }

  // ---------- Démarrage : on ouvre la fenêtre Réglages, comme sur iOS ----------
  (async () => {
    const r = await api('ressources');
    if (quitte) return;
    if (r.statut === 401) { expirerRecherche(); return; }
    if (r.ok) ressources = r.donnees;
    api('prive/conteneurs').then((c) => {
      if (quitte) return;
      if (c.ok && !c.donnees?.demo) {
        const elements = c.donnees.elements.filter((e) => typeof e.nom === 'string');
        conteneursConnus = elements.map((e) => e.nom);
        conteneursInfos = elements.map((e) => ({ nom: e.nom, etat: String(e.etat || '') }));
      }
      if (!brouillon) {
        purgerIntrouvables(c.donnees);
        if (modifie) sauver();
      }
    });
    for (const css of ['/admin/app/fenetre-reglages.css', '/admin/app/reglages-conteneurs-apps.css', '/admin/app/reglages-ipados.css']) if (!document.querySelector(`link[href="${css}"]`)) document.head.append(el('link', { rel: 'stylesheet', href: css }));
    addEventListener('beforeunload', avantFermeture);
    adapterModele();
    if (!brouillon) {
      normaliserConteneurs();
      // Les tailles héritées sont corrigées à l’ouverture. Un brouillon attend une action explicite.
      if (modifie) await sauver();
    }
    if (quitte) return;
    surMenu(actionContextuelle);
    if (actionInitiale) actionContextuelle(...actionInitiale);
    else if (demarrerEnEdition) {
      avecBrouillon(() => demarrerEdition());
    }   // cadenas : on passe directement en modification
    else fenetre.ouvrir(pageReglages?.section, pageReglages?.sous);   // recherche rapide : ouverture directe d'une page de Réglages
  })();
}
