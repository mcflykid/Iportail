import { el } from './dom.js';

// Feuille de style chargée à la demande (fiche #889) : un seul <link> par adresse, et une promesse tenue au chargement.
// Seule fonction du socle pour cela : une app charge ainsi portail/<id>.css, un composant sa propre feuille.
const feuillesEnCours = new Map();
export function chargerFeuille(href) {
  if (feuillesEnCours.has(href)) return feuillesEnCours.get(href);
  let lien = document.querySelector(`link[href="${href}"]`);
  if (lien?.sheet) return Promise.resolve();
  lien ??= el('link', { rel: 'stylesheet', href });
  const attente = new Promise((resolve, reject) => {
    lien.addEventListener('load', resolve, { once: true });
    lien.addEventListener('error', () => { lien.remove(); reject(new Error('Feuille de style indisponible')); }, { once: true });
    if (!lien.isConnected) document.head.append(lien);
  }).finally(() => feuillesEnCours.delete(href));
  feuillesEnCours.set(href, attente);
  return attente;
}

// Même adresse que la feuille déclarée pour le widget, y compris si l’app est ouverte en premier.
export const chargerFeuilleModule = (id) => chargerFeuille(`/app/modules/${id}/${id}.css`);
