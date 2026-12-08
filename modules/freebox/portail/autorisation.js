import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

// La Freebox laisse deux minutes pour valider la demande sur son écran (le serveur oublie la demande ensuite).
export const DUREE_MAX = 120_000;
export const INTERVALLE = 3000;

const AIDE = 'Iportail demande l’accès à la Freebox. Quand le message apparaît sur l’écran de la box, appuyez sur la flèche de droite puis sur OK. Aucun mot de passe n’est saisi ici : la clé reçue est rangée dans le coffre.';

// Parcours « Autoriser la Freebox » : état en attente, accordé, refusé ou expiré. Rendu par nœuds texte uniquement.
export function vueAutorisation({ apres = () => {} } = {}) {
  const aide = el('p', { id: 'freebox-autorisation-aide', classe: 'freebox-vide', texte: AIDE });
  const etat = el('p', { classe: 'freebox-autorisation-etat', role: 'status', 'aria-live': 'polite' });
  const bouton = el('button', { type: 'button', classe: 'freebox-autoriser', 'aria-describedby': 'freebox-autorisation-aide',
    title: 'Demander l’autorisation à la Freebox', texte: 'Autoriser la Freebox' });
  const noeud = el('section', { classe: 'freebox-autorisation', 'aria-label': 'Autorisation de la Freebox' },
    el('p', { texte: 'Iportail n’a pas encore accès à la Freebox, ou l’accès a été retiré.' }), aide, bouton, etat);
  let debut = 0, minuteur;

  function fin(message, relancer = true) {
    clearTimeout(minuteur);
    etat.textContent = message;
    bouton.disabled = false;
    bouton.hidden = !relancer;
  }
  async function suivre(generation) {
    const r = await api('prive/freebox/autoriser', { method: 'POST' });
    if (generation !== debut || !noeud.isConnected) return;
    if (r.statut === 400) return fin('L’adresse de la Freebox n’est pas renseignée dans les accès privés.');
    if (r.statut === 429) return fin('Trop de tentatives. Patientez quelques minutes avant de réessayer.');
    if (!r.ok) return fin('La Freebox ne répond pas. Vérifiez qu’elle est joignable, puis réessayez.');
    const e = r.donnees?.etat;
    if (e === 'accorde') { fin('Autorisation accordée. Lecture de la Freebox en cours…', false); apres(); return; }
    if (e === 'refuse') return fin('Demande refusée sur la Freebox. Vous pouvez la relancer.');
    if (Date.now() - generation > DUREE_MAX) return fin('La demande a expiré. Relancez-la, puis validez plus vite sur la Freebox.');
    etat.textContent = 'En attente : validez la demande sur l’écran de la Freebox…';
    minuteur = setTimeout(() => void suivre(generation), INTERVALLE);
  }
  bouton.addEventListener('click', () => {
    bouton.disabled = true;
    etat.textContent = 'Demande envoyée à la Freebox…';
    debut = Date.now();
    void suivre(debut);
  });
  return noeud;
}
