import { el, messageDockerNonConfiguree, sansDonnees } from './dom.js';
import { surveillerSource } from './rafraichissement.js';

// ---------- Widgets alimentés par /api/widget/<nom> ----------
// Charge les données, redessine à chaque réponse, affiche un message sobre en cas d'échec.
export function vivant(noeud, chemin, dessiner) {
  surveillerSource(noeud, chemin, async (lire) => {
    try { dessiner(await lire()); noeud.classList.remove('hors-ligne'); sansDonnees(noeud, false); retablirLienDocker(noeud); }
    catch (e) {
      // Premier chargement encore en cours côté serveur (#529) : l'état « Chargement… » reste affiché, sans alerte.
      if (e?.preparation && !('donneesRecues' in noeud.dataset)) return;
      if (e?.nonConfiguree === 'docker' && !('donneesRecues' in noeud.dataset)) {
        const message = noeud.querySelector(':scope > .widget-indisponible') ?? noeud.appendChild(el('div', { classe: 'widget-indisponible' }));
        noeud.classList.add('sans-donnees');
        signalerDockerNonConfigure(noeud, message, 'widget-docker-message');
        return;
      }
      noeud.classList.add('hors-ligne'); sansDonnees(noeud, true);
    }
  });
}

// Docker non raccordé : le widget dit quoi faire au lieu de rester vide. La carte cesse d’être un lien tant que le message
// porte son propre lien vers le guide (pas de lien dans un lien).
export function signalerDockerNonConfigure(noeud, conteneur, classe) {
  if ('donneesRecues' in noeud.dataset) return false;
  // Déjà affiché : ne pas recréer le lien à chaque relève, le focus clavier y reste.
  if (!conteneur.querySelector('.docker-non-configure')) conteneur.replaceChildren(messageDockerNonConfiguree(classe));
  if (!('lienSuspendu' in noeud.dataset)) {
    noeud.dataset.lienSuspendu = JSON.stringify([noeud.getAttribute('role'), noeud.getAttribute('tabindex')]);
  }
  noeud.removeAttribute('role');
  noeud.removeAttribute('tabindex');
  return true;
}
// Docker raccordé depuis (portail redémarré sans recharger la page) : la carte redevient un lien.
export function retablirLienDocker(noeud) {
  if (!noeud || !('lienSuspendu' in noeud.dataset)) return;
  const [role, tabindex] = JSON.parse(noeud.dataset.lienSuspendu);
  delete noeud.dataset.lienSuspendu;
  if (role !== null) noeud.setAttribute('role', role);
  if (tabindex !== null) noeud.setAttribute('tabindex', tabindex);
}
