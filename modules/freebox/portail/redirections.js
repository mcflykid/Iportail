import { el } from '/app/socle.js';

const ligne = (libelle, valeur) => valeur == null ? null : el('div', {}, el('dt', { texte: libelle }), el('dd', { texte: String(valeur) }));
const etat = actif => actif === true ? 'Actif' : actif === false ? 'Désactivé' : 'Non relevé';
const plage = (debut, fin) => fin > debut ? debut + '–' + fin : debut;
const plageLocale = ({ local, debut, fin }) => {
  const dernier = local + fin - debut;
  return plage(local, dernier <= 65535 ? dernier : null);
};

function regles(titre, valeurs, id, lignes) {
  const entete = el('h3', { texte: titre });
  if (!valeurs?.length) return el('section', {}, entete, el('p', { classe: 'freebox-vide', texte: 'Aucune règle relevée.' }));
  const choix = el('select', { id }, ...valeurs.map((r, i) => el('option', {
    value: i, texte: r.protocole + ' · ' + plage(r.externe ?? r.debut, r.fin),
  })));
  const fiche = el('dl', { 'aria-live': 'polite' });
  function afficher() { fiche.replaceChildren(...lignes(valeurs[Number(choix.value)]).filter(Boolean)); }
  choix.addEventListener('change', afficher);
  afficher();
  return el('section', {}, entete, el('label', { for: id, texte: 'Règle' }), choix, fiche);
}

export function vueRedirections({ redirections, dmz, upnp } = {}) {
  const etats = el('div', { classe: 'freebox-etats-reseau' },
    el('section', {}, el('h3', { texte: 'DMZ' }), el('dl', {}, ligne('État', etat(dmz?.actif)), ligne('Destination', dmz?.destination))),
    el('section', {}, el('h3', { texte: 'UPnP IGD' }), el('dl', {}, ligne('État', etat(upnp?.actif)), ligne('Version', upnp?.version))));
  return el('div', { classe: 'freebox-redirections' }, etats,
    regles('Redirections manuelles', redirections, 'freebox-regle-nat', r => [
      ligne('Protocole', r.protocole), ligne('Port WAN', plage(r.debut, r.fin)), ligne('Port LAN', plageLocale(r)),
      ligne('IP source', r.source === '0.0.0.0' ? 'Toutes' : r.source), ligne('Destination', r.destination),
      ligne('État', etat(r.active)), ligne('Commentaire', r.commentaire),
    ]),
    regles('Règles UPnP actives', upnp?.regles, 'freebox-regle-upnp', r => [
      ligne('Protocole', r.protocole), ligne('Port WAN', r.externe), ligne('Port LAN', r.local),
      ligne('IP source', r.source), ligne('Destination', r.destination), ligne('Description', r.description),
      ligne('Temps restant', r.restant == null ? null : r.restant === 0 ? 'Sans limite' : r.restant + ' s'),
    ]));
}
