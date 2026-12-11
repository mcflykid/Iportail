// En développement le registre lit les dossiers livrés. Dans l’image, la sélection Docker pose
// ici l’index produit avec les mêmes règles, avant tout retrait de dossier.
import { fileURLToPath } from 'node:url';
import { lireRoutesReservees } from './index-routes-modules.js';

export const ROUTES_RESERVEES = Object.freeze(lireRoutesReservees(fileURLToPath(new URL('../../modules', import.meta.url)), { strict: false }));
export const manifestesReserves = () => Object.entries(ROUTES_RESERVEES).map(([id, routes]) => [id, { routes }]);
