import { el, svg } from '/app/dom.js';
import { fuseauReglages, localeReglages, formaterHeure } from '/app/region.js';
import { villeDuFuseau } from '/app/widgets-variantes.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp } from '/app/barre-app.js';
import { anglesAiguilles, decalageMinutes, ecartJours, libelleDecalage, estNuit, lireVilles, VILLES_MAX,
  formaterDuree, creerChrono, creerMinuteur, fuseauAffichable } from './horloge-modele.js';

const CLE_VILLES = 'iportail-horloge-villes';
const VILLES_DEFAUT = ['America/New_York', 'Asia/Tokyo', 'America/Los_Angeles', 'Europe/London',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Australia/Sydney', 'Europe/Paris'];
const DUREES = [1, 3, 5, 10, 15, 30];

// Hors de la fenêtre : le chronomètre et le minuteur continuent quand l'app est fermée, tant que le portail reste ouvert.
const chrono = creerChrono();
const minuteur = creerMinuteur();
let son, veille;

function sonner() {
  if (!son) return;
  for (let i = 0; i < 6; i++) {
    const note = son.createOscillator(), volume = son.createGain();
    note.frequency.value = i % 2 ? 660 : 880;
    volume.gain.value = .2;
    note.connect(volume).connect(son.destination);
    note.start(son.currentTime + i * .3);
    note.stop(son.currentTime + i * .3 + .2);
  }
}

function programmerSonnerie() {
  clearTimeout(veille);
  if (minuteur.enMarche()) veille = setTimeout(() => { if (minuteur.expirer()) sonner(); else programmerSonnerie(); }, minuteur.restant() + 20);
}

function lancerMinuteur() {
  // Le son doit être autorisé par un geste : le contexte est créé au toucher de « Démarrer ».
  try { son ??= new AudioContext(); void son.resume(); } catch { /* sans audio : « Terminé » reste affiché */ }
  minuteur.basculer();
  programmerSonnerie();
}

function chargerFeuille(href, marqueur) {
  if (document.querySelector(`link[${marqueur}]`)) return;
  document.head.append(el('link', { rel: 'stylesheet', href, [marqueur]: '' }));
}

function villesEnregistrees() {
  let texte = null;
  try { texte = localStorage.getItem(CLE_VILLES); } catch { /* stockage bloqué */ }
  return lireVilles(texte, fuseauAffichable, VILLES_DEFAUT);
}

function cadran() {
  const graduations = Array.from({ length: 12 }, (_, i) => svg('line', { class: i % 3 ? 'graduation' : 'graduation repere',
    x1: 100, y1: 12, x2: 100, y2: i % 3 ? 22 : 30, transform: `rotate(${i * 30} 100 100)` }));
  const aiguille = (classe, longueur) => svg('line', { class: 'aiguille ' + classe, x1: 100, y1: 112, x2: 100, y2: 100 - longueur });
  const aiguilles = { heures: aiguille('aiguille-heures', 48), minutes: aiguille('aiguille-minutes', 72), secondes: aiguille('aiguille-secondes', 80) };
  const noeud = svg('svg', { class: 'horloge-cadran', viewBox: '0 0 200 200', 'aria-hidden': 'true' },
    svg('circle', { class: 'cadran-fond', cx: 100, cy: 100, r: 96 }), ...graduations, ...Object.values(aiguilles));
  return { noeud, regler(angles) {
    if (angles) for (const [nom, angle] of Object.entries(angles)) aiguilles[nom].setAttribute('transform', `rotate(${angle} 100 100)`);
  } };
}

export function ouvrirApp({ source, autorise = () => true, maintenant = () => new Date() } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('horloge')) return document.querySelector('[data-app-horloge]');
  chargerFeuille('/app/app-source.css', 'data-app-source-style');
  chargerFeuille('/app/modules/horloge/horloge.css', 'data-horloge-style');
  const reference = fuseauReglages();
  const jourRelatif = new Intl.RelativeTimeFormat(localeReglages(), { numeric: 'auto' });
  let villes = villesEnregistrees();
  let edition = false, vue = 'monde', horloges = [], seconde = -1;

  const panneau = el('div', { classe: 'horloge-panneau', role: 'tabpanel', id: 'horloge-panneau' });
  const bouton = (classe, texte, onclick, attributs = {}) => el('button', { type: 'button', classe, texte, onclick, ...attributs });

  function enregistrer(liste) {
    villes = liste;
    try { localStorage.setItem(CLE_VILLES, JSON.stringify(villes)); } catch { /* stockage bloqué : choix gardé jusqu'à la fermeture */ }
  }

  // ---------- Horloges du monde ----------
  function monde() {
    const grille = el('ul', { classe: 'horloge-grille' });
    horloges = [reference, ...villes.filter((f) => f !== reference)].map((fuseau, rang) => {
      const ville = villeDuFuseau(fuseau);
      const aiguilles = cadran();
      const relatif = el('small', { texte: '' });
      const heure = el('time', { texte: '—' });
      grille.append(el('li', { classe: rang ? 'horloge-ville-ligne' : 'horloge-local', 'data-fuseau': fuseau },
        edition && rang ? bouton('horloge-retirer', '−', () => {
          enregistrer(villes.filter((f) => f !== fuseau));
          dessiner();
          (panneau.querySelector('.horloge-retirer') ?? modifier).focus();
        }, { 'aria-label': 'Retirer ' + ville }) : null,
        aiguilles.noeud,
        el('div', { classe: 'horloge-texte' }, relatif, el('span', { classe: 'horloge-ville', texte: ville }), heure)));
      return { fuseau, local: !rang, aiguilles, relatif, heure };
    });
    return grille;
  }

  function reglerHorloges() {
    const t = maintenant();
    for (const h of horloges) {
      h.aiguilles.regler(anglesAiguilles(t, h.fuseau));
      h.aiguilles.noeud.classList.toggle('nuit', estNuit(t, h.fuseau));
      h.heure.textContent = formaterHeure(t, { fuseau: h.fuseau });
      h.heure.dateTime = t.toISOString();
      h.relatif.textContent = h.local ? 'Heure locale' : `${jourRelatif.format(ecartJours(t, h.fuseau, reference), 'day').replace(/^./, (c) => c.toLocaleUpperCase())}, ${libelleDecalage(decalageMinutes(t, h.fuseau, reference)).toLocaleLowerCase()}`;
    }
  }

  // ---------- Ajout d'une ville ----------
  function choisirVille() {
    const resultats = el('ul', { classe: 'horloge-resultats' });
    const recherche = el('input', { type: 'search', 'aria-label': 'Chercher une ville', placeholder: 'Chercher une ville', autocomplete: 'off' });
    const feuille = el('dialog', { classe: 'horloge-feuille', 'aria-label': 'Ajouter une ville' },
      el('div', { classe: 'horloge-feuille-tete' }, recherche, bouton('horloge-capsule', 'Annuler', () => feuille.close())), resultats);
    const simple = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const fuseaux = Intl.supportedValuesOf('timeZone').filter((f) => fuseauAffichable(f) && f !== reference && !villes.includes(f));
    const filtrer = () => {
      const q = simple(recherche.value.trim());
      resultats.replaceChildren(...fuseaux.filter((f) => simple(villeDuFuseau(f)).includes(q)).slice(0, 40).map((f) => el('li', {},
        bouton('horloge-resultat', villeDuFuseau(f), () => { enregistrer([...villes, f]); feuille.close(); dessiner(); }))));
    };
    recherche.addEventListener('input', filtrer);
    feuille.addEventListener('close', () => { feuille.remove(); ajouter.focus(); }, { once: true });
    dialogue.append(feuille);
    filtrer();
    feuille.showModal();
    recherche.focus();
  }

  // ---------- Chronomètre et minuteur ----------
  let rafraichir = () => {};

  function chronometre() {
    const temps = el('p', { classe: 'horloge-chiffres', role: 'timer' });
    const tours = el('ol', { classe: 'horloge-tours', reversed: '' });
    const gauche = bouton('horloge-rond', '', () => { chrono.tour(); rafraichir(true); });
    const droite = bouton('horloge-rond', '', () => { chrono.basculer(); rafraichir(true); });
    rafraichir = (liste) => {
      temps.textContent = formaterDuree(chrono.ecoule(), true);
      if (!liste) return;
      const marche = chrono.enMarche();
      gauche.textContent = marche || !chrono.ecoule() ? 'Tour' : 'Effacer';
      gauche.disabled = !marche && !chrono.ecoule();
      droite.textContent = marche ? 'Arrêter' : 'Démarrer';
      droite.dataset.ton = marche ? 'arret' : 'depart';
      tours.start = chrono.tours().length;
      tours.replaceChildren(...chrono.tours().map((d, i) => el('li', {}, el('span', { texte: 'Tour ' + (i + 1) }), el('span', { texte: formaterDuree(d, true) }))).reverse());
    };
    rafraichir(true);
    return el('div', { classe: 'horloge-centre' }, temps, el('div', { classe: 'horloge-commandes' }, gauche, droite), tours);
  }

  function compteARebours() {
    const temps = el('p', { classe: 'horloge-chiffres', role: 'timer' });
    const arc = svg('circle', { class: 'horloge-arc', cx: 50, cy: 50, r: 47, pathLength: 100 });
    const choix = DUREES.map((n) => bouton('horloge-duree', n + ' min', () => { minuteur.choisir(n * 60_000); programmerSonnerie(); rafraichir(true); }));
    const annuler = bouton('horloge-rond', 'Annuler', () => { minuteur.annuler(); programmerSonnerie(); rafraichir(true); });
    const droite = bouton('horloge-rond', '', () => { lancerMinuteur(); rafraichir(true); });
    droite.dataset.ton = 'minuteur';
    let marchait;
    rafraichir = (tout) => {
      if (minuteur.expirer()) sonner();
      const reste = minuteur.restant();
      const marche = minuteur.enMarche();
      temps.textContent = reste ? formaterDuree(reste) : 'Terminé';
      arc.setAttribute('stroke-dashoffset', String(100 - 100 * reste / minuteur.total()));
      if (!tout && marche === marchait) return;
      marchait = marche;
      droite.textContent = marche ? 'Pause' : 'Démarrer';
      choix.forEach((b, i) => b.setAttribute('aria-pressed', String(minuteur.total() === DUREES[i] * 60_000)));
    };
    rafraichir(true);
    return el('div', { classe: 'horloge-centre' },
      el('div', { classe: 'horloge-anneau' }, svg('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
        svg('circle', { class: 'horloge-piste', cx: 50, cy: 50, r: 47 }), arc), temps),
      el('div', { classe: 'horloge-durees', role: 'group', 'aria-label': 'Durée' }, ...choix),
      el('div', { classe: 'horloge-commandes' }, annuler, droite),
      el('p', { classe: 'horloge-note', texte: 'La sonnerie retentit tant que le portail reste ouvert.' }));
  }

  // ---------- Coque ----------
  const VUES = [['monde', 'Horloges', monde], ['chrono', 'Chrono', chronometre], ['minuteur', 'Minuteur', compteARebours]];
  const onglets = VUES.map(([id, nom]) => bouton('horloge-onglet', nom, () => choisir(id), { role: 'tab', id: 'horloge-onglet-' + id, 'aria-controls': 'horloge-panneau' }));
  const barreOnglets = el('div', { classe: 'horloge-onglets verre-reflet', role: 'tablist', 'aria-label': 'Rubriques' }, ...onglets);
  barreOnglets.addEventListener('keydown', (e) => {
    const rang = onglets.indexOf(e.target);
    const cible = { ArrowRight: rang + 1, ArrowLeft: rang - 1, Home: 0, End: onglets.length - 1 }[e.key];
    if (rang < 0 || cible === undefined) return;
    e.preventDefault();
    const i = (cible + onglets.length) % onglets.length;
    choisir(VUES[i][0]);
    onglets[i].focus();
  });
  const retour = el('button', { type: 'button', classe: 'horloge-retour verre-reflet', 'aria-label': 'Fermer l’horloge', onclick: () => dialogue.close() },
    svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M15 5l-7 7 7 7' })));
  // Barre commune : actions en pictogrammes à l'accent de l'app, libellé et infobulle identiques.
  const pictogramme = (d) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'barre-app-icone' }, svg('path', { d }));
  const modifier = actionBarre('Modifier les villes', pictogramme(''), () => { edition = !edition; dessiner(); }, 'verre-reflet');
  const ajouter = actionBarre('Ajouter une ville', pictogramme('M12 5v14M5 12h14'), choisirVille, 'verre-reflet');
  const barre = el('header', { classe: 'app-source-barre' }, el('h1', { classe: 'horloge-sr', texte: 'Horloge' }));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-horloge': '', 'aria-label': 'Horloge' },
    barre, el('main', { classe: 'app-source-contenu horloge-contenu' }, panneau));

  function dessiner() {
    horloges = [];
    rafraichir = () => {};
    onglets.forEach((o, i) => { const actif = VUES[i][0] === vue; o.setAttribute('aria-selected', String(actif)); o.tabIndex = actif ? 0 : -1; });
    panneau.setAttribute('aria-labelledby', 'horloge-onglet-' + vue);
    modifier.hidden = ajouter.hidden = vue !== 'monde';
    const nomModifier = edition ? 'Terminer' : 'Modifier les villes';
    modifier.setAttribute('aria-label', nomModifier);
    modifier.title = nomModifier;
    modifier.replaceChildren(pictogramme(edition ? 'M5 12.5l4.5 4.5L19 7.5' : 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4'));
    ajouter.disabled = villes.length >= VILLES_MAX;
    panneau.replaceChildren(VUES.find(([id]) => id === vue)[2]());
    reglerHorloges();
  }
  function choisir(id) { vue = id; edition = false; dessiner(); }

  equiperBarreApp(barre, { centre: barreOnglets, debut: [retour], fin: [modifier, ajouter] });
  document.body.append(dialogue);
  dessiner();
  equiperFenetre(dialogue, barre, { id: 'horloge', titre: 'Horloge', systeme: 'horloge', source, autorise });
  const battement = setInterval(() => {
    rafraichir();
    const s = Math.floor(maintenant().getTime() / 1000);
    if (s !== seconde && horloges.length) { seconde = s; reglerHorloges(); }
  }, 50);
  dialogue.addEventListener('close', () => { clearInterval(battement); dialogue.remove(); }, { once: true });
  return dialogue;
}
