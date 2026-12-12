import { lireSource, surveillerSource } from './rafraichissement.js';
import { marquerReleve } from './releve.js';
import { cadreWidget as carte, figureAffiche } from './visualisation.js';
import { el, iconeMono, RELEVE } from './dom.js';

export function dispositionAffiches(format, nombre, sorte) {
  if (sorte === 'recents' && format === 'grand') return { capacite: 2, colonnes: nombre === 1 ? 1 : 2 };
  const capacite = { petit: 1, moyen: 3, grand: 8, enorme: 4 }[format];
  const colonnes = format === 'grand' ? Math.max(1, nombre <= 2 ? nombre : Math.ceil(nombre / 2))
    : format === 'enorme' ? 2 : capacite;
  return { capacite, colonnes };
}

// ---------- Carrousels Plex / Kavita ----------
export function media(sorte, titre) {
  return (w, it) => {
    const cheminListe = (it.sourcesPrivees ? '/admin/api/prive/medias/' : '/api/medias/') + sorte;
    const cheminImage = it.sourcesPrivees ? '/admin/api/prive/medias/image/' : '/api/image/';
    const piste = el('div', { classe: 'piste', hidden: true });
    const prec = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Précédent', texte: '‹' });
    const suiv = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Suivant', texte: '›' });
    const etat = el('p', { classe: 'media-message', role: 'status', texte: 'Chargement…' });
    const demo = el('span', { classe: 'media-demo', hidden: true, texte: 'Démonstration' });
    const format = it.w === 2 ? 'petit' : it.h <= 2 ? 'moyen' : it.h >= 6 ? 'enorme' : 'grand';
    const { capacite: parVue } = dispositionAffiches(format, 0, sorte);
    const noeud = carte('media', el('header', {},
      el('h3', {}, iconeMono(sorte === 'livres' ? 'livre' : 'plex'), el('span', { texte: w.label || titre, title: w.label || titre })),
      el('span', { classe: 'espace' }), demo, prec, suiv), piste, etat);
    noeud.classList.add('avec-age-collecte');
    noeud.dataset.format = format;
    let elements = [], page = 0;
    function dessiner() {
      page = Math.min(page, Math.max(0, Math.ceil(elements.length / parVue) - 1));
      const visibles = elements.slice(page * parVue, (page + 1) * parVue);
      const { colonnes } = dispositionAffiches(format, visibles.length, sorte);
      piste.style.setProperty('--media-colonnes', String(colonnes));
      piste.replaceChildren(...visibles
        .map((e) => figureAffiche(e, { cheminImage, sousTitre: format !== 'petit' })));
      prec.hidden = suiv.hidden = elements.length <= parVue;
      prec.disabled = page === 0; suiv.disabled = (page + 1) * parVue >= elements.length;
    }
    prec.addEventListener('click', () => { if (page > 0) page--; dessiner(); });
    suiv.addEventListener('click', () => { page++; dessiner(); });
    async function maj(lire) {
      try {
        const r = await lire();
        if (it.rafraichir === false) marquerReleve(noeud, r?.[RELEVE]);
        elements = r.elements;
        demo.hidden = !r.demo;
        etat.textContent = elements.length ? '' : 'Aucun ajout récent';
        etat.hidden = elements.length > 0;
        piste.hidden = !elements.length;
        dessiner();
      } catch {
        if (it.rafraichir === false) marquerReleve(noeud);
        etat.hidden = false;
        etat.textContent = 'Indisponible pour le moment';
      }
    }
    if (it.rafraichir === false) void maj(() => lireSource(cheminListe));
    else surveillerSource(noeud, cheminListe, maj);
    return noeud;
  };
}
