// Pastilles d'état façon notification iOS sur les icônes Freebox, NetGear et HP : verte = répond, rouge = ne répond pas.
// Visibles seulement avec une session ouverte (l'état du réseau local est une donnée privée).
import { el, jsonGet } from './dom.js';

const APPAREILS = ['freebox', 'netgear', 'hp'];
const etats = new Map();
let minuteur = null, generation = 0;

export function poserPastilles() {
  for (const id of APPAREILS) {
    // Sur l'accueil et dans la bibliothèque d'apps (repère data-biblio-app).
    for (const noeud of document.querySelectorAll(`.element[data-type="app"][data-id="${id}"], [data-biblio-app="${id}"]`)) {
      const tuile = noeud.querySelector(':scope > .tuile');
      if (!tuile) continue;
      tuile.querySelector('.badge-etat')?.remove();
      const etat = etats.get(id);
      if (!etat) continue;
      tuile.append(el('i', { classe: 'badge-etat ' + (etat === 'ok' ? 'vert' : 'rouge'), role: 'img', 'aria-label': etat === 'ok' ? 'répond' : 'ne répond pas' }));
    }
  }
}
addEventListener('bibliotheque-rendue', () => { if (etats.size) poserPastilles(); });

async function lire(courante) {
  await Promise.all(APPAREILS.map(async (id) => {
    const donnees = await jsonGet('/admin/api/prive/appareil/' + id).catch(() => null);
    if (courante !== generation) return;
    if (donnees) etats.set(id, donnees.etat === 'ok' ? 'ok' : 'hors');
    else etats.delete(id);
  }));
  if (courante === generation) poserPastilles();
}

// À appeler après chaque rendu : actif seulement quand `actif` est vrai (session ouverte).
export function actualiserPastilles(actif) {
  const courante = ++generation;
  clearInterval(minuteur); minuteur = null;
  if (!actif) { etats.clear(); poserPastilles(); return; }
  poserPastilles(); lire(courante);
  minuteur = setInterval(() => lire(courante), 60_000);
}
