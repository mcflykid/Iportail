// Pages des apps de console (#877, #844) : accueil, jeux paginés, trophées ou succès et fiche d’un jeu.
// Tout vient du modèle de l’app ; le texte passe par des nœuds texte, les images par le relais privé du portail.
import { el, svg } from './dom.js';
import { imageSiDisponible } from './images.js';
import { formaterDateRegionale } from './region.js';
import { carte, lignes, ligne } from './vues-machine.js';

const ID_IMAGE = /^[a-f0-9]{24}$/;
const CATALOGUE_TROPHEES = 'Catalogue de trophées';
export const nombres = new Intl.NumberFormat('fr-FR');
export function quand(iso, format = { day: 'numeric', month: 'short' }) {
  return iso ? el('time', { datetime: iso, texte: formaterDateRegionale(iso, format, format) }) : null;
}

// Anneau : parts en pour cent, mises bout à bout. Le sens est porté par le libellé et le texte du centre.
export function anneau(libelle, parts, valeur, legende) {
  let debut = 0;
  const cercle = (classe, extra) => svg('circle', { cx: 18, cy: 18, r: 15.9155, class: classe, ...extra });
  return el('span', { classe: 'cs-anneau', role: 'img', 'aria-label': [libelle, valeur, legende].filter(Boolean).join(' ') },
    svg('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true' }, cercle('cs-fond-anneau'), parts.map(([part, ton]) => {
      const arc = cercle('cs-arc', { 'data-ton': ton ?? 'accent', 'stroke-dasharray': `${part} ${100 - part}`, 'stroke-dashoffset': -debut });
      debut += part;
      return arc;
    })),
    el('span', { 'aria-hidden': 'true' }, el('b', { texte: valeur }), legende ? el('small', { texte: legende }) : null));
}

// Image privée du portail. Sans image, ou si elle ne se charge pas : l’initiale, ou le titre entier sur une jaquette.
export function vignette(id, titre, classe = '', { metal } = {}) {
  const jaquette = /\bcs-jaquette\b/.test(classe);
  const boite = el('span', { classe: ('cs-vignette ' + classe).trim(), 'aria-hidden': 'true' },
    el('b', { texte: jaquette ? titre ?? '' : [...titre ?? ''][0]?.toUpperCase() ?? '?' }));
  if (typeof id === 'string' && ID_IMAGE.test(id)) {
    boite.append(imageSiDisponible('/admin/api/prive/avatar/' + id, { loading: 'lazy' }) ?? '');   // image absente : pas de nouvelle requête (#878)
  }
  if (metal) boite.append(el('i', { classe: 'cs-metal', 'data-metal': metal }));
  return boite;
}

const barre = (valeur, nom) => valeur === null || valeur === undefined ? null
  : el('progress', { value: valeur, max: 100, 'aria-label': 'Progression de ' + nom });

// Bouton qui garde le focus (Safari ne le donne pas au clic) pour que la fiche sache où le rendre.
const ouvreur = (cle, classe, ouvrir, ...contenu) => el('button', { type: 'button', classe, 'data-cle': cle,
  'aria-haspopup': 'dialog', onclick: (e) => { e.currentTarget.focus(); ouvrir(); } }, ...contenu);

// Jeu en tuile : jaquette carrée, titre, progression, date et valeur courte (pour cent ou Gamerscore).
export const tuile = (cle, j, ouvrir) => ouvreur(cle, 'cs-tuile', () => ouvrir(j), vignette(j.imageId, j.titre, 'cs-jaquette'),
  el('strong', { texte: j.titre }), barre(j.progression, j.titre),
  el('span', { classe: 'cs-meta' }, el('small', {}, j.duCatalogue ? 'Trophées' : quand(j.date)),
    j.valeur ? el('small', { classe: 'cs-valeur', texte: j.valeur }) : null));

// Trophée ou succès en ligne compacte : icône (16:9 pour Xbox), titre, date et valeur.
export const fait = (cle, f, ouvrir, large) => ouvreur(cle, 'cs-fait', () => ouvrir(f),
  vignette(f.imageId, f.titre, large ? 'cs-large' : 'cs-icone', { metal: f.metal }),
  el('span', {}, el('strong', { texte: f.titre }), el('small', {}, quand(f.date, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    f.court ? ' · ' : null, f.court ? el('b', { texte: f.court }) : null)));

export function pageAccueil(m, c) {
  const rang = m.enCours ? m.jeux.findIndex((j) => j.titre === m.enCours) : Math.max(0, m.jeux.findIndex((j) => !j.duCatalogue));
  const jeu = m.jeux[rang];
  const titre = m.enCours ?? jeu?.titre;
  const contenu = [vignette(m.enCours ? m.pochetteId ?? jeu?.imageId : jeu?.imageId, titre ?? c.nom, 'cs-fond'),
    el('span', { classe: 'cs-puce', 'data-ton': m.presence.ton }, m.presence.texte),
    titre ? el('small', { texte: m.enCours ? 'En cours' : jeu?.duCatalogue ? CATALOGUE_TROPHEES : 'Dernier jeu' }) : null,
    el('strong', { texte: titre ?? 'Aucun jeu récent' }),
    jeu?.progression === null || jeu?.progression === undefined ? (jeu?.court ? el('small', { texte: jeu.court }) : null)
      : el('span', { classe: 'cs-ligne-prog' }, barre(jeu.progression, jeu.titre), el('small', { texte: jeu.legende ?? jeu.progression + ' %' }))];
  const affiche = jeu ? ouvreur('affiche', 'cs-affiche', () => c.ficheJeu(jeu), ...contenu) : el('div', { classe: 'cs-affiche' }, ...contenu);
  const autres = m.jeux.filter((_, i) => i !== rang).slice(0, 6);
  const titreAutres = autres.every((j) => j.duCatalogue) ? CATALOGUE_TROPHEES
    : autres.some((j) => j.duCatalogue) ? 'Jeux et trophées' : 'Joués récemment';
  const derniers = m.faits.slice(0, 6);   // ceux qui débordent sont retirés après le rendu (ajusterDerniers)
  const toutVoir = (onglet, texte) => el('button', { type: 'button', classe: 'cs-tout', 'data-cle': 'tout-' + onglet, texte, onclick: () => c.choisir(onglet) });
  return el('div', { classe: 'cs-duo cs-accueil' },
    el('div', { classe: 'cs-gauche' }, affiche,
      el('section', { classe: 'vm-carte cs-identite', 'aria-label': 'Profil' }, vignette(m.imageId, m.pseudo, 'cs-ronde'),
        el('span', {}, el('h2', { texte: m.pseudo ?? 'Profil ' + c.nom }), m.abonnement ? el('small', { texte: m.abonnement }) : null), m.score),
      m.collection?.() ?? null, c.etat(), c.renouveler()),
    el('div', { classe: 'cs-droite' },
      autres.length ? carte('cs-recents', null, el('header', {}, el('h2', { texte: titreAutres }), m.jeux.length > 1 ? toutVoir('jeux', 'Tout voir') : null),
        el('div', { classe: 'cs-tuiles' }, autres.map((j, i) => tuile('a' + (i + (rang === 0 ? 1 : 0)), j, c.ficheJeu)))) : null,
      derniers.length ? carte('cs-derniers', null, el('header', {}, el('h2', { texte: c.motDerniers }), toutVoir('faits', 'Tout voir')),
        el('div', { classe: 'cs-faits' }, derniers.map((f, i) => fait('d' + i, f, c.ficheFait, m.faitsLarges)))) : null));
}

// « Derniers succès » après le rendu : en deux colonnes la carte remplit la hauteur restante, et les lignes qui débordent
// sortent du DOM (jamais seulement masquées : le focus clavier ne doit pas atteindre une ligne invisible).
// Sur une colonne (téléphone, iPad en portrait), trois au plus, comme avant.
export function ajusterDerniers(corps) {
  const carte = corps.querySelector('.cs-derniers'), liste = carte?.querySelector('.cs-faits');
  if (!liste) return;
  const uneColonne = getComputedStyle(carte.parentElement).display !== 'flex';
  while (uneColonne ? liste.childElementCount > 3 : liste.childElementCount > 1 && carte.scrollHeight - carte.clientHeight > 1) {
    liste.lastElementChild.remove();
  }
}

// Jeux : filtre, grille paginée qui tient sur l’écran (iPad et bureau), liste complète sur téléphone.
export function pageJeux(m, c, etat, taille) {
  const avecFiltre = m.jeux.some((j) => j.progression === 100) && m.jeux.some((j) => j.progression !== 100);
  const filtres = [['tous', 'Tous'], ['cours', 'En cours'], ['finis', 'Terminés']];
  const choisis = m.jeux.filter((j) => !avecFiltre || etat.filtre === 'tous' || (etat.filtre === 'finis') === (j.progression === 100));
  const parPage = taille.parPage || choisis.length || 1;
  const pages = Math.max(1, Math.ceil(choisis.length / parPage));
  etat.page = Math.min(etat.page, pages - 1);
  const debut = etat.page * parPage;
  const aller = (page) => { etat.page = page; c.redessiner(); };
  return el('div', { classe: 'cs-page-jeux', 'data-colonnes': taille.colonnes },
    el('div', { classe: 'cs-filtres' },
      avecFiltre ? el('div', { classe: 'cs-segment', role: 'group', 'aria-label': 'Afficher' }, filtres.map(([id, texte]) =>
        el('button', { type: 'button', 'data-cle': 'filtre-' + id, 'aria-pressed': String(etat.filtre === id), texte,
          onclick: () => { etat.filtre = id; etat.page = 0; c.redessiner(); } }))) : el('span'),
      el('small', { texte: choisis.length + (choisis.length > 1 ? ' jeux' : ' jeu') })),
    el('div', { classe: 'cs-grille' }, choisis.slice(debut, debut + parPage).map((j, i) => tuile('j' + (debut + i), j, c.ficheJeu))),
    pages > 1 ? el('nav', { classe: 'cs-pages', 'aria-label': 'Pages de jeux' },
      el('button', { type: 'button', 'data-cle': 'page-prec', 'aria-label': 'Page précédente', texte: '‹', disabled: etat.page === 0, onclick: () => aller(etat.page - 1) }),
      Array.from({ length: pages }, (_, p) => el('button', { type: 'button', 'data-cle': 'page-' + p, 'aria-label': 'Page ' + (p + 1),
        'aria-current': p === etat.page ? 'page' : null, texte: String(p + 1), onclick: () => aller(p) })),
      el('button', { type: 'button', 'data-cle': 'page-suiv', 'aria-label': 'Page suivante', texte: '›', disabled: etat.page === pages - 1, onclick: () => aller(etat.page + 1) }))
      : null);
}

// Trophées ou succès : résumé, derniers obtenus et progression par jeu.
export function pageFaits(m, c) {
  const parJeu = m.jeux.filter((j) => j.progression !== null && j.progression !== undefined).slice(0, 6);
  return el('div', { classe: 'cs-duo cs-page-faits' }, el('div', {}, m.resume()),
    el('div', {}, m.faits.length ? carte('cs-galerie', c.motObtenus, el('div', { classe: 'cs-faits' },
      m.faits.map((f, i) => fait('f' + i, f, c.ficheFait, m.faitsLarges)))) : null),
    parJeu.length ? carte('cs-par-jeu', 'Progression par jeu', el('ul', {}, parJeu.map((j, i) => el('li', {},
      ouvreur('p' + i, 'cs-ligne', () => c.ficheJeu(j), vignette(j.imageId, j.titre, 'cs-jaquette cs-mini'),
        el('span', {}, el('strong', { texte: j.titre }), barre(j.progression, j.titre)), el('b', { texte: j.valeur ?? j.progression + ' %' })))))) : null);
}

// Fiche d’un jeu : jaquette et chiffres tout de suite, puis tous ses trophées ou succès lus à la demande.
export function contenuFicheJeu(j, c) {
  const liste = el('section', { classe: 'cs-liste-fiche', 'aria-label': c.motFaits, 'aria-busy': j.cle ? 'true' : 'false' },
    j.cle ? el('p', { classe: 'vm-note', role: 'status', texte: 'Chargement des ' + c.motFaits.toLowerCase() + '…' }) : null);
  const entete = el('div', { classe: 'cs-entete-jeu' }, vignette(j.imageId, j.titre, 'cs-jaquette cs-grande'),
    el('div', {}, j.detail.length ? lignes(...j.detail.map(([n, v]) => ligne(n, v))) : el('p', { texte: 'Aucune autre information.' }),
      j.progression === null || j.progression === undefined ? null : anneau('Progression', [[j.progression]], j.progression + ' %', c.motFaits.toLowerCase())));
  if (j.cle) void c.chargerFiche(j.cle).then((elements) => {
    liste.setAttribute('aria-busy', 'false');
    if (!elements) { liste.replaceChildren(el('p', { classe: 'vm-note', texte: 'Liste indisponible pour le moment.' })); return; }
    if (!elements.length) { liste.replaceChildren(el('p', { classe: 'vm-note', texte: 'Aucun ' + c.motUnite + ' pour ce jeu.' })); return; }
    const obtenus = elements.filter((e) => e.obtenu).length;
    liste.replaceChildren(el('h3', { texte: nombres.format(obtenus) + ' sur ' + nombres.format(elements.length) + ' obtenus' }),
      el('ul', {}, elements.map((e) => el('li', { 'data-obtenu': String(e.obtenu) },
        vignette(e.imageId, e.titre, c.faitsLarges ? 'cs-large' : 'cs-icone', { metal: e.metal }),
        el('span', {}, el('strong', { texte: e.titre }),
          el('small', {}, e.obtenu ? ['Obtenu', e.date ? ' le ' : null, quand(e.date, { day: 'numeric', month: 'short', year: 'numeric' })] : e.description ?? 'Non obtenu'),
          e.rarete === null ? null : el('small', { texte: 'Obtenu par ' + nombres.format(e.rarete) + ' % des joueurs' })),
        e.court ? el('b', { texte: e.court }) : null))));
  });
  return [entete, liste];
}
