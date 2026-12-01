import { el, jsonGet } from '/app/dom.js';

const formatJour = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function tableau(titre, colonnes, lignes, cellules) {
  return el('table', {},
    el('caption', { texte: titre }),
    el('thead', {}, el('tr', {}, ['Jour', ...colonnes].map(texte => el('th', { scope: 'col', texte })))),
    el('tbody', {}, lignes.map(ligne => el('tr', {},
      el('th', { scope: 'row' }, el('time', { datetime: ligne.jour, texte: formatJour.format(new Date(ligne.jour)) })),
      cellules(ligne).map(texte => el('td', { texte }))))));
}

export function creerTendances(racine, selection, nombre, duree) {
  const bouton = el('button', { type: 'button', texte: 'Voir les tendances', 'aria-haspopup': 'dialog' });
  const fermerBouton = el('button', { type: 'button', texte: 'Fermer', autofocus: true });
  const titre = el('h2', { id: 'atelier3d-titre-tendances', texte: 'Tendances' });
  const periode = el('select', {},
    el('option', { value: '7', texte: '7 jours' }), el('option', { value: '30', texte: '30 jours' }));
  const statut = el('p', { role: 'status' });
  const contenu = el('div', {});
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-tendances',
    'aria-labelledby': titre.id },
    el('header', {}, fermerBouton, titre, el('label', {}, 'Période', periode)), statut, contenu);
  let requete, resultat;

  function effacer() {
    requete?.abort();
    requete = resultat = null;
    contenu.replaceChildren();
    statut.textContent = '';
  }

  function fermer() {
    effacer();
    if (dialogue.open) dialogue.close();
  }

  function afficher() {
    if (!resultat) return;
    const lignes = resultat.jours.slice(0, Number(periode.value));
    const temperature = plage => {
      if (!plage?.every(Number.isFinite)) return '—';
      const [min, max] = plage;
      return min === max ? nombre(min, ' °C') : nombre(min, '–') + nombre(max, ' °C');
    };
    statut.textContent = resultat.historique_complet ? '' : 'Historique partiel. Le signe — indique une donnée inconnue.';
    contenu.replaceChildren(
      el('p', { texte: 'Jours UTC. Les impressions terminées ou arrêtées sont comptées le jour de leur début.' }),
      tableau('Impressions', ['Nombre', 'Durée connue'], lignes, ligne => [
        nombre(ligne.impressions, ''),
        duree(ligne.minutes) + (ligne.durees_connues > 0 && ligne.durees_connues < ligne.impressions
          ? ` (${ligne.durees_connues} sur ${ligne.impressions})` : ''),
      ]),
      resultat.archive_disponible && lignes.some(ligne => ligne.temperatures)
        ? tableau('Températures mesurées', ['Buse', 'Plateau'], lignes,
          ligne => [temperature(ligne.temperatures?.[0]), temperature(ligne.temperatures?.[1])])
        : el('p', { texte: resultat.archive_disponible
          ? 'Aucune température conservée sur cette période.' : 'Archives de température indisponibles.' }));
  }

  periode.addEventListener('change', afficher);
  fermerBouton.addEventListener('click', fermer);
  dialogue.addEventListener('close', () => {
    if (!dialogue.open) effacer();
  });
  bouton.addEventListener('click', async () => {
    const imprimante = selection();
    if (!imprimante || dialogue.open) return;
    const controle = new AbortController();
    requete = controle;
    periode.value = '7';
    statut.textContent = 'Lecture des tendances…';
    bouton.focus({ preventScroll: true });
    dialogue.showModal();
    try {
      const query = new URLSearchParams({ jours: '30', imprimante });
      const lecture = await jsonGet(racine + 'tendances?' + query, { signal: controle.signal });
      if (controle.signal.aborted || !dialogue.open || selection() !== imprimante) return;
      if (lecture.etat !== 'disponible') {
        statut.textContent = lecture.etat === 'lecture_en_cours'
          ? 'Une lecture est déjà en cours. Réessayez dans quelques instants.' : 'Tendances indisponibles.';
        return;
      }
      resultat = lecture;
      afficher();
    } catch {
      if (!controle.signal.aborted && selection() === imprimante) statut.textContent = 'Tendances indisponibles.';
    } finally {
      if (requete === controle) requete = null;
    }
  });
  return { bouton, dialogue, fermer };
}
