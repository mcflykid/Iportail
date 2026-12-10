import { el } from '/app/socle.js';

const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
const date = v => Number.isFinite(v) ? dates.format(new Date(v * 1000)) : null;
const ouiNon = v => typeof v === 'boolean' ? (v ? 'Oui' : 'Non') : null;

// Valeurs de `host_type` de Freebox OS.
const TYPES = {
  workstation: 'Ordinateur', laptop: 'Ordinateur portable', smartphone: 'Téléphone', tablet: 'Tablette', printer: 'Imprimante',
  vg_console: 'Console de jeux', television: 'Téléviseur', nas: 'NAS', ip_camera: 'Caméra', ip_phone: 'Téléphone IP',
  freebox_player: 'Freebox Player', freebox_hd: 'Freebox Player', freebox_crystal: 'Freebox Player', freebox_mini: 'Freebox Player',
  freebox_one: 'Freebox Player', freebox_pop: 'Freebox Player', freebox_delta: 'Freebox', freebox_wifi: 'Répéteur Freebox',
  networking_device: 'Équipement réseau', multimedia_device: 'Appareil multimédia', car: 'Voiture', other: 'Autre appareil',
};
export const typeAppareil = (v) => v ? (Object.hasOwn(TYPES, v) ? TYPES[v] : 'Autre appareil') : null;

function restant(v) {
  if (!Number.isFinite(v)) return null;
  if (v < 60) return v + ' s';
  const minutes = Math.floor(v / 60);
  if (minutes < 60) return minutes + ' min';
  return Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';
}

const ligne = (libelle, valeur, classe) => valeur == null ? null : el('div', {}, el('dt', { texte: libelle }), el('dd', { classe, texte: valeur }));

function listeBaux(titre, baux, id) {
  const choix = el('select', { id }, ...baux.map((bail, i) =>
    el('option', { value: i, texte: bail.nom ? bail.nom + ' · ' + bail.ip : bail.ip })));
  const fiche = el('dl', { 'aria-live': 'polite' });
  function afficher() {
    const bail = baux[Number(choix.value)];
    fiche.replaceChildren(...[
      ligne('Adresse IP', bail.ip), ligne('Type d’appareil', typeAppareil(bail.type)), ligne('Bail statique', ouiNon(bail.fixe)),
      ligne('Attribution', date(bail.attribution), 'freebox-date'), ligne('Dernière actualisation', date(bail.actualisation), 'freebox-date'),
      ligne('Bail restant', bail.fixe ? 'Permanent' : restant(bail.restant)),
    ].filter(Boolean));
  }
  choix.addEventListener('change', afficher);
  afficher();
  return el('section', {}, el('h3', { texte: titre + ' · ' + baux.length }),
    el('label', { for: id, texte: 'Choisir un appareil' }), choix, fiche);
}

export function vueDhcp(dhcp = {}) {
  const config = el('section', {}, el('h3', { texte: 'Plage DHCP' }), el('dl', {},
    ligne('Service actif', ouiNon(dhcp.actif)), ligne('Début', dhcp.debut), ligne('Fin', dhcp.fin)));
  const actifs = dhcp.baux?.length ? listeBaux('Baux actifs', dhcp.baux, 'freebox-bail-actif')
    : el('p', { classe: 'freebox-vide', role: 'status', texte: Array.isArray(dhcp.baux) ? 'Aucun bail actif.' : 'Baux actifs indisponibles.' });
  const reserves = dhcp.reservations?.length ? listeBaux('Réservations', dhcp.reservations, 'freebox-bail-reserve') : null;
  return el('div', { classe: 'freebox-dhcp' }, config, actifs, reserves);
}
