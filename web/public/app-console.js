// Squelette commun des apps de console (PlayStation, Xbox) : onglets en verre, jeu en cours en grand, courbes et fiche.
// Aucune donnée partagée : chaque ouverture lit seulement la route privée de sa console et garde son état pour elle.
import { equiperFenetre, restaurerFenetre } from './fenetres.js';
import { actionBarre, equiperBarreApp } from './barre-app.js';
import { api } from './connexion.js';
import { el, svg } from './dom.js';
import { formaterDateRegionale, formaterHeure } from './region.js';
import { carte, creerOnglets, feuilleMachine, lignes, ligne, ouvrirFiche } from './vues-machine.js';

const ID_IMAGE = /^[a-f0-9]{24}$/;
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

// Image privée du portail ; en son absence, l’initiale du titre.
function vignette(id, titre, classe = '') {
  const boite = el('span', { classe: ('cs-vignette ' + classe).trim(), 'aria-hidden': 'true' },
    el('b', { texte: [...titre ?? ''][0]?.toUpperCase() ?? '?' }));
  if (typeof id === 'string' && ID_IMAGE.test(id)) {
    boite.append(el('img', { src: '/admin/api/prive/avatar/' + id, alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.currentTarget.remove() }));
  }
  return boite;
}

const vueParDefaut = ({ ok, statut, donnees }) => statut === 401 ? 'connexion' : !ok || !donnees ? 'erreur' : donnees.demo ? 'a-relier' : 'ok';

export function ouvrirConsole({ id, nom, classe, motFaits, lire, vue: lireVue = vueParDefaut, liaison, intervalle,
  autorise = () => document.body.classList.contains('session-ouverte'), source }) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  const selecteur = `dialog[data-app-source="${id}"]`;
  if (restaurerFenetre(id)) return document.querySelector(selecteur);
  feuilleMachine();
  for (const href of ['/app/app-console.css', `/app/modules/${id}/${id}.css`]) {
    if (!document.querySelector(`link[href="${href}"]`)) document.head.append(el('link', { rel: 'stylesheet', href }));
  }

  let vue = 'chargement', modele = null, onglet = 'accueil', miseAJour = null, echec = false, generation = 0, minuteur;
  const actualiser = actionBarre('Actualiser ' + nom, 'actualiser', () => void charger());
  const barre = equiperBarreApp(el('header', { classe: 'vm-barre' }), { titre: el('h1', { texte: nom }), fin: [actualiser] });
  const onglets = creerOnglets('Rubriques ' + nom, (choisi) => { onglet = choisi; rendre(); corps.scrollTop = 0; });
  onglets.noeud.classList.add('verre-reflet');
  const corps = el('main', { classe: 'vm-corps', role: 'tabpanel', tabindex: '-1' });
  const annonce = el('p', { classe: 'vm-invisible', role: 'status' });
  const dialogue = el('dialog', { classe: 'vm-fenetre console-fenetre ' + classe, 'data-app-source': id, 'aria-label': nom },
    barre, onglets.noeud, corps, annonce);
  const rattachee = liaison?.({ redessiner: () => { if (vue === 'a-relier' || vue === 'expiree') rendre(); }, recharger: () => charger(), vivant: () => dialogue.isConnected });

  const fiche = (titre, contenu) => {
    const f = ouvrirFiche(dialogue, titre, contenu);
    const fermer = f.querySelector('header button');
    fermer.textContent = 'Terminé';
    fermer.removeAttribute('aria-label');
  };
  // Safari ne donne pas le focus à un bouton cliqué : sans lui, la fiche ne saurait pas où le rendre.
  const ouvreur = (cle, classeBouton, ouvrir, ...contenu) => el('button', { type: 'button', classe: classeBouton, 'data-cle': cle,
    'aria-haspopup': 'dialog', onclick: (e) => { e.currentTarget.focus(); ouvrir(); } }, ...contenu);
  const ficheElement = (e, image) => fiche(e.titre, [image ?? vignette(e.imageId, e.titre, 'cs-grande'),
    e.detail.length ? lignes(...e.detail.map(([n, v]) => ligne(n, v))) : el('p', { texte: 'Aucune autre information.' })]);
  const ficheJeu = (j) => ficheElement(j, j.progression === null ? null
    : anneau('Progression', [[j.progression]], j.progression + ' %', motFaits.toLowerCase()));

  const element = (cle, e, ouvrir, classeImage) => el('li', {}, ouvreur(cle, 'cs-ligne', () => ouvrir(e),
    vignette(e.imageId, e.titre, classeImage),
    el('span', {}, el('strong', { texte: e.titre }), e.date ? el('small', {}, quand(e.date)) : null,
      e.progression === null || e.progression === undefined ? null : el('progress', { value: e.progression, max: 100, 'aria-label': 'Progression de ' + e.titre })),
    e.court ? el('b', { texte: e.court }) : null));
  const liste = (titre, elements, prefixe, ouvrir, classeImage, rang = 0) => elements.length
    ? carte('', titre, el('ul', { classe: 'cs-liste' }, elements.map((e, i) => element(prefixe + (i + rang), e, ouvrir, classeImage)))) : null;

  function affiche(m) {
    const rang = m.enCours ? m.jeux.findIndex((j) => j.titre === m.enCours) : m.jeux.length ? 0 : -1;
    const jeu = m.jeux[rang];
    const titre = m.enCours ?? jeu?.titre;
    const contenu = [vignette(m.enCours ? m.pochetteId ?? jeu?.imageId : jeu?.imageId, titre ?? nom, 'cs-fond'),
      el('span', { classe: 'cs-puce', 'data-ton': m.presence.ton }, m.presence.texte),
      titre ? el('small', { texte: m.enCours ? 'En cours' : 'Dernier jeu' }) : null,
      el('strong', { texte: titre ?? 'Aucun jeu récent' }),
      jeu?.court ? el('small', { texte: jeu.court }) : null];
    return { rang, noeud: jeu ? ouvreur('affiche', 'cs-affiche', () => ficheJeu(jeu), ...contenu) : el('div', { classe: 'cs-affiche' }, ...contenu) };
  }

  function pageAccueil(m) {
    const { rang, noeud } = affiche(m);
    const autres = m.jeux.filter((_, i) => i !== rang);
    const probleme = echec ? 'Actualisation impossible : dernières données conservées.' : m.alerte;
    const etat = ouvreur('avance', 'cs-etat', () => fiche('Avancé', [lignes(...m.avance.map(([n, v]) => ligne(n, v))),
      ...m.notes.map((t) => el('p', { classe: 'vm-note', texte: t }))]),
    el('span', {}, probleme ?? 'Compte relié · relevé à ' + formaterHeure(miseAJour)), el('b', { texte: 'Avancé ›' }));
    if (probleme) etat.dataset.ton = 'attention';
    return el('div', { classe: 'cs-duo cs-accueil' },
      el('div', {}, noeud, el('section', { classe: 'vm-carte cs-identite', 'aria-label': 'Profil' }, vignette(m.imageId, m.pseudo, 'cs-ronde'),
        el('span', {}, el('h2', { texte: m.pseudo ?? 'Profil ' + nom }), m.abonnement ? el('small', { texte: m.abonnement }) : null), m.score), etat,
        m.renouveler ? bouton('Renouveler l’accès', () => {
          dialogue.close();
          dispatchEvent(new CustomEvent('ouvrir-rubrique-reglages', { detail: { section: 'conteneurs', appareil: id } }));
        }, 'renouveler', false) : null),
      el('div', {}, m.resumeAccueil === false ? null : m.resume(), liste('Joués récemment', autres, 'a', ficheJeu)));
  }

  const pages = {
    accueil: pageAccueil,
    jeux: (m) => el('ul', { classe: 'cs-jeux' }, m.jeux.map((j, i) => el('li', {}, ouvreur('j' + i, 'vm-carte cs-jeu', () => ficheJeu(j),
      vignette(j.imageId, j.titre), el('strong', { texte: j.titre }), el('small', {}, j.court, j.court && j.date ? ' · ' : null, quand(j.date)),
      j.progression === null ? null : el('progress', { value: j.progression, max: 100, 'aria-label': 'Progression de ' + j.titre }))))),
    faits: (m) => el('div', { classe: 'cs-duo' }, el('div', {}, m.resume()),
      el('div', {}, liste('Obtenus récemment', m.faits, 'f', (f) => ficheElement(f, m.faitsLarges ? vignette(f.imageId, f.titre, 'cs-grande cs-large') : null), m.faitsLarges ? 'cs-large' : 'cs-ronde'))),
  };

  function message(titre, texte, actions = [], extra = null) {
    return el('section', { classe: 'vm-central' }, el('h2', { texte: titre }), el('p', { texte }), extra, el('div', { classe: 'cs-actions' }, actions));
  }
  const bouton = (texte, onclick, cle, principal = true) => el('button', { type: 'button', classe: principal ? 'vm-primaire' : 'cs-secondaire', 'data-cle': cle, texte, onclick });

  function contenu() {
    if (vue === 'ok') return pages[onglet](modele);
    if (vue === 'chargement') return el('section', { classe: 'vm-central' }, el('p', { texte: 'Chargement…' }));
    if (vue === 'connexion') return message('Session iPortail expirée', `Votre session a expiré. Quittez ${nom}, puis reconnectez-vous au portail.`);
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
    // Le focus survit au remplacement du contenu : même clé, sinon le panneau.
    const dedans = corps.contains(document.activeElement), cle = dedans ? document.activeElement.dataset.cle : null;
    corps.replaceChildren(contenu());
    corps.setAttribute('aria-busy', String(vue === 'chargement'));
    if (dedans) (cle && corps.querySelector(`[data-cle="${cle}"]`) || corps).focus({ preventScroll: true });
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
      dialogue.querySelector('.vm-fiche')?.close();
    }
    annonce.textContent = echec ? 'Actualisation impossible. Les dernières informations sont conservées.'
      : silencieux || resultat !== 'ok' ? '' : nom + ' actualisé.';
    rendre();
  }

  document.body.append(dialogue);
  dialogue.addEventListener('close', () => { generation++; clearInterval(minuteur); rattachee?.arreter(); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id, titre: nom, systeme: id, privee: true, autorise, source });
  dialogue.showModal();
  rendre();
  void charger();
  if (intervalle) minuteur = setInterval(() => {
    if (document.visibilityState === 'visible' && vue === 'ok') void charger({ silencieux: true });
  }, intervalle);
  return dialogue;
}
