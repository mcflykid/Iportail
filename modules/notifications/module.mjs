// App Notifications : couche HTTP de l’historique de 7 jours et des pauses Discord par source.
// Les données et la règle d’acheminement restent dans le cœur (server/notifications.js). Le routeur des modules
// impose déjà une vraie session, l’origine exacte et le jeton CSRF des écritures.
import { lireJson, repondreErreur, repondreJson } from '../../server/securite.js';

const RACINE = '/admin/api/prive/notifications/';
const HISTORIQUE = RACINE + 'historique';
const PAUSES = RACINE + 'pauses';
const ENTETES = { 'Cache-Control': 'private, no-store' };
const MAX_IDS = 500;
// Forme seulement : le cœur vérifie que la source existe, qu’elle n’est pas la sécurité et que la durée est connue.
const SOURCE = /^[a-z][a-z-]{0,31}$/;
const DUREE = /^(?:30min|1h|4h|8h)$/;

const idsValides = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= MAX_IDS &&
  ids.every((id) => Number.isSafeInteger(id) && id > 0);
const sourceValide = (source) => typeof source === 'string' && SOURCE.test(source);

export function creerModule({ accesNotifications } = {}) {
  // Sans accès au centre (registre chargé seul), le module reste découvert et répond « indisponible ».
  const acces = accesNotifications;
  return {
    accepte: (chemin) => chemin === HISTORIQUE || chemin === HISTORIQUE + '/lire' || chemin === HISTORIQUE + '/effacer' ||
      chemin === PAUSES || chemin.startsWith(PAUSES + '/'),
    async servir(req, res, url) {
      const chemin = url.pathname;
      if (!acces) return repondreErreur(res, 503);
      try {
        if (chemin === HISTORIQUE) {
          if (req.method !== 'GET') return repondreErreur(res, 405);
          const { entrees, pauses, retention } = acces.lireHistorique();
          return repondreJson(res, 200, { entrees, pauses, retention }, ENTETES);
        }
        if (chemin === HISTORIQUE + '/lire' || chemin === HISTORIQUE + '/effacer') {
          if (req.method !== 'POST') return repondreErreur(res, 405);
          const { ids } = await lireJson(req, 8192) ?? {};
          if (!idsValides(ids)) return repondreErreur(res, 400);
          // Les alertes de sécurité restent : seul le cœur décide de ce qui s’efface.
          if (chemin.endsWith('/lire')) acces.marquerLues(ids);
          else acces.effacerHistorique(ids);
          return repondreJson(res, 200, { ok: true }, ENTETES);
        }
        if (chemin === PAUSES) {
          if (req.method !== 'PUT') return repondreErreur(res, 405);
          const { source, duree } = await lireJson(req, 512) ?? {};
          if (!sourceValide(source) || typeof duree !== 'string' || !DUREE.test(duree)) return repondreErreur(res, 400);
          const pause = acces.mettreEnPause(source, duree);
          return pause ? repondreJson(res, 200, pause, ENTETES) : repondreErreur(res, 400);
        }
        const source = chemin.slice(PAUSES.length + 1);
        if (req.method !== 'DELETE') return repondreErreur(res, 405);
        if (!sourceValide(source) || !acces.reprendre(source)) return repondreErreur(res, 404);
        return repondreJson(res, 200, { ok: true }, ENTETES);
      } catch (e) {
        return repondreErreur(res, e?.statut === 400 || e?.statut === 413 ? e.statut : 503);
      }
    },
  };
}
