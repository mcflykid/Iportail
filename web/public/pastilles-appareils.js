import { CADENCES } from './cadences-sources.js';
import { surveillerSource } from './rafraichissement.js';
// Pastilles des appareils associés aux icônes dans Réglages.
// Visibles seulement avec une session ouverte (l'état du réseau local est une donnée privée).
import { el } from './dom.js';

const etats = new Map();
let abonnements = null, generation = 0, associations = [], signature = '';

export function poserPastilles() {
  for (const pastille of document.querySelectorAll('.app > .tuile > .badge-etat')) pastille.remove();
  for (const [source, id] of associations) {
    // Sur l'accueil et dans la bibliothèque d'apps (repère data-biblio-app).
    for (const noeud of document.querySelectorAll(`.element[data-type="app"][data-id="${CSS.escape(id)}"], [data-biblio-app="${CSS.escape(id)}"]`)) {
      const tuile = noeud.querySelector(':scope > .tuile');
      if (!tuile) continue;
      const etat = etats.get(source);
      if (!etat) continue;
      tuile.append(el('i', { classe: 'badge-etat ' + (etat === 'ok' ? 'vert' : 'rouge'), role: 'img',
        'aria-label': etat === 'ok' ? 'répond' : 'ne répond pas', texte: etat === 'ok' ? null : '!' }));
    }
  }
}
addEventListener('bibliotheque-rendue', () => { if (etats.size) poserPastilles(); });

// À appeler après chaque rendu : actif seulement quand `actif` est vrai (session ouverte).
export function actualiserPastilles(actif, choix = {}) {
  const nouveauxLiens = actif ? Object.entries(choix).sort(([a], [b]) => a.localeCompare(b)) : [];
  const prochaineSignature = JSON.stringify(nouveauxLiens);
  // Un changement de page redessine les pastilles à partir du cache. Il ne relance pas les sondes.
  if (prochaineSignature === signature) { poserPastilles(); return; }
  signature = prochaineSignature;
  const courante = ++generation;
  associations = nouveauxLiens;
  etats.clear();
  for (const arreter of abonnements ?? []) arreter();
  poserPastilles();
  abonnements = associations.map(([source]) => surveillerSource(document.body,
    '/admin/api/prive/appareil/' + encodeURIComponent(source), async (lire) => {
      const donnees = await lire().catch(() => null);
      if (courante !== generation) return;
      if (['ok', 'hors-ligne'].includes(donnees?.etat)) etats.set(source, donnees.etat === 'ok' ? 'ok' : 'hors');
      else etats.delete(source);
      poserPastilles();
    }, { global: true, intervalle: CADENCES.pastilles }));
}
