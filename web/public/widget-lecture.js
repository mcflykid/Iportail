import { lireSource, surveillerSource } from './rafraichissement.js';
// Widget « En cours de lecture » (Plex) : grande image de fond, pastilles (définition, lecture directe ou transcodage, débit),
// titre, année, barre de progression avec temps restant, utilisateur et appareil. Tous les champs sont facultatifs :
// un champ absent n'est simplement pas affiché (la vue publique ne reçoit ni utilisateur ni appareil).
import { el, iconeMono } from './dom.js';

const teinte = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
const dureeRestante = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`) + ' restantes';
const debitTexte = (kbps) => (Number.isFinite(kbps) && kbps > 0 ? (kbps >= 10000 ? Math.round(kbps / 1000) : (kbps / 1000).toFixed(1).replace('.', ',')) + ' Mbit/s' : null);

// Un flux de lecture. `taille` : 'petit' (2×2), 'moyen' (4×2) ou 'grand' (4×4).
export function blocFlux(l, taille) {
  const bloc = el('div', { classe: 'lec-flux' + (l.etat === 'pause' ? ' pause' : '') });
  bloc.style.setProperty('--t', String(teinte(l.titre)));
  if (l.fond || l.imageId) bloc.append(el('img', { classe: 'lec-fond', src: '/api/image/' + (l.fond || l.imageId), alt: '', loading: 'lazy', decoding: 'async' }));
  const pastilles = [l.resolution, l.mode === 'transcodage' ? 'Transcodage' : l.mode === 'direct' ? 'Lecture directe' : null, debitTexte(l.debit), l.etat === 'pause' ? 'En pause' : null].filter(Boolean);
  const progression = Math.max(0, Math.min(100, Number(l.progression) || 0));
  const barre = el('div', { classe: 'lec-barre', role: 'progressbar', 'aria-valuenow': Math.round(progression), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'Progression de la lecture' });
  const rempli = el('i'), point = el('b');
  rempli.style.setProperty('width', progression + '%'); point.style.setProperty('left', progression + '%');
  barre.append(rempli, point);
  const sous = [l.annee, l.sousTitre].filter(Boolean).join(' · ');
  const qui = [l.utilisateur, l.appareil].filter(Boolean).join(' sur ');
  bloc.append(el('div', { classe: 'lec-voile' }), el('div', { classe: 'lec-contenu' },
    pastilles.length ? el('div', { classe: 'lec-pastilles' }, pastilles.map((t) => el('span', { classe: 'lec-pastille', texte: t }))) : null,
    el('strong', { classe: 'lec-titre', texte: l.titre, title: l.titre }),
    sous ? el('span', { classe: 'lec-sous', texte: sous }) : null,
    el('div', { classe: 'lec-progres' }, barre, Number.isFinite(l.restant) ? el('span', { classe: 'lec-restant', texte: dureeRestante(l.restant) }) : null),
    qui && taille !== 'petit' ? el('span', { classe: 'lec-qui', texte: qui }) : null));
  return bloc;
}

// Contenu complet du widget pour des données données (séparé de la récupération pour pouvoir être testé).
export function rendreLecture(d, taille, index = 0, changer = null) {
  const lectures = Array.isArray(d.lectures) ? d.lectures : [];
  const flux = Number.isFinite(d.flux) ? d.flux : lectures.length;
  const total = lectures.length ? [`${flux} flux`, debitTexte(d.debitTotal)].filter(Boolean).join(' · ') : '';
  const i = Math.max(0, Math.min(lectures.length - 1, index));
  // Plusieurs flux : flèches pour passer de l'un à l'autre (« 1 / 2 »).
  const nav = lectures.length > 1 && changer ? el('span', { classe: 'lec-nav' },
    el('button', { type: 'button', 'aria-label': 'Flux précédent', texte: '‹', disabled: i === 0, onclick: (e) => { e.stopPropagation(); changer(i - 1); } }),
    el('span', { classe: 'lec-compteur', role: 'status', 'aria-label': `Flux ${i + 1} sur ${lectures.length}`, texte: `${i + 1} / ${lectures.length}` }),
    el('button', { type: 'button', 'aria-label': 'Flux suivant', texte: '›', disabled: i >= lectures.length - 1, onclick: (e) => { e.stopPropagation(); changer(i + 1); } })) : null;
  const tete = el('header', { classe: 'lec-tete' }, el('h3', {}, iconeMono('plex'), el('span', { texte: 'Plex activé', title: 'Plex activé' })), total ? el('span', { classe: 'lec-total', texte: total }) : null, nav);
  if (!lectures.length) return [tete, el('div', { classe: 'lec-repos' }, el('p', { texte: 'Aucune lecture en cours' }), d.demo ? el('small', { texte: 'Données de démonstration' }) : null)];
  return [tete, blocFlux(lectures[i], taille), lectures.length > 1 && taille === 'petit' && !nav ? el('span', { classe: 'lec-autres', texte: `+ ${lectures.length - 1}` }) : null].filter(Boolean);
}

export function lectureIOS(w, it) {
  const taille = it.w < 4 ? 'petit' : it.h < 3 ? 'moyen' : 'grand';
  // Le contenu vit dans un conteneur interne : l'éditeur ajoute à `noeud` la poignée de taille et le bouton « − », qu'un rafraîchissement ne doit jamais effacer.
  const corps = el('div', { classe: 'lec-corps' });
  const noeud = el('article', { classe: 'carte lecture-ios t-' + taille, 'aria-label': w.label }, corps);
  let derniere = null, index = 0, cle = null;
  // Le flux regardé est retenu par son contenu (et non par son numéro) : si Plex renvoie les flux dans un autre ordre, l'affichage ne saute pas de l'un à l'autre.
  const cleDe = (l) => [l?.titre, l?.sousTitre, l?.utilisateur, l?.appareil].join('|');
  // Le titre reste sur UNE ligne : la police se réduit jusqu'à ce qu'il tienne dans la largeur (10 px au minimum).
  const ajusterTitres = () => requestAnimationFrame(() => {
    for (const t of corps.querySelectorAll('.lec-titre')) {
      let px = parseFloat(getComputedStyle(t).fontSize) || 16;
      while (t.scrollWidth > t.clientWidth + 1 && px > 10) { px -= 0.5; t.style.fontSize = px + 'px'; }
    }
  });
  const dessiner = (focus = null) => {
    const liste = Array.isArray(derniere?.lectures) ? derniere.lectures : [];
    const trouve = cle ? liste.findIndex((l) => cleDe(l) === cle) : -1;
    if (trouve >= 0) index = trouve;
    index = Math.max(0, Math.min(liste.length - 1, index));
    cle = liste.length ? cleDe(liste[index]) : null;
    corps.replaceChildren(...rendreLecture(derniere, taille, index, (n) => { const avant = index; index = n; cle = null; dessiner(n > avant ? 'Flux suivant' : 'Flux précédent'); }));
    ajusterTitres();
    // Après un clic sur une flèche, le focus reste sur une flèche (sinon un utilisateur au clavier le perd à chaque changement).
    if (focus) { const b = corps.querySelector(`.lec-nav button[aria-label="${focus}"]:not(:disabled)`) ?? corps.querySelector('.lec-nav button:not(:disabled)'); b?.focus(); }
  };
  const prive = document.body.classList.contains('session-ouverte');
  async function maj(lire) {
    // Session ouverte : route privée (avec utilisateur et appareil) ; sinon route publique (sans eux). Si la route privée échoue, repli sur la publique.
    try {
      let d;
      try { d = await lire(); }
      catch (erreur) { if (!prive) throw erreur; d = await lireSource('/api/widget/lecture'); }
      derniere = d; dessiner(); noeud.classList.remove('hors-ligne');
    } catch {
      noeud.classList.add('hors-ligne');
      // Jamais de données : titre « Plex activé » gardé (il vit dans le corps) et « Indisponible » centré dessous.
      if (!derniere) corps.replaceChildren(rendreLecture({ lectures: [] }, taille, 0, () => {})[0], el('p', { classe: 'equipement-message', texte: 'Indisponible' }));
    }
  }
  surveillerSource(noeud, prive ? '/admin/api/prive/lecture' : '/api/widget/lecture', maj);
  return noeud;
}
