import { equiperFenetre, lireOuvertureApps, restaurerFenetre, equiperBarreApp, contexteApp, el, jsonGet, svg, fuseauReglages, jourCivil, localeReglages, ordreSemaine, partiesHeure, rangDansSemaine } from '/app/socle.js';

const FILTRES = { serie: 'Séries', film: 'Films', album: 'Albums', demande: 'Demandes' };
const SOURCES = { sonarr: 'Sonarr', radarr: 'Radarr', seerr: 'Seerr' };
const ETATS = { telecharge: 'Téléchargé', 'en-cours': 'En cours', manquant: 'Manquant' };
const VUES = ['Jour', 'Semaine', 'Mois', 'Année', 'Agenda'];
const FLECHES = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const date = (jour) => new Date(jour + 'T00:00:00Z');
const iso = (d) => d.toISOString().slice(0, 10);
export function heurePlanning(heure) {
  if (typeof heure !== 'string') return null;
  const resultat = /^([01]?\d|2[0-3])(?::([0-5]\d)|[\s\u00a0\u202f]*h(?:[\s\u00a0\u202f]*([0-5]\d))?)$/.exec(heure);
  return resultat ? { heure: Number(resultat[1]), minute: Number(resultat[2] ?? resultat[3] ?? 0) } : null;
}
// Sorties du mois à lister : le mois en cours commence aujourd’hui, les autres mois restent entiers.
export function joursAgenda(jours, { mois, fin }, aujourdHui) {
  const debut = aujourdHui > mois && aujourdHui < fin ? aujourdHui : mois;
  return jours.filter((cle) => cle >= debut && cle < fin).sort();
}

// Calendriers masqués, retenus sur l’appareil : seuls des noms de catégorie connus sont relus.
const CLE_MASQUES = 'iportail-calendrier-masques';
export function lireFiltres(stockage) {
  let masques = [];
  try { masques = JSON.parse(stockage.getItem(CLE_MASQUES)) ?? []; } catch { /* réglage illisible ou stockage refusé */ }
  return new Set(Object.keys(FILTRES).filter((id) => !Array.isArray(masques) || !masques.includes(id)));
}
export function retenirFiltres(stockage, filtres) {
  try { stockage.setItem(CLE_MASQUES, JSON.stringify(Object.keys(FILTRES).filter((id) => !filtres.has(id)))); }
  catch { /* navigation privée : le choix vaut pour cette ouverture */ }
}

// Un geste du doigt nettement horizontal change de période : vers la gauche pour la suivante.
export function sensBalayage(dx, dy) {
  return Math.abs(dx) < 60 || Math.abs(dx) < 1.5 * Math.abs(dy) ? 0 : dx < 0 ? 1 : -1;
}

// Rang du jour dans la semaine affichée (0 = premier jour choisi dans Langue et région ; lundi par défaut).
const rangSemaine = (jour) => rangDansSemaine(date(jour).getUTCDay());

function ajouterJour(jour, nombre) {
  const d = date(jour);
  d.setUTCDate(d.getUTCDate() + nombre);
  return iso(d);
}

export function calendrierMois(jour) {
  const mois = jour.slice(0, 7) + '-01';
  const suivant = date(mois);
  suivant.setUTCMonth(suivant.getUTCMonth() + 1);
  const fin = iso(suivant), lundi = ajouterJour(mois, -rangSemaine(mois));
  // Six semaines dans tous les mois (docs/DECISIONS.md) : la grille remplit toujours sa hauteur, jours voisins en grisé.
  const jours = Array.from({ length: 42 }, (_, i) => ajouterJour(lundi, i));
  // La lecture couvre une semaine autour du mois, et au moins toute la grille affichée.
  const finGrille = ajouterJour(jours.at(-1), 1), finSemaine = ajouterJour(fin, 7);
  return { mois, fin, jours, fenetre: { debut: ajouterJour(mois, -7), fin: finGrille > finSemaine ? finGrille : finSemaine } };
}

function decalerMois(jour, nombre) {
  const d = date(jour.slice(0, 7) + '-01');
  d.setUTCMonth(d.getUTCMonth() + nombre + 1, 0);
  d.setUTCDate(Math.min(Number(jour.slice(8)), d.getUTCDate()));
  return iso(d);
}

export function decalerPeriodeCalendrier(jour, vue, sens) {
  if (vue === 'Jour' || vue === 'Semaine') return ajouterJour(jour, sens * (vue === 'Jour' ? 1 : 7));
  return decalerMois(jour, sens * (vue === 'Année' ? 12 : 1));
}

export function chercherSortiesCalendrier(elements, recherche) {
  const normaliser = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');
  const mots = normaliser(recherche).trim().split(/\s+/);
  if (!mots[0]) return [];
  return elements.filter(({ titre, detail }) => {
    const texte = normaliser([titre, detail].filter(Boolean).join(' '));
    return mots.every((mot) => texte.includes(mot));
  });
}

function picto(d) {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d }));
}

function bouton(texte, action, attrs = {}) {
  return el('button', { type: 'button', texte, onclick: action, ...attrs });
}

function pastille(type) {
  return el('span', { classe: 'cal-pastille', 'data-categorie': type, 'aria-hidden': 'true' });
}

const stockageLocal = () => {
  try { return globalThis.localStorage; } catch { return undefined; }
};

// Les sorties publiques n’ont ni source ni état : rien d’« indisponible » à annoncer.
export const mentionsSortie = (e) => [e.heure || 'Toute la journée', SOURCES[e.source] || 'Sorties publiques',
  ETATS[e.etat] || (e.source ? 'État indisponible' : null)].filter(Boolean).join(' · ');

// Avec `ouvrir`, la ligne entière est un bouton qui ouvre la fiche de la sortie.
function fiche(e, ouvrir) {
  const texte = (bloc, ligne) => [el(bloc.titre, { texte: e.titre }),
    e.detail ? el(ligne, { texte: e.detail }) : null,
    el(ligne, { texte: mentionsSortie(e) })];
  if (!ouvrir) return el('li', { classe: 'cal-evenement' }, pastille(e.type), el('div', {}, texte({ titre: 'strong' }, 'p')));
  return el('li', {}, el('button', { type: 'button', classe: 'cal-evenement', 'aria-haspopup': 'dialog', onclick: ouvrir },
    pastille(e.type), el('span', {}, texte({ titre: 'strong' }, 'span'))));
}

export function ouvrirApp({ source, autorise, prive, autoriseContenusPrives }) {
  return ouvrirCalendrier({ source, prive, autorise: prive ? () => autorise() && autoriseContenusPrives() : autorise });
}

export function ouvrirCalendrier({ prive = false, autorise = () => true, lire = jsonGet, source, maintenant = new Date() } = {}) {
  if (!autorise() || document.body.classList.contains('edition') || document.querySelector('dialog[open]')) return null;
  const id = prive ? 'calendrier-prive' : 'calendrier';
  if (restaurerFenetre(id)) return document.querySelector('.cal-fenetre[open]');
  const contexte = contexteApp({ id: 'calendrier', prive, mode: lireOuvertureApps(), choix: VUES, accueil: 'Mois', autorise });
  const aujourdHui = jourCivil(maintenant);
  const locale = localeReglages();
  const format = (options) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options });
  const MOIS = format({ month: 'long', year: 'numeric' });
  const NOM_MOIS = format({ month: 'long' });
  const JOUR = format({ weekday: 'long', day: 'numeric', month: 'long' });
  const DATE_COURTE = format({ day: 'numeric', month: 'short' });
  const semaineCourte = format({ weekday: 'short' });
  const JOURS = Array.from({ length: 7 }, (_, i) => semaineCourte.format(new Date(Date.UTC(2026, 10, 23 + i))));
  let jour = aujourdHui, vue = contexte.ouvrir(), jourDetail, sortieDetail, origineDetail, lecture, cleLue;
  const ecart = maintenant - Date.now();
  let donnees = null, dernierRendu;   // [mois, groupes] du dernier rendu : la feuille des calendriers s'ouvre sur l'état affiché
  const filtres = lireFiltres(stockageLocal());
  const dialogue = el('dialog', { classe: 'cal-fenetre', 'aria-label': 'Calendrier des sorties' });
  const titre = el('h1', { classe: 'cal-periode', 'aria-live': 'polite', tabindex: -1 });
  const statut = el('p', { classe: 'cal-statut', role: 'status' });
  const zone = el('div', { classe: 'cal-zone' });
  const mini = el('div', { classe: 'cal-mini' });
  const filtresDialogue = el('dialog', { classe: 'cal-detail', 'aria-labelledby': 'cal-filtres-titre' });
  const detail = el('dialog', { classe: 'cal-detail', 'aria-labelledby': 'cal-detail-titre' });
  const titreDetail = el('h2', { id: 'cal-detail-titre' });
  const corpsDetail = el('div');
  detail.append(el('header', {}, titreDetail,
    bouton('×', () => detail.close(), { 'aria-label': 'Fermer le détail', autofocus: true })), corpsDetail);
  detail.addEventListener('close', () => {
    jourDetail = null;
    if (origineDetail?.isConnected) origineDetail.focus();
    else if (origineDetail?.dataset.jour) zone.querySelector(`[data-jour="${origineDetail.dataset.jour}"]`)?.focus();
  });

  function choisirVue(nom) {
    vue = nom;
    contexte.retenir(nom);
    recherche.value = '';
    naviguer(jour);
  }
  const segments = VUES.filter((nom) => nom !== 'Agenda').map((nom) => bouton(nom, () => choisirVue(nom),
    { 'aria-pressed': String(vue === nom) }));
  const recherche = el('input', { type: 'search', placeholder: 'Rechercher', 'aria-label': 'Rechercher les sorties du mois affiché',
    autocomplete: 'off', oninput: () => rendre(), onkeydown: (e) => {
      if (e.key !== 'Escape' || !recherche.value) return;
      e.preventDefault();
      recherche.value = '';
      rendre();
    } });
  const ouvrirFiltres = bouton('', () => { rendreMini(...(dernierRendu ?? [])); filtresDialogue.showModal(); }, { 'aria-label': 'Calendriers et filtres', 'aria-haspopup': 'dialog' });
  ouvrirFiltres.append(picto('M4 4h16v16H4zM9 4v16M12 9h5m-5 6h5'));
  const ouvrirAgenda = bouton('', () => choisirVue(vue === 'Agenda' ? 'Mois' : 'Agenda'), {
    'aria-label': 'Agenda', 'aria-pressed': 'false',
  });
  ouvrirAgenda.append(picto('M5 6h1m3 0h10M5 12h1m3 0h10M5 18h1m3 0h10'));
  // Barre d’app commune, variante à contrôle segmenté (comme le Calendrier d’iPadOS) : options à gauche, vues au centre, recherche à droite.
  const outils = equiperBarreApp(el('header', { classe: 'cal-outils', autofocus: true, tabindex: -1 }), {
    debut: [el('div', { classe: 'cal-commandes', role: 'group', 'aria-label': 'Options du calendrier' }, ouvrirFiltres, ouvrirAgenda)],
    centre: el('div', { classe: 'cal-segments', role: 'group', 'aria-label': 'Vue du calendrier' }, segments),
    fin: [el('div', { classe: 'cal-recherche', role: 'search' }, picto('M20 20l-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0z'), recherche)] });
  const navigation = el('div', { classe: 'cal-navigation' }, titre, el('div', {},
    bouton("Aujourd’hui", () => naviguer(aujourdHui), { classe: 'cal-aujourdhui' }),
    bouton('‹', () => avancer(-1), { 'aria-label': 'Période précédente' }),
    bouton('›', () => avancer(1), { 'aria-label': 'Période suivante' })));
  const categories = prive ? Object.keys(FILTRES) : ['serie', 'film', 'album'];
  const filtresVisibles = el('div', { classe: 'cal-filtres', role: 'group', 'aria-label': 'Filtrer les sorties' },
    categories.map((id) => el('label', {}, el('input', { type: 'checkbox', checked: filtres.has(id), onchange: (e) => {
      if (e.currentTarget.checked) filtres.add(id);
      else filtres.delete(id);
      retenirFiltres(stockageLocal(), filtres);
      rendre();
    } }), pastille(id), FILTRES[id])));
  filtresDialogue.append(el('header', {}, el('h2', { id: 'cal-filtres-titre', texte: 'Calendriers' }),
    bouton('×', () => filtresDialogue.close(), { 'aria-label': 'Fermer les calendriers', autofocus: true })),
  el('div', { classe: 'cal-laterale' }, mini, filtresVisibles));
  dialogue.append(outils, el('div', { classe: 'cal-corps' },
    el('section', { classe: 'cal-principale' }, navigation, statut, zone)));
  filtresDialogue.addEventListener('close', () => mini.replaceChildren());
  // Comme sur iPad : un balayage change de période ; au clavier, ← → et T (aujourd’hui) hors des champs et des grilles.
  let depart, balaye = false;
  zone.addEventListener('pointerdown', (e) => {
    balaye = false;
    depart = e.pointerType === 'touch' && e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY } : undefined;
  });
  zone.addEventListener('pointercancel', () => { depart = undefined; });
  zone.addEventListener('pointerup', (e) => {
    if (depart?.id !== e.pointerId) return;
    const sens = sensBalayage(e.clientX - depart.x, e.clientY - depart.y);
    depart = undefined;
    if (!sens) return;
    balaye = true;
    avancer(sens);
  });
  // Le clic qui termine un balayage ne doit pas ouvrir le jour resté sous le doigt.
  zone.addEventListener('click', (e) => {
    if (!balaye || !e.detail) return;
    balaye = false;
    e.stopPropagation();
  }, true);
  dialogue.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input, textarea, select')) return;
    const sens = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!sens && e.key.toLowerCase() !== 't') return;
    e.preventDefault();
    if (sens) avancer(sens);
    else naviguer(aujourdHui);
  });
  const origine = document.activeElement;
  const horloge = setInterval(placerMaintenant, 60_000);
  dialogue.addEventListener('close', () => {
    clearInterval(horloge);
    lecture?.abort();
    if (detail.open) detail.close();
    if (filtresDialogue.open) filtresDialogue.close();
    detail.remove();
    filtresDialogue.remove();
    dialogue.remove();
    origine?.focus();
  });

  function avancer(sens) {
    naviguer(decalerPeriodeCalendrier(jour, vue, sens));
  }

  function naviguer(cible) {
    if (cible < '0002-01-01' || cible > '9998-12-31') return;
    jour = cible;
    rendre();
    void actualiser();
  }

  function evenements() {
    const groupes = new Map();
    for (const e of donnees?.elements ?? []) {
      if (!filtres.has(e.type)) continue;
      if (!groupes.has(e.date)) groupes.set(e.date, []);
      groupes.get(e.date).push(e);
    }
    return groupes;
  }

  function rendreDetail(groupes) {
    if (!jourDetail) return;
    titreDetail.textContent = JOUR.format(date(jourDetail));
    const liste = (groupes.get(jourDetail) ?? []).filter((e) => !sortieDetail || sortieDetail === e.titre + '\n' + e.detail);
    corpsDetail.replaceChildren(liste.length ? el('ul', {}, liste.map((e) => fiche(e)))
      : el('p', { classe: 'cal-vide', texte: !donnees ? statut.textContent : 'Aucune sortie prévue ce jour.' }));
  }

  function ouvrirDetail(cible, depuis, sortie) {
    jourDetail = cible;
    sortieDetail = sortie && sortie.titre + '\n' + sortie.detail;
    origineDetail = depuis;
    rendreDetail(evenements());
    if (!detail.open) detail.showModal();
  }

  function grille(jours, libelle, groupes, { petit = false, semaine = false } = {}) {
    const jourActif = jours.includes(jour) ? jour : jours[0];
    const racine = el('div', { classe: 'cal-grille', role: 'grid', 'aria-label': libelle });
    racine.classList.toggle('cal-semaine', semaine);
    racine.append(el('div', { classe: 'cal-ligne cal-jours', role: 'row' },
      ordreSemaine(JOURS).map((nom) => {
        const entete = el('span', { role: 'columnheader', texte: nom });
        entete.classList.toggle('cal-weekend', nom === 'sam.' || nom === 'dim.');
        return entete;
      })));
    for (let i = 0; i < jours.length; i += 7) {
      racine.append(el('div', { classe: 'cal-ligne', role: 'row' }, jours.slice(i, i + 7).map((cle, colonne) => {
        const liste = groupes.get(cle) ?? [], horsMois = cle.slice(0, 7) !== jour.slice(0, 7);
        const resume = !petit && liste.length ? ', ' + liste.length + (liste.length === 1 ? ' sortie' : ' sorties') : '';
        const action = (e) => {
          if (petit) { naviguer(cle); filtresDialogue.close(); }
          else ouvrirDetail(cle, e.currentTarget);
        };
        const jourBouton = el('button', { type: 'button', classe: 'cal-jour', tabindex: cle === jourActif ? 0 : -1,
          'data-jour': cle, 'aria-label': JOUR.format(date(cle)) + resume, 'aria-current': cle === aujourdHui ? 'date' : null, onclick: action },
        el('span', { classe: 'cal-numero', texte: Number(cle.slice(8)) }),
        petit ? null : semaine ? el('span', { classe: 'cal-points' }, [...new Set(liste.map((e) => e.type))].map(pastille))
          // Vue mois : le titre de l'événement à côté de sa pastille (comme l'app Calendrier d'iPadOS), 3 lignes au plus puis « +N ».
          : el('span', { classe: 'cal-titres' }, liste.slice(0, 12).map((e) => el('span', { classe: 'cal-titre-evt', title: e.titre }, pastille(e.type), el('span', { classe: 'cal-titre-texte', texte: e.titre }))),
            liste.length ? el('small', { classe: 'cal-plus', hidden: true }) : null),
        semaine ? el('span', { classe: 'cal-resume-jour' }, liste.slice(0, 6).map((e) =>
          el('span', { 'data-categorie': e.type, texte: e.titre, title: e.titre })),
        liste.length > 6 ? el('small', { texte: '+' + (liste.length - 6) }) : null) : null);
        const cellule = el('div', { role: 'gridcell' }, jourBouton);
        cellule.classList.toggle('cal-weekend', [0, 6].includes(date(cle).getUTCDay()));
        cellule.classList.toggle('cal-hors-mois', horsMois);
        return cellule;
      })));
    }
    // Vue mois : autant de titres que la case en contient (le reste devient « +N »), recalculé à chaque changement de taille.
    if (!petit && !semaine && typeof ResizeObserver === 'function') {
      const ajuster = () => {
        for (const jourBouton of racine.querySelectorAll('.cal-jour')) {
          const titres = jourBouton.querySelector('.cal-titres');
          if (!titres) continue;
          const lignes = [...titres.querySelectorAll('.cal-titre-evt')], plus = titres.querySelector('.cal-plus');
          for (const l of lignes) l.hidden = false;
          if (plus) plus.hidden = true;
          if (!lignes.length || !jourBouton.clientHeight) continue;
          const numero = jourBouton.querySelector('.cal-numero');
          const dispo = jourBouton.clientHeight - (numero?.offsetHeight ?? 0) - 10;
          const hauteur = (lignes[0].offsetHeight || 14) + 2;
          const tient = Math.max(0, Math.floor(dispo / hauteur));
          if (lignes.length <= tient) continue;
          // Pas même une ligne sous le numéro (fenêtre basse, texte agrandi) : aucun titre n'est forcé, il déborderait de la case.
          // Le bouton du jour annonce toujours le nombre de sorties et ouvre leur détail.
          if (!tient) { for (const l of lignes) l.hidden = true; continue; }
          const garder = Math.max(0, tient - 1);   // une ligne est réservée au « +N »
          lignes.forEach((l, i) => { l.hidden = i >= garder; });
          if (plus) { plus.hidden = false; plus.textContent = '+' + (lignes.length - garder); }
        }
      };
      new ResizeObserver(() => requestAnimationFrame(ajuster)).observe(racine);
    }
    racine.addEventListener('keydown', (e) => {
      const cle = e.target.dataset.jour, delta = FLECHES[e.key];
      if (!cle || !delta || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const cible = ajouterJour(cle, delta);
      if (cible < '0002-01-01' || cible > '9998-12-31') return;
      const deja = racine.querySelector(`[data-jour="${cible}"]`);
      if (deja) {
        racine.querySelector('[tabindex="0"]').tabIndex = -1;
        deja.tabIndex = 0;
        deja.focus();
        return;
      }
      naviguer(cible);
      (petit ? mini : zone).querySelector(`[data-jour="${cible}"]`)?.focus();
    });
    return racine;
  }

  function agenda(groupes, { mois, fin }, depuis = aujourdHui) {
    const jours = joursAgenda([...groupes.keys()], { mois, fin }, depuis);
    if (!jours.length) return donnees && el('section', { classe: 'cal-liste-vide', role: 'status' },
      el('strong', { texte: 'Aucune sortie prévue' }),
      el('span', { texte: MOIS.format(date(mois)) + ' · Les prochaines dates apparaîtront ici.' }));
    return el('div', { classe: 'cal-agenda', onkeydown: (e) => {
      if (!e.target.dataset.jour || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const dateSuivante = jours[jours.indexOf(e.target.dataset.jour) + (e.key === 'ArrowDown' ? 1 : -1)];
      zone.querySelector(`[data-jour="${dateSuivante}"]`)?.focus();
    } }, jours.map((cle) => el('section', {}, el('h2', {}, bouton(JOUR.format(date(cle)),
      (e) => ouvrirDetail(cle, e.currentTarget), { 'data-jour': cle, 'aria-current': cle === aujourdHui ? 'date' : null })),
    el('ul', {}, groupes.get(cle).map((s) => fiche(s, (e) => ouvrirDetail(cle, e.currentTarget, s)))))));
  }

  function planning(jours, groupes, { semaine: grilleSemaine = false } = {}) {
    const compte = jours.reduce((somme, cle) => somme + (groupes.get(cle)?.length ?? 0), 0);
    const root = el('div', { classe: 'cal-planning',
      role: 'grid', 'aria-label': grilleSemaine ? 'Planning de la semaine' : 'Planning de la journée' });
    if (grilleSemaine) root.classList.add('cal-planning-semaine');
    const evenements = (cle) => groupes.get(cle) ?? [];
    const touteJournee = (cle) => evenements(cle).filter((e) => !heurePlanning(e.heure));
    const pourHeure = (cle, heure) => evenements(cle).filter((e) => heurePlanning(e.heure)?.heure === heure)
      .sort((a, b) => heurePlanning(a.heure).minute - heurePlanning(b.heure).minute);
    const fichePlanning = (cle, evenement) => {
      const b = bouton('', (e) => ouvrirDetail(cle, e.currentTarget), {
        classe: 'cal-planning-evenement', 'data-jour': cle, 'data-heure': evenement.heure || null,
        'aria-label': [JOUR.format(date(cle)), evenement.heure, evenement.titre].filter(Boolean).join(' · '), title: evenement.titre,
      });
      b.append(el('strong', { texte: evenement.titre }));
      if (evenement.heure) b.append(el('small', { texte: evenement.heure }));
      return b;
    };
    const entete = el('div', { classe: 'cal-planning-entete', role: 'row' },
      el('span', { classe: 'cal-planning-legende', role: 'columnheader', texte: 'Heure' }),
      jours.map((cle) => {
        const b = bouton('', (e) => ouvrirDetail(cle, e.currentTarget), {
          classe: 'cal-planning-jour' + (cle === aujourdHui ? ' cal-aujourdhui-cellule' : ''),
          role: 'columnheader', 'data-jour': cle, 'aria-current': cle === aujourdHui ? 'date' : null,
          'aria-label': JOUR.format(date(cle)), tabindex: cle === jour ? 0 : -1,
        });
        b.append(el('small', { texte: format({ weekday: 'short' }).format(date(cle)) }),
          el('strong', { texte: String(Number(cle.slice(8))) }));
        return b;
      }));
    const journee = el('div', { classe: 'cal-planning-toute-journee', role: 'row' },
      el('span', { classe: 'cal-planning-legende', role: 'rowheader', texte: 'Journée' }),
      jours.map((cle) => el('div', { classe: 'cal-planning-cellule', role: 'gridcell', 'data-jour': cle },
        touteJournee(cle).map((e) => fichePlanning(cle, e)))));
    const heures = Array.from({ length: 24 }, (_, heure) => el('div', {
      classe: 'cal-planning-heure', role: 'row', 'data-heure': String(heure),
    }, el('time', { datetime: `${String(heure).padStart(2, '0')}:00`, texte: `${String(heure).padStart(2, '0')}:00` }),
    jours.map((cle) => el('div', { classe: 'cal-planning-cellule', role: 'gridcell', 'data-jour': cle },
      pourHeure(cle, heure).map((e) => fichePlanning(cle, e))))));
    root.append(el('div', { classe: 'cal-planning-grille' }, entete, journee, heures));
    if (compte === 0) root.prepend(el('p', { classe: 'cal-planning-vide', role: 'status',
      texte: grilleSemaine ? 'Aucune sortie cette semaine.' : 'Aucune sortie prévue pour cette journée.' }));
    root.addEventListener('keydown', (e) => {
      const cle = e.target.dataset.jour;
      if (!cle || !FLECHES[e.key] || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const delta = grilleSemaine ? ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]) : FLECHES[e.key];
      if (!delta) return;
      e.preventDefault();
      const cible = ajouterJour(cle, delta);
      naviguer(cible);
      zone.querySelector(`.cal-planning-jour[data-jour="${cible}"]`)?.focus();
    });
    return root;
  }

  // Trait rouge de l’heure actuelle (vues Jour et Semaine), replacé chaque minute.
  function placerMaintenant() {
    zone.querySelector('.cal-maintenant')?.remove();
    const instant = new Date(Date.now() + ecart);
    const { heure, minute } = partiesHeure(instant, undefined, { heures: '24', fuseau: fuseauReglages() });
    const cellule = zone.querySelector(`.cal-planning-heure[data-heure="${Number(heure)}"] [data-jour="${jourCivil(instant)}"]`);
    if (!cellule) return;
    const trait = el('span', { classe: 'cal-maintenant', 'aria-hidden': 'true' });
    trait.style.top = (Number(minute) / 0.6) + '%';
    cellule.append(trait);
  }

  function rendreMini(mois = calendrierMois(jour), groupes = evenements()) {
    mini.replaceChildren(el('strong', { texte: MOIS.format(date(mois.mois)) }), grille(mois.jours, 'Mini-calendrier', groupes, { petit: true }));
  }

  function rendre() {
    const actif = document.activeElement, cleActive = actif?.dataset.jour;
    const moisActif = actif?.dataset.mois;
    const zoneActive = cleActive && (zone.contains(actif) ? zone : mini.contains(actif) ? mini : null);
    const mois = calendrierMois(jour), groupes = evenements();
    const lundi = ajouterJour(jour, -rangSemaine(jour));
    const semaine = Array.from({ length: 7 }, (_, i) => ajouterJour(lundi, i));
    if (vue === 'Mois' || vue === 'Agenda') {
      titre.replaceChildren(NOM_MOIS.format(date(jour)) + ' ', el('span', { texte: jour.slice(0, 4) }));
    } else {
      titre.textContent = { Jour: JOUR.format(date(jour)), Semaine: [semaine[0], semaine[6]]
        .map((cle) => DATE_COURTE.format(date(cle))).join(' – '), Année: jour.slice(0, 4) }[vue];
    }
    segments.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === vue)));
    ouvrirAgenda.setAttribute('aria-pressed', String(vue === 'Agenda'));
    // Le mini-calendrier n'existe que dans la feuille des calendriers : il est construit à son ouverture, puis tenu à jour tant qu'elle reste ouverte.
    dernierRendu = [mois, groupes];
    if (filtresDialogue.open) rendreMini(mois, groupes); else mini.replaceChildren();
    const contenu = contenuVue(groupes, mois, semaine);
    zone.replaceChildren(...(contenu ? [contenu] : []));
    placerMaintenant();
    if (moisActif) {
      (zone.querySelector(`[data-mois="${moisActif}"]`) ?? titre).focus({ preventScroll: true });
    }
    if (zoneActive) {
      const suivant = zoneActive.querySelector(`[data-jour="${cleActive}"]`) ?? zoneActive.querySelector('[data-jour]');
      if (suivant) {
        const precedent = zoneActive.querySelector('[tabindex="0"]');
        if (precedent) { precedent.tabIndex = -1; suivant.tabIndex = 0; }
        suivant.focus({ preventScroll: true });
      }
    }
    rendreDetail(groupes);
  }

  function contenuVue(groupes, mois, semaine) {
    if (recherche.value.trim()) {
      const resultats = new Map([...groupes].map(([cle, liste]) => [cle, chercherSortiesCalendrier(liste, recherche.value)])
        .filter(([, liste]) => liste.length));
      return el('div', {}, el('h2', { classe: 'cal-titre-recherche', texte: 'Résultats · ' + MOIS.format(date(jour)) }), agenda(resultats, mois, mois.mois));
    }
    if (vue === 'Agenda') return agenda(groupes, mois);
    if (vue === 'Année') return el('div', { classe: 'cal-annee' }, Array.from({ length: 12 }, (_, i) => {
      const debut = jour.slice(0, 4) + '-' + String(i + 1).padStart(2, '0') + '-01';
      const { jours } = calendrierMois(debut);
      const b = bouton('', () => {
        vue = 'Mois';
        contexte.retenir(vue);
        naviguer(debut);
      }, { 'aria-label': MOIS.format(date(debut)), 'data-mois': debut });
      b.append(el('strong', { texte: NOM_MOIS.format(date(debut)) }),
        el('span', { classe: 'cal-annee-jours', 'aria-hidden': 'true' }, jours.map((cle) =>
          el('span', { texte: cle.startsWith(debut.slice(0, 7)) ? Number(cle.slice(8)) : '',
            'data-aujourdhui': cle === aujourdHui && cle.startsWith(debut.slice(0, 7)) ? '' : null }))));
      return b;
    }));
    if (vue === 'Jour') return planning([jour], groupes);
    if (vue === 'Semaine') return planning(semaine, groupes, { semaine: true });
    return grille(mois.jours, titre.textContent, groupes);
  }

  async function actualiser() {
    const fenetre = calendrierMois(jour).fenetre;
    const cle = prive ? new URLSearchParams(fenetre).toString() : '';
    if (cle === cleLue) return;
    lecture?.abort();
    const requete = new AbortController();
    lecture = requete;
    cleLue = cle;
    donnees = null;
    statut.textContent = 'Chargement des sorties…';
    rendre();
    try {
      const resultat = await lire(prive ? '/admin/api/prive/sorties?' + cle : '/api/widget/sorties', { signal: requete.signal });
      if (requete.signal.aborted || !dialogue.open || !autorise()) return;
      // Le widget ne lit que la projection publique, même si le visiteur change de période.
      donnees = { ...resultat, elements: resultat.elements.filter((e) => Object.hasOwn(FILTRES, e.type) && (prive || e.type !== 'demande')) };
      const pannes = (donnees.indisponibles ?? []).map((id) => SOURCES[id]).filter(Boolean);
      statut.textContent = [!prive && 'Aperçu des prochaines sorties publiques.', donnees.demo && 'Données de démonstration.',
        pannes.length && ('Sources indisponibles · ' + pannes.join(', '))].filter(Boolean).join(' ');
      rendre();
      // Mois voisins préparés en silence : le serveur les garde en mémoire, la navigation devient instantanée (26/11/2026).
      if (prive) for (const sens of [1, -1]) {
        const voisin = new URLSearchParams(calendrierMois(decalerMois(jour, sens)).fenetre).toString();
        lire('/admin/api/prive/sorties?' + voisin, { signal: requete.signal }).catch(() => {});
      }
    } catch {
      if (requete.signal.aborted || !dialogue.open || !autorise()) return;
      statut.replaceChildren('Sorties indisponibles. ', bouton('Réessayer', () => { cleLue = undefined; void actualiser(); }));
      rendre();
    }
  }

  document.body.append(dialogue, detail, filtresDialogue);
  rendre();
  equiperFenetre(dialogue, outils, { id, titre: 'Calendrier', systeme: 'calendrier', privee: prive,
    conserver: false, autorise, source, rappel: () => ouvrirCalendrier({ prive, autorise, lire, source, maintenant }) });
  void actualiser();
  return dialogue;
}
