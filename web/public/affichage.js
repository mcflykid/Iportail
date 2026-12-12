import { interfaceModule as extensionPrivee, interfacesModules } from './extensions-modules.js';
import { surveillerSource } from './rafraichissement.js';
import { APPS_SOURCES } from './apps-sources-modele.js';
import { SANS_ICONE, variantesDeclarees, moduleDisponible, idSystemeDock, interfaceModule, idsInterfacesModules, redirigerElectriciteHistorique, redirigerReseauHistorique } from './modules-apps.js';
import { appliquerAccessibilite, definirEchellePortrait, lireEchellePortrait, PLANCHER_PORTRAIT } from './accessibilite.js';
import { actualiserFenetresReduites } from './fenetres.js';
import { ouvrirDialogueDossier } from './dossiers.js';
// Affichage du portail, partagé par la page publique et l'éditeur d'administration.
import { calculerGrille, facteurContenuWidget, mesuresPistes, pagesAffichees, placementAffiche } from './grille-accueil.js';
import { dockFixe, iconesDock, pagesSelonProfil } from './accueil-modele.js';
import { el, svg, lienSur, arreterMinuteurs, tenirSurUneLigne } from './dom.js';
import { lireCsrf } from './connexion.js';
import { ouvrirAppAnimee } from './ouverture-app.js';
import { coordonneesMeteo, sombreMaintenant } from './heure-apparence.js';
import { appsRecentes, appsVisibles, bibliotheque, compterOuverture, noterAppRecente } from './bibliotheque.js';
import { ICONES_SYSTEME, imageIconeSysteme, imageIconeApp } from './icones-apps.js';
import { fabriquerWidget, fabriquerPile, definirApps } from './widgets.js';
import { fuseauReglages, localeReglages } from './region.js';
import { fondLivre } from './fonds-livres.js';

export const $ = (id) => document.getElementById(id);
function ajusterGrille(edition) {
  const ecran = $('ecran');
  const grille = calculerGrille(innerWidth, innerHeight, { edition, largeur: ecran.clientWidth || innerWidth });
  const { cell, cols, lignes, placee, compacte, gap } = grille;
  ecran.classList.toggle('grille-placee', placee);
  ecran.classList.toggle('grille-compacte', compacte);
  ecran.style.setProperty('--cols', String(cols));
  ecran.style.setProperty('--lignes', String(lignes ?? 0));
  ecran.style.setProperty('--gap', (gap ?? 20) + 'px');
  if (!placee) {
    ecran.style.setProperty('--cell', cell + 'px');
    ecran.style.setProperty('--zoom-el', String(cols === 8 ? Math.max(1, facteurContenuWidget({
      largeur: cell, hauteur: cell, ecartX: gap, ecartY: gap,
    })) : 1));
  }
  return grille;
}

// Apparence : clair, sombre ou automatique (suit le réglage de l'appareil), comme « Luminosité et affichage » d'iOS.
let arreterApparence = () => {};
let meteoPublique;

function chargerFondPrive() {
  const classes = document.body.classList;
  if (!classes.contains('page-privee')) return;
  // Garder les variantes déjà demandées pour le fondu au changement de page ou de thème.
  $('fond-prive')?.classList.add(classes.contains('sombre') ? 'fond-nuit-demande' : 'fond-jour-demande');
}

export function appliquerApparence(mode = 'automatique', auto, meteo) {
  arreterApparence();
  const mq = matchMedia('(prefers-color-scheme: dark)');
  // La réponse météo publique contient déjà les heures du jour, sans les coordonnées du widget.
  const horairesPublics = mode === 'automatique' && auto?.mode === 'soleil'
    && (!Number.isFinite(meteo?.lat) || !Number.isFinite(meteo?.lon));
  const appliquer = () => {
    const sombre = sombreMaintenant(mode, auto, horairesPublics ? meteoPublique : meteo, mq.matches);
    document.body.classList.toggle('sombre', sombre);
    chargerFondPrive();
    return sombre;
  };
  let minuteur;
  const arreterMeteo = horairesPublics ? surveillerSource(document.body, '/api/meteo', async (lire) => {
    try { meteoPublique = await lire(); appliquer(); } catch { /* Les horaires de repli restent disponibles. */ }
  }, { global: true }) : null;
  if (mode === 'automatique') {
    mq.addEventListener('change', appliquer);
    if (auto?.mode && auto.mode !== 'systeme') minuteur = setInterval(appliquer, 30_000);
  }
  arreterApparence = () => {
    arreterMeteo?.();
    mq.removeEventListener('change', appliquer);
    clearInterval(minuteur);
  };
  return appliquer();
}

// Options du dock : taille des icônes, agrandissement au survol, masquage automatique (le dock reste visible en mode modification).
function appliquerDock(o = {}) {
  document.body.dataset.dock = ['petit', 'moyen', 'grand'].includes(o.taille) ? o.taille : 'moyen';
  document.body.classList.toggle('dock-sans-zoom', o.agrandir === false);
  document.body.classList.toggle('dock-masque', o.masquer === true);
}

// L’influence décroît avec la distance ; les zones de clic restent celles des liens et boutons du Dock.
export function intensiteZoomDock(distance, rayon = 144) {
  if (!Number.isFinite(distance) || !Number.isFinite(rayon) || rayon <= 0) return 0;
  return Math.max(0, 1 - Math.abs(distance) / rayon) ** 2;
}

let annulerEcouteZoomDock = () => {};
function lierZoomDock(dock) {
  annulerEcouteZoomDock();
  const mouvementReduit = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const icones = () => [...dock.querySelectorAll('.app')]
    .filter((app) => !app.hidden && app.getClientRects().length)
    .map((app) => app.querySelector('.tuile'))
    .filter(Boolean);
  let frame = 0;
  let pointeurX = 0;
  const effacer = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const tuile of icones()) {
      tuile.style.removeProperty('--dock-zoom');
      tuile.style.removeProperty('--dock-montee');
    }
  };
  dock.onpointermove = (event) => {
    if (event.pointerType !== 'mouse' || mouvementReduit?.matches
      || document.body.classList.contains('reduire-animations')
      || document.body.classList.contains('dock-sans-zoom')) {
      effacer();
      return;
    }
    pointeurX = event.clientX;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      for (const tuile of icones()) {
        const rect = tuile.getBoundingClientRect();
        const influence = intensiteZoomDock(pointeurX - (rect.left + rect.width / 2));
        const base = document.body.classList.contains('grandes-icones') ? 1.06 : 1;
        tuile.style.setProperty('--dock-zoom', String(base + .22 * influence));
        tuile.style.setProperty('--dock-montee', `${-8 * influence}px`);
      }
    });
  };
  dock.onpointerleave = effacer;
  dock.onpointercancel = effacer;
  const changementMouvement = () => { if (mouvementReduit.matches) effacer(); };
  mouvementReduit?.addEventListener('change', changementMouvement);
  annulerEcouteZoomDock = () => mouvementReduit?.removeEventListener('change', changementMouvement);
}

export function varianteNuit(chemin) {
  if (/^\/assets\/fond\/prive\.jpg\?v=[a-f0-9]{8}$/.test(chemin)) return '/assets/fonds/prive-nuit.jpg?v=4abe9840';
  if (chemin === '/assets/fond/prive.svg') return '/assets/fonds/prive-svg-nuit.jpg';
  if (chemin === '/assets/fond/prive.jpg') return '/assets/fonds/prive-nuit.jpg';
  return null;
}

// La même peinture sert à l’accueil et aux aperçus, y compris pendant un changement de thème.
export function peintureFond(fond) {
  if (fond?.mode === 'couleur') return `linear-gradient(${fond.couleur}, ${fond.couleur})`;
  if (fond?.mode === 'degrade') return `linear-gradient(145deg, ${fond.couleur}, ${fond.couleurFin})`;
  return fond?.chemin ? `url("${fond.chemin}")` : 'none';
}
const flouFondPx = (fond) => Math.round((fond?.flou ?? 0) * 24 / 100);

export function peindreApercuFond(couche, fond, { sombre, luminosite = 1 } = {}) {
  const chemin = fond.chemin || fond.repli;
  const nuit = sombre && fond.mode === 'image' && varianteNuit(chemin);
  const image = fond.mode === 'image' ? { ...fond, chemin: nuit || chemin } : fond;
  const flou = flouFondPx(fond);
  const assombrissement = sombre && !nuit && fond.mode === 'image' ? .62 : 1;
  couche.style.backgroundImage = peintureFond(image);
  couche.style.backgroundPosition = `${fond.x ?? 50}% ${fond.y ?? 50}%`;
  couche.style.inset = -2 * flou + 'px';
  couche.style.filter = `brightness(${luminosite * assombrissement}) blur(${flou}px)`;
}

let demandeFond;
export function appliquerFond(r, disposition) {
  const fond = $('fond');
  const choix = r.fond;
  const styleRacine = document.documentElement.style;
  styleRacine.setProperty('--couleur-fond-ecran', choix?.couleurFin ?? choix?.couleur ?? fondLivre(choix?.chemin || choix?.repli)?.couleurRepli ?? '');
  demandeFond = null;
  fond.style.removeProperty('--image-nuit');
  fond.style.backgroundPosition = `${choix?.x ?? 50}% ${choix?.y ?? 50}%`;
  if (choix?.mode === 'image' && (choix.chemin || choix.repli)) {
    const img = new Image();
    demandeFond = img;
    let chemin = choix.chemin || choix.repli;
    img.onload = () => {
      if (demandeFond !== img) return;
      styleRacine.setProperty('--couleur-fond-ecran', fondLivre(chemin)?.couleurRepli ?? '');
      fond.style.backgroundImage = peintureFond({ mode: 'image', chemin: img.src });
      fond.classList.add('pret');
      const variante = varianteNuit(chemin);
      if (!variante) return;
      const nuit = new Image();
      nuit.onload = () => {
        if (demandeFond !== img) return;
        fond.style.setProperty('--image-nuit', peintureFond({ mode: 'image', chemin: nuit.src }));
      };
      nuit.src = variante;
    };
    img.onerror = () => {
      if (demandeFond === img && choix.repli && chemin !== choix.repli) {
        chemin = choix.repli;
        img.src = chemin;
      }
    };
    img.src = chemin;
  } else {
    fond.style.backgroundImage = peintureFond(choix);
    fond.style.setProperty('--image-nuit', 'none');
    fond.classList.add('pret');
  }
  appliquerAccessibilite(r.accessibilite);
  appliquerDock(r.dock);
  document.body.classList.toggle('apps-double-clic', r.multitache?.doubleClic === true);
  appliquerApparence(r.apparence, r.apparenceAuto, disposition ? coordonneesMeteo(disposition) : null);
  fond.style.setProperty('--lum-fond', String(r.luminosite ?? 1));
  const flou = flouFondPx(choix);
  fond.style.setProperty('--flou-fond', flou + 'px');
  fond.style.setProperty('--bord-fond', -2 * flou + 'px');
  const verre = (r.intensiteVerre ?? 15) / 100;
  document.body.classList.add('verre-renforce');   // le verre suit toujours le curseur (0 % = presque opaque)
  document.body.style.setProperty('--force-verre', String(verre));
  const icones = r.icones ?? {};
  document.body.dataset.icones = icones.style || 'automatique';
  document.body.style.setProperty('--teinte-icone', icones.teinte ?? '#4179b4');
  document.body.style.setProperty('--saturation-icone', (icones.saturation ?? 70) + '%');
  // Luminosité du style Teinté : 50 = neutre ; en dessous on mélange de noir, au-dessus de blanc (variables lues par style.css).
  const luminosite = icones.luminosite ?? 50;
  document.body.style.setProperty('--lum-noir', Math.round(Math.max(0, 50 - luminosite) * 1.6) + '%');
  document.body.style.setProperty('--lum-blanc', Math.round(Math.max(0, luminosite - 50) * 1.6) + '%');
  document.body.classList.toggle('grandes-icones', icones.grandes === true);
  document.body.classList.toggle('sans-pastilles', icones.pastilles === false);
  document.body.classList.toggle('sans-pastilles-biblio', icones.pastillesBibliotheque === false);
  document.body.classList.toggle('sans-etiquettes', !r.etiquettes || icones.grandes === true);
}

let ouverturesRecentes = new WeakMap();
export function iconeApp(app, { dansDock = false, id, action } = {}) {
  if (app.systeme) {
    const tuile = iconeSysteme(app.systeme, { dansDock, action });
    if (app.rubriqueFreebox) tuile.dataset.rubriqueFreebox = app.rubriqueFreebox;   // ancien raccourci Réseau rangé dans un dossier
    return tuile;
  }
  const href = lienSur(app.href);
  const couleur = /^#[a-f0-9]{6}$/i.test(app.couleur ?? '') ? app.couleur : null;
  const tuile = el('span', { classe: 'tuile' + (app.couleur === 'dark' ? ' sombre' : couleur ? ' couleur-app' : '') });
  if (couleur) tuile.style.setProperty('--couleur-app', couleur);
  const image = imageIconeApp(app.icone, {}, { id, surVariante: (active, img) => {
    tuile.classList.toggle('tuile-generee', active);
    img.classList.toggle('image-systeme', active);
  } });
  tuile.append(image);
  const attributs = action ? { role: 'button', tabindex: 0, onkeydown: (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (!e.repeat) e.currentTarget.click();
  } } : { href: href || null, target: '_blank', rel: 'noopener noreferrer' };
  return el('a', { classe: 'app', ...attributs, onclick: action ?? ((e) => {
    compterOuverture(href);
    const doitNoter = href && !e.defaultPrevented && !document.body.classList.contains('edition');
    ouvrirAppAnimee(e);
    if (doitNoter) ouverturesRecentes.get(app)?.(e.currentTarget);
  }), 'aria-label': app.label, title: app.label, draggable: 'false' }, tuile,
    dansDock ? null : etiquetteIcone(app.label));
}

// Libellés et tracés de secours des apps système.
const SYSTEME = {
  ...APPS_SOURCES,
  reglages: { label: 'Réglages', couleur: 'gris', chemins: ['M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z', 'M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0'] },
  actualites: { label: 'Actualités', chemins: ['M5 4h12v16H7a2 2 0 01-2-2z', 'M17 8h2v10a2 2 0 01-2 2', 'M8 8h6M8 12h6M8 16h4'] },
  fichiers: { label: 'Fichiers', couleur: 'fichiers', chemins: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'] },
  calendrier: { label: 'Calendrier' },
  maison: { label: 'Maison', couleur: 'maison', chemins: ['M3 10.5L12 3l9 7.5', 'M5 9v11h14V9', 'M9.5 20v-6h5v6'] },
  freebox: { label: 'Freebox', chemins: ['M3 9h18v8H3z', 'M6 13h2m2 0h2'] },
  synology: { label: 'Synology', chemins: ['M3 6h18v12H3z', 'M7 9v6m3-6v6m3-6v6m3-6v6'] },
  hp: { label: 'Imprimante', chemins: ['M7 8V3h10v5', 'M7 17H3V8h18v9h-4', 'M7 14h10v7H7z'] },
};
// Nom sous une icône : la police se réduit (10 px au plus petit) avant de couper (« Profilarr Pars… », revue du 8/12/2026).
const etiquetteIcone = (texte) => tenirSurUneLigne(el('span', { classe: 'etiquette', texte }), 10);
let nomSynology = '';
const libelleSysteme = (id) => (id === 'synology' ? nomSynology : '') || (interfaceModule(id) ?? extensionPrivee(id) ?? SYSTEME[id])?.label || id;
export function appSystemePublique(id) {
  return appsNativesVisibles().some(([cle]) => cle === 'systeme:' + id);
}
export function appsNativesVisibles({ session = false, privees = false, apps = {} } = {}) {
  const ids = session && privees ? [...Object.keys(SYSTEME), ...interfacesModules()] : ['reglages', 'actualites', 'calendrier', ...Object.keys(APPS_SOURCES).filter(id => APPS_SOURCES[id].publique)];
  const declarees = idsInterfacesModules().filter(id => session && privees || interfaceModule(id).publique);
  return [...new Set([...ids, ...declarees])].filter((id) => moduleDisponible(id) && !SANS_ICONE.has(id)).map((id) => ['systeme:' + id, { label: libelleSysteme(id), systeme: id, ...(extensionPrivee(id) && { categorie: extensionPrivee(id).categorie }) }]);
}

export function noterOuvertureApp(app) {
  compterOuverture(lienSur(app.href));
  if (!document.body.classList.contains('edition')) ouverturesRecentes.get(app)?.();
}

// Roue crantée à 8 dents, dessinée ici (aucune image d'Apple n'est reprise).
function rouePrincipale() {
  const dents = [0, 45, 90, 135, 180, 225, 270, 315].map((a) => svg('rect', { x: 26, y: 5, width: 8, height: 13, rx: 2.2, class: 'roue-dent', transform: `rotate(${a} 30 30)` }));
  return svg('svg', { viewBox: '0 0 60 60', class: 'ico-roue', 'aria-hidden': 'true' }, ...dents,
    svg('circle', { cx: 30, cy: 30, r: 17, class: 'roue-corps' }), svg('circle', { cx: 30, cy: 30, r: 8.5, class: 'roue-trou' }), svg('circle', { cx: 30, cy: 30, r: 5, class: 'roue-centre' }));
}

function tuileSysteme(id, classe, dessin, iconeNative = false) {
  const tuile = el('span', { classe: 'tuile' + (classe ? ' ' + classe : ''), 'aria-hidden': 'true' }, dessin);
  const iconeModule = interfaceModule(id)?.icone ?? SYSTEME[id]?.icone;
  if (iconeModule) {
    tuile.append(el('img', { classe: 'image-systeme', src: iconeModule, alt: '', decoding: 'async',
      onload: () => tuile.classList.add('tuile-generee') }));
    return tuile;
  }
  if (!iconeNative && !Object.hasOwn(ICONES_SYSTEME, id)) return tuile;
  tuile.append(imageIconeSysteme(id, {
    classe: 'image-systeme',
    onload: () => tuile.classList.add('tuile-generee'),
    onerror: () => tuile.classList.remove('tuile-generee'),
  }, iconeNative ? 'apps' : undefined));
  return tuile;
}

export function iconeSysteme(id, { dansDock = false, action, iconeNative = extensionPrivee(id)?.iconeNative } = {}) {
  const d = SYSTEME[id] ?? extensionPrivee(id) ?? interfaceModule(id) ?? { chemins: [] };
  const libelle = libelleSysteme(id);
  const attributs = { classe: 'app systeme', type: 'button', 'data-systeme': id, 'aria-label': libelle, title: libelle, onclick: action };
  if (id === 'calendrier') {
    const jour = new Date();
    const options = { timeZone: fuseauReglages() }, locale = localeReglages();
    const semaine = jour.toLocaleDateString(locale, { ...options, weekday: 'short' });
    const date = el('span', { classe: 'cal-date' },
      el('small', { texte: semaine.replace(/^./, (lettre) => lettre.toLocaleUpperCase(locale)) }),
      el('b', { texte: jour.toLocaleDateString(locale, { ...options, day: 'numeric' }) }),
    );
    const tuile = el('span', { classe: 'tuile cal-icone', 'aria-hidden': 'true' }, date);
    return el('button', attributs, tuile, dansDock ? null : etiquetteIcone(libelle));
  }
  const dessin = id === 'reglages' ? rouePrincipale() : svg('svg', { viewBox: '0 0 24 24', class: 'ico-systeme', 'aria-hidden': 'true' }, (d.chemins ?? ['M4 4h16v16H4z']).map((c) => svg('path', { d: c })));
  return el('button', attributs,
    tuileSysteme(id, id === 'actualites' ? 'actualites-icone' : d.couleur, dessin, iconeNative),
    interfaceModule(id)?.pastille ? el('span', { classe: 'pastille-module', hidden: true, 'aria-hidden': 'true' }) : null, dansDock ? null : etiquetteIcone(libelle));
}

function iconeDossier(dossier, apps) {
  const mini = el('span', { classe: 'tuile dossier-tuile' },
    dossier.enfants.slice(0, 9).map((c) => imageIconeApp(apps[c].icone, {}, { id: c })));
  return el('button', { classe: 'app', type: 'button', 'aria-label': 'Dossier ' + dossier.label, title: dossier.label, onclick: (e) => ouvrirDossier(dossier, apps, e.currentTarget) },
    mini, etiquetteIcone(dossier.label));
}

// Fenêtre de dossier : élément <dialog> natif (Échap, focus et blocage de l'arrière-plan gérés par le navigateur).
export function ouvrirDossier(dossier, apps, depuis) {
  if (document.body.classList.contains('edition')) return;
  if (document.querySelector('dialog[open]')) return;
  const grille = el('div', { classe: 'dossier-grille' }, dossier.enfants.map((id) => {
    const icone = iconeApp(apps[id], { id });
    icone.dataset.notificationApp = id;
    return icone;
  }));
  ouvrirDialogueDossier({ label: dossier.label, titre: el('h2', { texte: dossier.label, tabindex: '-1', autofocus: true }), grille, depuis });
}

export function majPoints() {
  const pages = $('pages');
  const i = Math.round(pages.scrollLeft / Math.max(1, pages.clientWidth));
  const section = pages.querySelectorAll('.page')[i];
  for (const page of pages.querySelectorAll('.page[data-p]')) {
    if (page !== section && page.contains(document.activeElement)) pages.focus({ preventScroll: true });
    page.inert = page !== section && !document.body.classList.contains('edition');
  }
  const precedente = $('page-precedente'), suivante = $('page-suivante');
  const focusFleche = [precedente, suivante].includes(document.activeElement);
  if (precedente) precedente.hidden = i <= 0;
  if (suivante) suivante.hidden = i >= pages.querySelectorAll('.page').length - 1;
  if (focusFleche && document.activeElement?.hidden) ($('points').children[i] || pages).focus({ preventScroll: true });
  const biblio = pages.querySelector('.bibliotheque');
  if (biblio) {
    const visible = i === Number(biblio.dataset.bibliotheque);
    const etaitVisible = biblio.classList.contains('bibliotheque-active');
    const focus = document.activeElement;
    biblio.inert = !visible;
    biblio.classList.toggle('bibliotheque-active', visible);
    if (visible && !etaitVisible && ($('dock').contains(focus) || $('points').contains(focus))) {
      biblio.querySelector('.biblio-fermer')?.focus({ preventScroll: true });
    } else if (!visible && etaitVisible) {
      if (biblio.contains(focus)) {
        ($('dock').querySelector('.bibliotheque-bouton') ?? pages).focus({ preventScroll: true });
      }
      biblio.dispatchEvent(new Event('bibliotheque-quittee'));
    }
  }
  [...$('points').children].filter((p) => !p.classList.contains('nouvelle')).forEach((p, k) => {
    p.classList.toggle('actif', k === i);
    if (k === i) p.setAttribute('aria-current', 'page');
    else p.removeAttribute('aria-current');
  });
  // Fond dédié aux pages privées (fixe) quand la page affichée est privée.
  document.body.classList.toggle('page-privee', Boolean(section?.classList.contains('privee')));
  chargerFondPrive();
}

export function allerPage(rang, mode) {
  const pages = $('pages');
  pages.dispatchEvent(new CustomEvent('navigation-page', { detail: rang }));
  if (mode === 'instant') {
    pages.scrollTo({ left: rang * pages.clientWidth, behavior: 'instant' });
    majPoints();
    return;
  }
  const reduire = document.body.classList.contains('reduire-animations');
  const depart = pageCourante();
  pages.scrollTo({ left: rang * pages.clientWidth, behavior: reduire ? 'instant' : 'smooth' });
  if (!reduire) return;
  majPoints();
  const cible = pages.children[rang];
  if (cible && rang !== depart) {
    cible.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
  }
}

// Dessine pages, dock et pastilles. Chaque élément porte ses repères (data-*) pour l'éditeur.
// privees : afficher aussi les pages privées (commutateur dans Réglages). Les numéros de page internes (data-p) restent ceux de la disposition.
const CLE_PAGES_MASQUEES = 'nexus-pages-masquees';
let masqueesEnMemoire = new Set();

export function lirePagesMasquees() {
  try {
    const ids = JSON.parse(localStorage.getItem(CLE_PAGES_MASQUEES));
    masqueesEnMemoire = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string').slice(0, 50) : []);
  } catch { /* le stockage peut être indisponible dans ce navigateur */ }
  return new Set(masqueesEnMemoire);
}

export function memoriserPagesMasquees(ids) {
  masqueesEnMemoire = new Set(ids);
  try { localStorage.setItem(CLE_PAGES_MASQUEES, JSON.stringify([...ids])); }
  catch { /* le choix reste disponible pour la durée de cet onglet */ }
}

export function filtrerPagesMasquees(pages, masquees) {
  const publiques = pages.filter(({ p }) => !p.prive);
  const repli = publiques.every(({ p }) => masquees.has(p.id)) ? publiques[0] : null;
  return pages.filter((entree) => entree === repli || entree.p.prive || !masquees.has(entree.p.id));
}

export function fabriquerElementPage(d, it) {
  if (it.type === 'systeme' && it.id === 'maison' && it.ongletMaison === 'Énergie') {
    const maison = iconeSysteme('maison');
    maison.dataset.maisonEnergie = 'true';
    return maison;
  }
  if (it.type === 'systeme') {
    const tuile = iconeSysteme(it.id);
    if (it.rubriqueFreebox) tuile.dataset.rubriqueFreebox = it.rubriqueFreebox;   // ancien raccourci Réseau
    return tuile;
  }
  if (it.type === 'app') return iconeApp(d.apps[it.id], { id: it.id });
  if (it.type === 'dossier') return iconeDossier(d.dossiers[it.id], d.apps);
  if (it.type === 'pile') return d.piles?.[it.id] ? fabriquerPile(d.piles[it.id], d.widgets, it) : null;
  return fabriquerWidget(d.widgets[it.id], it);
}

// Le cadenas ouvre l’éditeur via le circuit de session habituel. On mémorise le pointeur pendant ce chargement.
let maintienInstalle = false, repriseAccueil;
export function prendreMaintienAccueil() {
  const reprise = repriseAccueil;
  repriseAccueil = null;
  return reprise && !reprise.annule ? reprise : null;
}

function installerMaintienAccueil() {
  if (maintienInstalle) return;
  maintienInstalle = true;
  let maintien, clic;
  const menu = document.querySelector('.menu-contextuel');
  if (menu) {
    new MutationObserver(() => {
      const ancre = document.querySelector('#ecran .menu-ancre');
      if (menu.hidden || !ancre) return;
      const r = ancre.getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
      const cote = (ancre.dataset.type === 'widget' || ancre.dataset.type === 'pile') && r.right + w + 16 <= innerWidth;
      const x = cote ? r.right + 8 : r.left;
      const y = cote ? r.top : r.bottom + h + 16 <= innerHeight || r.top < h + 16 ? r.bottom + 8 : r.top - h - 8;
      menu.style.setProperty('--menu-x', Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px');
      menu.style.setProperty('--menu-y', Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px');
    }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
  }
  const relacher = (annule) => (e) => {
    if (maintien?.debut.pointerId !== e.pointerId) return;
    if (maintien === repriseAccueil) {
      maintien.annule = annule;
      if (!annule) maintien.fin = e;
    } else if (!annule && maintien.balayage) {
      const { debut, noeud } = maintien;
      const dx = e.clientX - debut.clientX, dy = e.clientY - debut.clientY;
      if (noeud.closest('.page[data-p]') && Math.abs(dx) > Math.max(42, Math.abs(dy))) {
        const zone = $('pages');
        const dernier = zone.querySelectorAll('.page').length - 1;
        allerPage(Math.max(0, Math.min(dernier, pageCourante() - Math.sign(dx))));
      }
      clic = maintien;
    }
    clearTimeout(maintien.minuteur);
    maintien = null;
  };
  const reprendre = (e) => {
    const cad = $('cadenas');
    if (!cad || cad.hidden || !maintien?.noeud.isConnected || document.body.classList.contains('edition')) return;
    maintien.dernier = e;
    repriseAccueil = maintien;
    clic = maintien;
    dispatchEvent(new Event('glisser-accueil'));
    cad.click();
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    clearTimeout(maintien?.minuteur); maintien = null; clic = null; repriseAccueil = null;
    if (!document.body.classList.contains('session-ouverte') || document.body.classList.contains('edition')
        || document.querySelector('dialog[open]') || !$('connexion').hidden) return;
    const noeud = e.target.closest('#pages .element[data-type], #dock [data-dock]:not([data-dock-fixe])');
    if (!noeud || e.target.closest('.retirer, .redim-widget')) return;
    const p = noeud.closest('.page');
    maintien = { noeud, debut: e, id: noeud.dataset.id ?? noeud.dataset.dock, type: noeud.dataset.type, pageId: p?.dataset.pageId };
    const ms = e.pointerType === 'mouse' ? 650 : 500;
    maintien.minuteur = setTimeout(() => {
      maintien.pret = true;
      if (e.pointerType === 'mouse') reprendre(e);
    }, ms);
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (maintien?.debut.pointerId !== e.pointerId) return;
    if (maintien === repriseAccueil) { maintien.dernier = e; return; }
    if (Math.hypot(e.clientX - maintien.debut.clientX, e.clientY - maintien.debut.clientY) <= 8) return;
    if (maintien.pret) { reprendre(e); return; }
    clearTimeout(maintien.minuteur);
    if (e.pointerType !== 'touch') { maintien = null; return; }
    const { debut, noeud, dernier = debut } = maintien;
    maintien.balayage = true;
    maintien.dernier = e;
    if (noeud.dataset.type !== 'pile' && Math.abs(e.clientY - debut.clientY) > Math.abs(e.clientX - debut.clientX)) {
      const page = noeud.closest('.page[data-p]');
      if (page) page.scrollTop += dernier.clientY - e.clientY;
    }
  }, true);
  document.addEventListener('pointerup', relacher(false), true);
  document.addEventListener('pointercancel', relacher(true), true);
  document.addEventListener('click', (e) => {
    if (!clic || !e.detail) return;
    clic = null;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
}

// Portrait étroit : échelle qui fait tenir le contenu dans la hauteur visible, avec 4 % de marge, entre 0,5 et 1.
// `contenu` et `dispo` sont mesurés à l'échelle `courante`, dans le même repère : leur rapport suffit. Pure (testée sous Node).
export function echellePortraitCible(courante, contenu, dispo) {
  if (!(contenu > 0) || !(dispo > 0)) return courante;
  return Math.max(PLANCHER_PORTRAIT, Math.min(1, courante * 0.96 * dispo / contenu));
}
// Hauteur réellement occupée par les éléments d'une page (du haut de la page au bas du dernier élément, plus la marge basse)
// et hauteur visible de la page. Tout est lu avec getBoundingClientRect pour rester dans un seul repère malgré le zoom de la racine.
function mesurerContenuPage(page) {
  const cadre = page.getBoundingClientRect();
  if (!cadre.height || !page.clientHeight) return null;
  const k = cadre.height / page.clientHeight;   // passage des pixels CSS de la page au repère de getBoundingClientRect
  let bas = 0;
  for (const it of page.querySelectorAll(':scope > .element')) bas = Math.max(bas, it.getBoundingClientRect().bottom);
  if (!bas) return null;
  const margeBasse = parseFloat(getComputedStyle(page).paddingBottom) * k;
  return { contenu: bas - cadre.top + page.scrollTop * k + margeBasse, dispo: cadre.height };
}

// Le navigateur n’émet aucun clic si l’icône pressée quitte la page avant le relâchement (#761) : l’accueil garde donc
// en place les icônes du Dock inchangées. L’éditeur, qui les décore, ne le demande pas : tout y est reconstruit.
const originesDock = new WeakMap();
export function poserDock(dock, voulus) {
  const libres = [...dock.children];
  const places = voulus.map(({ noeud, app }) => {
    // Les ouvertures mettent à jour le groupe créé par le rendu courant, même si son HTML est identique.
    if (noeud.classList.contains('dock-apps-recentes')) return noeud;
    const html = noeud.outerHTML;   // relevé avant le chargement des images, qui ajoute des classes
    const rang = libres.findIndex((n) => originesDock.get(n)?.html === html && originesDock.get(n).app === app);
    if (rang < 0) { originesDock.set(noeud, { html, app }); return noeud; }
    const [garde] = libres.splice(rang, 1);
    garde.onclick = noeud.onclick;   // la bibliothèque vise les pages du rendu courant
    return garde;
  });
  for (const n of [...dock.children]) if (!places.includes(n)) n.remove();
  places.forEach((n, i) => { if (dock.children[i] !== n) dock.insertBefore(n, dock.children[i] ?? null); });
}

export function rendre(d, { privees = false, session = privees, profil = 'tout', placerApp = null, edition = false, masquees = lirePagesMasquees(), garderDock = false } = {}) {
  const dispositionVue = redirigerReseauHistorique(redirigerElectriciteHistorique(d));
  const csrf = lireCsrf();
  const sourcesPrivees = session && Boolean(csrf) && csrf !== 'essai';
  nomSynology = session && privees ? d.reglages.equipements?.synology ?? '' : '';
  arreterMinuteurs();                                   // les widgets de la vue précédente cessent d'interroger le serveur
  definirApps(dispositionVue.apps, session);
  if (session) installerMaintienAccueil();
  ouverturesRecentes = new WeakMap();
  const pages = $('pages');
  // La grille d’accueil se calcule avec la réserve du dock, même si la bibliothèque était ouverte.
  pages.querySelector('.bibliotheque-active')?.classList.remove('bibliotheque-active');
  const grille = ajusterGrille(edition);
  const { cols, placee, compacte } = grille;
  const selection = filtrerPagesMasquees(pagesSelonProfil(dispositionVue, { session, privees, profil }), masquees);
  // Un module retiré ne doit pas engendrer une page de débordement vide.
  const accessible = (it) => !(it.type === 'systeme' && (!moduleDisponible(it.id) || SANS_ICONE.has(it.id) || (['maison', 'fichiers', 'electricite', 'freebox', 'synology', 'atelier3d'].includes(it.id) || (extensionPrivee(it.id) ?? APPS_SOURCES[it.id] ?? interfaceModule(it.id))?.sessionReelle) && !(session && privees)));
  const autorisees = selection.map(({ i, p }) => ({ i, p: { ...p, elements: p.elements.filter(accessible) } }));
  const visibles = pagesAffichees(autorisees, grille, (it) => {
    const ids = it.type === 'pile' ? dispositionVue.piles[it.id].widgets : [it.id];
    const tailles = ids.map((id) => {
      const widget = dispositionVue.widgets[id];
      return variantesDeclarees(widget.type)?.find(v => v.id === (widget.config?.variante ?? ''))?.tailles;
    }).filter(Boolean);
    return tailles[0]?.filter(([w, h]) => tailles.every(liste => liste.some(([a, b]) => w === a && h === b))) ?? [];
  });
  pages.replaceChildren();
  visibles.forEach(({ p, i }, rang) => {
    const page = el('section', { classe: p.prive ? 'page privee' : 'page', 'aria-label': `Page ${rang + 1}` + (p.prive ? ' (privée)' : ''), 'data-p': i, 'data-page-id': p.id });
    page.classList.toggle('page-grille', placee);
    if (placee && compacte) page.tabIndex = 0;
    const elements = p.elements.toSorted((a, b) => a.lig - b.lig || a.col - b.col);
    for (const it of elements) {
      const noeud = fabriquerElementPage(dispositionVue, { ...it, pagePrivee: Boolean(p.prive), sourcesPrivees });
      if (!noeud) continue;
      noeud.classList.add('element'); noeud.style.setProperty('--i', String(page.childElementCount));
      if ((it.type === 'widget' || it.type === 'pile') && noeud.tabIndex < 0 && !noeud.querySelector('.sorties-ouvrir')) noeud.tabIndex = 0;
      noeud.setAttribute('data-type', it.type); noeud.setAttribute('data-id', it.ancienId ?? it.id);
      Object.assign(noeud.style, placementAffiche(it, { placee, cols }));
      page.append(noeud);
    }
    pages.append(page);
  });
  const premiere = pages.firstElementChild;
  if (placee && premiere) {
    function mesurer() {
      if (pages.firstElementChild !== premiere) return;
      const pistes = mesuresPistes(getComputedStyle(premiere));
      const zoom = facteurContenuWidget(pistes);
      if (!Number.isFinite(zoom) || zoom <= 0) return false;
      pages.style.setProperty('--piste-courte', Math.min(pistes.largeur, pistes.hauteur) + 'px');
      pages.style.setProperty('--piste-hauteur', pistes.hauteur + 'px');
      $('ecran').style.setProperty('--zoom-el', String(zoom));
      return true;
    }
    // Safari peut encore renvoyer repeat() à la première lecture. Un zoom invalide
    // annulerait la réserve du Dock et augmenterait la hauteur disponible à tort.
    if (mesurer() === false) requestAnimationFrame(mesurer);
  }
  // Consultation en portrait compact : on mesure la page la plus haute et on réduit toute la page d'un même facteur pour qu'elle
  // tienne sans défilement vertical (décision du propriétaire, 25 novembre 2026). Les éléments s'y réempilent librement, d'où la mesure.
  // Correction du 26/11/2026 : on mesurait `scrollHeight` de la `.page`, boîte étirée à toute la hauteur de `#pages` ; le rapport ne
  // dépassait donc jamais 0,96 et chaque rendu réduisait encore de 4 % jusqu'au plancher 0,5 (boucle rendu → resize → rendu).
  // On mesure maintenant le bas réel du dernier élément, et l'échelle peut remonter jusqu'à 1 quand le contenu tient.
  if (compacte && !edition && innerHeight > innerWidth) {
    let contenu = 0, dispo = 0;
    for (const pg of pages.querySelectorAll('.page')) {
      const m = mesurerContenuPage(pg);
      if (m) { contenu = Math.max(contenu, m.contenu); dispo = dispo || m.dispo; }
    }
    if (contenu > 0 && dispo > 0) definirEchellePortrait(echellePortraitCible(lireEchellePortrait(), contenu, dispo));
  } else if (lireEchellePortrait() !== 1) definirEchellePortrait(1);
  // Les apps installées restent accessibles dans la bibliothèque même sans icône sur une page.
  const appsAutorisees = appsVisibles(dispositionVue, { session, privees });
  // L’éditeur authentifié doit aussi pouvoir placer une app encore absente de l’accueil.
  const appsAPlacer = session && placerApp ? Object.entries(dispositionVue.apps) : appsAutorisees;
  const appsBiblio = Object.fromEntries([...appsAPlacer.filter(([, app]) => !app.systeme), ...appsNativesVisibles({ session, privees })]);
  const sectionBiblio = bibliotheque(appsBiblio, visibles.length,
    (app, id, action) => app.systeme ? iconeSysteme(app.systeme, { action }) : iconeApp(app, { id, action }), placerApp);
  pages.append(sectionBiblio);
  const dernierePage = Math.max(0, visibles.length - 1);
  let departBibliotheque = dernierePage, entreeBibliotheque;
  const ouvrirBibliotheque = (e) => {
    departBibliotheque = Math.min(pageCourante(), dernierePage);
    entreeBibliotheque = e.currentTarget;
    allerPage(visibles.length);
  };
  sectionBiblio.addEventListener('bibliotheque-quittee', () => {
    entreeBibliotheque?.focus({ preventScroll: true });
    entreeBibliotheque = null;
    departBibliotheque = dernierePage;
  });
  // Sortie comme sur iPadOS : le trait d'accueil en bas de la bibliothèque (clic ou glissement vers le haut) ramène à la page de départ ; plus de croix.
  const traitBiblio = el('button', { type: 'button', classe: 'biblio-fermer trait-accueil', 'aria-label': 'Fermer la bibliothèque d’apps', title: 'Retour à l’accueil' });
  let glisseBiblio = null;
  traitBiblio.addEventListener('pointerdown', (e) => { if (e.isPrimary && e.button === 0) { glisseBiblio = { id: e.pointerId, y: e.clientY }; traitBiblio.setPointerCapture(e.pointerId); } });
  traitBiblio.addEventListener('pointerup', (e) => {
    if (glisseBiblio?.id === e.pointerId && (glisseBiblio.y - e.clientY > 24 || Math.abs(glisseBiblio.y - e.clientY) < 6)) allerPage(departBibliotheque);
    glisseBiblio = null;
  });
  traitBiblio.addEventListener('pointercancel', () => { glisseBiblio = null; });
  traitBiblio.addEventListener('click', (e) => { if (e.detail === 0) allerPage(departBibliotheque); });   // clavier (Entrée, Espace)
  sectionBiblio.append(traitBiblio);
  const bibli = el('button', { classe: 'app bibliotheque-bouton', type: 'button', 'aria-label': 'Bibliothèque d’apps' }, tuileSysteme('bibliotheque', '',
      svg('svg', { viewBox: '0 0 24 24', class: 'icone-biblio' }, [[3.5, 3.5], [13.5, 3.5], [3.5, 13.5], [13.5, 13.5]].map(([x, y], i) => svg('rect', { x, y, width: 7, height: 7, rx: 2, class: 'biblio-c' + i })))));
  bibli.onclick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect(), zone = pages.getBoundingClientRect();
    pages.querySelector('.bibliotheque').style.setProperty('--origine-biblio', `${rect.left + rect.width / 2 - zone.left}px 100%`);
    ouvrirBibliotheque(e);
  };
  const dock = $('dock');
  const ids = iconesDock(dispositionVue.dock.filter((id) => {
    const natif = idSystemeDock(id);
    return natif ? appSystemePublique(natif) : !SANS_ICONE.has(dispositionVue.apps[id]?.systeme);
  }), { appStoreVisible: session && moduleDisponible('appstore') });
  const debutFixes = ids.findIndex(dockFixe);
  const voulus = ids.flatMap((id, i) => {
    const systeme = (interfaceModule(id) || extensionPrivee(id) || Object.hasOwn(SYSTEME, id)) && !['actualites', 'freebox', 'synology'].includes(id);
    const natif = idSystemeDock(id);
    const a = natif || systeme ? iconeSysteme(natif || id, { dansDock: true }) : iconeApp(dispositionVue.apps[id], { dansDock: true, id });
    if (natif) { a.dataset.type = 'systeme'; a.dataset.id = natif; }
    if (id === 'maison' && dispositionVue.maisonEnergieDock) a.dataset.maisonEnergie = 'true';
    if (id === 'freebox' && dispositionVue.freeboxReseauDock) a.dataset.rubriqueFreebox = 'Réseau';
    a.setAttribute('data-dock', id);
    if (dockFixe(id)) a.setAttribute('data-dock-fixe', '');
    const debutGroupe = i > 0 && i === debutFixes;
    const icone = { noeud: a, app: dispositionVue.apps[id] };
    return debutGroupe ? [{ noeud: el('span', { classe: 'sep-dock', 'aria-hidden': 'true' }) }, icone] : [icone];
  });
  if (d.reglages.dock?.recentes === true) {
    const autorisees = new Set(appsAutorisees.map(([id]) => id));
    const recentes = el('span', { classe: 'dock-apps-recentes', role: 'group', 'aria-label': 'Apps récentes' });
    const actualiser = () => {
      const choix = appsRecentes(autorisees, ids);
      recentes.replaceChildren(...choix.map((id) => iconeApp(dispositionVue.apps[id], { dansDock: true, id })));
      recentes.hidden = !choix.length;
    };
    for (const [id, app] of appsAutorisees) {
      ouverturesRecentes.set(app, (source) => {
        noterAppRecente(id);
        if (source && recentes.firstElementChild === source) return;
        const focus = source && source === document.activeElement && recentes.contains(source);
        actualiser();
        if (focus) recentes.firstElementChild?.focus({ preventScroll: true });
      });
    }
    actualiser();
    voulus.push({ noeud: recentes });
  }
  if (d.reglages.dock?.bibliotheque !== false) {
    // Réglages est seul à gauche : la bibliothèque forme alors le second groupe.
    if (ids.length === 1) voulus.push({ noeud: el('span', { classe: 'sep-dock sep-dock-biblio', 'aria-hidden': 'true' }) });
    voulus.push({ noeud: bibli });
  }
  if (garderDock) poserDock(dock, voulus);
  else dock.replaceChildren(...voulus.map(({ noeud }) => noeud));
  dock.hidden = false;
  lierZoomDock(dock);
  actualiserFenetresReduites();
  const points = $('points');
  points.hidden = false;
  points.replaceChildren(...visibles.map(({ p, i }, rang) => el('button', { type: 'button', classe: p.prive ? 'point prive' : 'point', 'aria-label': `Page ${rang + 1}` + (p.prive ? ' (privée)' : ''), 'data-page-cible': i, onclick: () => allerPage(rang) })),
    el('button', { type: 'button', classe: 'point point-bibliotheque', 'aria-label': 'Bibliothèque d’apps', onclick: ouvrirBibliotheque }),
    // Rond « + » (visible seulement en mode édition) : déposer un élément dessus, ou cliquer, crée une nouvelle page.
    el('button', { type: 'button', classe: 'point nouvelle', 'aria-label': 'Nouvelle page', title: 'Nouvelle page', texte: '+', onclick: () => dispatchEvent(new CustomEvent('nouvelle-page')) }));
  majPoints();
}

// Numéro de la page affichée dans la disposition (même si des pages privées sont masquées avant elle).
export function pageReelle() { const pg = $('pages').querySelectorAll('.page')[pageCourante()]; return pg ? Number(pg.dataset.p) : 0; }
export function pageCourante() { return Math.round($('pages').scrollLeft / Math.max(1, $('pages').clientWidth)); }
