import { redirigerElectriciteHistorique, redirigerReseauHistorique } from '/app/modules-apps.js';
import { FOND_PRIVE } from '/app/fonds-livres.js';
import { creerGroupeMinuteurs, el } from '/app/dom.js';
import { $, fabriquerElementPage, filtrerPagesMasquees, peindreApercuFond } from '/app/affichage.js';
import { placementAffiche } from '/app/grille-accueil.js';
import { nouvelIdentifiant } from '/app/accueil-modele.js';

export function creerEditeurPages({ F, brouillonDisponible, dialoguePages, msg, marquer, estElementPrive, redessiner, avecBrouillon,
    demarrerEdition, etat }) {
  // ---------- Modifier les pages ----------
  function miniature(pg, fondForce = null) {
    const piste = $('pages');
    const pages = [...piste.querySelectorAll('.page[data-p]')];
    const source = pages.find((n) => n.dataset.pageId === pg.id);
    const repere = source ?? pages[0];
    const vignette = el('div', { classe: 'mini-cadre', 'aria-hidden': 'true', inert: true });
    const r = F().reglages;
    const toile = el('div', { classe: 'mini-toile' });
    const couche = el('div', { classe: 'mini-fond' });
    const prive = pg.prive === true && !fondForce;
    peindreApercuFond(couche, prive ? FOND_PRIVE : fondForce ?? r.fond, { sombre: document.body.classList.contains('sombre'), luminosite: prive ? 1 : r.luminosite });
    toile.append(couche);
    const contenu = el('div', { classe: 'page mini-contenu' });
    const dimensions = getComputedStyle(repere);
    const placee = repere.classList.contains('page-grille');
    contenu.toggleAttribute('data-grille-placee', placee);
    for (const variable of ['--cols', '--cell', '--gap', '--ecart-colonnes', '--piste-courte', '--piste-hauteur', '--zoom-el']) {
      contenu.style.setProperty(variable, dimensions.getPropertyValue(variable));
    }
    Object.assign(contenu.style, {
      height: piste.clientHeight + 'px', marginTop: getComputedStyle(piste).top, padding: dimensions.padding,
      gridTemplateColumns: dimensions.gridTemplateColumns, gap: dimensions.gap,
      ...(placee ? { gridTemplateRows: dimensions.gridTemplateRows, justifyContent: 'start' } : {}),
    });
    if (placee && (repere.scrollWidth > repere.clientWidth || repere.scrollHeight > repere.clientHeight)) {
      // Réduire la surface défilable pour afficher toutes les cases dans le cadre.
      const echelle = Math.min(repere.clientWidth / repere.scrollWidth, repere.clientHeight / repere.scrollHeight);
      Object.assign(contenu.style, {
        width: repere.scrollWidth + 'px', height: repere.scrollHeight + 'px',
        transform: `scale(${echelle})`, transformOrigin: 'top left',
      });
    }
    const cols = Number(dimensions.getPropertyValue('--cols'));
    const groupe = creerGroupeMinuteurs();
    const pageVue = redirigerReseauHistorique(redirigerElectriciteHistorique(F())).pages.find((page) => page.id === pg.id) ?? pg;
    for (const it of pageVue.elements.toSorted((a, b) => a.lig - b.lig || a.col - b.col)) {
      const existant = [...(source?.children ?? [])].find((n) => n.dataset.type === it.type && n.dataset.id === (it.ancienId ?? it.id));
      const noeud = existant?.cloneNode(true) ?? groupe.construire(() => fabriquerElementPage(F(), it));
      if (!noeud) continue;
      noeud.classList.add('element');
      noeud.dataset.type = it.type;
      Object.assign(noeud.style, placementAffiche(it, { placee, cols }));
      contenu.append(noeud);
    }
    groupe.arreter();
    const dock = el('div', { classe: 'mini-dock' }, [...$('dock').querySelectorAll('.tuile')].map((n) => n.cloneNode(true)));
    for (const n of [contenu, dock]) {
      n.querySelectorAll('.retirer, .redim-widget').forEach((c) => c.remove());
      n.querySelectorAll('[id]').forEach((c) => c.removeAttribute('id'));
    }
    toile.append(contenu, dock);
    vignette.append(toile);
    return vignette;
  }

  function panneauPages() {
    const contenu = contenuPages();
    const ok = etat.pastilleBouton('OK', 'coche', () => dialoguePages.close(), 'pb-verre');
    ok.autofocus = true;
    dialoguePages.replaceChildren(
      el('header', { classe: 'dialogue-pages-tete' }, el('h2', { id: 'titre-dialogue-pages', texte: 'Modifier les pages' }), ok),
      el('div', { classe: 'dialogue-pages-corps' }, contenu));
    dialoguePages.showModal();
  }
  dialoguePages.addEventListener('close', () => {
    etat.rafraichirPages = null;
    dialoguePages.replaceChildren();
  });

  function contenuPages(rafraichirReglages) {
    const avis = el('p', { classe: 'pages-avis', role: 'status' });
    const grille = el('div', { classe: 'grille-pages', role: 'group', 'aria-label': 'Ordre des pages' });
    const cartesActives = () => [...grille.querySelectorAll('[data-carte-page]')];
    const trouveCarte = (id) => cartesActives().find((n) => n.dataset.cartePage === id);
    const nbPub = () => F().pages.filter((p) => !p.prive).length;
    const reduire = () => document.body.classList.contains('reduire-animations') || matchMedia('(prefers-reduced-motion: reduce)').matches;

    function numeroter() {
      const cartes = cartesActives();
      cartes.forEach((carte, i) => {
        const nom = `Page ${i + 1}`;
        const coche = carte.querySelector('.coche-page');
        const saisie = carte.querySelector('.mini-saisie');
        saisie.setAttribute('aria-label', nom + (!coche ? ', privée' : coche.getAttribute('aria-pressed') === 'true' ? ', visible' : ', masquée'));
        coche?.setAttribute('aria-label', `Afficher la page ${i + 1} sur cet appareil`);
        carte.querySelector('.mini-nom').textContent = nom;
        carte.querySelector('.mini-moins').setAttribute('aria-label', `Supprimer la page ${i + 1}`);
        const [gauche, droite] = carte.querySelectorAll('.mini-fleche');
        gauche.setAttribute('aria-label', `Avancer la page ${i + 1}`);
        droite.setAttribute('aria-label', `Reculer la page ${i + 1}`);
        gauche.disabled = i === 0;
        droite.disabled = i === cartes.length - 1;
        carte.querySelector('select')?.setAttribute('aria-label', `Type de la page ${i + 1}`);
      });
    }

    function deplacer(pg, carteCible) {
      const carte = trouveCarte(pg.id);
      if (!carte || !carteCible || carte === carteCible) return;
      const pages = F().pages, depart = pages.indexOf(pg);
      const destination = pages.findIndex((p) => p.id === carteCible.dataset.cartePage);
      if (depart < 0 || destination < 0) return;
      const focus = carte.contains(document.activeElement) ? document.activeElement : carte.querySelector('.mini-saisie');
      const avant = reduire() ? [] : cartesActives().map((n) => [n, n.getBoundingClientRect()]);
      const ancre = depart < destination ? carteCible.nextElementSibling : carteCible;
      pages.splice(depart, 1);
      pages.splice(destination, 0, pg);
      if (typeof grille.moveBefore === 'function') grille.moveBefore(carte, ancre);
      else grille.insertBefore(carte, ancre);
      numeroter();
      marquer();
      redessiner();
      (focus.disabled ? carte.querySelector('.mini-saisie') : focus).focus();
      const arrivees = avant.map(([n, origine]) => [n, origine, n.getBoundingClientRect()]);
      for (const [n, origine, fin] of arrivees) {
        if (origine.x === fin.x && origine.y === fin.y) continue;
        n.animate([{ transform: `translate(${origine.x - fin.x}px, ${origine.y - fin.y}px)` }, { transform: 'none' }],
          { duration: 180, easing: 'ease-out' });
      }
      avis.textContent = `Page déplacée en position ${cartesActives().indexOf(carte) + 1}.`;
    }

    function dessiner() {
      const pages = F().pages;
      const accueil = $('ecran');
      grille.style.setProperty('--largeur-mini', accueil.clientWidth + 'px');
      grille.style.setProperty('--hauteur-mini', accueil.clientHeight + 'px');
      grille.style.setProperty('--ratio-mini', `${accueil.clientWidth} / ${accueil.clientHeight}`);
      const liste = pages.filter((pg) => etat.privees || !pg.prive);
      const visibles = new Set(filtrerPagesMasquees(pages.map((p) => ({ p })), etat.masquees).map(({ p }) => p.id));
      const cartes = liste.map((pg) => {
        const index = () => cartesActives().indexOf(carte);
        const nom = () => `Page ${index() + 1}`;
        const voisine = (d) => cartesActives()[index() + d];
        const affichee = visibles.has(pg.id);
        const supprime = () => {
          if (!pg.prive && nbPub() <= 1) { avis.textContent = 'Il faut garder au moins une page publique.'; return; }
          if (pg.elements.length && !confirm(`${nom()} contient ${pg.elements.length} élément(s). Les retirer de l’accueil et supprimer la page ?`)) return;
          const numero = nom(), suivante = (voisine(1) ?? voisine(-1))?.dataset.cartePage;
          pages.splice(pages.indexOf(pg), 1);
          for (const profil of F().profils ?? []) profil.pages = profil.pages.filter((id) => id !== pg.id);
          if (etat.masquees.delete(pg.id)) etat.visibiliteModifiee = true;
          marquer();
          redessiner();
          dessiner();
          (trouveCarte(suivante)?.querySelector('.mini-saisie') ?? grille.querySelector('.nouvelle'))?.focus();
          avis.textContent = `${numero} supprimée.`;
        };
        const vignette = miniature(pg);
        const saisie = el('div', { classe: 'mini-saisie', tabindex: 0, role: 'group',
          'aria-keyshortcuts': 'ArrowLeft ArrowRight ArrowUp ArrowDown' }, vignette);
        saisie.addEventListener('keydown', (ev) => {
          if (ev.key.startsWith('Arrow') && !ev.ctrlKey && !ev.metaKey) {
            ev.preventDefault();
            deplacer(pg, voisine(['ArrowLeft', 'ArrowUp'].includes(ev.key) ? -1 : 1));
          }
        });
        const controle = pg.prive ? el('span', { classe: 'mini-privee', texte: 'Privée' })
          : el('button', { type: 'button', classe: affichee ? 'coche-page oui' : 'coche-page',
            'aria-pressed': String(affichee),
            onclick: () => {
              if (affichee && pages.filter((p) => !p.prive && visibles.has(p.id)).length <= 1) {
                avis.textContent = 'Il faut garder au moins une page publique visible.'; return;
              }
              if (affichee) etat.masquees.add(pg.id); else etat.masquees.delete(pg.id);
              const numero = nom();
              etat.visibiliteModifiee = true;
              etat.boutonAnnuler.hidden = false;
              if (!etat.enEdition) redessiner();
              dessiner();
              trouveCarte(pg.id)?.querySelector('.coche-page').focus();
              avis.textContent = affichee ? `${numero} masquée sur cet appareil.` : `${numero} affichée sur cet appareil.`;
            } }, affichee ? etat.icone('coche') : null);
        // Dans Réglages, le type d’une page garde sa commande dédiée.
        const typePage = rafraichirReglages && el('select', { onchange: (ev) => {
          const champ = ev.currentTarget;
          const privee = champ.value === 'privee';
          if (privee && nbPub() <= 1) {
            avis.textContent = 'Il faut garder au moins une page publique.';
          } else if (!privee && pg.elements.some((it) => estElementPrive(it.type, it.id))) {
            avis.textContent = `${nom()} contient des éléments privés. Retirez-les avant de la rendre publique.`;
          } else {
            const numero = nom();
            if (privee) pg.prive = true; else delete pg.prive;
            if (etat.masquees.delete(pg.id)) etat.visibiliteModifiee = true;
            marquer();
            redessiner();
            dessiner();
            trouveCarte(pg.id)?.querySelector('select')?.focus();
            avis.textContent = privee ? `${numero} devenue privée.` : `${numero} devenue publique.`;
            return;
          }
          champ.value = pg.prive ? 'privee' : 'publique';
        } }, el('option', { value: 'publique', selected: !pg.prive, texte: 'Page publique' }),
        el('option', { value: 'privee', selected: pg.prive === true, texte: 'Page privée' }));
        const carte = el('div', { classe: affichee ? 'carte-page' : 'carte-page masquee', 'data-carte-page': pg.id },
          saisie,
          pg.prive ? el('span', { classe: 'badge-prive', 'aria-hidden': 'true' }, etat.icone('cadenas')) : null,
          el('button', { type: 'button', classe: 'mini-moins', onclick: supprime, texte: '−' }),
          el('div', { classe: 'mini-bas' },
            el('button', { type: 'button', classe: 'mini-fleche', onclick: () => deplacer(pg, voisine(-1)) }, etat.icone('gauche')),
            controle,
            el('button', { type: 'button', classe: 'mini-fleche', onclick: () => deplacer(pg, voisine(1)) }, etat.icone('droite'))),
          el('span', { classe: 'mini-nom', 'aria-hidden': 'true' }), typePage || null);
        let geste, repere, animation;
        const cibleSous = (x, y) => {
          const n = document.elementFromPoint(x, y)?.closest('[data-carte-page]');
          return n && grille.contains(n) && n !== carte ? n : null;
        };
        function actualiserCible() {
          if (!geste?.glisse || !grille.isConnected) return;
          const cible = cibleSous(geste.clientX, geste.clientY);
          if (cible !== repere) {
            repere?.classList.remove('depot-page');
            repere = cible;
            repere?.classList.add('depot-page');
          }
          const zone = grille.closest('.dialogue-pages-corps, .ios-detail-contenu');
          if (!zone) return;
          const rect = zone.getBoundingClientRect();
          const y = geste.clientY;
          if (y < rect.top || y > rect.bottom) return;
          const v = y < rect.top + 36 ? -12 : y > rect.bottom - 36 ? 12 : 0;
          const avant = zone.scrollTop;
          if (v) zone.scrollTop += v;
          if (zone.scrollTop !== avant) animation = requestAnimationFrame(actualiserCible);
        }
        saisie.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0 || !ev.isPrimary) return;
          geste = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, glisse: false };
          saisie.setPointerCapture(ev.pointerId);
        });
        saisie.addEventListener('pointermove', (ev) => {
          if (geste?.id !== ev.pointerId || !geste.glisse && Math.hypot(ev.clientX - geste.x, ev.clientY - geste.y) < 8) return;
          geste.glisse = true;
          geste.clientX = ev.clientX;
          geste.clientY = ev.clientY;
          carte.classList.add('deplacee');
          cancelAnimationFrame(animation);
          actualiserCible();
        });
        const fin = (ev) => {
          if (geste?.id !== ev.pointerId) return;
          const cible = geste.glisse && ev.type === 'pointerup' ? cibleSous(ev.clientX, ev.clientY) : null;
          geste = null;
          cancelAnimationFrame(animation);
          carte.classList.remove('deplacee');
          repere?.classList.remove('depot-page');
          repere = null;
          if (cible) deplacer(pg, cible);
        };
        for (const evenement of ['pointerup', 'pointercancel', 'lostpointercapture']) saisie.addEventListener(evenement, fin);
        return carte;
      });
      const ajout = el('button', { type: 'button', classe: 'carte-page nouvelle', onclick: () => {
        const id = nouvelIdentifiant('page', pages);
        pages.push({ id, elements: [] });
        marquer();
        if (dialoguePages.open) {
          redessiner(id);
          dialoguePages.close();
        } else {
          void etat.fenetre.fermer(false, { silencieux: true, immediat: true });
          if (etat.enEdition) redessiner(id); else demarrerEdition(id);
        }
        msg.textContent = 'Ajoutez une app ou un widget pour conserver cette page.';
      } }, el('span', { classe: 'mini-cadre nouvelle-vide', 'aria-hidden': 'true', texte: '+' }), el('span', { texte: 'Nouvelle page' }));
      grille.replaceChildren(...cartes, ajout);
      numeroter();
    }

    dessiner();
    if (!rafraichirReglages) etat.rafraichirPages = dessiner;
    const aide = el('p', { classe: 'pages-aide', texte: 'Décochez une page publique pour la masquer sur cet appareil.' });
    if (!brouillonDisponible()) return [aide, avis, grille];

    grille.inert = true;
    const reprendre = el('button', { type: 'button', classe: 'valider', texte: 'Reprendre les modifications', onclick: () => avecBrouillon(() => {
      reprendre.remove();
      grille.inert = false;
      dessiner();
      avis.textContent = 'Modifications reprises.';
      grille.querySelector('.mini-saisie')?.focus();
    }) });
    return [reprendre, aide, avis, grille];
  }

  return { miniature, panneauPages, contenuPages };
}
