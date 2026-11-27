import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { el, svg, jsonGet } from '/app/dom.js';
import { couleursBobine, normaliserBobine } from './atelier3d-modele.js';

const css = () => {
  if (!document.querySelector('link[href="/app/modules/atelier3d/atelier3d.css"]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/atelier3d/atelier3d.css' }));
  }
};
const LIBELLES = { 'ace-humidite': 'Humidité ACE', 'ace-temperature': 'Température ACE', buse: 'Buse' };
const UNITE = { 'ace-humidite': '%', 'ace-temperature': '°C', buse: '°C' };
const chemins = {
  printer: 'M4 7h16v13H4zM8 7V4h8v3M8 12h8m-8 4h5',
  nozzle: 'M7 4h10v5l-3 3v4l-2 4-2-4v-4L7 9zM5 4h14',
  ace: 'M3 6h18v12H3zM6 10h12m-12 4h2m2 0h2m2 0h2m2 0h2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l4 2',
};

function pictogramme(type) {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: chemins[type] }));
}

function lignes(donnees) {
  return Array.isArray(donnees) ? donnees.filter((ligne) => Array.isArray(ligne) && typeof ligne[0] === 'string') : [];
}

function valeur(donnees, libelle) {
  return lignes(donnees).find(([nom]) => nom === libelle)?.[1] ?? null;
}

function texteMesure(ligne) {
  if (!ligne || ligne[1] == null || ligne[1] === '—') return '—';
  return `${ligne[1]}${ligne[2] ? ' ' + ligne[2] : ''}`;
}

function formaterDate(valeur) {
  if (typeof valeur !== 'string' && typeof valeur !== 'number') return '—';
  const date = new Date(valeur);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date);
}

function metric(lignesKobra, libelle, type) {
  const ligne = lignes(lignesKobra).find(([nom]) => nom === libelle);
  return el('div', { classe: 'atelier3d-mesure' },
    el('span', { classe: 'atelier3d-picto' }, pictogramme(type)),
    el('div', {}, el('dt', { texte: libelle }), el('dd', { texte: texteMesure(ligne) })));
}

function filament(bobine, emplacementCharge) {
  const modele = normaliserBobine(bobine);
  if (!modele) return null;
  const engagee = bobine?.spool_loaded === true && Number.isInteger(bobine?.slot)
    && bobine.slot === emplacementCharge;
  const pastille = el('span', { classe: 'atelier3d-couleur', 'aria-hidden': 'true' }, modele.couleur
    ? svg('svg', { viewBox: '0 0 20 20' }, svg('circle', { cx: 10, cy: 10, r: 8, fill: modele.couleur })) : null);
  return el('li', { classe: 'atelier3d-bobine', 'data-engagee': String(engagee),
    'aria-label': [modele.slot ? 'Emplacement ' + modele.slot : '', modele.matiere, modele.nomCouleur,
      engagee ? 'Bobine engagée' : '', modele.restant === null ? '' : `${modele.restant} % restant`].filter(Boolean).join(' · ') },
    pastille,
    el('span', { texte: `${modele.slot ? 'Emplacement ' + modele.slot + ' · ' : ''}${modele.matiere}${modele.nomCouleur ? ' · ' + modele.nomCouleur : ''}` }),
    el('strong', { texte: modele.restant === null ? '—' : `${modele.restant} %` }));
}

function vueBoitiers(donnees) {
  const mesures = Array.isArray(donnees?.aces) ? donnees.aces : [];
  const boitiers = Array.isArray(donnees?.boitiers) ? donnees.boitiers : [];
  const total = Math.max(mesures.length, boitiers.length);
  if (!total) return el('p', { classe: 'atelier3d-vide', role: 'status', texte: 'Aucun boîtier ACE détecté.' });
  return el('div', { classe: 'atelier3d-boitiers' }, ...Array.from({ length: total }, (_, index) => {
    const boite = boitiers[index] ?? {};
    const ace = lignes(mesures[index] ?? donnees?.ace);
    const valeurs = [
      ['Température', valeur(ace, 'Temp.') === null ? '—' : texteMesure(ace.find(([nom]) => nom === 'Temp.'))],
      ['Humidité', valeur(ace, 'Humidité') === null ? '—' : texteMesure(ace.find(([nom]) => nom === 'Humidité'))],
      ['Séchage', valeur(ace, 'Séchage') ?? '—'],
      ['Temps restant', texteMesure(ace.find(([nom]) => nom === 'Restant'))],
    ];
    const bobines = Array.isArray(boite.spools) ? boite.spools.map((spool) => filament(spool, boite.loaded_slot)).filter(Boolean) : [];
    return el('section', { classe: 'atelier3d-ace', 'aria-label': `ACE ${index + 1}` },
      el('header', {}, pictogramme('ace'), el('div', {},
        el('h3', { texte: boite.model || `ACE ${index + 1}` }),
        el('p', { texte: `Boîtier ${index + 1}` }))),
      el('dl', { classe: 'atelier3d-ace-mesures' }, ...valeurs.flatMap(([nom, val]) => [
        el('dt', { texte: nom }), el('dd', { texte: val }),
      ])),
      bobines.length ? el('ul', { classe: 'atelier3d-bobines', 'aria-label': 'Filaments dans le boîtier' },
        ...bobines) : null,
    );
  }));
}

function pointsPour(donnees, mesure) {
  const index = (donnees?.series ?? []).findIndex((serie) => serie.nom === mesure || serie.nom === LIBELLES[mesure]
    || serie.nom === ({ buse: 'Buse', 'ace-humidite': 'Humidité', 'ace-temperature': 'Température' })[mesure]);
  return (donnees?.points ?? []).map((point) => ({
    date: point.date,
    valeur: index >= 0 && Array.isArray(point.valeurs) ? point.valeurs[index] : null,
  }));
}

function graphique(donnees, mesure) {
  const points = pointsPour(donnees, mesure);
  const valides = points.map(({ valeur }) => valeur).filter(Number.isFinite);
  const unite = UNITE[mesure];
  const section = el('section', { classe: 'atelier3d-historique-serie' },
    el('h3', { texte: LIBELLES[mesure] }),
    valides.length < 2 ? el('p', { classe: 'atelier3d-vide', role: 'status', texte: 'Historique en cours de collecte.' }) : (() => {
      const min = Math.min(...valides), max = Math.max(...valides), ecart = Math.max(1, max - min);
      const chemin = points.map(({ valeur: v }, i) => Number.isFinite(v)
        ? `${Number.isFinite(points[i - 1]?.valeur) ? 'L' : 'M'}${(i * 100 / Math.max(1, points.length - 1)).toFixed(2)} ${(38 - (v - min) / ecart * 34).toFixed(2)}` : null).filter(Boolean).join(' ');
      const datePremier = formaterDate(points.find(({ valeur: v }) => Number.isFinite(v))?.date);
      const dateDernier = formaterDate([...points].reverse().find(({ valeur: v }) => Number.isFinite(v))?.date);
      return el('div', { classe: 'atelier3d-graphique' },
        svg('svg', { viewBox: '0 0 100 44', preserveAspectRatio: 'none', role: 'img',
          'aria-label': `${LIBELLES[mesure]}, de ${min} à ${max} ${unite}, du ${datePremier} au ${dateDernier}` },
        svg('path', { d: chemin })),
        el('div', { classe: 'atelier3d-extremes' }, el('span', { texte: `${min} ${unite}` }), el('span', { texte: `${max} ${unite}` })));
    })());
  return section;
}

export function vueAtelier3D(donnees, ouvrirPilotage) {
  const kobra = lignes(donnees?.kobra);
  const disponibilite = donnees?.availability ?? 'unknown';
  const erreur = donnees?.diagnostic;
  const etat = valeur(kobra, 'État') ?? ({
    offline: 'Hors ligne', stale: 'Données périmées', unavailable: 'Cloud indisponible',
    unmonitored: 'Aucune imprimante suivie',
  })[disponibilite] ?? (erreur ? 'Lecture indisponible' : 'État inconnu');
  const progression = valeur(kobra, 'Avancement');
  const progressionNombre = typeof progression === 'number' && progression >= 0 && progression <= 100 ? progression : null;
  const releve = valeur(kobra, 'Relevé');
  const cards = el('section', { classe: 'atelier3d-resume', 'aria-label': 'État de l’imprimante' },
    el('div', { classe: 'atelier3d-etat' }, el('span', { classe: 'atelier3d-picto' }, pictogramme('printer')),
      el('div', {}, el('p', { texte: 'Anycubic Kobra S1' }), el('h2', { texte: etat })),
      progressionNombre === null ? null : el('span', { classe: 'atelier3d-progression', texte: `${progressionNombre} %` })),
    progressionNombre === null ? null : el('progress', { max: '100', value: String(progressionNombre), 'aria-label': `Avancement de l’impression : ${progressionNombre} %` }),
    el('dl', { classe: 'atelier3d-mesures' },
      metric(kobra, 'Buse', 'nozzle'), metric(kobra, 'Plateau', 'nozzle'),
      el('div', { classe: 'atelier3d-mesure atelier3d-lecture' }, el('span', { classe: 'atelier3d-picto' }, pictogramme('clock')),
        el('div', {}, el('dt', { texte: 'Dernière lecture' }), el('dd', { texte: formaterDate(releve) })) )));
  if (disponibilite !== 'online' || !kobra.length) {
    const texteErreur = erreur === 'authentification_refusee' ? 'Connexion Anycubic refusée. Vérifiez les paramètres du compte.'
      : erreur ? 'La lecture de l’imprimante est indisponible.' : etat;
    cards.append(el('p', { classe: 'atelier3d-vide', role: 'status', texte: texteErreur }));
  }
  const titreAce = el('div', { classe: 'atelier3d-section-titre' }, el('h2', { texte: 'Boîtiers ACE' }));
  const ace = vueBoitiers(donnees);
  const lien = el('button', { type: 'button', classe: 'atelier3d-atelier-complet', onclick: ouvrirPilotage, texte: 'Ouvrir l’atelier complet' });
  return el('div', { classe: 'atelier3d-vue' }, cards, titreAce, ace, lien);
}

async function lireHistorique(fenetre) {
  const mesures = ['buse', 'ace-humidite', 'ace-temperature'];
  return Object.fromEntries(await Promise.all(mesures.map(async (mesure) => {
    const donnees = await jsonGet(`/admin/api/prive/supervision/${mesure}?fenetre=${fenetre}`);
    if (donnees?.disponible === false) throw new Error('Historique indisponible');
    return [mesure, donnees];
  })));
}

function vueHistorique(donnees) {
  return el('div', { classe: 'atelier3d-historiques' },
    el('h2', { texte: 'Historique des mesures' }),
    ...['buse', 'ace-humidite', 'ace-temperature'].map((mesure) => graphique(donnees[mesure], mesure)));
}

export async function ouvrirAtelier3D({ source = document.activeElement, ongletInitial = 'pilotage', autorise = () => document.body.classList.contains('session-ouverte') } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('atelier3d')) return document.querySelector('.atelier3d-fenetre[open]');
  css();
  const dialogue = el('dialog', { classe: 'atelier3d-fenetre', 'aria-label': 'Atelier 3D', closedby: 'any' });
  const titre = el('h1', { texte: 'Atelier 3D', autofocus: true, tabindex: '-1' });
  const entete = el('header', { classe: 'atelier3d-entete' },
    el('button', { type: 'button', 'aria-label': 'Fermer Atelier 3D', onclick: () => dialogue.close() }, '×'), titre);
  const navigation = el('nav', { classe: 'atelier3d-onglets', role: 'tablist', 'aria-label': 'Sections de l’atelier' });
  const contenu = el('main', { classe: 'atelier3d-contenu', role: 'tabpanel', 'aria-labelledby': 'atelier3d-tab-vue', tabindex: '0', 'aria-live': 'polite', 'aria-busy': 'true' },
    el('p', { classe: 'atelier3d-chargement', role: 'status', texte: 'Lecture des données de l’imprimante…' }));
  const commandes = el('div', { classe: 'atelier3d-commandes' },
    el('button', { type: 'button', classe: 'atelier3d-actualiser', onclick: () => void actualiser() }, 'Actualiser'));
  const periodes = el('div', { classe: 'atelier3d-periodes', role: 'group', 'aria-label': 'Période historique', hidden: true });
  const pilotage = el('div', { id: 'atelier3d-pilotage', classe: 'atelier3d-pilotage', role: 'tabpanel', 'aria-labelledby': 'atelier3d-tab-pilotage', hidden: true });
  const corps = el('section', { classe: 'atelier3d-corps' }, navigation, commandes, periodes, contenu, pilotage);
  dialogue.append(entete, corps); document.body.append(dialogue);
  let selection = 'vue', periode = '24h', donneesKobra = null, historique = null, historiqueErreur = false, generation = 0;

  async function afficherOnglet(onglet) {
    selection = onglet;
    const courant = ++generation;
    contenu.setAttribute('aria-labelledby', `atelier3d-tab-${onglet}`);
    for (const bouton of navigation.children) {
      const actif = bouton.dataset.atelierOnglet === onglet;
      bouton.setAttribute('aria-selected', String(actif)); bouton.tabIndex = actif ? 0 : -1;
    }
    periodes.hidden = onglet !== 'historique';
    commandes.hidden = onglet !== 'vue';
    pilotage.hidden = onglet !== 'pilotage';
    contenu.hidden = onglet === 'pilotage';
    if (onglet === 'pilotage') {
      if (!pilotage.firstElementChild) pilotage.append(el('iframe', { src: '/admin/atelier3d/', title: 'Imprimante 3D · Pilotage' }));
      return;
    }
    if (onglet === 'vue') {
      if (donneesKobra) { contenu.replaceChildren(vueAtelier3D(donneesKobra, () => afficherOnglet('pilotage'))); contenu.setAttribute('aria-busy', 'false'); }
      else await actualiser();
      return;
    }
    contenu.setAttribute('aria-busy', 'true');
    contenu.replaceChildren(el('p', { classe: 'atelier3d-chargement', role: 'status', texte: 'Chargement de l’historique…' }));
    try {
      historique = await lireHistorique(periode); historiqueErreur = false;
    } catch { historiqueErreur = true; }
    if (courant !== generation || !dialogue.open) return;
    if (historiqueErreur) contenu.replaceChildren(el('p', { classe: 'atelier3d-erreur', role: 'alert', texte: 'Historique indisponible. Réessayez dans un instant.' }));
    else contenu.replaceChildren(vueHistorique(historique));
    contenu.setAttribute('aria-busy', 'false');
  }

  for (const [id, label] of [['pilotage', 'Atelier'], ['vue', 'Vue d’ensemble'], ['historique', 'Historique']]) {
    navigation.append(el('button', { type: 'button', role: 'tab', id: `atelier3d-tab-${id}`,
      'aria-controls': id === 'pilotage' ? 'atelier3d-pilotage' : 'atelier3d-panel', 'aria-selected': String(id === 'vue'), tabIndex: id === 'vue' ? 0 : -1,
      'data-atelier-onglet': id, texte: label, onclick: () => void afficherOnglet(id) }));
  }
  for (const [id, label] of [['24h', '24 h'], ['7j', '7 jours'], ['30j', '30 jours']]) {
    periodes.append(el('button', { type: 'button', 'aria-pressed': String(id === periode), 'data-atelier-periode': id,
      texte: label, onclick: () => { periode = id; for (const b of periodes.children) b.setAttribute('aria-pressed', String(b.dataset.atelierPeriode === id)); void afficherOnglet('historique'); } }));
  }
  contenu.id = 'atelier3d-panel';
  navigation.addEventListener('keydown', (e) => {
    const boutons = [...navigation.children], index = boutons.indexOf(document.activeElement);
    const cible = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: boutons.length - 1 }[e.key];
    if (cible === undefined || index < 0) return;
    e.preventDefault(); boutons[(cible + boutons.length) % boutons.length].focus(); boutons[(cible + boutons.length) % boutons.length].click();
  });

  equiperFenetre(dialogue, entete, { id: 'atelier3d', titre: 'Atelier 3D', systeme: 'atelier3d', privee: true, autorise, source });
  async function actualiser() {
    contenu.setAttribute('aria-busy', 'true');
    contenu.replaceChildren(el('p', { classe: 'atelier3d-chargement', role: 'status', texte: 'Lecture des données de l’imprimante…' }));
    try { donneesKobra = await jsonGet('/admin/api/prive/kobra'); }
    catch { donneesKobra = { availability: 'unavailable', kobra: [], aces: [], boitiers: [] }; }
    if (dialogue.open && selection === 'vue') {
      contenu.replaceChildren(vueAtelier3D(donneesKobra, () => afficherOnglet('pilotage'))); contenu.setAttribute('aria-busy', 'false');
    }
  }
  await afficherOnglet(ongletInitial);
  return dialogue;
}
