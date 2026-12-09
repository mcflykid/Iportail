import { choixRythmeWidgets } from './rafraichissement.js';
import { PALIERS_ZOOM, appliquerZoomEcran, controleTailleTexte, memoriserAccessibilite, optionAccessibilite, zoomEcran } from './accessibilite.js';
import { choisirOuvertureApps, equiperFenetre, lireOuvertureApps, OUVERTURES_APPS } from './fenetres.js';
// Réglages publics : navigation et préférences d’affichage de ce navigateur.
import { el, svg } from './dom.js';
import { contenuInformations } from './informations.js';

const CLE = 'nexus-reglages-visiteur';
const THEMES = [['automatique', 'Système'], ['soleil', 'Sombre jusqu’au lever du soleil'], ['clair', 'Clair'], ['sombre', 'Sombre']];
const BASCULES = [['animations', 'Réduire les animations'], ['contraste', 'Contraste renforcé'],
  ['gras', 'Texte en gras'], ['transparenceReduite', 'Réduire la transparence']];
const TITRES = { general: 'Général', informations: 'Informations', mentions: 'Mentions légales',
  credits: 'Crédits', multitache: 'Multitâche et fenêtres', accessibilite: 'Accessibilité', apparence: 'Apparence' };
const PARENTS = { informations: 'general', mentions: 'informations', credits: 'informations' };
let choix;
let compteurGroupes = 0;

// Groupe de lignes comme dans l'app Réglages d'iOS : titre au-dessus, carte arrondie, explication dessous.
// `choix` rend le groupe lisible comme un seul choix (boutons radio) par les lecteurs d'écran.
function groupeLignes(titre, lignes, { pied, choix: unique = false } = {}) {
  const idTitre = titre ? `visiteur-groupe-${compteurGroupes += 1}` : null;
  return el('section', { classe: 'visiteur-section' },
    titre ? el('h3', { classe: 'visiteur-titre-groupe', id: idTitre, texte: titre }) : null,
    el('div', { classe: 'visiteur-groupe', ...(unique && { role: 'radiogroup', 'aria-labelledby': idTitre }) }, lignes),
    pied ? el('p', { classe: 'visiteur-pied', texte: pied }) : null);
}

function preferences() {
  if (choix) return choix;
  let brut;
  try { brut = JSON.parse(localStorage.getItem(CLE)); } catch { /* stockage bloqué ou invalide */ }
  choix = { accessibilite: {} };
  if (THEMES.some(([v]) => v === brut?.apparence)) choix.apparence = brut.apparence;
  for (const [cle] of BASCULES) {
    const valeur = brut?.accessibilite?.[cle];
    if (typeof valeur === 'boolean') choix.accessibilite[cle] = valeur;
  }
  const taille = brut?.accessibilite?.tailleTexte;
  if (Number.isInteger(taille) && taille >= 70 && taille <= 140) choix.accessibilite.tailleTexte = taille;
  return choix;
}

export function reglagesVisiteur(reglages) {
  const { apparence, accessibilite } = preferences();
  return {
    ...reglages,
    ...(apparence && { apparence: apparence === 'soleil' ? 'automatique' : apparence,
      apparenceAuto: { mode: apparence === 'soleil' ? 'soleil' : 'systeme' } }),
    accessibilite: { ...reglages.accessibilite, ...accessibilite, choixVisiteur: accessibilite },
  };
}

function memoriser(modifier) {
  modifier(preferences());
  try { localStorage.setItem(CLE, JSON.stringify(choix)); } catch { /* le choix reste utilisable dans cet onglet */ }
}

// `ouvrir` (fenêtre d’administration) : la carte devient un bouton vers Compte et sécurité, sans déconnexion.
export function carteCompte({ nom, connecte = false, action, ouvrir, choisie = false }) {
  const titre = connecte ? 'Administrateur' : 'Visiteur';
  const sousTitre = connecte ? nom || 'Gestion du portail'
    : 'Connectez-vous pour gérer le portail et accéder aux pages privées';
  // Avatar : silhouette façon iOS (tête et épaules) à la place d'une simple lettre ; un petit écusson distingue l'administrateur.
  const avatar = el('span', { classe: 'compte-avatar' + (connecte ? ' admin' : ''), 'aria-hidden': 'true' },
    svg('svg', { viewBox: '0 0 24 24', class: 'compte-silhouette' },
      svg('circle', { cx: '12', cy: '8.5', r: '4' }), svg('path', { d: 'M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z' })),
    connecte ? svg('svg', { viewBox: '0 0 24 24', class: 'compte-ecusson' },
      svg('path', { d: 'M12 3l7 3v5.5c0 4.3-2.8 7.6-7 9.5-4.2-1.9-7-5.2-7-9.5V6z' }), svg('path', { d: 'M9 12l2.2 2.2L15.5 10' })) : null);
  const identite = [avatar,
    el('span', { classe: 'compte-identite' }, el('strong', { texte: titre }), el('span', { texte: sousTitre }))];
  if (!connecte) return el('button', { type: 'button', classe: 'compte-portail', onclick: action },
    ...identite, el('span', { 'aria-hidden': 'true', texte: '›' }));
  // Fenêtre d’administration : comme « Compte Apple » sous le nom dans Réglages Système, la carte dit où elle mène.
  if (ouvrir) return el('button', { type: 'button', classe: 'compte-portail' + (choisie ? ' choisie' : ''), onclick: ouvrir,
    'data-destination': 'securite', 'aria-current': choisie ? 'page' : null,
    'aria-label': 'Compte et sécurité, Administrateur' + (nom ? ' ' + nom : '') },
  avatar, el('span', { classe: 'compte-identite' }, el('strong', { texte: 'Administrateur' }), el('span', { texte: 'Compte et sécurité' }),
    nom ? el('small', { classe: 'compte-pseudo', texte: nom }) : null),
  el('span', { 'aria-hidden': 'true', texte: '›' }));
  return el('div', { classe: 'compte-bloc' }, el('div', { classe: 'compte-portail' }, ...identite),
    action ? el('button', { type: 'button', classe: 'compte-deconnexion', texte: 'Se déconnecter', onclick: action }) : null);
}

export function ouvrirReglagesVisiteur({ connecter, lireReglages, actualiser }) {
  const titreApp = 'Réglages';
  const titre = el('h1', { id: 'reglages-visiteur-titre', tabindex: '-1', autofocus: '', texte: titreApp });
  const fenetre = el('dialog', { classe: 'fenetre-visiteur', 'aria-labelledby': titre.id });
  const erreur = el('p', { classe: 'visiteur-erreur', role: 'alert' });
  let section = 'general', detail = false;
  function revenir() {
    const precedente = section;
    if (PARENTS[section]) aller(PARENTS[section]);
    else { detail = false; dessiner(); }
    fenetre.querySelector(`[data-destination="${precedente}"]`)?.focus();
  }
  const retour = el('button', { type: 'button', classe: 'visiteur-retour', onclick: revenir });
  const texteRetour = el('span', { texte: titreApp });
  retour.append(texteRetour);
  const compte = carteCompte({ action: async () => {
    compte.disabled = true;
    erreur.textContent = '';
    let suite;
    try { suite = await connecter(); }
    catch { suite = 'Connexion administrateur indisponible.'; }
    compte.disabled = false;
    if (!fenetre.open) return;
    if (typeof suite === 'function') { fenetre.close(); await suite(); }
    else {
      if (suite) erreur.textContent = suite;
      compte.focus();
    }
  } });
  const navigation = el('nav', { classe: 'visiteur-navigation', 'aria-label': 'Catégories des réglages' });
  const contenu = el('section', { classe: 'visiteur-contenu' });
  const titreSection = el('h2', { tabindex: '-1' });
  function aller(id) {
    section = id;
    detail = true;
    const panneau = dessiner();
    (panneau?.querySelector('.informations-titre-barre') || titreSection).focus({ preventScroll: true });
  }
  const lien = (id, icone) => el('button', {
    type: 'button', classe: 'visiteur-lien', 'data-destination': id, onclick: () => aller(id),
  }, icone && el('span', { classe: 'visiteur-picto', 'data-picto': id, 'aria-hidden': 'true', texte: icone }),
  el('span', { texte: TITRES[id] }), el('span', { 'aria-hidden': 'true', texte: '›' }));
  const groupesNavigation = [[['general', '⚙']], [['accessibilite', 'Aa'], ['apparence', '◐']], [['multitache', '▣']]]
    .map((groupe) => groupe.map(([id, icone]) => lien(id, icone)));
  const sections = groupesNavigation.flat();
  navigation.append(compte, erreur, ...groupesNavigation.map((lignes) => groupeLignes(null, lignes)));

  function changer(modifier) { memoriser(modifier); actualiser(); }
  function dessiner() {
    fenetre.classList.toggle('visiteur-detail', detail);
    const legal = section === 'mentions' || section === 'credits';
    fenetre.classList.toggle('visiteur-informations', legal);
    retour.hidden = !detail;
    const parent = PARENTS[section] ? TITRES[PARENTS[section]] : titreApp;
    texteRetour.textContent = parent;
    retour.setAttribute('aria-label', `Retour à ${parent}`);
    titreSection.textContent = TITRES[section];
    const principale = PARENTS[PARENTS[section]] ?? PARENTS[section] ?? section;
    for (const bouton of sections) bouton.setAttribute('aria-current', bouton.dataset.destination === principale ? 'true' : 'false');
    if (legal) {
      const panneau = contenuInformations(section, { retour: revenir, parent: TITRES.informations });
      contenu.replaceChildren(panneau);
      return panneau;
    }
    const r = lireReglages();
    let corps;
    if (section === 'general') corps = [
      groupeLignes(null, lien('informations')),
      groupeLignes('Widgets', el('label', { classe: 'visiteur-lien' },
        el('span', { texte: 'Mise à jour des widgets' }), choixRythmeWidgets()),
      { pied: 'Certaines sources se mettent à jour moins souvent. Ce réglage s’applique à ce navigateur.' }),
    ];
    else if (section === 'informations') corps = groupeLignes(null, [lien('mentions'), lien('credits')]);
    else if (section === 'accessibilite') {
      const bascule = ([cle, texte]) => {
        const input = el('input', { type: 'checkbox', role: 'switch', classe: 'ios-switch',
          checked: cle === 'gras' ? r.accessibilite.gras === true : optionAccessibilite(r.accessibilite, cle),
          onchange: () => {
            if (cle === 'etiquettesIO') { memoriserAccessibilite(cle, input.checked); actualiser(); }
            else changer((p) => { p.accessibilite[cle] = input.checked; });
          } });
        return el('label', { classe: 'visiteur-lien' }, el('span', { texte }), input);
      };
      corps = [
        groupeLignes('Taille du texte', el('div', { classe: 'visiteur-reglette' },
          controleTailleTexte(r.accessibilite.tailleTexte, (v) => changer((p) => { p.accessibilite.tailleTexte = v; })))),
        groupeLignes('Zoom de l’écran', PALIERS_ZOOM.map(([id, nom]) => el('label', { classe: 'visiteur-lien' }, el('span', { texte: nom }),
          el('input', { type: 'radio', name: 'zoom-ecran-visiteur', value: id, checked: zoomEcran() === id,
            onchange: () => { memoriserAccessibilite('zoomEcran', id); appliquerZoomEcran(); } }))),
        { pied: 'Propre à cet appareil.', choix: true }),
        groupeLignes('Affichage', [...BASCULES, ['etiquettesIO', 'Repères I et O sur les interrupteurs']].map(bascule)),
      ];
    }
    else if (section === 'multitache') {
      const mode = lireOuvertureApps();
      corps = groupeLignes('Ouverture des apps', OUVERTURES_APPS.map(([valeur, texte]) => el('label', { classe: 'visiteur-lien' },
        el('span', { texte }), el('input', { type: 'radio', name: 'ouverture-visiteur', value: valeur,
          checked: mode === valeur, onchange: async () => { if (!(await choisirOuvertureApps(valeur)) && fenetre.open) dessiner(); } }))),
      { choix: true });
    }
    else corps = groupeLignes('Thème du portail', THEMES.map(([valeur, texte]) => el('label', { classe: 'visiteur-lien' },
      el('span', { texte }), el('input', { type: 'radio', name: 'theme-visiteur', value: valeur,
        checked: (r.apparence === 'automatique' && r.apparenceAuto?.mode === 'soleil' ? 'soleil' : r.apparence || 'automatique') === valeur,
        onchange: () => changer((p) => { p.apparence = valeur; }) }))), { choix: true });
    contenu.replaceChildren(titreSection, ...[corps].flat());
    contenu.scrollTop = 0;
  }
  const entete = el('header', { classe: 'visiteur-entete' }, retour, titre);
  fenetre.append(entete, el('div', { classe: 'visiteur-colonnes' }, navigation, contenu));
  dessiner();
  fenetre.addEventListener('close', () => fenetre.remove(), { once: true });
  document.body.append(fenetre);
  equiperFenetre(fenetre, entete, {
    id: 'reglages-visiteur', titre: titreApp, systeme: 'reglages',
  });
  return fenetre;
}
