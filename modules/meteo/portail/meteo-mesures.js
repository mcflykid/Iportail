import { el, temperature as enTemperature } from '/app/socle.js';
import { minutes } from './meteo-heures.js';

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const ENTIER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const SIGNE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const format = (nf, v) => nf.format(v).replace('-', '−');
const arrondir = (v) => Math.sign(v) * Math.round(Math.abs(v));
export const texteTemperature = (v, nf = ENTIER) => Number.isFinite(v) ? format(nf, enTemperature(v)) + '°' : '–';
const mesure = (v, unite) => Number.isFinite(v) ? `${NOMBRE.format(v)} ${unite}` : '–';
const note = (texte) => texte ? el('p', { classe: 'md-note', texte }) : null;

function bloc(titre, valeur, ...contenu) {
  return el('section', { classe: 'md-carte md-bloc' },
    el('h3', { classe: 'md-titre', texte: titre }),
    valeur == null ? null : el('div', { classe: 'md-valeur', texte: valeur }), ...contenu);
}

function carteUV(uv) {
  if (!Number.isFinite(uv)) return null;
  const niveau = uv < 3 ? 'Faible' : uv < 6 ? 'Modéré' : uv < 8 ? 'Élevé' : uv < 11 ? 'Très élevé' : 'Extrême';
  const repere = el('i');
  repere.style.setProperty('left', Math.min(uv / 11, 1) * 100 + '%');
  const graduations = [0, 3, 6, 8, 11].map((valeur) => {
    const graduation = el('span', { texte: valeur === 11 ? '11+' : valeur });
    if (valeur < 11) graduation.style.setProperty('left', valeur / 11 * 100 + '%');
    return graduation;
  });
  return bloc('Indice UV · Maximum du jour', NOMBRE.format(uv), note(niveau),
    el('div', { classe: 'md-uv', 'aria-hidden': 'true' }, repere),
    el('p', { classe: 'md-uv-graduations', 'aria-hidden': 'true' }, graduations));
}

function carteVent(d) {
  const direction = d.directionVent;
  const cardinal = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(direction / 45) % 8];
  return bloc('Vent à 10 m', mesure(d.vent, 'km/h'),
    note(Number.isFinite(d.rafales) ? `Rafales ${mesure(d.rafales, 'km/h')}` : null),
    note(Number.isFinite(direction) ? `Direction ${cardinal} · ${direction}°` : null));
}

function cartePression(d) {
  if (!Number.isFinite(d.pression)) return null;
  const delta = d.tendancePression;
  const tendance = delta === 0 ? 'Stable' : Number.isFinite(delta) ? format(SIGNE, delta) + ' hPa' : null;
  return bloc('Pression à la surface', mesure(d.pression, 'hPa'), note(tendance ? `${tendance} sur 3 h` : null));
}

function carteSoleil(d) {
  const debut = minutes(d.lever), fin = minutes(d.coucher);
  const duree = debut === null || fin === null ? null : d.dureeJour ?? (fin > debut ? fin - debut : null);
  const evenement = (texte, heure, valide) => el('span', {}, texte, el('strong', { texte: valide === null ? '–' : heure }));
  return bloc('Soleil', null, el('div', { classe: 'md-soleil' },
    evenement('Lever', d.lever, debut), evenement('Coucher', d.coucher, fin)),
  note(duree === null ? null : `Durée du jour ${Math.floor(duree / 60)} h ${String(duree % 60).padStart(2, '0')}`));
}

function cartePrecipitations(p) {
  if (!p) return null;
  const { ecoulees, prevues, prochaine } = p;
  return bloc('Précipitations', null,
    note(Number.isFinite(ecoulees) ? `${mesure(ecoulees, 'mm')} écoulés depuis minuit (estimation)` : 'Cumul indisponible'),
    note(Number.isFinite(prevues) ? `${mesure(prevues, 'mm')} prévus d’ici minuit, heure en cours incluse` : 'Cumul prévu indisponible'),
    note(prochaine ? `Prochaine heure à ≥ 1 mm/h · ${prochaine.debut === prochaine.fin ? `jusqu’à ${prochaine.fin}`
      : `${prochaine.debut} – ${prochaine.fin}`} (${mesure(prochaine.mm, 'mm')})` : null));
}

export function carteQualiteAir(indice) {
  if (!Number.isFinite(indice) || indice < 0) return null;
  const niveaux = ['Bonne', 'Assez bonne', 'Moyenne', 'Mauvaise', 'Très mauvaise', 'Extrêmement mauvaise'];
  const niveau = niveaux[Math.min(5, Math.max(0, Math.ceil(indice / 20) - 1))];
  return bloc('Qualité de l’air', niveau, note(`Indice européen ${NOMBRE.format(indice)}`),
    note('Estimation · Copernicus CAMS et Open-Meteo'));
}

export function cartesMesures(m) {
  const d = m.details ?? {};
  const ecart = Number.isFinite(m.ressenti)
    ? format(SIGNE, arrondir(enTemperature(m.ressenti)) - arrondir(enTemperature(m.temperature))) + '°' : null;
  return el('div', { classe: 'md-blocs' },
    bloc('Ressenti', texteTemperature(m.ressenti), note(`Température réelle ${texteTemperature(m.temperature)}${ecart === null ? '' : ` · Écart ${ecart}`}`)),
    cartePrecipitations(d.precipitations),
    carteVent(d),
    bloc('Humidité', mesure(d.humidite, '%'), note(Number.isFinite(d.pointRosee) ? `Point de rosée ${texteTemperature(d.pointRosee, NOMBRE)}` : null)),
    carteUV(d.uv),
    cartePression(d),
    carteSoleil(d),
    Number.isFinite(d.visibilite) ? bloc('Visibilité', mesure(d.visibilite, 'km'), note('Portée estimée')) : null);
}
