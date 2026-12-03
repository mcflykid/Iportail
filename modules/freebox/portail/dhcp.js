import { el } from '/app/dom.js';

const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
const date = v => Number.isFinite(v) ? dates.format(new Date(v * 1000)) : null;
const ouiNon = v => typeof v === 'boolean' ? (v ? 'Oui' : 'Non') : null;

function restant(v) {
  if (!Number.isFinite(v)) return null;
  if (v < 60) return v + ' s';
  const minutes = Math.floor(v / 60);
  if (minutes < 60) return minutes + ' min';
  return Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';
}

const ligne = (libelle, valeur) => valeur == null ? null : el('div', {}, el('dt', { texte: libelle }), el('dd', { texte: valeur }));

function listeBaux(titre, baux, id) {
  const choix = el('select', { id }, ...baux.map((bail, i) =>
    el('option', { value: i, texte: bail.nom ? bail.nom + ' · ' + bail.ip : bail.ip })));
  const fiche = el('dl', { 'aria-live': 'polite' });
  function afficher() {
    const bail = baux[Number(choix.value)];
    fiche.replaceChildren(...[
      ligne('Adresse IP', bail.ip), ligne('Type d’appareil', bail.type), ligne('Bail statique', ouiNon(bail.fixe)),
      ligne('Attribution', date(bail.attribution)), ligne('Dernière actualisation', date(bail.actualisation)),
      ligne('Bail restant', restant(bail.restant)),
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
