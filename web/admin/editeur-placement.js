import { widgetReservePrive } from '/app/widgets-visibilite.js';
import { formatsAppareil, adresseLocale } from '/app/services-modele.js';
import { calculerPoussee, placementsValides } from './poussee.js';
import { identifiantUnique as idUnique } from './apps-modele.js';
import { el } from '/app/dom.js';
import { pageReelle } from '/app/affichage.js';
import { dockFixe, nouvelIdentifiant } from '/app/accueil-modele.js';
import { imageIconeApp } from '/app/icones-apps.js';
import { ouvrirDialogueDossier, renommerDossier } from '/app/dossiers.js';
import { horsRectangle } from './composants-ios.js';
import { GRILLE, clone, slug, taillesConteneur, taillePourConteneur, APPAREILS_RICHES, taillesPourElement,
    trouverPlaceDeSortie, sortirAppDepuisDossier } from './editeur-formats.js';

export function creerPlacement({ F, cfg, panneau, msg, marquer, redessiner, sauver, etat }) {
  // Le dock est commun aux deux formats : on écrit toujours les deux.
  const dockOrdinaire = () => F().dock.filter((id) => !dockFixe(id));
  const dockPlein = () => dockOrdinaire().length >= cfg().dockMax - 1;
  const insererDansDock = (id) => F().dock.splice(dockOrdinaire().length, 0, id);
  const setDock = (liste) => { F().dock = [...liste]; };
  const pageEstPrivee = (p) => F().pages[p]?.prive === true;
  const widgetExigePrive = (widget) => widgetReservePrive(widget);
  const appPrivee = (id) => adresseLocale(F().apps[id]?.href);
  const estElementPrive = (type, id) => (type === 'systeme' && ['maison', 'fichiers'].includes(id))
    || (type === 'app' && appPrivee(id))
    || (type === 'dossier' && F().dossiers[id]?.enfants.some(appPrivee))
    || (type === 'widget' && widgetExigePrive(F().widgets[id]))
    || (type === 'pile' && (F().piles[id]?.widgets || []).some((m) => widgetExigePrive(F().widgets[m])));
  const taillesDe = (type, id, courante) => taillesPourElement(F(), type, id, courante);

  // ---------- Géométrie ----------
  function libre(p, col, lig, w, h, ignorer) {
    if (col < 0 || lig < 0 || col + w > cfg().cols || lig + h > cfg().lignes) return false;
    return !F().pages[p].elements.some((o) => o !== ignorer && col < o.col + o.w && o.col < col + w && lig < o.lig + o.h && o.lig < lig + h);
  }
  function premierLibre(p, w, h, ignorer = null) {
    for (let l = 0; l + h <= cfg().lignes; l++) for (let c = 0; c + w <= cfg().cols; c++) if (libre(p, c, l, w, h, ignorer)) return { col: c, lig: l };
    return null;
  }
  function placeDansCategorie(p, w, h) {
    if (w > cfg().cols || h > cfg().lignes) return null;
    return trouverPlaceDeSortie(F().pages, p, w, h, premierLibre);
  }
  // Redimensionnement tolérant : l'élément reste où il est s'il y a la place ; sinon il se déplace vers la première place libre de la page.
  function placeRedim(p, it, w, h) {
    if (libre(p, it.col, it.lig, w, h, it)) return { col: it.col, lig: it.lig };
    return premierLibre(p, w, h, it);
  }
  // Un widget est « déjà placé » s'il est sur une page ou dans une pile.
  const dejaPlace = (type, id) => F().pages.some((pg) => pg.elements.some((e) => e.type === type && e.id === id)) || (type === 'widget' && Object.values(F().piles).some((pl) => pl.widgets.includes(id)));
  const appPlacee = (id) => dejaPlace('app', id) || F().dock.includes(id) || Object.values(F().dossiers).some((d) => d.enfants.includes(id));

  function planifier(it, origine, destination, col, lig) {
    const prochain = calculerPoussee(F().pages, it, {
      ...cfg(), origine, destination, col, lig,
      estPrive: (e) => estElementPrive(e.type, e.id),
    });
    if (!prochain) return null;
    // Une largeur adaptée à l’écran doit aussi rester valide dans la disposition enregistrée.
    if (etat.projectionPortrait) {
      for (const [q, places] of prochain.entries()) {
        if (places.every(({ element, col: c, lig: l }) =>
          F().pages[q].elements.includes(element) && element.col === c && element.lig === l) &&
          places.length === F().pages[q].elements.length) continue;
        const canoniques = places.map((place) => {
          const taille = etat.projectionPortrait.tailles.get(place.element);
          return taille && taille.affichee === place.element.w && taille.h === place.element.h
            ? { ...place, element: { ...place.element, w: taille.w } } : place;
        });
        if (!placementsValides(canoniques, GRILLE.cols, GRILLE.lignes)) return null;
      }
    }
    return prochain;
  }

  function appliquerPoussee(plan, it, p, q) {
    const nombrePousses = plan.reduce((total, places, i) => total + places.filter(({ element, col, lig }) =>
      element !== it && (!F().pages[i].elements.includes(element) || col !== element.col || lig !== element.lig)).length, 0);
    const changes = plan.map((places, i) => places.length !== F().pages[i].elements.length ||
      places.some(({ element, col, lig }) => !F().pages[i].elements.includes(element) || col !== element.col || lig !== element.lig));
    if (!changes.some(Boolean)) return false;
    plan.forEach((places, i) => {
      if (!changes[i]) return;
      F().pages[i].elements = places.map(({ element, col, lig }) => Object.assign(element, { col, lig }));
    });
    etat.pousseeModifiee = true;
    marquer();
    const position = plan[q].find(({ element }) => element === it);
    const caseFinale = `colonne ${position.col + 1}, ligne ${position.lig + 1}.`;
    const autres = nombrePousses > 1 ? ` ${nombrePousses} autres éléments déplacés.`
      : nombrePousses === 1 ? ' Un autre élément déplacé.' : '';
    msg.textContent = (q === p ? 'Déplacé en ' : `Placé sur la page ${q + 1}, `) + caseFinale + autres;
    return true;
  }

  function placementAutomatique(it, p, q) {
    const pos = premierLibre(q, it.w, it.h, p === q ? it : null);
    const direct = pos && planifier(it, p, q, pos.col, pos.lig);
    if (direct) return direct;
    if (estElementPrive(it.type, it.id) && !pageEstPrivee(q)) return null;
    const { cols, lignes } = cfg();
    for (let lig = 0; lig + it.h <= lignes; lig++) {
      for (let col = 0; col + it.w <= cols; col++) {
        const plan = planifier(it, p, q, col, lig);
        if (plan) return plan;
      }
    }
    return null;
  }

  function placer(type, id, w = 1, h = 1, p = Math.min(pageReelle(), F().pages.length - 1), pos) {
    if (type === 'app' ? appPlacee(id) : dejaPlace(type, id) || type === 'systeme' && F().dock.includes(id)) return false;
    if (estElementPrive(type, id) && !pageEstPrivee(p)) { msg.textContent = 'Cet élément exige une page privée.'; return false; }
    const it = { type, id, w, h };
    const plan = pos ? planifier(it, null, p, pos.col, pos.lig) : placementAutomatique(it, null, p);
    if (!plan) { msg.textContent = 'Pas de place sur cette page. Choisissez une autre page ou libérez de l’espace.'; return false; }
    appliquerPoussee(plan, it, null, p);
    redessiner(F().pages[p].id);
    return true;
  }

  // Ajout d'un conteneur depuis Réglages : crée le widget et le place sur la première page privée qui a de la place.
  // ---------- Réglages > Conteneurs : retrait et réglage d'un widget de conteneur ----------
  const widgetDuConteneur = (nom) => Object.entries(F().widgets).find(([, w]) => w.type === 'prive-conteneur' && w.config.conteneur === nom) || null;
  function retirerConteneur(nom) {
    const t = widgetDuConteneur(nom); if (!t) return null;
    return retirerWidgetConteneurs(t[0]);
  }
  function retirerWidgetConteneurs(id) {
    if (Object.values(F().piles).some((pl) => pl.widgets.includes(id))) return 'Ce widget est dans une pile : sortez-le de la pile avant de le retirer.';
    for (const pg of F().pages) pg.elements = pg.elements.filter((x) => !(x.type === 'widget' && x.id === id));
    delete F().widgets[id];
    marquer(); redessiner(); return null;
  }
  // Nom affiché et service (API) d'un conteneur ; la taille s'adapte (Moyen avec API, Petit sans) si la place le permet.
  function reglerConteneur(nom, { label, service, app }) {
    const t = widgetDuConteneur(nom); if (!t) return 'Conteneur introuvable.';
    const [k, w] = t;
    const lab = String(label || '').trim().slice(0, 60);
    if (!lab) return 'Le nom affiché est requis.';
    const deplacements = [];
    for (let q = 0; q < F().pages.length; q++) {
      const e = F().pages[q].elements.find((x) => x.type === 'widget' && x.id === k);
      if (!e) continue;
      const [rw, rh] = taillePourConteneur(service, e, nom);   // on garde la taille actuelle si elle reste permise
      if (e.w === rw && e.h === rh) continue;
      const pg = F().pages[q], reste = pg.elements.filter((x) => x !== e);
      const pos = libre(q, e.col, e.lig, rw, rh, e) ? { col: e.col, lig: e.lig } : (() => { const tmp = pg.elements; pg.elements = reste; const r = premierLibre(q, rw, rh); pg.elements = tmp; return r; })();
      if (!pos) return 'Pas de place sur sa page pour la nouvelle taille : libérez de l’espace d’abord.';
      deplacements.push([e, { w: rw, h: rh, ...pos }]);
    }
    for (const [element, position] of deplacements) Object.assign(element, position);
    w.label = lab; w.config = { ...w.config, conteneur: nom }; if (service) w.config.service = service; else delete w.config.service;
    if (app) w.config.app = app; else delete w.config.app;   // site de référence : un toucher sur le widget l'ouvre   // on garde les autres réglages (réseau cumul/débit, app à ouvrir)
    marquer(); redessiner(); return null;
  }
  async function enregistrerWidgetConteneurs(id, label) {
    const widget = F().widgets[id];
    if (!widget) return 'Widget introuvable.';
    const nom = label === null ? null : label.trim().slice(0, 60);
    if (nom === '') return 'Le nom affiché est requis.';
    const precedent = clone(F());
    const projectionPrecedente = etat.projectionPortrait;
    const modifieAvant = etat.modifie;
    if (nom === null) {
      const erreur = retirerWidgetConteneurs(id);
      if (erreur) return erreur;
    } else {
      widget.label = nom;
      marquer(); redessiner();
    }
    const resultat = await sauver();
    if (resultat.ok || etat.quitte) return resultat.message;
    etat.modele = precedent; etat.projectionPortrait = projectionPrecedente; etat.modifie = modifieAvant;
    etat.boutonAnnuler.hidden = !etat.modifie;
    redessiner();
    return resultat.message;
  }
  const pageDuConteneur = (nom) => {
    const t = widgetDuConteneur(nom); if (!t) return null;
    const q = F().pages.findIndex((pg) => pg.elements.some((x) => x.type === 'widget' && x.id === t[0]));
    return q < 0 ? null : { rang: F().pages.slice(0, q + 1).filter((x, i) => etat.privees || !x.prive || i === q).length, privee: pageEstPrivee(q) };
  };

  function placerWidgetDetecte(k, widget, [lw, lh]) {
    let p = F().pages.findIndex((pg, i) => pageEstPrivee(i) && premierLibre(i, lw, lh));
    if (p < 0) {                                                  // pas de place : on crée une nouvelle page privée
      F().pages.push({ id: nouvelIdentifiant('page', F().pages), elements: [], prive: true }); p = F().pages.length - 1;
    }
    F().widgets[k] = widget;
    F().pages[p].elements.push({ type: 'widget', id: k, ...premierLibre(p, lw, lh), w: lw, h: lh });
    marquer(); redessiner();
    return null;
  }

  function ajouterConteneur(nom, service, label = nom) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(nom)) return 'Nom invalide (lettres, chiffres, point, tiret, tiret bas).';
    if (Object.values(F().widgets).some((w) => w.type === 'prive-conteneur' && w.config.conteneur === nom)) return 'Ce conteneur a déjà un widget.';

    return placerWidgetDetecte(idUnique('ctr-' + slug(nom), F().widgets),
      { type: 'prive-conteneur', label, config: { conteneur: nom, ...(service ? { service } : {}) } }, taillesConteneur(service, nom)[0]);
  }

  function ajouterAppareilDetecte(id) {
    const nom = APPAREILS_RICHES.find(([cle]) => cle === id)?.[1];
    if (!nom || Object.values(F().widgets).some(w => w.type === 'prive-appareil' && w.config.appareil === id)) return 'Appareil déjà ajouté ou inconnu.';
    return placerWidgetDetecte(idUnique('materiel-' + id, F().widgets),
      { type: 'prive-appareil', label: nom, config: { appareil: id } }, formatsAppareil(id)[0]);
  }

  function dossierEnEdition(p, id, depuis, renommer = false) {
    const dossier = F().dossiers[id];
    if (!dossier || document.querySelector('dialog[open]')) return;
    const message = el('p', { classe: 'dossier-message', role: 'status' });
    const champ = el('input', { type: 'text', value: dossier.label, maxlength: 40, required: true, 'aria-label': 'Nom du dossier' });
    const effacer = el('button', { type: 'button', 'aria-label': 'Effacer le nom', texte: '×',
      onclick: () => { champ.value = ''; champ.focus(); } });
    const appliquerNom = () => {
      if (!renommerDossier(F(), id, champ.value)) return false;
      dialog.setAttribute('aria-label', dossier.label);
      if (dossier.label !== ancienNom) { ancienNom = dossier.label; marquer(); redessiner(); }
      return true;
    };
    let ancienNom = dossier.label;
    const titre = el('form', { classe: 'dossier-nom', onsubmit: (e) => {
      e.preventDefault();
      message.textContent = appliquerNom() ? 'Nom du dossier modifié.' : 'Nom de dossier requis.';
    } }, champ, effacer, el('button', { type: 'submit', 'aria-label': 'Valider le nom', texte: '✓' }));
    const sortir = (app) => {
      if (!sortirAppDepuisDossier(F(), p, id, app, premierLibre)) {
        message.textContent = 'Aucune place disponible sur cette page.'; return;
      }
      dialog.close(); marquer(); redessiner();
      msg.textContent = 'App sortie sur cette page.';
    };
    const grille = el('div', { classe: 'dossier-grille' }, dossier.enfants.map((idApp) => {
      const app = F().apps[idApp];
      const icone = el('div', { classe: 'app dossier-app' },
        el('span', { classe: 'tuile', 'aria-hidden': 'true' }, imageIconeApp(app.icone, { draggable: 'false' }, { id: idApp })),
        el('span', { classe: 'etiquette', texte: app.label }),
        el('button', { type: 'button', classe: 'retirer', 'aria-label': 'Sortir ' + app.label, texte: '−',
          onclick: () => sortir(idApp) }));
      icone.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !e.isPrimary || e.target.closest('button')) return;
        const { clientX: x, clientY: y, pointerId } = e;
        let fantome;
        icone.setPointerCapture(pointerId);
        const bouger = (ev) => {
          if (ev.pointerId !== pointerId || !fantome && Math.hypot(ev.clientX - x, ev.clientY - y) < 8) return;
          if (!fantome) {
            fantome = icone.querySelector('.tuile').cloneNode(true);
            fantome.classList.add('dossier-fantome');
            dialog.append(fantome);
          }
          fantome.style.setProperty('--x', ev.clientX + 'px');
          fantome.style.setProperty('--y', ev.clientY + 'px');
          panneau.classList.toggle('depot-dossier', horsRectangle(ev, panneau.getBoundingClientRect()));
        };
        const fin = (ev) => {
          if (ev.pointerId !== pointerId) return;
          icone.removeEventListener('pointermove', bouger);
          icone.removeEventListener('pointerup', fin);
          icone.removeEventListener('lostpointercapture', fin);
          panneau.classList.remove('depot-dossier');
          fantome?.remove();
          if (fantome && ev.type === 'pointerup' && horsRectangle(ev, panneau.getBoundingClientRect())) sortir(idApp);
        };
        icone.addEventListener('pointermove', bouger);
        icone.addEventListener('pointerup', fin);
        icone.addEventListener('lostpointercapture', fin);
      });
      return icone;
    }));
    const { dialog } = ouvrirDialogueDossier({ label: dossier.label, titre, grille, message, depuis, edition: true });
    if (renommer) { champ.focus(); champ.select(); }
    else (grille.querySelector('button') || effacer).focus();
  }

  // ---------- Dessin + comportements ----------

  return { dockOrdinaire, dockPlein, insererDansDock, setDock, pageEstPrivee, widgetExigePrive, estElementPrive,
    taillesDe, libre, premierLibre, placeDansCategorie, placeRedim, dejaPlace, appPlacee, planifier,
    appliquerPoussee, placementAutomatique, placer, widgetDuConteneur, retirerConteneur, reglerConteneur,
    enregistrerWidgetConteneurs, pageDuConteneur, ajouterConteneur, ajouterAppareilDetecte, dossierEnEdition };
}
