import { el, svg, jsonGet } from '/app/dom.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';
import { ouvrirDetailMeteo } from '/app/meteo-detail.js';
import { cielMeteo, libelleMeteo } from './meteo-modele.js';

function iconeMeteo(code, jour) {
  const soleil = () => svg('g', {}, svg('circle', { cx: 40, cy: 40, r: 14, class: 'soleil' }),
    ...[0, 45, 90, 135, 180, 225, 270, 315].map((a) => svg('line', { x1: 40, y1: 14, x2: 40, y2: 20, class: 'rayon', transform: `rotate(${a} 40 40)` })));
  const lune = () => svg('path', { d: 'M52 50a20 20 0 1 1-18-34a16 16 0 0 0 18 34z', class: 'lune' });
  const nuage = (y = 0) => svg('path', { d: `M24 ${58 + y}a13 13 0 0 1 2-26a17 17 0 0 1 32 4a11 11 0 0 1-2 22z`, class: 'nuage' });
  const pluie = () => [28, 40, 52].map((x) => svg('line', { x1: x, y1: 64, x2: x - 4, y2: 74, class: 'pluie' }));
  const neige = () => [28, 40, 52].map((x) => svg('circle', { cx: x, cy: 69, r: 2.4, class: 'neige' }));
  let contenu;
  if (code === 0 || code === 1) contenu = [jour ? soleil() : lune()];
  else if (code === 2) contenu = [jour ? soleil() : lune(), nuage(6)];
  else if (code === 3) contenu = [nuage()];
  else if (code === 45 || code === 48) contenu = [nuage(), ...[62, 68].map((y) => svg('line', { x1: 22, y1: y, x2: 58, y2: y, class: 'brume' }))];
  else if (code >= 51 && code <= 67 || code >= 80 && code <= 82) contenu = [nuage(-4), ...pluie()];
  else if (code >= 71 && code <= 77 || code === 85 || code === 86) contenu = [nuage(-4), ...neige()];
  else if (code >= 95) contenu = [nuage(-4), svg('path', { d: 'M42 58l-8 12h7l-3 10l12-15h-7z', class: 'eclair' })];
  else contenu = [nuage()];
  return svg('svg', { viewBox: '0 0 80 80', class: 'meteo-ico', 'aria-hidden': 'true' }, ...contenu);
}

function fenetreIndisponible({ source, autorise, relancer }) {
  if (!document.querySelector('link[data-app-source-style]')) document.head.append(
    el('link', { rel: 'stylesheet', href: '/app/app-source.css', 'data-app-source-style': '' }));
  const contenu = el('main', { classe: 'app-source-contenu' },
    el('h2', { texte: 'Météo indisponible' }),
    el('p', { texte: 'La lecture météo ne répond pas. Réessayez plus tard.' }),
    el('button', { type: 'button', texte: 'Réessayer', onclick: () => { dialogue.close(); void relancer(); } }));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-source': 'meteo', 'aria-label': 'Météo' },
    el('header', { classe: 'app-source-barre' }, el('h1', { texte: 'Météo' })), contenu);
  document.body.append(dialogue);
  equiperFenetre(dialogue, dialogue.querySelector('.app-source-barre'), {
    id: 'meteo', titre: 'Météo', systeme: 'meteo', source, autorise, privee: false,
  });
  dialogue.addEventListener('close', () => dialogue.remove(), { once: true });
  return dialogue;
}

export async function ouvrirApp({ source, autorise = () => true } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('meteo')) return document.querySelector('[data-app-source="meteo"], #meteo-detail');
  try {
    const donnees = await jsonGet('/api/meteo');
    if (!autorise() || document.body.classList.contains('edition')) return null;
    ouvrirDetailMeteo(donnees, { iconeMeteo, libelle: libelleMeteo, ciel: cielMeteo, depuis: source });
    return document.querySelector('#meteo-detail');
  } catch {
    if (!autorise() || document.body.classList.contains('edition')) return null;
    return fenetreIndisponible({ source, autorise, relancer: async () => {
      await new Promise((resolver) => setTimeout(resolver, 0));
      return ouvrirApp({ source, autorise });
    } });
  }
}
