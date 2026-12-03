import { surveillerSource } from './rafraichissement.js';
import { el, svg } from './dom.js';
import { boutonTelecommande } from './telecommande.js';

const dateConnexion = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
const dateCourte = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Paris' });
const nombre = new Intl.NumberFormat('fr-FR');
const dureeValide = (minutes) => Number.isSafeInteger(minutes) && minutes >= 0 && minutes <= 7 * 1440;
function duree(minutes) {
  if (minutes < 60) return minutes + ' min';
  return Math.floor(minutes / 60) + ' h ' + String(minutes % 60).padStart(2, '0');
}

const DEMO = {
  playstation: [['Statut', 'Hors ligne'], ['Niveau', 42], ['Progression', 68], ['Platine', 1], ['Or', 12], ['Argent', 26], ['Bronze', 48], ['Total', 87]],
  xbox: [['Statut', 'Hors ligne'], ['Gamerscore', 1200], ['Amis', 3], ['Abonnés', 1], ['Abonnem.', 0]],
  appletv: [['État', 'Lecture'], ['Lecture', 'Vidéo de démonstration'], ['App', 'Films']],
};

function logoConsole(appareil) {
  if (appareil === 'playstation') return svg('svg', { class: 'console-logo', viewBox: '0 0 52 24', 'aria-hidden': 'true' },
    svg('g', { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      svg('path', { d: 'M8 7l5 9H3z M29 8h8v8h-8z M43 8l7 8m0-8-7 8' }),
      svg('circle', { cx: 21, cy: 12, r: 4 })));
  return svg('svg', { class: 'console-logo', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('circle', { cx: 12, cy: 12, r: 10, fill: 'currentColor' }),
    svg('path', { d: 'M5 6c4-1 8 2 14 12M19 6c-4-1-8 2-14 12', fill: 'none', stroke: 'var(--console-fond)', 'stroke-width': 2.3 }));
}

function imagePrivee(id, attributs) {
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return null;
  return el('img', { ...attributs, alt: '', src: '/admin/api/prive/avatar/' + id, decoding: 'async',
    onerror: (e) => e.currentTarget.remove() });
}

function ligne(libelle, valeur) {
  return el('div', { classe: 'appareil-ligne' }, el('span', { texte: libelle, title: libelle }),
    el('b', { texte: valeur, title: valeur }));
}

function coupe() {
  return svg('svg', { class: 'console-trophee', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: 'M7 4h10v6a5 5 0 0 1-10 0V4Zm0 2H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 3v5m-4 0h8',
      fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

function listeConsole(titre, elements) {
  if (!Array.isArray(elements) || !elements.length) return null;
  return el('section', { classe: 'appareil-jeux console-liste' }, el('h4', { texte: titre }),
    el('ul', {}, elements.slice(0, 3).map((item) => {
      const date = item.date && Number.isFinite(Date.parse(item.date)) ? new Date(item.date) : null;
      const details = [
        Number.isSafeInteger(item.minutes) && item.minutes >= 0 ? duree(item.minutes) : null,
        Number.isFinite(item.progression) ? nombre.format(item.progression) + ' %' : null,
        Number.isFinite(item.score) ? nombre.format(item.score) + ' G' : null,
      ].filter(Boolean);
      const sousTitre = date ? [...details, dateCourte.format(date)] : details;
      const description = date ? [...details, dateConnexion.format(date)] : details;
      return el('li', { classe: 'appareil-ligne console-entree' }, imagePrivee(item.imageId, { classe: 'console-miniature' }),
        el('b', { texte: item.titre, title: item.titre }),
        sousTitre.length ? el('small', { texte: sousTitre.join(' · '), title: description.join(' · ') }) : null);
    })));
}

function contenuConsole(appareil, petit, grand, donnees, valeurs, texte, hauteur = 4) {
  const playstation = appareil === 'playstation';
  const statut = texte('Statut'), titre = texte('En cours');
  const score = valeurs.get(playstation ? 'Niveau' : 'Gamerscore'), progression = valeurs.get('Progression');
  const profil = donnees.pseudo || (!petit && donnees.imageId) || statut
    ? el('div', { classe: 'appareil-profil console-profil' },
      petit ? null : imagePrivee(donnees.imageId, { classe: 'appareil-avatar' }),
      el('div', { classe: 'console-identite' },
        donnees.pseudo ? el('b', { texte: donnees.pseudo, title: donnees.pseudo }) : null,
        statut ? el('small', { texte: statut }) : null)) : null;
  const activite = !petit && titre ? el('div', { classe: 'appareil-activite console-activite' },
    imagePrivee(donnees.pochetteId, { classe: 'appareil-pochette' }),
    el('strong', { classe: 'appareil-titre', texte: titre, title: titre })) : null;
  const scorePrincipal = Number.isFinite(score) ? el('div', { classe: 'console-score' },
    el('span', { texte: playstation ? 'Niveau' : 'Gamerscore' }),
    el('b', { texte: nombre.format(score) })) : null;
  const jauge = !petit && playstation && Number.isFinite(progression)
    ? el('div', { classe: 'console-progression' },
      el('progress', { value: progression, max: 100, 'aria-label': 'Progression vers le prochain niveau' }),
      el('span', { texte: nombre.format(progression) + ' %' })) : null;
  const mesures = (playstation
    ? [['Platine', 'Platine'], ['Or', 'Or'], ['Argent', 'Argent'], ['Bronze', 'Bronze']]
    : [['Amis', 'Amis'], ['Abonnés', 'Abonnés'], ['Abonnem.', 'Abonnements']])
    .flatMap(([cle, libelle]) => {
      const valeur = valeurs.get(cle);
      if (!Number.isFinite(valeur)) return [];
      return [el('div', { classe: 'console-compteur', 'data-metal': playstation ? cle : null },
        playstation ? coupe() : null, el('b', { texte: nombre.format(valeur) }), el('span', { texte: libelle }))];
    });
  const total = valeurs.get('Total');
  const aujourdHui = dureeValide(donnees.minutesAujourdhui) ? 'Aujourd’hui · ' + duree(donnees.minutesAujourdhui) : null;
  const abonnement = (nom) => {
    const statutAbonnement = texte(nom);
    return statutAbonnement === 'Actif' ? nom : statutAbonnement === 'Inactif' ? nom + ' inactif' : null;
  };
  const offre = [abonnement('PS Plus'), texte('Offre Xbox'), abonnement('Game Pass')].filter(Boolean).join(' · ');
  const dates = [['Dern. conn', 'Dernière connexion', 'Dern. connexion'], ['Présence relevée', 'Présence relevée', 'Présence'],
    ['Profil relevé', 'Données relevées', 'Profil']]
    .flatMap(([cle, libelle, court]) => {
      const date = texte(cle);
      if (!date || !Number.isFinite(Date.parse(date))) return [];
      const valeur = dateConnexion.format(new Date(date));
      return [el('time', { datetime: date, title: libelle + ' · ' + valeur,
        'aria-label': libelle + ' · ' + valeur, texte: petit ? valeur : (grand ? libelle : court) + ' · ' + valeur })];
    });
  const jeux = grand ? listeConsole('Derniers jeux', valeurs.get('Jeux récents') ?? donnees.jeuxRecents) : null;
  // Réalisations / trophées récents seulement en 4 × 6 : en 4 × 4 la liste débordait en bas (demande du propriétaire, 25 novembre 2026).
  const succes = grand && hauteur >= 6 ? listeConsole(playstation ? 'Trophées récents' : 'Réalisations récentes', valeurs.get('Réalisations récentes')) : null;
  return [
    profil || activite ? el('div', { classe: 'console-entete' }, profil, activite) : null,
    scorePrincipal || jauge ? el('div', { classe: 'console-score-ligne' }, scorePrincipal, jauge) : null,
    !petit && mesures.length ? el('div', { classe: 'appareil-distinctions console-compteurs' }, mesures) : null,
    !petit && (Number.isFinite(total) || offre || aujourdHui) ? el('div', { classe: 'console-infos' },
      Number.isFinite(total) ? el('span', { texte: nombre.format(total) + ' trophées' }) : null,
      offre ? el('span', { texte: offre, title: offre }) : null,
      aujourdHui ? el('span', { texte: aujourdHui, title: aujourdHui }) : null) : null,
    dates.length ? el('div', { classe: 'appareil-details console-dates' }, petit ? dates.slice(0, 1) : dates) : null,
    jeux || succes ? el('div', { classe: 'console-listes' }, jeux, succes) : null,
    grand ? histogramme(donnees.minutesParJour) : null,
  ].filter(Boolean);
}

function histogramme(semaine) {
  if (!Array.isArray(semaine) || semaine.length !== 7 || !semaine.every(dureeValide)) return null;
  const max = Math.max(1, ...semaine);
  const description = semaine.map((minutes, i) => (i === 6 ? 'Aujourd’hui' : 'J−' + (6 - i)) + ' · ' + duree(minutes));
  return el('section', { classe: 'appareil-historique' }, el('h4', { texte: 'Temps de jeu · 7 jours' }),
    svg('svg', { viewBox: '0 0 140 38', preserveAspectRatio: 'none', role: 'img', 'aria-label': description.join(', ') },
      ...semaine.map((minutes, i) => {
        const hauteur = minutes > 0 ? Math.max(1, 36 * minutes / max) : 0;
        return svg('rect', { x: i * 20 + 3, y: 37 - hauteur, width: 14, height: hauteur, rx: 2 },
          svg('title', { texte: description[i] }));
      })));
}

export function resumeAppleTv(donnees) {
  const valeurs = new Map((donnees?.valeurs ?? []).map(({ libelle, valeur }) => [libelle, valeur]));
  const titre = valeurs.get('En cours') || valeurs.get('Lecture');
  const app = valeurs.get('App');
  const etat = valeurs.get('État');
  return { titre, app, etat };
}

export function carteAppareilMultimedia(nom, appareil, format, logo, chemin) {
  const petit = format.w < 4, grand = format.h >= 4;
  const consoleJeu = appareil === 'playstation' || appareil === 'xbox';
  const pastille = el('i', { classe: 'appareil-etat', role: 'img' });
  const badge = el('small', { classe: 'appareil-demo', texte: 'Démo', hidden: true });
  const corps = el('div', { classe: 'appareil-corps' });
  const appleTv = appareil === 'appletv';
  let telecommande;
  const entete = el('header', {}, el('h3', {}, consoleJeu ? logoConsole(appareil) : logo, el('span', { texte: nom, title: nom })), badge, pastille);
  const noeud = el('article', { classe: 'carte appareil-multimedia' }, entete, corps);
  noeud.dataset.format = petit ? 'petit' : format.w === 6 ? 'panoramique' : format.h === 6 ? 'vertical' : grand ? 'grand' : 'moyen';
  if (consoleJeu) noeud.dataset.marque = appareil;
  function afficher(donnees) {
    const valeurs = new Map(donnees.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
    const texte = (...cles) => cles.map((cle) => valeurs.get(cle)).find((v) => typeof v === 'string' && v !== '—' && v);
    const statut = texte('Statut', 'État');
    const titre = texte('En cours', 'Lecture', 'App');
    if (appleTv && !format.apercu && donnees.telecommande === true && !telecommande) {
      telecommande = boutonTelecommande('appletv', { compact: true });
      if (telecommande) entete.insertBefore(telecommande, pastille);
    }
    pastille.dataset.etat = ['En ligne', 'En jeu', 'Console en ligne', 'Allumée', 'Lecture'].includes(statut) ? 'actif'
      : ['Hors ligne', 'Console hors ligne', 'Éteinte'].includes(statut) ? 'hors-ligne'
        : ['Absent', 'En pause', 'Veille', 'Veille ou injoignable'].includes(statut) ? 'veille' : 'inconnu';
    pastille.setAttribute('aria-label', statut || 'État indisponible');
    pastille.title = statut || 'État indisponible';
    badge.hidden = !donnees.demo;
    if (consoleJeu) {
      corps.replaceChildren(...contenuConsole(appareil, petit, grand, donnees, valeurs, texte, format.h));
      return;
    }
    if (petit) {
      const resume = statut === 'Hors ligne' ? statut : titre || statut;
      corps.replaceChildren(...(resume ? [el('strong', { classe: 'appareil-titre', texte: resume, title: resume })] : []));
      return;
    }
    const avatar = imagePrivee(donnees.imageId, { classe: 'appareil-avatar' }), pseudo = donnees.pseudo;
    const pochette = titre ? imagePrivee(donnees.pochetteId, { classe: 'appareil-pochette' }) : null;
    const profil = avatar || pseudo ? el('div', { classe: 'appareil-profil' }, avatar,
      pseudo ? el('span', { texte: pseudo, title: pseudo }) : null) : null;
    const activite = statut || titre ? el('div', { classe: 'appareil-activite' }, pochette, el('div', {},
      statut ? el('small', { texte: statut, title: statut }) : null,
      titre ? el('strong', { classe: 'appareil-titre', texte: titre, title: titre }) : null)) : null;
    const connexion = texte('Dern. conn');
    const app = appleTv ? texte('App') : null;
    const details = [
      app && app !== titre ? ligne('App', app) : null,
      dureeValide(donnees.minutesAujourdhui) ? ligne('Aujourd’hui', duree(donnees.minutesAujourdhui)) : null,
      connexion && Number.isFinite(Date.parse(connexion)) ? ligne('Dernière connexion', dateConnexion.format(new Date(connexion))) : null,
    ].filter(Boolean);
    const contenu = [
      profil || activite ? el('div', { classe: 'appareil-entete-contenu' }, profil, activite) : null,
      details.length ? el('div', { classe: 'appareil-details' }, details) : null,
      grand ? histogramme(donnees.minutesParJour) : null,
    ];
    corps.replaceChildren(...contenu.filter(Boolean));
  }
  if (format.apercu) {
    afficher({ demo: true, pseudo: appareil === 'appletv' ? null : 'Joueur de démo',
      ...(consoleJeu ? { jeuxRecents: [{ titre: 'Circuit nocturne', ...(appareil === 'playstation' ? { minutes: 66, progression: 42 } : { score: 300 }) }] } : {}),
      valeurs: DEMO[appareil].map(([libelle, valeur]) => ({ libelle, valeur })) });
  } else {
    const maj = async (lire) => {
      try { afficher(await lire()); }
      catch {
        // Convention commune « pas de données » : message centré occupant la carte (voir style.css).
        afficher({ valeurs: [] });
        corps.classList.add('appareil-corps-vide');
        corps.replaceChildren(el('p', { classe: 'equipement-message', texte: 'Indisponible' }));
        return;
      }
      corps.classList.remove('appareil-corps-vide');
    };
    surveillerSource(noeud, chemin, maj);
  }
  return noeud;
}
