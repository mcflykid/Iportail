import { equiperFenetre, restaurerFenetre } from './fenetres.js';
// Détail météo façon app Météo d'iOS : plein écran, grande température, prévisions horaires, 7 jours avec barres de températures,
// puis cartes de détails (ressenti, humidité, vent, UV, soleil, pression). Fermeture par la croix ou Échap.
// Tout est construit avec createElement/textContent ; les positions des barres passent par le CSSOM (pas de style en ligne).
import { el, tenirSurUneLigne } from './dom.js';
import { cielHoraire } from './meteo-heures.js';
import { temperature as enTemperature } from './region.js';   // Langue et région : °C ou °F

export const texteVigilance = (a) => `Vigilance ${a.niveau} · ${a.phenomene}`;
const URL_VIGILANCE = 'https://vigilance.meteofrance.fr/fr';

export function bandeauVigilance(a, compact = false) {
  const texte = texteVigilance(a);
  const court = a.niveau[0].toUpperCase() + a.niveau.slice(1) + ' · ' + a.phenomene;
  const bandeau = el('p', { classe: 'meteo-vigilance', 'data-niveau': a.niveau,
    texte: compact ? court : texte, ...(compact ? { title: texte, 'aria-label': texte } : {}) });
  return compact ? tenirSurUneLigne(bandeau, 8) : bandeau;
}

const JOURS = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' });
const nomJour = (date, i) => (i === 0 ? 'Aujourd’hui' : JOURS.format(new Date(date + 'T12:00:00Z')).replace(/^./, (c) => c.toUpperCase()));

function carte(titre, ...contenu) {
  return el('section', { classe: 'md-carte' }, el('h3', { classe: 'md-titre', texte: titre }), ...contenu);
}
function bloc(titre, valeur, note) {
  return el('section', { classe: 'md-carte md-bloc' }, el('h3', { classe: 'md-titre', texte: titre }), el('div', { classe: 'md-valeur', texte: valeur }), note ? el('p', { classe: 'md-note', texte: note }) : null);
}
const ou = (v, suffixe) => (v === null || v === undefined ? '–' : v + suffixe);

function noteUv(uv) { return uv === null || uv === undefined ? '' : uv < 3 ? 'Faible' : uv < 6 ? 'Modéré' : uv < 8 ? 'Élevé' : uv < 11 ? 'Très élevé' : 'Extrême'; }
function noteVent(v) { return v === null || v === undefined ? '' : v < 12 ? 'Faible' : v < 30 ? 'Modéré' : v < 50 ? 'Fort' : 'Très fort'; }

// Sous WebKit, le focus dans la région peut rester sans effet sur le défilement natif au clavier.
export function defilerPrevisions(e) {
  const zone = e.currentTarget;
  if (e.target !== zone || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const maximum = zone.scrollHeight - zone.clientHeight;
  if (maximum <= 1) return;
  const page = Math.max(1, Math.floor(zone.clientHeight * 0.9));
  const pas = { ArrowUp: -40, ArrowDown: 40, PageUp: -page, PageDown: page };
  if (!Object.hasOwn(pas, e.key)) return;
  e.preventDefault();
  zone.scrollTop = Math.min(maximum, Math.max(0, zone.scrollTop + pas[e.key]));
}

// Animations propres à la fiche (entrée ou fermeture), en excluant les éventuelles boucles infinies.
const animationsFinies = (fiche) => fiche.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);

// Une fiche est encore présente pendant son animation de fermeture, puis jusqu’à l’événement close qui la retire
// (à l’image suivante). Une ouverture demandée pendant ce temps attendait en vain (#494) : elle est rejouée une fois
// la fiche partie, sans double fenêtre. Attente bornée, écouteurs à usage unique (modèle « animate-to-from-top-layer »).
function apresFermeture(fiche, rejouer) {
  const animations = fiche.open ? animationsFinies(fiche) : [];
  if (animations.length) {
    Promise.race([Promise.allSettled(animations.map((a) => a.finished)), new Promise((r) => setTimeout(r, 2000))]).then(rejouer);
    return;
  }
  let fait = false;
  const suite = () => {
    if (fait) return;
    fait = true;
    clearTimeout(secours);
    if (!fiche.open) fiche.remove();
    rejouer();
  };
  const secours = setTimeout(suite, 500);
  // Tâche suivante : tous les écouteurs close de l’ancienne fiche ont fini avant la réouverture.
  fiche.addEventListener('close', () => setTimeout(suite, 0), { once: true });
}

export function ouvrirDetailMeteo(m, options) {
  if (restaurerFenetre('meteo')) return;
  const existante = document.getElementById('meteo-detail');
  if (existante) {
    // Déjà ouverte et immobile : rien à faire. En cours d’entrée ou de fermeture : rejouer l’ouverture ensuite.
    if (existante.open && !animationsFinies(existante).length) return;
    apresFermeture(existante, () => ouvrirDetailMeteo(m, options));
    return;
  }
  const { iconeMeteo, libelle, ciel, depuis } = options;
  const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

  // ----- En-tête : ville, grande température, ciel, extrêmes -----
  const disponible = Number.isFinite(m.temperature);
  const alertes = m.vigilance ?? [];
  const lieuVigilance = typeof m.vigilanceLieu === 'string' && m.vigilanceLieu.trim() ? m.vigilanceLieu : 'Paris';
  const entete = el('header', { classe: 'md-entete' },
    el('h2', { classe: 'md-ville', texte: m.ville }),
    disponible ? el('div', { classe: 'md-temp', texte: nf.format(enTemperature(m.temperature)) + '°' }) : null,
    el('div', { classe: 'md-cond', texte: disponible ? libelle(m.code) : 'Prévisions indisponibles' }),
    m.max == null || m.min == null ? null : el('div', { classe: 'md-maxmin', texte: `Max ${enTemperature(m.max)}° · Min ${enTemperature(m.min)}°` }),
    alertes.length ? el('div', { classe: 'md-vigilances' },
      el('h3', { texte: 'Météo-France · ' + lieuVigilance }), ...alertes.map((a) => bandeauVigilance(a))) : null,
    !Array.isArray(m.vigilance) ? el('p', { classe: 'md-source' },
      'Vigilance Météo-France non affichée ici · ',
      el('a', { href: URL_VIGILANCE, target: '_blank', rel: 'noopener noreferrer',
        texte: 'Consulter la page officielle de vigilance' })) : null);

  // ----- Prévisions horaires (24 h) -----
  const heures = (m.prochaines && m.prochaines.length ? m.prochaines : m.heures) || [];
  // Pas de défilement ni de page : toutes les heures sont visibles d'un coup. Elles se répartissent en rangées égales
  // (colonnes d'au moins 42 px), une seule rangée quand la largeur le permet ; recalculé si la fenêtre change.
  const colonne = (h, i) => el('div', { classe: 'md-heure' },
    el('span', { classe: 'md-h', texte: i === 0 ? 'Maint.' : String(h.h).padStart(2, '0') + ' h' }),
    el('div', { classe: 'md-ico' }, iconeMeteo(...cielHoraire(m, h, i))),
    h.pluie ? el('span', { classe: 'md-pluie', texte: h.pluie + ' %' }) : el('span', { classe: 'md-pluie vide', texte: '·' }),
    el('b', { texte: enTemperature(h.temperature) + '°' }));
  const bandeau = el('div', { classe: 'md-heures' });
  const dessinerHeures = () => {
    const parRangee = Math.max(4, Math.floor((bandeau.clientWidth || 520) / 42));
    const rangees = Math.max(1, Math.ceil(heures.length / parRangee));
    bandeau.style.setProperty('--colonnes', String(Math.max(1, Math.ceil(heures.length / rangees))));
    if (bandeau.childElementCount !== heures.length) bandeau.replaceChildren(...heures.map(colonne));
  };

  // ----- Sept jours : une ligne par jour, barre entre le minimum et le maximum de la semaine -----
  const jours = Array.isArray(m.jours) ? m.jours : [];
  const bas = jours.length ? Math.min(...jours.map((j) => j.min)) : 0, haut = jours.length ? Math.max(...jours.map((j) => j.max)) : 1, etendue = Math.max(1, haut - bas);
  const lignes = jours.map((j, i) => {
    const barre = el('div', { classe: 'md-barre' }, el('i'));
    const i_ = barre.firstChild;
    i_.style.setProperty('left', ((j.min - bas) / etendue) * 100 + '%');
    i_.style.setProperty('width', Math.max(6, ((j.max - j.min) / etendue) * 100) + '%');
    return el('li', { classe: 'md-jour' },
      el('span', { classe: 'md-nom', texte: nomJour(j.date, i) }),
      el('div', { classe: 'md-ico' }, iconeMeteo(j.code, true)),
      el('span', { classe: 'md-pluie' + (j.pluie ? '' : ' vide'), texte: j.pluie ? j.pluie + ' %' : '' }),
      el('span', { classe: 'md-min', texte: enTemperature(j.min) + '°' }), barre, el('span', { classe: 'md-max', texte: enTemperature(j.max) + '°' }));
  });

  // ----- Cartes de détails -----
  const d = m.details || {};
  const blocs = el('div', { classe: 'md-blocs' },
    bloc('Ressenti', m.ressenti == null ? '–' : enTemperature(m.ressenti) + '°', m.ressenti == null ? '' : m.ressenti < m.temperature - 1 ? 'Plus froid que la température réelle.' : m.ressenti > m.temperature + 1 ? 'Plus chaud que la température réelle.' : 'Proche de la température réelle.'),
    bloc('Humidité', ou(d.humidite, ' %')),
    bloc('Vent', ou(d.vent, ' km/h'), [noteVent(d.vent), d.rafales != null ? `Rafales ${d.rafales} km/h` : ''].filter(Boolean).join(' · ')),
    d.uv == null ? null : bloc('Indice UV', String(d.uv), noteUv(d.uv)),
    bloc('Lever du soleil', d.lever || '–', d.coucher ? `Coucher : ${d.coucher}` : ''),
    d.pression == null ? null : bloc('Pression', d.pression + ' hPa'));

  // Grand écran : prévisions horaires sur toute la largeur, puis les jours (gauche) et les cartes de détails (droite) qui se partagent la hauteur restante ;
  // petit écran : une seule colonne qui défile.
  const defile = el('div', { classe: 'md-defile', tabindex: 0, role: 'region', 'aria-label': 'Prévisions météo' }, entete,
    heures.length ? carte('Prévisions horaires', bandeau) : null,
    lignes.length ? carte(`Prévisions sur ${lignes.length} jour${lignes.length > 1 ? 's' : ''}`, el('ul', { classe: 'md-jours' }, lignes)) : null,
    disponible ? blocs : null,
    disponible ? el('p', { classe: 'md-source', texte: 'Données Open-Meteo (Météo-France)' }) : null);
  defile.addEventListener('keydown', defilerPrevisions);
  const barre = el('header', { classe: 'detail-entete meteo-barre' });
  const fond = el('dialog', { id: 'meteo-detail', classe: 'meteo-detail', 'aria-label': 'Météo de ' + m.ville }, barre, defile);
  fond.dataset.ciel = ciel(m.code, m.jour);
  if (depuis) {
    const r = depuis.getBoundingClientRect();
    fond.style.setProperty('--origine', `${Math.round(r.left + r.width / 2)}px ${Math.round(r.top + r.height / 2)}px`);
  }
  const observer = new ResizeObserver(dessinerHeures);
  document.body.append(fond);
  fond.addEventListener('close', () => { observer.disconnect(); fond.remove(); }, { once: true });
  equiperFenetre(fond, barre, { id: 'meteo', titre: 'Météo', source: depuis,
    privee: document.body.classList.contains('page-privee'),
    // L’événement close d’une ancienne fiche peut arriver après la réouverture (#494, machine chargée) :
    // la page ne quitte l’état « Météo ouverte » que si aucune fiche Météo n’est plus ouverte.
    surVisibilite: (visible) => document.body.classList.toggle('meteo-ouverte',
      visible || Boolean(document.querySelector('#meteo-detail[open]'))) });
  dessinerHeures();
  observer.observe(bandeau);
}
