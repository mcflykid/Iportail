// App Store d’Iportail : vitrine des apps livrées avec l’image (Découvrir, Catégories, Recherche, Installées, Nouveautés, fiches).
// Toute la logique du catalogue (lecture, opérations, confirmations, fiche) vient de /admin/app/catalogue-apps.js, partagé avec
// Réglages > Apps. Ce module n’ajoute que la présentation : onglets de verre flottants, cartes et pastilles Obtenir / Ouvrir.
// Le serveur reste seul juge : session réelle, origine, jeton anti-CSRF et empreintes sont contrôlés par ses routes.
import { el, svg } from '/app/dom.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { equiperBarreApp } from '/app/barre-app.js';
import { groupe, rangee } from '/admin/app/composants-ios.js';
import { creerCatalogue, filtrerCatalogue, libelleEtat, PREFIXE_FICHE } from '/admin/app/catalogue-apps.js';

const RUBRIQUES = [
  ['decouvrir', 'Découvrir', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z'],
  ['categories', 'Catégories', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'],
  ['installees', 'Installées', 'M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19h14'],
  ['nouveautes', 'Nouveautés', 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4l-5.3 3 1.2-6L3.4 9.3l6-.7z'],
];
const NOMS = Object.fromEntries([...RUBRIQUES.map(([id, nom]) => [id, nom]), ['recherche', 'Recherche']]);
const picto = (d) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d }));
const compact = matchMedia('(max-width: 760px)');

function chargerStyle(href) {
  if (!document.querySelector(`link[href="${href}"]`)) document.head.append(el('link', { rel: 'stylesheet', href }));
}

export function ouvrirApp({ source, autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('appstore')) return document.querySelector('.appstore-fenetre[open]');
  // Listes groupées et confirmations du catalogue : mêmes styles que Réglages (précédent : Actualités).
  chargerStyle('/admin/app/fenetre-reglages.css');
  chargerStyle('/app/modules/appstore/appstore.css');

  let rubrique = 'decouvrir', ficheOuverte = null, retour = null, requete = '';

  const dialogue = el('dialog', { classe: 'appstore-fenetre', 'aria-label': 'App Store', closedby: 'any' });

  // Recherche à droite de la barre d’app (sous la barre sur téléphone).
  const champ = el('input', { type: 'search', classe: 'appstore-recherche', placeholder: 'Rechercher', 'aria-label': 'Rechercher une app',
    autocomplete: 'off', enterkeyhint: 'search', 'data-destination': 'recherche' });
  const resultats = el('p', { classe: 'ios-visuellement-cache', role: 'status' });
  const liens = new Map();
  const navigation = el('nav', { classe: 'appstore-rubriques verre-reflet', 'aria-label': 'Rubriques de l’App Store' },
    el('ul', {}, RUBRIQUES.map(([id, nom, d]) => {
      const bouton = el('button', { type: 'button', 'data-rubrique': id, 'data-destination': 'rubrique-' + id,
        onclick: () => choisir(id) }, picto(d), el('span', { texte: nom }));
      liens.set(id, bouton);
      return el('li', {}, bouton);
    })));
  // Rubriques : contrôle segmenté sur une ligne au centre de la barre d’app commune, comme la barre d’onglets de l’App Store
  // d’iPadOS (jamais en colonne). Les flèches passent d’une rubrique à l’autre ; Entrée ou Espace l’ouvre.
  navigation.addEventListener('keydown', (e) => {
    const boutons = [...navigation.querySelectorAll('button')], index = boutons.indexOf(e.target);
    const suivant = index < 0 ? undefined : { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: boutons.length - 1 }[e.key];
    if (suivant === undefined || !boutons[suivant]) return;
    e.preventDefault();
    boutons[suivant].focus();
    boutons[suivant].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const barre = equiperBarreApp(el('header', { classe: 'appstore-entete' }), { centre: navigation,
    debut: [el('button', { type: 'button', classe: 'appstore-fermer verre-reflet', 'aria-label': 'Fermer l’App Store', onclick: () => dialogue.close() },
      el('span', { 'aria-hidden': 'true', texte: '×' }))],
    fin: [el('label', { classe: 'appstore-champ verre-reflet' }, picto('M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20'), champ)] });
  const contenu = el('main', { classe: 'appstore-contenu', tabindex: '-1', 'aria-labelledby': 'appstore-vue-titre' });
  const statut = el('p', { classe: 'appstore-statut', role: 'status', 'aria-live': 'polite' });
  dialogue.append(barre, el('div', { classe: 'appstore-corps' }, el('div', { classe: 'appstore-zone' }, contenu, statut)), resultats);
  document.body.append(dialogue);

  const catalogue = creerCatalogue({ ligne: rangee, groupe, modele: () => ({ apps: {} }),
    libelleInstaller: 'Obtenir', raccourcis: false, ouvrable: (e) => e.id !== 'appstore',
    rafraichir: () => { const focus = cibleFocus(); dessiner(); restaurerFocus(focus); },
    ouvrirPlacement: () => {},
    // Ouvrir une app ferme d’abord l’App Store : le dialogue modal empêcherait de restaurer une fenêtre réduite.
    fermerReglages: async () => { if (dialogue.open) dialogue.close(); },
    // Le portail met à jour sa bibliothèque, son accueil et ses routes comme après une opération dans Réglages.
    changerModules: (liste) => dispatchEvent(new CustomEvent('modules-actifs', { detail: liste })) });

  // ---------- focus ----------
  // Safari ne donne pas le focus à un bouton touché : la dernière commande activée sert alors de repère.
  let derniereCommande = null;
  dialogue.addEventListener('click', (e) => { derniereCommande = e.target.closest?.('[data-destination], .cat-hero .cat-bouton') ?? null; }, true);
  function cibleFocus() {
    const actif = document.activeElement;
    if (!dialogue.contains(actif) && actif !== document.body) return null;
    // Sous WebKit, le toucher place le focus sur la fenêtre ou la zone de contenu, pas sur le bouton.
    const repere = actif.dataset?.destination || actif.closest('.cat-hero') ? actif : derniereCommande;
    if (!repere) return null;
    return repere.closest('.cat-hero') ? 'fiche' : repere.dataset.destination ?? null;
  }
  function restaurerFocus(cible) {
    if (!cible) return;
    if (cible === 'fiche') {
      (contenu.querySelector('.cat-hero .cat-bouton') ?? contenu.querySelector('.cat-statut'))?.focus({ preventScroll: true });
      return;
    }
    const noeud = dialogue.querySelector(`[data-destination="${CSS.escape(cible)}"]`);
    // Une pastille devenue texte (opération finie, « Indisponible ») rend le focus au nom de l’app.
    (noeud?.matches(':disabled, span:not([aria-busy="true"])') ? noeud.closest('.appstore-app, .appstore-vedette')?.querySelector('.appstore-app-lien') : noeud)
      ?.focus({ preventScroll: true });
  }

  // ---------- navigation ----------
  function choisir(id) {
    rubrique = id; ficheOuverte = null; retour = null;
    if (id !== 'recherche') { requete = ''; champ.value = ''; }
    catalogue.choisirVue(id, id === 'categories' ? catalogue.categorie() || premiereCategorie() : '');
    dessiner();
    if (compact.matches || id === 'recherche') return;
    contenu.querySelector('h2')?.focus({ preventScroll: true });
  }
  function ouvrirFiche(cle, destination) {
    ficheOuverte = cle.slice(PREFIXE_FICHE.length); retour = destination;
    dessiner();
    contenu.scrollTop = 0;
    contenu.querySelector('.cat-hero h3')?.focus({ preventScroll: true });
  }
  function fermerFiche() {
    const cible = retour;
    ficheOuverte = null; retour = null;
    dessiner();
    restaurerFocus(cible);
  }
  champ.addEventListener('input', () => {
    requete = champ.value;
    rubrique = 'recherche'; ficheOuverte = null;
    catalogue.choisirVue('recherche');
    dessiner();
  });
  champ.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && champ.value) { e.preventDefault(); e.stopPropagation(); choisir('decouvrir'); champ.focus(); }
  });
  dialogue.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ficheOuverte && !e.target.closest('dialog.cat-confirmation')) { e.preventDefault(); fermerFiche(); }
  });

  const appsVisibles = () => catalogue.apps().filter((app) => app.id !== 'appstore');
  const premiereCategorie = () => [...new Set(appsVisibles().map((a) => a.categorie))].sort((a, b) => a.localeCompare(b, 'fr'))[0] ?? '';

  // ---------- briques ----------
  // Une même app peut figurer à la une et dans un rayon : l’emplacement distingue ses pastilles pour le retour du focus.
  function pastille(e, { pleine = false, emplacement = 'carte' } = {}) {
    const action = catalogue.actionPrincipale(e);
    const destination = `action-${emplacement}-${e.id}`;
    const classe = 'appstore-pastille' + (pleine ? ' pleine' : '');
    if (e.operation || !action) {
      // Pendant une opération, la pastille garde le focus (tabindex -1) pour le rendre ensuite au bouton qui la remplace.
      return el('span', { classe: classe + ' etat', 'data-destination': destination, 'aria-busy': e.operation ? 'true' : null,
        tabindex: e.operation ? '-1' : null, role: e.operation ? 'status' : null,
        texte: e.statut === 'indisponible' ? 'Indisponible' : e.redemarrageRequis ? 'Au redémarrage' : libelleEtat(e) });
    }
    return el('button', { type: 'button', classe, 'data-destination': destination, 'data-action': action.operation,
      'aria-label': `${action.texte} ${e.nom}`, disabled: action.operation !== 'ouvrir' && catalogue.enCours(),
      texte: action.texte, onclick: action.lancer });
  }

  // Carte d’app (« lockup ») : le nom ouvre la fiche, toute la carte en est la cible ; la pastille reste une action à part.
  function carte(e) {
    const destination = 'app-' + e.id;
    return el('li', { classe: 'appstore-app', 'data-app': e.id },
      icone(e, 'carte'),
      el('div', { classe: 'appstore-app-texte' },
        el('h3', {}, el('button', { type: 'button', classe: 'appstore-app-lien', 'data-destination': destination,
          onclick: () => ouvrirFiche(PREFIXE_FICHE + e.id, destination) }, e.nom)),
        el('p', { texte: e.sousTitre || e.description || e.categorie })),
      pastille(e));
  }
  // Icônes réutilisées d’un rendu à l’autre : recréer l’image ferait clignoter le tracé de secours pendant son chargement.
  const icones = new Map();
  function icone(e, emplacement) {
    const cle = `${e.id}:${emplacement}`;
    if (!icones.has(cle)) icones.set(cle, catalogue.icone(e, 'ios-pict photo'));
    return icones.get(cle);
  }
  // Installées et Recherche : la description s’écrit sur deux lignes au lieu d’être coupée (revue du 8 décembre 2026).
  const cartes = (entrees, detaillees = false) => el('ul', { classe: 'appstore-cartes' + (detaillees ? ' appstore-cartes-detaillees' : '') }, entrees.map(carte));
  const parNom = (a, b) => a.nom.localeCompare(b.nom, 'fr');

  // Grandes cartes « À la une » : l’app mise en avant par son manifeste, puis une app à essayer (pas encore installée).
  function vedettes(entrees) {
    const libres = entrees.filter((a) => a.statut !== 'indisponible').toSorted(parNom);
    const une = libres.find((a) => a.aLaUne);
    const essai = libres.find((a) => a !== une && a.actions.includes('installer'));
    const choix = [[une, 'À la une'], [essai, 'À essayer']].filter(([e]) => e);
    return choix.length ? el('div', { classe: 'appstore-vedettes' }, choix.map(([e, titre]) => vedette(e, titre))) : null;
  }
  function vedette(e, surtitre) {
    const destination = 'vedette-' + e.id;
    return el('section', { classe: 'appstore-vedette', 'aria-label': `${surtitre} : ${e.nom}`, 'data-app': e.id },
      el('div', { classe: 'appstore-vedette-affiche', 'aria-hidden': 'true' },
        el('p', { classe: 'appstore-vedette-surtitre', texte: surtitre }),
        el('p', { classe: 'appstore-vedette-accroche', texte: e.sousTitre || e.categorie }),
        icone(e, 'affiche')),
      el('div', { classe: 'appstore-vedette-pied' },
        icone(e, 'vedette'),
        el('div', { classe: 'appstore-app-texte' },
          el('h3', {}, el('button', { type: 'button', classe: 'appstore-app-lien', 'data-destination': destination,
            onclick: () => ouvrirFiche(PREFIXE_FICHE + e.id, destination) }, e.nom)),
          el('p', { texte: e.description || e.categorie })),
        pastille(e, { emplacement: 'vedette' })));
  }

  // Toutes les apps en colonnes à faire glisser, comme les rayons de l’App Store. Les chevrons servent à la souris.
  function rayon(apps) {
    const liste = cartes(apps.toSorted(parNom));
    const glisser = (sens) => liste.scrollBy({ left: sens * liste.clientWidth });
    const chevron = (nom, sens, d) => el('button', { type: 'button', 'aria-label': nom, title: nom, onclick: () => glisser(sens) }, picto(d));
    return el('div', { classe: 'appstore-rayons' }, el('section', { classe: 'appstore-rayon', 'aria-label': 'Les apps d’Iportail' },
      el('div', { classe: 'appstore-rayon-tete' }, el('h3', { classe: 'appstore-rayon-titre', texte: 'Les apps d’Iportail' }),
        chevron('Apps précédentes', -1, 'M15 5l-7 7 7 7'), chevron('Apps suivantes', 1, 'M9 5l7 7-7 7')),
      liste));
  }

  // Bandeau d’informations de la fiche, comme sous l’en-tête d’une page de l’App Store.
  function bandeau(e) {
    if (!e) return null;
    const taille = Number.isFinite(e.taille) && e.taille >= 0
      ? new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(e.taille / 1000) + ' ko' : null;
    return el('dl', { classe: 'appstore-bandeau' }, [['Catégorie', e.categorie], ['Version', e.version], ['Taille', taille],
      ['Accès', e.portee === 'publique' ? 'Public' : 'Privé'], ['Widgets', String(e.widgets.length)]]
      .filter(([, valeur]) => valeur).map(([nom, valeur]) => el('div', {}, el('dt', { texte: nom }), el('dd', { texte: valeur }))));
  }

  function titreVue(texte, ...apres) {
    return el('div', { classe: 'appstore-titre-vue' }, el('h2', { id: 'appstore-vue-titre', tabindex: '-1', texte }), ...apres);
  }

  function vueCategories(apps) {
    const comptes = new Map();
    for (const a of apps) comptes.set(a.categorie, (comptes.get(a.categorie) ?? 0) + 1);
    const noms = [...comptes.keys()].sort((a, b) => a.localeCompare(b, 'fr'));
    const choisie = noms.includes(catalogue.categorie()) ? catalogue.categorie() : noms[0];
    const tuiles = el('ul', { classe: 'appstore-categories' }, noms.map((nom) => el('li', {}, el('button', {
      type: 'button', 'aria-pressed': String(nom === choisie), 'data-destination': 'categorie-' + nom,
      onclick: () => { catalogue.choisirVue('categories', nom); dessiner(); restaurerFocus('categorie-' + nom); } },
    el('span', { texte: nom }), el('small', { texte: `${comptes.get(nom)} app${comptes.get(nom) > 1 ? 's' : ''}` })))));
    const entrees = filtrerCatalogue(apps, { vue: 'categories', categorie: choisie }).sort(parNom);
    return [titreVue('Catégories'), el('nav', { 'aria-label': 'Catégories' }, tuiles),
      el('section', { classe: 'appstore-rayon', 'aria-label': choisie }, el('h3', { classe: 'appstore-rayon-titre', texte: choisie }), cartes(entrees))];
  }

  function etatCatalogue() {
    const etat = catalogue.etat();
    if (etat === 'ok') return null;
    if (etat === 'session') return el('div', { classe: 'appstore-etat' },
      el('p', { texte: 'Connectez-vous avec une session administrateur pour parcourir et gérer les apps.' }));
    if (etat === 'erreur') return el('div', { classe: 'appstore-etat', role: 'alert' },
      el('p', { texte: 'Le catalogue est momentanément indisponible. Aucune app n’a été modifiée.' }),
      el('button', { type: 'button', classe: 'appstore-pastille pleine', 'data-destination': 'reessayer', texte: 'Réessayer',
        onclick: () => void charger(true) }));
    return el('div', { classe: 'appstore-etat chargement', role: 'status' }, el('p', { texte: 'Chargement du catalogue…' }));
  }

  // ---------- rendu ----------
  function dessiner() {
    for (const [id, bouton] of liens) {
      if (id === rubrique && !ficheOuverte) bouton.setAttribute('aria-current', 'page'); else bouton.removeAttribute('aria-current');
      bouton.classList.toggle('choisie', id === rubrique);
    }
    const apps = appsVisibles();
    dialogue.classList.toggle('appstore-avec-fiche', Boolean(ficheOuverte));
    const message = catalogue.message();
    statut.textContent = !ficheOuverte && message ? message.texte : '';
    statut.classList.toggle('erreur', Boolean(message && !message.ok));
    resultats.textContent = '';

    if (ficheOuverte) {
      const [entete, statutFiche, ...groupes] = catalogue.fiche(ficheOuverte, { racine: dialogue, placee: false, compacte: true });
      const nomRetour = NOMS[rubrique];
      contenu.replaceChildren(el('div', { classe: 'appstore-fiche' },
        el('button', { type: 'button', classe: 'appstore-retour', 'data-destination': 'retour', onclick: fermerFiche },
          picto('M15 5l-7 7 7 7'), el('span', { classe: 'ios-visuellement-cache', texte: nomRetour })),
        entete, bandeau(catalogue.trouver(ficheOuverte)), statutFiche, groupes.length ? el('div', { classe: 'appstore-fiche-groupes' }, groupes) : null));
      contenu.querySelector('.cat-hero h3')?.setAttribute('tabindex', '-1');
      return;
    }
    const etat = etatCatalogue();
    if (etat) { contenu.replaceChildren(titreVue(NOMS[rubrique]), etat); return; }

    if (rubrique === 'decouvrir') {
      // Un nouveau rendu (installation) garde le rayon là où l’utilisateur l’avait fait glisser.
      const glisse = contenu.querySelector('.appstore-rayons .appstore-cartes')?.scrollLeft ?? 0;
      contenu.replaceChildren(titreVue('Découvrir'), vedettes(apps) ?? '', rayon(apps));
      if (glisse) contenu.querySelector('.appstore-rayons .appstore-cartes').scrollTo({ left: glisse, behavior: 'instant' });
    } else if (rubrique === 'categories') {
      contenu.replaceChildren(...vueCategories(apps));
    } else if (rubrique === 'recherche') {
      const entrees = requete.trim() ? filtrerCatalogue(apps, { vue: 'recherche', recherche: requete }).sort(parNom) : [];
      resultats.textContent = requete.trim() ? `${entrees.length} résultat${entrees.length > 1 ? 's' : ''}` : '';
      contenu.replaceChildren(titreVue('Recherche'),
        !requete.trim() ? el('p', { classe: 'appstore-vide', texte: 'Saisissez le nom, la catégorie ou l’usage d’une app.' })
          : entrees.length ? cartes(entrees, true)
            : el('p', { classe: 'appstore-vide', texte: `Aucune app ne correspond à « ${requete.trim()} ». Essayez un autre mot.` }));
    } else if (rubrique === 'installees') {
      const entrees = filtrerCatalogue(apps, { vue: 'installees' }).sort(parNom);
      contenu.replaceChildren(titreVue('Installées'),
        entrees.length ? cartes(entrees, true) : el('p', { classe: 'appstore-vide', texte: 'Aucune app installée pour le moment. Découvrez-en une dans Découvrir.' }));
    } else {
      contenu.replaceChildren(titreVue('Nouveautés'), ...catalogue.nouvelles(apps, ouvrirFiche));
    }
  }

  async function charger(depuisErreur = false) {
    const attente = catalogue.charger();
    dessiner();
    await attente;
    if (!dialogue.isConnected) return;
    dessiner();
    if (depuisErreur) (contenu.querySelector('[data-destination="reessayer"]') ?? contenu.querySelector('h2'))?.focus({ preventScroll: true });
  }

  const lanceur = source ?? document.activeElement;
  equiperFenetre(dialogue, barre, { id: 'appstore', titre: 'App Store', systeme: 'appstore', privee: true, autorise, source: lanceur,
    focusInitial: liens.get('decouvrir') });
  dialogue.addEventListener('close', () => {
    // Une installation redessine l’accueil : l’icône qui a ouvert l’App Store a pu être remplacée. Le focus revient à la nouvelle.
    if (!lanceur?.isConnected && !dialogue.open) {
      document.querySelector('#dock [data-systeme="appstore"]')?.focus({ preventScroll: true });
    }
    dialogue.remove();
  }, { once: true });
  void charger();
  return dialogue;
}
