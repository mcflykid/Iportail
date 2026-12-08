// App Notifications : historique de 7 jours façon Centre de notifications d’iPadOS (maquette validée le 1er décembre 2026).
// Barre latérale de filtres, historique par jour en piles (seule zone qui défile), détail du groupe choisi avec la pause
// des envois Discord. Jusqu’à 1000 px, la liste puis le détail avec un retour nommé ; à 760 px, une seule colonne.
import { equiperFenetre, fermerFenetreReduite, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp } from '/app/barre-app.js';
import { el, svg } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';
import { fuseauReglages } from '/app/region.js';
import { cheminIconeSysteme, ICONES_APPS, ICONES_SYSTEME, imageIconeApp } from '/app/icones-apps.js';
import { ALIAS_APPS, appLiee, destination } from '/app/notifications-apps.js';
import { compter, enLots, estNonLue, filtrer, grouper, suiteReponse } from './notifications-modele.js';

const FEUILLE = '/app/modules/notifications/notifications.css';
const ROUTE = 'prive/notifications/';
const ACTUALISATION = 60_000;
const GRAVITES = { info: 'Info', avertissement: 'Avertissement', critique: 'Critique' };
const DUREES = [['30min', '30 min'], ['1h', '1 h'], ['4h', '4 h'], ['8h', 'Jusqu’à 8 h']];
const AFFICHAGES = [['toutes', 'Toutes', 'toutes'], ['non-lues', 'Non lues', 'pastille'], ['securite', 'Sécurité', 'bouclier'], ['pause', 'En pause', 'pause']];
const NIVEAUX = [['toutes', 'Toutes'], ['importantes', 'Importantes'], ['critiques', 'Critiques']];
// Un seul trait, 2 px, bouts arrondis : la même famille que les pictogrammes de la barre d’app.
const TRACES = {
  lu: ['M2 12.5l4.5 4.5L15 8.5', 'M9.5 17l1.2 1.2L22 7'],
  toutes: ['M4 4h16v6H4z', 'M4 14h16v6H4z'],
  pastille: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'],
  bouclier: ['M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z', 'M9 12l2 2 4-4'],
  pause: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M10 9v6M14 9v6'],
  cadenas: ['M5 10.5h14v10H5z', 'M8 10.5V8a4 4 0 0 1 8 0v2.5'],
  discord: ['M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V17A2.5 2.5 0 0 1 4 14.5z'],
  chevron: ['M9 5l7 7-7 7'],
  retour: ['M15 5l-7 7 7 7'],
  loupe: ['M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z', 'M16 16l4.5 4.5'],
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
const gravite = (g, avecTexte = true) => el('span', { classe: 'notif-gravite', 'data-gravite': g }, el('i', { 'aria-hidden': 'true' }),
  avecTexte ? GRAVITES[g] : el('span', { classe: 'notif-masque', texte: GRAVITES[g] }));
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

  const etat = { entrees: [], pauses: [], retention: 7 * 86_400_000, affichage: 'toutes', gravite: 'toutes', source: null,
    recherche: '', choisie: undefined, detailCompact: false, charge: false, erreur: false };
  const dialogue = el('dialog', { classe: 'notifications-fenetre', 'aria-label': 'Notifications', closedby: 'any' });
  const titre = el('h1', { texte: 'Notifications' });
  const boutonLu = actionBarre('Tout marquer comme lu', picto('lu', 'barre-app-icone'), () => void toutLire());
  const fermer = el('button', { type: 'button', classe: 'notif-fermer', 'aria-label': 'Fermer Notifications', onclick: () => dialogue.close() }, '×');
  const barre = equiperBarreApp(el('header', { classe: 'notif-entete' }), { titre, debut: [fermer], fin: [boutonLu] });
  const laterale = el('nav', { classe: 'notif-laterale', 'aria-label': 'Filtres des notifications' });
  const liste = el('main', { classe: 'notif-liste', tabindex: '-1', 'aria-busy': 'true', 'aria-label': 'Historique des notifications' },
    el('p', { classe: 'notif-etat', role: 'status', texte: 'Lecture de l’historique…' }));
  const detail = el('aside', { classe: 'notif-detail', 'aria-label': 'Détail' });
  const statut = el('p', { classe: 'notif-statut', role: 'status', 'aria-live': 'polite' });
  const corps = el('div', { classe: 'notif-corps' }, laterale, liste, detail);
  dialogue.append(barre, corps, statut);
  document.body.append(dialogue);

  const compact = matchMedia('(max-width: 1000px)');   // le détail remplace la liste
  const mouvementReduit = matchMedia('(prefers-reduced-motion: reduce)');
  const recherche = el('input', { type: 'search', classe: 'notif-recherche', placeholder: 'Rechercher', 'aria-label': 'Rechercher dans les notifications',
    autocomplete: 'off', enterkeyhint: 'search' });
  // Saisie : la barre latérale (qui contient le champ) n’est pas redessinée, le curseur reste en place.
  recherche.addEventListener('input', () => { etat.recherche = recherche.value; dessinerListe(); dessinerDetail(); });
  let minuterie, revision = 0, ecriture = Promise.resolve(), animationDetail;

  const annoncer = (texte) => { statut.textContent = ''; requestAnimationFrame(() => { statut.textContent = texte; }); };
  const visibles = () => filtrer(etat.entrees, etat, Date.now());
  const pileChoisie = () => grouper(visibles(), Date.now(), fuseauReglages()).flatMap((j) => j.piles).find((p) => p.cle === etat.choisie) ?? null;
  const pauseDe = (sourceId) => etat.pauses.find((p) => p.source === sourceId && p.jusqua > Date.now()) ?? null;

  // --- Barre latérale : affichage, gravité, sources ---------------------------------------------------------------
  function ligneFiltre({ libelle, icone: dessin, valeur, nonLues = 0, choisie, onclick, cle }) {
    return el('button', { type: 'button', classe: 'notif-ligne', 'aria-pressed': String(choisie), 'data-focus': cle, onclick },
      dessin, el('span', { classe: 'notif-ligne-libelle', texte: libelle }),
      nonLues ? el('span', { classe: 'notif-badge', 'aria-label': pluriel(nonLues, 'non lue'), texte: String(nonLues) })
        : el('span', { classe: 'notif-ligne-valeur', texte: String(valeur) }));
  }
  function dessinerLaterale() {
    const c = compter(etat.entrees, etat.pauses, Date.now());
    const valeurs = { toutes: c.toutes, 'non-lues': c.nonLues, securite: c.securite, pause: c.pause };
    const affichage = AFFICHAGES.map(([id, libelle, nom]) => ligneFiltre({ libelle, cle: 'affichage-' + id, valeur: valeurs[id],
      nonLues: id === 'non-lues' ? c.nonLues : 0, choisie: etat.affichage === id,
      icone: el('span', { classe: 'notif-mini notif-tuile', 'data-teinte': { toutes: 'gris', 'non-lues': 'bleu', securite: 'rouge', pause: 'orange' }[id] }, picto(nom)),
      onclick: () => { etat.affichage = id; dessiner('affichage-' + id); } }));
    const niveaux = el('div', { classe: 'notif-segmente', role: 'group', 'aria-label': 'Gravité' }, NIVEAUX.map(([id, libelle]) =>
      el('button', { type: 'button', 'aria-pressed': String(etat.gravite === id), 'data-focus': 'gravite-' + id, texte: libelle,
        onclick: () => { etat.gravite = id; dessiner('gravite-' + id); } })));
    const sources = c.sources.map((s) => ligneFiltre({ libelle: s.nom, cle: 'source-' + s.id, valeur: s.total, nonLues: s.nonLues,
      choisie: etat.source === s.id, icone: icone(etat.entrees.find((e) => e.source === s.id) ?? { source: s.id, type: '' }, 'notif-mini'),
      onclick: () => { etat.source = etat.source === s.id ? null : s.id; dessiner('source-' + s.id); } }));
    const plusAncienne = etat.entrees.reduce((min, e) => Math.min(min, e.date), Infinity);
    laterale.replaceChildren(
      el('label', { classe: 'notif-champ' }, picto('loupe'), recherche),
      el('h2', { texte: 'Affichage' }), el('div', { classe: 'notif-groupe' }, affichage),
      el('h2', { texte: 'Gravité' }), niveaux,
      ...(sources.length ? [el('h2', { texte: 'Sources' }), el('div', { classe: 'notif-groupe' }, sources)] : []),
      el('p', { classe: 'notif-conservation', texte: Number.isFinite(plusAncienne)
        ? `Historique de 7 jours. La plus ancienne notification date du ${dateLongue(plusAncienne)} et sera supprimée le ${dateLongue(plusAncienne + etat.retention)}.`
        : 'Historique de 7 jours : chaque notification est supprimée automatiquement 7 jours après son arrivée.' }));
  }

  // --- Liste : jours et piles -------------------------------------------------------------------------------------
  function carte(pile) {
    const [derniere] = pile.entrees, nombre = pile.entrees.length;
    const sort = sortDiscord(derniere.discord);
    const choisie = etat.choisie === pile.cle;
    const etiquette = [pile.nonLues ? 'Non lue' : null, pile.nomSource, derniere.titre, derniere.texte, GRAVITES[derniere.gravite],
      heureCourte(derniere.date), nombre > 1 ? pluriel(nombre, 'notification') : null, derniere.masquee ? 'Masquée par vos réglages' : null]
      .filter(Boolean).join(', ');
    return el('button', { type: 'button', classe: 'notif-carte', 'data-pile': nombre > 1 ? '' : null, 'data-securite': pile.securite ? '' : null,
      'data-non-lue': pile.nonLues ? '' : null, 'data-masquee': derniere.masquee ? '' : null, 'aria-expanded': String(choisie),
      'aria-label': etiquette, 'data-focus': 'pile-' + pile.cle, onclick: () => choisir(pile) },
    icone(derniere),
    el('span', { classe: 'notif-carte-corps' },
      el('span', { classe: 'notif-carte-entete' }, pile.nonLues ? el('i', { classe: 'notif-point', 'aria-hidden': 'true' }) : null,
        el('span', { classe: 'notif-source', texte: pile.nomSource }),
        pile.securite ? el('span', { classe: 'notif-verrou', title: 'Alerte de sécurité : conservée 7 jours, effacement manuel impossible' }, picto('cadenas'), '7 jours') : null,
        el('time', { datetime: new Date(derniere.date).toISOString(), texte: heureCourte(derniere.date) })),
      el('strong', { classe: 'notif-titre', texte: derniere.titre }),
      el('span', { classe: 'notif-texte', texte: derniere.texte }),
      el('span', { classe: 'notif-carte-pied' }, gravite(derniere.gravite),
        derniere.masquee ? el('span', { classe: 'notif-masquee', texte: 'Masquée par vos réglages' })
          : sort ? el('span', { classe: 'notif-discord', 'data-sort': derniere.discord }, picto(derniere.discord === 'pause' ? 'pause' : 'discord'), sort) : null,
        nombre > 1 ? el('span', { classe: 'notif-autres', texte: pluriel(nombre - 1, 'autre') }) : null)));
  }
  function bandeauPauses() {
    const actives = etat.pauses.filter((p) => p.jusqua > Date.now());
    if (!actives.length) return null;
    const noms = new Map(compter(etat.entrees).sources.map((s) => [s.id, s.nom]));
    return el('div', { classe: 'notif-bandeau', role: 'status' }, picto('pause'),
      el('p', {}, el('strong', { texte: actives.map((p) => `${noms.get(p.source) ?? p.source} jusqu’à ${heureCourte(p.jusqua)}`).join(', ') }),
        ' : envois Discord en pause. La collecte et cet historique continuent.'),
      actives.length === 1 ? el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'reprendre-bandeau',
        texte: 'Reprendre', onclick: () => void reprendre(actives[0].source) }) : null);
  }
  function dessinerListe() {
    if (!etat.charge) return;
    liste.setAttribute('aria-busy', 'false');
    if (etat.erreur && !etat.entrees.length) {
      liste.replaceChildren(el('div', { classe: 'notif-etat', role: 'alert' }, el('p', { texte: 'L’historique est indisponible pour le moment.' }),
        el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'reessayer', texte: 'Réessayer', onclick: () => void charger(true) })));
      return;
    }
    const jours = grouper(visibles(), Date.now(), fuseauReglages());
    const vide = !etat.entrees.length ? 'Aucune notification ces 7 derniers jours.' : 'Aucune notification ne correspond à ces filtres.';
    liste.replaceChildren(bandeauPauses() ?? '', ...(jours.length ? jours.map((jour) => el('section', { classe: 'notif-jour', 'aria-label': jour.titre },
      el('h2', {}, el('span', { texte: jour.titre }), el('small', { texte: pluriel(jour.nombre, 'notification') })),
      ...jour.piles.map(carte))) : [el('p', { classe: 'notif-etat', role: 'status', texte: vide })]),
    jours.length ? el('p', { classe: 'notif-fin', texte: 'Fin de l’historique. Chaque notification est supprimée automatiquement 7 jours après son arrivée.' }) : '');
  }

  // --- Détail du groupe choisi ------------------------------------------------------------------------------------
  function dessinerDetail(pile = pileChoisie()) {
    if (!pile) {
      detail.replaceChildren(el('p', { classe: 'notif-etat', texte: etat.charge ? 'Choisissez une notification pour voir son détail.' : '' }));
      return;
    }
    const [derniere] = pile.entrees;
    const cible = destination(derniere);
    const nomApp = cible?.getAttribute('aria-label') || pile.nomSource;
    const lien = pile.securite ? 'Ouvrir le Journal' : 'Ouvrir ' + nomApp;
    const nonLues = pile.entrees.filter(estNonLue);
    const retour = el('button', { type: 'button', classe: 'notif-retour', 'data-focus': 'retour',
      onclick: () => replier(pile) }, picto('retour'), 'Notifications');
    const chrono = el('ol', { classe: 'notif-chrono' }, pile.entrees.map((e) => el('li', { 'data-non-lue': estNonLue(e) ? '' : null },
      el('time', { datetime: new Date(e.date).toISOString(), texte: heureCourte(e.date) }), gravite(e.gravite, false),
      el('span', {}, el('b', { texte: e.titre }), el('small', { texte: [GRAVITES[e.gravite], e.masquee ? 'Masquée par vos réglages' : sortDiscord(e.discord)].filter(Boolean).join('. ') })),
      estNonLue(e) ? el('i', { classe: 'notif-point', 'aria-label': 'Non lue' }) : null)));
    const actions = el('div', { classe: 'notif-actions' },
      el('button', { type: 'button', classe: 'notif-bouton notif-plein', 'data-focus': 'ouvrir', onclick: () => {
        // Sécurité : la rubrique Journal de Réglages, où se trouve le détail (adresse, appareil, méthode).
        if (pile.securite) {
          dialogue.close();
          dispatchEvent(new CustomEvent('ouvrir-rubrique-reglages', { detail: { section: 'journal' } }));
          return;
        }
        if (!cible?.isConnected) return;
        dialogue.close();
        cible.click();
      } }, lien),
      nonLues.length ? el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'lire', texte: 'Marquer comme lues',
        onclick: () => void lire(nonLues.map((e) => e.id), 'lire') }) : null,
      pile.securite ? null : el('button', { type: 'button', classe: 'notif-bouton notif-danger', 'data-focus': 'effacer', texte: 'Effacer',
        onclick: () => void effacer(pile) }));
    const pause = pauseDe(pile.source);
    const sectionPause = pile.securite ? el('p', { classe: 'notif-note', texte: 'Les alertes de sécurité ne se mettent jamais en pause et restent 7 jours, sans effacement manuel.' })
      : derniere.discordDisponible === false ? null
      : el('section', { classe: 'notif-section', 'aria-labelledby': 'notif-titre-pause' },
        el('h3', { id: 'notif-titre-pause', texte: 'Pause des envois Discord' }),
        el('div', { classe: 'notif-carton' },
          el('p', { texte: pause ? `Les alertes de ${pile.nomSource} ne partent plus sur Discord jusqu’à ${heureCourte(pause.jusqua)}. La collecte et cet historique continuent.`
            : `Pendant une maintenance, les alertes de ${pile.nomSource} ne partent plus sur Discord. La collecte et cet historique continuent.` }),
          pause ? el('button', { type: 'button', classe: 'notif-bouton', 'data-focus': 'reprendre', texte: 'Reprendre les envois', onclick: () => void reprendre(pile.source) })
            : el('div', { classe: 'notif-segmente', role: 'group', 'aria-label': 'Durée de la pause' }, DUREES.map(([duree, libelle]) =>
              el('button', { type: 'button', 'aria-pressed': 'false', 'data-focus': 'pause-' + duree, texte: libelle, onclick: () => void mettreEnPause(pile.source, duree) }))),
          el('small', { texte: '24 heures au plus.' })));
    detail.replaceChildren(retour,
      el('div', { classe: 'notif-tete' }, icone(derniere, 'notif-icone notif-grande'),
        el('div', {}, el('h2', { texte: pile.nomSource }), el('p', { texte: [pluriel(pile.entrees.length, 'notification'), nonLues.length ? pluriel(nonLues.length, 'non lue') : null].filter(Boolean).join(', ') }))),
      chrono, actions, ...(sectionPause ? [sectionPause] : []),
      el('p', { classe: 'notif-note', texte: `Supprimées automatiquement à partir du ${dateLongue(pile.entrees.at(-1).date + etat.retention)}.` }));
  }

  // --- Rendu d’ensemble et focus ----------------------------------------------------------------------------------
  // `cible` : commande à focaliser après une action de l’utilisateur (Safari ne donne pas le focus aux boutons cliqués).
  // Sans cible (actualisation), le focus revient sur la commande équivalente seulement s’il a été perdu.
  function dessiner(cible) {
    const precedent = document.activeElement?.dataset?.focus;
    const pile = pileChoisie();
    dialogue.toggleAttribute('data-detail', compact.matches && etat.detailCompact && Boolean(pile));
    dessinerLaterale(); dessinerListe(); dessinerDetail(pile);
    const focus = cible ?? (dialogue.contains(document.activeElement) ? null : precedent);
    if (focus) (commande(focus) ?? liste).focus({ preventScroll: true });
  }
  const commande = (cle) => dialogue.querySelector(`[data-focus="${CSS.escape(cle)}"]`);
  function animerDetail(fermeture = false) {
    animationDetail?.cancel();
    animationDetail = null;
    if (mouvementReduit.matches || document.body.classList.contains('reduire-animations') || !detail.animate) return null;
    const replie = { opacity: 0, transform: 'translateY(-8px)' };
    const ouvert = { opacity: 1, transform: 'translateY(0)' };
    animationDetail = detail.animate(fermeture ? [ouvert, replie] : [replie, ouvert], {
      duration: fermeture ? 120 : 200, easing: fermeture ? 'ease-in' : 'ease-out', fill: fermeture ? 'forwards' : 'none',
    });
    return animationDetail;
  }
  function replier(pile) {
    const cle = 'pile-' + pile.cle;
    const terminer = () => {
      etat.choisie = null;
      etat.detailCompact = false;
      dessiner(cle);
      commande(cle)?.setAttribute('data-mouvement-pile', 'replier');
    };
    const animation = animerDetail(true);
    if (!animation) { terminer(); return; }
    void animation.finished.then(() => {
      if (animationDetail !== animation) return;
      animationDetail = null;
      animation.cancel();
      if (dialogue.open && etat.choisie === pile.cle) terminer();
    }, () => {});
  }
  function choisir(pile) {
    if (etat.choisie === pile.cle) { replier(pile); return; }
    etat.choisie = pile.cle;
    etat.detailCompact = true;
    const cle = 'pile-' + pile.cle;
    const nonLues = pile.entrees.filter(estNonLue).map((e) => e.id);
    dessiner(compact.matches ? 'retour' : cle);
    if (nonLues.length) void lire(nonLues, null);
    if (!pileChoisie()) return;
    animerDetail();
    commande(cle)?.setAttribute('data-mouvement-pile', 'deplier');
  }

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
      etat.entrees = rep.donnees.entrees;
      etat.pauses = Array.isArray(rep.donnees.pauses) ? rep.donnees.pauses : [];
      if (Number.isFinite(rep.donnees.retention)) etat.retention = rep.donnees.retention;
      // Première ouverture sur iPad et bureau : la pile la plus récente est affichée dans le détail.
      if (etat.choisie === undefined) etat.choisie = compact.matches ? null
        : grouper(visibles(), Date.now(), fuseauReglages())[0]?.piles[0]?.cle ?? null;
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
  function effacer(pile) {
    const ids = pile.entrees.map((e) => e.id);
    etat.choisie = null; etat.detailCompact = false;
    etat.entrees = etat.entrees.filter((e) => !ids.includes(e.id));
    dessiner('affichage-' + etat.affichage);
    return ecrireParLots('historique/effacer', ids, pluriel(ids.length, 'notification') + ' effacée' + (ids.length > 1 ? 's.' : '.'));
  }
  const mettreEnPause = (sourceId, duree) =>
    ecrire('pauses', { method: 'PUT', corps: { source: sourceId, duree } }, 'Envois Discord en pause.').then(() => dessiner('reprendre'));
  const reprendre = (sourceId) =>
    ecrire('pauses/' + encodeURIComponent(sourceId), { method: 'DELETE' }, 'Envois Discord repris.').then(() => dessiner('pause-30min'));

  // --- Cycle de vie -------------------------------------------------------------------------------------------------
  const surCompact = () => dessiner();
  compact.addEventListener('change', surCompact);
  const surVisibilite = () => { if (!document.hidden && dialogue.open) void charger(); };
  document.addEventListener('visibilitychange', surVisibilite);
  minuterie = setInterval(() => { if (!document.hidden && dialogue.open) void charger(); }, ACTUALISATION);
  equiperFenetre(dialogue, barre, { id: 'notifications', titre: 'Notifications', systeme: 'notifications', privee: true,
    autorise: accessible, source: source ?? document.activeElement });
  dialogue.addEventListener('close', () => {
    animationDetail?.cancel();
    clearInterval(minuterie);
    compact.removeEventListener('change', surCompact);
    document.removeEventListener('visibilitychange', surVisibilite);
    revision++;
    dialogue.remove();
  }, { once: true });
  dialogue.showModal();
  dessinerLaterale();
  void charger();
  return dialogue;
}
