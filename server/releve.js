import { AsyncLocalStorage } from 'node:async_hooks';

// Fraîcheur des relevés servis par les widgets (#493, suite de #496).
// `cacheSource` sert le dernier relevé pendant le renouvellement en arrière-plan : la réponse doit donc dire
// quel âge a ce relevé et si la dernière collecte a échoué, pour que le navigateur n'affiche jamais un état
// « ok » périmé. Chaque requête HTTP ouvre un contexte ; chaque source servie y note son relevé, et
// `repondreJson` en tire des en-têtes. Hors requête (préchauffage, notifications), rien n'est noté.
const contexte = new AsyncLocalStorage();

export function avecReleves(action) {
  return contexte.run([], action);
}

export function noterReleve({ mesure, cycle, echec = false, actualisation = false }, maintenant = Date.now()) {
  const releves = contexte.getStore();
  if (!releves || !Number.isFinite(mesure) || !(cycle > 0)) return;
  releves.push({ age: Math.max(0, maintenant - mesure), cycle, echec: Boolean(echec), actualisation });
}

// En-têtes de la réponse : le relevé le plus en retard (rapporté à son cycle) l'emporte, et un seul échec suffit.
// Âge et cycle en secondes entières : aucune autre information sur la source ne sort.
export function entetesReleve() {
  const releves = contexte.getStore();
  if (!releves?.length) return {};
  const pire = releves.reduce((a, b) => (b.age / b.cycle > a.age / a.cycle ? b : a));
  return {
    'X-Releve-Age': String(Math.floor(pire.age / 1000)),
    'X-Releve-Cycle': String(Math.max(1, Math.round(pire.cycle / 1000))),
    ...(releves.some((r) => r.echec) ? { 'X-Releve-Echec': '1' } : {}),
    ...(releves.some((r) => r.actualisation) ? { 'X-Releve-Actualisation': '1' } : {}),
  };
}
