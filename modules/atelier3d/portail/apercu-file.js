import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

// Aperçu de la file d’attente sur le résumé, en lecture seule : la même route GET que la gestion,
// aucune écriture. Monter, descendre, retirer et lancer restent dans Fichiers (bouton « Gérer la file »).
const ROUTE = 'prive/atelier3d/file-attente';
const VISIBLES = 3;

// deborde() indique si le résumé dépasse l’écran alors qu’il doit y tenir (tablette, bureau) :
// l’aperçu cède alors ses dernières lignes, annoncées par « Gérer la file (+N) ».
export function creerApercuFile(gerer, deborde = () => false) {
  const titre = el('h2', { id: 'atelier3d-titre-apercu-file', texte: 'File d’attente' });
  const nombre = el('span', { classe: 'atelier3d-nombre-file' });
  const etat = el('p', { role: 'status' });
  const liste = el('ol', { classe: 'atelier3d-apercu-file' });
  const reste = el('span', {});
  const bouton = el('button', { type: 'button', onclick: gerer }, 'Gérer la file', reste);
  const element = el('section', { classe: 'atelier3d-carte atelier3d-carte-file', 'aria-labelledby': titre.id },
    titre, nombre, etat, liste, bouton);
  // enPanne : le dernier état du lecteur a échoué. Aucune relecture ne remet alors une liste à l’écran
  // (#574) ; seul un nouvel état valide, signalé par retablir(), rouvre la lecture de la file.
  let generation = 0, total = 0, enPanne = false;

  function ajuster() {
    const lignes = [...liste.children];
    for (const ligne of lignes) ligne.hidden = false;
    let visibles = lignes.length;
    while (visibles > 1 && deborde()) lignes[--visibles].hidden = true;
    reste.textContent = total > visibles ? ' (+' + (total - visibles) + ')' : '';
  }

  function afficher(entrees) {
    total = entrees?.length ?? 0;
    nombre.textContent = entrees ? (total === 1 ? '1 fichier' : total + ' fichiers') : '';
    etat.textContent = !entrees ? etat.textContent : total ? '' : 'La file d’attente est vide.';
    liste.replaceChildren(...(entrees ?? []).slice(0, VISIBLES).map((entree, index) => el('li', {},
      el('bdi', { texte: entree.nom, title: entree.nom }),
      index === 0 ? el('span', { classe: 'atelier3d-badge-suivante', texte: 'Suivante' }) : null,
      entree.a_verifier === true ? el('small', { texte: 'Envoi à vérifier' }) : null)));
    ajuster();
  }

  async function actualiser(imprimante) {
    const tour = ++generation;
    if (!imprimante) {
      etat.textContent = 'Sélectionnez une imprimante pour consulter sa file.';
      return afficher(null);
    }
    if (enPanne) return indisponible();
    const r = await api(ROUTE + '?' + new URLSearchParams({ imprimante }));
    // Une réponse tardive (lecture lancée avant une panne ou un changement) n’écrase jamais un état plus récent.
    if (tour !== generation || enPanne) return;
    if (!r.ok || r.donnees?.imprimante !== imprimante || !Array.isArray(r.donnees.entrees)) {
      etat.textContent = 'File d’attente indisponible.';
      return afficher(null);
    }
    afficher(r.donnees.entrees);
  }

  // Une lecture en cours devient caduque (changement d’imprimante, fermeture de l’app).
  function oublier() {
    generation++;
  }

  function indisponible() {
    etat.textContent = 'File d’attente indisponible.';
    afficher(null);
  }

  // Lecteur indisponible : pas d’ancienne liste présentée comme actuelle, ni maintenant ni à la relecture.
  function vider() {
    generation++;
    enPanne = true;
    indisponible();
  }

  // Le lecteur répond de nouveau : la prochaine actualisation relit la file.
  function retablir() {
    enPanne = false;
  }

  return { element, actualiser, oublier, ajuster, vider, retablir };
}
