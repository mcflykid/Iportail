import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';
import { vueReglagesAiDot } from './aidot-reglages.js';
import { ouvrirFeuilleMaison } from './maison-feuille.js';

export function ouvrirReglagesMaison(feuilles, { scenes, apresTarif, apresLumieres, focusTarif = false, retour = document.activeElement }) {
  if (feuilles.querySelector('.maison-feuille[open]')) return;
  const titre = el('h1', { id: 'maison-feuille-titre', texte: 'Réglages de Maison' });
  const terminer = el('button', { type: 'submit', classe: 'maison-action', autofocus: true, texte: 'Terminé' });
  const barre = el('header', { classe: 'maison-feuille-entete' }, titre, el('form', { method: 'dialog' }, terminer));
  const listeScenes = el('ul', { classe: 'maison-feuille-groupe' });
  // L'appairage Hue n'est chargé qu'à l'ouverture des réglages : l'ouverture de Maison ne dépend pas de ce module.
  const sectionHue = el('section');
  void import('./hue-appairage.js').then((m) => sectionHue.replaceWith(m.vueAppairageHue({ apres: apresLumieres })),
    () => sectionHue.replaceChildren(el('p', { classe: 'maison-feuille-note', texte: 'Appairage Hue indisponible.' })));
  const contenu = el('div', { classe: 'maison-feuille-corps' },
    vueTarif(apresTarif, focusTarif), sectionHue, vueReglagesAiDot(apresLumieres),
    el('section', {}, el('h2', { texte: 'Scènes' }), listeScenes));
  // Un seul « Enregistrer » : il envoie, l’un après l’autre, les formulaires modifiés.
  const tout = el('button', { type: 'button', classe: 'maison-enregistrer', disabled: true, texte: 'Enregistrer',
    onclick: async () => {
      tout.disabled = true;
      for (const formulaire of contenu.querySelectorAll('form[data-modifie]')) await formulaire.enregistrer();
      tout.disabled = !contenu.querySelector('form[data-modifie]');
    } });
  contenu.addEventListener('input', (e) => {
    const formulaire = e.target.closest('form');
    if (!formulaire) return;
    formulaire.dataset.modifie = '';
    tout.disabled = false;
  });
  const feuille = el('dialog', { classe: 'maison-feuille', 'aria-labelledby': titre.id }, barre, contenu,
    el('footer', { classe: 'maison-feuille-pied' }, tout));
  feuille.addEventListener('close', () => {
    feuille.remove();
    if (retour?.isConnected) retour.focus();
    else document.querySelector('.maison-ouvrir-reglages')?.focus();
  }, { once: true });
  ouvrirFeuilleMaison(feuilles, feuille);
  void Promise.resolve(scenes ?? []).then((liste) => listeScenes.replaceChildren(...liste.map((scene) =>
    el('li', { classe: 'maison-feuille-ligne', texte: scene.nom }))));
}

function vueTarif(apresTarif, focusTarif) {
  const tarif = el('input', { type: 'number', min: 0, max: 100, step: 'any', inputmode: 'decimal', disabled: true,
    'aria-describedby': 'maison-tarif-aide' });
  const etat = el('p', { classe: 'maison-feuille-note', role: 'status' });
  const unite = el('span', { classe: 'maison-feuille-secondaire', texte: '€/kWh' });
  const formulaire = el('form', { classe: 'maison-feuille-groupe', onsubmit: (e) => { e.preventDefault(); void formulaire.enregistrer(); } },
    el('label', { classe: 'maison-feuille-ligne' },
      el('span', { texte: 'Tarif du kWh' }), el('span', { classe: 'maison-feuille-champs' }, tarif, unite)),
    el('div', { classe: 'maison-feuille-actions' }, etat));
  formulaire.enregistrer = async () => {
    if (tarif.disabled) return false;
    const tarifKwh = tarif.value === '' ? null : tarif.valueAsNumber;
    tarif.disabled = true;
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
    tarif.disabled = false;
    if (!r.ok || !r.donnees?.reglages?.maison) return false;
    delete formulaire.dataset.modifie;
    apresTarif(r.donnees);
    return true;
  };
  void api('prive/maison/energie').then((r) => {
    if (!r.ok || !r.donnees) { etat.textContent = 'Tarif indisponible.'; return; }
    tarif.value = r.donnees.tarifKwh ?? '';
    tarif.disabled = false;
    const feuille = tarif.closest('dialog');
    if (focusTarif && feuille?.open && document.activeElement?.matches('.maison-action')) tarif.focus();
  });
  return el('section', {}, el('h2', { texte: 'Énergie' }), formulaire,
    el('p', { id: 'maison-tarif-aide', classe: 'maison-feuille-note', texte: 'Indiquez le prix TTC du kWh figurant sur votre facture. Ce prix sert aux estimations hors abonnement quand aucun tarif Enedis n’est configuré, et au calcul du coût des appareils.' }));
}
