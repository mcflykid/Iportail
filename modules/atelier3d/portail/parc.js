import { el } from '/app/socle.js';

const ETATS = {
  en_ligne: 'En ligne', hors_ligne: 'Hors ligne', inconnue: 'État inconnu',
  indisponible: 'Cloud indisponible', ancien: 'Relevé ancien',
};
const ACTIVITES = { au_repos: 'Au repos', impression: 'Impression en cours' };

export function creerParc(horodatage, ouvrirSuivi) {
  const titre = el('h2', { id: 'atelier3d-titre-parc', tabindex: '-1', texte: 'Parc d’imprimantes' });
  const actualiser = el('button', { type: 'button', texte: 'Actualiser' });
  const etat = el('p', { role: 'status', texte: 'Lecture du parc…' });
  const retour = el('p', { role: 'status' });
  const cartes = el('ul', { classe: 'atelier3d-mur', role: 'list' });
  const titreJournal = el('h3', { id: 'atelier3d-titre-journal-parc', texte: 'Connexions récentes' });
  const journal = el('ul', { classe: 'atelier3d-journal-parc' });
  const sansEvenement = el('p', { texte: 'Aucun changement de connexion enregistré.' });
  const suivi = el('section', { classe: 'atelier3d-carte', 'aria-labelledby': titreJournal.id },
    titreJournal, sansEvenement, journal);
  const element = el('section', { id: 'atelier3d-parc', 'aria-labelledby': titre.id, hidden: true },
    el('header', {}, titre, el('div', { classe: 'atelier3d-actions' }, actualiser)),
    etat, retour, cartes, suivi);
  let attente = false;

  function carte(machine, courante, disponible) {
    const bouton = el('button', { type: 'button', texte: 'Ouvrir le suivi', 'data-machine': machine.id,
      'aria-label': 'Ouvrir le suivi · ' + machine.nom, disabled: attente || !disponible });
    bouton.addEventListener('click', async () => {
      if (attente) return;
      attente = true;
      for (const action of cartes.querySelectorAll('button')) action.disabled = true;
      try {
        await ouvrirSuivi(machine.id, retour);
      } finally {
        attente = false;
        for (const action of cartes.querySelectorAll('button[data-selectionnable]')) action.disabled = false;
        if (!element.hidden) {
          const retourFocus = [...cartes.querySelectorAll('button')]
            .find(action => action.dataset.machine === machine.id && !action.disabled);
          (retourFocus ?? titre).focus({ preventScroll: true });
        }
      }
    });
    if (disponible) bouton.dataset.selectionnable = '';
    return el('li', { classe: 'atelier3d-carte' },
      el('h3', { texte: machine.nom }),
      el('p', { classe: 'atelier3d-etat-parc', 'data-etat': machine.etat, texte: ETATS[machine.etat] ?? ETATS.inconnue }),
      machine.activite && el('p', { texte: ACTIVITES[machine.activite] }),
      el('p', {}, 'Dernier relevé du catalogue · ', horodatage(machine.horodatage, true)),
      machine.incident && el('p', { texte: 'Mise hors ligne prolongée observée.' }),
      courante && el('p', { texte: 'Suivi détaillé actif' }), bouton);
  }

  function afficher(resultat, archive = false) {
    const parc = resultat?.parc;
    const lignes = parc?.imprimantes ?? [];
    const etatParc = archive ? 'indisponible' : parc?.etat;
    const message = etatParc === 'ancien' ? 'Le relevé du parc date de plus de deux minutes.'
      : etatParc === 'indisponible' ? 'Le catalogue Cloud est indisponible.'
      : !parc ? 'Lecture du parc…' : !lignes.length ? 'Aucune Kobra S1 dans le catalogue.'
      : parc.total > lignes.length ? lignes.length + ' Kobra S1 affichées sur ' + parc.total + '.' : '';
    if (etat.textContent !== message) etat.textContent = message;
    const focus = cartes.contains(document.activeElement) ? document.activeElement.dataset.machine : null;
    const selectionnables = new Set((resultat?.imprimantes ?? []).map(ligne => ligne.id));
    cartes.replaceChildren(...lignes.map(ligne => carte(archive ? { ...ligne, etat: 'indisponible', activite: null } : ligne,
      !archive && resultat.imprimante === ligne.id, !archive && selectionnables.has(ligne.id))));
    if (focus) {
      const bouton = [...cartes.querySelectorAll('button')].find(action => action.dataset.machine === focus && !action.disabled);
      (bouton ?? titre).focus({ preventScroll: true });
    }
    const noms = new Map(lignes.map(ligne => [ligne.id, ligne.nom]));
    journal.replaceChildren(...(parc?.evenements ?? []).filter(e => noms.has(e.id)).map(e => el('li', {},
      el('strong', { texte: noms.get(e.id) }), e.type === 'retour' ? ' · Connexion rétablie · ' : ' · Hors ligne depuis au moins 3 min · ',
      horodatage(e.horodatage, true))));
    sansEvenement.hidden = Boolean(journal.children.length);
    suivi.hidden = !lignes.length;
  }

  return { element, titre, actualiser, afficher };
}
