import { chargerFeuilleModule, el, jsonGet, equiperFenetre, restaurerFenetre } from '/app/socle.js';
import { ouvrirDetailMeteo } from './meteo-detail.js';
import { cielMeteo, libelleMeteo } from './meteo-modele.js';

import { iconeMeteo } from './icone-meteo.js';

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
    const [donnees] = await Promise.all([jsonGet('/api/meteo'), chargerFeuilleModule('meteo')]);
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
