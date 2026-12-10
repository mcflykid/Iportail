// Squelette commun des apps de console (PlayStation, Xbox) : onglets en verre, jeu en cours en grand, jaquettes et fiches.
// Aucune donnée partagée : chaque ouverture lit seulement les routes privées de sa console et garde son état pour elle.
import { equiperFenetre, restaurerFenetre } from './fenetres.js';
import { actionBarre, equiperBarreApp } from './barre-app.js';
import { api } from './connexion.js';
import { el } from './dom.js';
import { formaterHeure } from './region.js';
import { ajusterDerniers, contenuFicheJeu, nombres, pageAccueil, pageFaits, pageJeux, vignette } from './app-console-vues.js';
import { creerOnglets, feuilleMachine, lignes, ligne, ouvrirFiche } from './vues-machine.js';

export { anneau, nombres, quand } from './app-console-vues.js';

const ID_IMAGE = /^[a-f0-9]{24}$/;
const METAUX = new Set(['platine', 'or', 'argent', 'bronze']);
const texteSur = (v, max = 160) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const nombreSur = (v, max = Number.MAX_SAFE_INTEGER) => Number.isFinite(v) && v >= 0 && v <= max ? v : null;

// Réponse de la fiche d’un jeu : chaque champ est revérifié avant affichage, rien d’autre n’est gardé.
function lireElementsFiche(donnees) {
  if (!Array.isArray(donnees?.elements)) return null;
  return donnees.elements.slice(0, 150).flatMap((e) => {
    const titre = texteSur(e?.titre);
    if (!titre) return [];
    const score = Number.isSafeInteger(e.score) && e.score >= 0 ? e.score : null;
    return [{ titre, obtenu: e.obtenu === true, description: texteSur(e.description), metal: METAUX.has(e.metal) ? e.metal : null,
      date: typeof e.date === 'string' && Number.isFinite(Date.parse(e.date)) ? e.date : null, rarete: nombreSur(e.rarete, 100),
      imageId: typeof e.imageId === 'string' && ID_IMAGE.test(e.imageId) ? e.imageId : null, court: score === null ? null : nombres.format(score) + ' G' }];
  });
}

// Grille des jeux : colonnes selon la largeur, rangées selon la hauteur, pour tenir sans défilement (iPad et bureau).
function mesurerGrille(corps, retrait = 0) {
  const largeur = corps.clientWidth - 32, hauteur = corps.clientHeight;
  if (largeur < 560 || hauteur < 300) return { colonnes: 3, parPage: 0 };
  const colonnes = largeur >= 900 ? 6 : largeur >= 700 ? 5 : 4;
  const cote = (largeur - (colonnes - 1) * 12) / colonnes;
  // Hauteur réservée : filtre et pages (2 × 44 px), marges et intervalles ; une tuile ajoute 64 px de texte à sa jaquette.
  const rangees = Math.max(1, Math.floor((hauteur - 150 + 12) / (cote + 64 + 12)) - retrait);
  return { colonnes, parPage: colonnes * rangees };
}

const vueParDefaut = ({ ok, statut, donnees }) => statut === 401 ? 'connexion' : !ok || !donnees ? 'erreur' : donnees.demo ? 'a-relier' : 'ok';

export function ouvrirConsole({ id, nom, classe, motFaits, motUnite = motFaits.toLowerCase().replace(/s$/, ''), lire, vue: lireVue = vueParDefaut, liaison, intervalle,
  autorise = () => document.body.classList.contains('session-ouverte'), source }) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  const selecteur = `dialog[data-app-source="${id}"]`;
  if (restaurerFenetre(id)) return document.querySelector(selecteur);
  feuilleMachine();
  for (const href of ['/app/app-console.css', `/app/modules/${id}/${id}.css`]) {
    if (!document.querySelector(`link[href="${href}"]`)) document.head.append(el('link', { rel: 'stylesheet', href }));
  }
  const feuilleConsole = document.querySelector('link[href="/app/app-console.css"]');

  let vue = 'chargement', modele = null, onglet = 'accueil', miseAJour = null, echec = false, generation = 0, minuteur;
  const etatJeux = { filtre: 'tous', page: 0, retrait: 0 };
  const actualiser = actionBarre('Actualiser ' + nom, 'actualiser', () => void charger());
  const barre = equiperBarreApp(el('header', { classe: 'vm-barre' }), { titre: el('h1', { texte: nom }), fin: [actualiser] });
  const choisir = (choisi) => { onglet = choisi; rendre(); corps.scrollTop = 0; };
  const onglets = creerOnglets('Rubriques ' + nom, choisir);
  onglets.noeud.classList.add('verre-reflet');
  const corps = el('main', { classe: 'vm-corps', role: 'tabpanel', tabindex: '-1' });
  const annonce = el('p', { classe: 'vm-invisible', role: 'status' });
  const dialogue = el('dialog', { classe: 'vm-fenetre console-fenetre ' + classe, 'data-app-source': id, 'aria-label': nom },
    barre, onglets.noeud, corps, annonce);
  const rattachee = liaison?.({ redessiner: () => { if (vue === 'a-relier' || vue === 'expiree') rendre(); }, recharger: () => charger(), vivant: () => dialogue.isConnected });

  const fiche = (titre, contenu) => {
    const f = ouvrirFiche(dialogue, titre, contenu);
    f.classList.add('cs-fiche');
    const fermer = f.querySelector('header button');
    fermer.textContent = 'Terminé';
    fermer.removeAttribute('aria-label');
    return f;
  };
  // Fiches de jeu déjà lues pendant cette ouverture : rouvrir un jeu ne relance pas la lecture.
  const fichesLues = new Map();
  async function chargerFiche(cle) {
    if (!fichesLues.has(cle)) {
      fichesLues.set(cle, api('prive/' + id + '/jeu/' + encodeURIComponent(cle)).then((r) => {
        const elements = r.ok ? lireElementsFiche(r.donnees) : null;
        if (!elements) fichesLues.delete(cle);
        return elements;
      }, () => { fichesLues.delete(cle); return null; }));
    }
    return fichesLues.get(cle);
  }
  const contexte = {
    nom, motFaits, motUnite, motDerniers: 'Derniers ' + motFaits.toLowerCase(), motObtenus: 'Obtenus récemment',
    get faitsLarges() { return modele?.faitsLarges === true; },
    choisir: (o) => { choisir(o); onglets.noeud.querySelector('[aria-selected=true]')?.focus(); },
    redessiner: () => rendre(),
    chargerFiche,
    ficheJeu: (j) => fiche(j.titre, contenuFicheJeu(j, contexte)),
    ficheFait: (f) => fiche(f.titre, [vignette(f.imageId, f.titre, modele?.faitsLarges ? 'cs-grande cs-large' : 'cs-grande', { metal: f.metal }),
      f.detail.length ? lignes(...f.detail.map(([n, v]) => ligne(n, v))) : el('p', { texte: 'Aucune autre information.' })]),
    etat() {
      const probleme = echec ? 'Actualisation impossible : dernières données conservées.' : modele.alerte;
      const noeud = el('button', { type: 'button', classe: 'cs-etat', 'data-cle': 'avance', 'aria-haspopup': 'dialog', onclick: (e) => {
        e.currentTarget.focus();
        fiche('Avancé', [lignes(...modele.avance.map(([n, v]) => ligne(n, v))), ...modele.notes.map((t) => el('p', { classe: 'vm-note', texte: t }))]);
      } }, el('span', {}, probleme ?? 'Compte relié · relevé à ' + formaterHeure(miseAJour)), el('b', { texte: 'Avancé ›' }));
      if (probleme) noeud.dataset.ton = 'attention';
      return noeud;
    },
    renouveler: () => modele.renouveler ? bouton('Renouveler l’accès', () => {
      dialogue.close();
      dispatchEvent(new CustomEvent('ouvrir-rubrique-reglages', { detail: { section: 'conteneurs', appareil: id } }));
    }, 'renouveler', false) : null,
  };
  if (motFaits === 'Succès') { contexte.motDerniers = 'Derniers succès'; contexte.motObtenus = 'Débloqués récemment'; }

  const pages = {
    accueil: (m) => pageAccueil(m, contexte),
    jeux: (m) => pageJeux(m, contexte, etatJeux, mesurerGrille(corps, etatJeux.retrait)),
    faits: (m) => pageFaits(m, contexte),
  };

  function message(titre, texte, actions = [], extra = null) {
    return el('section', { classe: 'vm-central' }, el('h2', { texte: titre }), el('p', { texte }), extra, el('div', { classe: 'cs-actions' }, actions));
  }
  const bouton = (texte, onclick, cle, principal = true) => el('button', { type: 'button', classe: principal ? 'vm-primaire' : 'cs-secondaire', 'data-cle': cle, texte, onclick });

  function contenu() {
    if (vue === 'ok') return pages[onglet](modele);
    if (vue === 'chargement') return el('section', { classe: 'vm-central' }, el('p', { texte: 'Chargement…' }));
    if (vue === 'connexion') return message('Session Iportail expirée', `Votre session a expiré. Quittez ${nom}, puis reconnectez-vous au portail.`);
    if (vue === 'erreur') return message(nom + ' est indisponible', 'Le service ne répond pas pour le moment.', [bouton('Réessayer', () => void charger(), 'reessayer')]);
    if (rattachee) return rattachee.page(vue, { message, bouton });
    return message(`Compte ${nom} à relier`, `Ajoutez l’accès ${nom} dans Réglages, aux accès de l’app, puis actualisez.`,
      [bouton('Actualiser', () => void charger(), 'reessayer')]);
  }

  function rendre() {
    const rubriques = [{ id: 'accueil', libelle: 'Accueil' },
      ...(modele?.jeux.length ? [{ id: 'jeux', libelle: 'Jeux' }] : []),
      ...(modele?.avecFaits ? [{ id: 'faits', libelle: motFaits }] : [])];
    if (!rubriques.some((r) => r.id === onglet)) onglet = 'accueil';
    onglets.noeud.hidden = vue !== 'ok' || rubriques.length < 2;
    onglets.suivre(rubriques, onglet);
    corps.dataset.onglet = vue === 'ok' ? onglet : '';
    // Le focus survit au remplacement du contenu : même clé, sinon le panneau.
    const dedans = corps.contains(document.activeElement), cle = dedans ? document.activeElement.dataset.cle : null;
    corps.replaceChildren(contenu());
    // L’estimation de la grille est vérifiée sur le rendu réel : une rangée de moins tant que la page déborde.
    while (vue === 'ok' && onglet === 'jeux' && etatJeux.retrait < 3 && corps.querySelector('.cs-pages, .cs-grille')
      && mesurerGrille(corps, etatJeux.retrait).parPage > 0 && corps.scrollHeight - corps.clientHeight > 1) {
      etatJeux.retrait++;
      corps.replaceChildren(contenu());
    }
    if (vue === 'ok' && onglet === 'accueil') ajusterDerniers(corps);
    corps.setAttribute('aria-busy', String(vue === 'chargement'));
    // Une page atteinte désactive « Page suivante » : le focus passe alors au numéro de la page affichée.
    if (dedans) (cle && corps.querySelector(`[data-cle="${CSS.escape(cle)}"]:not(:disabled)`) || corps.querySelector('[aria-current="page"]') || corps).focus({ preventScroll: true });
  }

  async function charger({ silencieux = false } = {}) {
    const revision = ++generation;
    const surActualiser = document.activeElement === actualiser;
    if (!silencieux) { actualiser.disabled = true; annonce.textContent = 'Actualisation…'; }
    const r = await api('prive/service/' + id);
    if (revision !== generation || !dialogue.isConnected) return;
    actualiser.disabled = false;
    if (surActualiser) actualiser.focus({ preventScroll: true });
    if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
    const resultat = lireVue(r);
    echec = resultat === 'erreur' && modele !== null;
    if (resultat === 'ok') {
      modele = lire(r.donnees); miseAJour = new Date(); vue = 'ok';
      rattachee?.arreter();
    } else if (!echec) {
      // Session perdue ou compte délié : plus aucune donnée privée à l’écran, fiche comprise.
      modele = null; vue = resultat;
      fichesLues.clear();
      dialogue.querySelector('.vm-fiche')?.close();
    }
    annonce.textContent = echec ? 'Actualisation impossible. Les dernières informations sont conservées.'
      : silencieux || resultat !== 'ok' ? '' : nom + ' actualisé.';
    rendre();
  }

  // La grille des jeux et les derniers succès suivent la taille de la fenêtre (rotation de l’iPad, plein écran, fenêtre redimensionnée).
  let largeurVue = 0, hauteurVue = 0;
  const suivi = new ResizeObserver(() => {
    if (corps.clientWidth === largeurVue && corps.clientHeight === hauteurVue) return;
    largeurVue = corps.clientWidth; hauteurVue = corps.clientHeight;
    etatJeux.retrait = 0;
    if (vue === 'ok' && (onglet === 'jeux' || onglet === 'accueil')) rendre();
  });
  suivi.observe(corps);
  // À la toute première ouverture, la feuille de style peut arriver après le premier rendu : on mesure de nouveau.
  if (!feuilleConsole.sheet) feuilleConsole.addEventListener('load', () => { if (dialogue.isConnected && vue === 'ok') rendre(); }, { once: true });

  document.body.append(dialogue);
  dialogue.addEventListener('close', () => { generation++; clearInterval(minuteur); suivi.disconnect(); rattachee?.arreter(); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id, titre: nom, systeme: id, privee: true, autorise, source });
  dialogue.showModal();
  rendre();
  void charger();
  if (intervalle) minuteur = setInterval(() => {
    if (document.visibilityState === 'visible' && vue === 'ok') void charger({ silencieux: true });
  }, intervalle);
  return dialogue;
}
