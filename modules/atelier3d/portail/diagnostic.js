import { api } from '/app/connexion.js';
import { el } from '/app/dom.js';

const CHEMIN = 'prive/atelier3d/diagnostic';
const INTERVALLE_MS = 5000;
const CONSTATS = {
  cloud_ancien: 'La dernière lecture Cloud date de plus de deux minutes et demie.',
  mqtt_muet: 'Le flux MQTT est silencieux alors qu’une impression est en cours.',
  mqtt_indisponible: 'Le flux MQTT n’est pas connecté.',
  horloge_decalee: 'L’horloge des rapports MQTT diffère de plus de deux minutes de celle du serveur.',
};
const NOMBRE = new Intl.NumberFormat('fr-FR');

// Diagnostic en lecture seule : constats sur l’état du suivi et capture de la FORME des rapports
// (noms et types de champs, jamais leurs valeurs). Aucun ordre n’est envoyé à l’imprimante.
export function creerDiagnostic(lireCible, autorise) {
  const bouton = el('button', { type: 'button', texte: 'Ouvrir le diagnostic', 'aria-haspopup': 'dialog' });
  const titre = el('h2', { id: 'atelier3d-diagnostic-titre', texte: 'Diagnostic' });
  const terminer = el('button', { type: 'button', autofocus: true, texte: 'Terminé' });
  const statut = el('p', { role: 'status' });
  const constats = el('ul', { classe: 'atelier3d-diagnostic-constats' });
  const lancer = el('button', { type: 'button', texte: 'Capturer la forme des rapports (5 min)', disabled: true });
  const resume = el('p', { role: 'status' });
  const echantillons = el('ul', { classe: 'atelier3d-impressions' });
  const technique = el('pre', { classe: 'atelier3d-diagnostic-technique', tabindex: '0' });
  const detail = el('details', { hidden: true }, el('summary', { texte: 'Forme brute (noms et types)' }), technique);
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-entretien',
    'aria-labelledby': titre.id }, el('header', {}, titre, terminer),
  el('p', { texte: 'Lecture seule : aucune valeur de mesure ni identifiant n’est conservée dans la capture.' }),
  statut, constats, lancer, resume, echantillons, detail);
  let minuteur = null, generation = 0;

  const actif = () => dialogue.open && autorise() && lireCible() !== null;

  function reinitialiser() {
    generation++;
    clearTimeout(minuteur);
    statut.textContent = resume.textContent = technique.textContent = '';
    constats.replaceChildren();
    echantillons.replaceChildren();
    detail.hidden = true;
    lancer.disabled = true;
  }

  function afficher(donnees) {
    constats.replaceChildren(...donnees.constats.map(code => el('li', { texte: CONSTATS[code] ?? code })));
    statut.textContent = donnees.constats.length ? '' : 'Aucune incohérence relevée.';
    const capture = donnees.capture;
    lancer.disabled = capture?.en_cours === true;
    detail.hidden = !capture;
    technique.textContent = capture ? JSON.stringify(capture.echantillons, null, 1) : '';
    resume.textContent = !capture ? 'Aucune capture récente.' : (capture.en_cours
      ? 'Capture en cours : ' + capture.ecoule_s + ' s sur ' + capture.fenetre_s + ' s. '
      : 'Capture terminée. ') + NOMBRE.format(capture.recus.mqtt) + ' rapports MQTT, ' +
      NOMBRE.format(capture.recus.cloud) + ' réponses Cloud.';
    echantillons.replaceChildren(...['mqtt', 'cloud'].flatMap(source => (capture?.echantillons[source] ?? []).map(ligne =>
      el('li', {}, el('span', { texte: source.toUpperCase() + ' · ' + ligne.nature + ' · ' +
        Object.keys(ligne.champs).length + ' champs' + (ligne.repetitions > 1 ? ' · ×' + ligne.repetitions : '') })))));
    clearTimeout(minuteur);
    if (capture?.en_cours && actif()) minuteur = setTimeout(() => void charger(), INTERVALLE_MS);
  }

  async function charger() {
    const id = ++generation;
    if (!actif()) return;
    const r = await api(CHEMIN);
    if (id !== generation || !actif()) return;
    if (!r.ok || !Array.isArray(r.donnees?.constats)) {
      statut.textContent = 'Diagnostic indisponible.';
      constats.replaceChildren();
      lancer.disabled = true;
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
    if (!lireCible()) statut.textContent = 'Sélectionnez une imprimante pour ouvrir son diagnostic.';
    else void charger();
  });
  lancer.addEventListener('click', async () => {
    if (!actif()) return;
    lancer.disabled = true;
    const r = await api(CHEMIN + '/capture', { method: 'POST', corps: {} });
    if (!r.ok) resume.textContent = 'Capture impossible : sélectionnez une imprimante en ligne.';
    await charger();
  });
  terminer.addEventListener('click', fermer);
  dialogue.addEventListener('close', () => { if (!dialogue.open) reinitialiser(); });
  return { bouton, dialogue, fermer };
}
