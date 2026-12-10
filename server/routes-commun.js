// Sentinelle des familles de routes et aides des widgets, communes aux routes publiques et privées (#811).
import { CADENCES } from '../web/public/cadences-sources.js';
import { entetesReleve } from './releve.js';
import { repondreJson, repondreErreur } from './securite.js';

// Une famille rend NON_TRAITEE quand aucune de ses routes ne correspond : la porte passe à la suivante.
export const NON_TRAITEE = Symbol('route non traitée');

const WIDGETS_SOURCES = new Set(['lecture', 'sorties', 'classement', 'historique']);
const DISQUES = new Set(['nexus', 'synology']);

export function creerAidesWidgets(app) {
  const { journal, tracerWidget } = app;
  const dernieresPannesWidgets = new Map();
  function signalerPanneWidget(message) {
    // Les appelants fournissent des libellés fixes ou des noms de route validés.
    const maintenant = Date.now();
    if (maintenant < (dernieresPannesWidgets.get(message) ?? 0)) return;
    dernieresPannesWidgets.set(message, maintenant + CADENCES.meteo);
    journal(message);
  }
  async function lireWidgetJournalise(source, lire) {
    const debut = performance.now();
    try {
      const valeur = await lire();
      tracerWidget(source, performance.now() - debut, { demo: valeur?.demo, releve: entetesReleve() });
      return valeur;
    } catch (erreur) {
      tracerWidget(source, performance.now() - debut, { erreur, releve: entetesReleve() });
      throw erreur;
    }
  }

  function signalerPreparationWidget(res, erreur, delai = '5') {
    if (!erreur?.preparation) return false;
    repondreJson(res, 503, { erreur: 'Indisponible' },
      { 'Cache-Control': 'no-store', 'Retry-After': delai, 'X-Source-Preparation': '1' });
    return true;
  }

  async function servirSourceWidget(res, route, lecteur, cache, projeter = (_nom, _arg, donnees) => donnees) {
    const [, nom, arg] = route;
    // La source du classement valide la borne régionale avec le même instant que la collecte.
    const moisOk = nom === 'classement' && /^(?:[1-9]|1[0-2])$/.test(arg || '');
    const ok = nom === 'disques' ? DISQUES.has(arg) : WIDGETS_SOURCES.has(nom) && (arg === undefined || moisOk);
    if (!ok) return repondreErreur(res, 404);
    try { return repondreJson(res, 200, projeter(nom, arg, await lireWidgetJournalise(nom, () => lecteur.lire(nom, arg))), { 'Cache-Control': cache }); }
    catch (e) {
      if (e.statut === 404) return repondreErreur(res, 404);
      // Premier chargement encore en cours (#529) : le navigateur revient dans 15 s au lieu d'attendre son long cycle.
      if (signalerPreparationWidget(res, e, '15')) return;
      return repondreErreur(res, 503);
    }
  }
  return { signalerPanneWidget, lireWidgetJournalise, signalerPreparationWidget, servirSourceWidget };
}
