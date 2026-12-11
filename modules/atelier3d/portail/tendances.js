import { el, jsonGet } from '/app/socle.js';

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
  const exporter = el('a', { texte: 'Exporter en CSV', download: 'atelier3d-tendances.csv', hidden: true });
  const statut = el('p', { role: 'status' });
  const contenu = el('div', {});
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-tendances',
    'aria-labelledby': titre.id },
    el('header', {}, fermerBouton, titre, el('label', {}, 'Période', periode), exporter), statut, contenu);
  const lectures = new Map();
  let requete;

  function effacer() {
    requete?.abort();
    requete = null;
    lectures.clear();
    exporter.hidden = true;
    exporter.removeAttribute('href');
    contenu.replaceChildren();
    statut.textContent = '';
  }

  function fermer() {
    effacer();
    if (dialogue.open) dialogue.close();
  }

  function afficher(resultat) {
    const lignes = resultat.jours;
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

  function activerExport(jours, imprimante) {
    exporter.href = racine + 'tendances/export.csv?' + new URLSearchParams({ jours, imprimante });
    exporter.hidden = false;
  }

  async function chargerPeriode() {
    const imprimante = selection();
    if (!imprimante || !dialogue.open) {
      exporter.hidden = true;
      return;
    }
    const jours = periode.value;
    exporter.hidden = true;
    if (lectures.has(jours)) {
      afficher(lectures.get(jours));
      activerExport(jours, imprimante);
      return;
    }
    contenu.replaceChildren();
    statut.textContent = 'Lecture des tendances…';
    if (requete) return;
    const controle = new AbortController();
    requete = controle;
    const courante = () => !controle.signal.aborted && dialogue.open && selection() === imprimante;
    try {
      const query = new URLSearchParams({ jours, imprimante });
      const lecture = await jsonGet(racine + 'tendances?' + query, { signal: controle.signal });
      if (!courante()) return;
      if (lecture.etat === 'disponible') lectures.set(jours, lecture);
      if (periode.value !== jours) return;
      if (lecture.etat === 'disponible') {
        afficher(lecture);
        activerExport(jours, imprimante);
      }
      else statut.textContent = lecture.etat === 'lecture_en_cours'
        ? 'Une lecture est déjà en cours. Réessayez dans quelques instants.' : 'Tendances indisponibles.';
    } catch {
      if (courante() && periode.value === jours) statut.textContent = 'Tendances indisponibles.';
    } finally {
      if (requete === controle) requete = null;
      if (courante() && periode.value !== jours) void chargerPeriode();
    }
  }

  periode.addEventListener('change', () => void chargerPeriode());
  fermerBouton.addEventListener('click', fermer);
  dialogue.addEventListener('close', () => {
    if (!dialogue.open) effacer();
  });
  bouton.addEventListener('click', () => {
    if (!selection() || dialogue.open) return;
    periode.value = '7';
    bouton.focus({ preventScroll: true });
    dialogue.showModal();
    void chargerPeriode();
  });
  return { bouton, dialogue, fermer };
}
