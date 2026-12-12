import { identifiantUnique as idUnique } from './apps-modele.js';
import { creerGroupeMinuteurs, el } from '/app/dom.js';
import { empreinteGrille, mesuresPistes } from '/app/grille-accueil.js';
import { $, allerPage, fabriquerElementPage, pageCourante } from '/app/affichage.js';
import { dockFixe, nouvelIdentifiant } from '/app/accueil-modele.js';
import { cleAppDock } from '/app/modules-apps.js';
import { ajouterAppAuDossier } from '/app/dossiers.js';
import { empilagePossible, planTailleWidget } from './editeur-formats.js';

export function creerGlissement({ F, cfg, msg, annonce, marquer, dockOrdinaire, dockPlein, setDock, pageEstPrivee, estElementPrive, libre, planifier,
    appliquerPoussee, placementAutomatique, dossierEnEdition, redessiner, ancreElement, appliquerTaille, etat }) {
  // Glisser-déposer comme sur iOS : d'une case à l'autre, et d'une page à l'autre en amenant l'élément au bord de l'écran.
  const pageSous = (x) => { const pg = [...$('pages').querySelectorAll('.page[data-p]')].find((q) => { const r = q.getBoundingClientRect(); return x >= r.left && x < r.right; }); return pg ? Number(pg.dataset.p) : null; };
  function origineGrille(pg) {                         // coin de la case (colonne 0, ligne 0) de cette page, à l'écran
    const sonde = el('div', { classe: 'sonde' }); sonde.style.gridColumn = '1'; sonde.style.gridRow = '1'; sonde.style.pointerEvents = 'none';
    pg.append(sonde); const r = sonde.getBoundingClientRect(); sonde.remove(); return { x: r.left, y: r.top };
  }
  // Position (dans le dock) où l'icône glissée serait insérée, d'après l'abscisse du pointeur ; « Réglages » reste toujours en dernier.
  const iconesDock = (sauf) => [...$('dock').querySelectorAll('[data-dock]')].filter((n) => !dockFixe(n.dataset.dock) && n.dataset.dock !== sauf);
  const dansDock = (x, y) => { const d = $('dock'); if (d.hidden) return false; const r = d.getBoundingClientRect(); return x >= r.left - 16 && x <= r.right + 16 && y >= r.top - 20 && y <= r.bottom + 16; };
  function indexDock(x, sauf) { return iconesDock(sauf).filter((n) => { const r = n.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length; }
  function repereDock(idx, sauf, ok) {
    let m = $('dock').querySelector('.repere-dock'); if (!m) { m = el('i', { classe: 'repere-dock' }); $('dock').append(m); }
    const icones = iconesDock(sauf), r0 = $('dock').getBoundingClientRect();
    const px = icones.length === 0 ? 14 : idx === 0 ? icones[0].getBoundingClientRect().left - r0.left - 7 : icones[idx - 1].getBoundingClientRect().right - r0.left + 6;
    m.style.left = px + 'px'; m.className = 'repere-dock' + (ok ? '' : ' non');
  }
  const effacerRepere = () => $('dock').querySelector('.repere-dock')?.remove();

  const zoomRacine = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

  function pasGrille(page, zoom = zoomRacine()) {
    const pistes = mesuresPistes(getComputedStyle(page), zoom);
    return { ...pistes, x: pistes.largeur + pistes.ecartX, y: pistes.hauteur + pistes.ecartY };
  }

  function poigneeWidget(noeud, p, it, tailles) {
    let glisse = false;
    const bouton = el('button', { type: 'button', classe: 'redim-widget', 'aria-label': 'Redimensionner ' + (noeud.getAttribute('aria-label') || (it.type === 'pile' ? 'la pile' : F().widgets[it.id].label)),
      onclick: (e) => {
        e.stopPropagation();
        if (!glisse || e.detail === 0) etat.panneauElement(p, it.type, it.id);
      },
      onpointerdown: (e) => {
        e.stopPropagation();
        if (e.button !== 0 || !e.isPrimary) return;
        etat.annulerGlisser?.();
        bouton.setPointerCapture(e.pointerId);
        glisse = false;
        const page = noeud.closest('.page'), pas = pasGrille(page);
        const cible = el('div', { classe: 'cible', 'aria-hidden': 'true', inert: true });
        const ecoute = new AbortController();
        const options = { signal: ecoute.signal };
        let taille, plan, minuteurs, controleApercu;
        const voisins = new Map();
        function restaurer() {
          controleApercu?.abort(); minuteurs?.arreter(); cible.replaceChildren(); cible.remove();
          for (const [n, [col, lig]] of voisins) { n.style.gridColumn = col; n.style.gridRow = lig; }
          voisins.clear();
          noeud.classList.remove('redim-source');
        }
        const annuler = () => { ecoute.abort(); restaurer(); etat.annulerGlisser = null; };
        etat.annulerGlisser = annuler;
        const bouger = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
          if (!glisse && Math.hypot(dx, dy) < 8) return;
          if (!glisse) { glisse = true; dispatchEvent(new Event('glisser-accueil')); }
          const distance = ([w, h]) => Math.hypot((w - it.w) * pas.x - dx, (h - it.h) * pas.y - dy);
          const choix = tailles.reduce((a, b) => distance(b) < distance(a) ? b : a);
          if (taille === choix) return;
          restaurer();
          taille = choix;
          const [w, h] = choix;
          plan = planTailleWidget(F().pages[p], it, w, h, cfg());
          const position = plan?.find(({ element }) => element === it)
            ?? { col: Math.min(it.col, cfg().cols - w), lig: Math.min(it.lig, cfg().lignes - h) };
          cible.className = 'cible ' + (plan ? 'ok' : 'non');
          placerDansGrille(cible, { ...position, w, h });
          if (plan && (w !== it.w || h !== it.h)) {
            for (const { element, col, lig } of plan) {
              if (element === it || (element.col === col && element.lig === lig)) continue;
              const n = ancreElement(p, element.type, element.id);
              if (!n) continue;
              voisins.set(n, [n.style.gridColumn, n.style.gridRow]);
              placerDansGrille(n, { ...element, col, lig });
            }
            controleApercu = new AbortController();
            const format = { ...it, w, h, signal: controleApercu.signal, pagePrivee: pageEstPrivee(p) };
            minuteurs = creerGroupeMinuteurs();
            const contenu = minuteurs.construire(() => fabriquerElementPage(F(), format));
            if (contenu) {
              cible.append(contenu); cible.classList.add('redim-apercu'); noeud.classList.add('redim-source');
            }
          }
          page.append(cible);
        };
        const fin = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          if (ev.type === 'pointerup') bouger(ev);
          annuler();
          if (ev.type !== 'pointerup' || !taille || !appliquerTaille(p, it, ...taille, plan)) return;
          ancreElement(p, it.type, it.id)?.querySelector('.redim-widget')?.focus({ preventScroll: true });
        };
        bouton.addEventListener('pointermove', bouger, options);
        bouton.addEventListener('pointerup', fin, options);
        bouton.addEventListener('pointercancel', fin, options);
        bouton.addEventListener('lostpointercapture', fin, options);
      } });
    return bouton;
  }

  // origine : { kind: 'page', p, type, id } (élément d'une page) ou { kind: 'dock', id } (icône du dock).
  // Comme sur iOS : d'une case à l'autre, d'une page à l'autre (bord de l'écran), d'une page vers le dock et du dock vers une page.
  const mouvementReduit = () => document.body.classList.contains('reduire-animations') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  function placerDansGrille(n, { col, lig, w, h }) {
    n.style.gridColumn = `${col + 1} / span ${w}`;
    n.style.gridRow = `${lig + 1} / span ${h}`;
  }

  function activerGlisser(noeud, origine) {
    noeud.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary || e.target.closest('.retirer, .redim-widget')) return;
      commencerGlisser(noeud, origine, e);
    });
  }

  function commencerGlisser(noeud, origine, e, reprise = null) {
    if (etat.terminaisonEnCours || etat.deconnexionEnCours) return;
    etat.annulerGlisser?.();
    const { p, id, kind } = origine;
    const duDock = kind === 'dock', depuisAccueil = kind === 'page' || duDock;
    const type = origine.type ?? 'app';
    const cleDock = cleAppDock(type, id);
    const it = kind === 'page' ? F().pages[p]?.elements.find((x) => x.type === type && x.id === id)
      : { type, id, w: origine.w ?? 1, h: origine.h ?? 1 };
    if (!it) return;
    const zone = $('pages'), pages = [...zone.querySelectorAll('.page[data-p]')];
    const pageDepart = pageCourante(), depart = noeud.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY;
    let decX = Math.max(0, Math.min(depart.width, x0 - depart.left));
    let decY = Math.max(0, Math.min(depart.height, y0 - depart.top));
    const controle = new AbortController(), ecoute = { signal: controle.signal, capture: true };
    const entrees = pages.flatMap((pg) => {
      const q = Number(pg.dataset.p);
      const elements = new Map(F().pages[q].elements.map((element) => [element.type + ':' + element.id, element]));
      return [...pg.querySelectorAll(':scope > .element')].map((n) => ({
        n, element: elements.get(n.dataset.type + ':' + n.dataset.id), pg,
      })).filter(({ element }) => element);
    });
    const vues = new Map(pages.map((pg) => [Number(pg.dataset.p), pg]));
    const vuesInitiales = new Map(entrees.map(({ element, pg }) => [element, { pg, col: element.col, lig: element.lig }]));
    const animations = new Map();
    let fantome, repere, barrePages, courant, fusion, attenteFusion, attenteBord, bord, dernier, cleApercu, defilement;
    const tempsDebut = performance.now();

    function montrer(plan, anime = true) {
      const destinations = plan ? new Map(plan.flatMap((places, q) =>
        places.map(({ element, col, lig }) => [element, { pg: vues.get(q), col, lig }]))) : vuesInitiales;
      const changements = entrees.filter(({ n, element }) => {
        if (element === it) return false;
        const pos = destinations.get(element);
        return pos?.pg && (n.parentElement !== pos.pg || n.style.gridColumnStart !== String(pos.col + 1)
          || n.style.gridRowStart !== String(pos.lig + 1)) || n.hidden !== !pos?.pg;
      });
      const animePoussee = anime && !mouvementReduit();
      const avant = animePoussee ? changements.map(({ n }) => n.getBoundingClientRect()) : [];
      changements.forEach(({ n, element }, i) => {
        animations.get(n)?.cancel();
        const pos = destinations.get(element);
        n.hidden = !pos?.pg;
        if (!pos?.pg) return;
        if (n.parentElement !== pos.pg) pos.pg.append(n);
        placerDansGrille(n, { ...pos, w: element.w, h: element.h });
        if (!animePoussee || !avant[i].width) return;
        const apres = n.getBoundingClientRect();
        const x = avant[i].left - apres.left, y = avant[i].top - apres.top;
        if ((x || y) && Math.abs(x) < zone.clientWidth) {
          animations.set(n, n.animate([{ translate: x / zoomRacine() + 'px ' + y / zoomRacine() + 'px' }, { translate: '0px 0px' }],
            { duration: 220, easing: 'cubic-bezier(.2,.75,.25,1)' }));
        }
      });
    }

    function changerFusion(visee) {
      if (fusion?.n === visee?.n) return;
      clearTimeout(attenteFusion);
      fusion?.n.classList.remove('cible-empile');
      fusion = visee;
      if (visee) attenteFusion = setTimeout(() => { visee.prete = true; actualiser(dernier); }, 600);
    }

    function apercu(cle, plan, pg, position) {
      if (cle === cleApercu) return;
      cleApercu = cle;
      montrer(plan);
      repere?.remove(); repere = null;
      if (pg && position) {
        repere = el('div', { classe: plan ? 'cible ok' : 'cible non', 'aria-hidden': 'true' });
        placerDansGrille(repere, position);
        pg.append(repere);
      }
    }

    const seuilDefilement = 32;
    const procheBord = (position, debut, fin, marge = seuilDefilement) => position < debut + marge ? -1 : position > fin - marge ? 1 : 0;

    function defilerSiNecessaire(pg, x, y, cadre) {
      const dedans = pg && y >= cadre.top && y <= cadre.bottom;
      const sensX = dedans ? procheBord(x, cadre.left, cadre.right) : 0;
      // Les dimensions sont arrondies au pixel, contrairement à scrollLeft.
      const peutDefilerX = sensX < 0 && pg.scrollLeft > 1 || sensX > 0 && pg.scrollLeft < pg.scrollWidth - pg.clientWidth - 1;
      const dx = peutDefilerX ? sensX : 0;
      const dy = dedans && pg.scrollHeight > pg.clientHeight ? procheBord(y, cadre.top, cadre.bottom) : 0;
      if (defilement && defilement.pg === pg && defilement.dx === dx && defilement.dy === dy) return;
      clearInterval(defilement?.minuteur); defilement = null;
      if (!dx && !dy) return;
      const minuteur = setInterval(() => {
        const { scrollLeft, scrollTop } = pg;
        pg.scrollBy({ left: dx * 22, top: dy * 22, behavior: 'instant' });
        if (pg.scrollTop !== scrollTop || pg.scrollLeft !== scrollLeft) actualiser(dernier);
      }, 60);
      defilement = { pg, dx, dy, minuteur };
    }

    function actualiser(ev) {
      dernier = ev;
      const zoom = zoomRacine();
      fantome.style.left = (ev.clientX - decX) / zoom + 'px';
      fantome.style.top = (ev.clientY - decY) / zoom + 'px';
      const cp = pageSous(ev.clientX), pg = vues.get(cp);
      const versPage = barrePages.sous(ev.clientX, ev.clientY);
      const cadre = zone.getBoundingClientRect();
      defilerSiNecessaire(versPage === null ? pg : null, ev.clientX, ev.clientY, cadre);
      const compacte = $('ecran').classList.contains('grille-compacte');
      const limite = Math.min(compacte ? seuilDefilement : 38, cadre.width / 10);
      const sens = procheBord(ev.clientX, cadre.left, cadre.right, limite);
      const nav = versPage !== null || ev.clientY < cadre.top || ev.clientY > cadre.bottom
        || compacte && defilement?.dx === sens ? 0 : sens;
      if (nav !== bord) {
        clearTimeout(attenteBord);
        bord = nav;
        if (nav) attenteBord = setTimeout(() => {
          const rang = Math.max(0, Math.min(pages.length - 1, pageCourante() + nav));
          if (rang === pageCourante() && !zone.querySelector('.bibliotheque-active')) return;
          allerPage(rang, 'instant');
          bord = 0;
          actualiser(dernier);
        }, 500);
      }
      if (versPage !== null) {
        changerFusion(null); effacerRepere();
        const cle = 'page:' + versPage;
        if (cle === cleApercu) return;
        const plan = typeof versPage === 'number' && versPage !== p && !origine.deposer
          ? placementAutomatique(it, p, versPage) : null;
        courant = { versPage, plan };
        apercu(cle, plan);
        return;
      }
      if ((type === 'app' || type === 'systeme' && !dockFixe(id)) && dansDock(ev.clientX, ev.clientY)) {
        changerFusion(null); apercu('dock', null);
        const idx = indexDock(ev.clientX, cleDock);
        const ok = !estElementPrive(type, id) && (duDock || !dockPlein());
        courant = { dock: true, idx, ok };
        repereDock(idx, cleDock, ok); return;
      }
      effacerRepere();
      if (!pg || ev.clientY < cadre.top || ev.clientY > cadre.bottom) {
        courant = null; changerFusion(null); apercu(null, null); return;
      }
      const o = origineGrille(pg), { x: px, y: py } = pasGrille(pg);
      const { cols, lignes } = cfg();
      const col = Math.max(0, Math.min(cols - it.w, Math.round((ev.clientX - decX - o.x) / px)));
      const lig = Math.max(0, Math.min(lignes - it.h, Math.round((ev.clientY - decY - o.y) / py)));
      const interdit = (origine.prive || estElementPrive(type, id)) && !pageEstPrivee(cp);
      // Un widget maintenu 600 ms sur un autre widget (ou une pile) de même taille s'empile dessus : la cible se met en retrait pour l'annoncer.
      const sousCurseur = (element) => {
        const c = Math.floor((ev.clientX - o.x) / px), l = Math.floor((ev.clientY - o.y) / py);
        return element.type === 'app' || element.type === 'dossier' ? c === element.col && l === element.lig
          : c >= element.col && c < element.col + element.w && l >= element.lig && l < element.lig + element.h;
      };
      const visee = depuisAccueil && !interdit && (type === 'app' || type === 'widget')
        ? entrees.find(({ pg: page, element }) => page === pg && element !== it &&
            (type === 'app' ? element.type === 'app' || element.type === 'dossier'
              : (element.type === 'widget' || element.type === 'pile') && empilagePossible(F(), it, element, cp)) &&
            sousCurseur(element)) : null;
      changerFusion(visee ? { n: visee.n, t: visee.element.type, id: visee.element.id } : null);
      if (fusion?.prete) {
        apercu('fusion:' + fusion.id, null);
        fusion.n.classList.add('cible-empile');
        courant = { empiler: fusion, page: cp }; return;
      }
      const cle = [cp, col, lig].join(':');
      if (cle === cleApercu) return;
      const plan = interdit ? null : planifier(it, p, cp, col, lig);
      courant = { page: cp, col, lig, plan, interdit };
      apercu(cle, plan, pg, { col, lig, w: it.w, h: it.h });
    }

    function soulever(ev) {
      dispatchEvent(new Event('glisser-accueil'));
      msg.textContent = '';
      fantome = noeud.cloneNode(true);
      fantome.classList.add('fantome');
      fantome.removeAttribute('id');
      fantome.setAttribute('aria-hidden', 'true');
      fantome.inert = true;
      fantome.querySelectorAll('.retirer, .redim-widget').forEach((b) => b.remove());
      const grille = pages[Math.min(pageCourante(), pages.length - 1)];
      if (!grille) { fantome = null; return; }
      const zoom = zoomRacine();
      const { largeur, hauteur } = origine.kind === 'page' ? { largeur: depart.width, hauteur: depart.height }
        : empreinteGrille(it.w, it.h, pasGrille(grille, zoom));
      if (origine.deposer || kind === 'bibliotheque') { decX = largeur / 2; decY = hauteur / 2; }
      Object.assign(fantome.style, { position: 'fixed', left: depart.left / zoom + 'px', top: depart.top / zoom + 'px',
        width: largeur / zoom + 'px', height: hauteur / zoom + 'px', gridColumn: 'auto', gridRow: 'auto' });
      document.body.append(fantome);
      noeud.classList.add('glisse');
      document.body.classList.add('glisser-en-cours');
      barrePages = creerBarrePages();
      origine.soulever?.();
      try { zone.setPointerCapture(e.pointerId); } catch { /* le pointeur a déjà été relâché */ }
      if (kind === 'bibliotheque') allerPage(Math.max(0, pages.length - 1), 'instant');
      actualiser(ev);
    }

    function finir(ev, annule = false) {
      controle.abort(); etat.annulerGlisser = null;
      clearTimeout(attenteBord); clearInterval(defilement?.minuteur); changerFusion(null);
      if (zone.hasPointerCapture(e.pointerId)) zone.releasePointerCapture(e.pointerId);
      if (!fantome) {
        if (!annule && depuisAccueil && (e.pointerType !== 'touch' || performance.now() - tempsDebut < 500)) {
          if (duDock && type === 'app') etat.panneauApp(undefined, id);
          else if (type === 'dossier') dossierEnEdition(p, id, noeud);
          else etat.panneauElement(p, type, id);
        }
        return;
      }
      document.body.classList.remove('glisser-en-cours');
      if (!annule) {
        const bloquerClic = (clic) => { if (clic.detail) { clic.preventDefault(); clic.stopImmediatePropagation(); } };
        document.addEventListener('click', bloquerClic, { once: true, capture: true });
        setTimeout(() => document.removeEventListener('click', bloquerClic, true), 0);
      }
      repere?.remove(); effacerRepere(); barrePages.retirer(); noeud.classList.remove('glisse');
      montrer(null, annule || !courant?.plan);
      // Réinsérer les nœuds dans leur ordre DOM après un aperçu entre pages.
      for (const { n, pg } of entrees) if (n.parentElement === pg) pg.append(n);
      const flottant = fantome;
      const cible = annule ? null : courant;
      let change = false, dossier, arrivee;
      if (cible?.dock && cible.ok) {
        if (kind === 'page') F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it);
        const reste = dockOrdinaire().filter((x) => x !== cleDock);
        reste.splice(cible.idx, 0, cleDock);
        setDock([...reste, ...F().dock.filter(dockFixe)]); marquer();
        annonce.textContent = 'App placée dans le dock.';
        change = true;
      } else if (cible?.empiler) {
        arrivee = F().pages[cible.page];
        dossier = empilerSur(cible.empiler, cible.page, p, type, id, duDock, it);
        change = Boolean(dossier) || !duDock && !F().pages[p].elements.includes(it) || duDock && !F().dock.includes(cleDock);
      } else if (cible?.plan && origine.deposer && cible.page !== undefined) {
        change = origine.deposer(cible);
      } else if (cible?.plan) {
        const q = cible.page ?? cible.versPage;
        arrivee = F().pages[q];
        change = appliquerPoussee(cible.plan, it, p, q);
        if (duDock && change) setDock(F().dock.filter((x) => x !== cleDock));
      } else if (cible?.versPage === 'nouvelle' && !origine.deposer) {
        change = deplacerVersPage('nouvelle', p, type, id, duDock, it);
        if (change) arrivee = F().pages.at(-1);
      } else if (cible) {
        msg.textContent = cible.interdit ? 'Cet élément exige une page privée.'
          : cible.dock ? 'Le dock accepte jusqu’à quatre apps publiques, plus Réglages.' : 'Case indisponible.';
      }
      if (change) {
        flottant.remove();
        if (kind === 'page') supprimerPageSiVide(p);
        if (!origine.deposer) redessiner(arrivee?.id);
        if (dossier) ancreElement(F().pages.indexOf(arrivee), 'dossier', dossier)?.classList.add('dossier-cree');
      } else {
        if (pageCourante() !== pageDepart) allerPage(pageDepart, 'instant');
        const retour = noeud.getBoundingClientRect(), r = flottant.getBoundingClientRect();
        if (mouvementReduit() || !noeud.isConnected) flottant.remove();
        else flottant.animate([{ translate: '0px 0px' }, { translate: (retour.left - r.left) / zoomRacine() + 'px ' + (retour.top - r.top) / zoomRacine() + 'px', opacity: 0 }],
          { duration: 220, easing: 'cubic-bezier(.2,.75,.25,1)' }).finished.then(() => flottant.remove(), () => flottant.remove());
      }
    }

    etat.annulerGlisser = () => finir(null, true);
    document.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!fantome && Math.hypot(ev.clientX - x0, ev.clientY - y0) <= 8) return;
      if (fantome) actualiser(ev); else soulever(ev);
    }, ecoute);
    document.addEventListener('pointerup', (ev) => { if (ev.pointerId === e.pointerId) finir(ev); }, ecoute);
    document.addEventListener('pointercancel', (ev) => { if (ev.pointerId === e.pointerId) etat.annulerGlisser?.(); }, ecoute);
    zone.addEventListener('lostpointercapture', (ev) => { if (ev.pointerId === e.pointerId) etat.annulerGlisser?.(); }, ecoute);
    if (reprise) {
      soulever(reprise.dernier);
      if (reprise.fin && fantome) { actualiser(reprise.fin); finir(reprise.fin); }
    }
  }

  // Barre de pages affichée pendant un glissement : un bouton par page visible, plus « nouvelle page ». Survoler = cible, lâcher = déplacer.
  // Les ronds de pagination servent de cibles (un rond par page).
  // Pendant un glisser, le rond sous le pointeur grossit ; on lâche l'élément dessus pour le déplacer sur cette page.
  function creerBarrePages() {
    const points = [...$('points').children];
    const boites = points.map((b) => ({ q: b.classList.contains('nouvelle') ? 'nouvelle' : Number(b.dataset.pageCible), b })).filter(({ q }) => q === 'nouvelle' || Number.isInteger(q));
    document.body.classList.add('glisse-pages');
    let actif = null;
    return {
      sous(x, y) {
        let trouve = null;
        for (const { q, b } of boites) { const r = b.getBoundingClientRect(); if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 8 && y <= r.bottom + 8) { trouve = q; break; } }
        if (trouve !== actif) { boites.forEach(({ q, b }) => b.classList.toggle('survol', q === trouve)); actif = trouve; }
        return trouve;
      },
      retirer() { boites.forEach(({ b }) => b.classList.remove('survol')); document.body.classList.remove('glisse-pages'); },
    };
  }
  // Clic sur le rond « + » : nouvelle page vide (publique, ou privée si les pages privées sont affichées).
  function surNouvellePage() {
    if (!document.body.classList.contains('edition')) return;
    F().pages.push({ id: nouvelIdentifiant('page', F().pages), elements: [], ...(etat.privees ? { prive: true } : {}) });
    marquer(); annonce.textContent = 'Nouvelle page ajoutée.'; redessiner();
  }
  addEventListener('nouvelle-page', surNouvellePage);

  function deplacerVersPage(q, p, type, id, duDock, it) {
    const prive = estElementPrive(type, id);
    const nouvelle = q === 'nouvelle';
    if (nouvelle) {
      q = F().pages.length;
      F().pages.push({ id: nouvelIdentifiant('page', F().pages), elements: [], ...(prive ? { prive: true } : {}) });
    }
    const plan = q !== p && F().pages[q] && placementAutomatique(it, p, q);
    if (!plan) {
      if (nouvelle) F().pages.pop();
      msg.textContent = prive && !pageEstPrivee(q) ? 'Cet élément exige une page privée.' : 'Pas de place sur cette page.';
      return false;
    }
    appliquerPoussee(plan, it, p, q);
    if (duDock) setDock(F().dock.filter((x) => x !== cleAppDock(type, id)));
    if (nouvelle && prive) etat.privees = true;
    return true;
  }

  // Comme sur iPadOS : la page qu'on vient de vider disparaît (en gardant toujours au moins une page publique).
  function supprimerPageSiVide(p) {
    const pg = F().pages[p];
    if (!pg || pg.elements.length > 0 || !(pg.prive || F().pages.filter((x) => !x.prive).length > 1)) return;
    F().pages.splice(p, 1);
    for (const profil of F().profils ?? []) profil.pages = profil.pages.filter((idp) => idp !== pg.id);
    etat.modifie = true; etat.boutonAnnuler.hidden = false;
  }

  function empilerSur(cible, cp, p, type, id, duDock, it) {
    const cel = F().pages[cp].elements.find((x) => x.type === cible.t && x.id === cible.id);
    if (!cel) return;
    if (type === 'app') {
      const nouveau = cel.type === 'app';
      const did = ajouterAppAuDossier(F(), { page: duDock ? undefined : p, id }, cel, idUnique('dossier', F().dossiers));
      if (!did) return;
      marquer();
      annonce.textContent = nouveau ? 'Dossier créé. Ouvrez-le pour modifier son nom.' : 'App ajoutée au dossier.';
      return nouveau ? did : undefined;
    }
    if (!empilagePossible(F(), it, cel, cp)) return;
    if (cel.type === 'pile') F().piles[cel.id].widgets.push(id);
    else {
      const pid = idUnique('pile', F().piles);
      F().piles[pid] = { label: 'Pile', widgets: [cel.id, id], auto: false, secondes: 10 };
      Object.assign(cel, { type: 'pile', id: pid });
    }
    F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it);
    marquer();
    annonce.textContent = cel.type === 'pile' ? 'Pile créée.' : 'Pile mise à jour.';
  }

  function retirerPlacement({ p, type, id, dock }) {
    if (dock && dockFixe(id)) return;
    if (dock) setDock(F().dock.filter((x) => x !== cleAppDock(type, id)));
    else {
      F().pages[p].elements = F().pages[p].elements.filter((x) => x.type !== type || x.id !== id);
      if (type === 'pile') delete F().piles[id];
      if (type === 'dossier') delete F().dossiers[id];
    }
    marquer(); redessiner();
  }

  return { poigneeWidget, activerGlisser, commencerGlisser, surNouvellePage, deplacerVersPage, supprimerPageSiVide,
    empilerSur, retirerPlacement };
}
