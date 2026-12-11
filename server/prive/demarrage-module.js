import { retirerLecturesModule, signalLectureModule } from '../lectures-modules.js';

export async function ecarterModule(modules, id, instance) {
  if (modules.get(id) !== instance) return;
  modules.delete(id);
  retirerLecturesModule(instance);
  try { await (instance.arreter ?? instance.suspendre)?.call(instance); }
  catch { /* L’instance reste exclue même si son nettoyage échoue. */ }
}

export async function demarrerModule(modules, id, instance, journal) {
  const signal = signalLectureModule(instance);
  try {
    await instance.demarrer?.();
    return !signal.aborted;
  } catch {
    journal('[modules] Démarrage indisponible pour ' + id + '.');
    if (!signal.aborted) await ecarterModule(modules, id, instance);
    return false;
  }
}
