import { notifierModule } from '../prive/contributions-modules.js';

// Ferme la réception sur l’identité déjà validée par l’assemblage hôte.
export function creerReceptionNotificationsModules({ id, declarations, notifier }) {
  if (typeof notifier !== 'function') throw new TypeError('Récepteur de notifications invalide.');
  const recevoir = notifierModule(id, declarations, (type, detail) => notifier({
    module: id, type, libelle: declarations[type].libelle, destination: id, detail,
  }));
  return recevoir;
}
