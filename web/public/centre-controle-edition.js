// Mode modification du Centre de contrôle (maquette validée le 8 décembre 2026, fidèle à iPadOS 26).
// Entrée : appui long sur une tuile ou sur le fond, clic droit, ou le bouton « + ». En modification : « − » retire,
// la poignée du coin change la taille, on glisse pour réorganiser (ou Espace, flèches, Espace au clavier), « + » ouvre
// la feuille d'ajout par catégories. « OK » garde la disposition pour cet appareil, « Annuler » et Échap reviennent.
// Le contenu des tuiles reste inerte pendant la modification : aucune commande ne part par erreur.
import { el, svg } from './dom.js';
import { CATALOGUE, deplacerTuile, libelleTaille, memeDisposition, tailleSuivante } from './centre-controle-disposition.js';

const APPUI_LONG = 500;      // ms, comme l'appui long des pièces de Maison
const SEUIL_APPUI = 8;       // px de tolérance pendant l'appui long
const SEUIL_GLISSE = 6;      // px avant qu'un appui devienne un glissement
const calme = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
const pictoPlus = () => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M12 5v14M5 12h14' }));
// Déplacement d'un nœud déjà dans la grille avant `ref` (garde son état) ; un nœud neuf, ou Safari sans moveBefore,
// passe par insertBefore (moveBefore refuse un nœud hors du document).
const inserer = (parent, noeud, ref) => (noeud.parentNode === parent && 'moveBefore' in parent
  ? parent.moveBefore(noeud, ref) : parent.insertBefore(noeud, ref));

export function installerEdition({ instance, panneau, zone, rendre, disponibles, affichees, defaut, enregistrer, colonnes, apres, pictogramme }) {
  let edition = null;      // { tuiles: [{ cle, taille }], avant } pendant la modification
  let saisie = null;       // déplacement au clavier : { cle, origine }
  let glisse = null;       // déplacement au doigt ou à la souris
  let appui = null;        // appui long en attente (hors modification)
  let silenceFlou = false; // pendant une remise en ordre, une perte de focus ne pose pas la tuile saisie

  const annonce = el('p', { classe: 'sr-only', role: 'status' });
  const dire = (texte) => { annonce.textContent = ''; setTimeout(() => { annonce.textContent = texte; }, 60); };
  const plus = el('button', { type: 'button', classe: 'cc-plus verre-reflet', 'aria-label': 'Personnaliser le Centre de contrôle',
    title: 'Personnaliser', onclick: () => { entrer(); ouvrirFeuille(); } }, pictoPlus());
  const bouton = (texte, classe, action) => el('button', { type: 'button', classe: `${classe} verre-reflet`, texte, hidden: true, onclick: action });
  const retablir = bouton('Rétablir', 'cc-retablir', () => {
    changer(() => { edition.tuiles = defaut().map(({ cle, taille }) => ({ cle, taille })); });
    dire('Disposition par défaut rétablie. OK pour la garder, Annuler pour revenir.');
  });
  retablir.setAttribute('aria-label', 'Rétablir la disposition par défaut');
  const annuler = bouton('Annuler', 'cc-annuler', () => sortir(false));
  const ok = bouton('OK', 'cc-ok', () => sortir(true));
  const barre = el('div', { classe: 'cc-barre' }, plus, el('div', { classe: 'cc-barre-fin' }, retablir, annuler, ok), annonce);

  // ---------- Feuille d'ajout ----------
  const recherche = el('input', { type: 'search', classe: 'cc-recherche', maxlength: '40', placeholder: 'Rechercher',
    'aria-label': 'Rechercher une commande', autocomplete: 'off', oninput: () => lister() });
  const liste = el('div', { classe: 'cc-liste' });
  const feuille = el('dialog', { classe: 'cc-feuille', 'aria-labelledby': 'cc-feuille-titre', closedby: 'any' },
    el('header', {}, el('h2', { id: 'cc-feuille-titre', texte: 'Ajouter des commandes' }),
      el('button', { type: 'button', classe: 'cc-fermer verre-reflet', texte: 'OK', onclick: () => feuille.close() })),
    recherche, liste);
  feuille.addEventListener('close', () => plus.focus({ preventScroll: true }));
  function lister() {
    const q = recherche.value.trim().toLocaleLowerCase('fr-FR');
    const presentes = new Set(edition?.tuiles.map((t) => t.cle));
    const choix = disponibles().map((t) => t.cle).filter((cle) => !q || CATALOGUE[cle].nom.toLocaleLowerCase('fr-FR').includes(q));
    const categories = [...new Set(Object.values(CATALOGUE).map((f) => f.categorie))].filter((c) => choix.some((cle) => CATALOGUE[cle].categorie === c));
    liste.replaceChildren(...(categories.length ? categories.flatMap((categorie) => [el('h3', { texte: categorie }),
      ...choix.filter((cle) => CATALOGUE[cle].categorie === categorie).map((cle) => {
        const f = CATALOGUE[cle], deja = presentes.has(cle);
        return el('div', { classe: 'cc-ligne' }, el('span', { classe: 'cc-pastille' }, pictogramme(cle)),
          el('span', { classe: 'cc-textes' }, el('strong', { texte: f.nom }), el('small', { texte: f.tailles.map(libelleTaille).join(', ') })),
          el('button', { type: 'button', classe: 'cc-ajouter', disabled: deja, 'data-ajout': cle, texte: deja ? 'Déjà là' : 'Ajouter',
            'aria-label': deja ? `${f.nom}, déjà dans le Centre` : `Ajouter ${f.nom}`, onclick: () => ajouter(cle) }));
      })]) : [el('p', { classe: 'cc-vide', texte: 'Aucune commande ne correspond.' })]));
  }
  function ouvrirFeuille() {
    if (!edition || feuille.open) return;
    recherche.value = '';
    lister();
    feuille.showModal();
  }
  function ajouter(cle) {
    if (!edition || edition.tuiles.some((t) => t.cle === cle)) return;
    changer(() => { edition.tuiles.push({ cle, taille: CATALOGUE[cle].tailles[0] }); });
    lister();
    liste.querySelector(`[data-ajout="${cle}"]`)?.focus();
    dire(`${CATALOGUE[cle].nom} ajouté en fin de grille.`);
  }

  // ---------- Entrée et sortie ----------
  function entrer() {
    if (edition) return;
    const tuiles = affichees().map(({ cle, taille }) => ({ cle, taille }));
    edition = { tuiles, avant: tuiles.map((t) => ({ ...t })) };
    instance.classList.add('cc-edition');
    for (const b of [retablir, annuler, ok]) b.hidden = false;
    plus.setAttribute('aria-label', 'Ajouter des commandes');
    zone.setAttribute('role', 'list');
    zone.setAttribute('aria-label', 'Commandes du Centre de contrôle');
    zone.replaceChildren();
    synchroniser();
    dire('Mode modification. Glissez une commande pour la déplacer, « − » pour la retirer, OK pour terminer.');
  }
  function sortir(garder) {
    if (!edition) return;
    if (garder) {
      const liste = edition.tuiles;
      // Identique au défaut : on efface la personnalisation, l'ordre suivra encore les modules activés plus tard.
      enregistrer(memeDisposition(liste, defaut()) ? null : liste);
    }
    edition = null; saisie = null; arreterGlisse(true);
    if (feuille.open) feuille.close();
    instance.classList.remove('cc-edition');
    for (const b of [retablir, annuler, ok]) b.hidden = true;
    plus.setAttribute('aria-label', 'Personnaliser le Centre de contrôle');
    zone.removeAttribute('role'); zone.removeAttribute('aria-label');
    apres();
    plus.focus({ preventScroll: true });
    dire(garder ? 'Disposition enregistrée sur cet appareil.' : 'Modifications annulées.');
  }

  // ---------- Grille en modification ----------
  function caseDe(t) {
    const f = CATALOGUE[t.cle];
    const tuile = rendre(t);
    if (!tuile) return null;
    tuile.inert = true;
    const suivante = tailleSuivante(t.cle, t.taille);
    return el('div', { classe: `cc-case cc-${t.taille}`, role: 'listitem', tabindex: '0', 'data-cle': t.cle, 'data-taille': t.taille,
      'aria-label': `${f.nom}, ${libelleTaille(t.taille)}. Espace pour déplacer, Suppr pour retirer` }, tuile,
    el('button', { type: 'button', classe: 'cc-moins', 'aria-label': `Retirer ${f.nom}`, onclick: () => retirer(t.cle) }, el('span', { 'aria-hidden': 'true', texte: '−' })),
    suivante === t.taille ? null : el('button', { type: 'button', classe: 'cc-poignee',
      'aria-label': `Taille de ${f.nom} : ${libelleTaille(t.taille)}. Passer en ${libelleTaille(suivante)}`, onclick: () => redimensionner(t.cle) }));
  }
  const caseCle = (cle) => zone.querySelector(`.cc-case[data-cle="${CSS.escape(cle)}"]`);
  // Accorde le DOM à edition.tuiles en gardant les nœuds existants (focus et état conservés), puis anime les écarts.
  function synchroniser() {
    const presentes = new Map(disponibles().map((t) => [t.cle, t]));
    edition.tuiles = edition.tuiles.filter((t) => presentes.has(t.cle));
    const focus = zone.contains(document.activeElement) ? document.activeElement : null;
    silenceFlou = true;
    // Une tuile qui change de taille est redessinée ; les autres gardent leur nœud.
    const voulus = edition.tuiles.map((t) => {
      const ancien = caseCle(t.cle);
      return ancien?.dataset.taille === t.taille ? ancien : caseDe({ ...presentes.get(t.cle), taille: t.taille });
    }).filter(Boolean);
    for (const n of [...zone.children]) if (!voulus.includes(n)) n.remove();
    voulus.forEach((n, i) => { const ref = zone.children[i] ?? null; if (ref !== n) inserer(zone, n, ref); });
    if (focus?.isConnected && document.activeElement !== focus) focus.focus({ preventScroll: true });
    silenceFlou = false;
  }
  function changer(miseAJour, { sauf = null } = {}) {
    const avant = new Map([...zone.children].map((n) => [n.dataset.cle, n.getBoundingClientRect()]));
    miseAJour();
    synchroniser();
    if (calme()) return;
    for (const n of zone.children) {
      const a = avant.get(n.dataset.cle);
      if (!a || n.dataset.cle === sauf) continue;
      const b = n.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
      if (dx || dy) n.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
  }
  function retirer(cle) {
    const i = edition.tuiles.findIndex((t) => t.cle === cle);
    if (i < 0) return;
    changer(() => { edition.tuiles.splice(i, 1); });
    const voisin = zone.children[Math.min(i, zone.children.length - 1)];
    (voisin ?? plus).focus({ preventScroll: true });
    dire(`${CATALOGUE[cle].nom} retiré.`);
  }
  function redimensionner(cle) {
    const t = edition.tuiles.find((x) => x.cle === cle);
    if (!t) return;
    changer(() => { t.taille = tailleSuivante(cle, t.taille); });
    caseCle(cle)?.querySelector('.cc-poignee')?.focus({ preventScroll: true });
    dire(`${CATALOGUE[cle].nom} : ${libelleTaille(t.taille)}.`);
  }
  const position = (cle) => edition.tuiles.findIndex((t) => t.cle === cle);
  function deplacer(cle, vers, { sauf = null } = {}) {
    const de = position(cle);
    if (de < 0 || vers === de) return false;
    changer(() => { edition.tuiles = deplacerTuile(edition.tuiles, de, vers); }, { sauf });
    return true;
  }

  // ---------- Clavier : Espace saisit, flèches déplacent, Espace pose, Échap annule ----------
  zone.addEventListener('keydown', (e) => {
    const c = e.target.closest?.('.cc-case');
    if (!edition || !c || e.target !== c) return;
    const cle = c.dataset.cle, nom = CATALOGUE[cle].nom;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (saisie) { saisie = null; c.removeAttribute('data-saisie'); dire(`${nom} posé, position ${position(cle) + 1} sur ${edition.tuiles.length}.`); }
      else { saisie = { cle, origine: edition.tuiles.map((t) => ({ ...t })) }; c.dataset.saisie = ''; dire(`${nom} saisi. Flèches pour déplacer, Espace pour poser, Échap pour annuler.`); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); saisie = null; retirer(cle); return; }
    if (!saisie) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      const origine = saisie.origine; saisie = null;
      changer(() => { edition.tuiles = origine; });
      caseCle(cle)?.focus({ preventScroll: true });
      dire('Déplacement annulé.');
      return;
    }
    const rangee = Math.max(1, colonnes() / 2);
    const pas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -rangee, ArrowDown: rangee }[e.key];
    if (!pas) return;
    e.preventDefault();
    const vers = Math.max(0, Math.min(edition.tuiles.length - 1, position(cle) + pas));
    if (deplacer(cle, vers)) {
      const m = caseCle(cle);
      m.dataset.saisie = '';
      m.focus({ preventScroll: true });
      m.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      dire(`${nom}, position ${vers + 1} sur ${edition.tuiles.length}.`);
    }
  });
  // La tuile saisie est posée quand elle perd le focus (sauf pendant son propre déplacement).
  zone.addEventListener('focusout', (e) => {
    if (!saisie || silenceFlou || !e.target.classList?.contains('cc-case') || e.target.dataset.cle !== saisie.cle) return;
    e.target.removeAttribute('data-saisie');
    saisie = null;
  });

  // ---------- Pointeur : appui long pour entrer, glisser pour réorganiser ----------
  const annulerAppui = () => { if (appui) { clearTimeout(appui.minuteur); appui.cible?.classList.remove('cc-appui'); appui = null; } };
  panneau.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    if (edition) {
      const c = e.target.closest('.cc-case');
      if (c && !e.target.closest('button') && !glisse) glisse = { id: e.pointerId, x: e.clientX, y: e.clientY, cle: c.dataset.cle, actif: false };
      return;
    }
    // Appui long au toucher ou au stylet (la souris a le clic droit et « + ») ; Maison garde son propre appui long.
    if (e.pointerType === 'mouse' || e.target.closest('.cc-barre, .cc-maison, .cc-feuille')) return;
    const cible = e.target.closest('.cc-tuile');
    appui = { id: e.pointerId, x: e.clientX, y: e.clientY, cible, minuteur: setTimeout(() => {
      appui?.cible?.classList.remove('cc-appui'); appui = null;
      entrer();
    }, APPUI_LONG) };
    cible?.classList.add('cc-appui');
  });
  panneau.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || e.target.closest('.cc-feuille')) return;
    e.preventDefault();
    annulerAppui();
    entrer();
  });
  function suivre(e) {
    if (appui && e.pointerId === appui.id && Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > SEUIL_APPUI) annulerAppui();
    if (!glisse || e.pointerId !== glisse.id) return;
    let c = caseCle(glisse.cle);
    if (!c) return;
    if (!glisse.actif) {
      if (Math.hypot(e.clientX - glisse.x, e.clientY - glisse.y) <= SEUIL_GLISSE) return;
      glisse.actif = true;
      glisse.origine = edition.tuiles.map((t) => ({ ...t }));
      c.classList.add('cc-souleve');
      zone.classList.add('cc-glisse');
      try { c.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    }
    // Destination : la case sous le doigt, lue dans la mise en page (pas sous la tuile soulevée).
    const sous = [...zone.children].find((n) => {
      if (n === c) return false;
      const r = n.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (sous && sous.dataset.cle !== glisse.cible) {
      glisse.cible = sous.dataset.cle;
      deplacer(glisse.cle, position(sous.dataset.cle), { sauf: glisse.cle });
      c = caseCle(glisse.cle);
      if (!c.hasPointerCapture?.(e.pointerId)) try { c.setPointerCapture(e.pointerId); } catch { /* relâché pendant le déplacement */ }
    } else if (!sous) glisse.cible = null;
    // La tuile suit le doigt depuis sa place actuelle dans la grille.
    c.style.translate = '0 0';
    const r = c.getBoundingClientRect();
    c.style.translate = `${e.clientX - glisse.x - (r.left - (glisse.gauche ??= r.left))}px ${e.clientY - glisse.y - (r.top - (glisse.haut ??= r.top))}px`;
  }
  function arreterGlisse(annule, e) {
    annulerAppui();
    if (!glisse || (e && e.pointerId !== glisse.id)) return;
    const { actif, cle, origine } = glisse;
    glisse = null;
    zone.classList.remove('cc-glisse');
    if (!actif || !edition) return;
    const c = caseCle(cle);
    const depart = c?.getBoundingClientRect();
    if (annule) changer(() => { edition.tuiles = origine; });
    const n = caseCle(cle);
    if (!n) return;
    n.classList.remove('cc-souleve');
    n.style.translate = '';
    const fin = n.getBoundingClientRect();
    if (!calme() && depart) n.animate([{ translate: `${depart.left - fin.left}px ${depart.top - fin.top}px` }, { translate: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    dire(annule ? 'Déplacement annulé.' : `${CATALOGUE[cle].nom}, position ${position(cle) + 1} sur ${edition.tuiles.length}.`);
  }
  // Écouteurs sur le document : la capture du pointeur est perdue quand la tuile change de place dans le DOM.
  const signal = new AbortController();
  document.addEventListener('pointermove', suivre, { signal: signal.signal });
  document.addEventListener('pointerup', (e) => arreterGlisse(false, e), { signal: signal.signal });
  document.addEventListener('pointercancel', (e) => arreterGlisse(true, e), { signal: signal.signal });
  instance.addEventListener('close', () => { signal.abort(); annulerAppui(); }, { once: true });
  // Échap : annule d'abord un glissement, puis la modification ; le panneau ne se ferme qu'en dehors de la modification.
  instance.addEventListener('cancel', (e) => {
    if (!edition) return;
    e.preventDefault();
    if (glisse?.actif) arreterGlisse(true);
    else sortir(false);
  });

  return {
    barre, feuille,
    active: () => Boolean(edition),
    dessiner: () => { if (edition && !glisse?.actif) synchroniser(); },
    entrer,
  };
}
