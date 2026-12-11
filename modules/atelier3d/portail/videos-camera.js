import { api, el } from '/app/socle.js';
import { nombre, tailleFichier } from './cartes-suivi.js';

export function creerTimelapses(lireImprimante) {
  const ouvrir = el('button', { type: 'button', texte: 'Timelapses', 'aria-haspopup': 'dialog' });
  const fermer = el('button', { type: 'button', texte: 'Retour', autofocus: true });
  const champ = el('input', { type: 'search', maxlength: 80 });
  const recherche = el('form', {}, el('label', {}, 'Rechercher une vidéo', champ),
    el('button', { type: 'submit', texte: 'Rechercher' }));
  const statut = el('p', { role: 'status' });
  const liste = el('ul');
  const precedent = el('button', { type: 'button', texte: 'Précédent', disabled: true });
  const suivant = el('button', { type: 'button', texte: 'Suivant', disabled: true });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte', 'aria-label': 'Timelapses' },
    el('header', {}, fermer, el('h2', { texte: 'Timelapses' })), recherche, statut, liste, precedent, suivant);
  let page = 1, generation = 0, filtre = '', imprimante = null;
  function verifier(cible) {
    if (dialogue.open && cible !== imprimante) dialogue.close();
  }
  async function charger(numero) {
    const cible = lireImprimante(), id = ++generation;
    if (!cible || !dialogue.open) return;
    precedent.disabled = suivant.disabled = true;
    liste.replaceChildren();
    statut.textContent = 'Lecture des vidéos…';
    const params = new URLSearchParams({ imprimante: cible, page: numero, recherche: filtre });
    const r = await api('prive/atelier3d/camera/timelapses?' + params).catch(() => null);
    if (id !== generation || !dialogue.open || cible !== lireImprimante()) return;
    if (r?.donnees?.etat !== 'disponible') {
      statut.textContent = 'Aucune liste de vidéos reçue de cette imprimante.';
      return;
    }
    page = numero;
    const elements = r.donnees.elements;
    statut.textContent = (elements.length ? 'Page ' + page : 'Aucune vidéo correspondante.') +
      (r.donnees.partiel ? ' · Liste partielle' : '');
    liste.replaceChildren(...elements.map(v => el('li', { texte: [v.nom, v.date ?? 'Date inconnue',
      tailleFichier(v.octets) || 'Taille inconnue', nombre(v.duree_s, ' s')].join(' · ') })));
    precedent.disabled = page <= 1;
    suivant.disabled = !r.donnees.suite;
  }
  ouvrir.addEventListener('click', () => {
    if (!lireImprimante() || dialogue.open) return;
    imprimante = lireImprimante();
    champ.value = filtre = '';
    ouvrir.focus(); dialogue.showModal(); void charger(1);
  });
  recherche.addEventListener('submit', event => { event.preventDefault(); filtre = champ.value.trim(); void charger(1); });
  precedent.addEventListener('click', () => void charger(page - 1));
  suivant.addEventListener('click', () => void charger(page + 1));
  fermer.addEventListener('click', () => dialogue.close());
  dialogue.addEventListener('close', () => { generation++; liste.replaceChildren(); });
  return { ouvrir, dialogue, verifier };
}
