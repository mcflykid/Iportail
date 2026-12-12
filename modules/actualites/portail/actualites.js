import { creerRubriques } from './rubriques.js';
import { lireAffichage, memoriserAffichage } from './actualites-affichage.js';
import { equiperBalayage } from './actualites-balayage.js';
import { actionsModule, chargerFeuille, equiperFenetre, restaurerFenetre, equiperBarreApp, el, jsonGet, lienSur, svg, imageSiDisponible, api, lireCsrf } from '/app/socle.js';
import { creerTransitionArticle } from './transition-article.js';

// Couper à une séparation évite de transmettre un fragment de nom ou de clé qui échapperait au masquage.
const extrait = (texte, limite) => texte.length > limite ? texte.slice(0, limite).replace(/\S+$/u, '') : texte;

const CHEMIN = 'prive/actualites/';
const URL_API = '/admin/api/' + CHEMIN;
const RELATIF = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
const FILTRES = [['tous', 'Aujourd’hui'], ['non-lus', 'Non lus'], ['favoris', 'Favoris']];
const bouton = (texte, onclick, attributs = {}) => el('button', { type: 'button', texte, onclick, ...attributs });

// Les marquages envoyés restent suivis après la fermeture de la fenêtre, dans la même session.
// Les cartes lues restent en mémoire uniquement pendant la session authentifiée.
const versionCarte = a => JSON.stringify([a.titre, a.extrait, a.imageId, a.date]);
let marquagesSession;
globalThis.addEventListener?.('fin-session-privee', () => { marquagesSession = undefined; });

function attendreMarquage(reponse) {
  let minuteur;
  const delai = new Promise((fin) => { minuteur = setTimeout(fin, 1500); });
  return Promise.race([reponse, delai]).finally(() => clearTimeout(minuteur));
}

function signer(noeud, signe, texte) {
  noeud.title = texte;
  noeud.replaceChildren(el('span', { classe: 'actualites-signe', 'aria-hidden': 'true', texte: signe }),
    el('span', { classe: 'actualites-texte', texte }));
}

function age(date) {
  const minutes = Math.round((date.getTime() - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return RELATIF.format(minutes, 'minute');
  if (Math.abs(minutes) < 1440) return RELATIF.format(Math.round(minutes / 60), 'hour');
  return RELATIF.format(Math.round(minutes / 1440), 'day');
}

let nonLus = 0, versionCompteur = 0;

function majPastilleActualites(n) {
  versionCompteur++;
  nonLus = Number.isSafeInteger(n) && n > 0 ? n : 0;
  for (const icone of document.querySelectorAll('[data-systeme="actualites"]')) {
    const pastille = icone.querySelector('.pastille-module');
    if (!pastille) continue;
    pastille.hidden = !nonLus;
    pastille.textContent = nonLus > 99 ? '99+' : String(nonLus);
    icone.setAttribute('aria-label', nonLus ? `Actualités, ${nonLus} non lu${nonLus > 1 ? 's' : ''}` : 'Actualités');
  }
}

export function suivrePastille(autorise, surveiller) {
  return surveiller(document.body, URL_API + 'compteur', lire => actualiserPastilleActualites(autorise, lire), { global: true });
}

export function ouvrirApp({ source, autorise, autorisePrive }) {
  const prive = autorisePrive();
  return ouvrirActualites({ source, prive, autorise: prive ? autorisePrive : autorise });
}

export async function actualiserPastilleActualites(autorise, lire = () => jsonGet(URL_API + 'compteur')) {
  if (!autorise() || !document.querySelector('[data-systeme="actualites"]')) {
    majPastilleActualites(0);
    return;
  }
  majPastilleActualites(nonLus);
  const version = versionCompteur;
  try {
    const donnees = await lire();
    if (autorise() && version === versionCompteur) majPastilleActualites(donnees.nonLus);
  } catch { /* La fermeture de la session retire les icônes privées. */ }
}

function teinteChaine(cle) {
  const code = [...String(cle)].reduce((total, lettre) => (total * 31 + lettre.codePointAt(0)) >>> 0, 0);
  return code % 6;
}

const initiale = (nom) => nom.trim().slice(0, 1).toLocaleUpperCase('fr');
// Logo de la chaîne si le portail en a un (adresse locale de l'image), sinon l'initiale ; si l'image ne charge pas,
// l'initiale revient.
function avecLogo(noeud, nom, adresseLogo, classeImage) {
  if (!adresseLogo) { noeud.textContent = initiale(nom); return noeud; }
  const logo = el('img', { src: adresseLogo, alt: '', decoding: 'async', loading: 'lazy', classe: classeImage });
  logo.addEventListener('error', () => { logo.remove(); noeud.textContent = initiale(nom); }, { once: true });
  noeud.append(logo);
  return noeud;
}
export function pastilleChaine(nom, cle = nom, adresseLogo = null) {
  return avecLogo(el('span', { classe: 'actualites-pastille-chaine', 'data-teinte': teinteChaine(cle), 'aria-hidden': 'true' }), nom, adresseLogo, 'actualites-logo');
}

const ouverte = () => document.querySelector('.actualites-fenetre[open]');
export async function ouvrirActualites({ prive = true, autorise, source: origine }) {
  if (!autorise() || ouverte()) return;
  // Le style de l’app arrive avec elle : la fenêtre ne s’ouvre jamais sans lui. Une feuille introuvable n’empêche pas la lecture.
  await chargerFeuille('/app/modules/actualites/actualites.css').catch(() => {});
  if (!autorise() || ouverte()) return;
  const idFenetre = prive ? 'actualites' : 'actualites-visiteur';
  if (restaurerFenetre(idFenetre)) return;
  const apiLecture = prive ? URL_API : '/api/actualites/';
  const csrf = lireCsrf();
  const avecSession = prive && csrf && csrf !== 'essai';
  if (prive && marquagesSession?.csrf !== csrf) marquagesSession = { csrf, articles: new Map(), lectures: new Map() };
  const lectures = prive ? marquagesSession.lectures : null;
  const marquages = prive ? marquagesSession.articles : null;
  const logoChaine = (id) => /^[a-f0-9]{24}$/.test(id ?? '') ? apiLecture + 'image/' + id : null;
  let filtre = 'tous', source, categorie, page = 0, donnees, courant, operation = 0, modification = false;
  let recherche = '', delaiRecherche;
  let vuesEnregistrees = [], vueChoisie;
  let derniereLecture, positionListe = 0, vue = 'articles', parcouru = false;
  let selection = null;
  const titre = el('h1', { id: 'actualites-titre', tabindex: '-1', texte: 'Actualités' });
  const filtres = el('nav', { id: 'actualites-navigation', classe: 'actualites-filtres', 'aria-label': 'Navigation des actualités' });
  const statut = el('p', { role: 'status', classe: 'actualites-statut' });
  const liste = el('div', { classe: 'actualites-liste' });
  const lecteur = el('article', { classe: 'actualites-lecteur', hidden: true });
  const gestion = prive ? el('section', { classe: 'actualites-suivi', hidden: true }) : null;
  const champ = el('input', { type: 'search', name: 'recherche', maxlength: 100, enterkeyhint: 'search', autocomplete: 'off',
    'aria-label': 'Rechercher dans les articles', placeholder: 'Rechercher un article' });
  const loupe = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' },
    svg('circle', { cx: 10.5, cy: 10.5, r: 5.5 }), svg('path', { d: 'm15 15 4 4', 'stroke-linecap': 'round' }));
  const effacer = bouton('', () => {
    champ.value = '';
    champ.focus();
    appliquerRecherche();
  }, { 'aria-label': 'Effacer la recherche', hidden: true });
  effacer.append(svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' },
    svg('path', { d: 'm7 7 10 10M17 7 7 17', 'stroke-linecap': 'round' })));
  const barreRecherche = el('form', { role: 'search', classe: 'actualites-recherche', 'aria-label': 'Articles',
    onsubmit: (e) => { e.preventDefault(); appliquerRecherche(); if (barre.dataset.navigation === 'true') navigation(false); } }, loupe, champ, effacer);
  champ.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault();
    if (e.key === 'Escape' && !e.isComposing && champ.value && !selection) {
      e.preventDefault();
      e.stopPropagation();
      effacer.click();
    }
  });
  champ.addEventListener('input', (e) => {
    effacer.hidden = !champ.value;
    clearTimeout(delaiRecherche);
    if (!e.isComposing) delaiRecherche = setTimeout(appliquerRecherche, 250);
  });
  champ.addEventListener('compositionend', () => {
    clearTimeout(delaiRecherche);
    delaiRecherche = setTimeout(appliquerRecherche, 250);
  });
  const rubriques = creerRubriques();
  const principauxFixes = el('div');
  const rechercher = bouton('Rechercher', () => {
    barreRecherche.hidden = false;
    rechercher.setAttribute('aria-expanded', 'true');
    champ.focus();
  }, { 'aria-expanded': 'false' });
  barreRecherche.hidden = true;
  filtres.append(el('div', { classe: 'actualites-actions' }, rechercher, rubriques.modifier),
    barreRecherche, principauxFixes, rubriques.panneau);
  const contenu = el('section', { classe: 'actualites-contenu', 'aria-label': 'Actualités' }, statut, liste, lecteur, gestion);
  const ouvrirNav = bouton('‹ Rubriques', () => navigation(barre.dataset.navigation !== 'true'),
    { classe: 'actualites-navigation', 'aria-controls': filtres.id, 'aria-expanded': 'false' });
  const modeSelection = avecSession ? bouton('Sélectionner', () => basculerSelection(),
    { classe: 'actualites-selection-mode', hidden: true }) : null;
  const compteurSelection = el('p', { role: 'status' });
  const erreurSelection = el('p', { role: 'alert', classe: 'actualites-statut' });
  const marquerLus = bouton('Marquer comme lu', () => marquerSelection(true));
  const marquerNonLus = bouton('Marquer comme non lu', () => marquerSelection(false));
  const piedSelection = el('footer', { classe: 'actualites-actions actualites-selection-pied' },
    compteurSelection, marquerLus, marquerNonLus, erreurSelection);
  // Barre d’app commune : « ‹ Rubriques » (retour nommé, en compact) à gauche, titre centré.
  const barre = equiperBarreApp(el('header', { classe: 'actualites-entete' }), { debut: [ouvrirNav], titre });
  const corps = el('div', { classe: 'actualites-corps' }, filtres, contenu);
  const fenetre = el('dialog', { classe: 'actualites-fenetre', 'aria-labelledby': titre.id }, barre, corps);
  const transitionArticle = creerTransitionArticle(document, () =>
    !document.body.classList.contains('reduire-animations') && !matchMedia('(prefers-reduced-motion: reduce)').matches);

  function navigation(ouverte, rendreFocus = true) {
    barre.dataset.navigation = corps.dataset.navigation = String(ouverte);
    ouvrirNav.setAttribute('aria-expanded', String(ouverte));
    ouvrirNav.textContent = ouverte ? 'Fermer les rubriques' : '‹ Rubriques';
    if (ouverte) (filtres.querySelector('[aria-pressed="true"]') || filtres.querySelector('button'))?.focus();
    else if (rendreFocus) ouvrirNav.focus();
  }

  function ouvrirOptions() {
    const options = liste.querySelector('.actualites-options');
    if (options?.hidden) liste.querySelector('.actualites-plus').click();
  }
  corps.addEventListener('pointerdown', e => {
    const options = liste.querySelector('.actualites-options');
    if (options && !options.hidden && !options.parentElement.contains(e.target)) liste.querySelector('.actualites-plus').click();
  });
  corps.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && barre.dataset.navigation === 'true' && ouvrirNav.getClientRects().length) {
      e.preventDefault();
      navigation(false);
    }
  });
  fenetre.addEventListener('cancel', (e) => {
    if (e.defaultPrevented) return;
    if (selection) {
      e.preventDefault();
      basculerSelection();
      return;
    }
    if (vue !== 'lecteur') return;
    e.preventDefault();
    void chargerListe({ focus: true, retour: true });
  });

  const active = (numero) => operation === numero && fenetre.open && autorise();
  function appliquerRecherche(erreur) {
    clearTimeout(delaiRecherche);
    effacer.hidden = !champ.value;
    if (vue !== 'articles' || !fenetre.open || modification || champ.value.trim() === recherche) return;
    void chargerListe({ erreur, saisie: true });
  }

  function parametres() {
    const p = new URLSearchParams({ filtre });
    if (source !== undefined) p.set('source', source);
    if (categorie !== undefined) p.set('categorie', categorie);
    if (recherche) p.set('recherche', recherche);
    return p;
  }

  function groupe(nom, choix) {
    return el('div', { classe: 'actualites-groupe', role: nom ? 'group' : null, 'aria-label': nom },
      nom && el('h2', { texte: nom }), el('div', {}, choix));
  }

  function dessinerFiltres() {
    const { sources = [], categories = [] } = donnees ?? {};
    const changer = (valeurs) => {
      if (modification) return;
      ({ filtre, source, categorie } = valeurs);
      vueChoisie = undefined;
      page = 0;
      void chargerListe({ focus: ouvrirNav.getClientRects().length > 0 });
    };
    const cle = filtres.querySelector('button:focus')?.dataset.choix;
    const choix = (nom, id, actif, action, icone) => el('button', { type: 'button', 'aria-pressed': String(actif),
      'data-choix': id, title: nom, onclick: action }, icone, el('span', { classe: 'actualites-libelle', texte: nom }));
    const symbole = (texte) => el('span', { classe: 'actualites-symbole', 'aria-hidden': 'true', texte });
    const principaux = (prive ? FILTRES : FILTRES.slice(0, 1)).map(([id, nom], i) => choix(nom, id,
      vue !== 'suivi' && filtre === id && (id === 'non-lus' || (source === undefined && categorie === undefined)),
      () => changer(id === 'non-lus' ? { filtre: filtre === id && (source !== undefined || categorie !== undefined) ? 'tous' : id,
        source, categorie } : { filtre: id }), symbole(['▤', '○', '☆'][i])));
    const bibliotheque = principaux.splice(1);
    if (prive) principaux.push(choix('Suivi', 'suivi', vue === 'suivi', afficherGestion, symbole('☷')));
    principauxFixes.replaceChildren(...[
      groupe(null, principaux),
      vuesEnregistrees.length ? groupe('Vues enregistrées', vuesEnregistrees.map((enregistree) => choix(
        enregistree.nom, 'vue:' + enregistree.id, vue !== 'suivi' && vueChoisie === enregistree.id, () => rouvrirVue(enregistree),
        svg('svg', { classe: 'actualites-symbole actualites-icone-vue', viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', 'stroke-width': 1.8, 'aria-hidden': 'true' },
        svg('path', { d: 'M6 4h12v16l-6-4-6 4z', 'stroke-linejoin': 'round' }))))) : null,
    ].filter(Boolean));
    rubriques.remplir({
      Bibliothèque: prive ? el('div', {}, bibliotheque) : null,
      Sujets: categories.length ? el('div', {}, categories.map((nom) => choix(nom, 'cat:' + nom,
        vue !== 'suivi' && categorie === nom, () => changer({ filtre: filtre === 'non-lus' ? filtre : 'tous', categorie: nom,
          source: sources.find((s) => s.id === source)?.categorie === nom ? source : undefined }), symbole('#')))) : null,
      Chaînes: sources.length ? el('div', {}, sources.map((s) => choix(s.titre, 'src:' + s.id, vue !== 'suivi' && source === s.id,
        () => changer({ filtre: filtre === 'non-lus' ? filtre : 'tous', source: s.id,
          categorie: categorie === s.categorie ? categorie : undefined }), pastilleChaine(s.titre, s.id, logoChaine(s.logoId))))) : null,
    });
    if (cle) [...filtres.querySelectorAll('button')].find((b) => b.dataset.choix === cle)?.focus({ preventScroll: true });
  }

  function rouvrirVue(enregistree) {
    if (modification) return;
    vueChoisie = enregistree.id;
    ({ filtre, source, categorie } = enregistree.filtres);
    champ.value = enregistree.filtres.recherche;
    effacer.hidden = !champ.value;
    page = 0;
    void chargerListe({ focus: ouvrirNav.getClientRects().length > 0 });
  }

  function dialogueVue(declencheur, enregistree, supprimer = false) {
    const chemin = 'vues' + (enregistree ? '/' + enregistree.id : '');
    const titre = supprimer ? 'Supprimer « ' + enregistree.nom + ' » ?' : enregistree ? 'Renommer la vue' : 'Enregistrer la vue';
    const nom = supprimer ? null : el('input', { name: 'nom', type: 'text', maxlength: 60, required: true, autofocus: true });
    if (enregistree && nom) nom.value = enregistree.nom;
    const valider = el('button', { type: 'submit', 'data-destructif': supprimer, texte: supprimer ? 'Supprimer' : 'Enregistrer' });
    const aide = el('p', { role: 'alert', classe: 'actualites-statut' });
    const annuler = bouton('Annuler', () => dialogue.close(), { autofocus: supprimer });
    const dialogue = el('dialog', { classe: 'actualites-dialogue-vue', 'aria-labelledby': 'actualites-titre-vue' },
      el('h2', { id: 'actualites-titre-vue', texte: titre }),
      el('form', { onsubmit: soumettre },
        nom && el('label', {}, 'Nom de la vue', nom), aide, el('div', { classe: 'actualites-actions' }, annuler, valider)));
    let enCours = false;
    dialogue.addEventListener('cancel', (e) => { if (enCours) e.preventDefault(); });
    dialogue.addEventListener('close', () => {
      dialogue.remove();
      if (declencheur.isConnected) declencheur.focus({ preventScroll: true });
    }, { once: true });
    fenetre.append(dialogue);
    dialogue.showModal();

    async function soumettre(e) {
      e.preventDefault();
      if (enCours || !autorise()) return;
      const nomSaisi = nom?.value.trim();
      if (nom && !nomSaisi) { aide.textContent = 'Indiquez un nom de vue.'; nom.focus(); return; }
      enCours = annuler.disabled = valider.disabled = true;
      aide.textContent = '';
      const method = supprimer ? 'DELETE' : enregistree ? 'PATCH' : 'POST';
      const corps = supprimer ? undefined : enregistree ? { nom: nomSaisi }
        : { nom: nomSaisi, filtres: { filtre, source, categorie, recherche: champ.value.trim() } };
      const r = await api(CHEMIN + chemin, { method, corps });
      enCours = annuler.disabled = valider.disabled = false;
      if (!fenetre.open || !autorise()) return;
      if (r.statut === 401) { dispatchEvent(new CustomEvent('session-expiree')); return; }
      if (!r.ok) {
        aide.textContent = r.statut === 409 ? 'Vous avez déjà 20 vues enregistrées.' : 'Modification impossible. Réessayez.';
        return;
      }
      vuesEnregistrees = r.donnees.vues;
      dialogue.close();
      if (supprimer) vueChoisie = undefined;
      else vueChoisie = enregistree?.id ?? vuesEnregistrees.at(-1)?.id;
      dessinerFiltres();
      if (!supprimer && champ.value.trim() !== recherche) return void chargerListe({ focus: true });
      dessinerListe();
      ouvrirOptions();
      liste.querySelector('[data-action-vue]')?.focus({ preventScroll: true });
    }
  }

  // Feuille d’action comme sur iPad : le marquage groupé ne s’annule pas, il se confirme.
  function confirmerToutLu(declencheur, nombre) {
    const feuille = el('dialog', { classe: 'actualites-feuille', 'aria-labelledby': 'actualites-titre-feuille' },
      el('h2', { id: 'actualites-titre-feuille',
        texte: nombre > 1 ? `Marquer ${nombre} articles comme lus ?` : 'Marquer 1 article comme lu ?' }),
      bouton('Tout marquer comme lu', () => {
        feuille.close();
        void ecrire('tout-lire?' + parametres(), {}, () => {
          modification = false;
          void chargerListe({ focus: true });
        }, statut, null);
      }),
      bouton('Annuler', () => feuille.close(), { autofocus: true }));
    feuille.addEventListener('close', () => {
      feuille.remove();
      if (declencheur.isConnected) declencheur.focus({ preventScroll: true });
    });
    fenetre.append(feuille);
    feuille.showModal();
  }

  // La clé null couvre « Tout marquer comme lu », dont les articles sont choisis par le serveur.
  function marquagesEnCours(ids) {
    const enCours = ids ? [marquages.get(null), ...ids.map((id) => marquages.get(id))] : marquages.values();
    return [...new Set(enCours)].filter(Boolean);
  }

  function envoyerMarquage(chemin, corps, ids, automatique = false) {
    const cles = ids ?? [null];
    const reponse = api(CHEMIN + chemin, { method: 'POST', corps }).finally(() => {
      for (const id of cles) marquages.delete(id);
    });
    const marquage = { reponse, automatique };
    for (const id of cles) marquages.set(id, marquage);
    return reponse;
  }

  async function ecrire(chemin, corps, suite, message = statut, ids) {
    if (modification || !fenetre.open || !autorise() || lireCsrf() !== csrf) return;
    modification = true;
    // Les lectures en cours ne doivent pas réafficher un état antérieur à l'écriture.
    const numero = ++operation;
    try {
      const suivi = ids !== undefined;
      const attente = suivi ? marquagesEnCours(ids) : [];
      if (attente.length) {
        const termines = await attendreMarquage(Promise.all(attente.map((m) => m.reponse)));
        if (!active(numero) || lireCsrf() !== csrf) return;
        if (!termines) {
          const type = attente.every((m) => m.automatique) ? ' automatique' : '';
          message.textContent = `Un marquage${type} est encore en cours. Réessayez.`;
          return;
        }
      }
      const r = suivi ? await attendreMarquage(envoyerMarquage(chemin, corps, ids))
        : await api(CHEMIN + chemin, { method: 'POST', corps });
      if (!active(numero) || lireCsrf() !== csrf) return;
      if (!r) {
        message.textContent = 'Résultat du marquage indéterminé. Confirmation du serveur en attente.';
        return;
      }
      if (r.statut === 401) { dispatchEvent(new CustomEvent('session-expiree')); return; }
      if (!r.ok) { message.textContent = 'Modification impossible.'; return; }
      message.textContent = '';
      suite?.(r.donnees);
      if (Number.isSafeInteger(r.donnees?.nonLus)) majPastilleActualites(r.donnees.nonLus);
      else void actualiserPastilleActualites(autorise);
      return true;
    } finally { modification = false; }
  }

  function quitterSelection() {
    if (!selection) return;
    selection = null;
    piedSelection.remove();
    modeSelection.textContent = 'Sélectionner';
  }

  function basculerSelection(id) {
    if (!modeSelection || modeSelection.hidden || !autorise()) return;
    if (selection) {
      quitterSelection();
      dessinerListe();
      ouvrirOptions();
      modeSelection.focus({ preventScroll: true });
      return;
    }
    if (modification) return;
    // Une lecture déclenchée juste avant la sélection ne doit plus ouvrir l’article.
    operation++;
    transitionArticle.annuler();
    selection = new Set(id ? [id] : []);
    modeSelection.textContent = 'Terminé';
    erreurSelection.textContent = '';
    corps.append(piedSelection);
    dessinerListe();
    const cases = casesSelectionnables();
    (cases.find((c) => c.value === id) ?? cases[0])?.focus();
  }

  const casesSelectionnables = () => [...liste.querySelectorAll('[data-selection-article]')].filter((c) => !c.disabled);

  function actualiserSelection() {
    const n = selection.size;
    const nombre = n > 1 ? `${n} articles sélectionnés` : `${n} article sélectionné`;
    if (compteurSelection.textContent !== nombre) compteurSelection.textContent = nombre;
    marquerLus.disabled = marquerNonLus.disabled = n === 0;
    liste.querySelector('[data-selection-tout]').textContent = n === casesSelectionnables().length
      ? 'Tout désélectionner' : 'Tout sélectionner';
  }

  function basculerTout() {
    if (modification) return;
    const cases = casesSelectionnables();
    const cocher = selection.size < cases.length;
    selection.clear();
    for (const c of cases) {
      c.checked = cocher;
      if (cocher) selection.add(c.value);
    }
    erreurSelection.textContent = '';
    actualiserSelection();
  }

  async function marquerSelection(lu) {
    if (modification || !selection?.size || !autorise()) return;
    const depuisAction = { selection: true, position: contenu.scrollTop };
    erreurSelection.textContent = '';
    liste.inert = true;
    piedSelection.setAttribute('aria-busy', 'true');
    try {
      const ids = [...selection];
      const reussi = await ecrire('articles', { ids, lu }, undefined, erreurSelection, ids);
      if (!fenetre.open || !autorise()) return;
      const erreur = erreurSelection.textContent;
      if (reussi || !selection) void chargerListe({ focus: Boolean(selection), depuisAction, erreur });
      else appliquerRecherche(erreur);
    } finally {
      liste.inert = false;
      piedSelection.setAttribute('aria-busy', 'false');
    }
  }

  function meta(a) {
    const date = new Date(a.date);
    return el('span', { classe: 'actualites-meta' }, el('span', { texte: a.source }),
      el('time', { datetime: date.toISOString(), texte: age(date) }));
  }

  async function chargerListe({ focus = false, retour = false, depuisAction, erreur, saisie = false } = {}) {
    if (modification) return;
    const depuisLecteur = vue === 'lecteur';
    quitterSelection();
    if (modeSelection) modeSelection.hidden = true;
    transitionArticle.annuler();
    clearTimeout(delaiRecherche);
    const terme = champ.value.trim();
    if (recherche !== terme) {
      page = 0;
      if (vuesEnregistrees.find((v) => v.id === vueChoisie)?.filtres.recherche !== terme) vueChoisie = undefined;
    }
    recherche = terme;
    const numero = ++operation;
    if (!saisie) navigation(false, false);
    if (gestion) {
      gestion.hidden = true;
      gestion.replaceChildren();
    }
    function afficherListe() {
      courant = null;
      vue = 'articles';
      lecteur.hidden = true;
      lecteur.replaceChildren();
      rechercher.hidden = false;
      if (champ.value) rechercher.setAttribute('aria-expanded', 'true');
      barreRecherche.hidden = rechercher.getAttribute('aria-expanded') !== 'true';
      liste.hidden = false;
      ouvrirNav.hidden = false;
    }
    if (!retour) {
      afficherListe();
      liste.replaceChildren();
      contenu.scrollTop = 0;
      if (focus) titre.focus({ preventScroll: true });
      statut.textContent = erreur || 'Chargement…';
    }
    const p = parametres();
    p.set('page', page);
    try {
      let attenteMarquage = '';
      if (depuisLecteur && marquages?.size) {
        const confirmation = Promise.all(marquagesEnCours(null).map((m) => m.reponse));
        if (!await attendreMarquage(confirmation)) {
          attenteMarquage = 'Marquage en cours. La liste peut changer après confirmation.';
          void confirmation.then(() => {
            if (!active(numero)) return;
            if (vue === 'lecteur') void chargerListe({ focus, retour, depuisAction, erreur });
            else void chargerListe({ depuisAction: { position: contenu.scrollTop }, erreur });
          });
        }
      }
      if (!active(numero)) return;
      const adressePublique = '/api/actualites?vue=app' + (recherche ? '&' + p : '');
      const resultat = await jsonGet(prive ? URL_API + 'articles?' + p : adressePublique);
      if (!active(numero)) return;
      if (prive && !resultat.articles.length && page > 0) { page--; return chargerListe({ focus, retour, depuisAction, erreur }); }
      const articleRetour = retour ? resultat.articles.find((a) => a.id === derniereLecture) : undefined;
      const photoLecteur = lecteur.querySelector('.actualites-photo img');
      const avecImage = Boolean(photoLecteur?.naturalWidth && articleRetour?.imageId === courant?.imageId);
      function presenterListe() {
        if (!active(numero)) return [];
        afficherListe();
        donnees = resultat;
        if (prive) majPastilleActualites(donnees.nonLus);
        dessinerFiltres();
        statut.textContent = erreur || attenteMarquage || (recherche && !prive && resultat.total > 0
          ? `${resultat.total} résultat${resultat.total > 1 ? 's' : ''}` : '');
        dessinerListe(avecImage ? derniereLecture : undefined);
        if (retour) contenu.scrollTop = positionListe;
        if (depuisAction) contenu.scrollTop = depuisAction.position;
        const cible = articleRetour ? carteArticle(derniereLecture) : undefined;
        const commande = depuisAction?.selection ? (!modeSelection.hidden && modeSelection)
          : depuisAction && [...liste.querySelectorAll('[data-actions-article]')].find((b) => b.dataset.actionsArticle === depuisAction.id);
        // Après « article suivant », la carte lue peut être hors de l’écran : on l’y ramène.
        if (retour && parcouru) cible?.scrollIntoView({ block: 'nearest' });
        if (focus && commande && commande === modeSelection) ouvrirOptions();
        if (focus) (commande || cible || liste.querySelector('h2'))?.focus({ preventScroll: true });
        return elementsCarte(cible, avecImage);
      }
      if (articleRetour) transitionArticle.jouer(elementsLecteur(avecImage), presenterListe);
      else presenterListe();
    } catch {
      if (active(numero)) {
        afficherListe();
        statut.textContent = erreur ? `${erreur} Articles indisponibles.` : 'Articles indisponibles.';
        liste.replaceChildren(bouton('Réessayer', () => chargerListe({ focus: true })));
        if (focus) liste.querySelector('button').focus({ preventScroll: true });
      }
    }
  }

  function image(a, { lecteur = false, prioritaire = false } = {}) {
    if (!/^[a-f0-9]{24}$/.test(a.imageId ?? '')) return null;
    return imageSiDisponible(apiLecture + 'image/' + a.imageId, { loading: lecteur || prioritaire ? 'eager' : 'lazy' },
      { auEchec: (n) => (lecteur ? n.parentElement : n)?.remove() });
  }

  // Commande segmentée : de vrais boutons radio (flèches, lecteur d’écran). Le changement redessine la liste,
  // le focus revient donc sur le choix actif de la nouvelle commande.
  function controleAffichage(enListe) {
    const choix = [['cartes', 'Cartes'], ['liste', 'Liste']].map(([valeur, texte]) => el('label', { classe: 'actualites-segment' },
      el('input', { type: 'radio', name: 'actualites-affichage', value: valeur, checked: (valeur === 'liste') === enListe,
        onchange: () => {
          if (modification || !donnees) return;
          memoriserAffichage(valeur);
          dessinerListe();
          ouvrirOptions();
          liste.querySelector('.actualites-segment input:checked')?.focus({ preventScroll: true });
        } }),
      el('span', { texte })));
    return el('div', { classe: 'actualites-segmente', role: 'radiogroup', 'aria-label': 'Affichage des articles' }, choix);
  }

  function dessinerListe(imagePrioritaire) {
    const { suivante, configure, nonLusSelection, sources } = donnees;
    const articles = prive ? donnees.articles : donnees.articles.filter((a) => {
      if (source !== undefined) return a.sourceId === source;
      if (categorie !== undefined) return sources.find((s) => s.id === a.sourceId)?.categorie === categorie;
      return true;
    });
    if (modeSelection) modeSelection.hidden = !articles.some((a) => !a.archive);
    const enregistree = vuesEnregistrees.find((v) => v.id === vueChoisie);
    const nom = enregistree?.nom ?? sources.find((s) => s.id === source)?.titre ?? categorie ?? FILTRES.find(([id]) => id === filtre)[1];
    const une = !enregistree && !recherche && filtre === 'tous' && source === undefined && categorie === undefined && page === 0;
    const actionVue = (texte, supprimer = false) => bouton(texte, (e) => {
      dialogueVue(e.currentTarget, enregistree, supprimer);
    }, { 'aria-haspopup': 'dialog', 'data-action-vue': '' });
    const enListe = lireAffichage() === 'liste';
    const options = el('div', { classe: 'actualites-options', id: 'actualites-options', hidden: true },
      controleAffichage(enListe),
      avecSession && articles.length ? actionsModule('titres', () => ({ articles: articles.slice(0, 20).map(a => ({
        titre: extrait(a.titre, 240), source: a.source, auteur: a.auteur })) })) : null,
      selection ? null : modeSelection,
      !selection && prive && nonLusSelection > 0 ? bouton('Tout marquer comme lu', (e) => confirmerToutLu(e.currentTarget, nonLusSelection),
        { 'aria-haspopup': 'dialog' }) : null,
      !selection && avecSession && !enregistree ? actionVue('Enregistrer cette vue') : null,
      !selection && enregistree ? actionVue('Renommer la vue') : null,
      !selection && enregistree ? actionVue('Supprimer la vue', true) : null);
    const plus = bouton('', () => afficherOptions(options.hidden), { classe: 'actualites-plus',
      'aria-label': "Plus d'actions", 'aria-expanded': 'false', 'aria-controls': options.id });
    plus.append(svg('svg', { viewBox: '0 0 24 24', width: 24, height: 24, fill: 'currentColor', 'aria-hidden': 'true' },
      ...[5, 12, 19].map(cx => svg('circle', { cx, cy: 12, r: 2 }))));
    function afficherOptions(ouvert) {
      options.hidden = !ouvert;
      plus.setAttribute('aria-expanded', String(ouvert));
    }
    const menu = el('div', { classe: 'actualites-menu', onkeydown: e => {
      if (e.key !== 'Escape' || options.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      afficherOptions(false);
      plus.focus();
    } }, plus, options);
    const date = une ? el('span', { classe: 'actualites-date', texte: ' ' + new Intl.DateTimeFormat('fr',
      { day: 'numeric', month: 'long' }).format(new Date()) }) : null;
    const enTete = el('div', { classe: 'actualites-actions actualites-titre-page' },
      el('h2', { tabindex: '-1', texte: nom }, date),
      selection ? bouton('Tout sélectionner', basculerTout, { 'data-selection-tout': '' }) : null,
      selection ? modeSelection : null, menu);
    const vide = prive && !configure ? 'Ajoutez une chaîne dans Suivi.'
      : recherche ? 'Aucun résultat dans cette sélection.'
        : filtre === 'non-lus' ? 'Aucun article non lu.' : filtre === 'favoris' ? 'Aucun favori.' : 'Aucun article dans cette sélection.';
    const balayage = {};
    const cartes = articles.map((a, index) => {
      const enUne = !enListe && une && index < 2;
      // Liste : ni photo ni logo, donc aucune requête vers les images.
      const visuel = enListe ? null : avecLogo(el('span', { classe: 'actualites-visuel', 'data-teinte': teinteChaine(a.sourceId), 'aria-hidden': 'true' }),
        a.source, logoChaine(sources.find((s) => s.id === a.sourceId)?.logoId), 'actualites-logo');
      const photo = enListe ? null : image(a, { prioritaire: enUne || a.id === imagePrioritaire });
      if (photo) visuel.append(photo);
      // Repère des articles déjà ouverts, dans le coin de la carte : un mot en plus de la forme, lu aussi par VoiceOver.
      const dejaLu = !prive || !a.lu ? null : enListe ? el('span', { classe: 'sr-only', texte: 'Déjà lu' })
        : el('span', { classe: 'actualites-deja-lu' }, el('span', { 'aria-hidden': 'true', texte: 'Lu' }), el('span', { classe: 'sr-only', texte: 'Déjà lu' }));
      const point = enListe && prive && !a.lu ? el('span', { classe: 'actualites-point', 'aria-hidden': 'true' }) : null;
      const maj = !enListe && prive && a.lu && lectures.has(a.id) && lectures.get(a.id) !== versionCarte(a)
        ? el('span', { classe: 'actualites-maj', texte: 'Mis à jour' }) : null;
      const fragments = [visuel, point, maj, el('span', { classe: 'actualites-legende' }, meta(a), el('strong', { texte: a.titre, title: a.titre })), dejaLu];
      const attributs = { classe: 'actualites-article', 'data-lu': prive ? String(a.lu) : null };
      const carte = el('li', { classe: enUne ? 'actualites-une' : null });
      if (selection) {
        const caseArticle = el('input', { type: 'checkbox', classe: 'sr-only', value: a.id, 'data-selection-article': '',
          'aria-label': `${a.titre}, ${a.lu ? 'lu' : 'non lu'}`, checked: selection.has(a.id), disabled: a.archive,
          onchange: (e) => {
            if (e.currentTarget.checked) selection.add(a.id);
            else selection.delete(a.id);
            erreurSelection.textContent = '';
            actualiserSelection();
          } });
        carte.append(el('label', { classe: 'actualites-selection-ligne' }, caseArticle,
          el('span', { classe: 'actualites-selection-coche', 'aria-hidden': 'true' }), el('span', attributs, fragments)));
        return carte;
      }
      const appuiLong = modeSelection && !a.archive;
      const article = el('button', { ...attributs, type: 'button', 'data-article': a.id, 'data-appui-selection': appuiLong }, fragments);
      carte.append(article);
      if (prive) {
        const idPanneau = 'actualites-actions-' + a.id;
        const ouvrirActions = bouton('⋯', null, { classe: 'actualites-actions-ligne',
          'data-actions-article': a.id, 'aria-label': 'Actions pour ' + a.titre,
          'aria-controls': idPanneau, 'aria-expanded': 'false' });
        const panneau = el('div', { classe: 'actualites-panneau-ligne', id: idPanneau, hidden: true },
          ...commandesArticle(a, (valeurs) => {
            ecrire('article/' + a.id, valeurs, () => {
              const focus = panneau.contains(document.activeElement);
              const depuisAction = { id: a.id, position: contenu.scrollTop };
              // Le rechargement relit les filtres et la pagination après l’écriture.
              queueMicrotask(() => chargerListe({ focus, depuisAction }));
            }, statut, 'lu' in valeurs ? [a.id] : undefined);
          }, true));
        carte.classList.add('actualites-ligne');
        carte.append(ouvrirActions, panneau);
        equiperBalayage(balayage, carte, article, ouvrirActions, panneau, appuiLong ? () => basculerSelection(a.id) : undefined);
      }
      article.addEventListener('click', () => ouvrirArticle(a.id));
      return carte;
    });
    liste.replaceChildren(enTete,
      ...(!enListe && une && cartes.length ? [el('h3', { classe: 'actualites-rubrique', texte: 'À la une' })] : []),
      cartes.length ? el('ul', enListe ? { classe: 'actualites-grille actualites-grille-liste' } : { classe: 'actualites-grille' }, cartes) : el('p', { role: recherche ? 'status' : null, classe: 'actualites-statut', texte: vide }),
      ...(page || suivante ? [el('div', { classe: 'actualites-actions' },
        bouton('Précédente', () => { page--; void chargerListe({ focus: true }); }, { disabled: !page }),
        bouton('Suivante', () => { page++; void chargerListe({ focus: true }); }, { disabled: !suivante }))] : []));
    if (selection) actualiserSelection();
  }

  function commandesArticle(a, modifier, ligne = false) {
    return [
      prive && !a.archive ? bouton('Marquer ' + (ligne ? 'comme ' : '') + (a.lu ? 'non lu' : 'lu'), () => modifier({ lu: !a.lu }), { 'data-action': 'lu' }) : null,
      prive ? bouton(a.favori ? '★ Favori' : '☆ Favori', () => modifier({ favori: !a.favori }),
        { 'aria-pressed': String(a.favori), 'data-action': 'favori' }) : null,
    ];
  }

  function dessinerArticle(a, focus) {
    courant = a;
    const h = el('h2', { tabindex: '-1', texte: a.titre });
    const lien = lienSur(a.lien);
    const actions = el('div', { classe: 'actualites-actions actualites-verre' },
      bouton('‹ Retour', () => chargerListe({ focus: true, retour: true }), { 'aria-label': 'Retour aux articles' }),
      ...commandesArticle(a, modifierArticle),
      avecSession ? actionsModule('article', () => ({ article: { titre: a.titre, auteur: a.auteur, source: a.source,
        texte: extrait(a.blocs?.map(b => b.p ?? b.h ?? '').join('\n').trim() || a.texte || '', 8000) } })) : null,
      lien ? el('a', { href: lien, target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir l’original ↗' }) : null,
      ...[[-1, '‹', 'Article précédent (K)'], [1, '›', 'Article suivant (J)']].map(([sens, signe, nom]) => bouton(signe,
        () => lireVoisin(sens), { classe: 'actualites-voisin', 'aria-label': nom.slice(0, -4), title: nom, 'data-voisin': sens })));
    const lu = actions.querySelector('[data-action="lu"]');
    if (lu) signer(lu, a.lu ? '●' : '○', lu.textContent);
    const favori = actions.querySelector('[data-action="favori"]');
    if (favori) signer(favori, a.favori ? '★' : '☆', 'Favori');
    const original = actions.querySelector('a');
    if (original) signer(original, '↗', 'Ouvrir l’original');
    const photo = image(a, { lecteur: true });
    const activeAvant = lecteur.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    lecteur.replaceChildren(actions, ...(photo ? [el('div', { classe: 'actualites-photo' }, photo)] : []), meta(a), h,
      ...corpsArticle(a));
    for (const b of actions.querySelectorAll('[data-voisin]')) b.disabled = !voisin(Number(b.dataset.voisin));
    if (focus) h.focus({ preventScroll: true });
    else if (activeAvant) actions.querySelector(`[data-action="${activeAvant}"]`)?.focus({ preventScroll: true });
  }

  // Article complet (#872) : blocs déjà nettoyés par le serveur, rendus en nœuds texte ; les images passent par le relais.
  function corpsArticle(a) {
    if (Array.isArray(a.blocs) && a.blocs.length) return a.blocs.map((b) => {
      if (typeof b.h === 'string') return el('h3', { texte: b.h });
      if (/^[a-f0-9]{24}$/.test(b.image ?? '')) {
        const n = el('img', { src: apiLecture + 'image/' + b.image, alt: '', decoding: 'async', loading: 'lazy' });
        n.addEventListener('error', () => n.parentElement?.remove(), { once: true });
        return el('figure', { classe: 'actualites-figure' }, n);
      }
      return el('p', { texte: String(b.p ?? '') });
    });
    const mention = a.completIndisponible ? [el('p', { classe: 'actualites-mention', texte: 'Article complet indisponible : résumé du flux.' })] : [];
    return [...mention, ...(a.texte ? a.texte.split(/\n\s*\n/).map((p) => el('p', { texte: p })) : [el('p', { texte: 'Ce flux fournit uniquement le titre.' })])];
  }

  function modifierArticle(valeurs) {
    if (prive && courant) void ecrire('article/' + courant.id, valeurs, (a) => dessinerArticle(a, false),
      statut, 'lu' in valeurs ? [courant.id] : undefined);
  }

  function carteArticle(id) {
    return [...liste.querySelectorAll('[data-article]')].find((b) => b.dataset.article === id);
  }

  function elementsCarte(carte, avecImage) {
    return [carte?.querySelector('strong'), avecImage ? carte?.querySelector('.actualites-visuel img:not(.actualites-logo)') : null];
  }

  function elementsLecteur(avecImage) {
    return [lecteur.querySelector('h2'), avecImage ? lecteur.querySelector('.actualites-photo img') : null];
  }

  // Voisin dans la page de liste affichée ; la liste masquée en garde l’ordre.
  function voisin(sens) {
    const ids = [...liste.querySelectorAll('[data-article]')].map((b) => b.dataset.article);
    const rang = ids.indexOf(courant?.id);
    return rang < 0 ? undefined : ids[rang + sens];
  }

  async function lireVoisin(sens) {
    const id = voisin(sens);
    if (id && await ouvrirArticle(id)) parcouru = true;
  }

  fenetre.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selection && !e.isComposing && !e.defaultPrevented) {
      e.preventDefault();
      basculerSelection();
      return;
    }
    const sens = { j: 1, k: -1 }[e.key?.toLowerCase()];
    if (!sens || vue !== 'lecteur' || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input, textarea, select')) return;
    e.preventDefault();
    void lireVoisin(sens);
  });

  async function ouvrirArticle(id) {
    const depuisLecteur = vue === 'lecteur';
    if (selection || modification || (vue !== 'articles' && !depuisLecteur)) return;
    transitionArticle.annuler();
    const positionAvantChargement = contenu.scrollTop;
    const numero = ++operation;
    try {
      const a = await jsonGet(apiLecture + 'article/' + id);
      if (!active(numero)) return;
      const carte = carteArticle(id);
      const photo = elementsCarte(carte, true)[1];
      const avecImage = Boolean(photo?.naturalWidth && photo.getAttribute('src') === apiLecture + 'image/' + a.imageId);
      const presenter = () => {
        if (!active(numero)) return [];
        const resume = donnees?.articles.find(article => article.id === id);
        if (avecSession && resume) {
          lectures.delete(id);
          lectures.set(id, versionCarte(resume));
          if (lectures.size > 200) lectures.delete(lectures.keys().next().value);
        }
        derniereLecture = id;
        if (!depuisLecteur) { positionListe = positionAvantChargement; parcouru = false; }
        clearTimeout(delaiRecherche);
        vue = 'lecteur';
        // « Retour » suffit pendant la lecture : « Rubriques » ferait doublon.
        ouvrirNav.hidden = true;
        if (modeSelection) modeSelection.hidden = true;
        rechercher.hidden = barreRecherche.hidden = true;
        liste.hidden = true;
        lecteur.hidden = false;
        contenu.scrollTop = 0;
        statut.textContent = '';
        dessinerArticle(a, true);
        if (prive && !a.lu && !a.archive) void marquerOuvert(a);
        return elementsLecteur(avecImage);
      };
      if (depuisLecteur) presenter();
      else transitionArticle.jouer(elementsCarte(carte, avecImage), presenter);
      return true;
    } catch { if (active(numero)) statut.textContent = 'Article indisponible.'; }
  }

  // Ouvrir un article le marque comme lu, comme FreshRSS. L’état « lu » n’est affiché qu’après l’accord du serveur.
  async function marquerOuvert(a) {
    if (lireCsrf() !== csrf || marquages.has(null)) return;
    const marquage = marquages.get(a.id);
    if (marquage && !marquage.automatique) return;
    const r = await (marquage?.reponse ?? envoyerMarquage('article/' + a.id, { lu: true }, [a.id], true));
    if (!r?.ok || lireCsrf() !== csrf || !autorise()) return;
    a.lu = true;
    // Seul le libellé change : redessiner le lecteur ferait perdre le focus de lecture.
    const commande = fenetre.open && courant === a && lecteur.querySelector('[data-action="lu"]');
    if (commande) signer(commande, '●', 'Marquer non lu');
    void actualiserPastilleActualites(autorise);
  }

  async function afficherGestion() {
    if (!prive || modification) return;
    transitionArticle.annuler();
    const numero = ++operation;
    statut.textContent = 'Chargement…';
    let gestionActualites;
    try {
      ({ gestionActualites } = await import('./actualites-gestion.js'));
    } catch {
      if (active(numero)) statut.textContent = 'Suivi indisponible. Réessayez.';
      return;
    }
    if (!active(numero)) return;
    navigation(false, false);
    quitterSelection();
    if (modeSelection) modeSelection.hidden = true;
    vue = 'suivi';
    ouvrirNav.hidden = false;
    clearTimeout(delaiRecherche);
    rechercher.hidden = barreRecherche.hidden = true;
    dessinerFiltres();
    const css = '/admin/app/fenetre-reglages.css';
    if (!document.querySelector(`link[href="${css}"]`)) document.head.append(el('link', { rel: 'stylesheet', href: css }));
    courant = null;
    lecteur.hidden = true;
    lecteur.replaceChildren();
    liste.hidden = true;
    statut.textContent = '';
    const titreSuivi = el('h2', { tabindex: '-1', texte: 'Suivi' });
    const entete = el('div', { classe: 'actualites-actions actualites-titre-page' }, titreSuivi);
    gestion.replaceChildren(entete, gestionActualites({ enteteSuivi: entete, surModification: () => {
      source = undefined;
      categorie = undefined;
      page = 0;
      void actualiserPastilleActualites(autorise);
      void jsonGet(URL_API + 'articles').then((resultat) => {
        if (!active(numero)) return;
        donnees = resultat;
        dessinerFiltres();
      }).catch(() => {});
    } }));
    gestion.hidden = false;
    contenu.scrollTop = 0;
    titreSuivi.focus({ preventScroll: true });
  }

  const sessionExpiree = () => fenetre.close();
  fenetre.addEventListener('close', () => {
    transitionArticle.annuler();
    clearTimeout(delaiRecherche);
    operation++;
    if (prive) removeEventListener('session-expiree', sessionExpiree);
    fenetre.remove();
  });
  dessinerFiltres();
  document.body.append(fenetre);
  if (prive) addEventListener('session-expiree', sessionExpiree);
  equiperFenetre(fenetre, barre, { id: idFenetre, titre: 'Actualités', systeme: 'actualites', privee: prive,
    conserver: false, autorise, source: origine, rappel: () => ouvrirActualites({ prive, autorise, source: origine }) });
  titre.focus({ preventScroll: true });
  void chargerListe();
  const chargementInitial = vuesEnregistrees;
  if (avecSession) void api(CHEMIN + 'vues').then((r) => {
    if (!r.ok || !fenetre.open || !autorise() || vuesEnregistrees !== chargementInitial) return;
    vuesEnregistrees = r.donnees.vues;
    dessinerFiltres();
  });
}
