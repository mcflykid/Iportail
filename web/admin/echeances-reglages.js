import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { groupe, rangee } from './composants-ios.js';

const ROUTE = 'prive/echeances';
const ETATS = { ok: 'Valide', bientot: 'À renouveler', expire: 'Expiré ou refusé', inconnu: 'Inconnu' };
const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });

export function reglagesEcheances() {
  const liste = el('div');
  const statut = el('p', { classe: 'ios-pied', role: 'status' });
  const verifier = rangee({ titre: 'Revérifier maintenant', accent: true, desactive: true, onclick: () => charger('verifier') });

  async function charger(action, corps) {
    verifier.disabled = true;
    statut.textContent = action === 'verifier' ? 'Vérification en cours…' : 'Chargement…';
    statut.classList.add('indicateur-chargement');
    const resultat = await api(action ? ROUTE + '/' + action : ROUTE, { method: action ? 'POST' : 'GET', corps });
    verifier.disabled = false;
    statut.classList.remove('indicateur-chargement');
    if (!resultat.ok) {
      statut.textContent = resultat.statut === 401 ? 'Connectez-vous pour consulter les accès.'
        : 'Accès et échéances indisponibles.';
    } else {
      const { acces } = resultat.donnees;
      // Page vide : on dit ce qu’elle surveillera, plutôt qu’un titre sans rien dessous.
      liste.replaceChildren(groupe('Accès suivis', acces.length ? acces.map(({ nom, etat, echeance, action: indication }) => {
        const date = echeance ? ' · ' + DATE.format(new Date(echeance)) : '';
        return rangee({ titre: nom, sousTitre: ETATS[etat] + date, classe: 'ios-ligne-echeance',
          controle: el('span', { classe: 'ios-sous', texte: indication }) });
      }) : [rangee({ titre: 'Aucun accès suivi pour l’instant' })],
      acces.length ? null : 'Quand vous reliez un service dont la clé ou le certificat expire (console de jeu, certificat HTTPS…), il apparaît ici avec sa date.'));
      statut.textContent = action === 'verifier' ? 'Vérification terminée.' : '';
    }
  }

  const panneau = el('div', {}, liste, groupe(null, [verifier], 'Iportail vérifie aussi ces accès tout seul, chaque jour.'), statut);
  void charger();
  return panneau;
}
