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
    const resultat = await api(action ? ROUTE + '/' + action : ROUTE, { method: action ? 'POST' : 'GET', corps });
    verifier.disabled = false;
    if (!resultat.ok) {
      statut.textContent = resultat.statut === 401 ? 'Connectez-vous pour consulter les accès.'
        : 'Accès et échéances indisponibles.';
    } else {
      const { acces } = resultat.donnees;
      liste.replaceChildren(groupe('Accès suivis', acces.map(({ nom, etat, echeance, action: indication }) => {
        const date = echeance ? ' · ' + DATE.format(new Date(echeance)) : '';
        return rangee({ titre: nom, sousTitre: ETATS[etat] + date, classe: 'ios-ligne-echeance',
          controle: el('span', { classe: 'ios-sous', texte: indication }) });
      })));
      statut.textContent = action === 'verifier' ? 'Vérification terminée.' : '';
    }
  }

  const panneau = el('div', {}, groupe(null, [verifier]), statut, liste);
  void charger();
  return panneau;
}
