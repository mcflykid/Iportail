import { el } from '/app/socle.js';

const noms = ['Bibliothèque', 'Sujets', 'Chaînes'];
const cle = 'actualites.rubriques';

export function creerRubriques() {
  let choix;
  try { choix = JSON.parse(localStorage.getItem(cle)); } catch { /* Stockage facultatif. */ }
  const connus = liste => noms.filter(n => Array.isArray(liste) && liste.includes(n));
  const ordre = [...new Set([...(Array.isArray(choix?.ordre) ? choix.ordre.filter(n => noms.includes(n)) : []), ...noms])];
  const masques = new Set(connus(choix?.masques));
  const fermes = new Set(connus(choix?.fermes));
  function enregistrer() {
    try { localStorage.setItem(cle, JSON.stringify({ ordre, masques: [...masques], fermes: [...fermes] })); }
    catch { /* Conserver les changements en mémoire. */ }
  }

  const panneau = el('div', { classe: 'actualites-rubriques' });
  let groupes = {};
  let edition = false;
  const modifier = el('button', { type: 'button', texte: 'Modifier', onclick: () => {
    edition = !edition;
    modifier.textContent = edition ? 'Terminé' : 'Modifier';
    afficher();
  } });

  function section(nom) {
    const details = el('details', { classe: 'actualites-groupe', open: !fermes.has(nom) },
      el('summary', { texte: nom }), groupes[nom]);
    details.addEventListener('toggle', () => {
      if (!panneau.contains(details)) return;
      if (details.open) fermes.delete(nom);
      else fermes.add(nom);
      enregistrer();
    });
    return details;
  }

  function afficher() {
    const visibles = ordre.filter(n => groupes[n] && (edition || !masques.has(n)));
    modifier.hidden = !ordre.some(n => groupes[n]);
    panneau.replaceChildren(...visibles.map((nom, i) => {
      if (!edition) return section(nom);
      function action(libelle, texte, sens = 0) {
        const voisin = visibles[i + sens];
        return el('button', { type: 'button', texte, 'aria-label': libelle + ' ' + nom, disabled: !voisin, onclick: () => {
          if (sens) {
            const a = ordre.indexOf(nom), b = ordre.indexOf(voisin);
            [ordre[a], ordre[b]] = [voisin, nom];
          } else if (masques.has(nom)) masques.delete(nom);
          else masques.add(nom);
          enregistrer();
          afficher();
          const ligne = panneau.querySelector('[data-groupe="' + nom + '"]');
          const cible = ligne.querySelectorAll('button')[sens + 1];
          (cible.disabled ? ligne.querySelectorAll('button')[1] : cible).focus();
        } });
      }
      return el('div', { classe: 'actualites-edition', 'data-groupe': nom }, el('strong', { texte: nom }),
        action('Monter', '↑', -1), masques.has(nom) ? action('Afficher', 'Afficher') : action('Masquer', 'Masquer'),
        action('Descendre', '↓', 1));
    }));
  }
  return { modifier, panneau, remplir(valeurs) { groupes = valeurs; afficher(); } };
}
