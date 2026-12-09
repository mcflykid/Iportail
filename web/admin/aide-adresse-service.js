import { el } from '/app/dom.js';

export const GUIDE_ADRESSE_SERVICE = 'https://github.com/mcflykid/Iportail/blob/main/docs/debutant.md#donner-ladresse-dun-service';
const FEUILLE = '/admin/app/aide-adresse-service.css';

// Aide de la fenêtre « Adresse du service » : quelle adresse donner, comment l’autoriser, pourquoi ressaisir les clés.
// `variableOrigines` vient du serveur (ex. SONARR_URL_ORIGINES) ; `avecCles` : le service a des clés qui seront redemandées.
// Texte seulement (nœuds texte) : rien de ce qui est saisi n’entre ici.
export function aideAdresseService({ variableOrigines, avecCles }) {
  if (!document.querySelector(`link[href="${FEUILLE}"]`)) document.head.append(el('link', { rel: 'stylesheet', href: FEUILLE }));
  const code = (texte) => el('code', { texte });
  return el('div', { classe: 'ios-acces-aide', role: 'note' },
    el('p', {}, el('strong', { texte: 'Même réseau Docker qu’Iportail ?' }), ' Donnez l’adresse du conteneur avec son port interne : ', code('http://nom-du-conteneur:port'), '.'),
    el('p', {}, el('strong', { texte: 'Nouvelle adresse ?' }), ' Le serveur doit l’autoriser : ajoutez son origine (protocole, nom et port) à ',
      code(variableOrigines ?? 'NOM_URL_ORIGINES'), ' dans ', code('iportail.env'), ', puis relancez Iportail.'),
    avecCles ? el('p', {}, el('strong', { texte: 'Clés à ressaisir.' }),
      ' Si l’adresse change de serveur, l’ancienne clé ne doit pas lui être envoyée sans votre accord : ressaisissez-la ci-dessous. Ainsi, une session volée ne peut pas rediriger vos clés vers un autre serveur.') : null,
    el('a', { href: GUIDE_ADRESSE_SERVICE, target: '_blank', rel: 'noopener noreferrer', texte: 'Voir le guide pas à pas',
      'aria-label': 'Voir le guide pas à pas pour l’adresse d’un service (nouvel onglet)' }));
}
