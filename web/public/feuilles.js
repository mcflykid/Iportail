import { el } from './dom.js';

// Feuille de style chargée à la demande (fiche #889) : un seul <link> par adresse, et une promesse tenue au chargement.
// Seule fonction du socle pour cela : une app charge ainsi portail/<id>.css, un composant sa propre feuille.
const feuillesEnCours = new Map();
const version = new URL(import.meta.url).searchParams.get('v');
export function chargerFeuille(href, { avant } = {}) {
  if (version && href.startsWith('/app/modules/') && !href.includes('?')) href += '?v=' + encodeURIComponent(version);
  if (feuillesEnCours.has(href)) return feuillesEnCours.get(href);
  let lien = document.querySelector(`link[href="${href}"]`);
  if (lien?.sheet) return Promise.resolve();
  lien ??= el('link', { rel: 'stylesheet', href });
  const attente = new Promise((resolve, reject) => {
    lien.addEventListener('load', resolve, { once: true });
    lien.addEventListener('error', () => { lien.remove(); reject(new Error('Feuille de style indisponible')); }, { once: true });
    if (!lien.isConnected) {
      if (avant?.parentNode === document.head) avant.before(lien);
      else document.head.append(lien);
    }
  }).finally(() => feuillesEnCours.delete(href));
  feuillesEnCours.set(href, attente);
  return attente;
}

// Même adresse que la feuille déclarée pour le widget, y compris si l’app est ouverte en premier.
export const chargerFeuilleModule = (id) => chargerFeuille(`/app/modules/${id}/${id}.css`);

// Charge les feuilles déclarées par les interfaces actives. Un appelant peut garder leur place dans la cascade.
export function chargerFeuillesModules(interfaces, avant) {
  if (!interfaces || typeof interfaces !== 'object' || Array.isArray(interfaces)) return Promise.resolve([]);
  const feuilles = [...new Set(Object.values(interfaces).map((ui) => ui?.feuille)
    .filter((href) => typeof href === 'string' && /^\/app\/modules\/[a-z][a-z0-9-]{0,47}\/[a-zA-Z0-9_.-]+\.css$/.test(href)))];
  return Promise.all(feuilles.map((href) => chargerFeuille(href, { avant })));
}
