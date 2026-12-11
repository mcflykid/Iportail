import { api, el } from '/app/socle.js';

const CHEMIN = 'prive/atelier3d/micrologiciel';
const SOURCES = { cloud: 'Source : Cloud Anycubic', wiki: 'Source : wiki public Anycubic' };
const FORMAT_DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' });

// Notes de version du micrologiciel, en lecture seule : aucune installation, aucun ordre vers la machine.
// Le serveur ne renvoie que des lignes de texte brut ; elles sont rendues par des nœuds texte.
export function creerMicrologiciel(lireCible, autorise) {
  const bouton = el('button', { type: 'button', texte: 'Notes du micrologiciel', 'aria-haspopup': 'dialog' });
  const titre = el('h2', { id: 'atelier3d-micrologiciel-titre', texte: 'Notes du micrologiciel' });
  const terminer = el('button', { type: 'button', autofocus: true, texte: 'Terminé' });
  const statut = el('p', { role: 'status' });
  const versions = el('p', { classe: 'atelier3d-lecture' });
  const phases = el('ul', { 'aria-label': 'Progression du micrologiciel' });
  const actualiser = el('button', { type: 'button', texte: 'Relire la progression' });
  const notes = el('div', { classe: 'atelier3d-micrologiciel-notes' });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-entretien',
    'aria-labelledby': titre.id }, el('header', {}, titre, terminer),
  el('p', { texte: 'Lecture seule : cette fenêtre n’installe rien et n’envoie aucun ordre à l’imprimante.' }),
  statut, versions, phases, actualiser, notes);
  let generation = 0;

  const actif = () => dialogue.open && autorise() && lireCible() !== null;

  function reinitialiser() {
    generation++;
    statut.textContent = versions.textContent = '';
    notes.replaceChildren();
    phases.replaceChildren();
  }

  function carte(note) {
    const date = note.publie ? ' · ' + FORMAT_DATE.format(new Date(note.publie + 'T00:00:00Z')) : '';
    return el('section', { classe: 'atelier3d-micrologiciel-note' },
      el('h3', { texte: (note.role === 'disponible' ? 'Version disponible ' : 'Version installée ') + note.version }),
      el('p', { classe: 'atelier3d-lecture', texte: SOURCES[note.source] + date }),
      el('ul', {}, ...note.lignes.map(texte => el('li', { texte }))));
  }

  function afficher(donnees) {
    if (donnees.etat !== 'disponible') {
      statut.textContent = donnees.etat === 'cloud_indisponible'
        ? 'Le Cloud ne répond pas pour le moment. Réessayez plus tard.'
        : 'Sélectionnez une imprimante en ligne pour lire ses notes.';
      return;
    }
    versions.textContent = 'Installée : ' + (donnees.version_actuelle ?? 'inconnue') +
      (donnees.version_disponible ? ' · Disponible : ' + donnees.version_disponible : ' · À jour') +
      (donnees.obligatoire ? ' · Mise à jour obligatoire selon le Cloud' : '');
    notes.replaceChildren(...donnees.notes.map(carte));
    statut.textContent = donnees.notes.length ? '' : 'Aucune note de version publiée pour ces versions.';
    if (donnees.wiki_indisponible) statut.textContent = (statut.textContent + ' Le wiki public n’a pas pu être lu.').trim();
  }

  let lectureProgression = 0;
  async function progression() {
    const cible = lireCible(), id = ++lectureProgression, ouverture = generation;
    if (!actif()) return;
    const r = await api(CHEMIN + '/progression?' + new URLSearchParams({ imprimante: cible })).catch(() => null);
    if (id !== lectureProgression || generation !== ouverture || !actif() || cible !== lireCible()) return;
    const lignes = r?.ok && r.donnees.etat === 'disponible' ? r.donnees.appareils : [];
    phases.replaceChildren(...(lignes.length ? lignes.map(a => el('li', { texte: [a.appareil,
      'Installée ' + (a.actuelle ?? 'inconnue'), a.disponible && 'Disponible ' + a.disponible,
      { demarrage: 'Démarrage', installation: 'Installation', telechargement: 'Téléchargement', terminee: 'Terminée' }[a.phase] ?? 'Phase inconnue',
      Number.isInteger(a.pourcentage) && a.pourcentage + ' %'].filter(Boolean).join(' · ') }))
      : [el('li', { texte: 'Suivi de la mise à jour indisponible.' })]));
  }
  actualiser.addEventListener('click', () => void progression());
  async function charger() {
    const id = ++generation;
    if (!actif()) return;
    void progression();
    statut.textContent = 'Lecture des notes…';
    const r = await api(CHEMIN);
    if (id !== generation || !actif()) return;
    if (!r.ok || typeof r.donnees?.etat !== 'string') {
      statut.textContent = 'Notes indisponibles.';
      return;
    }
    afficher(r.donnees);
  }

  function fermer() {
    if (dialogue.open) dialogue.close();
  }

  bouton.addEventListener('click', () => {
    if (!autorise() || dialogue.open) return;
    reinitialiser();
    bouton.focus();
    dialogue.showModal();
    if (!lireCible()) statut.textContent = 'Sélectionnez une imprimante pour lire ses notes.';
    else void charger();
  });
  terminer.addEventListener('click', fermer);
  dialogue.addEventListener('close', () => { if (!dialogue.open) reinitialiser(); });
  return { bouton, dialogue, fermer };
}
