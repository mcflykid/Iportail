import { rubriquesActualites } from '../rubriques-widget.js';
import { RELEVE, sujetsActualites, ageEvenement, attendreListe, el, enteteWidget, etatWidget, iconeWidget, imageSiDisponible, lienSur, lireSource,
  marquerReleve, moduleDisponible, montrerEtat, remplirListe, surveillerSource } from '/app/socle.js';
import { EVENEMENT_AFFICHAGE, lireAffichage } from '../actualites-affichage.js';

export function monter(noeud, w, it) {
  const grand = it.h >= 4, enorme = it.h >= 6, petit = !(it.w >= 4);
  const nombre = enorme ? 10 : grand ? 6 : petit ? 1 : 3;
  const sujet = w.config?.variante === 'sujet';
  const double = grand && !enorme;
  let section = double ? '' : 'non-lus', donnees = null;
  const liste = el('ul', { classe: 'actu-liste' }), etat = etatWidget('actu-etat', 'chargement');
  if (!grand) {
    etat.classList.add('sr-only');
    attendreListe(liste, nombre, () => el('li', { classe: 'actu-attente', 'aria-hidden': 'true' },
      el('div', { classe: 'actu-lien' },
        el('span', { classe: 'actu-source', texte: ' ' }),
        el('span', { classe: 'actu-titre', texte: ' ' }))));
  }
  const onglets = grand ? el('div', { classe: 'actu-onglets', role: 'group', 'aria-label': 'Section' }) : null;
  const lecturePrivee = Boolean(it.pagePrivee && document.body.classList.contains('session-ouverte'));
  if (sujet && !lecturePrivee) return;
  const libelle = w.label || 'Actualités';
  const titre = el('span', { texte: libelle });
  const boutonApp = el('button', { type: 'button', classe: 'actu-app', 'aria-label': 'Ouvrir l’app Actualités', texte: libelle, hidden: true });
  noeud.classList.add('actu', 'avec-age-collecte');
  noeud.append(enteteWidget(iconeWidget(['M5 4h12v16H7a2 2 0 01-2-2z', 'M17 8h2v10a2 2 0 01-2 2', 'M8 8h6M8 12h6M8 16h4']),
    [titre, boutonApp], onglets), liste, etat);
  // La page privée est rendue uniquement pour une session ouverte.
  const prive = () => noeud.isConnected && noeud.closest('.page.privee') && document.body.classList.contains('session-ouverte');
  const autorise = () => Boolean(prive() && !document.body.classList.contains('edition'));
  function actualiserTitre() {
    titre.hidden = lecturePrivee && moduleDisponible('actualites');
    boutonApp.hidden = !titre.hidden;
  }
  actualiserTitre();
  boutonApp.addEventListener('click', async () => {
    if (!autorise() || !moduleDisponible('actualites')) return;
    const { ouvrirActualites } = await import('../actualites.js');
    if (autorise()) ouvrirActualites({ autorise, source: boutonApp });
  });
  if (petit) noeud.classList.add('actu-petit');
  else if (!grand) noeud.classList.add('actu-moyen');
  const suivreAffichage = () => { if (noeud.isConnected) { if (donnees) dessiner(); } else globalThis.removeEventListener?.(EVENEMENT_AFFICHAGE, suivreAffichage); };
  globalThis.addEventListener?.(EVENEMENT_AFFICHAGE, suivreAffichage);
  function ligne(e) {
    const lien = typeof e.lien === 'string' && (prive() || e.lien.startsWith('https://')) ? lienSur(e.lien) : null;
    // Le nom du flux peut être une liste « A | B | C » : on affiche le premier nom, la liste complète reste dans l'infobulle.
    const nomFlux = String(e.source || '').split(' | ')[0];
    const contenu = [el('span', { classe: 'actu-source', texte: nomFlux, title: e.source || '' }), el('span', { classe: 'actu-titre', texte: e.titre || '', title: e.titre || '' }),
      grand && (!double || section) ? el('span', { classe: 'actu-age', texte: ageEvenement(e.date ?? e.quand) }) : null,
      e.lu === true ? el('span', { classe: 'sr-only', texte: 'Déjà lu' }) : null].filter(Boolean);
    const miniature = lireAffichage() !== 'liste' && typeof e.imageId === 'string' && /^[a-f0-9]{24}$/.test(e.imageId)
      ? imageSiDisponible(lecturePrivee ? '/admin/api/prive/actualites/image/' + e.imageId : '/api/actualites/image/' + e.imageId, { classe: 'actu-miniature', width: 32, height: 32 }) : null;
    const article = lien ? el('a', { classe: 'actu-lien', href: lien, target: '_blank', rel: 'noopener noreferrer' }, ...contenu, miniature)
      : el('div', { classe: 'actu-lien' }, ...contenu, miniature);
    if (lien) article.addEventListener('click', (ev) => { if (document.body.classList.contains('edition')) ev.preventDefault(); });
    return el('li', e.lu === true ? { classe: 'actu-lu' } : {}, article);
  }
  function dessiner() {
    const sections = donnees?.sections ?? [];
    if (onglets) {
      onglets.replaceChildren(...sections.map((s) => {
        const b = el('button', { type: 'button', texte: s.titre, 'aria-pressed': String(s.id === section) });
        b.addEventListener('click', () => { section = double && section === s.id ? '' : s.id; dessiner(); onglets.children[sections.indexOf(s)]?.focus({ preventScroll: true }); });
        return b;
      }));
    }
    const rubrique = !petit && !grand ? 'recents' : section;
    let courante = sections.find((s) => s.id === rubrique) ?? sections[0];
    // Rien de non lu : on montre les articles récents plutôt qu'un « Aucun article » trompeur (l'app en contient).
    if (courante?.id === 'non-lus' && !courante.elements?.length) courante = sections.find((s) => s.id === 'recents' && s.elements?.length) ?? courante;
    const groupes = double && !section ? rubriquesActualites(donnees) : [];
    liste.classList.toggle('actu-rubriques', groupes.length > 0);
    if (groupes.length) {
      remplirListe(liste, groupes, groupe => el('li', { classe: 'actu-rubrique' },
        el('h4', { texte: groupe.titre }), el('ul', {}, ...groupe.elements.map(ligne))));
    } else remplirListe(liste, (courante?.elements ?? donnees?.elements ?? []).slice(0, nombre), ligne, { vide: 'Aucun article', classeVide: 'actu-vide' });
    etat.classList.remove('sr-only');
    montrerEtat(etat, 'ok', { texte: donnees?.demo ? 'Données de démonstration' : '' });
    ajusterListe();
  }
  // Un article qui ne tient pas en entier dans la carte est masqué plutôt que coupé à mi-hauteur (la liste complète est dans l'app).
  // Recalculé aussi à chaque changement de taille de la liste (mise en page tardive, rotation, taille de texte).
  function ajusterListe() {
    // Le format moyen réserve une rangée à chacun des trois articles récents.
    if (liste.classList.contains('actu-rubriques') || !liste.isConnected || (!petit && !grand)) return;
    const bas = liste.getBoundingClientRect().bottom;
    for (const li of liste.children) li.hidden = false;
    for (const li of liste.children) if (li.getBoundingClientRect().bottom > bas + 1 && li !== liste.firstElementChild) li.hidden = true;
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => requestAnimationFrame(ajusterListe)).observe(liste);
  const articles = '/admin/api/prive/actualites/articles';
  const chemin = sujet ? articles : lecturePrivee ? '/admin/api/prive/actualites' : '/api/actualites';
  async function actualiser(lireDonnees) {
    actualiserTitre();
    try {
      donnees = await lireDonnees();
      if (sujet && prive()) {
        const choix = sujetsActualites(donnees);
        const cible = w.config.sujet ? choix.find(([id]) => id === w.config.sujet) : choix[0];
        titre.textContent = boutonApp.textContent = cible?.[1] || 'Sujet';
        let elements = [];
        if (cible) {
          const cle = cible[0].startsWith('source:') ? 'source' : 'categorie';
          const filtre = new URLSearchParams({ [cle]: cible[0].slice(cle.length + 1) });
          const resultat = await lireSource(articles + '?' + filtre);
          elements = resultat.articles;
        }
        donnees = { elements };
      }
      if (!lecturePrivee || prive()) {
        if (it.rafraichir === false) marquerReleve(noeud, donnees?.[RELEVE]);
        dessiner();
      }
    } catch (erreur) {
      // Une collecte encore en préparation laisse en place le gabarit ou le relevé précédent.
      if (!grand && erreur?.preparation) return;
      if (it.rafraichir === false) marquerReleve(noeud);
      liste.replaceChildren();
      liste.removeAttribute('aria-busy');
      etat.classList.remove('sr-only');
      onglets?.replaceChildren();
      montrerEtat(etat, 'erreur', { texte: 'Actualités indisponibles' });
    }
  }
  if (it.rafraichir !== false) surveillerSource(noeud, chemin, actualiser);
  else void actualiser(() => lireSource(chemin));
}
