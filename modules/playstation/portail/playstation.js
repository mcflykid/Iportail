import { el, svg, jsonGet } from '/app/dom.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp } from '/app/barre-app.js';
import { formaterDateRegionale } from '/app/region.js';
import { modelePlayStation, dureeJeu, METAUX } from './playstation-modele.js';

const nombres = new Intl.NumberFormat('fr-FR');
const dateLongue = { dateStyle: 'medium', timeStyle: 'short' };
const dateCourte = { day: 'numeric', month: 'short' };
const VUES = { accueil: 'Accueil', jeux: 'Jeux', trophees: 'Trophées' };

function charger(attribut, href) {
  if (!document.querySelector(`link[${attribut}]`)) document.head.append(el('link', { rel: 'stylesheet', href, [attribut]: '' }));
}

// Repli local : une teinte bleue stable dérivée du titre, jamais une image externe.
function teinte(titre) {
  let h = 0;
  for (const c of titre) h = (h * 31 + c.codePointAt(0)) % 360;
  return 205 + h % 45;
}

function imagePrivee(id) {
  return id ? el('img', { alt: '', src: '/admin/api/prive/avatar/' + id, decoding: 'async', loading: 'lazy',
    onerror: (e) => e.currentTarget.remove() }) : null;
}

function jaquette(titre, imageId, classe = '') {
  const t = teinte(titre);
  return el('span', { classe: ('ps-jaquette ' + classe).trim(), 'aria-hidden': 'true',
    style: `--ps-teinte:${t}` },
  svg('svg', { viewBox: '0 0 64 64', preserveAspectRatio: 'xMidYMid slice' },
    svg('circle', { cx: 46, cy: 14, r: 20, class: 'ps-motif-a' }),
    svg('path', { d: 'M0 64 L26 30 L44 52 L56 38 L64 48 V64Z', class: 'ps-motif-b' })),
  el('b', { texte: [...titre][0]?.toUpperCase() ?? '?' }), imagePrivee(imageId));
}

function avatar(pseudo, imageId, classe = '') {
  return el('span', { classe: ('ps-avatar ' + classe).trim(), 'aria-hidden': 'true' },
    el('b', { texte: pseudo ? [...pseudo][0].toUpperCase() : '' }),
    pseudo ? null : svg('svg', { viewBox: '0 0 24 24' }, svg('path', { d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 8c0-4 3.6-6 8-6s8 2 8 6' })),
    imagePrivee(imageId));
}

function coupe() {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'ps-coupe' },
    svg('path', { d: 'M7 4h10v6a5 5 0 0 1-10 0V4Zm0 2H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 3v5m-4 0h8' }));
}

function temps(iso, court = false) {
  return iso ? el('time', { datetime: iso, texte: formaterDateRegionale(iso, court ? dateCourte : dateLongue,
    court ? dateCourte : { dateStyle: 'medium' }) }) : null;
}

function progression(valeur, libelle) {
  if (valeur === null) return null;
  return el('span', { classe: 'ps-jauge' },
    el('progress', { value: valeur, max: 100, 'aria-label': libelle }), el('small', { texte: nombres.format(valeur) + ' %' }));
}

function etatPuce(libelle, etat) {
  return el('span', { classe: 'ps-puce', 'data-etat': etat }, el('i', { 'aria-hidden': 'true' }), libelle);
}

function carteEtat(titre, etat, detail, pied) {
  return el('section', { classe: 'ps-carte ps-etat' }, el('h3', { texte: titre }),
    etatPuce(etat.libelle, etat.etat), detail ? el('p', { texte: detail }) : null, pied);
}

// Compteurs de trophées : seules les valeurs connues sont affichées.
function totalTrophees(t) {
  return t.total !== null ? el('p', { classe: 'ps-total' }, el('b', { texte: nombres.format(t.total) }), ' obtenus') : null;
}

function metaux(t) {
  return el('div', { classe: 'ps-metaux' }, METAUX.map(([libelle, cle]) => t[cle] === null ? null
    : el('span', { 'data-metal': cle }, coupe(), el('b', { texte: nombres.format(t[cle]) }), el('small', { texte: libelle }))));
}

function vueAccueil(m) {
  const jeu = m.jeuActuel ? { titre: m.jeuActuel, imageId: m.pochetteId, role: 'En cours' }
    : m.jeux[0] ? { ...m.jeux[0], role: 'Dernier jeu' } : null;
  // Présence inconnue d’un compte relié : le plus souvent un accès à renouveler. Le détail des trophées reste dans son onglet.
  const renouveler = !m.demo && m.compte.etat === 'inconnu' ? el('button', { type: 'button', classe: 'ps-bouton', 'data-renouveler': '', texte: 'Renouveler l’accès' }) : null;
  return [
    el('section', { classe: 'ps-profil' },
      avatar(m.pseudo, m.imageId, 'ps-avatar-grand'),
      el('div', { classe: 'ps-identite' },
        el('h2', { texte: m.pseudo ?? 'Profil non communiqué' }),
        el('p', {}, m.plus === 'Actif' ? 'PS Plus actif' : m.plus === 'Inactif' ? 'PS Plus inactif' : null,
          m.statut ? (m.plus ? ' · ' : '') + m.statut : null)),
      m.niveau !== null ? el('div', { classe: 'ps-niveau' }, el('small', { texte: 'Niveau' }),
        el('b', { texte: nombres.format(m.niveau) }), progression(m.progression, 'Progression vers le niveau suivant')) : null),
    // Compte et console restent deux cartes : l’un ne remplace jamais l’autre.
    el('div', { classe: 'ps-duo', role: 'group', 'aria-label': 'Présence' },
      carteEtat('Compte', m.compte, m.compte.etat === 'inconnu' ? 'Présence du compte non communiquée.' : null,
        [m.derniereConnexion ? el('small', {}, 'Dernière connexion · ', temps(m.derniereConnexion)) : null, renouveler]),
      carteEtat('Console', m.console, m.console.plateforme ? 'Plateforme · ' + m.console.plateforme : null)),
    m.ecart ? el('p', { classe: 'ps-note', role: 'note', texte: m.ecart }) : null,
    jeu ? el('section', { classe: 'ps-carte ps-jeu-actuel' }, jaquette(jeu.titre, jeu.imageId, 'ps-jaquette-moyenne'),
      el('div', {}, el('small', { texte: jeu.role }), el('h3', { texte: jeu.titre }),
        jeu.progression != null ? progression(jeu.progression, 'Progression des trophées de ' + jeu.titre) : null,
        jeu.date ? el('small', {}, 'Joué le ', temps(jeu.date, true)) : null))
      : el('p', { classe: 'ps-vide', texte: m.compte.etat === 'en-ligne' ? 'Aucun jeu affiché pour le moment.'
        : 'Aucun jeu en cours.' }),
  ];
}

function vueJeux(m) {
  return [el('h2', { classe: 'ps-titre-vue', texte: 'Jeux récents' }),
    el('ul', { classe: 'ps-liste ps-jeux' }, m.jeux.map((j) => el('li', { classe: 'ps-carte ps-jeu' },
      jaquette(j.titre, j.imageId),
      el('div', {}, el('h3', { texte: j.titre }),
        el('small', {}, [dureeJeu(j.minutes) ? 'Temps de jeu · ' + dureeJeu(j.minutes) : null,
          j.date ? el('span', {}, ' ', temps(j.date, true)) : null]),
        progression(j.progression, 'Progression des trophées de ' + j.titre)))))];
}

function vueTrophees(m) {
  const t = m.trophees;
  return [el('h2', { classe: 'ps-titre-vue', texte: 'Trophées' }),
    el('section', { classe: 'ps-carte ps-resume-trophees' },
      totalTrophees(t),
      m.niveau !== null ? el('p', {}, 'Niveau ', el('b', { texte: nombres.format(m.niveau) })) : null,
      progression(m.progression, 'Progression vers le niveau suivant'),
      metaux(t)),
    m.tropheesRecents.length ? el('h3', { classe: 'ps-sous-titre', texte: 'Obtenus récemment' }) : null,
    m.tropheesRecents.length ? el('ul', { classe: 'ps-liste' }, m.tropheesRecents.map((x) => el('li', { classe: 'ps-carte ps-jeu' },
      jaquette(x.titre, x.imageId, 'ps-jaquette-petite'),
      el('div', {}, el('h3', { texte: x.titre }), x.date ? el('small', {}, temps(x.date)) : null)))) : null];
}

const VUES_RENDU = { accueil: vueAccueil, jeux: vueJeux, trophees: vueTrophees };

export function ouvrirApp({ source, autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('playstation')) return document.querySelector('dialog[data-app-source="playstation"]');
  charger('data-app-source-style', '/app/app-source.css');
  charger('data-playstation-style', '/app/modules/playstation/playstation.css');
  const statut = el('p', { classe: 'app-source-statut', role: 'status', texte: 'Chargement…' });
  const onglets = el('div', { classe: 'ps-onglets', role: 'tablist', 'aria-label': 'Rubriques PlayStation' });
  const zone = el('main', { classe: 'ps-contenu', role: 'tabpanel', tabindex: '-1' });
  const actualiser = actionBarre('Actualiser PlayStation', 'actualiser', () => void lire());
  const dialogue = el('dialog', { classe: 'app-source-fenetre ps-fenetre', 'data-app-source': 'playstation', 'aria-label': 'PlayStation' },
    equiperBarreApp(el('header', { classe: 'app-source-barre' }), { titre: el('h1', { texte: 'PlayStation' }), fin: [actualiser] }),
    el('div', { classe: 'ps-corps' }, onglets, zone), statut);
  let modele = null, vue = 'accueil', generation = 0;

  function rendreOnglets() {
    const vues = modele?.vues ?? ['accueil'];
    if (!vues.includes(vue)) vue = 'accueil';
    onglets.hidden = vues.length < 2;
    onglets.replaceChildren(...vues.map((id) => el('button', { type: 'button', role: 'tab', id: 'ps-onglet-' + id,
      'aria-selected': String(id === vue), 'aria-controls': 'ps-panneau', tabindex: id === vue ? '0' : '-1', texte: VUES[id],
      onclick: () => choisir(id, true) })));
    zone.id = 'ps-panneau';
    zone.setAttribute('aria-labelledby', 'ps-onglet-' + vue);
  }
  function choisir(id, focus = false) {
    vue = id; rendreOnglets(); rendreZone(); zone.scrollTop = 0;
    if (focus) onglets.querySelector('[aria-selected=true]')?.focus();
  }
  onglets.addEventListener('keydown', (e) => {
    const boutons = [...onglets.querySelectorAll('[role=tab]')];
    const i = boutons.indexOf(document.activeElement);
    const cible = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: boutons.length - 1 }[e.key];
    if (i < 0 || cible === undefined) return;
    e.preventDefault();
    choisir(boutons[(cible + boutons.length) % boutons.length].id.slice('ps-onglet-'.length), true);
  });

  function etatVide(titre, message, relancer = false) {
    zone.replaceChildren(el('section', { classe: 'ps-message', role: 'group' }, el('h2', { texte: titre }), el('p', { texte: message }),
      relancer ? el('button', { type: 'button', classe: 'ps-bouton', texte: 'Réessayer', onclick: () => void lire() }) : null));
  }
  function rendreZone() {
    if (!modele) return;
    const m = modele;
    const bandeaux = [
      m.demo ? el('p', { classe: 'ps-bandeau', 'data-ton': 'info', texte: 'Aucun compte PlayStation relié : aperçu avec des données de démonstration.' }) : null,
      m.alerte ? el('p', { classe: 'ps-bandeau', 'data-ton': 'attention', texte: m.alerte }) : null,
      !m.demo && m.partiel.length ? el('p', { classe: 'ps-bandeau', 'data-ton': 'info', texte: 'Données partielles : ' + m.partiel.join(', ') + ' non communiqué(s).' }) : null,
      m.presenceReleveeLe || m.profilReleveLe ? el('p', { classe: 'ps-bandeau', 'data-ton': 'attention' },
        'Données en cache, dernière lecture réussie · ', temps(m.presenceReleveeLe ?? m.profilReleveLe)) : null,
    ];
    zone.replaceChildren(...[...bandeaux, ...VUES_RENDU[vue](m)].filter(Boolean));
  }

  async function lire() {
    const revision = ++generation;
    // Le focus doit survivre au remplacement de la zone (« Réessayer ») et à la désactivation temporaire d’« Actualiser ».
    const focusDansZone = zone.contains(document.activeElement), surActualiser = document.activeElement === actualiser;
    const garderFocus = () => {
      if (focusDansZone) (zone.querySelector('.ps-bouton') ?? zone).focus({ preventScroll: true });
      else if (surActualiser) actualiser.focus({ preventScroll: true });
    };
    actualiser.disabled = true;
    zone.setAttribute('aria-busy', 'true');
    statut.textContent = 'Actualisation…';
    try {
      const d = await jsonGet('/admin/api/prive/service/playstation');
      if (!dialogue.open || revision !== generation) return;
      modele = modelePlayStation(d);
      statut.textContent = modele.demo ? 'Données de démonstration' : '';
      rendreOnglets(); rendreZone();
      if (focusDansZone) zone.focus({ preventScroll: true });
    } catch (e) {
      if (!dialogue.open || revision !== generation) return;
      const expire = e?.message === 'HTTP 401';
      statut.textContent = expire ? 'Session expirée.' : 'Service PlayStation indisponible.';
      // Les dernières données restent lisibles ; seul le message d’état change.
      if (!modele) etatVide(expire ? 'Session expirée' : 'Service indisponible',
        expire ? 'Reconnectez-vous pour consulter vos données PlayStation.'
          : 'La lecture PlayStation ne répond pas. Le compte, son accès ou le service Sony peut être indisponible ou expiré.', !expire);
      else zone.prepend(el('p', { classe: 'ps-bandeau', 'data-ton': 'attention', texte: expire ? 'Session expirée : données non actualisées.'
        : 'Actualisation impossible : les dernières données sont conservées.' }));
    } finally {
      if (revision === generation) {
        actualiser.disabled = false; zone.removeAttribute('aria-busy');
        if (surActualiser && document.activeElement !== actualiser) actualiser.focus({ preventScroll: true });
        else if (focusDansZone && !zone.contains(document.activeElement) && document.activeElement !== zone) garderFocus();
      }
    }
  }

  zone.addEventListener('click', (e) => {
    if (!e.target.closest('[data-renouveler]')) return;
    dialogue.close();
    dispatchEvent(new CustomEvent('ouvrir-rubrique-reglages', { detail: { section: 'conteneurs', appareil: 'playstation' } }));
  });
  document.body.append(dialogue);
  equiperFenetre(dialogue, dialogue.querySelector('header'), { id: 'playstation', titre: 'PlayStation', systeme: 'playstation', privee: true, source, autorise });
  dialogue.showModal();
  dialogue.addEventListener('close', () => { generation++; dialogue.remove(); }, { once: true });
  rendreOnglets();
  void lire();
  return dialogue;
}
