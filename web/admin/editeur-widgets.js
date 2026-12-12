import { libelleTaille } from '/app/formats-widgets.js';
import { sujetsActualites, FUSEAU_DEFAUT, VILLES_DEFAUT, varianteWidget, villeDuFuseau } from '/app/widgets-variantes.js';
import { configPourVariante, tailleAdaptee, variantesDuWidget } from '/app/variantes-widgets.js';
import { serviceSansDocker, MESURES_WIDGET, MESURES_WIDGET_DEFAUT, SERVICES_DOCKER_SEUL, modeReseauWidget } from '/app/services-modele.js';
import { el, svg, jsonGet } from '/app/dom.js';
import { $ } from '/app/affichage.js';
import { imageIconeApp } from '/app/icones-apps.js';
import { interrupteur, segmente } from './composants-ios.js';
import { GRILLE, TAILLES_AUTORISEES, NOMS_TYPES, SERVICES, choixIconesApps, clone, optionsTailles, taillesWidget,
    APPAREILS_RICHES, empilagePossible } from './editeur-formats.js';

export function creerPanneauxWidgets({ F, panneau, feuille, msg, annonce, marquer, dockPlein, insererDansDock, setDock, widgetExigePrive, estElementPrive,
    taillesDe, premierLibre, placeDansCategorie, placeRedim, planifier, appliquerPoussee, placementAutomatique,
    redessiner, deplacerVersPage, supprimerPageSiVide, empilerSur, retirerPlacement, champ, optionsChoix,
    champChoix, ancreElement, ouvrirPour, fermerPanneau, section, bascule, retourPanneau, bouton, etat }) {
  function formApp(id, apres) {
    const a = clone(F().apps[id]);
    const nom = el('input', { type: 'text', maxlength: 40, value: a.label }), url = el('input', { type: 'url', value: a.href.startsWith('/') ? '' : a.href });
    const filtre = el('input', { type: 'search', autocomplete: 'off' });
    const icone = el('select');
    let choisie = a.icone;
    const apercu = el('span', { classe: 'apercu-champ' }, imageIconeApp(choisie, { classe: 'apercu' }, { id }), icone);
    function filtrerIcones() {
      const choix = choixIconesApps(etat.ressources.icones, choisie, filtre.value);
      const option = ({ chemin, nom }) => el('option', { value: chemin, texte: nom });
      const apps = choix.filter(({ groupe }) => groupe === 'Apps');
      const options = choix.filter(({ groupe }) => !groupe).map(option);
      if (apps.length) options.unshift(el('optgroup', { label: 'Apps' }, apps.map(option)));
      const choixVisible = choix.some(({ chemin }) => chemin === choisie);
      if (!choixVisible) {
        options.unshift(el('option', { value: '', disabled: true, texte: choix.length ? 'Choisir une icône' : 'Aucun résultat' }));
      }
      icone.replaceChildren(...options);
      icone.value = choixVisible ? choisie : '';
    }
    filtre.addEventListener('input', filtrerIcones);
    icone.addEventListener('change', () => {
      choisie = icone.value;
      apercu.firstElementChild.replaceWith(imageIconeApp(choisie, { classe: 'apercu' }, { id }));
      filtre.value = '';
      filtrerIcones();
    });
    filtrerIcones();
    const sombre = interrupteur(a.couleur === 'dark');
    const publier = interrupteur(a.bibliothequePublique === true);
    const zone = retourPanneau();
    return [section('Identité', champ('Nom', nom), champ('Adresse', url)),
      section('Apparence', champ('Rechercher une icône', filtre), champ('Icône', apercu), bascule('Tuile sombre', sombre)),
      section('Bibliothèque', bascule('Publier même sans emplacement', publier)), zone,
      bouton('Appliquer', () => {
        if (!nom.value.trim()) return void (zone.textContent = 'Le nom est requis.');
        let adresse;
        try { const u = new URL(url.value); if (!/^https?:$/.test(u.protocol)) throw 0; adresse = u.href; }
        catch { return void (zone.textContent = 'Adresse http(s) invalide.'); }
        const ajoutee = a.ajoutee;
        const objet = { label: nom.value.trim(), href: adresse, icone: choisie,
          ...(sombre.checked ? { couleur: 'dark' } : {}), ...(ajoutee ? { ajoutee } : {}),
          ...(publier.checked ? { bibliothequePublique: true } : {}) };
        F().apps[id] = objet;
        marquer(); redessiner();
        fermerPanneau(); apres?.();
      }, 'principal')];
  }

  const libellePage = (q) => {
    const pg = $('pages').querySelector(`.page[data-p="${q}"]`);
    return pg?.getAttribute('aria-label') ?? ('Page ' + (q + 1));
  };
  const destinationsVisibles = (p, type, id) => F().pages.flatMap((pg, q) =>
    (etat.privees || !pg.prive || q === p) && (pg.prive || !estElementPrive(type, id)) ? [q] : []);

  function panneauApp(p, id) {
    const avertissement = retourPanneau();
    avertissement.classList.add('avertissement');
    const it = Number.isInteger(p) && F().pages[p].elements.find((e) => e.type === 'app' && e.id === id);
    const pages = destinationsVisibles(p, 'app', id);
    const cible = optionsChoix(pages.map(String), String(p), (q) => libellePage(Number(q)));
    const deplacer = it && section('Déplacer vers', champChoix('Page', cible), bouton('Déplacer', () => {
      const q = Number(cible.value);
      if (q === p) return;
      if (!deplacerVersPage(q, p, 'app', id, false, it)) { avertissement.textContent = msg.textContent; return; }
      const page = F().pages[q];
      supprimerPageSiVide(p);
      redessiner(page.id); feuille.fermer(true);
      ancreElement(F().pages.indexOf(page), 'app', id)?.focus({ preventScroll: true });
    }));
    ouvrirPour('Application', ancreElement(p, 'app', id), ...formApp(id), deplacer, section('Dock',
      bouton(F().dock.includes(id) ? 'Retirer du dock' : 'Ajouter au dock', () => {
        if (F().dock.includes(id)) setDock(F().dock.filter((x) => x !== id));
        else {
          if (estElementPrive('app', id)) { avertissement.textContent = 'Le dock accepte uniquement les apps publiques.'; return; }
          if (dockPlein()) {
            avertissement.textContent = 'Le dock est plein (4 apps au maximum).'; return;
          }
          insererDansDock(id);
          if (it) {
            F().pages[p].elements = F().pages[p].elements.filter((e) => e !== it);
            supprimerPageSiVide(p);
          }
        }
        marquer(); redessiner(); fermerPanneau();
      })), avertissement);
  }
  // ---------- Piles de widgets (comme sur iOS) ----------
  // Créer une pile : glisser un widget sur un autre de même taille (maintien), « Empiler avec… » (feuille à vignettes)
  // ou « Ajouter un widget » dans « Modifier la pile ». Aucune liste déroulante technique.
  const nomDuType = (w) => w.type === 'pile' ? 'Pile' : varianteWidget(w.type, w.config?.variante)?.nom || (w.type === 'prive-appareil' ? APPAREILS_RICHES.find(([k]) => k === w.config.appareil)?.[1] : null) || NOMS_TYPES[w.type] || 'Widget';
  const sousTexte = (w, element) => [nomDuType(w) !== w.label ? nomDuType(w) : null, element ? libelleTaille(element.w, element.h) : null].filter(Boolean).join(' · ');
  const vignetteWidget = (w, element, estPile = false) => el('span', { classe: estPile ? 'vignette-widget est-pile' : 'vignette-widget' },
    el('span', { classe: 'vignette-cadre', 'aria-hidden': 'true' }, el('b', { texte: (w.label || '?').slice(0, 1).toUpperCase() }),
      widgetExigePrive(w) ? el('span', { classe: 'vignette-prive-seulement', title: 'Privé uniquement', ariaLabel: 'Privé uniquement' },
        svg('svg', { viewBox: '0 0 16 16', focusable: 'false' }, svg('path', { d: 'M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v7h-9z' }))) : null),
    el('span', { classe: 'vignette-texte' }, el('span', { classe: 'vignette-nom', texte: w.label }),
      sousTexte(w, element) ? el('span', { classe: 'vignette-sous', texte: sousTexte(w, element) }) : null));

  // Éléments de la page p avec lesquels `source` peut s'empiler (même taille, règles de la pile respectées).
  const compatiblesEmpilage = (p, source) => F().pages[p].elements.filter((e) => empilagePossible(F(), source, e, p));

  // Feuille à vignettes : le widget `it` rejoint l'élément choisi (un widget, qui devient une pile, ou une pile).
  function panneauEmpiler(p, it) {
    const dispo = compatiblesEmpilage(p, it);
    const zone = retourPanneau();
    const liste = el('div', { classe: 'vignettes-empile', role: 'group', 'aria-label': 'Widgets compatibles' }, dispo.map((e) => {
      const nom = e.type === 'pile' ? F().piles[e.id].label : F().widgets[e.id].label;
      return el('button', { type: 'button', classe: 'vignette-bouton', 'aria-label': 'Empiler avec ' + nom, onclick: () => {
        empilerSur({ t: e.type, id: e.id }, p, p, 'widget', it.id, false, it);
        redessiner(); fermerPanneau();
      } }, e.type === 'pile'
        ? vignetteWidget({ label: nom, type: 'pile', config: {} }, e, true)
        : vignetteWidget(F().widgets[e.id], e));
    }));
    ouvrirPour('Empiler avec…', ancreElement(p, 'widget', it.id), section(null,
      el('p', { classe: 'panneau-aide', texte: dispo.length
        ? 'Choisissez le widget sur lequel empiler « ' + F().widgets[it.id].label + ' ». Seuls les widgets de même taille sont proposés.'
        : 'Aucun autre widget de la même taille sur cette page.' }), dispo.length ? liste : null), zone);
  }
  // Ajouter à une pile un widget de la page (même taille).
  function panneauAjouterALaPile(p, pileEl) {
    const dispo = F().pages[p].elements.filter((e) => e.type === 'widget' && empilagePossible(F(), e, pileEl, p));
    const liste = el('div', { classe: 'vignettes-empile', role: 'group', 'aria-label': 'Widgets compatibles' }, dispo.map((e) =>
      el('button', { type: 'button', classe: 'vignette-bouton', 'aria-label': 'Ajouter ' + F().widgets[e.id].label, onclick: () => {
        empilerSur({ t: 'pile', id: pileEl.id }, p, p, 'widget', e.id, false, e);
        annonce.textContent = 'Widget ajouté à la pile.';
        redessiner(); panneauPile(p, pileEl.id);
      } }, vignetteWidget(F().widgets[e.id], e))));
    ouvrirPour('Ajouter un widget', ancreElement(p, 'pile', pileEl.id), section(null,
      el('p', { classe: 'panneau-aide', texte: dispo.length ? 'Choisissez un widget de la page, de même taille que la pile.'
        : 'Aucun widget de la même taille sur cette page, ou la pile est complète (10 widgets au plus).' }), dispo.length ? liste : null),
    section(null, bouton('Retour à la pile', () => panneauPile(p, pileEl.id))));
  }

  // Dépiler : les widgets reviennent sur la page, le premier à la place de la pile, les autres sur les places libres (poussée sinon).
  function depiler(p, id) {
    const pile = F().piles[id], pg = F().pages[p], it = pg?.elements.find((x) => x.type === 'pile' && x.id === id);
    if (!pile || !it) return false;
    const avant = F().pages.map((page) => page.elements.slice());
    const positions = avant.map((liste) => liste.map((e) => ({ ...e })));
    pg.elements = pg.elements.filter((x) => x !== it);
    const [premier, ...autres] = pile.widgets;
    pg.elements.push({ type: 'widget', id: premier, col: it.col, lig: it.lig, w: it.w, h: it.h });
    for (const m of autres) {
      const nouveau = { type: 'widget', id: m, col: 0, lig: 0, w: it.w, h: it.h };
      const pos = premierLibre(p, it.w, it.h);
      if (pos) { Object.assign(nouveau, pos); pg.elements.push(nouveau); continue; }
      const plan = placementAutomatique(nouveau, p, p);
      if (!plan) {                                             // aucune place même en poussant : on rend tout comme avant
        F().pages.forEach((page, i) => { page.elements = avant[i]; avant[i].forEach((e, k) => Object.assign(e, positions[i][k])); });
        msg.textContent = 'Pas assez de place sur cette page pour dépiler.';
        return false;
      }
      appliquerPoussee(plan, nouveau, p, p);
    }
    delete F().piles[id];
    marquer(); annonce.textContent = 'Pile défaite : les widgets sont revenus sur la page.';
    return true;
  }

  // Réglages d'une pile façon iPadOS : vignettes réordonnables (glisser ou flèches), « − », rotation intelligente, ajouter, dépiler, supprimer.
  // Tout s'applique tout de suite.
  function panneauPile(p, id) {
    const pile = F().piles[id], it = F().pages[p].elements.find((x) => x.type === 'pile' && x.id === id);
    if (!pile || !it) return;
    const zone = retourPanneau();
    const annonce = el('p', { classe: 'panneau-message neutre', role: 'status' });
    const liste = el('ul', { classe: 'liste-pile', 'aria-label': 'Widgets de la pile, du premier au dernier' });
    const nom = el('input', { type: 'text', maxlength: 40, value: pile.label, 'aria-label': 'Nom de la pile',
      onchange: () => { pile.label = nom.value.trim() || 'Pile'; nom.value = pile.label; marquer(); } });
    const secondes = optionsChoix(['5', '10', '20', '30', '60'], String(pile.secondes || 10), (v) => v + ' secondes');
    const apres = (texte) => { marquer(); redessiner(); dessiner(); annonce.textContent = texte; };

    // Un widget quitte la pile : il revient seul sur la page (garde) ou disparaît (supprime). Une pile d'un seul widget se défait.
    function quitterPile(m, garde) {
      const w = F().widgets[m];
      let place = null;
      if (garde) {
        place = placeDansCategorie(p, it.w, it.h);
        if (!place) { zone.textContent = 'Pas de place pour ce widget sur les pages : libérez de la place ou supprimez-le.'; return; }
      }
      pile.widgets = pile.widgets.filter((x) => x !== m);
      if (garde) F().pages[place.q].elements.push({ type: 'widget', id: m, ...place.pos, w: it.w, h: it.h });
      else {
        delete F().widgets[m];
        if (F().reglages?.aujourdhui) F().reglages.aujourdhui = F().reglages.aujourdhui.filter((x) => x !== m);
      }
      const texte = garde ? `« ${w.label} » est revenu sur la page ${place.q + 1}.` : `« ${w.label} » est supprimé.`;
      if (pile.widgets.length < 2) {
        const reste = pile.widgets[0];
        F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it);
        F().pages[p].elements.push({ type: 'widget', id: reste, col: it.col, lig: it.lig, w: it.w, h: it.h });
        delete F().piles[id]; marquer(); redessiner(); annonce.textContent = texte + ' La pile est défaite.'; fermerPanneau(); return;
      }
      zone.textContent = ''; apres(texte);
    }
    function deplacer(i, j, rendreFocus = true) {
      if (j < 0 || j >= pile.widgets.length || i === j) return;
      const [m] = pile.widgets.splice(i, 1);
      pile.widgets.splice(j, 0, m);
      apres(`« ${F().widgets[m].label} » en position ${j + 1} sur ${pile.widgets.length}.`);
      if (rendreFocus) liste.children[j]?.querySelector('.poignee-pile')?.focus({ preventScroll: true });
    }
    function demanderRetrait(m, ligne) {
      const w = F().widgets[m];
      ligne.replaceChildren(el('span', { classe: 'retrait-texte', texte: `Retirer « ${w.label} » de la pile ?` }),
        el('span', { classe: 'retrait-actions' },
          el('button', { type: 'button', texte: 'Remettre sur la page', onclick: () => quitterPile(m, true) }),
          el('button', { type: 'button', classe: 'danger', texte: 'Supprimer le widget', onclick: () => quitterPile(m, false) }),
          el('button', { type: 'button', texte: 'Annuler', onclick: () => dessiner() })));
      ligne.classList.add('en-retrait');
      ligne.querySelector('button')?.focus({ preventScroll: true });
    }
    // Glisser une vignette par sa poignée : la ligne suit le pointeur, les autres s'écartent, le dépôt enregistre l'ordre.
    function glisserLigne(e, i, ligne) {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      const poignee = e.currentTarget, lignes = [...liste.children], hauteurs = lignes.map((n) => n.getBoundingClientRect());
      const y0 = e.clientY; let cible = i;
      try { poignee.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché : le glisser continue sans capture */ }
      ligne.classList.add('souleve');
      const bouger = (ev) => {
        const dy = ev.clientY - y0;
        ligne.style.setProperty('--decal', dy + 'px');
        const centre = hauteurs[i].top + hauteurs[i].height / 2 + dy;
        cible = Math.max(0, Math.min(lignes.length - 1, hauteurs.findIndex((r, k) => k === lignes.length - 1 || centre < r.top + r.height)));
        lignes.forEach((n, k) => {
          if (k === i) return;
          const decale = i < cible ? (k > i && k <= cible ? -1 : 0) : (k >= cible && k < i ? 1 : 0);
          n.style.setProperty('--decal', decale * hauteurs[i].height + 'px');
        });
      };
      const fin = (ev) => {
        poignee.removeEventListener('pointermove', bouger);
        poignee.removeEventListener('pointerup', fin); poignee.removeEventListener('pointercancel', fin);
        for (const n of lignes) n.style.removeProperty('--decal');
        ligne.classList.remove('souleve');
        if (ev.type === 'pointerup') deplacer(i, cible, false); else dessiner();
      };
      poignee.addEventListener('pointermove', bouger);
      poignee.addEventListener('pointerup', fin); poignee.addEventListener('pointercancel', fin);
    }
    function dessiner() {
      liste.replaceChildren(...pile.widgets.map((m, i) => {
        const w = F().widgets[m], label = w?.label || m;
        const ligne = el('li', { classe: 'ligne-vignette' });
        ligne.append(
          el('button', { type: 'button', classe: 'moins-pile', 'aria-label': 'Retirer ' + label, onclick: () => demanderRetrait(m, ligne), texte: '−' }),
          w ? vignetteWidget(w, null) : el('span', { texte: label }),
          el('button', { type: 'button', classe: 'poignee-pile', 'aria-label': `Réordonner ${label} (position ${i + 1} sur ${pile.widgets.length}) : flèches haut et bas`,
            title: 'Glisser ou flèches haut et bas',
            onpointerdown: (e) => glisserLigne(e, i, ligne),
            onkeydown: (e) => {
              const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
              if (delta) { e.preventDefault(); deplacer(i, i + delta); }
            } }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M5 8h14M5 12h14M5 16h14' }))));
        return ligne;
      }));
    }
    dessiner();
    const rotation = interrupteur(pile.auto === true, (actif) => {
      pile.auto = actif; marquer(); redessiner();
      annonce.textContent = actif ? 'Rotation intelligente activée.' : 'Rotation intelligente désactivée.';
    });
    const tailles = segmente('Taille de la pile', optionsTailles(taillesDe('pile', id, it)),
      `${it.w}×${it.h}`, (v) => {
        const [w, h] = v.split('×').map(Number);
        if (w === it.w && h === it.h) return;
        const pos = placeRedim(p, it, w, h);
        if (!pos) { zone.textContent = 'Pas de place pour cette taille.'; return; }
        zone.textContent = ''; Object.assign(it, { w, h }, pos); marquer(); redessiner(); annonce.textContent = 'Taille : ' + libelleTaille(w, h) + '.';
      });
    // Suggestions de widgets (sobre) : jusqu'à trois widgets de la même page qui ont déjà la taille de la pile, ajoutables d'un geste.
    // Pas de commutateur « Oui / Non » comme sur iPadOS : le portail ne calcule rien en arrière-plan, la liste se déduit de la page (voir docs/DECISIONS.md).
    const suggestions = F().pages[p].elements.filter((e) => e.type === 'widget' && F().widgets[e.id] && empilagePossible(F(), e, it, p)).slice(0, 3);
    const zoneSuggestions = suggestions.length ? section('Suggestions de widgets',
      el('div', { classe: 'vignettes-empile', role: 'group', 'aria-label': 'Widgets suggérés pour la pile' }, suggestions.map((e) =>
        el('button', { type: 'button', classe: 'vignette-bouton', 'aria-label': 'Ajouter ' + F().widgets[e.id].label + ' à la pile', onclick: () => {
          empilerSur({ t: 'pile', id }, p, p, 'widget', e.id, false, e);
          annonce.textContent = 'Widget ajouté à la pile.';
          redessiner(); panneauPile(p, id);
        } }, vignetteWidget(F().widgets[e.id], e)))),
      el('p', { classe: 'panneau-aide', texte: 'Widgets de cette page qui ont déjà la taille de la pile.' })) : null;
    ouvrirPour('Modifier la pile', ancreElement(p, 'pile', id), section(null, champ('Nom', nom)),
      section('Widgets de la pile', liste), annonce, zone,
      section(null, bouton('Ajouter un widget', () => panneauAjouterALaPile(p, it))),
      zoneSuggestions,
      section(null, bascule('Rotation intelligente', rotation),
        el('p', { classe: 'panneau-aide', texte: 'Fait défiler les widgets seuls, à intervalle régulier.' }),
        champChoix('Toutes les', secondes, undefined, () => { pile.secondes = Number(secondes.value); marquer(); redessiner(); })),
      section('Taille', tailles),
      section(null, bouton('Dépiler', () => { if (depiler(p, id)) { redessiner(); fermerPanneau(); } })),
      section(null, bouton('Supprimer la pile', () => { retirerPlacement({ p, type: 'pile', id }); fermerPanneau(); }, 'danger')));
  }

  // ---------- Variantes (application immédiate) ----------
  // Change la configuration de variante d'un widget et, au besoin, sa taille.
  // Renvoie un message d'erreur, ou '' si tout est appliqué. `pile` : élément de pile qui porte le widget (taille imposée).
  function changerVariante(p, it, wid, vid, pile = null) {
    const widget = F().widgets[wid], liste = variantesDuWidget(widget), choix = liste?.options.find((o) => o.id === vid);
    const suite = choix && configPourVariante(widget, vid);
    if (!suite) return 'Cette variante n’existe pas pour ce widget.';
    if (vid === liste.actuelle) return '';
    const cadre = pile || it;
    let taille = [cadre.w, cadre.h];
    if (pile) {
      if (!choix.tailles.some(([w, h]) => w === pile.w && h === pile.h)) return 'Cette variante n’existe pas dans la taille de la pile.';
    } else taille = tailleAdaptee(choix.tailles, it, GRILLE.cols);
    if (!taille) return 'Aucune taille de cette variante ne tient sur cet écran.';
    let pos = null;
    if (!pile && (taille[0] !== it.w || taille[1] !== it.h)) {
      pos = placeRedim(p, it, taille[0], taille[1]);
      if (!pos) return 'Pas assez de place sur cette page pour la taille de cette variante.';
    }
    const ancienNom = liste.options.find((o) => o.id === liste.actuelle)?.nom;
    if (widget.label === ancienNom) widget.label = choix.nom;
    widget.type = suite.type; widget.config = suite.config;
    if (pos) Object.assign(it, { w: taille[0], h: taille[1] }, pos);
    marquer();
    return '';
  }
  // Rangée « Variante » en tête du panneau : un bouton par variante, la variante actuelle cochée.
  function rangeeVariantes(p, it, type, wid, dansPile) {
    const liste = type === 'widget' ? variantesDuWidget(F().widgets[wid]) : null;
    if (!liste || liste.options.length < 2) return null;
    const groupeBoutons = el('div', { classe: 'variantes-rapides', role: 'radiogroup', 'aria-label': 'Variante du widget' });
    for (const o of liste.options) {
      const permise = !dansPile || o.tailles.some(([w, h]) => w === dansPile.w && h === dansPile.h);
      groupeBoutons.append(el('button', { type: 'button', role: 'radio', 'aria-checked': String(o.id === liste.actuelle),
        disabled: permise ? null : true, title: permise ? o.nom : 'Indisponible dans cette taille de pile', texte: o.nom,
        onclick: () => {
          const erreur = changerVariante(p, it, wid, o.id, dansPile);
          if (erreur) { msg.textContent = erreur; return; }
          annonce.textContent = 'Variante : ' + o.nom + '.';
          redessiner();
          panneauElement(p, type, wid, dansPile);
          panneau.querySelector('.variantes-rapides [aria-checked="true"]')?.focus({ preventScroll: true });
        } }));
    }
    return section('Variante', groupeBoutons);
  }

  function panneauElement(p, type, id, dansPile = null) {
    if (type === 'app') return panneauApp(p, id);
    if (type === 'systeme') { if (id === 'reglages') etat.fenetre.ouvrir(); return; }
    const it = dansPile || F().pages[p].elements.find((x) => x.type === type && x.id === id);
    if (type === 'pile') return panneauPile(p, id);
    const objet = type === 'widget' ? F().widgets[id] : F().dossiers[id];
    const nom = el('input', { type: 'text', maxlength: 60, value: objet.label });
    const contenu = [champ('Nom', nom)];
    let extra = () => {};
    let choixVariante = null, validerConfiguration = () => '';
    if (type === 'widget' && objet.type === 'actualites' && objet.config.variante === 'sujet') {
      const choix = el('select', { disabled: true }, el('option', { texte: 'Chargement…' }));
      contenu.push(champ('Sujet ou chaîne', choix));
      void jsonGet('/admin/api/prive/actualites/articles').then(data => {
        const liste = sujetsActualites(data);
        choix.replaceChildren(...liste.map(([value, texte]) => el('option', { value, texte })));
        if (!liste.length) choix.append(el('option', { texte: 'Aucun sujet' }));
        else {
          choix.disabled = false;
          if (liste.some(([id]) => id === objet.config.sujet)) choix.value = objet.config.sujet;
        }
      }).catch(() => choix.replaceChildren(el('option', { texte: 'Sujets indisponibles' })));
      extra = () => { if (!choix.disabled) objet.config = { ...objet.config, sujet: choix.value }; };
    }
    if (type === 'widget' && objet.type === 'meteo') {
      const ville = el('input', { type: 'text', value: objet.config.ville }), lat = el('input', { type: 'number', step: 'any', value: objet.config.lat }), lon = el('input', { type: 'number', step: 'any', value: objet.config.lon });
      contenu.push(champ('Ville', ville), champ('Latitude', lat), champ('Longitude', lon));
      extra = () => {
        objet.config = { ville: ville.value.trim(), lat: Number(lat.value), lon: Number(lon.value),
          ...(choixVariante.value ? { variante: choixVariante.value } : {}) };
      };
    }
    if (type === 'widget' && objet.type === 'prive-conteneur') {
      const noms = [...new Set([...etat.conteneursConnus, objet.config.conteneur])].sort();
      const ctn = optionsChoix(noms, objet.config.conteneur, (v) => v);
      const api_ = optionsChoix(['', ...SERVICES], objet.config.service || '', (v) => (v === '' ? 'Aucune (CPU, RAM, RX, TX seulement)' : ({ beszel: 'Beszel Hub', cloudflared: 'Tunnel Cloudflare', homeassistant: 'Home Assistant', crossseed: 'Cross-seed' })[v] || v));
      const reseau = optionsChoix(['cumul', 'debit'], modeReseauWidget(objet.config), (v) => (v === 'cumul' ? 'Cumul depuis le démarrage (comme Homepage)' : 'Débit instantané (Ko/s)'));
      contenu.push(champChoix('Conteneur', ctn), champChoix('API du service (infos supplémentaires)', api_), champChoix('RX / TX', reseau),
        el('p', { classe: 'muet', texte: 'Avec une API, le widget affiche en plus les mêmes informations que Homepage. Les clés restent sur le serveur : on choisit le service ici, on ne tape jamais de clé dans la page.' }));
      extra = () => { objet.config = { conteneur: ctn.value, ...(api_.value ? { service: api_.value } : {}),
        ...(reseau.value === 'debit' || api_.value === 'sonarr' ? { reseau: reseau.value } : {}) }; };
    }
    if (type === 'widget' && ['prive-conteneur', 'prive-catalogue'].includes(objet.type)) {
      const { conteneur, service } = objet.config;
      const catalogue = objet.type === 'prive-catalogue';
      if (conteneur && service && !serviceSansDocker(service) && (catalogue || !SERVICES_DOCKER_SEUL.includes(service))) {
        const mesures = optionsChoix(Object.keys(MESURES_WIDGET), objet.config.mesures ?? MESURES_WIDGET_DEFAUT, (v) => MESURES_WIDGET[v]);
        contenu.push(champChoix('Mesures affichées', mesures));
        const appliquer = extra;
        extra = () => {
          appliquer();
          if (objet.config.service && !serviceSansDocker(objet.config.service)
              && (catalogue || !SERVICES_DOCKER_SEUL.includes(objet.config.service))) objet.config = { ...objet.config, mesures: mesures.value };
        };
      }
    }
    if (type === 'widget' && objet.type === 'disques') {
      const src = optionsChoix(['nexus', 'synology', 'smart'], objet.config.source || 'nexus', (v) => ({ nexus: 'Serveur', synology: 'Synology', smart: 'Santé SMART' })[v]);
      contenu.push(champChoix('Baie', src));
      extra = () => { objet.config = { source: src.value, ...(objet.config.variante ? { variante: src.value } : {}) }; };
    }
    if (type === 'widget' && Object.hasOwn(TAILLES_AUTORISEES, objet.type) && objet.type.startsWith('prive-stats-')) {
      const periodes = optionsChoix(['24h', '7j', '30j'], objet.config.fenetre || '24h', (v) => ({ '24h': '24 heures', '7j': '7 jours', '30j': '30 jours' })[v]);
      contenu.push(champChoix('Période affichée', periodes));
      extra = () => { objet.config = { fenetre: periodes.value }; };
    }
    if (type === 'dossier') {
      const coches = Object.entries(F().apps).map(([k, a]) => { const c = el('input', { type: 'checkbox', checked: objet.enfants.includes(k) ? true : null }); c.dataset.app = k; return el('label', { classe: 'case' }, c, el('span', { texte: a.label })); });
      contenu.push(section('Contenu du dossier', el('div', { classe: 'coches' }, coches))); extra = () => { objet.enfants = [...panneau.querySelectorAll('input[data-app]')].filter((c) => c.checked).map((c) => c.dataset.app); };
    }
    let taille = null, actualiserTailles = () => {};
    if (type === 'widget' && ['horloge', 'meteo'].includes(objet.type)) {
      choixVariante = { value: objet.config.variante ?? '' };   // la variante se change par la rangée « Variante » (application immédiate)
      const rangeesFuseaux = el('div');
      const styles = { analogique: 'Cadran', numerique: 'Numérique', ville: 'Heure d’une ville' };
      const choixStyle = optionsChoix(Object.keys(styles), objet.config.style ?? 'analogique', (style) => styles[style]);
      let selectionFuseaux = [];
      function afficherFuseaux() {
        if (objet.type !== 'horloge') return;
        const v = choixVariante.value;
        const mondiale = v === 'mondiale', simple = !mondiale && choixStyle.value !== 'ville';
        const iana = Intl.supportedValuesOf('timeZone');
        const fuseaux = simple ? ['', 'UTC', ...iana] : iana;
        const valeurs = mondiale ? [...(objet.config.fuseaux ?? VILLES_DEFAUT)]
          : [selectionFuseaux[0]?.value ?? objet.config.fuseau ?? (simple ? '' : FUSEAU_DEFAUT)];
        if (mondiale && valeurs.length === 3) valeurs.push('');
        selectionFuseaux = valeurs.map((f, i) => optionsChoix(i === 3 ? ['', ...fuseaux] : fuseaux,
          fuseaux.includes(f) ? f : i === 3 ? '' : FUSEAU_DEFAUT,
          (z) => z ? (z === 'UTC' ? z : `${villeDuFuseau(z)} · ${z}`) : simple ? 'Fuseau du portail' : 'Aucune'));
        rangeesFuseaux.replaceChildren(...selectionFuseaux.map((c, i) =>
          champChoix(mondiale ? (i === 3 ? 'Ville 4 (facultatif)' : 'Ville ' + (i + 1)) : 'Fuseau horaire', c, { recherche: true })));
      }
      if (objet.type === 'horloge') {
        if (choixVariante.value !== 'mondiale') contenu.push(champChoix('Style', choixStyle, { recherche: false }, afficherFuseaux));
        contenu.push(rangeesFuseaux);
        afficherFuseaux();
        validerConfiguration = () => {
          const villes = selectionFuseaux.map((c) => c.value).filter(Boolean);
          return new Set(villes).size < villes.length ? 'Choisissez des villes différentes.' : '';
        };
        extra = () => {
          const variante = choixVariante.value;
          const villes = selectionFuseaux.map((c) => c.value).filter(Boolean);
          const { fuseau, fuseaux, ...reste } = objet.config;
          objet.config = variante === 'mondiale' ? { ...reste, fuseaux: villes }
            : { ...reste, style: choixStyle.value, ...(villes.length ? { fuseau: villes[0] } : {}) };
        };
      }
    }
    if (type === 'widget' && !dansPile) {
      taille = { value: `${it.w}×${it.h}` };
      const zoneTailles = el('div');
      actualiserTailles = () => {
        // Seuls l'horloge et la météo portent leur choix dans choixVariante ; les autres gardent la variante enregistrée.
        const v = varianteWidget(objet.type, choixVariante ? choixVariante.value : objet.config.variante);
        const formats = v ? v.tailles.filter(([w, h]) => w <= GRILLE.cols && h <= GRILLE.lignes)
          : taillesWidget({ ...objet, config: { ...objet.config, variante: undefined } }, it);
        const options = optionsTailles(formats);
        // Sans taille valide, on prend la taille par défaut de la famille (la première de sa liste), pas la plus petite.
        if (!options.some(([cle]) => cle === taille.value)) taille.value = formats[0].join('×');
        zoneTailles.replaceChildren(...(options.length > 1 ? [section('Taille', segmente('Taille du widget', options, taille.value,
          (v) => { taille.value = v; }))] : choixVariante ? [section('Taille', el('p', { classe: 'muet taille-seule' }, options[0][2], options[0][1]))] : []));
      };
      actualiserTailles();
      if (choixVariante || zoneTailles.childElementCount) contenu.push(zoneTailles);
    }
    let selApp = null;
    // Les statistiques privées n'acceptent que leur période dans config ; aucune app au clic.
    if (type === 'widget' && !['meteo', 'prive-camera', 'prive-lumieres'].includes(objet.type) && !objet.type.startsWith('prive-stats-')) {
      selApp = optionsChoix(['', 'aucune', ...Object.keys(F().apps)], objet.config.app || '', (v) => (v === '' ? 'Automatique' : v === 'aucune' ? 'Rien (ne pas ouvrir)' : F().apps[v].label));
      contenu.push(champChoix('Ouvre au clic', selApp, {
        recherche: true, description: (id) => id === '' ? { court: 'Auto' } : id === 'aucune' ? { court: 'Rien' } : { icone: F().apps[id].icone },
      }));
    }
    if (type === 'widget' && !dansPile && compatiblesEmpilage(p, it).length) contenu.push(section(null, bouton('Empiler avec…', () => panneauEmpiler(p, it))));
    const idxVisibles = destinationsVisibles(p, type, id);
    const page = optionsChoix(idxVisibles.map(String), String(p), (v) => libellePage(Number(v)));
    if (!dansPile) contenu.push(champChoix('Déplacer vers', page));
    const zone = retourPanneau();
    const champs = contenu.filter((n) => n.matches('label.champ, .panneau-choix'));
    const groupes = contenu.filter((n) => !n.matches('label.champ, .panneau-choix'));
    ouvrirPour(type === 'widget' ? 'Modifier le widget' : 'Dossier', ancreElement(p, dansPile ? 'pile' : type, dansPile?.id || id), rangeeVariantes(p, it, type, id, dansPile), section('Réglages', ...champs), ...groupes, zone,
      bouton('Appliquer', () => {
        const erreur = validerConfiguration();
        if (erreur) { zone.textContent = erreur; return; }
        const cible = Number(page.value);
        if (type === 'widget' && widgetExigePrive(objet) && !F().pages[cible].prive) { zone.textContent = 'Ce widget est réservé aux pages privées.'; return; }
        // En cas de refus de placement, le panneau conserve les références du modèle.
        const sauve = { label: objet.label, ...(type === 'dossier' ? { enfants: objet.enfants } : { config: objet.config }) };
        objet.label = nom.value.trim() || objet.label; extra();
        if (type === 'dossier' && objet.enfants.length === 0) {                         // comme sur iPad : un dossier vidé disparaît tout seul
          delete F().dossiers[id];
          for (const pg of F().pages) pg.elements = pg.elements.filter((x) => !(x.type === 'dossier' && x.id === id));
          marquer(); redessiner(); annonce.textContent = 'Dossier vide supprimé.'; fermerPanneau(); return;
        }
        if (selApp) { if (selApp.value) objet.config = { ...objet.config, app: selApp.value }; else { objet.config = { ...objet.config }; delete objet.config.app; } }
        if (dansPile) { marquer(); redessiner(); fermerPanneau(); return; }
        const [w, h] = taille ? taille.value.split('×').map(Number) : [it.w, it.h];   // taille choisie dans le panneau (conteneur : parmi les tailles permises)
        if (cible === p && w === it.w && h === it.h) { marquer(); redessiner(); fermerPanneau(); return; }
        const anciennesDimensions = { w: it.w, h: it.h };
        Object.assign(it, { w, h });
        const plan = cible === p
          ? planifier(it, p, cible, it.col, it.lig) || placementAutomatique(it, p, cible)
          : placementAutomatique(it, p, cible);
        if (!plan) {
          Object.assign(it, anciennesDimensions);
          Object.assign(objet, sauve);
          zone.textContent = 'Pas de place à cet endroit.';
          return;
        }
        marquer(); appliquerPoussee(plan, it, p, cible);
        const arrivee = F().pages[cible];
        if (cible !== p) supprimerPageSiVide(p);
        redessiner(arrivee.id); feuille.fermer(true);
        ancreElement(F().pages.indexOf(arrivee), type, id)?.focus({ preventScroll: true });
      }, 'principal'),
      !dansPile && section('Retirer', bouton('Retirer de la page', () => { F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it); marquer(); redessiner(); fermerPanneau(); }, 'danger')));
  }

  return { formApp, panneauApp, panneauEmpiler, panneauAjouterALaPile, depiler, changerVariante, panneauElement };
}
