import { el, jsonGet, lireReponsePortail } from '/app/dom.js';
import { lireCsrf } from '/app/connexion.js';

const ROUTE = '/admin/api/prive/atelier3d/historique/originaux';
const MIO = 1024 * 1024;
const formatTaille = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
function tailleLisible(octets) {
  if (octets < 1024) return formatTaille.format(octets) + ' o';
  return octets < MIO ? formatTaille.format(octets / 1024) + ' Kio' : formatTaille.format(octets / MIO) + ' Mio';
}

export function creerOriginaux(commandesActives) {
  const titre = el('summary', { texte: 'Originaux archivés' });
  const liste = el('ul', { classe: 'atelier3d-originaux-liste' });
  const espace = el('p', {});
  const statut = el('p', { role: 'status' });
  const fichier = el('input', { type: 'file', accept: '.gcode,.gcode.3mf', required: true });
  const deposer = el('button', { type: 'submit', texte: 'Archiver le fichier' });
  const depot = el('form', { hidden: true },
    el('label', {}, 'Fichier original', fichier),
    el('p', { texte: 'G-code ou G-code 3MF, jusqu’à 100 Mio.' }), deposer);
  const question = el('p', {});
  const annuler = el('button', { type: 'button', texte: 'Annuler' });
  const retirer = el('button', { type: 'button', texte: 'Retirer de l’archive', classe: 'atelier3d-retirer-original' });
  const confirmation = el('div', { hidden: true }, question, el('div', { classe: 'atelier3d-actions' }, annuler, retirer));
  const contenu = el('div', {}, statut, liste, confirmation, espace, depot);
  const element = el('details', { classe: 'atelier3d-originaux', hidden: true }, titre, contenu);
  let reference = null;
  let operation = null;
  let selection = null;
  let placeDisponible = false;

  function adresse(action = '', original) {
    return ROUTE + action + '?' + new URLSearchParams({ ref: reference, ...(original && { original }) });
  }

  function annulerRetrait() {
    selection?.bouton.focus({ preventScroll: true });
    selection = null;
    confirmation.hidden = true;
    depot.hidden = !commandesActives() || !placeDisponible;
  }
  annuler.addEventListener('click', annulerRetrait);

  function afficher(vue) {
    liste.replaceChildren(...vue.originaux.map(original => {
      const bouton = commandesActives() ? el('button', { type: 'button', texte: 'Retirer',
        'aria-label': 'Retirer ' + original.nom, onclick: () => {
          if (operation) return;
          selection = { original, bouton };
          question.textContent = 'Retirer « ' + original.nom + ' » de cette fiche ?';
          statut.textContent = '';
          depot.hidden = true;
          confirmation.hidden = false;
          annuler.focus();
        } }) : null;
      return el('li', {}, el('span', { texte: original.nom }), el('small', { texte: tailleLisible(original.octets) }),
        el('div', { classe: 'atelier3d-actions' },
          el('a', { classe: 'atelier3d-telecharger', texte: 'Télécharger',
            href: adresse('/telechargement', original.reference), download: '',
            'aria-label': 'Télécharger ' + original.nom }), bouton));
    }));
    placeDisponible = vue.place_disponible === true;
    espace.textContent = (vue.originaux.length ? '' : 'Aucun original archivé pour cette impression. ') +
      'Espace de l’archive locale · ' + tailleLisible(vue.octets_utilises) + ' / ' + tailleLisible(vue.quota_octets) +
      (placeDisponible ? '' : '. Limite d’archivage atteinte.');
    depot.hidden = !commandesActives() || !placeDisponible;
  }

  async function actualiser(controle) {
    const vue = await jsonGet(adresse(), { signal: controle.signal });
    if (!controle.signal.aborted) afficher(vue);
  }

  async function executer(action = '', choisi = null) {
    const csrf = lireCsrf();
    if (!reference || !element.open || operation || (action && (!csrf || !commandesActives()))) return;
    const controle = operation = new AbortController();
    const cible = selection;
    fichier.disabled = deposer.disabled = retirer.disabled = annuler.disabled = true;
    liste.setAttribute('aria-busy', 'true');
    statut.textContent = choisi ? 'Archivage de ' + choisi.name + '…' : action ? 'Retrait de l’original…' : 'Lecture des originaux…';
    let confirme = false;
    try {
      if (action) {
        const rep = await lireReponsePortail(adresse(action, cible?.original.reference), {
          method: 'POST', credentials: 'same-origin', signal: controle.signal, headers: {
            'X-CSRF': csrf, 'Content-Type': choisi ? 'application/octet-stream' : 'application/json',
            ...(choisi && { 'X-Atelier-Fichier': encodeURIComponent(choisi.name) }),
          }, body: choisi ?? '{}',
        });
        if (!rep.ok) {
          statut.textContent = rep.status === 400 ? 'Le fichier sélectionné ne correspond pas au format attendu.'
            : rep.status === 409 ? 'Archive pleine ou déjà utilisée. Réessayez après avoir vérifié l’espace disponible.'
              : 'Action indisponible. Rouvrez la fiche puis réessayez.';
          return;
        }
        confirme = true;
        if (choisi) fichier.value = '';
        if (cible) {
          titre.focus({ preventScroll: true });
          selection = null;
          confirmation.hidden = true;
        }
      }
      await actualiser(controle);
      if (!controle.signal.aborted) statut.textContent = action ? (choisi ? 'Fichier archivé.' : 'Original retiré.') : '';
    } catch {
      if (!controle.signal.aborted) statut.textContent = confirme ? 'Liste indisponible. Rouvrez la section pour la relire.'
        : 'Archive indisponible. Rouvrez la section pour actualiser la liste.';
    } finally {
      if (operation === controle) {
        operation = null;
        fichier.disabled = deposer.disabled = retirer.disabled = annuler.disabled = false;
        liste.removeAttribute('aria-busy');
      }
    }
  }

  depot.addEventListener('submit', event => {
    event.preventDefault();
    const choisi = fichier.files[0];
    if (!choisi || operation) return;
    if (!/\.gcode(?:\.3mf)?$/i.test(choisi.name) || choisi.size < 1 || choisi.size > 100 * MIO) {
      statut.textContent = 'Choisissez un G-code ou G-code 3MF de 100 Mio maximum.';
      fichier.focus();
      return;
    }
    void executer('/depot', choisi);
  });
  retirer.addEventListener('click', () => { if (selection) void executer('/retirer'); });

  function reinitialiser() {
    operation?.abort();
    operation = selection = null;
    placeDisponible = false;
    liste.removeAttribute('aria-busy');
    fichier.disabled = deposer.disabled = retirer.disabled = annuler.disabled = false;
    fichier.value = '';
    depot.hidden = confirmation.hidden = true;
    espace.textContent = statut.textContent = '';
    liste.replaceChildren();
  }

  element.addEventListener('toggle', () => {
    if (element.open) void executer();
    else reinitialiser();
  });

  function fermer() {
    reference = null;
    element.open = false;
    element.hidden = true;
    reinitialiser();
  }

  return { element, fermer, afficherFiche(fiche, ref) {
    fermer();
    if (['terminee', 'arretee'].includes(fiche.etat)) {
      reference = ref;
      element.hidden = false;
    }
  } };
}
