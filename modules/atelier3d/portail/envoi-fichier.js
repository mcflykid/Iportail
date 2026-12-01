import { el } from '/app/dom.js';
import { lireCsrf } from '/app/connexion.js';

const ROUTE = '/admin/api/prive/atelier3d/fichiers-cloud/envoi';
const MAX_OCTETS = 100 * 1024 * 1024;
const MESSAGES = {
  indexe: 'Fichier ajouté au Cloud.',
  quota_indisponible: 'Espace Cloud insuffisant ou indisponible.',
  refuse: 'Envoi refusé. Le fichier n’a pas été ajouté.',
  incertain: 'Résultat incertain. Vérifiez le dossier Racine avant tout nouvel envoi.',
};

export function creerEnvoiFichier(autorise, actualiser) {
  const fichier = el('input', { type: 'file', accept: '.gcode', required: true });
  const bouton = el('button', { type: 'submit', texte: 'Envoyer au Cloud' });
  const statut = el('p', { role: 'status' });
  const envoi = el('progress', { 'aria-label': 'Envoi vers le Cloud', hidden: true });
  const form = el('form', { 'aria-label': 'Envoyer un fichier Cloud' },
    el('label', {}, 'Fichier G-code', fichier),
    el('p', { texte: 'Dépôt dans le dossier Racine, jusqu’à 100 Mio.' }), bouton);
  const element = el('details', { classe: 'atelier3d-carte atelier3d-envoi-cloud', hidden: true },
    el('summary', { texte: 'Envoyer un fichier' }), form, envoi, statut);
  let enCours = false;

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
    enCours = fichier.disabled = true;
    bouton.setAttribute('aria-disabled', 'true');
    envoi.hidden = false;
    statut.textContent = 'Envoi et indexation de ' + choisi.name + '…';
    try {
      const rep = await fetch(ROUTE, { method: 'POST', credentials: 'same-origin', headers: {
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
      statut.textContent = (MESSAGES[resultat.etat] ?? MESSAGES.incertain) +
        (resultat.reservation_liberee === false ? ' Libération de la réservation Cloud non confirmée.' : '');
      if (resultat.etat === 'indexe') {
        fichier.value = '';
        actualiser();
      }
    } catch {
      if (autorise() && element.isConnected) statut.textContent = MESSAGES.incertain;
    } finally {
      enCours = fichier.disabled = false;
      envoi.hidden = true;
      bouton.removeAttribute('aria-disabled');
    }
  });

  fichier.addEventListener('change', () => { if (!enCours) statut.textContent = ''; });
  return element;
}
