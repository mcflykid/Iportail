import { el, equiperFenetre, restaurerFenetre, tenirSurUneLigne } from '/app/socle.js';
import { cielHoraire, libelleHeure } from './meteo-heures.js';
import { carteQualiteAir, cartesMesures, texteTemperature } from './meteo-mesures.js';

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
const nomJour = (date, actuel) => actuel ? 'Aujourd’hui'
  : JOURS.format(new Date(date + 'T12:00:00Z')).replace(/^./, (c) => c.toUpperCase());
const URL_PREVISIONS = 'https://open-meteo.com/';

function lien(href, texte) {
  return el('a', { href, target: '_blank', rel: 'noopener noreferrer', texte });
}

function carte(titre, ...contenu) {
  return el('section', { classe: 'md-carte' }, el('h3', { classe: 'md-titre', texte: titre }), ...contenu);
}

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

function pictogramme(iconeMeteo, libelle, code, jour) {
  const icone = iconeMeteo(code, jour);
  icone.setAttribute('class', 'meteo-ico md-ico');
  icone.setAttribute('role', 'img');
  icone.setAttribute('aria-hidden', 'false');
  icone.setAttribute('aria-label', libelle(code));
  return icone;
}

const VUES_HORAIRES = [
  { id: 'nuages', nom: 'Nuages', champ: 'nuages', unite: '%' },
  { id: 'pluie', nom: 'Précipitations', champ: 'precipitations', unite: 'mm' },
  { id: 'vent', nom: 'Vent', champ: 'vent', unite: 'km/h' },
];
const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

function carteHeures(m, heures, iconeMeteo, libelle) {
  if (!heures.length) return null;
  const cases = heures.map((h, i) => {
    const valeur = el('b', { texte: texteTemperature(h.temperature) });
    const donnees = Number.isFinite(h.pluie) ? `${h.pluie} %` : '–';
    const proba = el('span', { classe: 'md-pluie', role: 'img', texte: donnees,
      'aria-label': donnees === '–' ? 'Probabilité de précipitations inconnue' : `Probabilité de précipitations ${donnees}` });
    const cellule = el('div', { classe: 'md-heure' },
      el('span', { classe: 'md-h', texte: libelleHeure(h, i) }),
      pictogramme(iconeMeteo, libelle, ...cielHoraire(m, h, i)), proba, valeur);
    return { cellule, valeur, proba, h };
  });
  const bandeau = el('div', { classe: 'md-heures' }, cases.map(({ cellule }) => cellule));
  const vues = VUES_HORAIRES.filter(({ champ }) => heures.some((h) => Number.isFinite(h[champ])));
  const choix = vues.length ? el('select', { classe: 'md-choix', 'aria-label': 'Donnée des prévisions horaires',
    onchange: (e) => {
      const vue = vues.find(({ id }) => id === e.currentTarget.value);
      for (const { valeur, proba, h } of cases) {
        proba.hidden = Boolean(vue);
        valeur.textContent = !vue ? texteTemperature(h.temperature)
          : Number.isFinite(h[vue.champ]) ? `${NOMBRE.format(h[vue.champ])} ${vue.unite}` : '–';
      }
    },
  }, el('option', { value: 'conditions', texte: 'Conditions' }),
  vues.map(({ id, nom }) => el('option', { value: id, texte: nom }))) : null;
  const resume = el('p', { classe: 'md-resume', texte: `${libelle(m.code)} actuellement.` });
  return { bandeau, carte: carte('Prévisions horaires', el('div', { classe: 'md-outils-heures' }, resume, choix), bandeau) };
}

function carteJours(m, iconeMeteo, libelle) {
  const jours = Array.isArray(m.jours) ? m.jours.filter((j) => Number.isFinite(j?.min) && Number.isFinite(j.max)
    && j.min <= j.max && typeof j.date === 'string' && Number.isFinite(Date.parse(j.date + 'T12:00:00Z'))) : [];
  if (!jours.length) return null;
  const bas = Math.min(...jours.map((j) => j.min)), haut = Math.max(...jours.map((j) => j.max));
  const proportion = (t) => haut === bas ? 50 : (t - bas) / (haut - bas) * 100;
  const lignes = jours.map((j, i) => {
    const actuel = m.dateJour === undefined ? i === 0 : m.dateJour === j.date;
    const plage = el('i', { classe: j.min === j.max ? 'md-plage-nulle' : null });
    plage.style.setProperty('left', proportion(j.min) + '%');
    plage.style.setProperty('--md-largeur-plage', proportion(j.max) - proportion(j.min) + '%');
    const repere = actuel && Number.isFinite(m.temperature) ? el('i', { classe: 'md-jour-actuel' }) : null;
    // Un instant peut sortir des extrêmes journaliers arrondis par le fournisseur.
    repere?.style.setProperty('left', proportion(Math.min(j.max, Math.max(j.min, m.temperature))) + '%');
    const proba = Number.isFinite(j.pluie) ? `${j.pluie} %` : '–';
    return el('li', { classe: 'md-jour' },
      el('span', { classe: 'md-nom', texte: nomJour(j.date, actuel) }),
      pictogramme(iconeMeteo, libelle, j.code, true),
      el('span', { classe: 'md-pluie', role: 'img', texte: proba,
        'aria-label': proba === '–' ? 'Probabilité de précipitations inconnue' : `Probabilité de précipitations ${proba}` }),
      el('span', { classe: 'md-min', texte: texteTemperature(j.min) }),
      el('div', { classe: 'md-barre', 'aria-hidden': 'true' }, plage, repere),
      el('span', { classe: 'md-max', texte: texteTemperature(j.max) }));
  });
  return carte(`Prévisions sur ${lignes.length} jour${lignes.length > 1 ? 's' : ''}`, el('ul', { classe: 'md-jours' }, lignes));
}

function contenuMeteo(m, { iconeMeteo, libelle }, reessayer) {
  const disponible = Number.isFinite(m.temperature);
  const alertes = Array.isArray(m.vigilance) ? m.vigilance : [];
  const lieuVigilance = typeof m.vigilanceLieu === 'string' && m.vigilanceLieu.trim() ? m.vigilanceLieu : 'Paris';
  const ressenti = Number.isFinite(m.ressenti) ? `Ressenti ${texteTemperature(m.ressenti)}` : null;
  const elRessenti = () => ressenti ? el('span', { classe: 'md-ressenti', texte: ressenti }) : null;
  const entete = el('header', { classe: 'md-entete' },
    el('h2', { classe: 'md-ville', texte: m.ville }),
    disponible ? el('div', { classe: 'md-temp', texte: texteTemperature(m.temperature) }) : null,
    el('div', { classe: 'md-cond', texte: disponible ? libelle(m.code) : 'Prévisions indisponibles' }),
    elRessenti(),
    Number.isFinite(m.max) && Number.isFinite(m.min) ? el('div', { classe: 'md-maxmin',
      texte: `Max ${texteTemperature(m.max)} · Min ${texteTemperature(m.min)}` }) : null,
    alertes.length ? el('div', { classe: 'md-vigilances' },
      el('h3', { texte: 'Météo-France · ' + lieuVigilance }), ...alertes.map((a) => bandeauVigilance(a))) : null,
    !Array.isArray(m.vigilance) ? el('p', { classe: 'md-source' },
      'Vigilance Météo-France non affichée ici · ', lien(URL_VIGILANCE, 'Consulter la page officielle de vigilance')) : null);
  const rappel = disponible ? el('div', { classe: 'md-rappel', 'aria-hidden': 'true' },
    el('p', {}, `Maintenant ${texteTemperature(m.temperature)}`, elRessenti())) : null;
  const heures = m.prochaines?.length ? m.prochaines : Array.isArray(m.heures) ? m.heures : [];
  const prevision = carteHeures(m, heures, iconeMeteo, libelle);
  const mesures = disponible ? cartesMesures(m) : null;
  return { entete, rappel, mesures, bandeau: prevision?.bandeau, noeuds: [
    rappel, entete, prevision?.carte, carteJours(m, iconeMeteo, libelle),
    mesures ?? (reessayer ? boutonReessai(reessayer) : null),
    disponible ? el('p', { classe: 'md-source' }, lien(URL_PREVISIONS, 'Données Open-Meteo'), ' (Météo-France)') : null,
  ] };
}

const boutonReessai = (reessayer) => el('button', { type: 'button', classe: 'md-reessayer', texte: 'Réessayer', onclick: reessayer });

export function ouvrirDetailMeteo(m, options) {
  const { ciel, depuis, lire, lireAir, autorise = () => true } = options;
  if (!autorise()) return null;
  if (restaurerFenetre('meteo')) return document.getElementById('meteo-detail');
  const existante = document.getElementById('meteo-detail');
  if (existante) {
    // Une demande pendant la fermeture est rejouée une fois la fenêtre partie.
    if (!existante.open || animationsFinies(existante).length) apresFermeture(existante, () => ouvrirDetailMeteo(m, options));
    return existante;
  }
  const annulation = new AbortController();
  const defile = el('div', { classe: 'md-defile', tabindex: 0, role: 'region', 'aria-label': 'Prévisions météo' });
  defile.addEventListener('keydown', defilerPrevisions);
  const barre = el('header', { classe: 'detail-entete meteo-barre' });
  const fond = el('dialog', { id: 'meteo-detail', classe: 'meteo-detail', 'aria-label': 'Météo' }, barre, defile);
  fond.dataset.ciel = 'nuit';
  if (depuis) {
    const r = depuis.getBoundingClientRect();
    fond.style.setProperty('--origine', `${Math.round(r.left + r.width / 2)}px ${Math.round(r.top + r.height / 2)}px`);
  }
  let observer, contenu;
  function actualiserRappel() {
    if (contenu?.rappel) contenu.rappel.dataset.visible = String(defile.scrollTop >= contenu.entete.offsetHeight);
  }
  defile.addEventListener('scroll', actualiserRappel, { passive: true });

  function remplir(...noeuds) {
    const focusPerdu = defile.contains(document.activeElement) && defile !== document.activeElement;
    defile.replaceChildren(...noeuds.filter(Boolean));
    if (focusPerdu && fond.open) defile.focus({ preventScroll: true });
    defile.scrollTop = 0;
  }
  function afficher(meteo) {
    contenu = contenuMeteo(meteo, options, lire ? charger : null);
    fond.dataset.ciel = ciel(meteo.code, meteo.jour);
    fond.setAttribute('aria-label', 'Météo de ' + meteo.ville);
    remplir(...contenu.noeuds);
    actualiserRappel();
    const mesures = contenu.mesures;
    if (mesures && lireAir) void lireAir(annulation.signal).then(donnees => {
      if (contenu?.mesures !== mesures || annulation.signal.aborted || !autorise() || donnees?.ville !== meteo.ville) return;
      const carte = carteQualiteAir(donnees.indice);
      if (carte) mesures.append(carte);
    }).catch(() => { /* La carte reste absente en cas de panne. */ });
    const bandeau = contenu.bandeau;
    if (bandeau) {
      const aligner = () => {
        const parRangee = Math.max(1, Math.floor((bandeau.clientWidth || 520) / 44));
        const rangees = Math.ceil(bandeau.childElementCount / parRangee);
        bandeau.style.setProperty('--colonnes', String(Math.ceil(bandeau.childElementCount / rangees)));
      };
      aligner();
      observer = new ResizeObserver(aligner);
      observer.observe(bandeau);
    }
  }

  let enCours = false;
  async function charger() {
    if (enCours || annulation.signal.aborted || !autorise()) return fond;
    enCours = true;
    observer?.disconnect();
    contenu = null;
    remplir(el('p', { classe: 'md-etat', role: 'status', texte: 'Chargement des prévisions…' }));
    try {
      const meteo = await lire(annulation.signal);
      if (!annulation.signal.aborted && autorise()) afficher(meteo);
    } catch {
      if (!annulation.signal.aborted && autorise()) remplir(el('div', { classe: 'md-etat' },
        el('p', { role: 'status', texte: 'Prévisions indisponibles.' }), boutonReessai(charger)));
    } finally {
      enCours = false;
      if (!annulation.signal.aborted && !autorise() && fond.open) fond.close();
    }
    return fond;
  }
  document.body.append(fond);
  fond.addEventListener('close', () => { annulation.abort(); observer?.disconnect(); fond.remove(); }, { once: true });
  equiperFenetre(fond, barre, { id: 'meteo', titre: 'Météo', source: depuis, autorise,
    privee: document.body.classList.contains('page-privee'),
    surVisibilite: (visible) => document.body.classList.toggle('meteo-ouverte',
      visible || Boolean(document.querySelector('#meteo-detail[open]'))) });
  if (lire) return charger();
  afficher(m);
  return fond;
}
