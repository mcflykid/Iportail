import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { vueReglagesAiDot } from './aidot-reglages.js';

export function ouvrirReglagesMaison(feuilles, { scenes, apresTarif, apresLumieres }) {
  if (feuilles.querySelector('.maison-feuille[open]')) return;
  const titre = el('h1', { id: 'maison-feuille-titre', texte: 'Réglages de Maison' });
  const terminer = el('button', { type: 'submit', classe: 'maison-action', autofocus: true, texte: 'Terminé' });
  const barre = el('header', { classe: 'maison-feuille-entete' }, titre, el('form', { method: 'dialog' }, terminer));
  const listeScenes = el('ul', { classe: 'maison-feuille-groupe' });
  const contenu = el('div', { classe: 'maison-feuille-corps' },
    vueTarif(apresTarif), vueReglagesAiDot(apresLumieres),
    el('section', {}, el('h2', { texte: 'Scènes' }), listeScenes));
  const feuille = el('dialog', { classe: 'maison-feuille', 'aria-labelledby': titre.id }, barre, contenu);
  feuille.addEventListener('close', () => feuille.remove(), { once: true });
  feuilles.append(feuille);
  feuille.showModal();
  void scenes.then((liste) => listeScenes.replaceChildren(...liste.map((scene) =>
    el('li', { classe: 'maison-feuille-ligne', texte: scene.nom }))));
}

function vueTarif(apresTarif) {
  const tarif = el('input', { type: 'number', min: 0, max: 100, step: 'any', inputmode: 'decimal', disabled: true,
    'aria-describedby': 'maison-tarif-aide' });
  const enregistrer = el('button', { type: 'submit', classe: 'maison-enregistrer', disabled: true, texte: 'Enregistrer' });
  const etat = el('p', { classe: 'maison-feuille-note', role: 'status' });
  const unite = el('span', { classe: 'maison-feuille-secondaire', texte: '€/kWh' });
  const formulaire = el('form', { classe: 'maison-feuille-groupe', onsubmit: async (e) => {
    e.preventDefault();
    if (enregistrer.disabled) return;
    const tarifKwh = tarif.value === '' ? null : tarif.valueAsNumber;
    tarif.disabled = enregistrer.disabled = true;
    etat.textContent = 'Enregistrement…';
    // Le document et sa révision sont relus pour conserver les autres réglages et refuser une écriture concurrente.
    const lecture = await api('disposition');
    const disposition = lecture.donnees;
    const r = lecture.ok && disposition?.reglages
      ? await api('disposition', { method: 'PUT', corps: { ...disposition,
        reglages: { ...disposition.reglages, maison: { ...disposition.reglages.maison, tarifKwh } },
      } }) : lecture;
    etat.textContent = r.ok && r.donnees?.reglages?.maison
      ? 'Tarif enregistré.' : r.statut === 409 ? 'La disposition a changé. Réessayez.' : 'Impossible d’enregistrer le tarif.';
    tarif.disabled = enregistrer.disabled = false;
    if (r.ok && r.donnees?.reglages?.maison) apresTarif(r.donnees);
  } },
    el('label', { classe: 'maison-feuille-ligne' },
      el('span', { texte: 'Tarif du kWh' }), el('span', { classe: 'maison-feuille-champs' }, tarif, unite)),
    el('div', { classe: 'maison-feuille-actions' }, etat, enregistrer));
  void api('prive/maison/energie').then((r) => {
    if (!r.ok || !r.donnees) { etat.textContent = 'Tarif indisponible.'; return; }
    tarif.value = r.donnees.tarifKwh ?? '';
    tarif.disabled = enregistrer.disabled = false;
  });
  return el('section', {}, el('h2', { texte: 'Énergie' }), formulaire,
    el('p', { id: 'maison-tarif-aide', classe: 'maison-feuille-note', texte: 'Facultatif. Le tarif sert à estimer le coût de la consommation.' }));
}
