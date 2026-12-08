// App Notifications : historique de 7 jours façon Centre de notifications d’iPadOS 26 (maquette du 8 décembre 2026).
// Une colonne de piles par app : toucher déplie, glisser vers la gauche efface (annulable 5 s), appui long, clic droit
// ou « ⋯ » ouvrent le menu (lecture, ouverture, pause Discord, effacement). Recherche et masquées sous « Avancé ».
import { equiperFenetre, fermerFenetreReduite, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp } from '/app/barre-app.js';
import { el, svg } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';
import { fuseauReglages } from '/app/region.js';
import { cheminIconeSysteme, ICONES_APPS, ICONES_SYSTEME, imageIconeApp } from '/app/icones-apps.js';
import { ALIAS_APPS, appLiee, destination } from '/app/notifications-apps.js';
import { enLots, estImportante, estNonLue, filtrer, grouper, suiteReponse } from './notifications-modele.js';

const FEUILLE = '/app/modules/notifications/notifications.css';
const ROUTE = 'prive/notifications/';
const ACTUALISATION = 60_000;
const ANNULATION = 5_000;
const APPUI_LONG = 500;
const GRAVITES = { info: 'Info', avertissement: 'Avertissement', critique: 'Critique' };
const DUREES = [['30min', '30 min'], ['1h', '1 h'], ['4h', '4 h'], ['8h', '8 h']];
const FILTRES = [['toutes', 'Toutes'], ['non-lues', 'Non lues'], ['importantes', 'Importantes']];
// Un seul trait, 2 px, bouts arrondis : la même famille que les pictogrammes de la barre d’app.
const TRACES = {
  lu: ['M2 12.5l4.5 4.5L15 8.5', 'M9.5 17l1.2 1.2L22 7'],
  pastille: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'],
  bouclier: ['M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z', 'M9 12l2 2 4-4'],
  cadenas: ['M5 10.5h14v10H5z', 'M8 10.5V8a4 4 0 0 1 8 0v2.5'],
  plus: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  calendrier: ['M4 5h16v15H4z', 'M4 10h16M8.5 3v4M15.5 3v4'],
};
const picto = (nom, classe = 'notif-picto') =>
  svg('svg', { viewBox: '0 0 24 24', class: classe, 'aria-hidden': 'true', focusable: 'false' }, TRACES[nom].map((d) => svg('path', { d })));

const sombre = () => document.body.dataset.icones === 'sombre' || (document.body.dataset.icones !== 'clair' && document.body.classList.contains('sombre'));
// Icône de la source : celle de l’app liée quand le portail la connaît, sinon un pictogramme sur tuile teintée.
function icone(entree, classe = 'notif-icone') {
  if (entree.source === 'securite') return el('span', { classe: classe + ' notif-tuile', 'data-teinte': 'rouge', 'aria-hidden': 'true' }, picto('bouclier'));
  if (entree.source === 'bilans') return el('span', { classe: classe + ' notif-tuile', 'data-teinte': 'bleu', 'aria-hidden': 'true' }, picto('calendrier'));
  const app = appLiee(entree) ?? (entree.source === 'meteo' ? 'meteo' : null), id = ALIAS_APPS[app] ?? app;
  if (Object.hasOwn(ICONES_SYSTEME, id)) return el('img', { classe, src: cheminIconeSysteme(id, sombre()), alt: '', decoding: 'async' });
  if (id === 'admin' || entree.source === 'serveur' || entree.source === 'maintenance') {
    return el('img', { classe, src: cheminIconeSysteme('serveur', sombre()), alt: '', decoding: 'async' });
  }
  if (Object.hasOwn(ICONES_APPS, id)) return imageIconeApp(null, { class: classe }, { id, catalogue: true });
  return el('span', { classe: classe + ' notif-tuile', 'data-teinte': 'gris', 'aria-hidden': 'true' }, picto('pastille'));
}

const heureCourte = (date) => new Intl.DateTimeFormat('fr-FR', { timeZone: fuseauReglages(), hour: '2-digit', minute: '2-digit' }).format(date);
const dateLongue = (date) => new Intl.DateTimeFormat('fr-FR', { timeZone: fuseauReglages(), weekday: 'long', day: 'numeric', month: 'long' })
  .format(date) + ' à ' + heureCourte(date);
// Sort Discord : le salon, ou la raison de l’absence d’envoi. Jamais une adresse.
function sortDiscord(sort) {
  if (!sort) return null;
  if (sort === 'pause') return 'Discord : retenue, pause en cours';
  if (sort === 'silence') return 'Discord : non envoyée, silence de nuit';
  if (sort === 'aucun') return 'Discord : non envoyée';
  return 'Discord #' + sort;
}
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

export function ouvrirApp({ source, autorise = () => true } = {}) {
  const accessible = () => autorise() && Boolean(lireCsrf() && lireCsrf() !== 'essai');
  if (!accessible()) return null;
  const ouverte = document.querySelector('.notifications-fenetre[open]');
  if (ouverte || restaurerFenetre('notifications')) return ouverte ?? document.querySelector('.notifications-fenetre[open]');
  fermerFenetreReduite('notifications');
  if (!document.querySelector('link[data-notifications-style]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: FEUILLE, 'data-notifications-style': true }));
  }

  const etat = { entrees: [], pauses: [], retention: 7 * 86_400_000, filtre: 'toutes', recherche: '', masquees: false,
    ouvertes: new Set(), charge: false, erreur: false };
  const dialogue = el('dialog', { classe: 'notifications-fenetre', 'aria-label': 'Notifications', closedby: 'any' });
  const titre = el('h1', { texte: 'Notifications' });
  const boutonLu = actionBarre('Tout marquer comme lu', picto('lu', 'barre-app-icone'), () => void toutLire());
  const fermer = el('button', { type: 'button', classe: 'notif-fermer', 'aria-label': 'Fermer Notifications', onclick: () => dialogue.close() }, '×');
  const barre = equiperBarreApp(el('header', { classe: 'notif-entete' }), { titre, debut: [fermer], fin: [boutonLu] });

  const filtres = FILTRES.map(([id, libelle]) => el('button', { type: 'button', 'aria-pressed': String(id === etat.filtre), 'data-focus': 'filtre-' + id,
    texte: libelle, onclick: () => {
      etat.filtre = id;
      filtres.forEach((b, i) => b.setAttribute('aria-pressed', String(FILTRES[i][0] === id)));
      dessiner('filtre-' + id);
    } }));
  const contenu = el('div', {}, el('p', { classe: 'notif-etat', role: 'status', texte: 'Lecture de l’historique…' }));
  // « Avancé » n’est jamais redessiné : la saisie garde son curseur.
  const recherche = el('input', { type: 'search', classe: 'notif-recherche', placeholder: 'Rechercher', 'aria-label': 'Rechercher dans les notifications',
    autocomplete: 'off', enterkeyhint: 'search' });
  recherche.addEventListener('input', () => { etat.recherche = recherche.value; dessiner(); });
  const masquees = el('input', { type: 'checkbox', classe: 'notif-masquees' });
  masquees.addEventListener('change', () => { etat.masquees = masquees.checked; dessiner(); });
  const avance = el('details', { classe: 'notif-avance' }, el('summary', { texte: 'Avancé' }), recherche,
    el('label', {}, masquees, 'Montrer les notifications masquées par vos réglages'),
    el('p', { texte: 'Chaque notification est supprimée automatiquement 7 jours après son arrivée.' }));
  const liste = el('main', { classe: 'notif-liste', tabindex: '-1', 'aria-busy': 'true', 'aria-label': 'Historique des notifications' },
    el('div', { classe: 'notif-colonne' }, el('div', { classe: 'notif-segmente', role: 'group', 'aria-label': 'Filtre' }, filtres), contenu, avance));
  const statut = el('p', { classe: 'notif-statut', role: 'status', 'aria-live': 'polite' });
  const annulation = el('div', { classe: 'notif-annulation verre-reflet', hidden: true });
  const menu = el('div', { classe: 'notif-menu verre-reflet', role: 'menu', popover: 'manual' });
  dialogue.append(barre, statut, annulation, liste, menu);
  document.body.append(dialogue);

  let minuterie, revision = 0, ecriture = Promise.resolve(), enAttente = null, origineMenu = null;

  const annoncer = (texte) => { statut.textContent = ''; requestAnimationFrame(() => { statut.textContent = texte; }); };
  const pauseDe = (sourceId) => etat.pauses.find((p) => p.source === sourceId && p.jusqua > Date.now()) ?? null;
  const effacables = (entrees) => entrees.filter((e) => !e.securite);

  // --- Menu (appui long, clic droit, « ⋯ ») ------------------------------------------------------------------------
  function fermerMenu(rendreFocus = true) {
    if (!origineMenu) return;
    const cle = origineMenu;
    origineMenu = null;
    menu.hidePopover?.();
    menu.replaceChildren();
    if (rendreFocus) commande(cle)?.focus({ preventScroll: true });
  }
  function ouvrirMenu(entrees, cle, x, y) {
    fermerMenu(false);
    const [derniere] = entrees, nonLues = entrees.filter(estNonLue);
    const cible = destination(derniere);
    const choix = (texte, action, attributs = {}) => el('button', { type: 'button', role: 'menuitem', texte, ...attributs,
      onclick: () => { fermerMenu(); action(); } });
    const ouvrir = derniere.securite
      // Sécurité : la rubrique Journal de Réglages, où se trouve le détail (adresse, appareil, méthode).
      ? choix('Ouvrir le Journal', () => { dialogue.close(); dispatchEvent(new CustomEvent('ouvrir-rubrique-reglages', { detail: { section: 'journal' } })); })
      : cible ? choix('Ouvrir ' + (cible.getAttribute('aria-label') || derniere.nomSource), () => {
        if (!cible.isConnected) return;
        dialogue.close();
        cible.click();
      }) : null;
    const pause = derniere.securite || derniere.discordDisponible === false ? null
      : pauseDe(derniere.source) ? choix('Reprendre les envois Discord', () => void reprendre(derniere.source))
      : el('div', { classe: 'notif-durees', role: 'group', 'aria-label': 'Pause des envois Discord de ' + derniere.nomSource },
        el('span', { texte: 'Pause Discord' }), DUREES.map(([duree, libelle]) => choix(libelle, () => void mettreEnPause(derniere.source, duree), { 'data-duree': duree })));
    menu.replaceChildren(...[
      nonLues.length ? choix(entrees.length > 1 ? 'Marquer comme lues' : 'Marquer comme lue', () => void lire(nonLues.map((e) => e.id))) : null,
      ouvrir, pause,
      derniere.securite ? null : choix('Effacer', () => effacer(entrees), { classe: 'notif-danger' }),
      el('p', { texte: derniere.securite ? 'Alerte de sécurité : conservée 7 jours, sans effacement ni pause.'
        : 'Suppression automatique le ' + dateLongue(entrees.at(-1).date + etat.retention) + '.' }),
    ].filter(Boolean));
    origineMenu = cle;
    menu.showPopover?.();
    // Le menu reste entier à l’écran, près du point touché.
    const { width = 0, height = 0 } = menu.getBoundingClientRect?.() ?? {};
    if (menu.style) {
      menu.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(y, innerHeight - height - 8)) + 'px';
    }
    menu.querySelector?.('[role="menuitem"]')?.focus();
  }
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); fermerMenu(); return; }
    const pas = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!pas) return;
    e.preventDefault();
    const choix = [...menu.querySelectorAll('[role="menuitem"]')];
    choix[(choix.indexOf(document.activeElement) + pas + choix.length) % choix.length]?.focus();
  });
  dialogue.addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) fermerMenu(false); }, true);

  // --- Cartes : toucher, balayage, appui long ----------------------------------------------------------------------
  function gestes(face, rangee, entrees, cle) {
    const effacable = !entrees[0].securite;
    let depart = null, long, consomme = false;
    const lacher = () => { clearTimeout(long); depart = null; rangee.removeAttribute('data-glisse'); };
    face.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      consomme = false;
      depart = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0 };
      long = setTimeout(() => { consomme = true; lacher(); ouvrirMenu(entrees, cle, e.clientX, e.clientY); }, APPUI_LONG);
    });
    face.addEventListener('pointermove', (e) => {
      if (e.pointerId !== depart?.id) return;
      const dx = e.clientX - depart.x, dy = e.clientY - depart.y;
      if (Math.hypot(dx, dy) > 8) clearTimeout(long);
      if (!consomme && (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy))) return;
      consomme = true;
      face.setPointerCapture(e.pointerId);
      rangee.setAttribute('data-glisse', '');
      depart.dx = Math.min(0, dx + (rangee.hasAttribute('data-ouverte') ? -96 : 0));
      // Une alerte de sécurité résiste : elle ne s’efface pas.
      face.style.transform = `translateX(${effacable ? depart.dx : depart.dx / 6}px)`;
    });
    face.addEventListener('pointerup', (e) => {
      if (e.pointerId !== depart?.id) return;
      const { dx } = depart;
      const glisse = rangee.hasAttribute('data-glisse');
      lacher();
      if (!glisse) return;
      if (effacable && dx < -face.offsetWidth * .6) { effacer(entrees); return; }
      const ouvert = effacable && dx < -48;
      rangee.toggleAttribute('data-ouverte', ouvert);
      face.style.transform = ouvert ? 'translateX(-96px)' : '';
    });
    face.addEventListener('pointercancel', () => { lacher(); face.style.transform = ''; });
    face.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      clearTimeout(long);
      const rect = face.getBoundingClientRect();
      ouvrirMenu(entrees, cle, e.clientX || rect.left + 24, e.clientY || rect.top + 24);
    });
    face.addEventListener('keydown', (e) => {
      if (effacable && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); effacer(entrees); }
    });
    return () => { const geste = consomme; consomme = false; return geste; };
  }

  function carte(entrees, pile, repliee) {
    const [e] = entrees, nombre = entrees.length;
    const cle = repliee ? 'pile-' + pile.cle : 'n-' + e.id;
    const nonLue = entrees.some(estNonLue);
    const sort = e.masquee ? 'Masquée par vos réglages' : repliee ? null : sortDiscord(e.discord);
    const etiquette = [nonLue ? 'Non lue' : null, e.nomSource, e.titre, e.texte, GRAVITES[e.gravite], heureCourte(e.date),
      nombre > 1 ? pluriel(nombre, 'notification') : null, sort].filter(Boolean).join(', ');
    const bouton = el('button', { type: 'button', classe: 'notif-carte verre-reflet', 'data-focus': cle, 'aria-label': etiquette,
      ...(repliee && { 'aria-expanded': 'false' }) },
    icone(e),
    el('span', { classe: 'notif-carte-corps' },
      el('span', { classe: 'notif-carte-entete' }, nonLue ? el('i', { classe: 'notif-point', 'aria-hidden': 'true' }) : null,
        el('span', { classe: 'notif-source', texte: e.nomSource }),
        e.securite ? el('span', { classe: 'notif-verrou', title: 'Alerte de sécurité : conservée 7 jours, effacement manuel impossible' }, picto('cadenas'), '7 jours') : null,
        el('time', { datetime: new Date(e.date).toISOString(), texte: heureCourte(e.date) })),
      el('strong', { classe: 'notif-titre', texte: e.titre }),
      el('span', { classe: 'notif-texte', texte: e.texte }),
      el('span', { classe: 'notif-carte-pied' },
        estImportante(e) ? el('span', { classe: 'notif-gravite', 'data-gravite': e.gravite, texte: GRAVITES[e.gravite] }) : null,
        sort ? el('span', { texte: sort }) : null,
        nombre > 1 ? el('span', { classe: 'notif-autres', texte: pluriel(nombre - 1, 'autre') }) : null)));
    const plus = el('button', { type: 'button', classe: 'notif-plus', 'data-focus': 'plus-' + cle, 'aria-label': 'Actions : ' + e.titre, 'aria-haspopup': 'menu' }, picto('plus'));
    plus.addEventListener('click', () => {
      const rect = plus.getBoundingClientRect?.() ?? {};
      ouvrirMenu(entrees, 'plus-' + cle, rect.left, rect.bottom);
    });
    const face = el('div', { classe: 'notif-face' }, bouton, plus);
    const rangee = el('div', { classe: 'notif-rangee', 'data-pile': repliee ? '' : null, 'data-securite': e.securite ? '' : null },
      e.securite ? null : el('button', { type: 'button', classe: 'notif-glisser-effacer', tabindex: '-1', texte: 'Effacer', onclick: () => effacer(entrees) }),
      face);
    const consomme = gestes(face, rangee, entrees, cle);
    bouton.addEventListener('click', (clic) => {
      // Un clic au clavier (detail 0) n’est jamais la fin d’un geste.
      if (consomme() && clic.detail !== 0) return;
      if (repliee) { etat.ouvertes.add(pile.cle); dessiner('n-' + e.id); return; }
      if (nonLue) { void lire([e.id]); return; }
      const rect = bouton.getBoundingClientRect?.() ?? {};
      ouvrirMenu(entrees, cle, rect.left + 24, rect.top + 24);
    });
    return rangee;
  }

  function dessinerPile(pile) {
    if (pile.entrees.length === 1) return carte(pile.entrees, pile, false);
    if (!etat.ouvertes.has(pile.cle)) return carte(pile.entrees, pile, true);
    return el('div', { classe: 'notif-depliee', role: 'group', 'aria-label': pile.nomSource },
      el('div', { classe: 'notif-depliee-tete' }, el('h3', { texte: pile.nomSource }),
        el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'reduire-' + pile.cle, texte: 'Réduire',
          onclick: () => { etat.ouvertes.delete(pile.cle); dessiner('pile-' + pile.cle); } }),
        pile.securite ? null : el('button', { type: 'button', classe: 'notif-bouton', texte: 'Effacer', 'aria-label': 'Effacer : ' + pile.nomSource,
          onclick: () => effacer(pile.entrees) })),
      pile.entrees.map((e) => carte([e], pile, false)));
  }

  // Résumé : les non lues importantes, sans rien interpréter.
  function resume(visibles) {
    const urgentes = visibles.filter((e) => estNonLue(e) && estImportante(e)).toSorted((a, b) => b.date - a.date);
    if (!urgentes.length) return null;
    const reste = urgentes.length - 3;
    return el('section', { classe: 'notif-resume verre-reflet reflet-fort', 'aria-label': 'Résumé' }, el('strong', { texte: `${urgentes.length} à regarder` }),
      el('p', { texte: urgentes.slice(0, 3).map((e) => `${e.nomSource} : ${e.titre}`).join(' · ') + (reste > 0 ? ` · et ${pluriel(reste, 'autre')}` : '') }));
  }
  function bandeauxPauses() {
    const noms = new Map(etat.entrees.map((e) => [e.source, e.nomSource]));
    return etat.pauses.filter((p) => p.jusqua > Date.now()).map((p) => el('div', { classe: 'notif-bandeau verre-reflet' },
      el('p', {}, el('strong', { texte: `${noms.get(p.source) ?? p.source} : envois Discord en pause jusqu’à ${heureCourte(p.jusqua)}.` }),
        ' La collecte et cet historique continuent.'),
      el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'reprendre-' + p.source, texte: 'Reprendre', onclick: () => void reprendre(p.source) })));
  }

  // `cible` : commande à focaliser après une action (Safari ne donne pas le focus aux boutons cliqués).
  // Sans cible (actualisation), le focus revient sur la commande équivalente seulement s’il a été perdu.
  function dessiner(cible) {
    if (!etat.charge) return;
    const precedent = document.activeElement?.dataset?.focus;
    liste.setAttribute('aria-busy', 'false');
    if (etat.erreur && !etat.entrees.length) {
      contenu.replaceChildren(el('div', { classe: 'notif-etat', role: 'alert' }, el('p', { texte: 'L’historique est indisponible pour le moment.' }),
        el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'reessayer', texte: 'Réessayer', onclick: () => void charger(true) })));
    } else {
      const visibles = filtrer(etat.entrees, etat);
      const jours = grouper(visibles, Date.now(), fuseauReglages());
      const vide = !etat.entrees.length ? 'Aucune notification ces 7 derniers jours.' : 'Aucune notification à afficher avec ce filtre.';
      contenu.replaceChildren(...[
        etat.filtre === 'toutes' && !etat.recherche ? resume(visibles) : null,
        ...bandeauxPauses(),
        ...jours.map((jour) => {
          const aEffacer = effacables(jour.piles.flatMap((p) => p.entrees));
          return el('section', { classe: 'notif-jour', 'aria-label': jour.titre },
            el('div', { classe: 'notif-jour-tete' }, el('h2', { texte: jour.titre }), aEffacer.length
              ? el('button', { type: 'button', classe: 'notif-bouton', texte: 'Tout effacer', 'aria-label': 'Tout effacer : ' + jour.titre,
                onclick: () => effacer(aEffacer) }) : null),
            jour.piles.map(dessinerPile));
        }),
        jours.length ? null : el('p', { classe: 'notif-etat', role: 'status', texte: vide }),
      ].filter(Boolean));
    }
    const focus = cible ?? (dialogue.contains(document.activeElement) ? null : precedent);
    if (focus) (commande(focus) ?? liste).focus({ preventScroll: true });
  }
  const commande = (cle) => dialogue.querySelector(`[data-focus="${CSS.escape(cle)}"]`);

  // --- Échanges avec le serveur (écritures en série, relecture ensuite) --------------------------------------------
  // Session expirée (401) : fermeture et signal au portail. Portail verrouillé (423) : fermeture silencieuse.
  // La fermeture arrête le minuteur et les écouteurs (événement « close »).
  // `termine` est posé tout de suite : l’événement « close » d’un dialogue arrive plus tard, après le départ du lot suivant.
  let termine = false;
  function terminer(statut) {
    const suite = suiteReponse(statut);
    if (!suite) return false;
    termine = true;
    if (dialogue.open) dialogue.close();
    if (suite === 'session-expiree') dispatchEvent(new Event('session-expiree'));
    return true;
  }
  async function charger(annonce = false) {
    if (!accessible()) { dialogue.close(); return; }
    const generation = ++revision;
    const rep = await api(ROUTE + 'historique');
    if (!dialogue.isConnected || generation !== revision) return;
    if (terminer(rep.statut)) return;
    etat.charge = true;
    etat.erreur = !rep.ok || !Array.isArray(rep.donnees?.entrees);
    if (!etat.erreur) {
      // Un effacement encore annulable ne réapparaît pas à l’actualisation.
      etat.entrees = rep.donnees.entrees.filter((e) => !enAttente?.ids.has(e.id));
      etat.pauses = Array.isArray(rep.donnees.pauses) ? rep.donnees.pauses : [];
      if (Number.isFinite(rep.donnees.retention)) etat.retention = rep.donnees.retention;
    }
    dessiner();
    if (annonce) annoncer(etat.erreur ? 'L’historique est indisponible.' : 'Historique actualisé.');
  }
  function ecrire(chemin, options, message) {
    ecriture = ecriture.then(async () => {
      // Après un 401 ou un 423, les écritures en attente ne partent plus. Une fermeture ordinaire (Échap, ×, « Ouvrir… »)
      // les laisse partir : l’interface les a déjà appliquées.
      if (termine || !accessible()) return;
      const rep = await api(ROUTE + chemin, options);
      if (terminer(rep.statut)) return;
      if (!rep.ok) annoncer('L’action n’a pas pu être enregistrée.');
      else if (message) annoncer(message);
      if (dialogue.isConnected) await charger();   // fenêtre fermée : l’écriture part, la relecture n’a plus lieu d’être
    });
    return ecriture;
  }
  // Les lots partent l’un après l’autre ; l’annonce suit le dernier.
  const ecrireParLots = (chemin, ids, message) => {
    const lots = enLots(ids);
    lots.forEach((lot, i) => void ecrire(chemin, { method: 'POST', corps: { ids: lot } }, i === lots.length - 1 ? message : null));
    return ecriture;
  };
  const lire = (ids, message = 'Notifications marquées comme lues.') => {
    const ensemble = new Set(ids);
    for (const e of etat.entrees) if (ensemble.has(e.id)) e.lu = true;
    dessiner();
    return ecrireParLots('historique/lire', ids, message);
  };
  function toutLire() {
    const ids = etat.entrees.filter(estNonLue).map((e) => e.id);
    if (!ids.length) { annoncer('Tout est déjà lu.'); return; }
    void lire(ids, 'Toutes les notifications sont lues.');
  }
  // --- Effacement annulable : l’écriture part après 5 s, à la fermeture ou quand la page passe à l’arrière-plan. ------
  function envoyerEffacement() {
    if (!enAttente) return;
    const { ids, minuteur } = enAttente;
    enAttente = null;
    clearTimeout(minuteur);
    annulation.hidden = true;
    annulation.replaceChildren();
    void ecrireParLots('historique/effacer', [...ids], null);
  }
  function annuler() {
    if (!enAttente) return;
    const { entrees, minuteur } = enAttente;
    enAttente = null;
    clearTimeout(minuteur);
    annulation.hidden = true;
    annulation.replaceChildren();
    etat.entrees = [...etat.entrees, ...entrees].toSorted((a, b) => b.date - a.date || b.id - a.id);
    dessiner('n-' + entrees[0].id);
    annoncer('Effacement annulé.');
  }
  function effacer(visees) {
    const entrees = effacables(visees);
    if (!entrees.length) return;
    envoyerEffacement();
    const ids = new Set(entrees.map((e) => e.id));
    etat.entrees = etat.entrees.filter((e) => !ids.has(e.id));
    // Le délai ne s’écoule pas pendant que le focus est sur « Annuler ».
    const echeance = () => {
      if (annulation.contains(document.activeElement)) enAttente.minuteur = setTimeout(echeance, ANNULATION);
      else envoyerEffacement();
    };
    enAttente = { ids, entrees, minuteur: setTimeout(echeance, ANNULATION) };
    const texte = pluriel(ids.size, 'notification') + ' effacée' + (ids.size > 1 ? 's' : '');
    annulation.replaceChildren(el('span', { texte }), el('button', { type: 'button', classe: 'notif-bouton', texte: 'Annuler', onclick: annuler }));
    annulation.hidden = false;
    dessiner();
    liste.focus({ preventScroll: true });
    annoncer(texte + '. Annulation possible pendant 5 secondes.');
  }
  const mettreEnPause = (sourceId, duree) =>
    ecrire('pauses', { method: 'PUT', corps: { source: sourceId, duree } }, 'Envois Discord en pause.').then(() => dessiner('reprendre-' + sourceId));
  const reprendre = (sourceId) =>
    ecrire('pauses/' + encodeURIComponent(sourceId), { method: 'DELETE' }, 'Envois Discord repris.').then(() => dessiner());

  // --- Cycle de vie -------------------------------------------------------------------------------------------------
  dialogue.addEventListener('keydown', (e) => {
    if (enAttente && (e.metaKey || e.ctrlKey) && e.key === 'z' && e.target !== recherche) { e.preventDefault(); annuler(); }
  });
  const surVisibilite = () => {
    if (document.hidden) envoyerEffacement();
    else if (dialogue.open) void charger();
  };
  document.addEventListener('visibilitychange', surVisibilite);
  minuterie = setInterval(() => { if (!document.hidden && dialogue.open) void charger(); }, ACTUALISATION);
  equiperFenetre(dialogue, barre, { id: 'notifications', titre: 'Notifications', systeme: 'notifications', privee: true,
    autorise: accessible, source: source ?? document.activeElement });
  dialogue.addEventListener('close', () => {
    envoyerEffacement();
    fermerMenu(false);
    clearInterval(minuterie);
    document.removeEventListener('visibilitychange', surVisibilite);
    revision++;
    dialogue.remove();
  }, { once: true });
  dialogue.showModal();
  void charger();
  return dialogue;
}
