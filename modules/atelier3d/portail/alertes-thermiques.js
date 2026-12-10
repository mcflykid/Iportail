import { el } from '/app/socle.js';

const ZONES = { buse: 'Buse', plateau: 'Plateau' };
const TITRES = { lente: 'Chauffe lente', baisse: 'Température en baisse', mesure_incoherente: 'Mesure incohérente' };
const SOURCES = { cloud_http: 'HTTP Cloud', cloud_mqtt: 'MQTT' };

function texte(sel, suivant) {
  if (sel.textContent !== suivant) sel.textContent = suivant;
}

export function creerAlertesThermiques(repli, formater, duree, horodatage) {
  const titre = el('h2', { id: 'atelier3d-titre-alertes-thermiques', texte: 'Chauffe à surveiller' });
  const listes = el('ul', {});
  const panneau = el('section', { classe: 'atelier3d-carte atelier3d-alerte-machine atelier3d-alertes-thermiques',
    'aria-labelledby': titre.id, hidden: true }, titre, listes);
  const annonce = el('span', { classe: 'sr-only', role: 'status' });
  const element = el('div', {}, annonce, panneau);
  const lignes = new Map(), masques = new Set();

  function retirer(id) {
    const ligne = lignes.get(id);
    if (!ligne) return;
    if (ligne.masquer === document.activeElement) repli.focus();
    ligne.item.remove();
    lignes.delete(id);
  }

  function ajouter(alerte, libelle) {
    const mesure = el('p'), etat = el('p'), provenance = el('p');
    const masquer = el('button', { type: 'button', texte: 'Masquer cet épisode',
      'aria-label': 'Masquer cet épisode · ' + ZONES[alerte.zone], onclick: () => {
        masques.add(alerte.id);
        retirer(alerte.id);
        panneau.hidden = lignes.size === 0;
        repli.focus();
      } });
    const texteAlerte = el('div', { classe: 'atelier3d-alerte-thermique-texte' },
      el('h3', { texte: libelle }), mesure, etat, provenance);
    const item = el('li', {}, texteAlerte, masquer);
    listes.append(item);
    const ligne = { item, mesure, etat, provenance, masquer };
    lignes.set(alerte.id, ligne);
    return ligne;
  }

  function afficher(alertes = [], archive = false) {
    const visibles = alertes.filter(alerte => Object.hasOwn(ZONES, alerte.zone) && Object.hasOwn(TITRES, alerte.type));
    const actives = new Set(visibles.map(alerte => alerte.id));
    for (const id of masques) if (!actives.has(id)) masques.delete(id);
    for (const id of lignes.keys()) if (!actives.has(id)) retirer(id);
    const nouvelles = [];
    for (const alerte of visibles) {
      if (masques.has(alerte.id)) continue;
      const libelle = ZONES[alerte.zone] + ' · ' + TITRES[alerte.type];
      const suspendue = alerte.suspendue || archive;
      let ligne = lignes.get(alerte.id);
      if (!ligne) {
        ligne = ajouter(alerte, libelle);
        nouvelles.push(libelle + (suspendue ? '. Suivi interrompu' : ''));
      }
      const consigne = 'Consigne ' + formater(alerte.consigne, ' °C');
      texte(ligne.mesure, alerte.type === 'mesure_incoherente'
        ? 'Relevé hors plage. ' + consigne + '.'
        : formater(alerte.mesure, ' °C') + ' mesurés. ' + consigne + '. ' +
          'Écart observé pendant ' + duree(alerte.duree_s / 60) + ' avant le signalement.');
      texte(ligne.etat, suspendue ? 'Suivi interrompu. Dernier état connu.'
        : alerte.fixe ? 'Température constante au déclenchement.' : '');
      const heure = horodatage(alerte.horodatage);
      ligne.provenance.replaceChildren(SOURCES[alerte.source] ?? '', ' · ', heure);
    }
    panneau.hidden = lignes.size === 0;
    if (nouvelles.length) annonce.textContent = nouvelles.join('. ') + '.';
    else if (!lignes.size) annonce.textContent = '';
  }

  return { element, afficher };
}
