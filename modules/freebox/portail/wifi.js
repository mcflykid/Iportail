import { el } from '/app/dom.js';
import { debit } from './freebox-resume.js';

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

function carteRadio(carte) {
  const canal = Number.isFinite(carte.canal) ? String(carte.canal) + (carte.secondaire > 0 ? ' / ' + carte.secondaire : '') : '—';
  return el('article', { classe: 'freebox-radio' }, el('h3', { texte: titre(carte) }),
    el('dl', {}, ligne('État', carte.etat ?? '—'), carte.normes ? ligne('Normes activées', carte.normes) : null,
      ligne('Canal', canal), ligne('Largeur', nombre(carte.largeur, ' MHz')),
      ligne('Occupation du canal', nombre(carte.occupation, ' %')), ligne('Stations', nombre(carte.total))));
}

function signal(niveau) {
  if (!Number.isFinite(niveau)) return '—';
  const barres = [-85, -75, -65, -55].map(seuil => el('i', { 'data-remplie': niveau >= seuil ? '' : undefined }));
  return el('span', { classe: 'freebox-signal' }, el('span', { 'aria-hidden': 'true' }, ...barres), nombre(niveau, ' dB'));
}

export function creerVueWifi() {
  let selection;
  return function afficher(cartes, message) {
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
    const radios = el('div', { classe: 'freebox-radios', role: 'group', 'aria-label': 'Cartes Wi-Fi' }, ...cartes.map(carteRadio));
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
        ['Signal', signal(s.signal)], ['Type', s.type], ['Compatibilité', s.compatibilite],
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
  };
}
