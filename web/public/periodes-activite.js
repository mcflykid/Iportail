import { segmente } from './composants-ios.js';
import { el } from './dom.js';
import { creerHistorique } from './historique-courbes.js';

const HEURE = 3_600_000;
const PERIODES = [['1h', '1 h'], ['24h', '24 h'], ['7j', '7 j']];

export function creerPeriodesActivite(source, lireSemaine, afficher) {
  const semaine = creerHistorique(source + '-activite-7j', 7 * 24 * HEURE);
  const cleChoix = 'iportail.activite.' + source;
  let periode = '1h', lecture, disponible = false;
  try {
    const choix = localStorage.getItem(cleChoix);
    if (PERIODES.some(([id]) => id === choix)) periode = choix;
  } catch { /* La vue fonctionne aussi sans stockage local. */ }
  const message = el('p', { classe: 'vm-periode-message vm-lecture', role: 'status' });
  const choix = segmente('Période', PERIODES, periode, (id) => {
    periode = id;
    try { localStorage.setItem(cleChoix, id); } catch { /* Choix limité à la fenêtre. */ }
    afficher();
    actualiser();
  }, { classe: 'vm-periodes', radios: true });
  const noeud = el('div', { classe: 'vm-periode' }, choix, message);
  let demo = false;
  function actualiser() {
    if (noeud.hidden || periode !== '7j' || demo || disponible || lecture) return;
    message.textContent = 'Lecture de l’historique…';
    lecture = lireSemaine(semaine).catch(() => false).then((reussie) => {
      disponible = reussie;
      lecture = undefined;
      message.textContent = reussie ? '' : 'Historique de la semaine indisponible';
      afficher();
    });
  }
  return {
    noeud, actualiser,
    suivre(actif, demonstration) {
      noeud.hidden = !actif;
      demo = demonstration;
      message.hidden = periode !== '7j' || demo;
    },
    courbe(cle, serie, pas) {
      const points = serie.lire(cle);
      if (periode === '1h') return { points: points.filter((p) => p.date >= Date.now() - HEURE), pas };
      if (periode !== '7j' || demo) return { points, pas };
      const archives = semaine.lire(cle);
      const derniereDate = archives.at(-1)?.date ?? -Infinity;
      return { points: [...archives, ...points.filter((p) => p.date > derniereDate)], pas: HEURE, dateLongue: true };
    },
  };
}
