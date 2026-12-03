import { el, lireReponsePortail } from '/app/dom.js';
import { lireCsrf } from '/app/connexion.js';

const ROUTE = '/admin/api/prive/atelier3d/fichiers-cloud/envoi';
const MAX_OCTETS = 100 * 1024 * 1024;
const MESSAGES = {
  indexe: 'Fichier ajouté au Cloud.',
  quota_indisponible: 'Espace Cloud insuffisant ou indisponible.',
  refuse: 'Envoi refusé. Le fichier n’a pas été ajouté.',
  incertain: 'Résultat incertain. Vérifiez le dossier Racine avant tout nouvel envoi.',
};

export function creerEnvoiFichier(autorise, actualiser, preparerLancement) {
  const fichier = el('input', { type: 'file', accept: '.gcode', required: true });
  const bouton = el('button', { type: 'submit', texte: 'Envoyer au Cloud' });
  const preparer = el('button', { type: 'submit', texte: 'Envoyer et préparer l’impression',
    'aria-haspopup': 'dialog', hidden: true });
  const annuler = el('button', { type: 'button', texte: 'Annuler la préparation', hidden: true });
  const titre = el('summary', { texte: 'Envoyer un fichier' });
  const statut = el('p', { role: 'status' });
  const envoi = el('progress', { 'aria-label': 'Envoi vers le Cloud', hidden: true });
  const form = el('form', { 'aria-label': 'Envoyer un fichier Cloud' },
    el('label', {}, 'Fichier G-code', fichier),
    el('p', { texte: 'Dépôt dans le dossier Racine, jusqu’à 100 Mio.' }),
    el('div', { classe: 'atelier3d-actions' }, bouton, preparer, annuler));
  const element = el('details', { classe: 'atelier3d-carte atelier3d-envoi-cloud', hidden: true },
    titre, form, envoi, statut);
  let enCours = false;
  let imprimante = null;
  let preparation = null;

  function annulerPreparation() {
    if (!preparation) return;
    statut.textContent = preparation.indexe ? 'Fichier ajouté au Cloud. Préparation annulée.'
      : 'Préparation annulée. Le dépôt peut se terminer dans Racine.';
    preparation = null;
    if (document.activeElement === annuler) titre.focus({ preventScroll: true });
    annuler.hidden = true;
  }
  annuler.addEventListener('click', annulerPreparation);
  element.addEventListener('toggle', () => { if (!element.open) annulerPreparation(); });

  form.addEventListener('submit', async evenement => {
    evenement.preventDefault();
    const choisi = fichier.files[0];
    const csrf = lireCsrf();
    if (element.hidden || enCours || !choisi || !csrf || !autorise()) return;
    if (!/\.gcode$/i.test(choisi.name) || choisi.size === 0 || choisi.size > MAX_OCTETS) {
      statut.textContent = 'Choisissez un fichier G-code de 100 Mio maximum.';
      fichier.focus();
      return;
    }
    const combiner = evenement.submitter === preparer;
    if (combiner && !imprimante) return;
    const intention = combiner ? { imprimante, indexe: false } : null;
    const active = () => preparation === intention && element.open && !element.hidden && autorise();
    preparation = intention;
    annuler.hidden = !intention;
    enCours = fichier.disabled = true;
    bouton.setAttribute('aria-disabled', 'true');
    preparer.setAttribute('aria-disabled', 'true');
    envoi.hidden = false;
    statut.textContent = 'Envoi et indexation de ' + choisi.name + '…';
    try {
      const rep = await lireReponsePortail(ROUTE, { method: 'POST', credentials: 'same-origin', headers: {
        'X-CSRF': csrf, 'Content-Type': 'application/octet-stream',
        'X-Atelier-Fichier': encodeURIComponent(choisi.name),
      }, body: choisi });
      if (!autorise() || !element.isConnected) return;
      if (!rep.ok) {
        statut.textContent = rep.status === 400 ? 'Le contenu ou le nom du fichier G-code est invalide.'
          : rep.status === 409 ? 'Un envoi est déjà en cours ou le compte Cloud est indisponible.'
          : rep.status === 413 ? 'Le fichier dépasse 100 Mio.'
          : rep.status === 429 ? 'Trop d’envois récents. Réessayez dans quelques minutes.' : MESSAGES.incertain;
        return;
      }
      const resultat = await rep.json();
      const annulee = intention && !active();
      const message = resultat.etat === 'indexe' && annulee
        ? 'Fichier ajouté au Cloud. Préparation annulée.' : (MESSAGES[resultat.etat] ?? MESSAGES.incertain);
      statut.textContent = message +
        (resultat.reservation_liberee === false ? ' Libération de la réservation Cloud non confirmée.' : '');
      if (resultat.etat === 'indexe') {
        fichier.value = '';
        envoi.hidden = true;
        if (intention) intention.indexe = true;
        const catalogue = await actualiser();
        if (!intention || !active()) return;
        const depose = catalogue?.find(ligne => ligne.reference === resultat.reference && ligne.gcode_associe);
        if (!depose) {
          statut.textContent = 'Fichier ajouté au Cloud. Dès que le G-code est associé, préparez l’impression depuis Racine.';
          return;
        }
        await preparerLancement(depose, preparer, active);
      }
    } catch {
      if (autorise() && element.isConnected) statut.textContent = intention?.indexe
        ? 'Fichier ajouté au Cloud. Préparez l’impression depuis Racine.' : MESSAGES.incertain;
    } finally {
      preparation = null;
      if (document.activeElement === annuler) titre.focus({ preventScroll: true });
      annuler.hidden = true;
      enCours = fichier.disabled = false;
      envoi.hidden = true;
      bouton.removeAttribute('aria-disabled');
      preparer.removeAttribute('aria-disabled');
    }
  });

  fichier.addEventListener('change', () => { if (!enCours) statut.textContent = ''; });
  return { element, annulerPreparation, afficher(autorisee, cible) {
    if (!autorisee || preparation?.imprimante !== cible) annulerPreparation();
    imprimante = cible;
    preparer.hidden = !imprimante;
    element.hidden = !autorisee;
  } };
}
