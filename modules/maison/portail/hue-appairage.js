import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

// Le pont accepte un appairage dans les 30 secondes qui suivent l'appui sur son bouton : on essaie un peu plus longtemps.
export const DUREE_MAX = 60_000;
export const INTERVALLE = 2000;

// Section « Pont Hue » des réglages de Maison : explique le geste, tente l'appairage pendant un temps borné.
export function vueAppairageHue({ apres = () => {} } = {}) {
  const aide = el('p', { id: 'maison-hue-aide', classe: 'maison-feuille-note',
    texte: 'Appuyez sur le gros bouton rond du pont Hue, puis lancez l’appairage dans les 30 secondes. La clé reçue est rangée dans le coffre et n’est jamais affichée.' });
  const etat = el('p', { classe: 'maison-feuille-note', role: 'status', 'aria-live': 'polite' });
  const bouton = el('button', { type: 'button', classe: 'maison-action', 'aria-describedby': 'maison-hue-aide',
    title: 'Appuyez d’abord sur le bouton du pont', texte: 'Appairer le pont Hue' });
  const noeud = el('section', {}, el('h2', { texte: 'Pont Hue' }), aide, el('div', { classe: 'maison-feuille-actions' }, etat, bouton));
  let generation = 0, minuteur, enCours = false;

  function fin(message) {
    clearTimeout(minuteur);
    enCours = false;
    etat.textContent = message;
    bouton.disabled = false;
  }
  async function essayer(debut) {
    let r;
    try { r = await api('prive/hue/appairer', { method: 'POST' }); }
    catch { r = { ok: false, statut: 0 }; }
    // Résultat tardif d'une tentative terminée ou d'une feuille fermée : rien n'est reprogrammé.
    if (debut !== generation || !enCours || !noeud.isConnected) return;
    if (r.statut === 400) return fin('L’adresse du pont Hue n’est pas renseignée dans les accès privés.');
    if (r.statut === 429) return fin('Trop de tentatives. Patientez quelques minutes avant de réessayer.');
    if (!r.ok) return fin('Le pont Hue ne répond pas, ou a refusé la demande. Vérifiez qu’il est joignable.');
    if (r.donnees?.etat === 'ok') { fin('Pont appairé. Les lumières vont apparaître.'); apres(); return; }
    if (Date.now() - debut > DUREE_MAX) return fin('Le bouton du pont n’a pas été pressé à temps. Relancez l’appairage après avoir appuyé dessus.');
    etat.textContent = 'En attente : appuyez sur le bouton du pont Hue…';
    minuteur = setTimeout(() => void essayer(debut), INTERVALLE);
  }
  // Le clic ne peut venir que d'un nœud monté ; la garde d'`essayer` ne protège que des réponses arrivant après la fermeture.
  bouton.addEventListener('click', () => {
    if (enCours) return;
    enCours = true;
    bouton.disabled = true;
    etat.textContent = 'Recherche du pont…';
    generation = Date.now();
    void essayer(generation);
  });
  return noeud;
}
