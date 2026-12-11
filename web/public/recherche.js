import { actionsModule } from './extensions-modules.js';
import { raccourciRecherche } from './navigation-clavier.js';
import { appsNativesVisibles, iconeSysteme, noterOuvertureApp } from './affichage.js';
import { el, lienSur, svg } from './dom.js';
import { appsVisibles, cleRecherche, suggestions } from './bibliotheque.js';
import { imageIconeApp } from './icones-apps.js';
import { cibleReglage, reglagesCorrespondants } from './recherche-reglages.js';

const APERCU_APPS = 3, APERCU_SITES = 3, APERCU_DESTINATIONS = 2, APERCU_REGLAGES = 3;
const ordre = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const motsDe = (texte) => cleRecherche(texte).split(/\s+/).filter(Boolean);
const correspond = (texte, mots) => mots.every((mot) => cleRecherche(texte).includes(mot));

export function appDansRecherche(disposition, id) {
  return !disposition.reglages?.recherche?.appsMasquees?.includes(id);
}

function catalogue(d, options) {
  if (d.reglages?.recherche?.apps === false) return [];
  return [...appsVisibles(d, options).filter(([, app]) => !app.systeme), ...appsNativesVisibles({ ...options, apps: d.apps })].flatMap(([id, app]) => {
    if (!appDansRecherche(d, app.systeme ?? id)) return [];
    const lien = lienSur(app.href);
    if (!lien && !app.systeme) return [];
    return [{ type: 'App', id, label: app.label, app, lien, hote: lien ? new URL(lien).hostname : '' }];
  });
}

function destinations(d, mots, { session = false, privees = false }) {
  const preferences = d.reglages?.recherche ?? {};
  const vuePrivee = session && privees;
  const resultats = [];
  let numeroVisible = 0;
  d.pages.forEach((p, page) => {
    if (p.prive && !vuePrivee) return;
    numeroVisible++;
    const ajouter = (type, id, label, cible = id) => {
      if (label && correspond(label, mots)) resultats.push({ type, id, label, page, cible });
    };
    if (preferences.pages !== false) ajouter('Page', null, 'Page ' + numeroVisible);
    const widget = (id, cible = id) => {
      const w = d.widgets[id];
      if (!w) return;
      if (w.type?.startsWith('prive-') ? vuePrivee && preferences.serveur !== false : preferences.pages !== false) {
        ajouter('Widget', id, w.label, cible);
      }
    };
    for (const it of p.elements) {
      if (it.type === 'dossier' && preferences.pages !== false) ajouter('Dossier', it.id, d.dossiers[it.id]?.label);
      if (it.type === 'widget') widget(it.id);
      if (it.type === 'pile') {
        const ids = d.piles?.[it.id]?.widgets ?? [];
        if (vuePrivee || !ids.some((id) => d.widgets[id]?.type?.startsWith('prive-'))) {
          for (const id of ids) widget(id, it.id);
        }
      }
    }
  });
  return resultats;
}

export function sectionsRecherche(d, requete, options = {}) {
  const mots = motsDe(requete);
  if (!mots.length) return { meilleurs: [], apps: [], sites: [], destinations: [], reglages: [], suggestions: [] };
  const cle = cleRecherche(requete);
  const score = ({ label }) => {
    const titre = cleRecherche(label);
    return titre === cle ? 0 : titre.startsWith(cle) ? 1 : 2;
  };
  const tri = (a, b) => score(a) - score(b) || ordre.compare(a.label, b.label);
  const toutes = catalogue(d, options);
  const apps = toutes.filter(({ label }) => correspond(label, mots)).sort(tri);
  const sites = toutes.filter(({ hote, label }) => hote && correspond(label + ' ' + hote, mots)).sort(tri);
  const cibles = destinations(d, mots, options).sort(tri);
  const reglages = reglagesCorrespondants(requete, { ...options, appVisible: id => appDansRecherche(d, id) });   // pages de Réglages, avec leur chemin (administrateur seulement)
  const meilleurs = (apps.length ? apps : sites.length ? sites : cibles.length ? cibles : reglages).slice(0, 3);
  const frequentes = suggestionsRecherche(d, options, apps).filter((a) => !meilleurs.includes(a));
  return { meilleurs,
    apps, sites, destinations: cibles, reglages, suggestions: frequentes };
}

export function resultatsRecherche(d, requete, options = {}) {
  const { apps, sites, destinations } = sectionsRecherche(d, requete, options);
  const ids = new Set(apps.map(({ id }) => id));
  return [...apps, ...destinations, ...sites.filter(({ id }) => !ids.has(id))].slice(0, 40);
}

const CLE_RECENTES = 'nexus-recherches-recentes';
const NB_RECENTES = 8;
function lireRecentes(sessionPrivee) {
  const cle = CLE_RECENTES + (sessionPrivee ? '-privees' : '');
  try {
    const liste = JSON.parse(localStorage.getItem(cle) ?? '[]');
    return Array.isArray(liste) ? liste.filter((v) => typeof v === 'string' && v.length <= 100).slice(0, NB_RECENTES) : [];
  } catch { return []; }
}
function memoriser(requete, sessionPrivee) {
  const texte = requete.trim().slice(0, 100);
  if (!texte) return;
  const liste = [texte, ...lireRecentes(sessionPrivee).filter((v) => cleRecherche(v) !== cleRecherche(texte))].slice(0, NB_RECENTES);
  try { localStorage.setItem(CLE_RECENTES + (sessionPrivee ? '-privees' : ''), JSON.stringify(liste)); } catch { /* Stockage facultatif. */ }
}
export function suggestionsRecherche(disposition, options = {}, apps = catalogue(disposition, options)) {
  const nombre = disposition.reglages?.recherche?.suggestions;
  if (![3, 5, 8].includes(nombre)) return [];
  const frequentes = suggestions(apps.filter((a) => a.lien).map((a) => [a.id, a.app]), undefined, nombre);
  const rangs = new Map(frequentes.map(([id], i) => [id, i]));
  const rang = (a) => rangs.get(a.id) ?? Infinity;
  return apps.toSorted((a, b) => rang(a) - rang(b) || ordre.compare(a.label, b.label)).slice(0, nombre);
}

function iconeResultat(entree) {
  if (entree.app?.systeme) return iconeSysteme(entree.app.systeme).querySelector('.tuile');
  if (entree.app) return imageIconeApp(entree.app.icone, { classe: 'recherche-icone' }, { id: entree.id });
  return el('span', { classe: 'recherche-symbole', 'aria-hidden': 'true', texte: { Page: '▤', Widget: '▦', Dossier: '▣', Réglage: '⚙', Article: '☰', Service: '◉' }[entree.type] });
}

export function installerRecherche({ lire, autorisee }) {
  const evenements = new AbortController(), options = { signal: evenements.signal };
  let dialogue = null, ouverture = null;
  const pages = document.getElementById('pages');
  const fermer = () => {
    if (!dialogue) return;
    const ancien = dialogue, retour = ouverture;
    dialogue = null;
    ouverture = null;
    ancien.close();
    ancien.remove();
    // Le navigateur rend d’ordinaire le focus à l’élément d’ouverture (showModal). Safari ne le fait pas toujours, et cet
    // élément peut avoir disparu (#547) : le focus est alors rendu ici, avec repli sur le bouton de recherche. Un focus déjà
    // placé ailleurs (résultat choisi, Réglages ouverts) n’est jamais déplacé.
    if (document.activeElement && document.activeElement !== document.body) return;
    const cible = retour?.isConnected && retour !== document.body ? retour : document.getElementById('ouvrir-recherche');
    cible?.focus({ preventScroll: true });
  };

  function ouvrir() {
    if (dialogue || !autorisee()) return false;
    ouverture = document.activeElement;
    // Motif combobox à liste : le focus reste dans le champ, l’option active est désignée par aria-activedescendant.
    const champ = el('input', { type: 'search', role: 'combobox', 'aria-label': 'Rechercher dans le portail', placeholder: 'Recherche',
      'aria-autocomplete': 'list', 'aria-controls': 'recherche-liste', 'aria-expanded': 'true', 'aria-haspopup': 'listbox',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', maxlength: 100, autofocus: true });
    const loupe = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      svg('circle', { cx: 11, cy: 11, r: 6.5 }), svg('path', { d: 'M16 16l4.5 4.5' }));
    const zone = el('div', { classe: 'recherche-resultats', id: 'recherche-liste', role: 'listbox', 'aria-label': 'Résultats' });
    const statut = el('p', { classe: 'recherche-statut', 'aria-hidden': 'true' });   // l’annonce vocale passe par `choix`
    // Annonce du nombre de résultats (zone vocale visuellement masquée).
    const choix = el('p', { classe: 'recherche-annonce', role: 'status', 'aria-live': 'polite' });
    let actif = 0, boutons = [], tout = false, tousLesSites = false, articles = [], minuterieContenus, annulerContenus;
    dialogue = el('dialog', { classe: 'recherche-rapide', 'aria-label': 'Recherche rapide', closedby: 'any' },
      el('label', { classe: 'recherche-entete' }, loupe, champ), statut, zone, choix);
    const instance = dialogue;
    instance.addEventListener('close', () => { clearTimeout(minuterieContenus); annulerContenus?.(); if (dialogue === instance) fermer(); });
    instance.addEventListener('keydown', (e) => {
      // Un champ de recherche natif peut consommer Échap pour effacer le texte.
      if (e.key !== 'Escape' || e.isComposing || e.target.closest('dialog') !== instance) return;
      e.preventDefault();
      fermer();
    });
    if (!('closedBy' in instance)) {
      const dehors = (e) => {
        const r = instance.getBoundingClientRect();
        return e.target === instance && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
      };
      let departDehors = false;
      instance.addEventListener('pointerdown', (e) => { departDehors = dehors(e); });
      instance.addEventListener('click', (e) => { if (departDehors && dehors(e)) fermer(); });
    }

    function selectionner(entree) {
      const { disposition, session, privees } = lire();
      const courants = champ.value.trim() ? [...Object.values(sectionsRecherche(disposition, champ.value, { session, privees })).flat(), ...articles.filter(a => appDansRecherche(disposition, a.module))]
        : suggestionsRecherche(disposition, { session, privees });
      const autorisee = courants.find((r) => r.type === entree.type && r.id === entree.id && r.lien === entree.lien && r.page === entree.page);
      if (!autorisee) { rendre(); return; }
      if (disposition.reglages?.recherche?.recentes) memoriser(champ.value, session && privees);
      fermer();
      if (autorisee.type === 'Service') { lire().ouvrirService?.(autorisee.id, document.getElementById('ouvrir-recherche')); return; }
      if (autorisee.type === 'Réglage') {
        const cible = cibleReglage(autorisee);
        if (cible?.type === 'app') window.dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: cible.id } }));
        else if (cible) lire().ouvrirReglages?.(cible.section, cible.sous);
        return;
      }
      if (autorisee.lien) {
        if (autorisee.app) noterOuvertureApp(autorisee.app);
        window.open(autorisee.lien, '_blank', 'noopener,noreferrer');
        return;
      }
      if (autorisee.app?.systeme) {
        const bouton = iconeSysteme(autorisee.app.systeme);
        // Les apps natives utilisent les mêmes gestionnaires que les boutons de l’accueil.
        const section = pages.querySelector('.bibliotheque');
        section?.append(bouton);
        bouton.click();
        bouton.remove();
        return;
      }
      const page = [...pages.querySelectorAll('.page[data-p]')].find((n) => Number(n.dataset.p) === autorisee.page);
      if (!page) return;
      pages.scrollTo({ left: pages.clientWidth * [...pages.children].indexOf(page), behavior: 'instant' });
      page.inert = false;
      const cible = [...page.querySelectorAll('[data-id]')].find((n) => n.dataset.id === autorisee.cible) || pages;
      if (!cible.matches('a,button,[tabindex]')) cible.tabIndex = -1;
      cible.focus({ preventScroll: true });
    }
    function marquer() {
      boutons.forEach((bouton, i) => {
        bouton.classList.toggle('selectionne', i === actif);
        bouton.setAttribute('aria-selected', String(i === actif));
      });
      if (boutons[actif]) champ.setAttribute('aria-activedescendant', boutons[actif].id);
      else champ.removeAttribute('aria-activedescendant');
    }
    function bloc(titre, lignes, { tuiles = false, sites = false, action } = {}) {
      if (!lignes.length) return null;
      const conteneur = el('div', { classe: 'recherche-liste' },
          lignes.map((entree) => el(sites ? 'a' : 'button', {
            type: sites ? null : 'button', classe: 'recherche-action', role: 'option', 'aria-selected': 'false',
            href: sites ? entree.lien : null, target: sites ? '_blank' : null, rel: sites ? 'noopener noreferrer' : null,
            onclick: (e) => { e.preventDefault(); selectionner(entree); },
          }, iconeResultat(entree), el('span', { classe: 'recherche-libelle' }, el('span', { texte: entree.label }),
              sites ? el('small', { texte: entree.detail || entree.hote })
              : entree.chemin?.length > 1 ? el('small', { texte: entree.chemin.join(' › ') })   // chemin dans les Réglages
                : entree.type === 'Service' ? el('small', { texte: 'Service · ' + entree.detail })
                : !entree.app && !tuiles ? el('small', { texte: entree.type }) : null))));
      conteneur.classList.toggle('recherche-tuiles', tuiles);
      return el('section', { classe: 'recherche-section', role: 'group', 'aria-label': titre },
        el('header', { classe: 'recherche-section-entete' }, el('h2', { texte: titre, 'aria-hidden': 'true' }), action), conteneur);
    }
    const rendre = ({ conserverDefilement = false } = {}) => {
      const precedent = actif;
      const defilement = zone.scrollTop;
      const { disposition, session, privees, contenusPrives } = lire();
      const options = { session, privees };
      const saisie = champ.value.trim();
      const { meilleurs, apps, sites, destinations, reglages, suggestions } = sectionsRecherche(disposition, saisie, options);
      const recentes = !saisie && disposition.reglages?.recherche?.recentes ? lireRecentes(session && privees) : [];
      const visible = id => appDansRecherche(lire().disposition, id);
      const commande = saisie && contenusPrives ? actionsModule('recherche', () => ({ saisie }), saisie, visible) : null;
      const contenusVisibles = articles.filter(a => visible(a.module));
      statut.textContent = saisie && !meilleurs.length && !contenusVisibles.length && (!commande || commande.hidden) ? 'Aucun résultat.' : '';
      const contenus = [
        commande,
        bloc('Meilleur résultat', meilleurs, { tuiles: true }),
        bloc('Suggestions', saisie ? [...suggestions, ...(tout ? destinations : destinations.slice(0, APERCU_DESTINATIONS))]
          : suggestionsRecherche(disposition, options)),
        bloc('Apps', tout ? apps : apps.slice(0, APERCU_APPS)),
        bloc('Réglages', tout ? reglages : reglages.slice(0, APERCU_REGLAGES)),
        bloc('Articles', contenusVisibles.filter((a) => a.type === 'Article'), { sites: true }),
        bloc('Services', contenusVisibles.filter((a) => a.type === 'Service')),
        bloc('Sites web', tousLesSites || tout ? sites : sites.slice(0, APERCU_SITES), {
          sites: true, action: sites.length > APERCU_SITES && !tousLesSites && !tout
            ? el('button', { type: 'button', classe: 'recherche-action recherche-plus', role: 'option', 'aria-selected': 'false', 'aria-label': 'Plus de sites web',
              texte: 'Plus', onclick: () => { tousLesSites = true; rendre({ conserverDefilement: true }); champ.focus({ preventScroll: true }); } }) : null,
        }),
        recentes.length ? el('section', { classe: 'recherche-section', role: 'group', 'aria-label': 'Récentes' }, el('h2', { texte: 'Récentes', 'aria-hidden': 'true' }),
          el('div', { classe: 'recherche-liste' }, recentes.map((v) => el('button', { type: 'button', classe: 'recherche-action', role: 'option', 'aria-selected': 'false',
            texte: v, onclick: () => { champ.value = v; saisir(); champ.focus(); } })))) : null,
      ];
      zone.replaceChildren(...contenus.filter(Boolean));
      if (!tout && (apps.length > APERCU_APPS || sites.length > APERCU_SITES && !tousLesSites || destinations.length > APERCU_DESTINATIONS || reglages.length > APERCU_REGLAGES)) {
        zone.append(el('button', { type: 'button', classe: 'recherche-action recherche-plus-resultats', texte: 'Afficher plus de résultats',
          role: 'option', 'aria-selected': 'false', onclick: () => { tout = true; rendre({ conserverDefilement: true }); champ.focus({ preventScroll: true }); } }));
      }
      boutons = [...zone.querySelectorAll('.recherche-action')];
      boutons.forEach((bouton, i) => { bouton.id = 'recherche-option-' + i; });
      actif = conserverDefilement && precedent < boutons.length ? precedent : 0;
      zone.scrollTop = conserverDefilement ? defilement : 0;
      marquer();
      champ.setAttribute('aria-expanded', String(boutons.length > 0));
      const nombre = boutons.filter((b) => !b.matches('.recherche-plus, .recherche-plus-resultats')).length;
      choix.textContent = saisie ? (nombre ? nombre + (nombre > 1 ? ' résultats' : ' résultat') : 'Aucun résultat') : '';
    };
    // Contenus des apps (articles…) : une requête GET bornée, annulée à chaque frappe et à la fermeture.
    function chercherContenus() {
      clearTimeout(minuterieContenus);
      annulerContenus?.();
      const saisie = champ.value.trim();
      if (saisie.length < 2 || lire().disposition.reglages?.recherche?.apps === false) return;
      minuterieContenus = setTimeout(async () => {
        const controle = new AbortController(), delai = setTimeout(() => controle.abort(), 3000);
        annulerContenus = () => controle.abort();
        try {
          // Avec une vraie session privée, la route privée ajoute les contenus privés ; sans elle, ou si elle refuse, la route publique.
          const demande = (url, credentials) => fetch(url + '?q=' + encodeURIComponent(saisie), { signal: controle.signal, credentials, cache: 'no-store' });
          let reponse = lire().contenusPrives ? await demande('/admin/api/prive/recherche', 'same-origin') : null;
          if (!reponse?.ok) reponse = await demande('/api/recherche', 'omit');
          if (!reponse.ok) return;
          const { resultats } = await reponse.json();
          if (controle.signal.aborted || champ.value.trim() !== saisie) return;
          articles = (Array.isArray(resultats) ? resultats : []).slice(0, 12).flatMap((r) => {
            const detail = typeof r?.detail === 'string' ? r.detail.slice(0, 120) : '';
            if (typeof r?.titre !== 'string' || !r.titre) return [];
            if (r.type === 'Service') return typeof r.cible === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(r.cible)
              ? [{ type: 'Service', module: r.module, id: r.cible, label: r.titre.slice(0, 160), detail }] : [];
            const lien = typeof r.lien === 'string' ? lienSur(r.lien) : null;
            return lien ? [{ type: 'Article', module: r.module, id: lien, label: r.titre.slice(0, 160), detail, lien }] : [];
          });
          rendre({ conserverDefilement: true });
        } catch { /* Contenus facultatifs : annulation, délai ou réseau. */ }
        finally { clearTimeout(delai); }
      }, 250);
    }
    function saisir() {
      tout = false;
      tousLesSites = false;
      articles = [];
      rendre();
      chercherContenus();
    }
    champ.addEventListener('input', saisir);
    champ.addEventListener('keydown', (e) => {
      if (e.isComposing || !boutons.length || !['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'Enter') { boutons[actif].click(); return; }
      actif = (actif + (e.key === 'ArrowDown' ? 1 : -1) + boutons.length) % boutons.length;
      marquer();
      boutons[actif].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    document.body.append(dialogue);
    rendre();
    dialogue.showModal();
    return true;
  }

  window.addEventListener('keydown', (e) => {
    if (raccourciRecherche(e) && ouvrir()) e.preventDefault();
  }, options);
  let depart;
  pages.addEventListener('touchstart', (e) => {
    const t = e.touches[0], rect = pages.getBoundingClientRect(), page = e.target.closest('.page');
    depart = e.touches.length === 1 && page?.scrollTop === 0 && t.clientY > rect.top + rect.height * .2 &&
      t.clientY < rect.bottom - rect.height * .2 && !e.target.closest('input,button,select')
      ? { x: t.clientX, y: t.clientY } : null;
  }, { ...options, passive: true });
  pages.addEventListener('touchend', (e) => {
    if (depart) {
      const t = e.changedTouches[0];
      if (t.clientY - depart.y > 70 && Math.abs(t.clientX - depart.x) < 40) ouvrir();
    }
    depart = null;
  }, { ...options, passive: true });
  pages.addEventListener('touchcancel', () => { depart = null; }, options);
  return { ouvrir, fermer, supprimer() { fermer(); evenements.abort(); } };
}
