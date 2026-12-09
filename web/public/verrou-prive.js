import { el, svg } from './dom.js';

// Cadenas des widgets privés en modification. Un survol ne suffit pas (tactile, lecteur d'écran) : le cadenas est un bouton nommé,
// et un appui affiche la phrase complète quelques secondes (#876).
const MENTION_PRIVE = 'Privé uniquement : visible seulement une fois connecté';
export function verrouPrive() {
  if (!document.querySelector('link[href="/app/verrou-prive.css"]')) document.head.append(el('link', { rel: 'stylesheet', href: '/app/verrou-prive.css' }));
  const bulle = el('span', { classe: 'widget-verrou-bulle', role: 'status', hidden: true, texte: MENTION_PRIVE });
  let minuteur;
  const verrou = el('button', { type: 'button', classe: 'widget-verrou-prive', 'aria-label': MENTION_PRIVE, title: MENTION_PRIVE,
    onpointerdown: (e) => e.stopPropagation(),   // le cadenas ne lance pas le glissement du widget
    onclick: (e) => {
      e.stopPropagation();
      clearTimeout(minuteur);
      bulle.hidden = !bulle.hidden;
      if (!bulle.hidden) minuteur = setTimeout(() => { bulle.hidden = true; }, 5000);
    } },
  svg('svg', { viewBox: '0 0 16 16', focusable: 'false', 'aria-hidden': 'true' }, svg('path', { d: 'M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v7h-9z' })));
  return [verrou, bulle];
}
