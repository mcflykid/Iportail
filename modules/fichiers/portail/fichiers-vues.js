import { el, fermerAuClicExterieur } from '/app/socle.js';
import { COULEURS, dessin, dessinDossier, ICO } from './fichiers-icones.js';
import { pastillesFiltre } from './fichiers-annexes.js';
import { octets, EXT_IMAGE, modifiable, joindre, parentDe, trierFichiers, typeFichier } from './fichiers-modele.js';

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

export function creerVuesFichiers(etat, {
  dateFr, url, bouton, boutonIcone, pilule, controle, enFenetre, compact, nomVue, dire, nombre, lire, cleElement,
  fenetre, feuilles, fil, recherche, commandes, entete, liste, avertissement, compteur, filtres, zone, choixFichiers, lateral, detail,
  RECENTS, PARTAGE, SUPPRESSIONS, historique, repliees, colonnesMasquees, comptes, deplies, VUES, TRIS, selection,
  basculeLateral, fermerLateral, basculeProfonde, basculerRecherche, changerTri, changerVue, selectionnees, basculerSelection,
  cocher, actionGroupee, retenirRecent, aller, choisirEtiquette, styleDossier, basculerFavori, renommer, partager, nomEdite,
  nouveauDossier, nouveauFichier, dessinerPartages, modifierTexte, telecharger, apercu, boite, rechercheActive, profonde, lancerRecherche,
}) {
  let menuOuvert = null;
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
      Object.entries(VUES).filter(([cle]) => cle !== 'colonnes' || typeof etat.destination === 'string')
        .map(([cle, nom]) => [nom, () => changerVue(cle), ICO[cle], '', etat.vue === cle ? '✓' : '']),
      ['nom', 'type', 'date', 'taille'].map((cle) => [TRIS[cle], () => changerTri(cle), etat.tri === cle ? ICO.coche : null, '',
        etat.tri === cle ? cle === 'nom' ? (etat.sens > 0 ? 'De A à Z' : 'De Z à A') : (etat.sens > 0 ? 'Croissant' : 'Décroissant') : '']),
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
    retour.disabled = etat.selMode || historique.cible(-1) === undefined;
    avance.disabled = etat.selMode || historique.cible(1) === undefined;
    const navigation = pilule(retour, avance);
    if (etat.rechercheOuverte) {
      commandes.replaceChildren(navigation, el('div', { classe: 'fi-pilule fi-champ-recherche' }, dessin(ICO.recherche), recherche),
        pilule(basculeProfonde(), bouton('Annuler', () => basculerRecherche(false))));
      return;
    }
    if (etat.selMode) {
      const cibles = selectionnees();
      const n = cibles.length;
      const sup = etat.destination === SUPPRESSIONS;
      const libelleTout = n ? 'Tout désélectionner' : 'Tout sélectionner';
      const tout = bouton(enFenetre() ? libelleTout : (n ? 'Tout désélect.' : 'Tout sélect.'), () => {
        if (n) selection.clear(); else for (const e of filtrees()) selection.add(cleElement(e));
        dessiner();
        commandes.querySelector('.fi-tout')?.focus();
      }, 'fi-tout');
      tout.setAttribute('aria-label', libelleTout);
      const action = (nom, f, icone, desactive = !n, classe) => {
        const b = boutonIcone(nom, f, icone, classe);
        b.disabled = desactive || etat.modification;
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
    if (etat.destination === PARTAGE) {
      barrePrincipale(navigation, null);
      return;
    }
    const actions = boutonIcone('Autres actions', ({ currentTarget: ancre }) => ouvrirMenu(ancre, 'Autres actions', [[
      ['Sélectionner', () => basculerSelection(true), ICO.coche, '', '', !filtrees().length],
      ['Présentation', () => menuVue(ancre), ICO[etat.vue], '', VUES[etat.vue]],
    ], [
      ...(typeof etat.destination === 'string' ? [['Nouveau dossier', nouveauDossier, ICO.dossierPlus],
        ['Nouveau fichier', nouveauFichier, ICO.fichierPlus], ['Envoyer des fichiers', () => choixFichiers.click(), ICO.envoi]] : []),
      ['Liens de partage', () => aller(PARTAGE), ICO.lien],
      ['Suppressions récentes', () => aller(SUPPRESSIONS), ICO.corbeille],
    ]]), ICO.plus3, 'fi-autres-actions');
    barrePrincipale(navigation, pilule(actions));
  }
  function barrePrincipale(navigation, actions) {
    const segments = pilule(basculeLateral, controle('Récents', () => aller(RECENTS), null, etat.destination === RECENTS),
      controle('Partagé', () => aller(PARTAGE), null, etat.destination === PARTAGE),
      controle('Explorer', () => aller(etat.chemin), null, typeof etat.destination === 'string'));
    commandes.replaceChildren(el('div', { classe: 'fi-navigation' }, navigation, fil), segments,
      el('div', { classe: 'fi-actions-principales' }, actions,
        pilule(boutonIcone('Rechercher', () => basculerRecherche(true), ICO.recherche, 'fi-loupe'))));
  }
  function dessinerFil() {
    if (typeof etat.destination === 'symbol') {
      fil.replaceChildren(el('h1', { texte: nomVue(), tabindex: -1 }));
      return;
    }
    const morceaux = etat.chemin ? etat.chemin.split('/') : [];
    const segment = (nom, rel) => rel === etat.chemin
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
  const iconeNue = (e) => e.type === 'dossier' ? dessinDossier(etat.reglagesFi.styles[e.rel]) : dessin(EXT_IMAGE.test(e.nom) ? ICO.image : ICO.fichier);
  // Un point de couleur (décoratif) sur l'icône d'un élément étiqueté ; le nom de l'étiquette est dans le nom accessible du bouton.
  const iconeElement = (e) => {
    const couleur = etiquetteDe(e);
    if (!couleur) return iconeNue(e);
    return el('span', { classe: 'fi-avec-etiquette' }, iconeNue(e), el('span', { classe: 'fi-pastille ' + COULEURS.find(([c]) => c === couleur)[2], 'aria-hidden': 'true' }));
  };
  const detailElement = (e) => e.entree ? e.origine || 'Partage'
    : e.profond || etat.destination === RECENTS ? parentDe(e.rel) || 'Partage'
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
      if (ev.target.closest('input, form') || etat.selMode) return;
      ev.preventDefault();
      annuler();
      if (!menuOuvert?.open) menuElement(principal, e);
    });
    principal.addEventListener('pointerdown', (ev) => {
      annuler(); long = false;
      if (ev.pointerType === 'mouse' || !ev.isPrimary || etat.selMode) return;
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
      if (etat.selMode || !(ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) return;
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
      'aria-pressed': etat.selMode ? String(selection.has(cleElement(e))) : null, onclick },
    etat.selMode ? el('span', { classe: 'fi-coche', 'aria-hidden': 'true' }) : null, contenu);
  }

  async function basculerDossier(e) {
    if (deplies.delete(e.rel)) { dessiner(); retrouverDepli(e.rel); return; }
    const vueCourante = etat.destination;
    const r = await lire(e.rel);
    if (!r.ok) { dire(r.donnees?.erreur ?? 'Dossier indisponible.', true); return; }
    if (vueCourante !== etat.destination || etat.selMode) return;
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
    const principal = boutonElement('fi-nom', e, () => etat.selMode ? cocher(rang, cle) : ouvrirElement(e), iconeElement(e),
      el('span', { classe: 'fi-libelles' }, el('span', { classe: 'fi-texte', texte: e.nom, title: e.nom }), detail ? el('small', { classe: 'fi-detail', texte: detail }) : null));
    const deplier = !etat.selMode && typeof etat.destination === 'string' && e.type === 'dossier'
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
    const piste = el('div', { classe: 'fi-colonnes' }, etat.colonnes.map((c) => {
      const courante = c.chemin === etat.chemin;
      return el('div', { classe: 'fi-colonne', 'aria-label': c.chemin.split('/').at(-1) || 'Partage' },
        trier(c.elements).map((brut) => {
          const e = { ...brut, rel: joindre(c.chemin, brut.nom) };
          const rang = el('div', { classe: 'fi-contenu-colonne' + (selection.has(e.rel) ? ' selectionne' : '') });
          const principal = boutonElement('fi-cel' + (e.nom === c.choisi ? ' choisi' : ''), e, () => {
            if (etat.selMode) { cocher(rang, e.rel); return; }
            if (e.type === 'dossier') return ouvrirElement(e);
            etat.fichierChoisi = e;
            dessinerColonnes();
            retrouverElement(e.rel)?.focus();
          }, iconeElement(e), el('span', { classe: 'fi-texte', texte: e.nom, title: e.nom }),
          e.type === 'dossier' ? el('span', { classe: 'fi-fleche', 'aria-hidden': 'true', texte: '›' }) : null);
          if (etat.selMode && !courante) principal.disabled = true;
          const editeur = nomEdite(e);
          rang.append(editeur ?? principal);
          if (!editeur) rang.append(ajouteActions(rang, principal, e));
          return rang;
        }));
    }), etat.fichierChoisi && !etat.selMode ? fiche(etat.fichierChoisi) : null);
    liste.replaceChildren(piste);
    if (!etat.rechercheOuverte && !etat.selMode && !etat.editionNom) piste.scrollLeft = piste.scrollWidth;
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
    const principal = boutonElement('fi-tuile-corps', e, () => etat.selMode ? cocher(t, cle) : ouvrirElement(e),
      visuel, el('span', { classe: 'fi-tuile-nom', texte: e.nom, title: e.nom }), detail ? el('small', { classe: 'fi-detail', texte: detail }) : null);
    t.append(editeur ? el('div', { classe: 'fi-tuile-corps' }, visuel, editeur) : principal);
    if (!editeur) t.append(ajouteActions(t, principal, e));
    return t;
  }

  function dessinerLateral() {
    const item = (rel, nom, icone, action = () => aller(rel)) =>
      el('button', { type: 'button', classe: 'fi-fav' + (etat.destination === rel ? ' actif' : ''), 'aria-label': nom, title: nom,
        'aria-current': etat.destination === rel ? 'page' : null, onclick: action }, icone, el('span', { classe: 'fi-texte', texte: nom, title: nom }));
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
    if (etat.reglagesFi.favoris.length) lateral.append(section('Favoris', ICO.favori,
      etat.reglagesFi.favoris.map((rel) => item(rel, rel.split('/').at(-1), dessinDossier(etat.reglagesFi.styles[rel])))));
  }
  const trier = (entrees) => trierFichiers(entrees, etat.tri, etat.sens);
  const etiquetteDe = (e) => (typeof e.rel === 'string' ? etat.reglagesFi.etiquettes[e.rel] : undefined);
  function filtrees() {
    const q = recherche.value.trim().toLocaleLowerCase('fr');
    const base = rechercheActive() ? profonde.resultats().map((e) => ({ ...e, rel: e.chemin, profond: true }))
      : q ? etat.elements.filter((e) => e.nom.toLocaleLowerCase('fr').includes(q)) : etat.elements;
    return trier(etat.filtreEtiquette ? base.filter((e) => etiquetteDe(e) === etat.filtreEtiquette) : base);
  }
  // Pastilles de filtre : seulement les étiquettes présentes dans le dossier ouvert.
  function dessinerFiltres() {
    const presentes = typeof etat.destination === 'string' ? COULEURS.filter(([c]) => etat.elements.some((e) => etiquetteDe({ rel: joindre(etat.chemin, e.nom) }) === c)) : [];
    if (etat.filtreEtiquette && !presentes.some(([c]) => c === etat.filtreEtiquette)) etat.filtreEtiquette = null;
    filtres.hidden = !presentes.length;
    filtres.replaceChildren(...pastillesFiltre(presentes, etat.filtreEtiquette, (c) => {
      etat.filtreEtiquette = etat.filtreEtiquette === c ? null : c; dessiner(false);
      (filtres.querySelector('[aria-pressed="true"]') ?? filtres.querySelector('button'))?.focus();
    }));
  }
  const retrouverElement = (cle) => [...liste.querySelectorAll('[data-fi-element]')].find((b) => b.dataset.fiElement === cle);
  function dessiner(actualiserBarre = true) {
    const cherchait = document.activeElement === recherche;
    const focus = document.activeElement?.dataset.fiElement;
    if (actualiserBarre) { dessinerFil(); dessinerLateral(); majBarre(); }
    zone.classList.toggle('en-selection', etat.selMode);
    avertissement.hidden = etat.destination !== SUPPRESSIONS;
    dessinerFiltres();
    const vues = filtrees();
    compteur.textContent = nombre(vues.length);
    if (etat.destination === PARTAGE) { dessinerPartages(); return; }
    if (etat.vue === 'colonnes' && !etat.rechercheOuverte && (vues.length || etat.colonnes.length > 1)) dessinerColonnes();
    else if (!vues.length) {
      liste.replaceChildren(el('div', { classe: 'fi-vide fi-etat-vide' },
        dessin(recherche.value.trim() ? ICO.recherche : etat.destination === SUPPRESSIONS ? ICO.corbeille : etat.destination === RECENTS ? ICO.recents : ICO.dossier),
        el('h2', { texte: recherche.value.trim() ? 'Aucun résultat' : '« ' + nomVue() + ' » est vide' })));
    } else if (etat.vue === 'icones') liste.replaceChildren(el('div', { classe: 'fi-icones' }, vues.map(tuile)));
    else {
      const colonnes = Object.entries(TRIS).filter(([cle]) => !colonnesMasquees.has(cle)).map(([cle, nom]) => el('th', { scope: 'col',
        'aria-sort': etat.tri === cle ? (etat.sens > 0 ? 'ascending' : 'descending') : null },
      bouton(nom, () => changerTri(cle, true)), etat.tri === cle ? el('span', { 'aria-hidden': 'true', texte: etat.sens > 0 ? ' ↑' : ' ↓' }) : null));
      liste.replaceChildren(el('table', { classe: 'fi-table', 'aria-label': 'Éléments de ' + nomVue() },
        el('thead', {}, el('tr', {}, colonnes, el('th', { scope: 'col' },
          boutonIcone('Options de présentation', (ev) => optionsListe(ev.currentTarget), ICO.plus3, 'fi-options-liste')))),
        el('tbody', {}, vues.flatMap((e) => lignes(e)))));
    }
    if (actualiserBarre && cherchait && etat.rechercheOuverte) recherche.focus();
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
        [etat.reglagesFi.favoris.includes(rel) ? 'Retirer des favoris' : 'Ajouter aux favoris', () => basculerFavori(rel), ICO.favori]]
        : [['Aperçu', () => apercu(e, rel), ICO.recherche], ['Télécharger', () => telecharger(rel), ICO.envoi],
          ...(modifiable(e) ? [['Modifier', () => modifierTexte(e, rel), ICO.crayon]] : [])],
      [['Supprimer', () => actionGroupee('supprimer', [e]), ICO.corbeille, 'danger']],
    ], { rapide, e, focus });
  }

  fenetre.addEventListener('keydown', (ev) => {
    if (ev.target.closest('dialog') !== fenetre || ev.target.closest('input, textarea, select') && ev.key !== 'Escape') return;
    if (ev.key === 'Escape') {
      if (!detail.hidden) fermerDetail();
      else if (etat.rechercheOuverte) basculerRecherche(false);
      else if (etat.selMode) basculerSelection(false);
      else if (!fenetre.classList.contains('sans-lateral') && compact()) fermerLateral();
      else return;
      ev.preventDefault(); ev.stopPropagation();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'a' && filtrees().length) {
      ev.preventDefault();
      if (!etat.selMode) { etat.selMode = true; etat.rechercheOuverte = false; recherche.value = ''; }
      for (const e of filtrees()) selection.add(cleElement(e));
      dessiner(); return;
    }
    const actuel = ev.target.closest('[data-fi-element]');
    if (ev.key === 'Delete' && (etat.selMode || actuel)) {
      ev.preventDefault();
      const cibles = etat.selMode ? selectionnees() : [elementParCle(actuel.dataset.fiElement)].filter(Boolean);
      void actionGroupee(etat.destination === SUPPRESSIONS ? 'purger' : 'supprimer', cibles);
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
    return etat.elements.find((e) => cleElement(e) === cle)
      ?? [...deplies.values()].flat().find((e) => e.rel === cle)
      ?? etat.colonnes.flatMap((c) => c.elements.map((e) => ({ ...e, rel: joindre(c.chemin, e.nom) }))).find((e) => e.rel === cle);
  }

  return { dessinerFil, dessinerLateral, majBarre, dessiner, retrouverElement, fermerDetail, iconeElement };
}
