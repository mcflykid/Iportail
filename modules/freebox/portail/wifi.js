import { typeAppareil } from './dhcp.js';
import { el, svg } from '/app/socle.js';
import { debit } from './freebox-resume.js';
import { DUREE_OCCUPATION } from './occupation.js';

const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const entiers = new Intl.NumberFormat('fr-FR');
const nombre = (v, unite = '') => Number.isFinite(v) ? nombres.format(v) + unite : '—';
const ouiNon = (v) => typeof v === 'boolean' ? (v ? 'Oui' : 'Non') : '—';

function duree(secondes) {
  if (!Number.isFinite(secondes)) return '—';
  const s = Math.floor(secondes);
  if (s < 60) return entiers.format(s) + ' s';
  if (s < 3600) return entiers.format(Math.floor(s / 60)) + ' min ' + s % 60 + ' s';
  return entiers.format(Math.floor(s / 3600)) + ' h ' + Math.floor(s % 3600 / 60) + ' min';
}

function octets(v) {
  if (!Number.isFinite(v)) return '—';
  const indice = Math.min(4, Math.floor(Math.log10(Math.max(1, v)) / 3));
  return nombre(v / 1000 ** indice, [' o', ' ko', ' Mo', ' Go', ' To'][indice]);
}

const titre = (carte) => 'Borne ' + carte.numero + (carte.bande ? ' · ' + carte.bande + ' GHz' : '');
const ligne = (libelle, valeur) => el('div', {}, el('dt', { texte: libelle }), el('dd', {}, valeur));

function canalRadio(carte) {
  return Number.isFinite(carte.canal) ? String(carte.canal) + (carte.secondaire > 0 ? ' / ' + carte.secondaire : '') : '—';
}

function carteRadio(carte, canal, occupation) {
  return el('article', { classe: 'freebox-radio' }, el('h3', { texte: titre(carte) }),
    el('dl', {}, ligne('État', carte.etat ?? '—'), carte.normes ? ligne('Normes activées', carte.normes) : null,
      ligne('Canal', canal), ligne('Largeur', nombre(carte.largeur, ' MHz')),
      ligne('Stations', nombre(carte.total))), occupation);
}

function courbeOccupation({ date, points, occupation }) {
  let precedent;
  const dessin = [], positions = [];
  for (const p of points) {
    const x = 2 + 196 * (p.date - date + DUREE_OCCUPATION) / DUREE_OCCUPATION;
    const y = 38 - 36 * p.valeur / 100;
    dessin.push((precedent != null && p.date - precedent <= 30_000 ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1));
    positions.push(svg('circle', { cx: x, cy: y, r: 1.4 }));
    precedent = p.date;
  }
  return el('figure', { classe: 'freebox-occupation-courbe' },
    el('figcaption', { texte: 'Occupation du canal, relevée par Iportail' }),
    svg('svg', { viewBox: '0 0 200 40', role: 'img', 'aria-label': 'Cinq dernières minutes, dernier relevé ' + nombre(occupation, ' %') },
      svg('path', { d: dessin.join(' '), 'vector-effect': 'non-scaling-stroke' }), ...positions));
}

function signal(niveau) {
  if (!Number.isFinite(niveau)) return '—';
  const barres = [-85, -75, -65, -55].map(seuil => el('i', { 'data-remplie': niveau >= seuil ? '' : undefined }));
  return el('span', { classe: 'freebox-signal' }, el('span', { 'aria-hidden': 'true' }, ...barres), nombre(niveau, ' dB'));
}

export function creerVueWifi() {
  let selection;
  let releves = new Map();
  const zonesOccupation = new Map();
  function actualiserOccupation(cartes) {
    releves = cartes;
    for (const [numero, { carte, canal, zone }] of zonesOccupation) {
      const r = releves.get(numero);
      canal.textContent = r?.canal != null && r.canal !== carte.canal ? String(r.canal) : canalRadio(carte);
      zone.hidden = !r;
      zone.replaceChildren(...(r ? [el('dl', {},
        Number.isFinite(r.bruit) ? ligne('Bruit', nombre(r.bruit, ' dB')) : null,
        Number.isFinite(r.occupation) ? ligne('Occupation', nombre(r.occupation, ' %')) : null),
        ...(r.points.length ? [courbeOccupation(r)] : [])] : []));
    }
  }
  function afficher(cartes, message) {
    zonesOccupation.clear();
    if (!cartes.length) return el('p', { classe: 'freebox-vide', role: 'status', texte: message || 'Aucune carte Wi-Fi relevée.' });
    const stations = new Map();
    const groupes = cartes.flatMap(carte => {
      if (!carte.stations?.length) return [];
      return [el('optgroup', { label: titre(carte) }, ...carte.stations.map((station, i) => {
        const cle = carte.numero + ':' + i;
        stations.set(cle, station);
        const nom = station.nom || 'Station ' + (i + 1);
        return el('option', { value: cle, texte: nom });
      }))];
    });
    const radios = el('div', { classe: 'freebox-radios', role: 'group', 'aria-label': 'Cartes Wi-Fi' }, ...cartes.map(carte => {
      const canal = el('span', { texte: canalRadio(carte) });
      const zone = el('div', { classe: 'freebox-occupation', hidden: true });
      zonesOccupation.set(carte.numero, { carte, canal, zone });
      return carteRadio(carte, canal, zone);
    }));
    actualiserOccupation(releves);
    const zone = el('section', { classe: 'freebox-wifi', 'aria-label': 'Wi-Fi' }, radios,
      message ? el('p', { classe: 'freebox-vide', role: 'status', texte: message }) : null);
    if (!stations.size) return zone;

    const menu = el('select', { id: 'freebox-wifi-station' }, ...groupes);
    const details = el('dl', { classe: 'freebox-station-mesures', 'aria-live': 'polite' });
    const vide = el('p', { classe: 'freebox-vide freebox-station-mesures', role: 'status', texte: 'Aucune mesure pour cette station.' });
    if (stations.has(selection)) menu.value = selection;
    function afficherStation() {
      selection = menu.value;
      const s = stations.get(selection);
      const mesures = [
        ['Signal', signal(s.signal)], ['Type', typeAppareil(s.type)], ['Compatibilité', s.compatibilite],
        ['Authentifiée', ouiNon(s.authentifie)], ['Connexion', duree(s.duree)], ['Inactivité', duree(s.inactif)],
        ['Active', ouiNon(s.actif)], ['Lien reçu', nombre(s.lienRecu, ' Mbit/s')], ['Lien émis', nombre(s.lienEmis, ' Mbit/s')],
        ['Débit descendant', debit(s.descendant)], ['Débit montant', debit(s.montant)],
        ['Volume reçu', octets(s.octetsRecus)], ['Volume émis', octets(s.octetsEmis)],
      ].filter(([, valeur]) => valeur && valeur !== '—');
      details.replaceChildren(...mesures.map(([libelle, valeur]) => ligne(libelle, valeur)));
      details.hidden = !mesures.length;
      vide.hidden = Boolean(mesures.length);
    }
    menu.addEventListener('change', afficherStation);
    afficherStation();
    zone.append(el('section', { classe: 'freebox-station' },
      el('label', { for: menu.id, texte: 'Station' }), menu, details, vide));
    return zone;
  }
  return { afficher, actualiserOccupation };
}
